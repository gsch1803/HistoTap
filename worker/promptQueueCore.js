/**
 * Pure helpers for the official prompt-queue / event-bank / 2-week forecast.
 * Worker-safe (no Node fs). Also imported by unit tests.
 *
 * Bank-filled days must satisfy BOTH quotas simultaneously:
 *   eras:         2 more_recent, 1 deep_time, 1 prehistory, 1 ancient
 *   difficulties: 2 easy, 1 medium, 2 hard
 *
 * A bank card may allow multiple difficulties; the forecast assigns it to
 * exactly one allowed difficulty slot for that day.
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

/**
 * Canonical keys for allowed-difficulty sets (sorted by QUEUE_DIFFICULTIES).
 * Used for inventory counting with multi-difficulty cards.
 */
export const DIFF_SET_KEYS = Object.freeze([
  "easy",
  "medium",
  "hard",
  "easy+medium",
  "easy+hard",
  "medium+hard",
  "easy+medium+hard",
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
 * Normalize any legacy/single/multi difficulty input to a sorted unique list.
 * Accepts: "hard", "easy,medium", '["easy","medium"]', ["easy","medium"],
 * or an object with `difficulties` / `difficulty`.
 * @param {unknown} input
 * @returns {string[]}
 */
export function normalizeDifficulties(input) {
  /** @type {unknown[]} */
  let raw = [];
  if (input == null || input === "") {
    raw = [];
  } else if (Array.isArray(input)) {
    raw = input;
  } else if (typeof input === "string") {
    const s = input.trim();
    if (!s) raw = [];
    else if (s.startsWith("[")) {
      try {
        const parsed = JSON.parse(s);
        raw = Array.isArray(parsed) ? parsed : [s];
      } catch {
        raw = s.split(/[,+|/\s]+/).filter(Boolean);
      }
    } else if (/[,+|/]/.test(s)) {
      raw = s.split(/[,+|/\s]+/).filter(Boolean);
    } else {
      raw = [s];
    }
  } else if (typeof input === "object") {
    const obj = /** @type {Record<string, unknown>} */ (input);
    if (Array.isArray(obj.difficulties)) raw = obj.difficulties;
    else if (typeof obj.difficulties_json === "string") {
      return normalizeDifficulties(obj.difficulties_json);
    } else if (obj.difficulty != null) {
      return normalizeDifficulties(obj.difficulty);
    }
  }

  /** @type {Set<string>} */
  const set = new Set();
  for (const x of raw) {
    const d = String(x || "")
      .trim()
      .toLowerCase();
    if (
      QUEUE_DIFFICULTIES.includes(/** @type {'easy'|'medium'|'hard'} */ (d))
    ) {
      set.add(d);
    }
  }
  return QUEUE_DIFFICULTIES.filter((d) => set.has(d));
}

/**
 * Primary difficulty for the legacy `difficulty` column / field.
 * @param {string[]} difficulties
 */
export function primaryDifficulty(difficulties) {
  const list = Array.isArray(difficulties) ? difficulties : [];
  return list[0] || "";
}

/**
 * @param {string[]} difficulties
 */
export function difficultySetKey(difficulties) {
  const list = normalizeDifficulties(difficulties);
  return list.length ? list.join("+") : "";
}

/**
 * Set keys that can fill a required difficulty, tightest first.
 * @param {string} diff
 * @returns {string[]}
 */
export function setKeysCovering(diff) {
  return DIFF_SET_KEYS.filter((k) => k.split("+").includes(diff)).sort(
    (a, b) => {
      const sa = a.split("+").length;
      const sb = b.split("+").length;
      if (sa !== sb) return sa - sb;
      return a.localeCompare(b);
    }
  );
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
 * Count by assigned (or primary) difficulty — each event once.
 * @param {Iterable<{ difficulty?: string, assignedDifficulty?: string }>} items
 * @returns {Record<string, number>}
 */
export function countByDifficulty(items) {
  const out = Object.fromEntries(QUEUE_DIFFICULTIES.map((k) => [k, 0]));
  for (const item of items) {
    const d = String(item?.assignedDifficulty || item?.difficulty || "");
    if (out[d] != null) out[d] += 1;
  }
  return out;
}

/**
 * @typedef {{
 *   event_id: string,
 *   era: string,
 *   title?: string,
 *   difficulty?: string,
 *   difficulties?: string[],
 *   assignedDifficulty?: string,
 * }} BankEvent
 */

/**
 * Normalize a bank row (or decision-like object) to include `difficulties`.
 * @param {Record<string, unknown>} row
 * @returns {BankEvent | null}
 */
export function normalizeBankEvent(row) {
  if (!row || typeof row !== "object") return null;
  const event_id = String(row.event_id || row.id || "").trim();
  const era = String(row.era || "").trim();
  if (!event_id || !ERA_KEYS.includes(era)) return null;

  let difficulties = normalizeDifficulties(row.difficulties);
  if (!difficulties.length && row.difficulties_json != null) {
    difficulties = normalizeDifficulties(row.difficulties_json);
  }
  if (!difficulties.length) {
    difficulties = normalizeDifficulties(row.difficulty);
  }
  if (!difficulties.length) return null;

  return {
    event_id,
    era,
    title: row.title != null ? String(row.title) : undefined,
    difficulty: primaryDifficulty(difficulties),
    difficulties,
  };
}

/**
 * Normalize a saved decision blob (legacy single string → difficulties[]).
 * @param {Record<string, unknown>} decision
 */
export function normalizeDecisionDifficulties(decision) {
  if (!decision || typeof decision !== "object") return decision;
  const difficulties = normalizeDifficulties(
    decision.difficulties != null ? decision.difficulties : decision.difficulty
  );
  return {
    ...decision,
    difficulties: difficulties.length ? difficulties : null,
    difficulty: difficulties.length
      ? primaryDifficulty(difficulties)
      : decision.difficulty ?? null,
  };
}

/**
 * @param {Record<string, unknown>} decisions
 */
export function normalizeDecisionsMap(decisions) {
  if (!decisions || typeof decisions !== "object") return {};
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [id, raw] of Object.entries(decisions)) {
    out[id] =
      raw && typeof raw === "object"
        ? normalizeDecisionDifficulties(/** @type {Record<string, unknown>} */ (raw))
        : raw;
  }
  return out;
}

/**
 * @returns {Record<string, BankEvent[]>}
 */
function emptyPool() {
  return Object.fromEntries(ERA_KEYS.map((k) => [k, []]));
}

/**
 * @param {BankEvent[]} bank
 * @param {Set<string>} usedIds
 * @returns {Record<string, BankEvent[]>}
 */
function buildPool(bank, usedIds) {
  const pool = emptyPool();
  for (const raw of bank) {
    const row = normalizeBankEvent(/** @type {Record<string, unknown>} */ (raw));
    if (!row || usedIds.has(row.event_id)) continue;
    pool[row.era].push(row);
  }
  return pool;
}

/**
 * @returns {Record<string, Record<string, number>>}
 */
function emptySetCounts() {
  return Object.fromEntries(
    ERA_KEYS.map((era) => [
      era,
      Object.fromEntries(DIFF_SET_KEYS.map((k) => [k, 0])),
    ])
  );
}

/**
 * @param {Record<string, BankEvent[]>} pool
 */
function setCountsFromPool(pool) {
  const counts = emptySetCounts();
  for (const era of ERA_KEYS) {
    for (const row of pool[era] || []) {
      const key = difficultySetKey(row.difficulties || []);
      if (!key || counts[era][key] == null) continue;
      counts[era][key] += 1;
    }
  }
  return counts;
}

/**
 * @param {Record<string, Record<string, number>>} counts
 */
function serializeSetCounts(counts) {
  return ERA_KEYS.map((era) =>
    DIFF_SET_KEYS.map((k) => counts[era][k] || 0).join(",")
  ).join("|");
}

/**
 * @param {Record<string, Record<string, number>>} counts
 */
function cloneSetCounts(counts) {
  return Object.fromEntries(
    ERA_KEYS.map((era) => [
      era,
      Object.fromEntries(
        DIFF_SET_KEYS.map((k) => [k, counts[era][k] || 0])
      ),
    ])
  );
}

/**
 * @param {Record<string, Record<string, number>>} counts
 */
function upperBoundFromSetCounts(counts) {
  let total = 0;
  let eraMr = 0;
  let eraOther = Infinity;
  for (const era of ERA_KEYS) {
    let n = 0;
    for (const k of DIFF_SET_KEYS) n += counts[era][k] || 0;
    total += n;
    if (era === "more_recent") eraMr = Math.floor(n / 2);
    else eraOther = Math.min(eraOther, n);
  }
  return Math.min(
    eraMr,
    eraOther === Infinity ? 0 : eraOther,
    Math.floor(total / EVENTS_PER_DAY)
  );
}

/**
 * Max complete dual-quota days from set-type inventory (multi-difficulty aware).
 * @param {Record<string, Record<string, number>>} counts
 * @param {Map<string, number>} [memo]
 */
export function maxCompleteDaysFromCounts(counts, memo = new Map()) {
  // Accept legacy (era → difficulty) counts by converting single-diff keys.
  const normalized = looksLikeLegacyDiffCounts(counts)
    ? legacyDiffCountsToSetCounts(counts)
    : counts;
  return maxCompleteDaysFromSetCounts(normalized, memo);
}

/**
 * @param {Record<string, Record<string, number>>} counts
 */
function looksLikeLegacyDiffCounts(counts) {
  if (!counts || typeof counts !== "object") return false;
  const sample = counts.deep_time || counts[ERA_KEYS[0]];
  if (!sample || typeof sample !== "object") return false;
  return (
    Object.prototype.hasOwnProperty.call(sample, "easy") &&
    !Object.prototype.hasOwnProperty.call(sample, "easy+medium")
  );
}

/**
 * @param {Record<string, Record<string, number>>} counts
 */
function legacyDiffCountsToSetCounts(counts) {
  const out = emptySetCounts();
  for (const era of ERA_KEYS) {
    for (const d of QUEUE_DIFFICULTIES) {
      out[era][d] = counts[era]?.[d] || 0;
    }
  }
  return out;
}

/**
 * @param {Record<string, Record<string, number>>} counts
 * @param {Map<string, number>} [memo]
 */
function maxCompleteDaysFromSetCounts(counts, memo = new Map()) {
  const key = serializeSetCounts(counts);
  if (memo.has(key)) return /** @type {number} */ (memo.get(key));

  let best = 0;
  const ub = upperBoundFromSetCounts(counts);
  if (ub <= 0) {
    memo.set(key, 0);
    return 0;
  }

  for (const assignment of DAY_DIFFICULTY_ASSIGNMENTS) {
    /**
     * @param {number} slotIdx
     * @param {Record<string, Record<string, number>>} cur
     */
    function cover(slotIdx, cur) {
      if (best >= ub) return;
      if (slotIdx >= ERA_DAY_SLOTS.length) {
        best = Math.max(best, 1 + maxCompleteDaysFromSetCounts(cur, memo));
        return;
      }
      const era = ERA_DAY_SLOTS[slotIdx];
      const need = assignment[slotIdx];
      for (const sk of setKeysCovering(need)) {
        if ((cur[era][sk] || 0) < 1) continue;
        cur[era][sk] -= 1;
        cover(slotIdx + 1, cur);
        cur[era][sk] += 1;
        if (best >= ub) return;
      }
    }
    cover(0, cloneSetCounts(counts));
    if (best >= ub) break;
  }

  memo.set(key, best);
  return best;
}

/**
 * Eligible pool indexes for (era, requiredDiff), tightest sets first.
 * @param {Record<string, BankEvent[]>} pool
 * @param {string} era
 * @param {string} requiredDiff
 * @param {Set<string>} usedIds
 * @returns {number[]}
 */
function eligibleIndexes(pool, era, requiredDiff, usedIds) {
  const list = pool[era] || [];
  /** @type {{ idx: number, size: number }[]} */
  const scored = [];
  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    if (usedIds.has(row.event_id)) continue;
    const diffs = row.difficulties || normalizeDifficulties(row.difficulty);
    if (!diffs.includes(requiredDiff)) continue;
    scored.push({ idx: i, size: diffs.length });
  }
  scored.sort((a, b) => {
    if (a.size !== b.size) return a.size - b.size;
    return a.idx - b.idx;
  });
  return scored.map((s) => s.idx);
}

/**
 * Match one difficulty assignment against the pool (backtracking).
 * Returns copies with assignedDifficulty set; does not mutate pool until commit.
 * @param {Record<string, BankEvent[]>} pool
 * @param {readonly string[]} assignment
 * @returns {BankEvent[] | null}
 */
function matchAssignment(pool, assignment) {
  /** @type {BankEvent[]} */
  const picked = [];
  /** @type {Set<string>} */
  const usedIds = new Set();

  /**
   * @param {number} slotIdx
   * @returns {boolean}
   */
  function dfs(slotIdx) {
    if (slotIdx >= ERA_DAY_SLOTS.length) return true;
    const era = ERA_DAY_SLOTS[slotIdx];
    const need = assignment[slotIdx];
    for (const idx of eligibleIndexes(pool, era, need, usedIds)) {
      const row = pool[era][idx];
      usedIds.add(row.event_id);
      picked.push({
        ...row,
        difficulties: [...(row.difficulties || [])],
        assignedDifficulty: need,
        difficulty: need,
      });
      if (dfs(slotIdx + 1)) return true;
      picked.pop();
      usedIds.delete(row.event_id);
    }
    return false;
  }

  return dfs(0) ? picked : null;
}

/**
 * Remove matched events from the pool (by event_id).
 * @param {Record<string, BankEvent[]>} pool
 * @param {BankEvent[]} taken
 */
function commitTaken(pool, taken) {
  const ids = new Set(taken.map((r) => r.event_id));
  for (const era of ERA_KEYS) {
    pool[era] = (pool[era] || []).filter((r) => !ids.has(r.event_id));
  }
}

/**
 * Select one complete dual-quota day, preferring assignments that leave
 * `remainingTarget - 1` further complete days possible. Deterministic.
 * @param {Record<string, BankEvent[]>} pool
 * @param {number} remainingTarget including this day
 * @returns {BankEvent[] | null}
 */
function selectCompleteDay(pool, remainingTarget) {
  const memo = new Map();
  for (const assignment of DAY_DIFFICULTY_ASSIGNMENTS) {
    const matched = matchAssignment(pool, assignment);
    if (!matched) continue;
    commitTaken(pool, matched);
    const left = maxCompleteDaysFromSetCounts(setCountsFromPool(pool), memo);
    if (left >= remainingTarget - 1) {
      return matched;
    }
    // Restore: put events back at front in reverse order for stability.
    for (let i = matched.length - 1; i >= 0; i--) {
      const row = matched[i];
      const { assignedDifficulty: _a, ...rest } = row;
      pool[row.era].unshift({
        ...rest,
        difficulties: [...(rest.difficulties || [])],
        difficulty: primaryDifficulty(rest.difficulties || []),
      });
    }
  }
  return null;
}

/**
 * Maximal partial fill under both per-day quotas (never exceeds either).
 * @param {Record<string, BankEvent[]>} pool
 * @returns {BankEvent[]}
 */
function selectPartialDay(pool) {
  /** @type {BankEvent[]} */
  let best = [];
  /** @type {BankEvent[]} */
  const chosen = [];
  /** @type {Set<string>} */
  const usedIds = new Set();

  /**
   * @param {number} slotIdx
   * @param {Record<string, number>} diffHave
   */
  function dfs(slotIdx, diffHave) {
    if (chosen.length > best.length) best = chosen.slice();
    if (slotIdx >= ERA_DAY_SLOTS.length) return;
    if (best.length >= EVENTS_PER_DAY) return;

    const era = ERA_DAY_SLOTS[slotIdx];
    for (const diff of QUEUE_DIFFICULTIES) {
      if ((diffHave[diff] || 0) >= DAY_DIFFICULTY_QUOTA[diff]) continue;
      for (const idx of eligibleIndexes(pool, era, diff, usedIds)) {
        const row = pool[era][idx];
        usedIds.add(row.event_id);
        chosen.push({
          ...row,
          difficulties: [...(row.difficulties || [])],
          assignedDifficulty: diff,
          difficulty: diff,
        });
        diffHave[diff] = (diffHave[diff] || 0) + 1;
        dfs(slotIdx + 1, diffHave);
        diffHave[diff] -= 1;
        chosen.pop();
        usedIds.delete(row.event_id);
        if (best.length >= EVENTS_PER_DAY) return;
      }
    }
    dfs(slotIdx + 1, diffHave);
  }

  dfs(0, Object.fromEntries(QUEUE_DIFFICULTIES.map((d) => [d, 0])));
  if (!best.length) return [];
  commitTaken(pool, best);
  return best;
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
 *   bank: Array<BankEvent | Record<string, unknown>>,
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

  const pool = buildPool(/** @type {BankEvent[]} */ (bank), usedIds);

  /** @type {Array<{
   *   puzzleNumber: number,
   *   source: 'live' | 'bank' | 'partial' | 'empty',
   *   eventIds: string[],
   *   eras: string[],
   *   titles: string[],
   *   difficulties: string[],
   *   allowedDifficulties: string[][],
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
        allowedDifficulties: eventIds.map(() => []),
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
      allowedDifficulties: [],
    });
  }

  const bankDaysTarget = bankDayIndexes.length;
  const bankSlotsTarget = bankDaysTarget * eventsPerDay;
  const maxComplete = Math.min(
    bankDaysTarget,
    maxCompleteDaysFromSetCounts(setCountsFromPool(pool))
  );

  /** @type {BankEvent[]} */
  const filledEvents = [];

  for (let bi = 0; bi < bankDayIndexes.length; bi++) {
    const dayIdx = bankDayIndexes[bi];
    /** @type {BankEvent[] | null} */
    let picked = null;
    if (bi < maxComplete) {
      picked = selectCompleteDay(pool, maxComplete - bi);
    }
    if (!picked || picked.length < eventsPerDay) {
      picked = selectPartialDay(pool);
    }

    const eventIds = picked.map((r) => r.event_id);
    const eras = picked.map((r) => r.era);
    const titles = picked.map((r) => String(r.title || ""));
    const difficulties = picked.map((r) =>
      String(r.assignedDifficulty || r.difficulty || "")
    );
    const allowedDifficulties = picked.map((r) =>
      normalizeDifficulties(r.difficulties || r.difficulty)
    );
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
      allowedDifficulties,
    };
  }

  const bankSlotsFilled = filledEvents.length;
  const filledByEra = countByEra(filledEvents);
  const filledByDifficulty = countByDifficulty(filledEvents);
  const remainingByEra = countRemainingByEra(pool);
  const remainingByDifficulty = countRemainingCapableByDifficulty(pool);
  const remainingUnusedCount = ERA_KEYS.reduce(
    (s, era) => s + (pool[era]?.length || 0),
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
 * @param {Record<string, BankEvent[]>} pool
 */
function countRemainingByEra(pool) {
  return Object.fromEntries(
    ERA_KEYS.map((era) => [era, Array.isArray(pool[era]) ? pool[era].length : 0])
  );
}

/**
 * How many remaining cards *can* fill each difficulty (a multi-diff card
 * increments each allowed bucket). Used for UI hints only — shortage slots
 * use assigned fills, not this, so flexible cards are not double-counted as
 * filled.
 * @param {Record<string, BankEvent[]>} pool
 */
function countRemainingCapableByDifficulty(pool) {
  const out = Object.fromEntries(QUEUE_DIFFICULTIES.map((d) => [d, 0]));
  for (const era of ERA_KEYS) {
    for (const row of pool[era] || []) {
      for (const d of row.difficulties || []) {
        if (out[d] != null) out[d] += 1;
      }
    }
  }
  return out;
}

/**
 * Shortage vs the bank-fill portion of the 2-week forecast (live days excluded).
 * Reports both era and difficulty shortfalls, plus shape-mismatch when unused
 * bank cards remain but cannot complete more dual-quota days.
 *
 * Difficulty shortfalls use *assigned* fills only (each card counts once),
 * so multi-difficulty flexibility does not inflate filled counts.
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
        } (need 2 more recent + 1 deep time + 1 prehistory + 1 ancient, and 2 easy + 1 medium + 2 hard each day; multi-difficulty cards can fill any one of their allowed slots).`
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
 * event in that era whose *primary* difficulty still fits. Ignores multi-diff
 * flexibility beyond the primary. Can strand a valid day.
 * @param {Array<BankEvent | Record<string, unknown>>} bank
 * @returns {BankEvent[] | null}
 */
export function naiveGreedyPickDay(bank) {
  /** @type {Record<string, BankEvent[]>} */
  const byEra = Object.fromEntries(ERA_KEYS.map((k) => [k, []]));
  for (const raw of bank) {
    const row = normalizeBankEvent(/** @type {Record<string, unknown>} */ (raw));
    if (!row) continue;
    byEra[row.era].push(row);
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
      // Naive: only consider primary difficulty (first allowed), in bank order.
      const diff = primaryDifficulty(row.difficulties || []);
      if (!diff) continue;
      if ((diffHave[diff] || 0) >= DAY_DIFFICULTY_QUOTA[diff]) continue;
      got = { ...row, assignedDifficulty: diff, difficulty: diff };
      used.add(row.event_id);
      diffHave[diff] = (diffHave[diff] || 0) + 1;
      break;
    }
    if (!got) return null;
    picked.push(got);
  }
  return picked;
}
