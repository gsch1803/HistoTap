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
export const MIN_NEAR_TODAY_PCT_DESKTOP = 9;
/** Phone labels are wide ("5000 BC"); keep more air from Today. */
export const MIN_NEAR_TODAY_PCT_PHONE = 34;

/** Min % gap between neighboring axis labels (after Today is reserved). */
export const MIN_TICK_GAP_PCT_DESKTOP = 7;
/** Phone: enlarge so BC/CE labels don't visually collide. */
export const MIN_TICK_GAP_PCT_PHONE = 32;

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
 * Drop labels that sit too close on the track (phone needs more air).
 * Keeps "Today" (yearsAgo ≈ 0) and prefers older ticks when thinning.
 * @param {{ yearsAgo: number, label: string }[]} ticks
 * @param {number} leftYearsAgo
 */
export function thinTicksByMinGap(ticks, leftYearsAgo) {
  const minGap = minTickGapPct();
  if (!(minGap > 0) || !(leftYearsAgo > 0) || !ticks?.length) return ticks;
  const pctOf = (ya) => (1 - ya / leftYearsAgo) * 100;
  /** @type {{ yearsAgo: number, label: string }[]} */
  const kept = [];
  for (const t of ticks) {
    if (t.yearsAgo < 0.5) {
      kept.push(t);
      continue;
    }
    const p = pctOf(t.yearsAgo);
    const clash = kept.some((k) => {
      if (k.yearsAgo < 0.5) {
        return Math.abs(100 - p) < minNearTodayPct();
      }
      return Math.abs(pctOf(k.yearsAgo) - p) < minGap;
    });
    if (!clash) kept.push(t);
  }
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
