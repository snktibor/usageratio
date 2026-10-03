import { accountOf, baseProviderId } from "@/lib/providers";

/**
 * The moment a machine moved a provider's usage over to its accounts.
 *
 * An older client reports a provider without an account (`claude`). Once the
 * machine runs a client that reads the logged-in account, the same usage
 * comes in under that account (`claude~3fa94c0b12de`) instead, the cycle so
 * far included: the client's ledger starts empty, so its first report gives
 * the whole cycle-to-date to the current account. The old series still holds
 * the machine's earlier readings of that cycle, and would count them a second
 * time on the provider's own dashboard.
 *
 * So the first account report of a machine that has a provider row without
 * one records a handover (`usage:handovers`, field `providerId:machineId`):
 * that machine's readings of the provider without an account, from the start
 * of the cycle up to the handover, no longer count. Earlier cycles keep them,
 * since the accounts cannot claim those; and what the machine still reports
 * without an account afterwards (another agent's use of the same models, or
 * an API key) counts as before.
 */
export interface Handover {
  /** The first account report, epoch ms. */
  atMs: number;
  /** The start of the cycle it fell in, epoch ms: the superseded readings start here. */
  fromMs: number;
}

/** The `usage:handovers` field of a provider (without an account) and a machine. */
export function handoverField(providerId: string, machineId: string): string {
  return `${providerId}:${machineId}`;
}

export function serializeHandover(handover: Handover): string {
  return JSON.stringify({ at: handover.atMs, from: handover.fromMs });
}

/** One stored handover; null when it does not hold up (it is then simply ignored). */
export function parseHandover(raw: unknown): Handover | null {
  try {
    const value: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (typeof value !== "object" || value === null) return null;
    const { at, from } = value as Record<string, unknown>;
    if (typeof at !== "number" || typeof from !== "number" || !Number.isFinite(at) || !Number.isFinite(from)) {
      return null;
    }
    return from <= at ? { atMs: at, fromMs: from } : null;
  } catch {
    return null;
  }
}

/** The stored hash, parsed: field → handover, unreadable entries left out. */
export function parseHandovers(raw: Record<string, string>): Map<string, Handover> {
  const handovers = new Map<string, Handover>();
  for (const [field, value] of Object.entries(raw)) {
    const handover = parseHandover(value);
    if (handover) handovers.set(field, handover);
  }
  return handovers;
}

/**
 * The provider ids (without an account) a report hands over to its accounts:
 * one for every provider the report names an account of. Which of them really
 * need a handover (the machine has a row without an account) the store decides.
 */
export function handedOverProviders(providerIds: string[]): string[] {
  const bases = new Set<string>();
  for (const providerId of providerIds) {
    if (accountOf(providerId) !== null) bases.add(baseProviderId(providerId));
  }
  return [...bases];
}

/** Whether a machine's reading of a provider without an account was taken over by its accounts. */
export function isSuperseded(
  handovers: Map<string, Handover>,
  providerId: string,
  machineId: string,
  ts: number,
): boolean {
  if (accountOf(providerId) !== null) return false;
  const handover = handovers.get(handoverField(providerId, machineId));
  return handover !== undefined && ts >= handover.fromMs && ts < handover.atMs;
}
