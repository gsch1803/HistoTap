/**
 * Pure helpers for the official prompt-queue / event-bank / 2-week forecast.
 * Worker-safe (no Node fs). Also imported by unit tests.
 */

export const ERA_KEYS = ["deep_time", "prehistory", "ancient", "more_recent"];

export const DEFAULT_ERA_QUOTAS = Object.freeze({
  deep_time: 0.2,
  prehistory: 0.2,
  ancient: 0.2,
  more_recent: 0.4,
});

export const ERA_LABELS = Object.freeze({
  deep_time: "Deep time",
  prehistory: "Prehistory",
  ancient: "Ancient",
  more_recent: "More recent",
});

/** Official scheduled-event difficulty scale (src/config.js). */
export const QUEUE_DIFFICULTIES = Object.freeze(["easy", "medium", "hard"]);

export const EVENTS_PER_DAY = 5;
export const FORECAST_DAYS = 14;

/** Interleave pattern matching ~20/20/20/40. */
export const ERA_INTERLEAVE_PATTERN = Object.freeze([
  "deep_time",
  "prehistory",
  "ancient",
  "more_recent",
  "more_recent",
]);

/**
 * Largest-remainder allocation so counts sum to n and respect ~quotas.
 * @param {number} n
 * @param {Record<string, number>} [quotas]
 * @returns {Record<string, number>}
 */
export function allocateEraCounts(n, quotas = DEFAULT_ERA_QUOTAS) {
  const keys = ERA_KEYS.filter((k) => quotas[k] != null);
  const raw = keys.map((k) => ({ key: k, exact: n * quotas[k] }));
  const floors = raw.map((r) => ({
    key: r.key,
    count: Math.floor(r.exact),
    frac: r.exact - Math.floor(r.exact),
  }));
  let assigned = floors.reduce((s, r) => s + r.count, 0);
  let left = n - assigned;
  floors.sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < floors.length && left > 0; i++) {
    floors[i].count += 1;
    left -= 1;
  }
  const out = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  for (const r of floors) out[r.key] = r.count;
  return out;
}

/**
 * Reorder cards so presentation roughly tracks era quotas (no text changes).
 * @template {{ era?: string }} T
 * @param {T[]} items
 * @returns {T[]}
 */
export function interleaveByEraRatio(items) {
  /** @type {Record<string, T[]>} */
  const buckets = Object.fromEntries(ERA_KEYS.map((k) => [k, []]));
  const other = [];
  for (const item of items) {
    const era = String(item?.era || "");
    if (buckets[era]) buckets[era].push(item);
    else other.push(item);
  }
  const idx = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  /** @type {T[]} */
  const out = [];
  const total = items.length;
  while (out.length < total - other.length) {
    let progressed = false;
    for (const era of ERA_INTERLEAVE_PATTERN) {
      if (idx[era] < buckets[era].length) {
        out.push(buckets[era][idx[era]++]);
        progressed = true;
      }
    }
    if (!progressed) {
      for (const era of ERA_KEYS) {
        while (idx[era] < buckets[era].length) {
          out.push(buckets[era][idx[era]++]);
        }
      }
      break;
    }
  }
  return out.concat(other);
}

/**
 * @param {Iterable<{ era?: string }>} items
 * @returns {Record<string, number>}
 */
export function countByEra(items) {
  const out = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  for (const item of items) {
    const era = String(item?.era || "");
    if (out[era] != null) out[era] += 1;
  }
  return out;
}

/**
 * Build a 14-day planning forecast.
 * Days already present in the live schedule keep those event ids (source=live).
 * Empty days are filled from the event bank using era quotas.
 * Never mutates schedule.json — this is a D1/planning view only.
 *
 * @param {{
 *   startPuzzleNumber: number,
 *   liveSchedule: Record<string, string[]>,
 *   bank: Array<{ event_id: string, era: string, title?: string, difficulty?: string }>,
 *   eventsPerDay?: number,
 *   forecastDays?: number,
 *   quotas?: Record<string, number>,
 * }} opts
 */
export function buildScheduleForecast(opts) {
  const eventsPerDay = opts.eventsPerDay ?? EVENTS_PER_DAY;
  const forecastDays = opts.forecastDays ?? FORECAST_DAYS;
  const quotas = opts.quotas || DEFAULT_ERA_QUOTAS;
  const start = Math.max(0, Math.floor(Number(opts.startPuzzleNumber) || 0));
  const live = opts.liveSchedule && typeof opts.liveSchedule === "object"
    ? opts.liveSchedule
    : {};
  const bank = Array.isArray(opts.bank) ? opts.bank : [];

  /** @type {Set<string>} */
  const usedIds = new Set();
  for (const ids of Object.values(live)) {
    if (!Array.isArray(ids)) continue;
    for (const id of ids) {
      if (id) usedIds.add(String(id));
    }
  }

  /** @type {Record<string, Array<{ event_id: string, era: string, title?: string, difficulty?: string }>>} */
  const bankByEra = Object.fromEntries(ERA_KEYS.map((k) => [k, []]));
  for (const row of bank) {
    const id = String(row.event_id || "");
    const era = String(row.era || "");
    if (!id || usedIds.has(id)) continue;
    if (!bankByEra[era]) continue;
    bankByEra[era].push(row);
  }

  /** @type {Array<{
   *   puzzleNumber: number,
   *   source: 'live' | 'bank' | 'partial' | 'empty',
   *   eventIds: string[],
   *   eras: string[],
   *   titles: string[],
   *   difficulties: string[],
   * }>} */
  const days = [];
  let bankSlotsTarget = 0;
  let bankSlotsFilled = 0;

  for (let i = 0; i < forecastDays; i++) {
    const puzzleNumber = start + i;
    const liveIds = live[String(puzzleNumber)];
    if (Array.isArray(liveIds) && liveIds.length >= eventsPerDay) {
      const eventIds = liveIds.slice(0, eventsPerDay).map(String);
      for (const id of eventIds) usedIds.add(id);
      days.push({
        puzzleNumber,
        source: "live",
        eventIds,
        eras: eventIds.map(() => ""),
        titles: eventIds.map(() => ""),
        difficulties: eventIds.map(() => ""),
      });
      continue;
    }

    bankSlotsTarget += eventsPerDay;
    const eventIds = [];
    const eras = [];
    const titles = [];
    const difficulties = [];
    const dayTargets = allocateEraCounts(eventsPerDay, quotas);
    /** @type {Record<string, number>} */
    const dayHave = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));

    for (let slot = 0; slot < eventsPerDay; slot++) {
      const pick = pickBankEvent(bankByEra, dayTargets, dayHave, usedIds);
      if (!pick) break;
      eventIds.push(pick.event_id);
      eras.push(pick.era);
      titles.push(String(pick.title || ""));
      difficulties.push(String(pick.difficulty || ""));
      dayHave[pick.era] = (dayHave[pick.era] || 0) + 1;
      usedIds.add(pick.event_id);
      bankSlotsFilled += 1;
    }

    let source = "bank";
    if (eventIds.length === 0) source = "empty";
    else if (eventIds.length < eventsPerDay) source = "partial";

    days.push({
      puzzleNumber,
      source,
      eventIds,
      eras,
      titles,
      difficulties,
    });
  }

  const shortage = computeShortage({
    bankByEra,
    bankSlotsTarget,
    bankSlotsFilled,
    quotas,
  });

  return {
    startPuzzleNumber: start,
    forecastDays,
    eventsPerDay,
    days,
    shortage,
    bankCounts: countBankRemaining(bankByEra),
    bankSlotsTarget,
    bankSlotsFilled,
  };
}

/**
 * Prefer eras still under their day quota; fall back to any remaining bank era.
 * @param {Record<string, Array<{ event_id: string, era: string, title?: string, difficulty?: string }>>} bankByEra
 * @param {Record<string, number>} dayTargets
 * @param {Record<string, number>} dayHave
 * @param {Set<string>} usedIds
 */
function pickBankEvent(bankByEra, dayTargets, dayHave, usedIds) {
  const under = ERA_KEYS.filter(
    (era) =>
      (dayHave[era] || 0) < (dayTargets[era] || 0) &&
      bankByEra[era].some((row) => !usedIds.has(row.event_id))
  );
  const order = under.length ? under : ERA_KEYS;
  for (const era of order) {
    const list = bankByEra[era];
    while (list.length) {
      const row = list.shift();
      if (!row || usedIds.has(row.event_id)) continue;
      return row;
    }
  }
  return null;
}

/**
 * @param {Record<string, Array<unknown>>} bankByEra
 */
function countBankRemaining(bankByEra) {
  return Object.fromEntries(
    ERA_KEYS.map((k) => [k, Array.isArray(bankByEra[k]) ? bankByEra[k].length : 0])
  );
}

/**
 * Shortage vs the bank-fill portion of the 2-week forecast (live days excluded).
 * @param {{
 *   bankByEra: Record<string, Array<unknown>>,
 *   bankSlotsTarget: number,
 *   bankSlotsFilled: number,
 *   quotas: Record<string, number>,
 * }} args
 */
export function computeShortage({
  bankByEra,
  bankSlotsTarget,
  bankSlotsFilled,
  quotas,
}) {
  const remaining = countBankRemaining(bankByEra);
  const shortSlots = Math.max(0, bankSlotsTarget - bankSlotsFilled);
  const neededByEra = allocateEraCounts(bankSlotsTarget, quotas);
  /** How many of each era we still lack relative to the fill plan. */
  const shortByEra = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  // Approximate: remaining bank after fill attempt is what's left unused;
  // shortfall per era = max(0, needed - (needed that we could have taken)).
  // Simpler clean message: distribute shortSlots by quota.
  const shortAlloc = allocateEraCounts(shortSlots, quotas);
  for (const era of ERA_KEYS) shortByEra[era] = shortAlloc[era] || 0;

  const needsBackfill = shortSlots > 0;
  const lines = [];
  if (needsBackfill) {
    lines.push(
      `Event bank needs ${shortSlots} more approved card${
        shortSlots === 1 ? "" : "s"
      } to fill the 2-week planning forecast (${bankSlotsFilled}/${bankSlotsTarget} bank slots filled).`
    );
    const parts = ERA_KEYS.filter((e) => shortByEra[e] > 0).map(
      (e) => `${ERA_LABELS[e]} short by ${shortByEra[e]}`
    );
    if (parts.length) lines.push(`By era: ${parts.join("; ")}.`);
  }

  return {
    needsBackfill,
    shortSlots,
    shortByEra,
    neededByEra,
    remainingByEra: remaining,
    message: lines.join(" "),
  };
}

/**
 * Calendar puzzle number helpers (mirror src/puzzle2.js EPOCH).
 */
export const QUEUE_EPOCH = Object.freeze({ year: 2026, month: 12, day: 10 });

/** @param {{ year: number, month: number, day: number }} target */
export function puzzleNumberForYmd(target) {
  const epochUtc = Date.UTC(
    QUEUE_EPOCH.year,
    QUEUE_EPOCH.month - 1,
    QUEUE_EPOCH.day
  );
  const targetUtc = Date.UTC(target.year, target.month - 1, target.day);
  return Math.floor((targetUtc - epochUtc) / 86_400_000);
}

/**
 * Puzzle number for "today" in America/Chicago (game + dual-reveal timezone).
 * @param {Date} [now]
 * @param {string} [timeZone]
 */
export function puzzleNumberForNow(
  now = new Date(),
  timeZone = "America/Chicago"
) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return puzzleNumberForYmd({ year, month, day });
}

/**
 * Forecast window starts the day after the current puzzle (plan ahead, don't
 * rewrite today's live day).
 * @param {number} currentPuzzleNumber
 */
export function forecastStartPuzzle(currentPuzzleNumber) {
  return Math.max(0, Math.floor(Number(currentPuzzleNumber) || 0) + 1);
}
