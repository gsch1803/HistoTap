/**
 * Puzzle number, presentYear, and daily item selection.
 */

import { DIFFICULTY_PATTERN, EPOCH_DATE, ERAS } from "./config.js";
import { orderItemsByDifficultyPattern } from "./dayOrder.js";
import { mulberry32 } from "./range.js";

/**
 * Local calendar Y-M-D of "today" (or overridden).
 * @param {Date} [now]
 * @returns {{ year: number, month: number, day: number }}
 */
export function localYmd(now = new Date()) {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

/**
 * Whole local calendar days between EPOCH_DATE and target, using Date.UTC
 * from local components so DST cannot cause off-by-one.
 * puzzleNumber = daysBetween (epoch day is #0).
 *
 * @param {{ year: number, month: number, day: number }} [target]
 * @returns {number}
 */
export function puzzleNumberForDate(target = localYmd()) {
  const epochUtc = Date.UTC(EPOCH_DATE.year, EPOCH_DATE.month - 1, EPOCH_DATE.day);
  const targetUtc = Date.UTC(target.year, target.month - 1, target.day);
  return Math.floor((targetUtc - epochUtc) / 86_400_000);
}

/**
 * Calendar date of puzzle N (EPOCH + N days), as local Y-M-D components.
 * @param {number} puzzleNumber
 * @returns {{ year: number, month: number, day: number }}
 */
export function dateForPuzzleNumber(puzzleNumber) {
  const epochUtc = Date.UTC(EPOCH_DATE.year, EPOCH_DATE.month - 1, EPOCH_DATE.day);
  const targetUtc = epochUtc + Number(puzzleNumber) * 86_400_000;
  const d = new Date(targetUtc);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

/**
 * Milliseconds until the next local-calendar midnight (next daily quest).
 * @param {Date} [now]
 * @returns {number}
 */
export function msUntilNextLocalMidnight(now = new Date()) {
  const next = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0
  );
  return Math.max(0, next.getTime() - now.getTime());
}

/**
 * Compact "14h 32m" (or "45m" under an hour) for the results countdown.
 * @param {number} ms
 * @returns {string}
 */
export function formatHoursMinutesUntil(ms) {
  const totalMin = Math.max(0, Math.floor(Number(ms) / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m}m`;
  return `${h}h ${m}m`;
}

/**
 * presentYear for a play session.
 * With ?puzzle=N, use the year of that puzzle's own date.
 * Otherwise use the player's local current year.
 *
 * @param {number | null} puzzleOverride  from ?puzzle=N, or null
 * @param {Date} [now]
 * @returns {{ puzzleNumber: number, presentYear: number, puzzleDate: { year: number, month: number, day: number } }}
 */
export function resolvePuzzleContext(puzzleOverride = null, now = new Date()) {
  let puzzleNumber;
  let puzzleDate;
  if (puzzleOverride != null && Number.isFinite(puzzleOverride) && puzzleOverride >= 0) {
    puzzleNumber = Math.floor(puzzleOverride);
    puzzleDate = dateForPuzzleNumber(puzzleNumber);
  } else {
    const today = localYmd(now);
    puzzleNumber = puzzleNumberForDate(today);
    puzzleDate = today;
  }
  // Spec: ?puzzle=N → presentYear is year of that puzzle's date;
  // normally presentYear is the player's local current year.
  const presentYear =
    puzzleOverride != null ? puzzleDate.year : now.getFullYear();
  return { puzzleNumber, presentYear, puzzleDate };
}

/**
 * Look up today's five items from schedule + events pool.
 * @param {number} puzzleNumber
 * @param {Record<string, string[]>} schedule
 * @param {Map<string, object> | Record<string, object>} eventsById
 * @param {{ allowDraft?: boolean, idAllowlist?: Set<string> | null }} [opts]
 * @returns {{ items: object[] } | { error: "missing"|"draft"|"incomplete", message: string }}
 */
export function loadPuzzleItems(puzzleNumber, schedule, eventsById, opts = {}) {
  const { allowDraft = false, idAllowlist = null } = opts;
  const key = String(puzzleNumber);
  const ids = schedule[key];
  if (!ids || !Array.isArray(ids)) {
    return {
      error: "missing",
      message: "No puzzle today — check back tomorrow!",
    };
  }
  if (ids.length !== 5) {
    return {
      error: "incomplete",
      message: "No puzzle today — this day's schedule is incomplete.",
    };
  }

  const get = (id) =>
    eventsById instanceof Map ? eventsById.get(id) : eventsById[id];

  const items = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (idAllowlist && !idAllowlist.has(id)) {
      return {
        error: "incomplete",
        message: "No puzzle today — scheduled event is not on the approved list.",
      };
    }
    const item = get(id);
    if (!item) {
      return {
        error: "incomplete",
        message: "No puzzle today — a scheduled event is missing.",
      };
    }
    if (item.status !== "verified" && !allowDraft) {
      return {
        error: "draft",
        message:
          "No puzzle today — today's events are still being fact-checked. Try ?dev=1 while drafting.",
      };
    }
    if (item.difficulty !== DIFFICULTY_PATTERN[i]) {
      // Soft: still play; we reorder below so in-game order is always the pattern.
    }
    items.push(item);
  }
  return { items: orderItemsByDifficultyPattern(items) };
}

/**
 * Build a random five-round lineup: DIFFICULTY_PATTERN × one-of-each era.
 * Prefers exact era+difficulty matches; falls back so play never stalls.
 * Optional per-event weights (e.g. prompt-taste likes) bias the draw.
 *
 * @param {Map<string, object> | object[]} eventsByIdOrList
 * @param {{
 *   allowDraft?: boolean,
 *   seed?: number,
 *   weightFor?: (event: object) => number,
 *   onlyNewPrompts?: boolean,
 *   idAllowlist?: Set<string> | null,
 *   excludeIds?: Set<string> | string[] | null,
 *   preferProduction?: boolean,
 * }} [opts]
 * @returns {{ items: object[], seed: number }}
 */
export function pickRandomPuzzleItems(eventsByIdOrList, opts = {}) {
  const {
    allowDraft = false,
    seed = Date.now() >>> 0,
    weightFor = () => 1,
    onlyNewPrompts = false,
    idAllowlist = null,
    excludeIds = null,
    preferProduction = true,
  } = opts;
  const rng = mulberry32(seed >>> 0);
  const excluded =
    excludeIds instanceof Set
      ? excludeIds
      : Array.isArray(excludeIds)
        ? new Set(excludeIds)
        : null;
  const list =
    eventsByIdOrList instanceof Map
      ? [...eventsByIdOrList.values()]
      : Array.isArray(eventsByIdOrList)
        ? eventsByIdOrList
        : Object.values(eventsByIdOrList);

  const base = list.filter(
    (e) =>
      e?.id &&
      (!idAllowlist || idAllowlist.has(e.id)) &&
      (!excluded || !excluded.has(e.id)) &&
      (allowDraft || e.status === "verified") &&
      (allowDraft || e.difficulty !== "unrated") &&
      (!onlyNewPrompts || e.fromCandidate || e.pool === "production")
  );
  // Random deals prefer production prompts when available; daily approved
  // allowlists already narrow the pool so preferProduction can stay on.
  const production = preferProduction
    ? base.filter(
        (e) => e.pool === "production" || String(e.id || "").startsWith("prod-")
      )
    : [];
  const pool =
    preferProduction && production.length >= 5 ? production : base;
  const eras = shuffle([...ERAS], rng);
  const used = new Set();
  const items = [];

  for (let i = 0; i < 5; i++) {
    const era = eras[i];
    const difficulty = DIFFICULTY_PATTERN[i];
    const pick =
      pickFrom(pool, used, rng, (e) => e.era === era && e.difficulty === difficulty, weightFor) ||
      pickFrom(pool, used, rng, (e) => e.era === era, weightFor) ||
      pickFrom(pool, used, rng, (e) => e.difficulty === difficulty, weightFor) ||
      pickFrom(pool, used, rng, () => true, weightFor);
    if (!pick) {
      return { items: [], seed };
    }
    used.add(pick.id);
    items.push(pick);
  }
  return { items, seed };
}

/**
 * @param {object[]} pool
 * @param {Set<string>} used
 * @param {() => number} rng
 * @param {(e: object) => boolean} pred
 * @param {(e: object) => number} [weightFor]
 */
function pickFrom(pool, used, rng, pred, weightFor = () => 1) {
  const cands = pool.filter((e) => !used.has(e.id) && pred(e));
  if (!cands.length) return null;
  const weights = cands.map((e) => Math.max(0, Number(weightFor(e)) || 0));
  const total = weights.reduce((s, w) => s + w, 0);
  if (!(total > 0)) {
    return cands[Math.floor(rng() * cands.length)];
  }
  let r = rng() * total;
  for (let i = 0; i < cands.length; i++) {
    r -= weights[i];
    if (r <= 0) return cands[i];
  }
  return cands[cands.length - 1];
}

/**
 * @param {any[]} arr
 * @param {() => number} rng
 */
function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
