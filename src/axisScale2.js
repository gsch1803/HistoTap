/** Compatibility shim — axis helpers moved to axisScale3.js for phone cache bust. */
export {
  AXIS_SCALE_STEPS,
  AXIS_SPAN_DIVISOR_DESKTOP,
  AXIS_SPAN_DIVISOR_PHONE,
  PHONE_LAYOUT_MQ,
  MIN_NEAR_TODAY_PCT_DESKTOP,
  MIN_NEAR_TODAY_PCT_PHONE,
  MIN_TICK_GAP_PCT_DESKTOP,
  MIN_TICK_GAP_PCT_PHONE,
  isPhoneLayout,
  axisSpanDivisor,
  minNearTodayPct,
  minTickGapPct,
  thinTicksByMinGap,
  nearestAxisScaleStep,
  finerAxisStep,
  axisLabelStep,
} from "./axisScale3.js";
