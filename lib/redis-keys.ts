/**
 * Redis key layout — every key name the app uses, in one place.
 *
 * A `providerId` below is a provider (`claude`) or one account of it
 * (`claude~3fa94c0b12de`: the provider, "~", and 12 hex digits of a hash the
 * client makes of the logged-in account; see lib/providers.ts). Both are
 * stored the same way, so an account has its own events, machine rows,
 * budget, sub-limits, official figure, alerts and history, with no key of its own.
 *
 *   usage:settings                        STRING provider limits and shared reset/display settings
 *                                                 (and `accountNames`: account id → its display name)
 *   usage:providers                       HASH   providerId → first-seen ms
 *   usage:events:{providerId}:{groupId}   ZSET   score = report time (epoch ms)
 *                                                 member = {"m": machineId, "t": tokens, "ts": ms,
 *                                                           "b": {modelId: tokens}, "$": usd,
 *                                                           "$b": {modelId: usd}, "c": 1, "x": 1}
 *                                                 ("b", the split by model, only from clients that send one;
 *                                                 "$"/"$b", the opt-in cost estimate; "c" marks a
 *                                                 day's or hour's checkpoint, see lib/days.ts; "x" a
 *                                                 merged machine's carry-over, see lib/machine-merge.ts)
 *   usage:groups            HASH  groupId   → {"color": "#rrggbb", "ts": first-seen ms}
 *                                 (a bare ms number in entries older than group colours)
 *   usage:machines          HASH  providerId:machineId → {"g": groupId, "ts": ms, "t": tokens,
 *                                 "md": "manual", "iv": intervalMinutes} ("md"/"iv" only when not the default)
 *   usage:handovers         HASH  providerId:machineId → {"at": ms, "from": ms}: the machine's first
 *                                 report of an account of that provider, and the start of its cycle.
 *                                 The machine's readings of the provider without an account in
 *                                 [from, at) no longer count (see lib/handover.ts). Only ever a
 *                                 providerId without an account.
 *   usage:official           HASH  providerId, or providerId:subLimitId →
 *                                  {"raw": "45.5", "enteredAt": ms, "cycleStartMs": ms}
 *                                  (the ground-truth field on the dashboard; see lib/official-usage.ts)
 *
 *   usage:api-token          STRING {"v":1,"kid","iv","ct","tag","updatedAt"}: AES-256-GCM, key
 *                                   TOKEN_ENCRYPTION_KEY (see lib/secret-box.ts, lib/token-vault.ts)
 *   usage:api-token:audit    LIST   newest first, at most AUDIT_LIMIT entries:
 *                                   {"at","a","ua","ch","pf","s", "ip"|"iph"+"ipp"} (see lib/api-token.ts)
 *
 *   usage:tokens             HASH   sha256(token) → {"id","label","machineId","createdAt",
 *                                   "lastUsedAt","revokedAt"}: per-machine API tokens, an
 *                                   alternative to the shared USAGE_API_TOKEN that can be
 *                                   individually revoked (see lib/tokens.ts). The field is the
 *                                   token's own hash, never its plaintext, which is shown once at
 *                                   creation and not stored.
 *
 *   usage:housekeeping:last  STRING {"at": ms, "report": HousekeepingReport} — the last run of
 *                                   lib/housekeeping.ts (see app/api/cron/housekeeping/route.ts)
 *
 *   usage:alert:{providerId}:{cycleStartMs}:{threshold}
 *                             STRING "1", SET NX EX 70d — the guard that makes a threshold
 *                                   alert fire once per provider per cycle (see lib/alerts.ts)
 *
 *   usage:history:{providerId}   ZSET  score = cycle start (epoch ms), member = a CycleSummary
 *                                       (JSON, see lib/history.ts), kept for the newest
 *                                       HISTORY_RETENTION cycles. The cycle right before the
 *                                       current one is written once it has ended, by the first
 *                                       dashboard render or the daily housekeeping run, whichever
 *                                       comes first (lib/archive.ts).
 *
 * One time-ordered set per provider/group makes all filters native commands:
 * provider and group are in the key, a period is a score range. The reset
 * therefore needs no job and deletes nothing — the cycle is just the lower
 * bound of the query, and changing the reset time or the period re-slices
 * history. Members are unique per (provider, machine, tokens, time), so a
 * retried POST is a no-op.
 *
 * A report split by day (and hour) also leaves a checkpoint at the end of each
 * finished day and hour of its cycle: the machine's running total at that
 * moment. Every later report sends the same days again, so these are no-ops
 * too, until a day's total changes.
 *
 * Pre-provider data (a bare `usage:events:{groupId}` set, and `usage:machines`
 * fields without a `providerId:` prefix, both from before providers existed)
 * is no longer read here. Run `npm run migrate:legacy -- --apply`
 * (lib/migrate-legacy.ts) against the store once, before deploying a build
 * without this fallback, to fold it under the "deepseek" provider.
 *
 * The groups are a hash of their own rather than a list inside the settings
 * document because the machines all report at the top of the hour: a group
 * nobody defined has to be registered atomically. HSETNX does that inside the
 * report's transaction, and never touches a group that is already defined; a
 * read-modify-write of one JSON document would let concurrent reports (or a
 * save on the panel) overwrite each other.
 *
 * lib/housekeeping.ts prunes the index hashes above (machines, providers,
 * groups, official usage), long-revoked tokens and old audit entries, and
 * archives the cycle that just ended; it never touches the event ZSETs,
 * which already self-prune on every report (`storeReport` in lib/usage-store.ts).
 *
 * Auth and rate-limit keys are built next to their code: usage:session:*,
 * usage:auth:* (lib/auth.ts) and usage:rl:* (lib/rate-limit.ts callers).
 */
export const KEYS = {
  settings: "usage:settings",
  providers: "usage:providers",
  groups: "usage:groups",
  machines: "usage:machines",
  handovers: "usage:handovers",
  officialUsage: "usage:official",
  events: (providerId: string, groupId: string) => `usage:events:${providerId}:${groupId}`,
  history: (providerId: string) => `usage:history:${providerId}`,
  apiToken: "usage:api-token",
  apiTokenAudit: "usage:api-token:audit",
  housekeepingLast: "usage:housekeeping:last",
  tokens: "usage:tokens",
  alert: (providerId: string, cycleStartMs: number, threshold: number) =>
    `usage:alert:${providerId}:${cycleStartMs}:${threshold}`,
};
