#!/usr/bin/env node
"use strict";

/**
 * Converts ccusage's JSON output to the compact provider snapshot accepted by
 * /api/usage, and to its optional splits by model, by day and (for Claude Code,
 * from `ccusage blocks`) by hour. Kept in one dependency-free
 * file so Bash and PowerShell use the exact same classification rules. Node
 * is already required by npx/ccusage.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAX_PROVIDERS = 20;
// The server's limits for the optional split by model (lib/models.ts).
const MAX_MODELS_PER_PROVIDER = 20;
const MAX_MODELS = 60;
// The server's limit for the optional split by day (lib/days.ts): a monthly cycle touches up to 32 days.
const MAX_DAYS = 32;
// The split by day (with its hours) stays well inside the server's 64 KB body limit, next to everything else.
const MAX_DAYS_BYTES = 48_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MS = 3_600_000;
// The server's range for an auto client's own reporting interval (lib/validation.ts).
const MIN_INTERVAL_MINUTES = 5;
const MAX_INTERVAL_MINUTES = 1440;

function asObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}

function tokenNumber(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** A finite, non-negative cost in USD (fractional: ccusage's own price list, not a token count). */
function costNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Rounds a USD amount to 4 decimals, the precision the server stores costs at (lib/validation.ts). */
function roundCost(amount) {
  return Math.round(amount * 10000) / 10000;
}

function tokenTotal(value) {
  const item = asObject(value);
  if (!item) return 0;

  for (const key of ["totalTokens", "total_tokens", "tokens"]) {
    const total = tokenNumber(item[key]);
    if (total !== null) return total;
  }

  let found = false;
  let total = 0;
  for (const key of [
    "inputTokens",
    "input_tokens",
    "outputTokens",
    "output_tokens",
    "cacheCreationTokens",
    "cache_creation_tokens",
    "cacheReadTokens",
    "cache_read_tokens",
  ]) {
    const amount = tokenNumber(item[key]);
    if (amount !== null) {
      found = true;
      total += amount;
    }
  }
  if (!Number.isSafeInteger(total)) throw new Error("ccusage token total exceeds JavaScript's safe integer range");
  return found ? total : 0;
}

/** A row's or model breakdown's cost (USD), when ccusage reported one (only without `--no-cost`); 0 otherwise. */
function costTotal(value) {
  const item = asObject(value);
  if (!item) return 0;
  for (const key of ["totalCost", "total_cost", "cost"]) {
    const total = costNumber(item[key]);
    if (total !== null) return total;
  }
  return 0;
}

function slug(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\[.+?\]\s*/, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 64);
}

const ACCOUNT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*~[0-9a-f]{12}$/;

/** A provider key of a report: an account id ("claude~3fa94c0b12de") as it is, anything else slugged. */
function providerKey(value) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  return ACCOUNT_ID_PATTERN.test(text) && text.length <= 64 ? text : slug(value);
}

/**
 * The recognized providers, in matching order: the first whose `test` matches
 * the (already lowercased) model/vendor text wins. Order is precedence — keep
 * it the way it is unless a provider's name would otherwise be shadowed by an
 * earlier one's pattern (this mirrors the if-chain providerFrom() used to be).
 * Every id here needs a display label in lib/providers.ts PROVIDER_LABELS;
 * tests/client-parser.test.ts checks that.
 */
const PROVIDERS = [
  { id: "deepseek", test: /deepseek/ },
  { id: "claude", test: /claude|anthropic/ },
  { id: "openai", test: /openai|chatgpt|codex|gpt[-_. ]?\d|(^|[^a-z])o[134]($|[-_. ])/ },
  { id: "gemini", test: /gemini|google[-_. /]?(ai)?/ },
  { id: "xai", test: /grok|xai|x-ai/ },
  { id: "qwen", test: /qwen|alibaba/ },
  { id: "kimi", test: /kimi|moonshot/ },
  { id: "mistral", test: /mistral|codestral/ },
  { id: "meta", test: /llama|meta[-_. /]?ai/ },
];

/** Prefer the actual model vendor; use the collecting agent only as fallback. */
function providerFrom(value, fallback = "") {
  const text = String(value ?? "").toLowerCase();
  for (const provider of PROVIDERS) {
    if (provider.test.test(text)) return provider.id;
  }

  const source = slug(fallback || value);
  const aliases = {
    anthropic: "claude",
    claude: "claude",
    codex: "openai",
    openai: "openai",
    gemini: "gemini",
    google: "gemini",
    grok: "xai",
    qwen: "qwen",
    kimi: "kimi",
  };
  return aliases[source] || source || "unknown";
}

function breakdownsOf(value) {
  const item = asObject(value);
  if (!item) return [];
  if (Array.isArray(item.modelBreakdowns)) return item.modelBreakdowns;
  if (Array.isArray(item.model_breakdowns)) return item.model_breakdowns;

  const breakdown = asObject(item.breakdown);
  if (!breakdown) return [];
  return Object.entries(breakdown).map(([modelName, totals]) => ({
    ...(asObject(totals) || {}),
    modelName,
  }));
}

function add(providers, provider, amount) {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error(`invalid token count for provider ${provider}`);
  }
  const next = (providers.get(provider) || 0) + amount;
  if (!Number.isSafeInteger(next)) throw new Error(`token total for provider ${provider} is too large`);
  providers.set(provider, next);
}

/** `models`: provider → Map(model → tokens). Tokens that cannot be tied to one model stay out of it. */
function addModel(models, provider, modelName, amount) {
  const model = slug(modelName);
  if (!model || amount === 0) return;
  const byModel = models.get(provider) || new Map();
  models.set(provider, byModel);
  add(byModel, model, amount);
}

/** Like `add`, but for a fractional USD amount rather than a whole token count. */
function addCost(costs, provider, amount) {
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`invalid cost for provider ${provider}`);
  costs.set(provider, (costs.get(provider) || 0) + amount);
}

/** Like `addModel`, but for cost. */
function addModelCost(modelCosts, provider, modelName, amount) {
  const model = slug(modelName);
  if (!model || amount === 0) return;
  const byModel = modelCosts.get(provider) || new Map();
  modelCosts.set(provider, byModel);
  addCost(byModel, model, amount);
}

/**
 * `provider` as the usage of `agent` is filed: the agent's own provider moves
 * to the agent's slot when `slots` has one (see AGENT_ACCOUNTS), any other
 * provider (a DeepSeek model run through Claude Code) stays as it is.
 */
function slotted(provider, agent, slots) {
  const own = AGENT_ACCOUNTS[agent];
  return own && own.provider === provider && slots && Object.hasOwn(slots, agent) ? slots[agent] : provider;
}

function addUsage(usage, value, inheritedSource = "", slots = null) {
  const item = asObject(value);
  if (!item) return;
  const source = item.provider ?? item.providerName ?? item.vendor ?? item.agent ?? item.source ?? inheritedSource;
  const agent = String(item.agent ?? inheritedSource ?? "").toLowerCase();
  const breakdowns = breakdownsOf(item);

  if (breakdowns.length > 0) {
    for (const entry of breakdowns) {
      const detail = asObject(entry) || {};
      const modelName = detail.modelName ?? detail.model_name ?? detail.model ?? "";
      const model = detail.provider ?? detail.providerName ?? detail.vendor ?? modelName;
      const provider = slotted(providerFrom(model, source), agent, slots);
      const tokens = tokenTotal(detail);
      add(usage.providers, provider, tokens);
      addModel(usage.models, provider, modelName, tokens);
      const cost = costTotal(detail);
      if (cost > 0) {
        addCost(usage.costs, provider, cost);
        addModelCost(usage.modelCosts, provider, modelName, cost);
      }
    }
    return;
  }

  const models = Array.isArray(item.modelsUsed) ? item.modelsUsed : Array.isArray(item.models) ? item.models : [];
  const provider = slotted(providerFrom(models[0] ?? source, source), agent, slots);
  const tokens = tokenTotal(item);
  add(usage.providers, provider, tokens);
  // Without a breakdown, a row's tokens belong to a model only when it used just the one.
  if (models.length === 1) addModel(usage.models, provider, models[0], tokens);
  const cost = costTotal(item);
  if (cost > 0) {
    addCost(usage.costs, provider, cost);
    if (models.length === 1) addModelCost(usage.modelCosts, provider, models[0], cost);
  }
}

function reportRows(document) {
  if (Array.isArray(document.daily)) return document.daily;
  if (Array.isArray(document.data)) return document.data;
  if (Array.isArray(document)) return document;

  const projects = asObject(document.projects);
  if (projects) return Object.values(projects).flatMap((rows) => (Array.isArray(rows) ? rows : []));
  return [];
}

function normalizeProviderMap(input) {
  const value = asObject(input);
  if (!value) throw new Error("providers must be a JSON object");
  const providers = new Map();

  for (const [rawProvider, rawTokens] of Object.entries(value)) {
    const provider = providerKey(rawProvider);
    if (!provider) throw new Error(`invalid provider name: ${JSON.stringify(rawProvider)}`);
    if (providers.has(provider)) throw new Error(`provider is listed twice after normalization: ${provider}`);
    const tokens = tokenNumber(rawTokens);
    if (tokens === null) throw new Error(`provider ${provider} must have a non-negative whole token count`);
    providers.set(provider, tokens);
  }

  // Empty is accepted: a heartbeat, when ccusage found no usage and there was
  // no fallback provider to zero out either (a brand new machine's first report).
  if (providers.size > MAX_PROVIDERS) throw new Error(`providers contains more than ${MAX_PROVIDERS} entries`);
  return Object.fromEntries([...providers].sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * The provider split of a report ({ provider: model: tokens }), cut to the
 * server's limits by dropping the smallest models: their tokens still count
 * in the provider totals, just not under a model. Providers not in
 * `providers` are dropped.
 */
function normalizeModelMap(input, providers) {
  const value = asObject(input) || {};
  const entries = [];
  for (const [rawProvider, rawModels] of Object.entries(value)) {
    const provider = providerKey(rawProvider);
    if (!provider || !Object.hasOwn(providers, provider)) continue;
    for (const [rawModel, rawTokens] of Object.entries(asObject(rawModels) || {})) {
      const model = slug(rawModel);
      const tokens = tokenNumber(rawTokens);
      if (model && tokens !== null && tokens > 0) entries.push({ provider, model, tokens });
    }
  }
  entries.sort((a, b) => b.tokens - a.tokens || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));

  const models = {};
  let count = 0;
  for (const { provider, model, tokens } of entries) {
    const byModel = models[provider] || (models[provider] = {});
    if (count === MAX_MODELS || Object.keys(byModel).length === MAX_MODELS_PER_PROVIDER) continue;
    if (Object.hasOwn(byModel, model)) continue;
    byModel[model] = tokens;
    count += 1;
  }

  const sorted = {};
  for (const provider of Object.keys(models).sort()) {
    const byModel = Object.entries(models[provider]).sort(([a], [b]) => a.localeCompare(b));
    const total = byModel.reduce((sum, [, tokens]) => sum + tokens, 0);
    // A split may not claim more tokens than its provider has; such a split is left out whole.
    if (byModel.length > 0 && total <= providers[provider]) sorted[provider] = Object.fromEntries(byModel);
  }
  return sorted;
}

/** { provider: costUSD }, rounded to 4 decimals; only for providers already in `providers`. */
function normalizeProviderCostMap(input, providers) {
  const value = asObject(input) || {};
  const costs = {};
  for (const [rawProvider, rawCost] of Object.entries(value)) {
    const provider = providerKey(rawProvider);
    if (!provider || !Object.hasOwn(providers, provider)) continue;
    const cost = costNumber(rawCost);
    if (cost === null) continue;
    costs[provider] = roundCost((costs[provider] || 0) + cost);
  }
  return costs;
}

/**
 * { provider: { model: costUSD } }, cut to the same caps as normalizeModelMap; a
 * provider's models may not add up to more than its own cost (a small epsilon
 * covers rounding), and providers not in `costs` are dropped.
 */
function normalizeModelCostMap(input, costs) {
  const value = asObject(input) || {};
  const entries = [];
  for (const [rawProvider, rawModels] of Object.entries(value)) {
    const provider = providerKey(rawProvider);
    if (!provider || !Object.hasOwn(costs, provider)) continue;
    for (const [rawModel, rawCost] of Object.entries(asObject(rawModels) || {})) {
      const model = slug(rawModel);
      const cost = costNumber(rawCost);
      if (model && cost !== null && cost > 0) entries.push({ provider, model, cost });
    }
  }
  entries.sort((a, b) => b.cost - a.cost || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));

  const models = {};
  let count = 0;
  for (const { provider, model, cost } of entries) {
    const byModel = models[provider] || (models[provider] = {});
    if (count === MAX_MODELS || Object.keys(byModel).length === MAX_MODELS_PER_PROVIDER) continue;
    if (Object.hasOwn(byModel, model)) continue;
    byModel[model] = cost;
    count += 1;
  }

  const sorted = {};
  for (const provider of Object.keys(models).sort()) {
    const byModel = Object.entries(models[provider]).sort(([a], [b]) => a.localeCompare(b));
    const total = byModel.reduce((sum, [, cost]) => sum + cost, 0);
    // A split may not claim more cost than its provider has (a cent of rounding slack); such a split is left out whole.
    if (byModel.length > 0 && total <= costs[provider] + 0.0001) {
      sorted[provider] = Object.fromEntries(byModel.map(([model, cost]) => [model, roundCost(cost)]));
    }
  }
  return sorted;
}

function newUsage() {
  return { providers: new Map(), models: new Map(), costs: new Map(), modelCosts: new Map() };
}

/** One row of a report (a day of a daily report, or a row of an older format) into `usage`. */
function addRow(usage, item, documentSource, slots = null) {
  if (Array.isArray(item.agents) && item.agents.length > 0) {
    for (const agent of item.agents) addUsage(usage, agent, item.agent ?? item.source ?? documentSource, slots);
  } else {
    addUsage(usage, item, documentSource, slots);
  }
}

function mergeUsage(target, part) {
  for (const [provider, tokens] of part.providers) add(target.providers, provider, tokens);
  for (const [provider, byModel] of part.models) {
    const targetModels = target.models.get(provider) || new Map();
    target.models.set(provider, targetModels);
    for (const [model, tokens] of byModel) add(targetModels, model, tokens);
  }
  for (const [provider, cost] of part.costs) addCost(target.costs, provider, cost);
  for (const [provider, byModel] of part.modelCosts) {
    const targetModels = target.modelCosts.get(provider) || new Map();
    target.modelCosts.set(provider, targetModels);
    for (const [model, cost] of byModel) addCost(targetModels, model, cost);
  }
}

function modelObject(models) {
  return Object.fromEntries([...models].map(([provider, byModel]) => [provider, Object.fromEntries(byModel)]));
}

/** A daily row's calendar day ("YYYY-MM-DD"), or "" for rows without one. */
function rowDate(item) {
  for (const key of ["period", "date", "day"]) {
    const value = item[key];
    if (typeof value === "string" && DATE_PATTERN.test(value)) return value;
  }
  return "";
}

const dateFormatters = new Map();

/** The calendar day ("YYYY-MM-DD") an instant falls on in `timeZone`. */
function localDate(ms, timeZone) {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    dateFormatters.set(timeZone, formatter);
  }
  const parts = {};
  for (const part of formatter.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** "2026-09-19T11:00:00Z": how the server expects an hour. */
function hourKey(startMs) {
  return new Date(startMs).toISOString().replace(".000Z", "Z");
}

function sumTokens(hours) {
  return hours.reduce((total, hour) => total + hour.tokens, 0);
}

/**
 * ccusage's one-hour blocks (`blocks --session-length 1`, which only sees
 * Claude Code) → Map(date → Map(provider → [{ startMs, tokens }])), plus the
 * "date provider" pairs whose blocks cannot be pinned down: a block that used
 * models of two providers, or one that runs over midnight (a time zone off
 * UTC by half an hour). Null when the blocks are not whole clock hours, as
 * from a ccusage that ignored --session-length.
 */
function hourlyBlocks(input, timeZone, slots = null) {
  const blocks = asObject(input)?.blocks;
  if (!Array.isArray(blocks)) return null;
  const byDate = new Map();
  const unclear = new Set();

  for (const raw of blocks) {
    const block = asObject(raw);
    if (!block || block.isGap === true) continue;
    const startMs = Date.parse(block.startTime);
    const endMs = Date.parse(block.endTime);
    if (!Number.isFinite(startMs) || endMs - startMs !== HOUR_MS || startMs % HOUR_MS !== 0) return null;
    const tokens = tokenTotal(block);
    if (tokens === 0) continue;

    const models = Array.isArray(block.models) ? block.models : [];
    const providers = new Set(models.map((model) => slotted(providerFrom(model, "claude"), "claude", slots)));
    if (providers.size === 0) providers.add(slotted("claude", "claude", slots));
    const date = localDate(startMs, timeZone);
    const lastDate = localDate(endMs - 1, timeZone);
    if (providers.size > 1 || date !== lastDate) {
      for (const provider of providers) {
        unclear.add(`${date} ${provider}`);
        unclear.add(`${lastDate} ${provider}`);
      }
      continue;
    }

    const [provider] = providers;
    const byProvider = byDate.get(date) || new Map();
    byDate.set(date, byProvider);
    const hours = byProvider.get(provider) || [];
    byProvider.set(provider, hours);
    hours.push({ startMs, tokens });
  }
  return { byDate, unclear };
}

/** Takes `amount` of `provider`'s tokens off `usage`, and scales its split by model down to what is left. */
function trimProvider(usage, provider, amount) {
  const total = usage.providers.get(provider) || 0;
  const left = total - amount;
  usage.providers.set(provider, left);
  const byModel = usage.models.get(provider);
  if (!byModel || total === 0) return;
  for (const [model, tokens] of byModel) {
    // Integer arithmetic: the scaled models never add up to more than what is left.
    byModel.set(model, Number((BigInt(tokens) * BigInt(left)) / BigInt(total)));
  }
}

/**
 * Lays the one-hour blocks of `hourly` over the days of a daily report
 * (`days`: date → usage, changed in place) and returns each day's hours by
 * provider. The blocks are read a moment before the daily report, so on the
 * last day they may miss a little of the hour in progress; on every other
 * day a provider's hours are kept only when they add up to its day exactly
 * (another agent may have used the same provider's models).
 *
 * On the day of the reset, the hours before the cycle's start are taken off
 * the provider's day, so they no longer count in both cycles; the day's split
 * by model is scaled down in proportion (the blocks carry no split of their
 * own). The providers without hours keep the whole day.
 */
function applyHourly(days, hourly, slots = null) {
  const hoursByDate = new Map();
  const blocks = hourly && hourlyBlocks(hourly.blocks, hourly.timeZone, slots);
  if (!blocks) return hoursByDate;
  const firstDate = localDate(hourly.cycleStartMs, hourly.timeZone);
  const lastDate = [...days.keys()].sort().at(-1);

  for (const [date, usage] of days) {
    for (const [provider, blockHours] of blocks.byDate.get(date) || []) {
      const total = usage.providers.get(provider) || 0;
      const blockTotal = sumTokens(blockHours);
      // More in the blocks than in the day: not the same reading, so neither is trusted.
      if (blockTotal > total) continue;

      let hours = blockHours;
      if (date === firstDate) {
        const before = sumTokens(blockHours.filter((hour) => hour.startMs + HOUR_MS <= hourly.cycleStartMs));
        if (before > 0) trimProvider(usage, provider, before);
        hours = blockHours.filter((hour) => hour.startMs + HOUR_MS > hourly.cycleStartMs);
      }

      const complete = blockTotal === total || date === lastDate;
      if (!complete || blocks.unclear.has(`${date} ${provider}`) || hours.length === 0) continue;
      const byProvider = hoursByDate.get(date) || new Map();
      hoursByDate.set(date, byProvider);
      byProvider.set(provider, hours);
    }
  }
  return hoursByDate;
}

/**
 * A report's rows gathered by calendar day (and those without one), with
 * `hourly` laid over the days. `slots` (agent → slot key) files an agent's own
 * provider under its slot instead, for `buildReport` to give to an account.
 */
function collectUsage(input, hourly, slots = null) {
  const document = asObject(input) || (Array.isArray(input) ? input : null);
  if (!document) throw new Error("ccusage did not return a JSON object");
  const documentSource = document.agent ?? document.source ?? document.provider ?? "";
  const days = new Map();
  const undated = newUsage();

  for (const row of reportRows(document)) {
    const item = asObject(row);
    if (!item) continue;
    const date = rowDate(item);
    let usage = undated;
    if (date) {
      usage = days.get(date) || newUsage();
      days.set(date, usage);
    }
    addRow(usage, item, documentSource, slots);
  }
  return { document, documentSource, days, undated, hoursByDate: applyHourly(days, hourly, slots) };
}

/** { "YYYY-MM-DD": { providers, models?, hours? } }, days without tokens left out. */
function dayMap(days, hoursByDate) {
  const result = {};
  for (const date of [...days.keys()].sort()) {
    const usage = days.get(date);
    const providers = Object.fromEntries(
      [...usage.providers].filter(([, tokens]) => tokens > 0).sort(([a], [b]) => a.localeCompare(b)),
    );
    if (Object.keys(providers).length === 0) continue;
    const day = { providers };
    const models = normalizeModelMap(modelObject(usage.models), providers);
    if (Object.keys(models).length > 0) day.models = models;

    const hours = {};
    for (const [provider, list] of [...(hoursByDate.get(date) || [])].sort(([a], [b]) => a.localeCompare(b))) {
      if (!Object.hasOwn(providers, provider)) continue;
      const sorted = [...list].sort((a, b) => a.startMs - b.startMs);
      hours[provider] = Object.fromEntries(sorted.map((hour) => [hourKey(hour.startMs), hour.tokens]));
    }
    if (Object.keys(hours).length > 0) day.hours = hours;
    result[date] = day;
  }
  return result;
}

/**
 * ccusage's daily JSON → { providers: { provider: tokens }, models: { provider: { model: tokens } } }.
 * `hourly` ({ blocks, cycleStartMs, timeZone }, optional) lays Claude Code's
 * hours over the days first: see applyHourly.
 */
function parseCcusageUsage(input, fallbackProviders = [], hourly = null) {
  const { document, documentSource, days, undated } = collectUsage(input, hourly);
  const usage = newUsage();
  for (const part of [...days.values(), undated]) mergeUsage(usage, part);

  // Focused/older ccusage formats can contain only a totals/summary object.
  if (usage.providers.size === 0) {
    const totals = asObject(document.totals) || asObject(document.summary);
    if (totals && tokenTotal(totals) > 0) {
      addUsage(usage, totals, documentSource || "unknown");
    }
  }

  if (usage.providers.size === 0) {
    for (const fallback of fallbackProviders) add(usage.providers, providerFrom(fallback), 0);
  }

  const providers = normalizeProviderMap(Object.fromEntries(usage.providers));
  const models = normalizeModelMap(modelObject(usage.models), providers);
  const costs = normalizeProviderCostMap(Object.fromEntries(usage.costs), providers);
  const modelCosts = normalizeModelCostMap(modelObject(usage.modelCosts), costs);
  return { providers, models, costs, modelCosts };
}

function parseCcusageProviders(input, fallbackProviders = [], hourly = null) {
  return parseCcusageUsage(input, fallbackProviders, hourly).providers;
}

/**
 * ccusage's daily JSON → { "YYYY-MM-DD": { providers, models, hours } }: the
 * snapshot of parseCcusageUsage split by calendar day, and with `hourly`
 * Claude Code's days by hour too ({ provider: { "2026-09-19T11:00:00Z": tokens } }).
 * When it would not fit the server's limits, the days lose their split by
 * model first, then their hours, then the whole split is given up ({}): the
 * report itself goes out either way.
 */
function parseCcusageDays(input, hourly = null) {
  const { days, hoursByDate } = collectUsage(input, hourly);
  return fitDays(dayMap(days, hoursByDate));
}

/** A split by day cut to the server's limits: see parseCcusageDays. */
function fitDays(split) {
  if (Object.keys(split).length > MAX_DAYS) return {};

  const fits = (value) => Buffer.byteLength(JSON.stringify(value)) <= MAX_DAYS_BYTES;
  const without = (...keys) =>
    Object.fromEntries(
      Object.entries(split).map(([date, day]) => [
        date,
        Object.fromEntries(Object.entries(day).filter(([key]) => !keys.includes(key))),
      ]),
    );
  for (const candidate of [split, without("models"), without("models", "hours")]) {
    if (fits(candidate)) return candidate;
  }
  return {};
}

/** The `hourly` input of the parse commands; null when any part of it is missing or unreadable. */
function readHourly(blocksPath, cycleStart, timeZone) {
  if (!blocksPath || !cycleStart || !timeZone) return null;
  const cycleStartMs = Date.parse(cycleStart);
  if (!Number.isFinite(cycleStartMs)) return null;
  try {
    localDate(cycleStartMs, timeZone);
    const blocks = JSON.parse(fs.readFileSync(blocksPath, "utf8").replace(/^﻿/, ""));
    return { blocks, cycleStartMs, timeZone };
  } catch {
    return null;
  }
}

/** The split saved by `parse-models`; a missing or unreadable file only means no split is sent. */
function readModelFile(path, providers) {
  if (!path) return {};
  try {
    return normalizeModelMap(JSON.parse(fs.readFileSync(path, "utf8").replace(/^\uFEFF/, "")), providers);
  } catch {
    return {};
  }
}

/**
 * The split saved by `parse-days`, when it matches `providers`: every day's
 * providers listed there, no provider's days adding up to more than its
 * total, and no day's hours to more than the day. Anything else sends no
 * split by day at all.
 */
function readDaysFile(path, providers) {
  if (!path) return {};
  try {
    const days = asObject(JSON.parse(fs.readFileSync(path, "utf8").replace(/^\uFEFF/, "")));
    if (!days) return {};
    const totals = {};
    for (const [date, day] of Object.entries(days)) {
      const dayProviders = asObject(asObject(day)?.providers);
      if (!DATE_PATTERN.test(date) || !dayProviders) return {};
      for (const [provider, tokens] of Object.entries(dayProviders)) {
        if (!Object.hasOwn(providers, provider) || tokenNumber(tokens) === null) return {};
        totals[provider] = (totals[provider] || 0) + tokens;
      }
      const hours = asObject(day).hours;
      if (hours === undefined) continue;
      if (!asObject(hours)) return {};
      for (const [provider, byHour] of Object.entries(hours)) {
        const counts = Object.values(asObject(byHour) || {}).map(tokenNumber);
        if (!Object.hasOwn(dayProviders, provider) || counts.includes(null)) return {};
        if (counts.reduce((total, tokens) => total + tokens, 0) > dayProviders[provider]) return {};
      }
    }
    if (Object.entries(totals).some(([provider, total]) => total > providers[provider])) return {};
    return days;
  } catch {
    return {};
  }
}

/**
 * The split saved by `parse-costs`: `{ costs, modelCosts }`. A missing or
 * unreadable file, or one whose providers are not (all) in `providers`,
 * only means no cost is sent at all.
 */
function readCostsFile(path, providers) {
  if (!path) return { costs: {}, modelCosts: {} };
  try {
    const parsed = asObject(JSON.parse(fs.readFileSync(path, "utf8").replace(/^﻿/, "")));
    if (!parsed) return { costs: {}, modelCosts: {} };
    const costs = normalizeProviderCostMap(parsed.costs, providers);
    const modelCosts = normalizeModelCostMap(parsed.modelCosts, costs);
    return { costs, modelCosts };
  } catch {
    return { costs: {}, modelCosts: {} };
  }
}

// ─── Accounts ──────────────────────────────────────────────────────────────────

/**
 * The agents whose login can be told apart, with the provider that login pays
 * for and where the agent keeps it. Only that provider's tokens go to the
 * account: a DeepSeek model run through Claude Code stays "deepseek", and a
 * Claude model run through another agent stays "claude" without an account.
 * The other agents ccusage reads have no login of their own worth splitting
 * by (an API key, or several providers behind one tool): they stay as they are.
 */
const AGENT_ACCOUNTS = {
  claude: { provider: "claude", read: claudeAccount },
  codex: { provider: "openai", read: codexAccount },
};

// The server's account ids (lib/providers.ts): provider, "~", 12 hex digits of this hash.
const ACCOUNT_SEPARATOR = "~";
const ACCOUNT_HASH_LENGTH = 12;
const STATE_VERSION = 1;

function readJsonObject(file) {
  try {
    return asObject(JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")));
  } catch {
    return null;
  }
}

/** "~/x" → the home directory's x; trailing separators dropped. */
function expandHome(dir) {
  const value = String(dir ?? "").trim();
  if (value === "") return "";
  const expanded = value === "~" || /^~[/\\]/.test(value) ? path.join(os.homedir(), value.slice(1)) : value;
  return expanded.length > 1 ? expanded.replace(/[/\\]+$/, "") : expanded;
}

/**
 * Claude Code's login, from the config file it keeps beside its config
 * directory: `~/.claude.json`, or with CLAUDE_CONFIG_DIR set, `.claude.json`
 * inside it (a legacy `.config.json` there wins when it exists). Its
 * `oauthAccount` names the account and the organization the login is in: the
 * same person's personal plan and their company's Team seat are two accounts,
 * each with a budget of its own. Null without an OAuth login (an API key).
 */
function claudeAccount(dir) {
  const files = dir
    ? [path.join(dir, ".config.json"), path.join(dir, ".claude.json")]
    : [path.join(os.homedir(), ".claude.json")];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const oauth = asObject(readJsonObject(file)?.oauthAccount);
    const account = typeof oauth?.accountUuid === "string" ? oauth.accountUuid.trim() : "";
    if (!account) return null;
    const organization = typeof oauth.organizationUuid === "string" ? oauth.organizationUuid.trim() : "";
    return `${account}:${organization}`;
  }
  return null;
}

/**
 * Codex's login: `auth.json` in CODEX_HOME (default `~/.codex`). With a
 * ChatGPT login its `tokens.account_id` names the ChatGPT account (a Team
 * workspace is one of its own); with an API key there is none. A login kept
 * in the system keyring leaves no file: no account either.
 */
function codexAccount(dir) {
  const doc = readJsonObject(path.join(dir || path.join(os.homedir(), ".codex"), "auth.json"));
  if (!doc) return null;
  if (typeof doc.auth_mode === "string" && /api.?key/i.test(doc.auth_mode)) return null;
  const account = asObject(doc.tokens)?.account_id;
  return typeof account === "string" && account.trim() !== "" ? account.trim() : null;
}

/**
 * The account id the server stores: never the raw id, let alone an email
 * address, only the start of a hash of it, which names the same account the
 * same way on every machine.
 */
function accountHash(provider, rawAccount) {
  return crypto
    .createHash("sha256")
    .update(`usageratio-account-v1|${provider}|${rawAccount}`)
    .digest("hex")
    .slice(0, ACCOUNT_HASH_LENGTH);
}

/** The logged-in account of `agent` in its config directory `dir` ("" for the default), hashed; null without one. */
function readAccount(agent, dir) {
  const own = AGENT_ACCOUNTS[agent];
  if (!own) return null;
  try {
    const raw = own.read(dir);
    return raw ? accountHash(own.provider, raw) : null;
  } catch {
    return null;
  }
}

/** A configured list of config directories, "a,b"; one empty entry (the agent's default) when none is set. */
function splitDirs(value) {
  const dirs = String(value ?? "")
    .split(",")
    .map(expandHome)
    .filter(Boolean);
  return dirs.length > 0 ? [...new Set(dirs)] : [""];
}

/** Where one agent's usage from one config directory is gathered until it goes to an account: "claude@1a2b3c4d". */
function slotKey(agent, dir) {
  return `${agent}@${dir ? crypto.createHash("sha256").update(dir).digest("hex").slice(0, 8) : "default"}`;
}

// ── Usage trees: one provider's (or slot's) share of a report, as a plain object ──
//
// { "YYYY-MM-DD" (or "" for undated rows): { t: tokens, m: { model: tokens },
//   c: costUSD, cm: { model: costUSD }, h: { "2026-09-19T11:00:00Z": tokens } } }

function treeOf(collected, key) {
  const tree = {};
  const take = (date, usage) => {
    const node = {
      t: usage.providers.get(key) || 0,
      m: Object.fromEntries(usage.models.get(key) || []),
      c: usage.costs.get(key) || 0,
      cm: Object.fromEntries(usage.modelCosts.get(key) || []),
      h: {},
    };
    for (const hour of collected.hoursByDate.get(date)?.get(key) || []) node.h[hourKey(hour.startMs)] = hour.tokens;
    usage.providers.delete(key);
    usage.models.delete(key);
    usage.costs.delete(key);
    usage.modelCosts.delete(key);
    collected.hoursByDate.get(date)?.delete(key);
    if (node.t > 0 || node.c > 0 || Object.keys(node.h).length > 0) tree[date] = node;
  };
  for (const [date, usage] of collected.days) take(date, usage);
  take("", collected.undated);
  return tree;
}

function sumLeaves(a = {}, b = {}, sign = 1) {
  const result = { ...a };
  for (const [key, value] of Object.entries(b)) result[key] = (result[key] || 0) + sign * value;
  return result;
}

function clampLeaves(values, round) {
  return Object.fromEntries(
    Object.entries(values)
      .map(([key, value]) => [key, round(Math.max(0, value))])
      .filter(([, value]) => value > 0),
  );
}

const roundTokens = (value) => Math.round(value);
const roundMicro = (value) => Math.round(value * 1e6) / 1e6;

/** `now` − `before`, leaf by leaf, never below zero: a reading only ever adds what is new since the last one. */
function treeDelta(now, before) {
  const delta = {};
  for (const [date, node] of Object.entries(now)) {
    const prior = before?.[date] || {};
    delta[date] = {
      t: roundTokens(Math.max(0, node.t - (prior.t || 0))),
      m: clampLeaves(sumLeaves(node.m, prior.m, -1), roundTokens),
      c: roundMicro(Math.max(0, node.c - (prior.c || 0))),
      cm: clampLeaves(sumLeaves(node.cm, prior.cm, -1), roundMicro),
      h: clampLeaves(sumLeaves(node.h, prior.h, -1), roundTokens),
    };
  }
  return delta;
}

function treeSum(a, b) {
  const sum = {};
  for (const date of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    const x = a?.[date] || {};
    const y = b?.[date] || {};
    sum[date] = {
      t: (x.t || 0) + (y.t || 0),
      m: sumLeaves(x.m, y.m),
      c: roundMicro((x.c || 0) + (y.c || 0)),
      cm: clampLeaves(sumLeaves(x.cm, y.cm), roundMicro),
      h: sumLeaves(x.h, y.h),
    };
  }
  return sum;
}

/** Files `tree` under `key` in `collected`, on top of what is already there (another slot of the same account). */
function plantTree(collected, key, tree) {
  for (const [date, node] of Object.entries(tree)) {
    let usage = collected.undated;
    if (date !== "") {
      usage = collected.days.get(date) || newUsage();
      collected.days.set(date, usage);
    }
    if (node.t > 0) add(usage.providers, key, node.t);
    for (const [model, tokens] of Object.entries(node.m || {}))
      if (tokens > 0) addModel(usage.models, key, model, tokens);
    if (node.c > 0) addCost(usage.costs, key, node.c);
    for (const [model, cost] of Object.entries(node.cm || {}))
      if (cost > 0) addModelCost(usage.modelCosts, key, model, cost);

    const hours = Object.entries(node.h || {}).map(([hour, tokens]) => ({ startMs: Date.parse(hour), tokens }));
    if (date === "" || hours.length === 0) continue;
    const byProvider = collected.hoursByDate.get(date) || new Map();
    collected.hoursByDate.set(date, byProvider);
    const merged = new Map((byProvider.get(key) || []).map((hour) => [hour.startMs, hour.tokens]));
    for (const hour of hours) {
      if (Number.isFinite(hour.startMs) && hour.tokens > 0)
        merged.set(hour.startMs, (merged.get(hour.startMs) || 0) + hour.tokens);
    }
    const list = [...merged].map(([startMs, tokens]) => ({ startMs, tokens }));
    // Hours that claim more than their day are not the same reading: the day goes without them.
    if (sumTokens(list) <= (usage.providers.get(key) || 0)) byProvider.set(key, list);
    else byProvider.delete(key);
  }
}

/** The ledger kept between two reports (see buildReport); a fresh one for another cycle, or when it does not read. */
function loadLedger(file, cycleStartMs) {
  const fresh = { v: STATE_VERSION, cycleStartMs, slots: {} };
  const stored = file ? readJsonObject(file) : null;
  if (!stored || stored.v !== STATE_VERSION || stored.cycleStartMs !== cycleStartMs || !asObject(stored.slots))
    return fresh;
  return stored;
}

function saveLedger(file, ledger) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(temporary, JSON.stringify(ledger), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** A unified report keeping only `agents` (all of them when null): an extra config directory's run adds just its own. */
function onlyAgents(input, agents) {
  if (agents === null) return input;
  const document = asObject(input);
  if (!document) return input;
  const rows = reportRows(document)
    .map((row) => {
      const item = asObject(row);
      if (!item || !Array.isArray(item.agents)) return null;
      const kept = item.agents.filter((agent) => agents.has(String(asObject(agent)?.agent ?? "").toLowerCase()));
      return kept.length > 0 ? { ...item, agents: kept } : null;
    })
    .filter(Boolean);
  return { daily: rows };
}

/**
 * The whole report of a machine, from one or more ccusage runs, split by
 * account where the agents have a login to tell apart.
 *
 * `claudeDirs`/`codexDirs` ("a,b", empty for the agent's default) are config
 * directories, one account logged in to each; the reporter ran ccusage once
 * for each, with CLAUDE_CONFIG_DIR / CODEX_HOME set to the k-th of them, into
 * `run-<k>-daily.json` (and Claude Code's hours into `run-<k>-blocks.json`).
 * Run 0 keeps every agent; any later run only the agents that have a k-th
 * directory, so nothing is counted twice.
 *
 * With `accounts` (the server accepts them), each directory's own provider
 * goes to the account logged in there, through a ledger kept in `stateFile`
 * between reports: ccusage reads the logs, which do not say which account
 * made them, so a report gives the logged-in account only what is new since
 * the previous report, and every account keeps what it was given before.
 * Logging out of one account and into another in the same directory thus
 * moves no earlier usage over. Without a login (an API key), the "" account
 * collects it: the provider without an account. A new cycle, or a ledger that
 * cannot be read, starts over: the cycle so far goes to the account logged in now.
 *
 * Returns what the payload needs: { providers, models, days, costs, modelCosts }.
 */
function buildReport(options) {
  const claudeDirs = splitDirs(options.claudeDirs);
  const codexDirs = splitDirs(options.codexDirs);
  const dirsOf = { claude: claudeDirs, codex: codexDirs };
  const runs = Math.max(claudeDirs.length, codexDirs.length);
  const cycleStartMs = Date.parse(options.cycleStart);
  const all = { days: new Map(), undated: newUsage(), hoursByDate: new Map() };
  const slots = new Map();
  let firstDocument = null;

  for (let run = 0; run < runs; run += 1) {
    const dailyFile = path.join(options.workDir, `run-${run}-daily.json`);
    const raw = fs.readFileSync(dailyFile, "utf8").replace(/^﻿/, "");
    let input;
    try {
      input = JSON.parse(raw);
    } catch (error) {
      throw new Error(
        `run ${run}: ccusage did not return JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (run === 0) firstDocument = input;

    const runSlots = {};
    for (const [agent, dirs] of Object.entries(dirsOf)) {
      if (run >= dirs.length) continue;
      const key = slotKey(agent, dirs[run]);
      runSlots[agent] = key;
      slots.set(key, {
        provider: AGENT_ACCOUNTS[agent].provider,
        account: options.accounts ? readAccount(agent, dirs[run]) : null,
      });
    }
    const agents = run === 0 ? null : new Set(Object.keys(runSlots));
    const hourly = readHourly(
      path.join(options.workDir, `run-${run}-blocks.json`),
      options.cycleStart,
      options.timeZone,
    );
    const collected = collectUsage(onlyAgents(input, agents), hourly, runSlots);
    for (const [date, usage] of collected.days) {
      const target = all.days.get(date) || newUsage();
      all.days.set(date, target);
      mergeUsage(target, usage);
    }
    mergeUsage(all.undated, collected.undated);
    for (const [date, byProvider] of collected.hoursByDate) {
      const target = all.hoursByDate.get(date) || new Map();
      all.hoursByDate.set(date, target);
      for (const [provider, hours] of byProvider) target.set(provider, hours);
    }
  }

  const ledger = options.accounts ? loadLedger(options.stateFile, cycleStartMs) : null;
  for (const [key, { provider, account }] of slots) {
    const now = treeOf(all, key);
    if (!ledger) {
      plantTree(all, provider, now);
      continue;
    }
    const entry = asObject(ledger.slots[key]) || {};
    const given = asObject(entry.accounts) || {};
    const current = account || "";
    given[current] = treeSum(given[current], treeDelta(now, asObject(entry.prev) || {}));
    ledger.slots[key] = { prev: now, accounts: given };
    for (const [owner, tree] of Object.entries(given)) {
      plantTree(all, owner ? `${provider}${ACCOUNT_SEPARATOR}${owner}` : provider, tree);
    }
  }
  if (ledger && options.stateFile && options.commit) saveLedger(options.stateFile, ledger);

  const usage = newUsage();
  for (const part of [...all.days.values(), all.undated]) mergeUsage(usage, part);
  if (usage.providers.size === 0 && firstDocument) {
    const document = asObject(firstDocument);
    const totals = asObject(document?.totals) || asObject(document?.summary);
    if (totals && tokenTotal(totals) > 0) addUsage(usage, totals, document.agent ?? document.source ?? "unknown");
  }
  if (usage.providers.size === 0) {
    for (const fallback of options.fallbacks) add(usage.providers, providerFrom(fallback), 0);
  }
  const providers = normalizeProviderMap(Object.fromEntries(usage.providers));
  const models = normalizeModelMap(modelObject(usage.models), providers);
  const costs = normalizeProviderCostMap(Object.fromEntries(usage.costs), providers);
  const modelCosts = normalizeModelCostMap(modelObject(usage.modelCosts), costs);
  return { providers, models, days: fitDays(dayMap(all.days, all.hoursByDate)), costs, modelCosts };
}

/** `--name=value` arguments → { name: value }. */
function namedArguments(args) {
  const named = {};
  for (const arg of args) {
    const match = /^--([a-z-]+)=(.*)$/s.exec(arg);
    if (match) named[match[1]] = match[2];
  }
  return named;
}

function cycleField(input, field) {
  const document = asObject(input);
  const cycle = asObject(document?.cycle);
  const value = cycle?.[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`server response has no cycle.${field}`);
  }
  return value;
}

function cycleProviders(input) {
  const document = asObject(input);
  if (!Array.isArray(document?.providers)) throw new Error("server response has no providers array");
  // An account id ("claude~…") stands for its provider here: the fallback zeroes providers, not accounts.
  const providers = document.providers.map((id) => slug(String(id ?? "").split(ACCOUNT_SEPARATOR)[0]));
  return [...new Set(providers.filter(Boolean))].join(",");
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      input += chunk;
    });
    process.stdin.on("end", () => resolve(input));
    process.stdin.on("error", reject);
  });
}

/**
 * `report --work-dir=… --claude-dirs=… --codex-dirs=… --cycle-start=… --time-zone=…
 * --fallbacks=… --accounts=1 --state=… --commit=1 --cost=1`: see buildReport.
 * Named arguments, since Windows PowerShell 5.1 drops an empty positional one.
 * Prints the providers; the splits go next to the runs, as models.json,
 * days.json and (with --cost=1) costs.json, for the `payload` command.
 */
function reportCommand(args) {
  const named = namedArguments(args);
  if (!named["work-dir"]) throw new Error("report needs --work-dir");
  const report = buildReport({
    workDir: named["work-dir"],
    claudeDirs: named["claude-dirs"] ?? "",
    codexDirs: named["codex-dirs"] ?? "",
    cycleStart: named["cycle-start"] ?? "",
    timeZone: named["time-zone"] ?? "",
    fallbacks: String(named.fallbacks ?? "")
      .split(",")
      .filter(Boolean),
    accounts: named.accounts === "1",
    stateFile: named.state || "",
    commit: named.commit === "1",
  });
  const write = (name, value) => fs.writeFileSync(path.join(named["work-dir"], name), JSON.stringify(value));
  write("models.json", report.models);
  write("days.json", report.days);
  if (named.cost === "1") write("costs.json", { costs: report.costs, modelCosts: report.modelCosts });
  process.stdout.write(JSON.stringify(report.providers));
}

/** Whether the server's GET /api/usage answer lists `feature` (e.g. "accounts"): "1" or "0". */
function hasFeature(input, feature) {
  const features = asObject(input)?.features;
  return Array.isArray(features) && features.includes(feature) ? "1" : "0";
}

async function main() {
  const command = process.argv[2] || "parse";
  if (command === "report") {
    reportCommand(process.argv.slice(3));
    return;
  }
  if (command === "split-dirs") {
    // One directory a line, as `report` will number its runs: the reporter runs ccusage once for each.
    process.stdout.write(`${splitDirs(namedArguments(process.argv.slice(3)).value).join("\n")}\n`);
    return;
  }
  const raw = await readStdin();
  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(`input is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  // parse, parse-models, parse-days: <fallback providers> [<blocks file> <cycle start> <time zone>]
  const fallbacks = String(process.argv[3] ?? "")
    .split(",")
    .filter(Boolean);
  const hourly = readHourly(process.argv[4], process.argv[5], process.argv[6]);
  if (command === "parse") {
    process.stdout.write(JSON.stringify(parseCcusageProviders(parsed, fallbacks, hourly)));
    return;
  }
  if (command === "parse-models") {
    process.stdout.write(JSON.stringify(parseCcusageUsage(parsed, fallbacks, hourly).models));
    return;
  }
  if (command === "parse-days") {
    process.stdout.write(JSON.stringify(parseCcusageDays(parsed, hourly)));
    return;
  }
  if (command === "parse-costs") {
    const { costs, modelCosts } = parseCcusageUsage(parsed, fallbacks, hourly);
    process.stdout.write(JSON.stringify({ costs, modelCosts }));
    return;
  }
  if (command === "validate") {
    process.stdout.write(JSON.stringify(normalizeProviderMap(parsed)));
    return;
  }
  if (command === "count") {
    process.stdout.write(String(Object.keys(normalizeProviderMap(parsed)).length));
    return;
  }
  if (command === "payload") {
    // mode/intervalMinutes: bash's report-usage-core.sh derives both from
    // USAGERATIO_OUTPUT_MODE (see lib/validation.ts ReportMode); the PowerShell
    // core builds its payload without this parser and sets them itself.
    // costsFile is appended at the end, after mode/intervalMinutes, so a caller
    // that predates it (and every existing test) keeps working unchanged.
    const [, , , machineId, groupId, timestamp, modelFile, daysFile, mode, intervalMinutesRaw, costsFile] =
      process.argv;
    if (!machineId || !groupId || !timestamp) throw new Error("payload needs machineId, groupId and timestamp");
    const providers = normalizeProviderMap(parsed);
    const models = readModelFile(modelFile, providers);
    const days = readDaysFile(daysFile, providers);
    const { costs, modelCosts } = readCostsFile(costsFile, providers);
    const payload = { machineId, groupId, timestamp, providers };
    if (Object.keys(models).length > 0) payload.models = models;
    if (Object.keys(days).length > 0) payload.days = days;
    if (Object.keys(costs).length > 0) payload.costs = costs;
    if (Object.keys(modelCosts).length > 0) payload.modelCosts = modelCosts;
    // "auto" (the default the server assumes when the field is absent) is left out.
    if (mode === "manual") payload.mode = "manual";
    else {
      const intervalMinutes = Number(intervalMinutesRaw);
      if (
        Number.isInteger(intervalMinutes) &&
        intervalMinutes >= MIN_INTERVAL_MINUTES &&
        intervalMinutes <= MAX_INTERVAL_MINUTES
      ) {
        payload.intervalMinutes = intervalMinutes;
      }
    }
    process.stdout.write(JSON.stringify(payload));
    return;
  }
  if (command === "cycle-start") {
    process.stdout.write(cycleField(parsed, "start"));
    return;
  }
  if (command === "cycle-since") {
    process.stdout.write(cycleField(parsed, "sinceDate"));
    return;
  }
  if (command === "cycle-timezone") {
    process.stdout.write(cycleField(parsed, "timeZone"));
    return;
  }
  if (command === "cycle-accounts") {
    process.stdout.write(hasFeature(parsed, "accounts"));
    return;
  }
  if (command === "cycle-providers") {
    process.stdout.write(cycleProviders(parsed));
    return;
  }
  throw new Error(`unknown command: ${command}`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`ccusage parser: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  AGENT_ACCOUNTS,
  accountHash,
  buildReport,
  claudeAccount,
  codexAccount,
  MAX_DAYS,
  MAX_MODELS,
  MAX_MODELS_PER_PROVIDER,
  MAX_PROVIDERS,
  normalizeModelCostMap,
  normalizeModelMap,
  normalizeProviderCostMap,
  normalizeProviderMap,
  parseCcusageDays,
  parseCcusageProviders,
  parseCcusageUsage,
  PROVIDERS,
  providerFrom,
  readAccount,
  slotKey,
  splitDirs,
  tokenTotal,
};
