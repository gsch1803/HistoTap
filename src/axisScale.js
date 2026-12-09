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

/** @returns {number} */
export function axisSpanDivisor() {
  if (typeof window !== "undefined" && window.matchMedia) {
    try {
      if (window.matchMedia(PHONE_LAYOUT_MQ).matches) {
        return AXIS_SPAN_DIVISOR_PHONE;
      }
    } catch {
      /* ignore */
    }
  }
  return AXIS_SPAN_DIVISOR_DESKTOP;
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
