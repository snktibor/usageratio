import { describe, expect, it } from "vitest";
import { draftFrom, toRequest, withLabels } from "@/components/settings/draft";
import { getConfig } from "@/lib/config";
import { buildProviderDashboards } from "@/lib/dashboard";
import { handedOverProviders, isSuperseded, parseHandover, parseHandovers, serializeHandover } from "@/lib/handover";
import {
  accountLabel,
  accountOf,
  baseProviderId,
  labelProviders,
  MAX_ACCOUNTS,
  mergeProviderIds,
  normalizeProviderId,
  providerLabel,
} from "@/lib/providers";
import { buildSettingsView, parseSettingsUpdate, resolveConfig } from "@/lib/settings";

const WORK = "claude~3fa94c0b12de";
const HOME = "claude~0123456789ab";

describe("account ids", () => {
  it("are a provider, a tilde and 12 hex digits; everything else stays as it was", () => {
    expect(normalizeProviderId(" Claude~3FA94C0B12DE ")).toBe(WORK);
    expect(normalizeProviderId("claude")).toBe("claude");
    for (const bad of [
      "claude~",
      "claude~3fa94c0b12d",
      "claude~3fa94c0b12dez",
      "~3fa94c0b12de",
      "claude~xyz94c0b12de",
    ]) {
      expect(normalizeProviderId(bad)).toBeNull();
    }
    expect(normalizeProviderId("claude~3fa94c0b12de~3fa94c0b12de")).toBeNull();
    expect(normalizeProviderId("bad/x~3fa94c0b12de")).toBeNull();
  });

  it("split into their provider and account", () => {
    expect(baseProviderId(WORK)).toBe("claude");
    expect(accountOf(WORK)).toBe("3fa94c0b12de");
    expect(baseProviderId("claude")).toBe("claude");
    expect(accountOf("claude")).toBeNull();
    expect(providerLabel(WORK)).toBe("Claude");
    expect(providerLabel("openai~0123456789ab")).toBe("OpenAI");
  });

  it("are labelled by their name, else the start of their hash; the provider says so next to its accounts", () => {
    const labels = labelProviders(["claude", WORK, HOME, "deepseek"], { [WORK]: "Work" }, "no account");
    expect(labels).toEqual({
      claude: { label: "Claude · no account", provider: "Claude", account: "no account" },
      [WORK]: { label: "Claude · Work", provider: "Claude", account: "Work" },
      [HOME]: { label: "Claude · 012345", provider: "Claude", account: "012345" },
      deepseek: { label: "DeepSeek", provider: "DeepSeek", account: null },
    });
    // Without any of its accounts listed, the provider is just itself.
    expect(labelProviders(["claude"], {}, "no account").claude?.label).toBe("Claude");
    expect(accountLabel(WORK, { [WORK]: "Work" })).toBe("Claude · Work");
    expect(accountLabel("claude", {})).toBe("Claude");
  });

  it("are listed next to their provider, where the first of them came", () => {
    expect(mergeProviderIds(["claude", "openai", HOME, "deepseek", "openai~0123456789ab", WORK])).toEqual([
      "claude",
      HOME,
      WORK,
      "openai",
      "openai~0123456789ab",
      "deepseek",
    ]);
    expect(mergeProviderIds([WORK, "openai", "claude"])).toEqual([WORK, "claude", "openai"]);
  });

  it("raise the store-wide cap above the per-report one", () => {
    const ids = Array.from({ length: MAX_ACCOUNTS + 5 }, (_, i) => `claude~${String(i).padStart(12, "0")}`);
    expect(mergeProviderIds(ids)).toHaveLength(MAX_ACCOUNTS);
  });
});

describe("handovers", () => {
  const handovers = parseHandovers({
    "claude:mac": serializeHandover({ atMs: 2000, fromMs: 1000 }),
    "claude:bad": "not json",
  });

  it("round-trip, and ignore what does not parse", () => {
    expect([...handovers.keys()]).toEqual(["claude:mac"]);
    expect(parseHandover('{"at":1,"from":2}')).toBeNull();
    expect(parseHandover({ at: 5, from: 1 })).toEqual({ atMs: 5, fromMs: 1 });
  });

  it("supersede only the machine's readings without an account, from the cycle start up to the handover", () => {
    expect(isSuperseded(handovers, "claude", "mac", 999)).toBe(false);
    expect(isSuperseded(handovers, "claude", "mac", 1000)).toBe(true);
    expect(isSuperseded(handovers, "claude", "mac", 1999)).toBe(true);
    expect(isSuperseded(handovers, "claude", "mac", 2000)).toBe(false);
    expect(isSuperseded(handovers, "claude", "pc", 1500)).toBe(false);
    expect(isSuperseded(handovers, WORK, "mac", 1500)).toBe(false);
  });

  it("come from every provider a report names an account of", () => {
    expect(handedOverProviders(["claude", WORK, HOME, "openai~0123456789ab", "deepseek"])).toEqual([
      "claude",
      "openai",
    ]);
  });
});

describe("accounts on the settings panel and the dashboard", () => {
  const config = resolveConfig(
    getConfig({}),
    JSON.stringify({ limits: { claude: 5, [WORK]: 7, [HOME]: 9 }, accountNames: { [WORK]: "Work" } }),
    ["claude", WORK, HOME],
  );

  it("draft the names, label them as typed, and send them back the way the server accepts", () => {
    const draft = draftFrom(buildSettingsView(config, [], ["claude", WORK, HOME]));
    expect(draft.providers.map((provider) => provider.accountName)).toEqual(["", "Work", ""]);
    const renamed = {
      ...draft,
      providers: draft.providers.map((provider) =>
        provider.id === HOME ? { ...provider, accountName: "  Home  " } : provider,
      ),
    };
    expect(withLabels(renamed, "no account").providers.map((provider) => provider.label)).toEqual([
      "Claude · no account",
      "Claude · Work",
      "Claude · Home",
    ]);
    const result = toRequest(renamed);
    if ("problem" in result) throw new Error(result.problem.code);
    expect(result.request.accountNames).toEqual({ [WORK]: "Work", [HOME]: "Home" });
    expect(parseSettingsUpdate(result.request).ok).toBe(true);

    const tooLong = {
      ...renamed,
      providers: renamed.providers.map((provider) =>
        provider.id === WORK ? { ...provider, accountName: "x".repeat(41) } : provider,
      ),
    };
    expect(toRequest(tooLong)).toMatchObject({ problem: { code: "invalid_account_name" } });
  });

  it("give every dashboard its label, and its provider's apart for the picker to group by", () => {
    const dashboards = buildProviderDashboards(
      new Date("2026-09-23T00:00:00Z"),
      config,
      ["claude", WORK, HOME],
      { eventsByProvider: {}, groups: [], machines: [] },
      new Map(),
      undefined,
      "fiók nélkül",
    );
    expect(dashboards.map(({ id, label, providerLabel }) => [id, label, providerLabel])).toEqual([
      ["claude", "Claude · fiók nélkül", "Claude"],
      [WORK, "Claude · Work", "Claude"],
      [HOME, "Claude · 012345", "Claude"],
    ]);
  });
});
