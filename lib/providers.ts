/** At most this many providers (or accounts) in one report. */
export const MAX_PROVIDERS = 20;

/**
 * At most this many provider/account ids in the whole store: the registry
 * (`usage:providers`) and the settings document. Larger than MAX_PROVIDERS
 * since one provider may be several accounts, reported by different machines.
 */
export const MAX_ACCOUNTS = 40;

/**
 * Separates a provider from its account in an account id: `claude~3fa94c0b12de`.
 * No provider id can hold it (a client's slug keeps only [a-z0-9._-]), it is
 * unreserved in URLs, and it keeps clear of the ":" that Redis fields use.
 */
export const ACCOUNT_SEPARATOR = "~";

/** The account part: the first 12 hex digits of a hash the client makes (clients/shared/ccusage-providers.cjs). */
export const ACCOUNT_HASH_LENGTH = 12;

/** How much of the account hash names an account that has no name of its own yet. */
export const SHORT_ACCOUNT_LENGTH = 6;

/** The longest display name an account can be given on the settings panel. */
export const MAX_ACCOUNT_NAME_LENGTH = 40;

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const ACCOUNT_PATTERN = new RegExp(`^[0-9a-f]{${ACCOUNT_HASH_LENGTH}}$`);

/**
 * Display labels for known provider ids, including a couple of aliases
 * (`anthropic`, `google`) that never come out of the client's provider
 * registry (clients/shared/ccusage-providers.cjs) but may still show up from
 * an older report or a manual --providers override. Every id that registry
 * can return needs an entry here; tests/client-parser.test.ts checks that.
 * An account id (`claude~…`) takes its provider's label.
 */
export const PROVIDER_LABELS: Record<string, string> = {
  anthropic: "Claude",
  claude: "Claude",
  deepseek: "DeepSeek",
  gemini: "Gemini",
  google: "Gemini",
  kimi: "Kimi",
  meta: "Meta",
  mistral: "Mistral",
  openai: "OpenAI",
  qwen: "Qwen",
  xai: "xAI",
};

/**
 * Provider/account id used in payload objects and Redis keys: a provider
 * (`claude`), or one account of it (`claude~3fa94c0b12de`). Both are the same
 * kind of thing everywhere downstream — each has its own events, budget,
 * sub-limits, official figure and history — so an account needs no key or
 * field of its own.
 */
export function normalizeProviderId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim().toLowerCase();
  if (id.length < 1 || id.length > 64) return null;
  const separator = id.indexOf(ACCOUNT_SEPARATOR);
  if (separator < 0) return PROVIDER_ID_PATTERN.test(id) ? id : null;
  const base = id.slice(0, separator);
  const account = id.slice(separator + 1);
  return PROVIDER_ID_PATTERN.test(base) && ACCOUNT_PATTERN.test(account) ? id : null;
}

/** `claude~3fa94c0b12de` → `claude`; a provider id without an account stays as it is. */
export function baseProviderId(providerId: string): string {
  const separator = providerId.indexOf(ACCOUNT_SEPARATOR);
  return separator < 0 ? providerId : providerId.slice(0, separator);
}

/** `claude~3fa94c0b12de` → `3fa94c0b12de`; null for a provider id without an account. */
export function accountOf(providerId: string): string | null {
  const separator = providerId.indexOf(ACCOUNT_SEPARATOR);
  return separator < 0 ? null : providerId.slice(separator + 1);
}

export function isAccountId(providerId: string): boolean {
  return accountOf(providerId) !== null;
}

/** The provider's own label; for an account id, its provider's ("Claude"). */
export function providerLabel(providerId: string): string {
  const base = baseProviderId(providerId);
  const known = PROVIDER_LABELS[base];
  if (known) return known;
  return base
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** A name typed on the settings panel, trimmed; null when empty or too long. */
export function normalizeAccountName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  return name.length >= 1 && name.length <= MAX_ACCOUNT_NAME_LENGTH ? name : null;
}

/** What names one provider/account on screen. */
export interface AccountLabel {
  /** The whole label, e.g. "Claude · Work", or "Claude · no account" next to Claude's accounts. */
  label: string;
  /** The provider's own label: "Claude". */
  provider: string;
  /**
   * The account's part of it: its name from the settings, else the start of
   * its hash. For a provider id without an account: `unaccounted` when the
   * same provider also has accounts, null otherwise.
   */
  account: string | null;
}

/**
 * Labels for `providerIds`, as listed together (a picker, a list). An account
 * shows its name (`accountNames`), or the start of its hash until it has one.
 * The provider id without an account keeps the provider's plain label, unless
 * some of its accounts are listed too: then it says `unaccounted` (a
 * translated "no account"), so the two are never told apart by absence alone.
 */
export function labelProviders(
  providerIds: string[],
  accountNames: Record<string, string>,
  unaccounted: string,
): Record<string, AccountLabel> {
  const withAccounts = new Set(providerIds.filter(isAccountId).map(baseProviderId));
  const labels: Record<string, AccountLabel> = {};
  for (const id of providerIds) {
    const provider = providerLabel(id);
    const account = accountOf(id);
    const part =
      account !== null
        ? Object.hasOwn(accountNames, id)
          ? accountNames[id]!
          : account.slice(0, SHORT_ACCOUNT_LENGTH)
        : withAccounts.has(id)
          ? unaccounted
          : null;
    labels[id] = { label: part === null ? provider : `${provider} · ${part}`, provider, account: part };
  }
  return labels;
}

/** One id's label alone ("Claude · Work"; a provider without an account stays "Claude"): for a message, not a list. */
export function accountLabel(providerId: string, accountNames: Record<string, string>): string {
  return labelProviders([providerId], accountNames, "")[providerId]!.label;
}

/**
 * Stable union: first appearance wins, invalid/duplicate ids are skipped; empty when nothing is known.
 * A provider's ids (itself and its accounts) are then kept together, where the first of them came:
 * "claude, openai, claude~…" lists as "claude, claude~…, openai".
 */
export function mergeProviderIds(...sources: Iterable<string>[]): string[] {
  const result: string[] = [];
  for (const source of sources) {
    for (const value of source) {
      const id = normalizeProviderId(value);
      if (id && !result.includes(id)) result.push(id);
      if (result.length === MAX_ACCOUNTS) return groupByProvider(result);
    }
  }
  return groupByProvider(result);
}

function groupByProvider(ids: string[]): string[] {
  const byProvider = new Map<string, string[]>();
  for (const id of ids) {
    const base = baseProviderId(id);
    const list = byProvider.get(base);
    if (list) list.push(id);
    else byProvider.set(base, [id]);
  }
  return [...byProvider.values()].flat();
}
