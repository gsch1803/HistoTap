/**
 * Shared X-axis step ladder (span ÷ N → nearest step).
 * Kept as its own module so cache-busting the entry script always pulls a
 * fresh copy without depending on a possibly-stale config.js in the browser.
 */

export const AXIS_SCALE_STEPS = Object.freeze([
  10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000,
  200_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 20_000_000,
  50_000_000, 100_000_000, 200_000_000, 500_000_000,
  1_000_000_000, 2_000_000_000, 5_000_000_000, 10_000_000_000,
]);

/** Phone uses fewer labeled ticks (span ÷ 3); desktop keeps span ÷ 5. */
export const AXIS_SPAN_DIVISOR_DESKTOP = 5;
export const AXIS_SPAN_DIVISOR_PHONE = 3;
export const PHONE_LAYOUT_MQ = "(max-width: 639px)";

/** Min % of track from Today before placing a near-present tick. */
export const MIN_NEAR_TODAY_PCT_DESKTOP = 14;
/** Phone labels are wide ("1000" / "5000 BC"); keep more air from Today. */
export const MIN_NEAR_TODAY_PCT_PHONE = 40;

/** Min % gap between neighboring axis labels (after Today is reserved). */
export const MIN_TICK_GAP_PCT_DESKTOP = 8;
/** Phone: enlarge so BC/CE labels don't visually collide. */
export const MIN_TICK_GAP_PCT_PHONE = 34;

/** @returns {boolean} */
export function isPhoneLayout() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  try {
    return window.matchMedia(PHONE_LAYOUT_MQ).matches;
  } catch {
    return false;
  }
}

/** @returns {number} */
export function axisSpanDivisor() {
  return isPhoneLayout() ? AXIS_SPAN_DIVISOR_PHONE : AXIS_SPAN_DIVISOR_DESKTOP;
}

/** @returns {number} */
export function minNearTodayPct() {
  return isPhoneLayout() ? MIN_NEAR_TODAY_PCT_PHONE : MIN_NEAR_TODAY_PCT_DESKTOP;
}

/** @returns {number} */
export function minTickGapPct() {
  return isPhoneLayout() ? MIN_TICK_GAP_PCT_PHONE : MIN_TICK_GAP_PCT_DESKTOP;
}

/**
 * One notch finer than a labeled axis step for unlabeled dash marks.
 * Examples: 100→50, 50→10, 200→100, 500→100, 1000→500, 5000→1000.
 * @param {number} step
 * @returns {number}
 */
export function finerAxisStep(step) {
  const s = Math.max(1, Number(step) || 1);
  const exp = Math.floor(Math.log10(s));
  const base = 10 ** exp;
  const mant = s / base;
  if (mant >= 4.5) return Math.max(1, Math.round(s / 5));
  return Math.max(1, Math.round(s / 2));
}

/** Label step used for a track of the given length (years ago). */
export function axisLabelStep(leftYearsAgo) {
  return nearestAxisScaleStep(
    Math.max(1, Number(leftYearsAgo) || 1) / axisSpanDivisor()
  );
}

/**
 * Drop labels that sit too close on the track (phone needs more air).
 * Keeps "Today" (yearsAgo ≈ 0) and prefers older ticks when thinning.
 * Always clears a near-Today band — even if Today is last in the input list —
 * so labels like "1000" cannot overlap "Today".
 * @param {{ yearsAgo: number, label: string }[]} ticks
 * @param {number} leftYearsAgo
 */
export function thinTicksByMinGap(ticks, leftYearsAgo) {
  const minGap = minTickGapPct();
  const nearToday = minNearTodayPct();
  if (!(minGap > 0) || !(leftYearsAgo > 0) || !ticks?.length) return ticks;
  const pctOf = (ya) => (1 - ya / leftYearsAgo) * 100;
  const distFromTodayPct = (ya) => (ya / leftYearsAgo) * 100;

  // Oldest → newest, then Today last so we can drop near-Today labels first.
  const sorted = ticks.slice().sort((a, b) => b.yearsAgo - a.yearsAgo);
  /** @type {{ yearsAgo: number, label: string }[]} */
  const kept = [];
  /** @type {{ yearsAgo: number, label: string }[]} */
  const todays = [];

  for (const t of sorted) {
    if (t.yearsAgo < 0.5) {
      todays.push(t);
      continue;
    }
    // Reserve air next to Today regardless of whether Today is already kept.
    if (distFromTodayPct(t.yearsAgo) < nearToday) continue;
    const p = pctOf(t.yearsAgo);
    const clash = kept.some(
      (k) => Math.abs(pctOf(k.yearsAgo) - p) < minGap
    );
    if (!clash) kept.push(t);
  }
  if (todays.length) kept.push(todays[0]);
  return kept;
}

/** Nearest AXIS_SCALE_STEPS value to raw (e.g. timelineLength / 5). */
export function nearestAxisScaleStep(raw) {
  const x = Math.max(1, raw);
  let best = AXIS_SCALE_STEPS[0];
  for (const s of AXIS_SCALE_STEPS) {
    if (Math.abs(s - x) < Math.abs(best - x)) best = s;
  }
  return best;
}
