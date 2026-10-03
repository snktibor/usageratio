"use client";

import { useTranslations } from "next-intl";
import type { DraftProvider } from "@/components/settings/draft";
import { FIELD } from "@/components/ui/classes";
import { ToggleChip } from "@/components/ui/toggle-chip";
import { accountOf, MAX_ACCOUNT_NAME_LENGTH, SHORT_ACCOUNT_LENGTH } from "@/lib/providers";

/**
 * Which providers the dashboard shows, and the names of their accounts.
 * Deleting one lives in the danger zone at the bottom (danger-section.tsx).
 */
export function AccountsSection({
  titleId,
  providers,
  visibleCount,
  onToggle,
  onRename,
}: {
  titleId: string;
  providers: DraftProvider[];
  visibleCount: number;
  onToggle: (id: string, visible: boolean) => void;
  onRename: (id: string, accountName: string) => void;
}) {
  const t = useTranslations("Settings");
  const accounts = providers.flatMap((provider) => {
    const account = accountOf(provider.id);
    return account === null ? [] : [{ provider, code: account.slice(0, SHORT_ACCOUNT_LENGTH) }];
  });

  return (
    <section aria-labelledby={`${titleId}-providers`}>
      <h3 id={`${titleId}-providers`} className="font-medium">
        {t("providers_heading")}
      </h3>
      <p className="mt-1 text-sm text-ink-3">{t("providers_explanation")}</p>
      <div role="group" aria-label={t("providers_visible_aria")} className="mt-3 flex flex-wrap gap-2">
        {providers.map((provider) => {
          const isLastVisible = provider.visible && visibleCount === 1;
          return (
            <ToggleChip
              key={provider.id}
              checked={provider.visible}
              onChange={(checked) => onToggle(provider.id, checked)}
              disabled={isLastVisible}
              title={isLastVisible ? t("providers_last_visible") : undefined}
            >
              {provider.label}
            </ToggleChip>
          );
        })}
      </div>
      <p className="mt-3 text-sm text-ink-3">{t("providers_hidden_explanation")}</p>

      {accounts.length > 0 && (
        <>
          {/* An h4: the panel hides this section's h3, which repeats the group's own title. */}
          <h4 id={`${titleId}-accounts`} className="mt-8 font-medium">
            {t("account_names_heading")}
          </h4>
          <p className="mt-1 text-sm text-ink-3">{t("account_names_explanation")}</p>
          <ul aria-labelledby={`${titleId}-accounts`} className="mt-3 border-t border-hairline">
            {accounts.map(({ provider, code }) => (
              <li
                key={provider.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-hairline py-2.5"
              >
                <span className="min-w-0 grow basis-40 text-ink-2">
                  {provider.providerLabel} <span className="font-mono text-sm text-ink-3">{code}</span>
                </span>
                <input
                  type="text"
                  value={provider.accountName}
                  maxLength={MAX_ACCOUNT_NAME_LENGTH}
                  placeholder={t("account_name_placeholder")}
                  aria-label={t("account_name_aria", { code: `${provider.providerLabel} ${code}` })}
                  onChange={(event) => onRename(provider.id, event.target.value)}
                  className={`${FIELD} w-full min-w-0 sm:w-56`}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
