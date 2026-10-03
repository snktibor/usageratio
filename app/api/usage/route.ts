import { checkIngestAlerts } from "@/lib/alerts";
import { apiError, type BearerAuth, json, readJsonBody, requireBearer, withApiHandler } from "@/lib/api";
import {
  CYCLE_RATE_LIMIT_PER_TOKEN,
  getConfig,
  INGEST_RATE_LIMIT_GLOBAL,
  INGEST_RATE_LIMIT_PER_MACHINE,
  UNAUTH_RATE_LIMIT_PER_IP,
} from "@/lib/config";
import { dateInTimeZone, getCycle } from "@/lib/cycle";
import { demoReadOnly } from "@/lib/demo/mode";
import { ingestReport } from "@/lib/ingest";
import { baseProviderId, mergeProviderIds } from "@/lib/providers";
import { hit } from "@/lib/rate-limit";
import { clientIp, defer } from "@/lib/request-context";
import { sha256Hex } from "@/lib/security";
import { resolveConfig, storedProviderIds } from "@/lib/settings";
import { loadReportContext } from "@/lib/usage-store";

/**
 * POST /api/usage — ingest endpoint for the client scripts.
 *
 *   Authorization: Bearer <USAGE_API_TOKEN>
 *   { "machineId": "mac-studio", "groupId": "Personal",
 *     "providers": { "deepseek": 15000, "claude": 22000 },
 *     "models": { "claude": { "claude-opus-4-5-20251101": 20000 } },
 *     "days": { "2026-09-20": { "providers": { "claude": 12000 },
 *                               "models": { "claude": { "claude-opus-4-5-20251101": 11000 } } },
 *               "2026-09-21": { "providers": { "deepseek": 15000, "claude": 10000 } } },
 *     "timestamp": "2026-09-21T10:00:00Z" }
 *
 * `models` is optional: each provider's tokens split by model, for the
 * dashboard's per-model chart. So is `days`: the same snapshot split by
 * calendar day in the cycle's time zone, some providers' days also by clock
 * hour (`"hours": { "claude": { "2026-09-20T08:00:00Z": 3000 } }`), which lets
 * the charts place the tokens of times the machine did not report at (see
 * lib/days.ts).
 *
 * A `groupId` that is not on the settings panel's list is added to it with a
 * random colour (`"groupRegistered": true` in the response).
 * GET with the same Bearer token returns the current cycle and its ccusage
 * `sinceDate`, so clients can build a true cycle-to-date snapshot. Its
 * `features` tells a client what this server accepts: with "accounts" a
 * provider may be reported per logged-in account (`"claude~3fa94c0b12de"`,
 * see lib/providers.ts); a client only sends those to a server that lists it,
 * so a newer client keeps working against an older server. Its `providers`
 * lists the known providers without their accounts: an older client zeroes
 * these when ccusage finds nothing, and must never be handed an account id
 * it would mangle into a provider of its own.
 *
 * 201 stored · 200 identical report already stored · 400 bad JSON/payload ·
 * 401 bad token · 403 machine_mismatch (a machine-bound token reporting for
 * another machine) · 413 body too large · 422 a registry cap (too many groups,
 * providers or machines) refused the report, with its `limit` · 429 a rate
 * limit was hit, with `retryAfterSeconds` · 500 server misconfigured ·
 * 503 Redis down
 *
 * Authorization accepts the shared USAGE_API_TOKEN, or a per-machine token
 * minted from the settings panel (lib/tokens.ts, `/api/tokens`); the latter
 * can be revoked individually, and optionally bound to one `machineId`, in
 * which case a report naming a different machine is refused outright.
 *
 * Rate limits (lib/rate-limit.ts `hit`, all answer 429 `rate_limited`):
 * a per-IP counter of failed Bearer tokens (`usage:rl:unauth:*`, 60/minute —
 * this only ever counts an actual 401, so machines sharing one IP behind a
 * NAT are never throttled by each other's *valid* reports); once a token is
 * accepted, POST is further limited per token+machine (`usage:rl:ingest:*`,
 * 60/hour) and by a deployment-wide total (`usage:rl:ingest:global:*`,
 * 600/hour); GET is limited per token (`usage:rl:cycle:*`, 120/hour).
 */

// Room for the optional splits: up to 60 model ids, and those again for each of up to 32 days, with their hours.
const MAX_BODY_BYTES = 65_536;

/**
 * `requireBearer`, throttled per IP against repeated bad tokens: a token that
 * does not check out bumps `usage:rl:unauth:{sha256(ip)[:32]}` (60/minute),
 * and once that window is used up the client gets 429 instead of endless 401s.
 * A valid token, or a 500 (server misconfigured — not the caller's doing),
 * never touches the counter.
 */
async function requireBearerThrottled(request: Request): Promise<Response | BearerAuth> {
  const auth = await requireBearer(request);
  if (!(auth instanceof Response) || auth.status !== 401) return auth;

  const key = `usage:rl:unauth:${sha256Hex(await clientIp()).slice(0, 32)}`;
  const unauth = await hit(key, UNAUTH_RATE_LIMIT_PER_IP, 60);
  if (!unauth.allowed) return apiError("rate_limited", 429, { retryAfterSeconds: unauth.retryAfterSeconds });
  return auth;
}

/** The body's `machineId` field, read before validation so the per-machine limiter can key on it. */
function rawMachineId(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const value = (body as Record<string, unknown>).machineId;
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** The current UTC hour, as a fixed-width bucket for the global ingest counter's key. */
function hourBucket(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}`;
}

/** Current server-side cycle, used by clients to filter ccusage daily output. */
export const GET = withApiHandler("api/usage", async ({ request }) => {
  const auth = await requireBearerThrottled(request);
  if (auth instanceof Response) return auth;

  const cycleHit = await hit(`usage:rl:cycle:${auth.tokenId}`, CYCLE_RATE_LIMIT_PER_TOKEN, 3600);
  if (!cycleHit.allowed) return apiError("rate_limited", 429, { retryAfterSeconds: cycleHit.retryAfterSeconds });

  const config = getConfig();
  const context = await loadReportContext();
  const providerIds = mergeProviderIds(context.providerIds, storedProviderIds(context.settings));
  const effective = resolveConfig(config, context.settings, providerIds);
  const cycle = getCycle(new Date(), effective.reset);
  return json(
    {
      tokenMode: effective.tokenMode,
      features: ["accounts"],
      providers: [...new Set(providerIds.map(baseProviderId))],
      cycle: {
        start: cycle.start.toISOString(),
        end: cycle.end.toISOString(),
        sinceDate: dateInTimeZone(cycle.start, effective.reset.timeZone),
        timeZone: effective.reset.timeZone,
      },
    },
    200,
  );
});

export const POST = withApiHandler("api/usage", async ({ request }) => {
  const auth = await requireBearerThrottled(request);
  if (auth instanceof Response) return auth;
  // The demo's data is synthetic on purpose; nothing gets in.
  const readOnly = demoReadOnly();
  if (readOnly) return readOnly;

  // The clients send no Content-Type worth insisting on; the body decides.
  const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES, requireJsonContentType: false });
  if (!body.ok) return body.response;

  const machineId = rawMachineId(body.value);
  // A machine-bound token (lib/tokens.ts) may only ever report for its own machine.
  if (auth.machineId !== null && machineId?.trim() !== auth.machineId) {
    return apiError("machine_mismatch", 403);
  }
  if (machineId) {
    const machineKey = `usage:rl:ingest:${sha256Hex(`${auth.tokenId}:${machineId}`).slice(0, 32)}`;
    const machineHit = await hit(machineKey, INGEST_RATE_LIMIT_PER_MACHINE, 3600);
    if (!machineHit.allowed) {
      return apiError("rate_limited", 429, { retryAfterSeconds: machineHit.retryAfterSeconds });
    }
  }
  const globalHit = await hit(`usage:rl:ingest:global:${hourBucket(new Date())}`, INGEST_RATE_LIMIT_GLOBAL, 3600);
  if (!globalHit.allowed) return apiError("rate_limited", 429, { retryAfterSeconds: globalHit.retryAfterSeconds });

  const now = new Date();
  const result = await ingestReport(body.value, now);
  if (!result.ok) {
    if ("refused" in result) return apiError(result.refused, 422, { limit: result.limit });
    return apiError("invalid_payload", 400, { details: result.errors });
  }

  // Threshold alerts (lib/alerts.ts): measured-token signal, only when the token limits are on.
  if (!result.duplicate && !result.heartbeat) defer(() => checkIngestAlerts(result.report, now));

  const { cycle } = result;
  return json(
    {
      ok: true,
      duplicate: result.duplicate,
      groupRegistered: result.newGroup,
      providersRegistered: result.newProviders,
      report: result.report,
      tokenMode: result.tokenMode,
      cycle: cycle && { start: cycle.start.toISOString(), end: cycle.end.toISOString() },
    },
    result.duplicate ? 200 : 201,
  );
});
