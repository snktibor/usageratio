import { describe, expect, it } from "vitest";
import { MAX_MACHINES } from "@/lib/config";
import { MAX_ACCOUNTS } from "@/lib/providers";
import { getMemoryStoreForTests, getRedis } from "@/lib/redis";
import { KEYS } from "@/lib/redis-keys";
import { MAX_GROUPS } from "@/lib/settings";
import { loadEvents, loadIndexes, loadOldestReportTime, storeReport } from "@/lib/usage-store";
import { parseUsageReport, type UsageReport } from "@/lib/validation";
import { useRedis } from "./helpers/redis-fixture";

const NOW = new Date("2026-09-23T00:00:00Z");
const OPTIONS = { now: NOW, maxClockSkewMinutes: 10, retentionDays: 70, timeZone: "UTC" };
const GROUPS = [{ groupId: "Personal", color: null, firstSeenAt: 0 }];

function report(body: Record<string, unknown>): UsageReport {
  const parsed = parseUsageReport(
    {
      machineId: "mac",
      groupId: "Personal",
      providers: { claude: 1234 },
      timestamp: "2026-09-22T10:00:00Z",
      ...body,
    },
    OPTIONS,
  );
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.report;
}

/** `storeReport`, asserting it was not refused by a registry cap. */
async function storeOk(...args: Parameters<typeof storeReport>) {
  const result = await storeReport(...args);
  if (!result.ok) throw new Error(`storeReport refused: ${result.refused} (limit ${result.limit})`);
  return result;
}

describe("storeReport — duplicate detection", () => {
  useRedis();

  it("stores a report once; the identical retry is a duplicate that changes nothing", async () => {
    const first = await storeReport(report({}), NOW, 70, null);
    expect(first).toEqual({ ok: true, duplicate: false, newGroup: true, newProviders: ["claude"], heartbeat: false });

    const second = await storeReport(report({}), NOW, 70, null);
    expect(second).toEqual({ ok: true, duplicate: true, newGroup: false, newProviders: [], heartbeat: false });

    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    expect(eventsByProvider.claude).toHaveLength(1);
  });

  it("is not a duplicate when the machine, the tokens or the time differ", async () => {
    await storeReport(report({}), NOW, 70, null);
    expect((await storeOk(report({ providers: { claude: 9999 } }), NOW, 70, null)).duplicate).toBe(false);
    expect((await storeOk(report({ machineId: "other" }), NOW, 70, null)).duplicate).toBe(false);
    expect((await storeOk(report({ timestamp: "2026-09-22T11:00:00Z" }), NOW, 70, null)).duplicate).toBe(false);
  });

  it("is a duplicate only once every one of its providers' events was already stored", async () => {
    await storeReport(report({ providers: { claude: 100, deepseek: 50 } }), NOW, 70, null);
    // Claude repeats exactly, DeepSeek does not: not a duplicate overall, and both providers are already known.
    const mixed = await storeOk(report({ providers: { claude: 100, deepseek: 999 } }), NOW, 70, null);
    expect(mixed.duplicate).toBe(false);
    expect(mixed.newProviders).toEqual([]);

    const repeat = await storeOk(report({ providers: { claude: 100, deepseek: 999 } }), NOW, 70, null);
    expect(repeat.duplicate).toBe(true);
  });
});

describe("loadOldestReportTime", () => {
  useRedis();

  it("is null before any report, then the oldest report over every provider and group", async () => {
    const groups = [...GROUPS, { groupId: "Work", color: null, firstSeenAt: 0 }];
    expect(await loadOldestReportTime(["claude", "deepseek"], groups)).toBeNull();

    await storeOk(report({ timestamp: "2026-09-22T10:00:00Z" }), NOW, 70, null);
    await storeOk(
      report({ groupId: "Work", providers: { deepseek: 5 }, timestamp: "2026-09-21T08:00:00Z" }),
      NOW,
      70,
      null,
    );
    await storeOk(report({ timestamp: "2026-09-22T12:00:00Z" }), NOW, 70, null);

    expect(await loadOldestReportTime(["claude", "deepseek"], groups)).toBe(Date.parse("2026-09-21T08:00:00Z"));
    expect(await loadOldestReportTime(["claude"], groups)).toBe(Date.parse("2026-09-22T10:00:00Z"));
  });
});

describe("storeReport — cost (an opt-in API-list-price estimate)", () => {
  useRedis();

  it("round-trips the cost estimate and its split by model, alongside tokens", async () => {
    const withCost = report({
      providers: { claude: 1000 },
      costs: { claude: 4.5678 },
      modelCosts: { claude: { "claude-opus-4-5": 4.5678 } },
    });
    await storeOk(withCost, NOW, 70, null);

    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    expect(eventsByProvider.claude).toEqual([
      {
        machineId: "mac",
        groupId: "Personal",
        tokens: 1000,
        ts: withCost.timestampMs,
        costUsd: 4.5678,
        modelCosts: { "claude-opus-4-5": 4.5678 },
      },
    ]);
  });

  it("stores no cost fields at all for a report that never sent one (an opted-out or older client)", async () => {
    await storeOk(report({ providers: { claude: 500 } }), NOW, 70, null);

    const raw = await getRedis().zrange<string[]>(KEYS.events("claude", "Personal"), 0, -1);
    const member = JSON.parse(raw[0]!);
    expect(member).not.toHaveProperty("$");
    expect(member).not.toHaveProperty("$b");

    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    expect(eventsByProvider.claude![0]).not.toHaveProperty("costUsd");
    expect(eventsByProvider.claude![0]).not.toHaveProperty("modelCosts");
  });

  it("reads a legacy member (written before cost existed) as having no cost, rather than failing", async () => {
    await getRedis().zadd(KEYS.events("claude", "Personal"), {
      score: 1000,
      member: JSON.stringify({ m: "old-mac", t: 500, ts: 1000 }),
    });
    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    expect(eventsByProvider.claude).toEqual([{ machineId: "old-mac", groupId: "Personal", tokens: 500, ts: 1000 }]);
  });

  it("never puts a cost on a day's checkpoint, even when the report that brought it in had one", async () => {
    const cycle = { timeZone: "UTC", startMs: Date.parse("2026-09-20T00:00:00Z") };
    const withDays = report({
      providers: { claude: 1200 },
      costs: { claude: 6 },
      days: {
        "2026-09-21": { providers: { claude: 1000 } },
        "2026-09-22": { providers: { claude: 200 } },
      },
    });
    await storeReport(withDays, NOW, 70, cycle);

    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    const checkpoint = eventsByProvider.claude!.find((event) => event.checkpoint);
    expect(checkpoint).toBeDefined();
    expect(checkpoint).not.toHaveProperty("costUsd");
    expect(checkpoint).not.toHaveProperty("modelCosts");
  });
});

describe("storeReport — day checkpoints", () => {
  useRedis();
  const cycle = { timeZone: "UTC", startMs: Date.parse("2026-09-20T00:00:00Z") };

  it("stores a checkpoint for each finished day, but not for the one still running", async () => {
    const withDays = report({
      providers: { claude: 1200 },
      days: {
        "2026-09-21": { providers: { claude: 1000 } },
        "2026-09-22": { providers: { claude: 200 } },
      },
    });
    await storeReport(withDays, NOW, 70, cycle);

    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    const checkpoints = eventsByProvider.claude!.filter((event) => event.checkpoint);
    expect(checkpoints).toEqual([
      { machineId: "mac", groupId: "Personal", tokens: 1000, ts: Date.parse("2026-09-22T00:00:00Z"), checkpoint: true },
    ]);
    // The report itself, plus the one finished day's checkpoint: nothing for the day in progress.
    expect(eventsByProvider.claude).toHaveLength(2);
  });

  it("stores the report alone when there is no cycle to bound the checkpoints", async () => {
    const withDays = report({
      providers: { claude: 1200 },
      days: {
        "2026-09-21": { providers: { claude: 1000 } },
        "2026-09-22": { providers: { claude: 200 } },
      },
    });
    // A failed settings read (lib/ingest.ts) passes `null`: the report is stored, checkpoints are skipped.
    await storeReport(withDays, NOW, 70, null);
    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    expect(eventsByProvider.claude).toHaveLength(1);
    expect(eventsByProvider.claude![0]!.checkpoint).toBeUndefined();
  });

  it("does not repeat a checkpoint a later report brings again", async () => {
    const first = report({
      providers: { claude: 1200 },
      days: {
        "2026-09-21": { providers: { claude: 1000 } },
        "2026-09-22": { providers: { claude: 200 } },
      },
    });
    await storeReport(first, NOW, 70, cycle);

    const second = report({
      providers: { claude: 1500 },
      timestamp: "2026-09-22T14:00:00Z",
      days: {
        "2026-09-21": { providers: { claude: 1000 } },
        "2026-09-22": { providers: { claude: 500 } },
      },
    });
    await storeReport(second, NOW, 70, cycle);

    const { eventsByProvider } = await loadEvents(["claude"], GROUPS, 0);
    // Two report events (10:00 and 14:00) plus one checkpoint: the day-21 checkpoint is identical both
    // times (same machine, tokens and moment), so ZADD NX skips the retry rather than storing it twice.
    expect(eventsByProvider.claude).toHaveLength(3);
    expect(eventsByProvider.claude!.filter((event) => event.checkpoint)).toHaveLength(1);
  });
});

describe("storeReport — heartbeat (an empty providers snapshot)", () => {
  useRedis();

  it("registers the group and writes nothing else", async () => {
    const result = await storeReport(report({ providers: {} }), NOW, 70, null);
    expect(result).toEqual({ ok: true, duplicate: false, newGroup: true, newProviders: [], heartbeat: true });

    const indexes = await loadIndexes();
    expect(indexes.groups.map((group) => group.groupId)).toEqual(["Personal"]);
    expect(indexes.providers).toEqual([]);
    expect(indexes.machines).toEqual([]);
    expect(getMemoryStoreForTests()?.keys()).toEqual(["usage:groups"]);
  });

  it("a second heartbeat of an already-known group is not a new group, and still writes nothing else", async () => {
    await storeReport(report({ providers: {} }), NOW, 70, null);
    const again = await storeReport(report({ providers: {}, machineId: "other" }), NOW, 70, null);
    expect(again).toEqual({ ok: true, duplicate: false, newGroup: false, newProviders: [], heartbeat: true });
    expect(getMemoryStoreForTests()?.keys()).toEqual(["usage:groups"]);
  });

  it("a real report after a heartbeat registers its provider and machine as usual", async () => {
    await storeReport(report({ providers: {} }), NOW, 70, null);
    const real = await storeReport(report({ providers: { claude: 500 } }), NOW, 70, null);
    expect(real).toEqual({ ok: true, duplicate: false, newGroup: false, newProviders: ["claude"], heartbeat: false });

    const indexes = await loadIndexes();
    expect(indexes.providers.map((provider) => provider.providerId)).toEqual(["claude"]);
    expect(indexes.machines).toHaveLength(1);
  });
});

describe("storeReport — machine mode and interval", () => {
  useRedis();

  it("defaults a machine to auto/null and omits both fields from the stored entry", async () => {
    await storeOk(report({}), NOW, 70, null);
    const indexes = await loadIndexes();
    expect(indexes.machines).toEqual([
      expect.objectContaining({ machineId: "mac", mode: "auto", intervalMinutes: null }),
    ]);

    const raw = await getRedis().hget<string>("usage:machines", "claude:mac");
    expect(JSON.parse(raw!)).not.toHaveProperty("md");
    expect(JSON.parse(raw!)).not.toHaveProperty("iv");
  });

  it("stores a manual machine's mode, and an auto machine's own interval", async () => {
    await storeOk(report({ machineId: "phone", mode: "manual" }), NOW, 70, null);
    await storeOk(report({ machineId: "server", mode: "auto", intervalMinutes: 30 }), NOW, 70, null);

    const indexes = await loadIndexes();
    const byId = new Map(indexes.machines.map((machine) => [machine.machineId, machine]));
    expect(byId.get("phone")).toEqual(
      expect.objectContaining({ machineId: "phone", mode: "manual", intervalMinutes: null }),
    );
    expect(byId.get("server")).toEqual(
      expect.objectContaining({ machineId: "server", mode: "auto", intervalMinutes: 30 }),
    );

    const rawPhone = await getRedis().hget<string>("usage:machines", "claude:phone");
    expect(JSON.parse(rawPhone!)).toMatchObject({ md: "manual" });
    expect(JSON.parse(rawPhone!)).not.toHaveProperty("iv");

    const rawServer = await getRedis().hget<string>("usage:machines", "claude:server");
    expect(JSON.parse(rawServer!)).toMatchObject({ iv: 30 });
    expect(JSON.parse(rawServer!)).not.toHaveProperty("md");
  });

  it("reads an entry stored before mode/interval existed as auto/null (production Redis)", async () => {
    await getRedis().hset("usage:machines", { "claude:old-mac": JSON.stringify({ g: "Personal", ts: 1000, t: 500 }) });
    const indexes = await loadIndexes();
    expect(indexes.machines).toEqual([
      expect.objectContaining({ machineId: "old-mac", mode: "auto", intervalMinutes: null }),
    ]);
  });

  it("ignores a damaged interval value and falls back to null", async () => {
    await getRedis().hset("usage:machines", {
      "claude:weird": JSON.stringify({ g: "Personal", ts: 1000, t: 500, iv: -5 }),
    });
    const indexes = await loadIndexes();
    expect(indexes.machines).toEqual([
      expect.objectContaining({ machineId: "weird", mode: "auto", intervalMinutes: null }),
    ]);
  });
});

describe("storeReport — registry caps", () => {
  useRedis();

  it("refuses a brand new group once MAX_GROUPS is reached, but keeps taking reports for an existing one", async () => {
    for (let i = 0; i < MAX_GROUPS; i++) {
      await storeOk(report({ groupId: `Group ${i}`, providers: {} }), NOW, 70, null);
    }
    expect((await storeReport(report({ groupId: "Group 0", providers: {} }), NOW, 70, null)).ok).toBe(true);

    const refused = await storeReport(report({ groupId: "Group new", providers: {} }), NOW, 70, null);
    expect(refused).toEqual({ ok: false, refused: "too_many_groups", limit: MAX_GROUPS });
  });

  it("refuses a brand new provider once MAX_ACCOUNTS is reached, but keeps taking reports for an existing one", async () => {
    for (let i = 0; i < MAX_ACCOUNTS; i++) {
      await storeOk(report({ providers: { [`provider${i}`]: 10 } }), NOW, 70, null);
    }
    expect((await storeReport(report({ providers: { provider0: 20 } }), NOW, 70, null)).ok).toBe(true);

    const refused = await storeReport(report({ providers: { brandnew: 10 } }), NOW, 70, null);
    expect(refused).toEqual({ ok: false, refused: "too_many_providers", limit: MAX_ACCOUNTS });
  });

  it("refuses a brand new machine once MAX_MACHINES is reached, but keeps taking reports for an existing one", async () => {
    for (let i = 0; i < MAX_MACHINES; i++) {
      await storeOk(report({ machineId: `m${i}` }), NOW, 70, null);
    }
    expect((await storeReport(report({ machineId: "m0" }), NOW, 70, null)).ok).toBe(true);

    const refused = await storeReport(report({ machineId: "brand-new-machine" }), NOW, 70, null);
    expect(refused).toEqual({ ok: false, refused: "too_many_machines", limit: MAX_MACHINES });
  });

  it("a heartbeat only ever checks the group cap: it never touches providers or machines", async () => {
    for (let i = 0; i < MAX_ACCOUNTS; i++) {
      await storeOk(report({ providers: { [`provider${i}`]: 10 } }), NOW, 70, null);
    }
    // Providers (and their "provider:mac" machines) are already at their cap; a heartbeat still goes through.
    const heartbeat = await storeReport(report({ providers: {}, machineId: "another" }), NOW, 70, null);
    expect(heartbeat).toEqual({ ok: true, duplicate: false, newGroup: false, newProviders: [], heartbeat: true });
  });
});

describe("accounts and the handover from a provider without one", () => {
  useRedis();
  const WORK = "claude~3fa94c0b12de";
  const HOME = "claude~0123456789ab";
  // The cycle the reports below fall in starts on 2026-09-21; the one before, on 2026-09-14.
  const CYCLE = { timeZone: "UTC", startMs: Date.parse("2026-09-21T00:00:00Z") };

  it("stores an account like any provider: its own events and machine row", async () => {
    await storeOk(report({ providers: { [WORK]: 500, deepseek: 7 } }), NOW, 70, CYCLE);
    const { eventsByProvider } = await loadEvents([WORK, "deepseek"], GROUPS, 0);
    expect(eventsByProvider[WORK]?.map((event) => event.tokens)).toEqual([500]);
    const indexes = await loadIndexes();
    expect(indexes.machines.map((m) => m.providerId).sort()).toEqual([WORK, "deepseek"].sort());
    // No row without an account to hand over from: nothing recorded.
    expect(indexes.handovers.size).toBe(0);
  });

  it("drops the machine's earlier readings of the cycle without an account, and nothing else", async () => {
    // Before: an older client, reporting Claude without an account, in the previous cycle and in this one.
    await storeOk(report({ providers: { claude: 100 }, timestamp: "2026-09-15T10:00:00Z" }), NOW, 70, CYCLE);
    await storeOk(report({ providers: { claude: 300 }, timestamp: "2026-09-21T10:00:00Z" }), NOW, 70, CYCLE);
    // Another machine stays on the old client.
    await storeOk(
      report({ machineId: "pc", providers: { claude: 40 }, timestamp: "2026-09-21T11:00:00Z" }),
      NOW,
      70,
      CYCLE,
    );
    // The new client: the whole cycle so far to the logged-in account, and another agent's Claude usage without one.
    await storeOk(report({ providers: { [WORK]: 320, claude: 5 }, timestamp: "2026-09-22T10:00:00Z" }), NOW, 70, CYCLE);
    // A later report from yet another account must not move the handover.
    await storeOk(
      report({ providers: { [WORK]: 320, [HOME]: 9, claude: 6 }, timestamp: "2026-09-22T11:00:00Z" }),
      NOW,
      70,
      CYCLE,
    );

    const indexes = await loadIndexes();
    expect([...indexes.handovers]).toEqual([
      ["claude:mac", { atMs: Date.parse("2026-09-22T10:00:00Z"), fromMs: CYCLE.startMs }],
    ]);
    const { eventsByProvider } = await loadEvents(["claude", WORK, HOME], GROUPS, 0);
    const claude = eventsByProvider.claude!.map((event) => [event.machineId, event.tokens]);
    // The previous cycle's reading stays; this cycle's reading before the handover goes; after it, it counts again.
    expect(claude).toEqual(
      expect.arrayContaining([
        ["mac", 100],
        ["pc", 40],
        ["mac", 5],
        ["mac", 6],
      ]),
    );
    expect(claude).not.toContainEqual(["mac", 300]);
    expect(eventsByProvider[WORK]!.map((event) => event.tokens)).toEqual([320, 320]);
  });

  it("records no handover without the cycle, so the next report with one does", async () => {
    await storeOk(report({ providers: { claude: 300 }, timestamp: "2026-09-21T10:00:00Z" }), NOW, 70, CYCLE);
    await storeOk(report({ providers: { [WORK]: 320 }, timestamp: "2026-09-22T10:00:00Z" }), NOW, 70, null);
    expect((await loadIndexes()).handovers.size).toBe(0);
    await storeOk(report({ providers: { [WORK]: 330 }, timestamp: "2026-09-22T11:00:00Z" }), NOW, 70, CYCLE);
    expect((await loadIndexes()).handovers.get("claude:mac")?.atMs).toBe(Date.parse("2026-09-22T11:00:00Z"));
  });

  it("counts every account toward the provider cap", async () => {
    for (let i = 0; i < MAX_ACCOUNTS; i++) {
      await storeOk(report({ providers: { [`claude~${String(i).padStart(12, "0")}`]: 10 } }), NOW, 70, null);
    }
    const refused = await storeReport(report({ providers: { [WORK]: 10 } }), NOW, 70, null);
    expect(refused).toEqual({ ok: false, refused: "too_many_providers", limit: MAX_ACCOUNTS });
  });
});
