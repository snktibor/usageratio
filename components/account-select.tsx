"use client";

/** One entry of the AI-account picker: a provider, or one account of it. */
export interface AccountOption {
  id: string;
  /** The whole label: "Claude · Work". */
  label: string;
  /** The provider's own label, "Claude": the entries of a provider with several are grouped under it. */
  providerLabel: string;
  /** The account's part: "Work", "3fa94c", "no account"; null for a provider alone. */
  accountLabel: string | null;
}

const SELECT =
  "max-w-full rounded-md border border-rule bg-page px-3 py-2 font-medium text-ink outline-none transition-colors hover:border-ink-3 focus:border-ink-3";

/**
 * The AI-account picker. A provider with several entries (its accounts, and
 * itself without one) gets a group of its own, its entries named by their
 * account part; any other provider is a plain entry. The order is the one
 * given, each group placed where its first entry is.
 */
export function AccountSelect({
  id,
  value,
  options,
  onChange,
}: {
  /** For the `<label htmlFor>` that names it. */
  id: string;
  value: string;
  options: AccountOption[];
  onChange: (id: string) => void;
}) {
  const byProvider = new Map<string, AccountOption[]>();
  for (const option of options) {
    const list = byProvider.get(option.providerLabel);
    if (list) list.push(option);
    else byProvider.set(option.providerLabel, [option]);
  }

  return (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={SELECT}>
      {[...byProvider].map(([providerLabel, list]) =>
        list.length > 1 ? (
          <optgroup key={providerLabel} label={providerLabel}>
            {list.map((option) => (
              <option key={option.id} value={option.id}>
                {option.accountLabel ?? option.label}
              </option>
            ))}
          </optgroup>
        ) : (
          <option key={list[0]!.id} value={list[0]!.id}>
            {list[0]!.label}
          </option>
        ),
      )}
    </select>
  );
}
