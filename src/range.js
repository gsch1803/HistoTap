/**
 * Seeded timeline range generation. Pure / deterministic / DOM-free.
 *
 * 1. Sample left = age + age * f (log-uniform f) — unchanged.
 * 2. Plan axis labels: span/5 → nice step from Today; on collision step up
 *    and snap left outward; if still colliding at 3 labels, resample f.
 */

import {
  MODERN_RANGE_START_YEAR,
  RANGE_F_MAX,
  RANGE_F_MIN,
  TIMELINE_LEFT_MIN_YEAR,
} from "./config.js";
import { planAxisFromSampledLeft } from "./axisTicks7.js";
import {
  answerToYearsAgo,
  answerYearsAgoBounds,
  yearsAgoToCalendar,
} from "./dates.js";
import { stepForSpan } from "./scoring.js";

/** Conservative width for collision checks before the DOM exists. */
const AXIS_PLAN_WIDTH_PX = 360;
const MAX_RANGE_RESAMPLES = 10;

/**
 * Deterministic range for an item on a puzzle.
 * Right edge ALWAYS yearsAgo = 0 (present).
 *
 * @param {{ id: string, answer: { amount: number, unit: string } }} item
 * @param {number} puzzleNumber
 * @param {number} presentYear
 * @returns {{ leftYearsAgo: number, rightYearsAgo: 0, span: number, step: number, age: number, f: number, modern: boolean, labelStep: number }}
 */
export function getRange(item, puzzleNumber, presentYear) {
  const bounds = answerYearsAgoBounds(item.answer, presentYear);
  const age = Math.max(bounds.hi, answerToYearsAgo(item.answer, presentYear));
  const seedStr = `${puzzleNumber}:${item.id}`;
  const rng = mulberry32(hashString(seedStr));

  const minLeftYearsAgo = presentYear - TIMELINE_LEFT_MIN_YEAR;
  const clampLeftToMinYear = (leftYearsAgo) => {
    let ya = leftYearsAgo;
    if (ya < minLeftYearsAgo) ya = minLeftYearsAgo;
    const edge = yearsAgoToCalendar(ya, presentYear);
    if (edge.era === "CE" && edge.year > TIMELINE_LEFT_MIN_YEAR) {
      ya = minLeftYearsAgo;
    }
    return ya;
  };

  let leftYearsAgo = age;
  let f = RANGE_F_MIN;
  let labelStep = 1;
  let plan = null;

  for (let attempt = 0; attempt < MAX_RANGE_RESAMPLES; attempt++) {
    f = logUniform(rng, RANGE_F_MIN, RANGE_F_MAX);
    const sampled = clampLeftToMinYear(age + age * f);
    plan = planAxisFromSampledLeft({
      sampledLeftYa: sampled,
      rightYa: 0,
      presentYear,
      trackWidthPx: AXIS_PLAN_WIDTH_PX,
    });
    leftYearsAgo = clampLeftToMinYear(plan.leftYa);
    labelStep = plan.labelStep;
    if (!plan.needsResample) break;
  }

  // If the last plan expanded left, keep that; re-clamp CE floor.
  leftYearsAgo = clampLeftToMinYear(leftYearsAgo);

  const cal = yearsAgoToCalendar(age, presentYear);
  const modern =
    cal.era === "CE" && cal.year >= MODERN_RANGE_START_YEAR;

  const span = leftYearsAgo;
  const step = stepForSpan(span);
  return {
    leftYearsAgo,
    rightYearsAgo: 0,
    span,
    step,
    age,
    f,
    modern,
    labelStep,
  };
}

/**
 * mulberry32 PRNG — returns () => float in [0, 1)
 * @param {number} seed  uint32
 */
export function mulberry32(seed) {
  let t = seed >>> 0;
  return function next() {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Simple string → uint32 hash (djb2-ish).
 * @param {string} str
 * @returns {number}
 */
export function hashString(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h, 33) ^ str.charCodeAt(i);
  }
  return h >>> 0;
}

/**
 * Log-uniform sample in [min, max].
 * @param {() => number} rng
 * @param {number} min
 * @param {number} max
 */
export function logUniform(rng, min, max) {
  const logMin = Math.log(min);
  const logMax = Math.log(max);
  return Math.exp(logMin + rng() * (logMax - logMin));
}
