# API

All source: `app/api/**/route.ts`, shared helpers in `lib/api.ts`.

- [Conventions](#conventions)
- [Error codes](#error-codes)
- [Rate limits and size caps](#rate-limits-and-size-caps)
- [`GET`/`POST /api/usage`](#getpost-apiusage) — the ingest endpoint
- [The report schema](#the-report-schema)
- [`GET /api/status`](#get-apistatus) — the macOS menu bar app's read
- [`GET /api/health`](#get-apihealth)
- [`GET`/`PUT /api/settings`](#getput-apisettings)
- [`PUT /api/official-usage`](#put-apiofficial-usage)
- [`PUT /api/official-usage/archived`](#put-apiofficial-usagearchived)
- [`POST /api/official-usage/report`](#post-apiofficial-usagereport)
- [`POST`/`PUT`/`DELETE /api/resets`](#postputdelete-apiresets)
- [`GET`/`POST /api/setup`](#get-apisetup)
- [`GET`/`PUT /api/api-token`, `POST /api/api-token/reveal`, `GET /api/api-token/audit`](#the-stored-api-token)
- [`GET`/`POST /api/tokens`, `DELETE /api/tokens/[id]`, `POST /api/tokens/[id]/rotate`, `GET /api/tokens/audit`](#per-machine-tokens)
- [`GET /api/manage/audit`](#manage-audit)
- [`GET /api/machines`, `PATCH`/`DELETE /api/machines/[provider]/[machine]`, `POST /api/machines/prune`](#machines)
- [`PATCH`/`DELETE /api/groups/[group]`](#groups)
- [`DELETE /api/providers/[provider]`](#providers)
- [`GET /api/trash`, `POST /api/trash/[id]/restore`, `DELETE /api/trash/[id]`](#recently-deleted)
- [`POST /api/alerts/test`](#alerts-test)
- [`GET`/`POST /api/auth/sudo`](#sudo)
- [`POST /api/auth/github/start`, `GET /api/auth/github/callback`](#github-sign-in)
- [`GET`/`DELETE /api/account`, `GET /api/account/export`, `DELETE /api/account/sessions`](#account)
- [`POST /api/import`](#import)
- [`GET /api/workspace`, invites, members, `POST /api/workspace/leave`, `POST /api/workspace/transfer`, `POST /api/session/tenant`](#workspace-members-and-invites)
- [`GET /api/admin`, `POST /api/admin/signup-codes`, `DELETE /api/admin/signup-codes/[id]`, `PATCH /api/admin/tenants/[id]`](#instance-admin)
- [`GET /api/cron/housekeeping`, `POST /api/housekeeping`](#housekeeping)
- [`GET /api/export`](#export)
- [`POST /api/csp-report`](#csp-report)

## Conventions

- Every response has `Cache-Control: no-store` and an `x-request-id` header.
- Errors are a JSON envelope: `{ "error": <code>, "requestId": "<id>", ...extra }`. The codes are
  stable (clients and the UI match on them); see [Error codes](#error-codes).
- A `503` (storage not configured, or unreachable) gets `Retry-After: 60`; a `429` gets
  `Retry-After: <retryAfterSeconds>`.
- A `401` for a missing/bad Bearer token gets `WWW-Authenticate: Bearer realm="usage"`.
- Five auth mechanisms appear below: **none**, **bearer** (`Authorization: Bearer <token>` — the
  shared `USAGE_API_TOKEN` or a per-machine token), **session** (the dashboard's PIN-session cookie),
  **session + sudo** (a session, plus a live 5-minute sudo grant from `POST /api/auth/sudo`), and
  **cron secret** (`Authorization: Bearer $CRON_SECRET`).
- Every mutating session-gated endpoint also checks the request's `Origin` against its own
  `Host`/`X-Forwarded-Host` (`403 forbidden_origin` otherwise) — a second line of defense alongside
  the `SameSite=Lax` session cookie.
- In demo mode (`DEMO_MODE=1`), every mutating endpoint answers `403 demo_read_only` without doing
  anything.

## Error codes

The full `ApiErrorCode` union (`lib/api.ts`):

| Code | Typical status | Meaning |
| --- | --- | --- |
| `unauthorized` | 401 | No/invalid session, or no/invalid Bearer token. |
| `forbidden_origin` | 403 | The request's `Origin` doesn't match its own host. |
| `unsupported_media_type` | 415 | Body isn't `application/json` where required. |
| `payload_too_large` | 413 | Body exceeds the endpoint's byte cap. |
| `unreadable_body` | 400 | The body stream failed while reading. |
| `invalid_json` | 400 | Body isn't valid JSON. |
| `invalid_payload` | 400 | Body is JSON but fails validation (`details` lists every problem). |
| `invalid_token` | 400 | A submitted API token fails its own format check (`PUT /api/api-token`). |
| `rate_limited` | 429 | A rate limit was hit; `retryAfterSeconds` says how long to wait. |
| `server_misconfigured` | 500 | A required secret (`USAGE_API_TOKEN`, `CRON_SECRET`, `DASHBOARD_PIN`) is missing or too short. |
| `encryption_key_missing` | 500 | `TOKEN_ENCRYPTION_KEY` is missing or malformed. |
| `storage_not_configured` | 503 | Redis env vars were never set. |
| `storage_unavailable` | 503 | Redis is unreachable or erroring. |
| `internal_error` | 500 | An unhandled exception (logged, and sent to `ERROR_WEBHOOK_URL` if set). |
| `sudo_required` | 403 | The action needs a live sudo grant. |
| `sudo_invalid` | 401 | Wrong PIN presented to `POST /api/auth/sudo` (`attemptsLeft` when known). |
| `too_many_groups` / `too_many_providers` / `too_many_machines` / `too_many_tokens` | 422 | A quota would be exceeded ([Quotas](#quotas)); `limit` gives it. `POST /api/usage` adds a readable `message`. |
| `workspace_not_empty` | 409 | `POST /api/import` on a single-user instance that already holds usage. |
| `too_many_members` / `too_many_invites` / `too_many_workspaces` | 422 | A workspace's people quota ([Quotas](#quotas)), with `limit`. |
| `machine_mismatch` | 403 | A machine-bound per-machine token reported for a different `machineId`. |
| `read_only_token` | 403 | A "read" per-machine token tried to report (`POST /api/usage`); it may not report tokens. |
| `official_scope_required` | 403 | `POST /api/official-usage/report` needs an "official" token. |
| `period_not_weekly` | 409 | An official report was sent to a monthly dashboard; the figure is a weekly window. |
| `stale_reading` | 409 | An official report whose window already reset, or that was read before the provider's current cycle began. |
| `outside_cycle` | 409 | A reset's time is not after the current cycle's start, or is in the future; a restart edited back so far that its cycle would be over (`/api/resets`). |
| `duplicate_reset` | 409 | A reset is already recorded at that minute. |
| `has_later_resets` | 409 | A restart-type reset would end the cycle before one of its keep-type resets, or a restart is deleted while keep-type resets follow it. |
| `not_revertable` | 409 | Only a reset detected from the menu bar app's readings can be reverted. |
| `no_token` | 404 | Nothing stored to reveal (`POST /api/api-token/reveal`). |
| `token_unreadable` | 409 | The stored API token can't be decrypted with any known key. |
| `groups_have_reports` | 409 | A settings save tried to remove a group that still has stored reports. |
| `not_found` | 404 | No such resource (machine, token, group, provider, reset). |
| `demo_read_only` | 403 | Demo mode refuses every write. |
| `machine_exists` / `group_exists` | 409 | Rename target already in use. |
| `merge_unsupported` | 409 | A machine merge outside snapshot token mode. |
| `group_not_found` | 404 | A machine move to a group that does not exist (yet). |
| `group_has_events` / `provider_has_events` | 409 | Delete without `?force=1` on something with stored data. |
| `webhook_failed` | 502 | The test-alert webhook call itself failed; `status`/`detail` explain. |

## Rate limits and size caps

Fixed-window counters in Redis (`lib/rate-limit.ts`), except the CSP-report endpoint, which uses
in-process counters so it still works when the store is down. Several limits on one endpoint are
checked narrowest first, and a request one of them refuses does not count against the wider ones:
one tenant at its limit leaves the instance's budget to everyone else. Every one answers `429
rate_limited` with `Retry-After`; [security.md](security.md#rate-limits) has the keys and why the
numbers are what they are.

| Endpoint | Limit | Window | Keyed by |
| --- | --- | --- | --- |
| `POST /api/usage` | 60 (12 in multi-tenant mode) | 1 hour | per token + `machineId` |
| `POST /api/usage` | 1 200 | 1 hour | per IP (hashed) |
| `POST /api/usage` | 600 | the UTC clock hour | per tenant |
| `POST /api/usage` (instance) | 20 000 | the UTC clock hour | the whole deployment |
| `GET /api/usage` | 120 | 1 hour | per token |
| `GET /api/status` | 120 | 1 hour | per token |
| `POST /api/official-usage/report` | 120 / 1 200 / 1 200 | 1 hour | per token / per IP / per tenant |
| `GET /api/export` | 120 / 60 | 1 hour | per IP / per tenant |
| `GET /api/account/export` | 10, then 120 | 1 hour | per user, then per IP (shared with `GET /api/export`) |
| Any `Authorization: Bearer` on `/api/usage` or `/api/status` that fails | 60 | 1 minute | per IP (hashed) |
| `POST /api/alerts/test` | 1, then 30 / 60 | 10 seconds, then 1 hour | per tenant, then per tenant / per IP |
| `POST /api/csp-report` | 20 / 300 | 1 minute | per IP / in total, in-process only |
| GitHub sign-in (start + callback) | 20 | 10 minutes | per IP (300 shared without a trusted proxy) |
| New workspaces | 5 / 50 | 1 day / the UTC clock hour | per IP / the whole deployment |
| Dashboard login / sudo PIN guesses | 5 | 15 minutes | per IP, with an escalating lockout (15 min → 30 min → … capped at 6 hours) |
| Dashboard login (global) | 30 | 1 hour | browsers with no known-device cookie only |

Body size caps: `POST /api/usage` 64 KB · `PUT /api/settings` 16 KB · `PUT /api/api-token` 2 KB ·
`PUT /api/official-usage` 1 KB · `POST /api/tokens` 1 KB · `PATCH /api/machines/[provider]/[machine]`
1 KB · `PATCH /api/groups/[group]` 1 KB · `POST`/`PUT`/`DELETE /api/resets` 1 KB ·
`POST /api/alerts/test` 2 KB · `POST /api/auth/sudo` 1 KB · `POST /api/csp-report` 8 KB.

### Quotas

What a workspace may hold (lib/quotas.ts). Over one, the request is refused with a stable
`too_many_*` code and the `limit`, never silently dropped. A quota only refuses growth: a workspace
already over a limit (from before the quotas) keeps all of its data, and its machines, providers and
groups keep reporting; only a new one is refused.

| Quota | Multi-tenant (`REGISTRATION=invite`/`open`), per workspace | Single-user (`closed`), per instance |
|---|---|---|
| Machines | 25 distinct machine ids (one machine with five providers is one) | 200 `usage:machines` entries (provider:machine pairs, `MAX_MACHINES`) |
| Providers | 20 | 20 (`MAX_PROVIDERS`) |
| Groups | 20 | 50 (`MAX_GROUPS`) |
| Live per-machine tokens | 50 | 100 (`MAX_TOKENS`) |
| Members (owner included) | 10 | – |
| Pending invites | 10 | – |
| Workspaces owned per user | 3 | – |

The multi-tenant numbers are `WORKSPACE_QUOTAS` in `lib/config.ts`, not environment variables. A
report a quota refuses is also kept for a week as the workspace's latest refusal of that kind
(`usage:quota:refused`, lib/quota-refusals.ts), which the settings page's **Limits** section shows
with the quotas' use. `parseSettingsUpdate` still refuses (`400`) a settings body with more than 50
groups or 20 providers in it, in every mode.

## `GET`/`POST /api/usage`

The client-facing ingest endpoint. Auth: **bearer**.

**`GET /api/usage`** — the current cycle, for a client to scope its next `ccusage` run. A provider
can have its own reset, so `cycle.start`/`end`/`sinceDate` are the earliest provider cycle's (the
shared reset included), and `cycle.providers` holds each provider's own:

```json
{
  "tokenMode": "snapshot",
  "providers": ["claude", "deepseek", "openai"],
  "cycle": {
    "start": "2026-09-21T00:00:00.000Z",
    "end": "2026-09-28T00:00:00.000Z",
    "sinceDate": "2026-09-21",
    "timeZone": "Europe/Budapest",
    "providers": {
      "claude": { "start": "2026-09-17T09:00:00.000Z", "end": "2026-09-24T09:00:00.000Z" },
      "openai": { "start": "2026-09-21T00:00:00.000Z", "end": "2026-09-28T00:00:00.000Z" }
    }
  }
}
```

`200` ok · `401` bad/missing token · `429` rate limited.

**`POST /api/usage`** — see [the report schema](#the-report-schema) for the body. Response:

```json
{
  "ok": true,
  "duplicate": false,
  "groupRegistered": false,
  "providersRegistered": ["kimi"],
  "report": { "...": "the validated & normalized report, echoed back" },
  "tokenMode": "snapshot",
  "cycle": { "start": "2026-09-21T00:00:00.000Z", "end": "2026-09-28T00:00:00.000Z" }
}
```

`cycle` is the earliest of the shared reset's cycle and the report's providers' cycles (the shared reset's alone for a heartbeat).

`groupRegistered` is `true` when the `groupId` wasn't on the settings panel's list yet (it's now
auto-registered with the next free preset color). `providersRegistered` lists any provider ids seen for the first
time. There is no equivalent `machineRegistered` flag — a new machine is simply reflected the next
time `GET /api/machines` is read.

| Status | Meaning |
| --- | --- |
| `201` | Stored. |
| `200` | This exact report (same machine, tokens, and timestamp) was already stored — `"duplicate": true`; resending never double-counts. |
| `400` | Invalid JSON or field; `details` lists every problem. |
| `401` | Missing or wrong Bearer token. |
| `403` | `machine_mismatch` — a machine-bound token reported for a different `machineId`. |
| `413` | Body over 64 KB. |
| `422` | A [quota](#quotas) refused the report (`too_many_groups`/`too_many_providers`/`too_many_machines`), with `limit` and a readable `message` (the clients log both). Nothing of it is stored. |
| `429` | Rate limited, with `retryAfterSeconds`. |
| `500` | `server_misconfigured` — no (long enough) `USAGE_API_TOKEN`. |
| `503` | Redis not configured or unreachable — the client should retry next hour. |

## The report schema

```json
{
  "machineId": "mac-studio",
  "groupId": "Personal",
  "timestamp": "2026-09-21T10:00:00Z",
  "providers": { "deepseek": 15000, "claude": 22000, "openai": 9000 },
  "models": {
    "claude": { "claude-opus-4-5-20251101": 18000, "claude-haiku-4-5-20251001": 4000 },
    "deepseek": { "deepseek-chat": 15000 }
  },
  "days": {
    "2026-09-20": {
      "providers": { "claude": 12000, "openai": 9000 },
      "models": { "claude": { "claude-opus-4-5-20251101": 12000 } },
      "hours": { "claude": { "2026-09-20T08:00:00Z": 5000, "2026-09-20T09:00:00Z": 7000 } }
    },
    "2026-09-21": { "providers": { "deepseek": 15000, "claude": 10000 } }
  },
  "costs": { "claude": 12.3456 },
  "modelCosts": { "claude": { "claude-opus-4-5-20251101": 10.2, "claude-haiku-4-5-20251001": 2.15 } },
  "mode": "auto",
  "intervalMinutes": 60
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `machineId`, `groupId` | yes | 1–64 characters: letters (any script), digits, spaces, `.`, `_`, `-`. |
| `timestamp` | yes | ISO 8601 with a zone designator. Rejected if more than `MAX_CLOCK_SKEW_MINUTES` (10) in the future, or older than the retention window (`RETENTION_DAYS`, 70 days). |
| `providers` | yes | 0–20 entries (`MAX_PROVIDERS`); each value a non-negative safe-integer JSON number. Empty `{}` is a **heartbeat** — the group is registered, nothing else is written. |
| `models` | no | Per provider, up to 20 models (`MAX_MODELS_PER_PROVIDER`), 60 total (`MAX_MODELS_PER_REPORT`). Every named provider must be in `providers`; a provider's models may not sum to more than its own total (may sum to less — not every token is attributable). |
| `days` | no | Up to 32 days (`MAX_REPORT_DAYS`), keyed `"YYYY-MM-DD"` (in the cycle's time zone). Each day: `providers` (must be a subset of the top-level `providers`, summing to no more than each provider's total across all days), optional `models` (same rules as top-level), optional `hours`. |
| `days.*.hours` | no | Up to 25 entries per provider per day (`MAX_DAY_HOURS`) — the extra one covers a DST fall-back day. Keys are `"YYYY-MM-DDTHH:00:00Z"`, must fall inside that calendar day, summing to no more than the day's total for that provider. Only stored as day/hour checkpoints in `snapshot` mode. |
| `costs` | no | The API-list-price estimate (see [clients.md](clients.md#the-cost-estimate)). Per provider, a non-negative number up to 10,000,000 (`MAX_COST_USD` — headroom, not a real budget). Every named provider must be in `providers`. |
| `modelCosts` | no | Per provider (must be in `costs`), per model, same caps as `models`; a provider's models may not sum to more than its own cost there (0.01 rounding slack, `COST_EPSILON`). |
| `mode` | no | `"auto"` (default when absent) or `"manual"` — which client wrapper sent it; drives the dashboard's machine-health indicator. |
| `intervalMinutes` | no | 5–1440. The auto client's own reporting interval, when it differs from the server's default — so a machine on a custom schedule isn't flagged "late" between reports. |

Provider ids are normalized: lower-cased, 1–64 characters of `a-z`, `0-9`, `.`, `-`, `_`; model ids
the same pattern. See [data-model.md](data-model.md) for how `snapshot`/`delta`/`counter` modes (the
`TOKEN_MODE` setting) interpret `providers`' values, and for the day/hour checkpoint mechanism.

## `GET /api/status`

The current cycle's usage per provider, in a compact, versioned shape: what the
[macOS menu bar app](../clients/macos/README.md) shows. Auth: **bearer** — the master token, a
per-machine token, or (meant for this) a [`"read"` one](#per-machine-tokens). Source:
`app/api/status/route.ts`, `lib/status.ts`. Allowed in demo mode.

Every figure is the dashboard's own: the same model, with the official reading typed on the
dashboard laid over it. Percentages are 0–100 (above 100 when over the limit), two decimals;
times are ISO 8601. `v` only changes for a breaking change — new fields are added to version 1.

```json
{
  "v": 1,
  "generatedAt": "2026-10-07T09:12:00.000Z",
  "cycle": { "period": "weekly", "start": "…", "end": "…", "timeZone": "Europe/Budapest" },
  "providers": [
    {
      "id": "claude", "label": "Claude Code",
      "cycle": { "start": "…", "end": "…" },
      "percent": 62.4, "source": "official", "estimatedPercent": 58.91, "asOf": "…",
      "tokens": 41200000, "limit": 70000000, "status": "warning",
      "pace": {
        "projectedPercent": 108.03, "runOutAt": "2026-10-11T15:00:00.000Z",
        "recent": { "since": "…", "until": "…", "changed": true, "ratio": 2.4, "runOutAt": "2026-10-07T18:00:00.000Z" }
      },
      "subLimits": [{ "id": "fable", "name": "Fable", "percent": 80.1, "source": "provider", "status": "warning" }],
      "groups": [{ "id": "Personal", "percent": 41.6, "tokens": 27466667 }],
      "machines": [{ "id": "mac-studio", "groupId": "Personal", "percent": 33.3, "tokens": 22000000, "lastReportAt": "…" }],
      "lastReportAt": "2026-10-07T09:00:04.000Z",
      "fiveHour": { "percent": 61.5, "resetsAt": "2026-10-07T11:40:00.000Z", "observedAt": "2026-10-07T09:05:00.000Z" }
    }
  ]
}
```

- `cycle` (top level) — the shared reset's cycle; per-provider figures should use `providers[].cycle`, that provider's own, which
  differs while it has its own reset (see [configuration.md](configuration.md#reset-and-time-zone)).
- `percent` — how much of the budget is gone; `null` with the token limits off and no official
  reading. `source` is `"official"` when a typed official reading drives it, `"estimate"` when the
  machines' measurement does, `null` with `percent`. `estimatedPercent` is the measurement against
  the token limit either way (`null` without one).
- `status` — `good` / `warning` / `critical` (lib/quota.ts); `pace` — the linear projection for the
  cycle (`projectedPercent` `null` while too early) and when the budget runs out at that pace
  (`runOutAt` `null` if it lasts); both `null` with `percent`. `pace.recent` is the last hours' pace
  (lib/recent-pace.ts): within the 8 hours up to the newest report (`until`) it finds where the pace
  changed by 1.5× or more (`changed`; otherwise `since` is the window's start), states that pace
  against the cycle's average (`ratio`, 0 when nothing was used since `since`) and when the budget
  runs out if it keeps up (`runOutAt`, `null` if it lasts until the reset). It is `null` with less than
  an hour of data, once every machine has been silent for over 2 hours, with nothing used this cycle,
  or with the budget already gone. It never changes `status`.
- `subLimits[].source` — `official`, `provider` (a share of the provider's official figure) or
  `measured`; `percent` is of its own budget, `null` while unknown.
- `groups` / `machines` — the dashboard's breakdown, heaviest first: `percent` is each one's part of
  the provider's whole budget, restated by the official reading like the dashboard's, `null` whenever
  the provider's `percent` is. `groups` has the groups with usage since the last reset; `machines` has
  the machines that reported in this cycle, so one that used nothing since a reset is listed last at 0,
  and its group may be missing from `groups`.
- `lastReportAt` — the newest report of any machine counted for the provider, even from before this
  cycle.
- `fiveHour` — the provider's own 5-hour window, as a client last read it and sent it with an
  [official report](#post-apiofficial-usagereport): `percent` used, when the window `resetsAt`, and when
  it was read (`observedAt`). `null` without a reading, or with the dashboard's 5-hour switch off. Once
  `resetsAt` has passed, no window is running until the next reading tells of one.

The full example is `clients/tests/fixtures/status-v1.json`, the contract both the server's tests
(`tests/integration/status.test.ts`) and the app's own check against.

`200` ok · `401` bad token · `429 rate_limited` (with `retryAfterSeconds`) · `500` server
misconfigured · `503` Redis down.

## `GET /api/health`

Auth: **none**. No data, no configuration — only whether the process is up and the store answers.

```json
{ "ok": true, "version": "0.1.0", "commit": "a1b2c3d", "storage": "redis", "store": "ok", "latencyMs": 12, "time": "2026-09-26T10:00:00.000Z" }
```

`store`: `"ok"` · `"unavailable"` (configured but unreachable/erroring) · `"not_configured"` (no
`KV_REST_API_URL`/`KV_REST_API_TOKEN`). `storage`: `"redis"` or `"memory"` (`USAGE_STORE=memory` or
demo mode). `200` when the store answers within 2 seconds, `503` otherwise.

## `GET`/`PUT /api/settings`

Auth: **session** (GET), **session** + same-origin (PUT).

`GET` → `{ settings, timeZone, providers: [{id, label, models}], groups: [{id, color, hasReports}] }`
(`settings` matches the shape in [configuration.md](configuration.md)).

In multi-tenant mode `settings.alerts.webhookUrl` comes masked (`https://hooks.slack.com/…••••4f2a`,
with `"webhookMasked": true`), for every role: the URL is never read back. The mask is for display
only. A `PUT` keeps the stored URL with `"alerts": { "webhookUrl": null, "keepWebhook": true, … }`,
which means the URL stored at that moment (alerts stay off if they were turned off meanwhile). A
`webhookUrl` with any of the mask's characters (`•`, `…`) in it is `400`. The `PUT` response masks
the URL too. `POST /api/alerts/test` takes `{ "keepWebhook": true, "format", "locale" }` to test
the stored URL.

`PUT` body — the whole document; nothing is filled in with a default, so every field below is
required on every save (a document stored before some of them existed is still read leniently on
`GET`, and by every other code path — see [data-model.md](data-model.md)):

```json
{
  "period": "weekly",
  "useTokenLimits": false,
  "limits": { "claude": 500000, "deepseek": 750000, "openai": 1000000 },
  "reset": { "weekday": 1, "monthDay": 1, "hour": 0, "minute": 0, "timeZone": "Europe/Budapest" },
  "resetOverrides": {},
  "resetModes": {},
  "showRemaining": true,
  "costEstimate": false,
  "breakdown": "auto",
  "showFiveHour": true,
  "showOfficialInput": true,
  "hiddenProviders": ["openai"],
  "excludedProviders": { "Work": ["claude", "deepseek"] },
  "subLimits": {
    "claude": [{ "id": "fable", "name": "Fable", "models": ["fable"], "mode": "share", "sharePercent": 40, "limit": 400000 }]
  },
  "alerts": { "webhookUrl": null, "thresholds": [50, 80, 100], "perProvider": true, "format": "generic", "locale": "en" },
  "groups": [{ "id": "Work", "color": "#3987e5" }],
  "removedGroups": ["Old"]
}
```

`resetOverrides` is required: providerId → `{ weekday, monthDay, hour, minute }`, the provider's own
reset over the shared period and time zone (`{}` for none). An entry may add `source?: "report"` —
set by an official report — or `"reset"`, set by a restart-type usage reset, and with it
`anchorMs?`, the instant its weekly cycles step from by whole weeks; the panel drops both when the
entry is edited. `resetModes` is required too: providerId → `"keep"` | `"restart"`, how the
provider resets a user's usage early (`{}` for all defaults: `claude`/`anthropic` keep, `openai`
restarts, anything else keeps).

`groups` creates or recolors — groups not listed are left untouched (so one that appeared on its own
in the meantime, from a client report, isn't wiped out by an unrelated save). `removedGroups` only
succeeds for groups with no stored reports.

| Status | Meaning |
| --- | --- |
| `200` | Saved (PUT) or read (GET). |
| `400` | Invalid JSON/field, or the save would hide every provider. |
| `401` | No valid session. |
| `403` | Foreign `Origin`. |
| `409` | `groups_have_reports` — a group in `removedGroups` still has data; **nothing was saved**. |
| `413` / `415` | Body over 16 KB, or not JSON. |
| `503` | Redis down. |

## `PUT /api/official-usage`

Auth: **session** + same-origin. One [official-percentage](configuration.md#the-official-percentage-charts-and-history)
field, written on a debounced pause after typing (or dragging the slider), not on every keystroke.

```json
{ "providerId": "claude", "subLimitId": "fable", "raw": "45.5", "cycleStartMs": 1758326400000 }
```

`subLimitId: null` targets the provider's own field; empty `raw` clears it. `cycleStartMs` is the start
of the field's own stretch of the cycle, from the dashboard it was typed on: the cycle's start, or the
latest usage reset's moment after one ([`/api/resets`](#postputdelete-apiresets)).
`200 { "ok": true, "enteredAt": <ms> }` · `400` invalid JSON/payload · `401` no session · `403` foreign
origin · `413`/`415` bad body · `503` Redis down.

## `PUT /api/official-usage/archived`

Auth: **session** + same-origin; refused in demo mode. Corrects the official percentage archived with a
finished cycle ([History](data-model.md#history-archived-cycles)), say the 82% last typed before the reset when
the cycle in fact ended on 100%.

```json
{ "providerId": "claude", "raw": "100", "cycleStartMs": 1758326400000, "segmentStartMs": 1758499200000 }
```

Empty `raw` clears the figure. A cycle with keep-type usage resets keeps one figure per segment: `segmentStartMs`
names the segment to correct (absent: its last one, the figure the cycle ended on), and the cycle's `official`
becomes the sum of the segments' known figures. `200 { "ok": true }` · `400` invalid JSON/payload · `401` no
session · `403` foreign origin or demo mode · `404 not_found` no archived summary of that cycle, or no segment
starting at `segmentStartMs` · `413`/`415` bad body · `503` Redis down.

## `POST /api/official-usage/report`

Auth: **Bearer** token with the `official` scope (`403 official_scope_required` otherwise). A
provider's own weekly usage percentage, read on a machine by the macOS menu bar app, stored as the
dashboard's official reading. 1 KB body, 120 calls per token per hour.

```json
{ "providerId": "claude", "usedPercent": 41.2, "resetsAtMs": 1758704400000, "observedAtMs": 1758628200000,
  "fiveHour": { "usedPercent": 62, "resetsAtMs": 1758639000000 } }
```

`fiveHour` is optional: the provider's own 5-hour window, read at the same time. The newest one per
provider is kept (`usage:fivehour`) and shown under the weekly figure while the settings'
`showFiveHour` is on, whatever happens to the weekly figure below. One that does not hold up (a figure
outside 0–1000, a reset not within five hours after `observedAtMs`) is ignored, never refused.

`usedPercent` is 0–1000; `resetsAtMs` is when the provider's weekly window resets and must lie within
a week after `observedAtMs` (when the figure was read, not in the future). The server decides, in order:
a monthly dashboard is refused (`409 period_not_weekly`); a window that already reset is refused
(`409 stale_reading`); if the provider's cycle end differs from `resetsAtMs` by more than 15 minutes its
reset is moved to the window's (weekday, hour and minute in the dashboard's time zone, marked as set by
a report; the provider's month day is kept); a reading taken before the (new) cycle began is refused
(`409 stale_reading`); a reading no newer than the figure already stored for that cycle is not written.
It also detects a usage reset by comparing the reading with the stored figure of an earlier report of the
same segment: for a provider whose reset type is `restart` (Codex), a window that moved from this cycle's
end to a week after R records a restart at R (`resetsAtMs` − 7 days, to the minute) and moves the
provider's reset there; for a `keep` provider (Claude), the same window and a figure at least 5 points
lower records a keep reset at the reading's minute. After a revert (`DELETE /api/resets` with `revert`),
detection is off for the rest of that cycle, and a reading whose window ends elsewhere is ignored
(`saved: false`, nothing moved).

`200 { "ok": true, "saved": <bool>, "cycleChanged": <bool>, "reset": { "weekday", "hour", "minute" } | null, "detectedReset": { "id", "kind", "atMs" } | null }`
· `400` invalid JSON/payload · `401` bad token · `403` wrong scope or demo mode (`demo_read_only`) ·
`409` as above · `413`/`415` bad body · `429` rate limited · `503` Redis down.

## `POST`/`PUT`/`DELETE /api/resets`

Auth: **session** + same-origin; refused in demo mode. A provider's usage resets in its current cycle
(see `lib/resets.ts` for the reset types). 1 KB body.
What the dashboard shows of them: [configuration.md](configuration.md#usage-resets).

```json
{ "providerId": "claude", "atMs": 1758549600000, "before": 80, "afterRaw": "3" }
```

`POST` records one. `atMs` is a whole minute after the current cycle's start and not after now; the kind
is the provider's reset type: a `keep` reset may fall anywhere in that range, a `restart` must come after
the cycle's last `keep` reset and moves the provider's own reset to `atMs` (a fresh cycle starts there).
`before` (0–100 or `null`) is the share used right before the reset; without it, the stored figure is
taken if it was read before `atMs`. `afterRaw` stores the figure since the reset at `atMs`.

`PUT { providerId, id, atMs?, before? }` edits a `keep` reset of the current cycle, or the `restart` the
cycle began with (its new time must stay before the cycle's first `keep` reset, and not so far back that
the cycle it starts would already be over). `DELETE { providerId,
id, revert? }` deletes one; a `restart` with `keep` resets after it is refused, and a deleted restart puts
the provider's previous own reset back unless it was changed on the settings panel since. `revert: true`
is for a reset the menu bar app's readings revealed: its before-figure becomes the current figure again
and automatic detection stops for the rest of that cycle.

`200 { "ok": true, "events": [ResetEvent…], "cycle": { "startMs", "endMs" } }` (the cycle's resets after
the change) · `400` invalid JSON/payload · `401` no session · `403` foreign origin or demo mode ·
`404 not_found` (provider or reset) · `409 outside_cycle | duplicate_reset | has_later_resets |
not_revertable` · `413`/`415` bad body · `503` Redis down.

## `GET /api/setup`

Auth: **session** (redirects `303` to `/setup` without one, rather than a JSON 401 — it's meant to be
opened as a link/download). `?os=macos|linux|windows&mode=auto|manual&group=Work&machine=win-desktop`.
Returns the Setup page's ZIP: `200 application/zip` with `Content-Disposition: attachment` · `303` no
session · `400` bad parameters · `404` multi-tenant mode · `503` Redis down. Contains no secret — see
[clients.md](clients.md#installing-from-the-setup-page). Single-user instances only.

**`POST /api/setup`** (multi-tenant mode only; session, same-origin) `{ "os", "mode", "group",
"machine", "token", "locale"? }` → the same ZIP, with a secret inside: `token` in the package's
config (`API_TOKEN` / `apiToken`), so the installer asks for nothing; the README says the package
is a secret. The page issues that token first through `POST /api/tokens` (sudo, the audit trail,
one per machine and visit); only the workspace's own live `ingest` token bound to `machine` is
taken. `400` bad parameters, no `machine`, or `invalid_token` · `401` no session · `403` foreign
origin · `404` single-user instance · `412 tenant_changed` · `503` Redis down.

## The stored API token

Single-user instances only: in multi-tenant mode there is no shared token, and every route below
answers `404`. Behind the dashboard's session, like `/api/settings`. See
[security.md](security.md) for the encryption/rotation mechanics.

- **`GET /api/api-token`** → `{ "status": { "state": "no_key"|"empty"|"unreadable"|"stored", "updatedAt", "matchesServer", "keyId", "needsReseal" } }`. `200` · `401` no session · `503` Redis down.
- **`PUT /api/api-token`** (session + same-origin) `{ "token": "…" }` — 16–512 printable ASCII
  characters, no spaces. `200 { "ok": true, "action": "created"|"updated", "status": {...} }` ·
  `400` invalid token · `401` no session · `403` foreign origin · `413`/`415` bad body ·
  `500 encryption_key_missing` · `503` Redis down.
- **`POST /api/api-token/reveal`** (session **+ sudo**, same-origin) — logs a `revealed` audit entry
  *before* answering. `200 { "token": "…" }` · `401` no session · `403` foreign origin, demo mode, or
  no sudo grant · `404 no_token` · `409 token_unreadable` · `500 encryption_key_missing` · `503`
  Redis down.
- **`GET /api/api-token/audit`** (session only) → `{ "entries": [{at, action, browser, os, userAgent, ip, session}], "currentSession" }`, newest first, up to 500 entries. `401` no session · `503` Redis down.

## Per-machine tokens

Behind the session; creating and revoking also need sudo, since the plaintext is shown once and
never again. See [clients.md](clients.md#per-machine-tokens-vs-the-master-token).

New tokens are `ur_live_` followed by 32 random bytes, base64url; tokens issued earlier start with
a bare `ur_` and keep working. Every create, revoke and rotate goes on the workspace's audit trail.

Up to 50 live tokens per workspace in multi-tenant mode, 100 on a single-user instance
(`422 too_many_tokens` with `limit` past that; see [Quotas](#quotas)).

- **`GET /api/tokens`** → `{ "tokens": [{id, label, machineId, scope, createdAt, lastUsedAt, revokedAt, createdBy}] }`
  (never the token or its hash). `401` no session · `503` Redis down.
- **`POST /api/tokens`** (session + sudo, same-origin) `{ "label": "…", "machineId"?: "…", "scope"?:
  "ingest" | "read" | "official" }` → `201 { "id", "token" }`. `scope` defaults to `"ingest"`; a `"read"` token (the
  [menu bar app](#get-apistatus)'s) only reads `GET /api/status` and `GET /api/usage`, is refused by
  `POST /api/usage` with `403 read_only_token`, and takes no `machineId`. An `"official"` token (the
  menu bar app's one key) reads the same, reports through `POST /api/usage` like an ingest token
  (bound to its `machineId` when given one), and may also upload a provider's own usage percentage
  (`POST /api/official-usage/report`). `400` invalid body · `401` no
  session · `403` foreign origin, demo mode, or no sudo grant · `413`/`415` bad body ·
  `422 too_many_tokens` (with `limit`: 50, or 100 when closed) · `503` Redis down.
- **`DELETE /api/tokens/[id]`** (session + sudo, same-origin) → `200 { "ok": true }`, idempotent.
  `401` no session · `403` foreign origin, demo mode, or no sudo grant · `404` no such token · `503`
  Redis down.
- **`POST /api/tokens/[id]/rotate`** (session + sudo, same-origin) → `200 { "id", "token" }`: a fresh
  token with the same label, machine, scope and creator; the old one is revoked in the same step.
  Rotated by someone other than its creator, it also records them (`rotatedBy`): removing either
  of them with their tokens revokes it, since both may hold a working copy.
  `404` no such token · `409 token_revoked` / `tokens_busy` (another revoke or rotate is running) ·
  `422 too_many_tokens` (200 entries, revoked ones included, until housekeeping forgets them) ·
  otherwise as `DELETE`. `DELETE` can answer `409 tokens_busy` too.
- **`GET /api/tokens/audit`** (session, the owner's) → `{ "entries": [{ "at", "action":
  "token_created" | "token_revoked" | "token_rotated", "browser", "os", "userAgent", "ip", "session",
  "token": { "id", "label", "replacement"? }, "by": login | null }], "currentSession" }`: the
  per-machine tokens' audit trail, newest first. `by` is the GitHub login in multi-tenant mode.
  `403 owner_only` for a workspace member: the trail carries other people's network details.

## Manage audit

- **`GET /api/manage/audit`** (session, the owner's) → `{ "entries": [{ "at", "action":
  "group_deleted" | "group_merged" | "provider_deleted" | "machine_deleted" | "machine_merged" |
  "restart_recorded" | "restart_edited" | "restart_deleted" | "trash_restored" | "trash_purged",
  "subject": { "kind":
  "group" | "provider" | "machine", "id", "providerId"?, "target"? }, "affected": { "events",
  "machines", "groups" } | null, "trashId": string | null, "browser", "os", "userAgent", "ip",
  "session", "by": login | null }], "currentSession" }`: the audit trail of destructive actions,
  newest first (the last 500). `subject.providerId` is a machine's provider and `subject.target` a
  merge's destination; a restart is about its provider. The entry is written in the same transaction as
  the change by `DELETE /api/groups/[group]`, `PATCH /api/groups/[group]` (a merge, not a plain rename),
  `DELETE /api/providers/[provider]`, `PATCH` (a merge) and `DELETE /api/machines/[provider]/[machine]`,
  and `POST`/`PUT`/`DELETE /api/resets` (a restart), and by `POST /api/trash/[id]/restore` and
  `DELETE /api/trash/[id]` (`trashId` names the entry); a dry run, a refused delete and a `keep` reset write
  nothing. `by` is the GitHub login in multi-tenant mode. `401` no session · `403 owner_only` for a
  workspace member: the trail carries other people's network details · `503` Redis down.

## Machines

- **`GET /api/machines`** (session) → `{ "machines": [{providerId, machineId, groupId, lastSeenAt, lastTokens, archivedAt?}] }`
  (`archivedAt`: the entry's own archive mark, see [Archived](#archived-groups-and-machines)). `401` no session · `503` Redis down.
- **`PATCH /api/machines/[provider]/[machine]`** (session, same-origin) `{ "id"?: "new-machine-id",
  "group"?: "group-id", "merge"?: true }` (at least one of `id`/`group`) renames the machine, moves it
  to another existing group, or both, with all its stored reports. Onto an id the provider already
  uses it answers `409 machine_exists`, unless `merge` is set (**needs sudo**): the two histories are
  then combined day by day, counting each day as the identity that saw more of it (snapshot mode
  only, else `409 merge_unsupported`). →
  `200 { "ok": true, "affected": {events, machines, groups} }`. `400` invalid id/body · `401` no
  session · `403` foreign origin, demo mode, or (merge) no sudo grant · `404 not_found` (no such
  machine) or `group_not_found` · `409 machine_exists` / `merge_unsupported` · `413`/`415` bad body ·
  `503` Redis down.
- **`PATCH /api/machines/[provider]/[machine]`** (session, same-origin, **no sudo**) `{ "archived": true | false }`,
  alone, archives or restores this provider's entry of the machine; nothing else changes →
  `200 { "ok": true, "changed": bool }` (`false`: it already was). `400` a mark that is not a boolean, or
  sent with `id`/`group`/`merge` · `404` no such machine.
- **`DELETE /api/machines/[provider]/[machine]`** (session **+ sudo**, same-origin) — same response
  shape. `403` also covers "no sudo grant" · `404` no such machine.
- **`POST /api/machines/prune`** (session + sudo, same-origin) — removes every machine silent longer
  than `INACTIVE_MACHINE_DAYS`, except archived ones. `200 { "ok": true, "affected": {"events": 0, "machines": N, "groups": 0} }`.

## Groups

- **`PATCH /api/groups/[group]`** (session, same-origin) `{ "id": "new-name" }` renames onto a free
  id (no sudo needed) · `{ "id": "existing", "merge": true }` merges two groups' histories (**needs
  sudo**). `200 { "ok": true, "affected": {...} }` · `400` invalid id/body · `401` no session ·
  `403` foreign origin, demo mode, or (merge) no sudo · `404` no such group · `409 group_exists` ·
  `413`/`415` bad body · `503` Redis down.
- **`PATCH /api/groups/[group]`** (session, same-origin, **no sudo**) `{ "archived": true | false }`, alone,
  archives or restores the group → `200 { "ok": true, "changed": bool }`. `400` a mark that is not a
  boolean, or sent with `id`/`merge` · `404` no such group.
- **`DELETE /api/groups/[group]`** (session + sudo, same-origin) `?force=1` required once it has
  stored reports (`409 group_has_events` otherwise). Same response shape, plus `"impact": { "events",
  "machines", "groups", "lastReportAt": ms | null, "recentMachines": n }`: what it removed, the newest
  stored report among it, and how many of its machines reported in the last 24 hours (they re-create
  the group with their next report). The reports are not deleted but kept in the trash for 30 days
  (see [Recently deleted](#recently-deleted)): `"trashId"` names the entry, and is absent when the
  group had no stored reports (nothing to restore).
- **`DELETE /api/groups/[group]?dryRun=1`** (session, same-origin, **no sudo**) — what a forced delete
  would remove, as `200 { "ok": true, "dryRun": true, "affected": {...}, "impact": {...} }`. It
  writes nothing, archives nothing and never answers `409`; the settings panel asks it before showing
  the type-the-name confirmation. `403` also covers demo mode (dry runs included) · `404` no such group.

## Providers

- **`DELETE /api/providers/[provider]`** (session + sudo, same-origin) — removes a provider outright:
  its events in every group (moved to the trash for 30 days), its machines, its official-usage figures, and every trace of it in the
  settings document. The panel only offers this once a provider is already hidden. `?force=1` required
  once it has stored events (`409 provider_has_events` otherwise). `200 { "ok": true, "affected": {...},
  "impact": {...}, "trashId"? }` (`impact` and `trashId` as for a group) · `400` invalid provider id · `401` no session · `403`
  foreign origin, demo mode, or no sudo · `404` no such provider · `503` Redis down.
- **`DELETE /api/providers/[provider]?dryRun=1`** (session, same-origin, **no sudo**) — what a forced
  delete would remove: `200 { "ok": true, "dryRun": true, "affected": {...}, "impact": {...} }`, with
  nothing written or archived and no `409`. Demo mode refuses it like every other delete.

## Archived groups and machines

A group or a machine that will not report again can be archived from the settings panel
(`lib/archived.ts`). It leaves the panel's lists, its group pickers and the setup page's, folded
under "Archived" with a Restore button; a machine also counts as archived while its group is.
Nothing is deleted: its reports, colour, past cycles and all-time shares stay on the dashboard, so
neither the archive nor the restore needs sudo or goes on the manage audit trail. A new report (a
heartbeat too) clears the mark of its group and its machine. Housekeeping and `POST
/api/machines/prune` leave archived entries alone.

## Recently deleted

A force-delete of a group or provider that has stored reports keeps its data for 30 days
(`lib/trash.ts`, [data-model.md](data-model.md#recently-deleted)).

- **`GET /api/trash`** (session; any member) → `{ "entries": [{ "id", "kind": "group" | "provider",
  "name", "deletedAt": ms, "expiresAt": ms, "by": login | null, "affected": { events, machines,
  groups } }], "retentionDays": 30 }`, newest first (at most 100). `401` no session · `503` Redis down.
- **`POST /api/trash/[id]/restore`** (session **+ sudo**, same-origin; any member) puts the entry back:
  its reports are unioned with any that arrived since (`AGGREGATE MAX`; reports past the retention are
  dropped), its index entries come back where none has been re-created, and so do its settings parts;
  the archived cycle summaries written while it was away are re-derived. → `200 { "ok": true, "kind",
  "id", "restored": { "events", "machines" }, "merged": bool, "group"?: { "id", "color", "excluded":
  [providerId] } }` (`merged`: the group or provider was live again, and the restore joined what had
  arrived since; `group` is a group restore's effective colour and exclusions). `400` invalid id · `401`
  no session · `403` foreign origin, demo mode, or no sudo grant · `404 not_found` (no such entry, or
  it expired) · `409 too_many_groups` / `too_many_providers` / `too_many_machines` (the
  [quotas](#quotas) a report is refused at, with `limit`; nothing is written) · `412 tenant_changed` ·
  `503` Redis down.
- **`DELETE /api/trash/[id]`** (session + sudo, same-origin; **the owner's only**) deletes the entry for
  good before its 30 days run out → `200 { "ok": true, "affected": { events, machines, groups } }`.
  `400` invalid id · `401` no session · `403` foreign origin, demo mode, `owner_only`, or no sudo
  grant · `404 not_found` · `412 tenant_changed` · `503` Redis down.

Both writes are on the manage audit trail (`trash_restored`, `trash_purged`).

## Alerts test

- **`POST /api/alerts/test`** (session, same-origin, rate-limited to 1 call/10s and 30/hour per workspace, 60/hour per IP)
  `{ "webhookUrl": "https://…", "format": "slack", "locale": "en" }` → `200 { "ok": true, "status": 200 }`.
  `400` bad JSON/payload · `401` no session · `403` foreign origin · `413`/`415` bad body · `429` rate
  limited · `502 { "error": "webhook_failed", "status", "detail" }` (the upstream status, `null` for a
  network failure, and the error message) · `503` Redis down.

## Sudo

- **`GET /api/auth/sudo`** (session) → `{ "mode": "pin"|"github", "numeric": true|false }` — how
  sudo is confirmed here, and whether the PIN is digits-only, for a numeric keypad. `401` no session.
- **`POST /api/auth/sudo`** (session, same-origin, PIN mode only: `404` in multi-tenant mode, where
  sudo is a GitHub sign-in, see below) `{ "pin": "…" }` → `204` granted (5 minutes).
  `401 { "error": "sudo_invalid", "attemptsLeft"? }` · `403` foreign origin · `413`/`415`/`400` bad
  body · `429 { "error": "rate_limited", "retryAfterSeconds" }` (shares the login IP limiter — see
  [security.md](security.md)) · `500 server_misconfigured` (no valid `DASHBOARD_PIN`) · `503` Redis
  down.

## GitHub sign-in

Multi-tenant mode only (`REGISTRATION=invite|open`); both answer `404` on a single-user instance.

- **`POST /api/auth/github/start`** (same-origin)
  `{ "purpose": "login"|"signup"|"join"|"sudo", "returnTo"?: "/settings", "locale"?: "hu", "code"?: "…" }` →
  `200 { "url": "https://github.com/login/oauth/authorize?…" }`, with the attempt's nonce cookie
  (`__Host-ur_oauth`, 10 minutes). The page navigates to `url` itself. `returnTo` is one of `/`,
  `/setup`, `/settings`, `/account`, `/admin`, `/workspace` (anything else means `/`); `code` is a sign-up code (`purpose: "signup"`);
  `"sudo"` needs a session; `"join"` takes a workspace invite as `code`. `400 invalid_payload` /
  `signup_code_invalid` / `invite_invalid` · `401` sudo without a
  session · `403 forbidden_origin` / `registration_closed` · `429 rate_limited` (20 per 10 minutes
  per address, shared with the callback; 300 shared by every request when no trusted proxy names
  the address) · `500 server_misconfigured` (no OAuth App configured).
- **`GET /api/auth/github/callback?code&state`** — where GitHub sends the browser back. Always
  `303` to a page of this site: the requested one on success (with the session cookie,
  `__Host-ur_session`), or `/{locale}?signin_error=<code>`: `state_invalid` (expired, used, or started in
  another browser), `github_denied`, `github_failed`, `registration_closed`, `signup_code_invalid`,
  `sudo_mismatch` (a different GitHub account than the signed-in one), `misconfigured`,
  `rate_limited`, `registration_rate_limited` (a new workspace over the per-address or the instance's
  limit; the sign-up code stays unused). A failed sudo goes back to the page that asked, with the same `?signin_error=`,
  where the unlock prompt shows it; a failed join goes back to `/{locale}/join?signin_error=`
  with `invite_invalid` (used, revoked, expired, or its workspace is switched off) or
  `invite_wrong_account` (the invite names another GitHub login; it stays unused).

## Account

Multi-tenant mode only (`404` on a single-user instance). Auth: a signed-in user's session, with or
without a workspace.

- **`GET /api/account`** → `{ "account": { "login", "createdAt", "workspaces": [{ "tenantId", "name",
  "role", "members", "current" }], "sessions": [{ "tag", "label", "createdAt", "seenAt", "current" }] } }`.
- **`DELETE /api/account`** (same-origin, sudo) → `200 { "ok": true, "workspacesDeleted",
  "workspacesLeft" }` and the session cookie cleared. `409 owns_shared_workspace` (with
  `tenantIds`): hand those workspaces over first; `409 owns_default_workspace`: the instance's
  original data is never deleted this way; `403 sudo_required`. Afterwards no key of the account or
  of its own workspaces is left (`tests/integration/account-deletion.test.ts`); a workspace it left
  keeps its audit trail's and trash's record of what the user did there, and the security counters
  (`usage:rl:*`) expire within a day.
- **`GET /api/account/export`** → `200`, a JSON file to download (`Content-Disposition: attachment`,
  gzip-encoded when the client accepts it): `{ "format": "usageratio-account-export", "version": 1,
  "generatedAt", "account": { "userId", "login", "createdAt", "lastLoginAt", "identities",
  "sessions": [{ "label", "createdAt", "seenAt" }] }, "workspaces": [{ "tenantId", "name", "role",
  "joinedAt", "data"? }] }`. `data` comes only with a workspace the user owns: `{ "record",
  "members": [{ "login", "role", "joinedAt" }], "invites": [{ "id", "createdAt", "expiresAt",
  "login" }], "keys": { "<key name without the workspace prefix>": value } }`, every key of the
  workspace as stored ([data-model.md](data-model.md), `lib/redis-keys.ts`), JSON parsed, a hash as
  an object, a list as an array, a sorted set as `[{ "member", "score" }]`. Left out: the shared API
  token, the key registry and the tokens lock; token hashes are replaced by token ids, the webhook
  URL by its mask. `429 rate_limited` (see the table above).
- **`DELETE /api/account/sessions`** (same-origin) → `200 { "ended": n }`: every session of the user,
  this one included.

## Import

**`POST /api/import`** (same-origin) loads one workspace of an account export back
(`lib/account-import.ts`). Body: `{ "format": "usageratio-account-export", "version": 1,
"workspace": { "name", "keys" } }`, where `keys` is an exported workspace's `data.keys`;
`Content-Encoding: gzip` is accepted (4 MB as sent, 64 MB inflated).

- Multi-tenant mode: a signed-in user gets a new workspace, `"<name> (import)"`. It counts against
  the owned-workspaces quota (`422 too_many_workspaces`) and the new-workspace rate limits. Unless
  `REGISTRATION=open`, only a user who already owns an active workspace may import (`403
  registration_closed`): an invite to someone else's workspace is never enough to create one. A
  user with a workspace an admin disabled cannot import at all (`403 tenant_disabled`).
- Single-user instance: the PIN session with sudo (`403 sudo_required`) loads into the instance
  itself, only while it holds no usage yet (`409 workspace_not_empty`).

What is imported: the settings (alerts off, since the export masks the webhook URL), providers,
groups, machines, official readings, usage restarts, the raw reports still inside the 70-day
window, the history (its newest 24 cycles) and the all-time ledger. Every other key is listed in
`skipped`: tokens, audit trails, the trash, alert guards, bookkeeping. Each key name is rebuilt
from validated parts, and each value must read back through the app's own parser (`400
invalid_payload` with `details` otherwise). The workspace quotas hold: `422 too_many_machines` /
`too_many_providers` / `too_many_groups` with `limit`.

`201 { "ok": true, "tenantId", "imported": { "providers", "groups", "machines", "reports",
"cycles" }, "skipped": [key names] }` · `401` no session · `403` foreign origin, demo mode · `413` too
large · `415` not JSON, or an encoding other than gzip · `429` rate limited.

## Workspace members and invites

Multi-tenant mode only (`404` on a single-user instance). Auth: a signed-in session with a
workspace; the workspace is always the session's own. Every route that changes something also needs
the stale-tab header `X-Usageratio-Tenant: <tenantId>` naming that workspace, and answers
`412 tenant_changed` when it is missing or names another one (the workspace was switched in another
tab). This holds for every session-authenticated change in multi-tenant mode, not only these routes;
the app's pages send it themselves. A member gets `403 owner_only` from the owner's routes.

- **`GET /api/workspace`** → `{ "workspace": { "tenantId", "name", "role", "you", "members": [{
  "userId", "login", "role", "joinedAt", "invitedBy" }], "invites": [{ "id", "createdAt",
  "expiresAt", "createdBy", "login" }], "quotas": { "members", "pendingInvites", "ownedWorkspaces" } } }`.
  `invites` is empty for a member.
- **`POST /api/workspace/invites`** (owner, same-origin) `{ "login"?: "octocat" }` → `201 { "url":
  "https://…/join#<code>", "entry" }`, shown once. The invite lets one person in as a member within 7
  days; with `login`, only that GitHub account. `400` not a login · `422 too_many_invites` (10 pending)
  or `too_many_members` (the workspace already has its 10 members), with `limit`. An invite accepted
  while the workspace is full sends the person back with `?signin_error=workspace_full`, and stays
  pending.
- **`DELETE /api/workspace/invites/[id]`** (owner, same-origin) → `200`; `404` for an invite that is
  not this workspace's.
- **`DELETE /api/workspace/members/[userId]?revokeTokens=1`** (owner, same-origin) → `200 { "ok": true,
  "tokensRevoked" }`. The member loses the workspace on their next request; with `revokeTokens=1` the
  machine tokens they created or rotated are revoked too. `404` not a member · `409 cannot_remove_owner` ·
  `409 members_busy` (another change to the members is running; try again).
- **`POST /api/workspace/leave`** (member, same-origin) → `200 { "ok": true, "tenantId": next | null }`;
  the session moves to the user's next workspace. Tokens they created stay. `409 owner_cannot_leave`.
- **`POST /api/workspace/transfer`** (owner, same-origin, sudo) `{ "userId" }` → `200`: that member
  becomes the owner, the old owner a member, in one transaction. `404` not a member ·
  `403 sudo_required` · `409 members_busy` · `422 too_many_workspaces` (they already own 3, with
  `limit`).
- **`POST /api/session/tenant`** (same-origin, any signed-in session) `{ "tenantId" }` → `200`: this
  browser's session switches to that workspace. `404` for a workspace the user does not belong to,
  one that does not exist, and one that is switched off alike.

## Instance admin

Multi-tenant mode, and a user whose GitHub id is in `ADMIN_GITHUB_IDS`; everyone else gets `404`.

- **`GET /api/admin`** → `{ "overview": { "usersWithWorkspace", "tenants": { "total", "active",
  "disabled" }, "rows": [{ "tenantId", "createdAt", "status", "owners", "members", "machines",
  "providers", "tokens", "lastReportAt", "keys" }] }, "signupCodes": [{ "id", "createdAt",
  "expiresAt", "createdBy", "usedAt", "usedBy" }] }` — counts only, never a workspace's data.
- **`POST /api/admin/signup-codes`** (same-origin) → `201 { "id", "url": "https://…/signup#<code>" }`,
  shown once.
- **`DELETE /api/admin/signup-codes/[id]`** (same-origin) → `200`; `404` for a used or unknown code.
- **`PATCH /api/admin/tenants/[id]`** (same-origin) `{ "status": "active" | "disabled" }` → `200`. A
  disabled workspace keeps its data; its members get nothing and its machines' tokens get
  `403 tenant_disabled`. `404` for the default workspace, an unknown one, or one being deleted.

## Housekeeping

- **`GET /api/cron/housekeeping`** — auth: **cron secret**. `?dryRun=1` reports without deleting
  anything. `200 { "report": HousekeepingReport | null, "tenants": { "processed", "failed", "pending" },
  "inactive": { "tenantsDeleted", "usersDeleted", "skipped", "pending" } | null }`
  (every tenant is housekept, the one done longest ago first, within a time budget; `report` is the
  default tenant's, null when that run failed or was not reached; `inactive` counts the workspaces and
  accounts deleted after 365 days without use, what a dry run would delete, null on a single-user
  instance or when that step failed: [security.md § Inactive accounts](security.md#inactive-accounts)) · `401` missing/wrong bearer ·
  `403 demo_read_only` in demo mode (checked before the secret, so a demo deployment refuses this even
  with a valid `CRON_SECRET`) · `500 server_misconfigured` (`CRON_SECRET` unset or under 16 characters
  — refuses to run rather than accept every request).
- **`POST /api/housekeeping`** — the settings panel's manual trigger. Auth: **session** for a dry run
  (`?dryRun=1`), **session + sudo** for a real run (it deletes index entries). Same response shape and
  report as the cron endpoint, for the signed-in tenant only (`tenants` is not part of it). See [data-model.md](data-model.md) for exactly what's pruned.

## Export

- **`GET /api/export`** — auth: **session** (a read, so it also works in demo mode).
  `?format=csv|json&cycle=current|previous&provider=<id>` (`cycle` defaults to `current`; `provider`
  defaults to every visible provider). Response: `200`, a file download
  (`Content-Disposition: attachment`).
  - CSV columns: `provider,groupId,machineId,timestamp,tokens,checkpoint,models,costUsd`.
  - JSON shape: `{ generatedAt, timeZone, cycle: {start, end}, providers: [{id, label, cycle: {start, end}, events, history}] }`
    — the top-level `cycle` is the earliest provider's, `providers[].cycle` the provider's own window
    of the requested cycle; `events` are that window's raw reports, `history` is every archived cycle for that
    provider (not filtered to the requested cycle).
  - `400` bad query · `401` no session · `403 owner_only` (in a multi-tenant workspace only its owner
    exports) · `404` unknown provider · `429 rate_limited` (60/hour per workspace, 120/hour per IP) ·
    `503` Redis down.

## CSP report

- **`POST /api/csp-report`** — auth: **none** (browsers send these unprompted, often with no
  `Origin`). Accepts `application/csp-report` (legacy) or `application/reports+json` (the Reporting
  API); every violation is logged as `csp.violation` and nothing else happens to it. `204` always ·
  `413` over 8 KB · `415` any other content type · `429` over 20/minute from one IP or 300/minute in
  total, whatever the content type (in-process counters, so it keeps working even if Redis is down). See
  [security.md](security.md#content-security-policy) for the `SECURITY_CSP` rollout this feeds.
