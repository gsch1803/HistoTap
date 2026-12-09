/**
 * Seeded timeline range generation. Pure / deterministic / DOM-free.
 */

import {
  MODERN_RANGE_START_YEAR,
  RANGE_F_MAX,
  RANGE_F_MIN,
  TIMELINE_LEFT_MIN_YEAR,
  YA_DISPLAY_MIN,
} from "./config.js";
import { nearestAxisScaleStep } from "./axisScale3.js";
import {
  answerToYearsAgo,
  answerYearsAgoBounds,
  yearsAgoToCalendar,
} from "./dates.js";
import { stepForSpan } from "./scoring.js";

/**
 * Deterministic range for an item on a puzzle.
 * Right edge ALWAYS yearsAgo = 0 (present).
 * leftEdge = age + age * f, f log-uniform in [RANGE_F_MIN, RANGE_F_MAX].
 * Then clamp: left edge may not open more recent than TIMELINE_LEFT_MIN_YEAR
 * (e.g. 1800) — if the sample is newer, snap to that year.
 * Deep calendar tracks (>20k ya): expand left out to a nice BC year
 * (span/5 step) so the axis never opens on an awkward year like 19,534 BC.
 *
 * @param {{ id: string, answer: { amount: number, unit: string } }} item
 * @param {number} puzzleNumber
 * @param {number} presentYear
 * @returns {{ leftYearsAgo: number, rightYearsAgo: 0, span: number, step: number, age: number, f: number, modern: boolean }}
 */
export function getRange(item, puzzleNumber, presentYear) {
  // Use the older end of a ranged answer so the whole window stays on-track.
  const bounds = answerYearsAgoBounds(item.answer, presentYear);
  const age = Math.max(bounds.hi, answerToYearsAgo(item.answer, presentYear));
  const seedStr = `${puzzleNumber}:${item.id}`;
  const rng = mulberry32(hashString(seedStr));
  const f = logUniform(rng, RANGE_F_MIN, RANGE_F_MAX);
  const buffer = age * f;
  let leftYearsAgo = age + buffer;

  // Floor: left end cannot be more recent than TIMELINE_LEFT_MIN_YEAR (1800).
  // Re-apply after every later adjustment so CE left year never exceeds 1800.
  const minLeftYearsAgo = presentYear - TIMELINE_LEFT_MIN_YEAR;
  const clampLeftToMinYear = () => {
    if (leftYearsAgo < minLeftYearsAgo) leftYearsAgo = minLeftYearsAgo;
    const edge = yearsAgoToCalendar(leftYearsAgo, presentYear);
    if (edge.era === "CE" && edge.year > TIMELINE_LEFT_MIN_YEAR) {
      leftYearsAgo = minLeftYearsAgo;
    }
  };
  clampLeftToMinYear();

  // Snap awkward deep-calendar left edges out to a nice BC year.
  if (leftYearsAgo > YA_DISPLAY_MIN) {
    const leftCal = yearsAgoToCalendar(leftYearsAgo, presentYear);
    if (leftCal.era === "BCE") {
      const axisStep = nearestAxisScaleStep(leftYearsAgo / 5);
      const niceBce = Math.ceil(leftCal.year / axisStep) * axisStep;
      const niceYa = presentYear + niceBce - 1;
      if (niceYa > leftYearsAgo) leftYearsAgo = niceYa;
    }
  }
  clampLeftToMinYear();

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
