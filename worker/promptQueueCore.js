/**
 * Pure helpers for the official prompt-queue / event-bank / 2-week forecast.
 * Worker-safe (no Node fs). Also imported by unit tests.
 *
 * Bank-filled days must satisfy BOTH quotas simultaneously:
 *   eras:        2 more_recent, 1 deep_time, 1 prehistory, 1 ancient
 *   difficulties: 2 easy, 1 medium, 2 hard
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

export const DIFFICULTY_LABELS = Object.freeze({
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
});

/** Per-day era caps / targets for bank-filled puzzles. */
export const DAY_ERA_QUOTA = Object.freeze({
  deep_time: 1,
  prehistory: 1,
  ancient: 1,
  more_recent: 2,
});

/** Per-day difficulty caps / targets for bank-filled puzzles. */
export const DAY_DIFFICULTY_QUOTA = Object.freeze({
  easy: 2,
  medium: 1,
  hard: 2,
});

/**
 * Ordered era slots for one complete bank day (matches DAY_ERA_QUOTA).
 * Deterministic presentation / assignment order.
 */
export const ERA_DAY_SLOTS = Object.freeze([
  "deep_time",
  "prehistory",
  "ancient",
  "more_recent",
  "more_recent",
]);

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

/** All distinct difficulty assignments aligned to ERA_DAY_SLOTS (lexicographic). */
export const DAY_DIFFICULTY_ASSIGNMENTS = Object.freeze(
  uniquePermutations(["easy", "easy", "medium", "hard", "hard"])
);

/**
 * @param {string[]} items
 * @returns {string[][]}
 */
function uniquePermutations(items) {
  const sorted = [...items].sort();
  /** @type {string[][]} */
  const out = [];
  /** @type {boolean[]} */
  const used = sorted.map(() => false);
  /** @type {string[]} */
  const path = [];
  function dfs() {
    if (path.length === sorted.length) {
      out.push(path.slice());
      return;
    }
    for (let i = 0; i < sorted.length; i++) {
      if (used[i]) continue;
      if (i > 0 && sorted[i] === sorted[i - 1] && !used[i - 1]) continue;
      used[i] = true;
      path.push(sorted[i]);
      dfs();
      path.pop();
      used[i] = false;
    }
  }
  dfs();
  return out;
}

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
 * @param {number} days
 * @returns {Record<string, number>}
 */
export function allocateDifficultyCounts(days) {
  const n = Math.max(0, Math.floor(Number(days) || 0));
  return {
    easy: n * DAY_DIFFICULTY_QUOTA.easy,
    medium: n * DAY_DIFFICULTY_QUOTA.medium,
    hard: n * DAY_DIFFICULTY_QUOTA.hard,
  };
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
 * @param {Iterable<{ difficulty?: string }>} items
 * @returns {Record<string, number>}
 */
export function countByDifficulty(items) {
  const out = Object.fromEntries(QUEUE_DIFFICULTIES.map((k) => [k, 0]));
  for (const item of items) {
    const d = String(item?.difficulty || "");
    if (out[d] != null) out[d] += 1;
  }
  return out;
}

/**
 * @typedef {{ event_id: string, era: string, title?: string, difficulty?: string }} BankEvent
 */

/**
 * @returns {Record<string, Record<string, BankEvent[]>>}
 */
function emptyBuckets() {
  return Object.fromEntries(
    ERA_KEYS.map((era) => [
      era,
      Object.fromEntries(QUEUE_DIFFICULTIES.map((d) => [d, []])),
    ])
  );
}

/**
 * @param {BankEvent[]} bank
 * @param {Set<string>} usedIds
 * @returns {Record<string, Record<string, BankEvent[]>>}
 */
function bucketBank(bank, usedIds) {
  const buckets = emptyBuckets();
  for (const row of bank) {
    const id = String(row.event_id || "");
    const era = String(row.era || "");
    const difficulty = String(row.difficulty || "");
    if (!id || usedIds.has(id)) continue;
    if (!buckets[era]) continue;
    if (!buckets[era][difficulty]) continue;
    buckets[era][difficulty].push(row);
  }
  return buckets;
}

/**
 * @param {Record<string, Record<string, BankEvent[]>>} buckets
 * @returns {Record<string, Record<string, number>>}
 */
function bucketCounts(buckets) {
  return Object.fromEntries(
    ERA_KEYS.map((era) => [
      era,
      Object.fromEntries(
        QUEUE_DIFFICULTIES.map((d) => [
          d,
          Array.isArray(buckets[era]?.[d]) ? buckets[era][d].length : 0,
        ])
      ),
    ])
  );
}

/**
 * @param {Record<string, Record<string, number>>} counts
 */
function serializeCounts(counts) {
  return ERA_KEYS.map((era) =>
    QUEUE_DIFFICULTIES.map((d) => counts[era][d]).join(",")
  ).join("|");
}

/**
 * @param {Record<string, Record<string, number>>} counts
 * @param {readonly string[]} assignment diffs aligned to ERA_DAY_SLOTS
 */
function canTakeCounts(counts, assignment) {
  /** @type {Record<string, Record<string, number>>} */
  const need = Object.fromEntries(
    ERA_KEYS.map((era) => [
      era,
      Object.fromEntries(QUEUE_DIFFICULTIES.map((d) => [d, 0])),
    ])
  );
  for (let i = 0; i < ERA_DAY_SLOTS.length; i++) {
    const era = ERA_DAY_SLOTS[i];
    const diff = assignment[i];
    need[era][diff] += 1;
  }
  for (const era of ERA_KEYS) {
    for (const d of QUEUE_DIFFICULTIES) {
      if ((counts[era][d] || 0) < need[era][d]) return false;
    }
  }
  return true;
}

/**
 * @param {Record<string, Record<string, number>>} counts
 * @param {readonly string[]} assignment
 * @returns {Record<string, Record<string, number>>}
 */
function takeCounts(counts, assignment) {
  const next = Object.fromEntries(
    ERA_KEYS.map((era) => [
      era,
      Object.fromEntries(
        QUEUE_DIFFICULTIES.map((d) => [d, counts[era][d]])
      ),
    ])
  );
  for (let i = 0; i < ERA_DAY_SLOTS.length; i++) {
    next[ERA_DAY_SLOTS[i]][assignment[i]] -= 1;
  }
  return next;
}

/**
 * Max number of complete dual-quota days formable from inventory counts.
 * @param {Record<string, Record<string, number>>} counts
 * @param {Map<string, number>} [memo]
 */
export function maxCompleteDaysFromCounts(counts, memo = new Map()) {
  const key = serializeCounts(counts);
  if (memo.has(key)) return /** @type {number} */ (memo.get(key));
  let best = 0;
  for (const assignment of DAY_DIFFICULTY_ASSIGNMENTS) {
    if (!canTakeCounts(counts, assignment)) continue;
    const next = takeCounts(counts, assignment);
    best = Math.max(best, 1 + maxCompleteDaysFromCounts(next, memo));
    // Upper bound: cannot exceed scarcest era/difficulty quota unit.
    if (best >= upperBoundCompleteDays(counts)) break;
  }
  memo.set(key, best);
  return best;
}

/**
 * @param {Record<string, Record<string, number>>} counts
 */
function upperBoundCompleteDays(counts) {
  let eraMr = 0;
  let eraOther = Infinity;
  for (const era of ERA_KEYS) {
    let n = 0;
    for (const d of QUEUE_DIFFICULTIES) n += counts[era][d] || 0;
    if (era === "more_recent") eraMr = Math.floor(n / 2);
    else eraOther = Math.min(eraOther, n);
  }
  let easy = 0;
  let medium = 0;
  let hard = 0;
  for (const era of ERA_KEYS) {
    easy += counts[era].easy || 0;
    medium += counts[era].medium || 0;
    hard += counts[era].hard || 0;
  }
  return Math.min(
    eraMr,
    eraOther === Infinity ? 0 : eraOther,
    Math.floor(easy / 2),
    medium,
    Math.floor(hard / 2)
  );
}

/**
 * Peek+consume one event for (era, difficulty). Mutates buckets.
 * @param {Record<string, Record<string, BankEvent[]>>} buckets
 * @param {string} era
 * @param {string} difficulty
 * @returns {BankEvent | null}
 */
function takeEvent(buckets, era, difficulty) {
  const list = buckets[era]?.[difficulty];
  if (!list || !list.length) return null;
  return list.shift() || null;
}

/**
 * Put an event back at the front (undo).
 * @param {Record<string, Record<string, BankEvent[]>>} buckets
 * @param {BankEvent} row
 */
function untakeEvent(buckets, row) {
  const era = String(row.era || "");
  const difficulty = String(row.difficulty || "");
  buckets[era][difficulty].unshift(row);
}

/**
 * Select one complete dual-quota day, preferring assignments that leave
 * `remainingTarget - 1` further complete days possible. Deterministic.
 * @param {Record<string, Record<string, BankEvent[]>>} buckets
 * @param {number} remainingTarget including this day
 * @returns {BankEvent[] | null}
 */
function selectCompleteDay(buckets, remainingTarget) {
  const memo = new Map();
  for (const assignment of DAY_DIFFICULTY_ASSIGNMENTS) {
    /** @type {BankEvent[]} */
    const taken = [];
    let ok = true;
    for (let i = 0; i < ERA_DAY_SLOTS.length; i++) {
      const row = takeEvent(buckets, ERA_DAY_SLOTS[i], assignment[i]);
      if (!row) {
        ok = false;
        break;
      }
      taken.push(row);
    }
    if (!ok) {
      for (let i = taken.length - 1; i >= 0; i--) untakeEvent(buckets, taken[i]);
      continue;
    }
    const left = maxCompleteDaysFromCounts(bucketCounts(buckets), memo);
    if (left >= remainingTarget - 1) {
      return orderDayEvents(taken);
    }
    for (let i = taken.length - 1; i >= 0; i--) untakeEvent(buckets, taken[i]);
  }
  return null;
}

/**
 * Order selected events in ERA_DAY_SLOTS order (already), stable by pick order.
 * @param {BankEvent[]} events
 */
function orderDayEvents(events) {
  return events.slice();
}

/**
 * Maximal partial fill under both per-day quotas (never exceeds either).
 * Deterministic: prefers more slots, then lexicographically earlier pick paths.
 * @param {Record<string, Record<string, BankEvent[]>>} buckets
 * @returns {BankEvent[]}
 */
function selectPartialDay(buckets) {
  /** @type {BankEvent[]} */
  let best = [];
  /** @type {BankEvent[]} */
  const chosen = [];

  /**
   * @param {number} slotIdx
   * @param {Record<string, number>} diffHave
   */
  function dfs(slotIdx, diffHave) {
    if (chosen.length > best.length) best = chosen.slice();
    if (slotIdx >= ERA_DAY_SLOTS.length) return;
    // Bound: even filling every remaining slot cannot beat best → still explore
    // picks before skips so shorter equal-length paths prefer earlier fills.
    const era = ERA_DAY_SLOTS[slotIdx];

    for (const diff of QUEUE_DIFFICULTIES) {
      if ((diffHave[diff] || 0) >= DAY_DIFFICULTY_QUOTA[diff]) continue;
      const row = takeEvent(buckets, era, diff);
      if (!row) continue;
      chosen.push(row);
      diffHave[diff] = (diffHave[diff] || 0) + 1;
      dfs(slotIdx + 1, diffHave);
      diffHave[diff] -= 1;
      chosen.pop();
      untakeEvent(buckets, row);
      // After exploring this pick branch, if we already have a full day, stop.
      if (best.length >= EVENTS_PER_DAY) return;
    }
    // Skip this era slot (partial day).
    dfs(slotIdx + 1, diffHave);
  }

  dfs(0, Object.fromEntries(QUEUE_DIFFICULTIES.map((d) => [d, 0])));

  // Commit the best selection by taking those exact events from buckets.
  // Re-find via ids since dfs restored buckets.
  if (!best.length) return [];
  const want = new Set(best.map((r) => r.event_id));
  /** @type {BankEvent[]} */
  const committed = [];
  for (const row of best) {
    const list = buckets[row.era]?.[String(row.difficulty || "")];
    if (!list) continue;
    const idx = list.findIndex((r) => r.event_id === row.event_id);
    if (idx < 0) continue;
    const [got] = list.splice(idx, 1);
    committed.push(got);
    want.delete(row.event_id);
  }
  return orderDayEvents(committed);
}

/**
 * Build a 14-day planning forecast.
 * Days already present in the live schedule keep those event ids (source=live).
 * Empty days are filled from the event bank using era + difficulty quotas.
 * Never mutates schedule.json — this is a D1/planning view only.
 *
 * @param {{
 *   startPuzzleNumber: number,
 *   liveSchedule: Record<string, string[]>,
 *   bank: Array<BankEvent>,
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

  const buckets = bucketBank(bank, usedIds);

  /** @type {Array<{
   *   puzzleNumber: number,
   *   source: 'live' | 'bank' | 'partial' | 'empty',
   *   eventIds: string[],
   *   eras: string[],
   *   titles: string[],
   *   difficulties: string[],
   * }>} */
  const days = [];
  /** @type {number[]} */
  const bankDayIndexes = [];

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
    bankDayIndexes.push(days.length);
    days.push({
      puzzleNumber,
      source: "empty",
      eventIds: [],
      eras: [],
      titles: [],
      difficulties: [],
    });
  }

  const bankDaysTarget = bankDayIndexes.length;
  const bankSlotsTarget = bankDaysTarget * eventsPerDay;
  const maxComplete = Math.min(
    bankDaysTarget,
    maxCompleteDaysFromCounts(bucketCounts(buckets))
  );

  /** @type {BankEvent[]} */
  const filledEvents = [];

  for (let bi = 0; bi < bankDayIndexes.length; bi++) {
    const dayIdx = bankDayIndexes[bi];
    /** @type {BankEvent[] | null} */
    let picked = null;
    if (bi < maxComplete) {
      picked = selectCompleteDay(buckets, maxComplete - bi);
    }
    if (!picked || picked.length < eventsPerDay) {
      picked = selectPartialDay(buckets);
    }

    const eventIds = picked.map((r) => r.event_id);
    const eras = picked.map((r) => r.era);
    const titles = picked.map((r) => String(r.title || ""));
    const difficulties = picked.map((r) => String(r.difficulty || ""));
    for (const id of eventIds) usedIds.add(id);
    filledEvents.push(...picked);

    let source = "bank";
    if (eventIds.length === 0) source = "empty";
    else if (eventIds.length < eventsPerDay) source = "partial";

    days[dayIdx] = {
      puzzleNumber: days[dayIdx].puzzleNumber,
      source,
      eventIds,
      eras,
      titles,
      difficulties,
    };
  }

  const bankSlotsFilled = filledEvents.length;
  const filledByEra = countByEra(filledEvents);
  const filledByDifficulty = countByDifficulty(filledEvents);
  const remainingByEra = countRemainingByEra(buckets);
  const remainingByDifficulty = countRemainingByDifficulty(buckets);
  const remainingUnusedCount = ERA_KEYS.reduce(
    (s, era) =>
      s +
      QUEUE_DIFFICULTIES.reduce(
        (t, d) => t + (buckets[era]?.[d]?.length || 0),
        0
      ),
    0
  );

  const shortage = computeShortage({
    bankSlotsTarget,
    bankSlotsFilled,
    bankDaysTarget,
    filledByEra,
    filledByDifficulty,
    remainingByEra,
    remainingByDifficulty,
    remainingUnusedCount,
    completeDaysFilled: maxComplete,
    quotas,
  });

  return {
    startPuzzleNumber: start,
    forecastDays,
    eventsPerDay,
    days,
    shortage,
    bankCounts: remainingByEra,
    bankDifficultyCounts: remainingByDifficulty,
    bankSlotsTarget,
    bankSlotsFilled,
  };
}

/**
 * @param {Record<string, Record<string, BankEvent[]>>} buckets
 */
function countRemainingByEra(buckets) {
  return Object.fromEntries(
    ERA_KEYS.map((era) => [
      era,
      QUEUE_DIFFICULTIES.reduce(
        (s, d) => s + (buckets[era]?.[d]?.length || 0),
        0
      ),
    ])
  );
}

/**
 * @param {Record<string, Record<string, BankEvent[]>>} buckets
 */
function countRemainingByDifficulty(buckets) {
  return Object.fromEntries(
    QUEUE_DIFFICULTIES.map((d) => [
      d,
      ERA_KEYS.reduce((s, era) => s + (buckets[era]?.[d]?.length || 0), 0),
    ])
  );
}

/**
 * Shortage vs the bank-fill portion of the 2-week forecast (live days excluded).
 * Reports both era and difficulty shortfalls, plus shape-mismatch when unused
 * bank cards remain but cannot complete more dual-quota days.
 *
 * @param {{
 *   bankSlotsTarget: number,
 *   bankSlotsFilled: number,
 *   bankDaysTarget: number,
 *   filledByEra: Record<string, number>,
 *   filledByDifficulty: Record<string, number>,
 *   remainingByEra: Record<string, number>,
 *   remainingByDifficulty: Record<string, number>,
 *   remainingUnusedCount: number,
 *   completeDaysFilled: number,
 *   quotas?: Record<string, number>,
 * }} args
 */
export function computeShortage({
  bankSlotsTarget,
  bankSlotsFilled,
  bankDaysTarget,
  filledByEra,
  filledByDifficulty,
  remainingByEra,
  remainingByDifficulty,
  remainingUnusedCount,
  completeDaysFilled,
}) {
  const shortSlots = Math.max(0, bankSlotsTarget - bankSlotsFilled);
  const neededByEra = {
    deep_time: bankDaysTarget * DAY_ERA_QUOTA.deep_time,
    prehistory: bankDaysTarget * DAY_ERA_QUOTA.prehistory,
    ancient: bankDaysTarget * DAY_ERA_QUOTA.ancient,
    more_recent: bankDaysTarget * DAY_ERA_QUOTA.more_recent,
  };
  const neededByDifficulty = allocateDifficultyCounts(bankDaysTarget);

  /** @type {Record<string, number>} */
  const shortByEra = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  for (const era of ERA_KEYS) {
    shortByEra[era] = Math.max(
      0,
      (neededByEra[era] || 0) - (filledByEra[era] || 0)
    );
  }

  /** @type {Record<string, number>} */
  const shortByDifficulty = Object.fromEntries(
    QUEUE_DIFFICULTIES.map((k) => [k, 0])
  );
  for (const d of QUEUE_DIFFICULTIES) {
    shortByDifficulty[d] = Math.max(
      0,
      (neededByDifficulty[d] || 0) - (filledByDifficulty[d] || 0)
    );
  }

  const incompleteDays = Math.max(0, bankDaysTarget - completeDaysFilled);
  const shapeMismatch =
    shortSlots > 0 &&
    remainingUnusedCount > 0 &&
    incompleteDays > 0;

  const needsBackfill = shortSlots > 0;
  const lines = [];
  if (needsBackfill) {
    lines.push(
      `Event bank needs ${shortSlots} more approved card${
        shortSlots === 1 ? "" : "s"
      } to fill the 2-week planning forecast (${bankSlotsFilled}/${bankSlotsTarget} bank slots filled; ${completeDaysFilled}/${bankDaysTarget} complete dual-quota days).`
    );
    const eraParts = ERA_KEYS.filter((e) => shortByEra[e] > 0).map(
      (e) => `${ERA_LABELS[e]} short by ${shortByEra[e]}`
    );
    if (eraParts.length) lines.push(`By era: ${eraParts.join("; ")}.`);
    const diffParts = QUEUE_DIFFICULTIES.filter(
      (d) => shortByDifficulty[d] > 0
    ).map((d) => `${DIFFICULTY_LABELS[d]} short by ${shortByDifficulty[d]}`);
    if (diffParts.length) {
      lines.push(`By difficulty: ${diffParts.join("; ")}.`);
    }
    if (shapeMismatch) {
      lines.push(
        `Bank still has ${remainingUnusedCount} unused card${
          remainingUnusedCount === 1 ? "" : "s"
        }, but the era×difficulty mix cannot complete the remaining dual-quota day${
          incompleteDays === 1 ? "" : "s"
        } (need 2 more recent + 1 deep time + 1 prehistory + 1 ancient, and 2 easy + 1 medium + 2 hard each day).`
      );
    }
  }

  return {
    needsBackfill,
    shortSlots,
    shortByEra,
    shortByDifficulty,
    neededByEra,
    neededByDifficulty,
    remainingByEra,
    remainingByDifficulty,
    remainingUnusedCount,
    completeDaysFilled,
    bankDaysTarget,
    shapeMismatch,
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

/**
 * Naive greedy fill used only in tests: era-slot order, first bank-order
 * event in that era whose difficulty still fits the day difficulty quota.
 * Can strand a valid day when scarce difficulties are taken too early.
 * @param {BankEvent[]} bank
 * @returns {BankEvent[] | null} null if cannot fill 5 under both quotas greedily
 */
export function naiveGreedyPickDay(bank) {
  /** @type {Record<string, BankEvent[]>} */
  const byEra = Object.fromEntries(ERA_KEYS.map((k) => [k, []]));
  for (const row of bank) {
    const era = String(row.era || "");
    const difficulty = String(row.difficulty || "");
    if (!byEra[era]) continue;
    if (!QUEUE_DIFFICULTIES.includes(/** @type {'easy'|'medium'|'hard'} */ (difficulty))) {
      continue;
    }
    byEra[era].push(row);
  }
  /** @type {Record<string, number>} */
  const diffHave = Object.fromEntries(QUEUE_DIFFICULTIES.map((d) => [d, 0]));
  /** @type {Set<string>} */
  const used = new Set();
  /** @type {BankEvent[]} */
  const picked = [];
  for (const era of ERA_DAY_SLOTS) {
    let got = null;
    for (const row of byEra[era]) {
      if (used.has(row.event_id)) continue;
      const diff = String(row.difficulty || "");
      if ((diffHave[diff] || 0) >= DAY_DIFFICULTY_QUOTA[diff]) continue;
      got = row;
      used.add(row.event_id);
      diffHave[diff] = (diffHave[diff] || 0) + 1;
      break;
    }
    if (!got) return null;
    picked.push(got);
  }
  return picked;
}
