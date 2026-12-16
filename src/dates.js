/**
 * Calendar / deep-time conversions and display formatting.
 *
 * Real calendar: NO year 0. 1 BCE is followed by 1 CE.
 *
 * Era half-open boundaries (absolute calendar position, evaluated with a
 * fixed reference year for validation — see ERA_REFERENCE_YEAR in config):
 *
 *   prehistory:         older than 12,000 BCE  →  yearsAgo > yearsAgoOf(12000, BCE)
 *   ancient_early:      [12,000 BCE, 2,000 BCE)
 *   ancient_late:       [2,000 BCE, 1 CE)
 *   postclassical_early:[1 CE, 1000 CE)
 *   recent:             [1000 CE, presentYear CE]  (inclusive of today)
 */

import {
  DISPLAY_CALENDAR_MAX,
  DISPLAY_MILLION_MAX,
  DISPLAY_THOUSAND_MAX,
  ERA_REFERENCE_YEAR,
  YA_DISPLAY_MIN,
} from "./config.js";

/**
 * Convert an answer { amount, unit } to yearsAgo relative to presentYear.
 * For ranged answers, returns the midpoint of the inclusive window.
 * Scoring uses answerYearsAgoBounds (nearest-edge distance); analytics /
 * histogram / reveal mark placement key off this midpoint as the “true year.”
 * @param {{ amount: number, unit: string, range?: object, minAmount?: number, maxAmount?: number }} answer
 * @param {number} presentYear
 * @returns {number}
 */
export function answerToYearsAgo(answer, presentYear) {
  const bounds = answerYearsAgoBounds(answer, presentYear);
  return (bounds.lo + bounds.hi) / 2;
}

/**
 * Inclusive yearsAgo window for an answer. Point answers have lo === hi.
 * Supports:
 *   - answer.range: { from: {amount,unit}, to: {amount,unit} }
 *   - answer.minAmount / maxAmount with the same unit
 * @param {{ amount?: number, unit?: string, range?: { from: object, to: object }, minAmount?: number, maxAmount?: number }} answer
 * @param {number} presentYear
 * @returns {{ lo: number, hi: number }}
 */
export function answerYearsAgoBounds(answer, presentYear) {
  if (!answer || typeof answer !== "object") {
    throw new Error("Invalid answer");
  }
  if (answer.range?.from && answer.range?.to) {
    const a = pointAnswerToYearsAgo(answer.range.from, presentYear);
    const b = pointAnswerToYearsAgo(answer.range.to, presentYear);
    return { lo: Math.min(a, b), hi: Math.max(a, b) };
  }
  if (
    answer.minAmount != null &&
    answer.maxAmount != null &&
    answer.unit &&
    Number.isFinite(Number(answer.minAmount)) &&
    Number.isFinite(Number(answer.maxAmount))
  ) {
    const a = pointAnswerToYearsAgo(
      { amount: Number(answer.minAmount), unit: answer.unit },
      presentYear
    );
    const b = pointAnswerToYearsAgo(
      { amount: Number(answer.maxAmount), unit: answer.unit },
      presentYear
    );
    return { lo: Math.min(a, b), hi: Math.max(a, b) };
  }
  const y = pointAnswerToYearsAgo(answer, presentYear);
  return { lo: y, hi: y };
}

/** @param {{ amount: number, unit: string }} answer @param {number} presentYear */
function pointAnswerToYearsAgo(answer, presentYear) {
  const { amount, unit } = answer;
  switch (unit) {
    case "CE":
      return presentYear - amount;
    case "BCE":
    case "BC":
      return presentYear + amount - 1;
    case "kya":
      return amount * 1e3;
    case "mya":
      return amount * 1e6;
    case "bya":
      return amount * 1e9;
    case "ya":
      return amount;
    default:
      throw new Error(`Unknown unit: ${unit}`);
  }
}

/**
 * Stated precision of an answer, in years, from how the amount is written.
 * Ranged answers use 1y so any year in the window is hittable.
 * e.g. 9500 BCE → 100y, 753 BCE → 1y, 36 kya → 1000y, 3.2 mya → 100_000y.
 * @param {{ amount: number, unit: string, range?: object, minAmount?: number, maxAmount?: number }} answer
 * @returns {number}
 */
export function precisionFromAnswer(answer) {
  if (answerHasRange(answer)) return 1;
  const { amount, unit } = answer;
  switch (unit) {
    case "CE":
    case "AD":
    case "BCE":
    case "BC": {
      if (!Number.isFinite(amount) || amount < 1) return 1;
      const n = Math.round(Math.abs(amount));
      let p = 1;
      let v = n;
      while (v % 10 === 0 && p < 1000) {
        v /= 10;
        p *= 10;
      }
      return p;
    }
    case "kya":
      return decimalUnitPrecision(amount, 1e3);
    case "mya":
      return decimalUnitPrecision(amount, 1e6);
    case "bya":
      return decimalUnitPrecision(amount, 1e9);
    default:
      return 1;
  }
}

/**
 * Scrub/snap resolution for an event. Prefer `timelineResolutionYears` from
 * approvedEvents.json (stamped onto the item at boot); fall back to the
 * answer's stated precision.
 * @param {{ answer?: object, timelineResolutionYears?: number } | null | undefined} item
 * @returns {number}
 */
export function precisionForItem(item) {
  const listed = Number(item?.timelineResolutionYears);
  if (Number.isFinite(listed) && listed > 0) return listed;
  return precisionFromAnswer(item?.answer);
}

/** @param {object} answer */
export function answerHasRange(answer) {
  if (!answer || typeof answer !== "object") return false;
  if (answer.range?.from && answer.range?.to) return true;
  return (
    answer.minAmount != null &&
    answer.maxAmount != null &&
    Number(answer.minAmount) !== Number(answer.maxAmount)
  );
}

/**
 * Human label for an answer (prefers stored label; formats ranges).
 * Strips parentheticals / trailing notes so reveal shows only the date.
 * @param {object} answer
 * @returns {string}
 */
export function formatAnswerLabel(answer) {
  if (!answer) return "";
  let s = "";
  if (answer.label) s = String(answer.label);
  else if (answerHasRange(answer) && answer.unit) {
    const a = answer.range?.from?.amount ?? answer.minAmount;
    const b = answer.range?.to?.amount ?? answer.maxAmount;
    const unit = answer.range?.from?.unit || answer.unit;
    s = `${a}\u2013${b} ${unit}`;
  } else if (answer.amount != null && answer.unit) {
    s = `${answer.amount} ${answer.unit}`;
  }
  let out = displayEraAsBc(cleanAnswerDateLabel(s));
  // Recover truncated century labels ("~5" from "~5th century BCE") via amount/unit.
  if (isBareYearToken(out) && answer.amount != null && answer.unit) {
    const unit = String(answer.unit);
    const rebuilt = `${String(s).trim().startsWith("~") ? "~" : ""}${answer.amount} ${unit}`;
    out = displayEraAsBc(cleanAnswerDateLabel(rebuilt));
  }
  return out;
}

/** True when a cleaned label is only a short number with no era/unit. */
function isBareYearToken(s) {
  return /^~?\d{1,3}$/.test(String(s || "").trim());
}

/**
 * Keep only the date token(s) — drop "(death); conquests…" style notes.
 * @param {string} raw
 * @returns {string}
 */
export function cleanAnswerDateLabel(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.split(";")[0].trim();
  s = s.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  const m = s.match(
    /^~?[\d.,]+(?:\s*[–\-]\s*[\d.,]+)?\s*(?:BCE|CE|BC|AD|bya|mya|kya|ya|years?\s+ago|million\s+years?\s+ago|billion\s+years?\s+ago|thousand\s+years?\s+ago)?/i
  );
  return displayEraAsBc((m ? m[0] : s).trim());
}

/** Prefer "BC" in UI copy; keep parsing BCE/BC interchangeably. */
export function displayEraAsBc(raw) {
  return String(raw || "").replace(/\bBCE\b/gi, "BC");
}

/** @param {number} amount @param {number} yearsPerUnit */
function decimalUnitPrecision(amount, yearsPerUnit) {
  if (!Number.isFinite(amount)) return yearsPerUnit;
  const s = String(amount);
  if (!s.includes(".")) return yearsPerUnit;
  const decimals = s.split(".")[1]?.replace(/0+$/, "").length || 0;
  return yearsPerUnit / 10 ** decimals;
}

/** Live/results readout: spell out "million years ago" from this age. */
export const MYA_DISPLAY_MIN = 1_000_000;
/** Axis tick labels switch to compact "2mya" from 1 million years. */
export const MYA_AXIS_MIN = 1_000_000;

/**
 * Display format for a single yearsAgo value (live readout / results).
 * CE/BC until YA_DISPLAY_MIN (20kya); full "N years ago" afterward;
 * spelled-out million/billion years ago from 1 mya (axis keeps MYA/BYA).
 * @param {number} yearsAgo
 * @returns {"calendar"|"ya"|"mya"|"bya"}
 */
export function displayFormatForYearsAgo(yearsAgo) {
  if (yearsAgo >= 1e9) return "bya";
  if (yearsAgo >= MYA_DISPLAY_MIN) return "mya";
  return yearsAgo >= YA_DISPLAY_MIN ? "ya" : "calendar";
}

/**
 * Compact format for timeline axis tick labels.
 * Calendar until YA_DISPLAY_MIN; "20,000ya" at exactly 20k; kya above that
 * (21,000 → 21kya); mya/bya from 1M / 1B.
 * @param {number} yearsAgo
 * @returns {"calendar_axis"|"ya_short"|"kya_short"|"mya_short"|"bya_short"}
 */
export function axisTickFormatForYearsAgo(yearsAgo) {
  if (yearsAgo >= 1e9) return "bya_short";
  if (yearsAgo >= MYA_AXIS_MIN) return "mya_short";
  if (yearsAgo > YA_DISPLAY_MIN) return "kya_short";
  if (yearsAgo >= YA_DISPLAY_MIN) return "ya_short";
  return "calendar_axis";
}

/**
 * Format for a whole prompt from its span (left edge).
 * @param {number} spanYearsAgo
 * @returns {"calendar"|"ya"}
 */
export function displayFormatForSpan(spanYearsAgo) {
  return displayFormatForYearsAgo(spanYearsAgo);
}

/**
 * Format yearsAgo for display. Prefer per-value format (CE/BC vs ya).
 * @param {number} yearsAgo
 * @param {number} [_spanContext]
 * @param {number} [presentYear]
 * @returns {string}
 */
export function yearsAgoToDisplay(yearsAgo, _spanContext, presentYear = ERA_REFERENCE_YEAR) {
  const fmt = displayFormatForYearsAgo(yearsAgo);
  return formatYearsAgoWithFormat(yearsAgo, fmt, presentYear);
}

/**
 * @param {number} yearsAgo
 * @param {"calendar"|"ya"|"ya_short"|"kya"|"mya"|"bya"} format
 * @param {number} presentYear
 * @returns {string}
 */
export function formatYearsAgoWithFormat(yearsAgo, format, presentYear = ERA_REFERENCE_YEAR) {
  const y = Math.max(0, yearsAgo);
  switch (format) {
    case "calendar": {
      const { year, era } = yearsAgoToCalendar(y, presentYear);
      // Never show "CE" — plain year only. BC keeps the "BC" suffix.
      const yearStr = formatCalendarYearNumber(Math.round(year), era);
      if (era === "CE") return yearStr;
      return `${yearStr} BC`;
    }
    case "calendar_axis": {
      // Number-line labels: no space before BC ("5000BC")
      const { year, era } = yearsAgoToCalendar(y, presentYear);
      const yearStr = formatCalendarYearNumber(Math.round(year), era);
      if (era === "CE") return yearStr;
      return `${yearStr}BC`;
    }
    case "ya": {
      // Live / current-point readout
      return `${formatNumber(Math.round(y))} years ago`;
    }
    case "ya_short": {
      // Axis tick labels — no space: "10,000ya"
      return `${formatNumber(Math.round(y))}ya`;
    }
    case "kya": {
      const k = y / 1000;
      const rounded = roundNice(k);
      return `${formatNumber(rounded)} thousand years ago`;
    }
    case "kya_short": {
      // Compact reveal/axis: "16kya", "20kya"
      const k = y / 1000;
      return `${formatNumber(roundNice(k))}kya`;
    }
    case "mya": {
      const m = y / 1e6;
      const rounded = roundNice(m);
      return `${formatNumber(rounded)} million years ago`;
    }
    case "bya": {
      const b = y / 1e9;
      const rounded = roundNice(b);
      return `${formatNumber(rounded)} billion years ago`;
    }
    case "mya_short": {
      // Axis ticks ≥1 mya → "2mya", "4mya" (guess readout stays spelled out)
      const m = y / 1e6;
      return `${formatNumber(roundNice(m))}mya`;
    }
    case "bya_short": {
      const b = y / 1e9;
      return `${formatNumber(roundNice(b))}bya`;
    }
    default:
      throw new Error(`Unknown format: ${format}`);
  }
}

/**
 * Convert yearsAgo → calendar year + CE/BCE. Never returns year 0.
 * @param {number} yearsAgo
 * @param {number} presentYear
 * @returns {{ year: number, era: "CE"|"BCE" }}
 */
export function yearsAgoToCalendar(yearsAgo, presentYear) {
  const rounded = Math.round(yearsAgo);
  // CE year Y: yearsAgo = presentYear - Y  →  Y = presentYear - yearsAgo
  // When Y >= 1 → CE; when Y <= 0 → BCE with amount = 1 - Y = yearsAgo - presentYear + 1
  const ceYear = presentYear - rounded;
  if (ceYear >= 1) {
    return { year: ceYear, era: "CE" };
  }
  // BCE: yearsAgo = presentYear + Y - 1  →  Y = yearsAgo - presentYear + 1
  const bceYear = rounded - presentYear + 1;
  return { year: Math.max(1, bceYear), era: "BCE" };
}

/**
 * Inverse of yearsAgoToDisplay for numeric input parsing.
 * @param {number} value  typed number (calendar year, or amount in kya/mya/bya)
 * @param {"calendar"|"kya"|"mya"|"bya"} format
 * @param {"CE"|"BCE"} [era]  required for calendar
 * @param {number} presentYear
 * @returns {number} yearsAgo
 */
export function displayToYearsAgo(value, format, era = "CE", presentYear = ERA_REFERENCE_YEAR) {
  switch (format) {
    case "calendar": {
      if (value === 0) throw new Error("Year 0 does not exist");
      if (era === "CE") return presentYear - value;
      if (era === "BCE") return presentYear + value - 1;
      throw new Error(`Unknown era: ${era}`);
    }
    case "kya":
      return value * 1e3;
    case "mya":
      return value * 1e6;
    case "bya":
      return value * 1e9;
    default:
      throw new Error(`Unknown format: ${format}`);
  }
}

/**
 * Numeric field value corresponding to yearsAgo in the prompt's display unit.
 * @param {number} yearsAgo
 * @param {"calendar"|"kya"|"mya"|"bya"} format
 * @param {number} presentYear
 * @returns {{ value: number, era?: "CE"|"BCE" }}
 */
export function yearsAgoToInputValue(yearsAgo, format, presentYear = ERA_REFERENCE_YEAR) {
  switch (format) {
    case "calendar": {
      const { year, era } = yearsAgoToCalendar(yearsAgo, presentYear);
      return { value: year, era };
    }
    case "kya":
      return { value: yearsAgo / 1000 };
    case "mya":
      return { value: yearsAgo / 1e6 };
    case "bya":
      return { value: yearsAgo / 1e9 };
    default:
      throw new Error(`Unknown format: ${format}`);
  }
}

/**
 * Absolute years of error from an inclusive yearsAgo window (0 if inside).
 * Distance is to the nearest edge — same rule as scoreGuessBounds.
 * @param {number} guessYearsAgo
 * @param {{ lo: number, hi: number }} bounds
 * @returns {number}
 */
export function errorYearsFromBounds(guessYearsAgo, bounds) {
  const lo = Math.min(bounds.lo, bounds.hi);
  const hi = Math.max(bounds.lo, bounds.hi);
  if (guessYearsAgo >= lo && guessYearsAgo <= hi) return 0;
  return guessYearsAgo < lo ? lo - guessYearsAgo : guessYearsAgo - hi;
}

/**
 * Human-friendly label for an absolute error in years.
 * @param {number} err
 * @returns {string}
 */
export function formatAbsoluteErrorDistance(err) {
  if (!(err >= 0.5)) return "exact";
  if (err < DISPLAY_CALENDAR_MAX) {
    const years = Math.round(err);
    return `${years.toLocaleString("en-US")} year${years === 1 ? "" : "s"}`;
  }
  if (err < DISPLAY_THOUSAND_MAX) {
    const k = roundNice(err / 1000);
    return `${formatNumber(k)} thousand years`;
  }
  if (err < DISPLAY_MILLION_MAX) {
    const m = roundNice(err / 1e6);
    return `${formatNumber(m)} million years`;
  }
  const b = roundNice(err / 1e9);
  return `${formatNumber(b)} billion years`;
}

/**
 * Human-friendly error distance between guess and a point answer.
 * @param {number} guessYearsAgo
 * @param {number} answerYearsAgo
 * @param {number} [_spanContext]
 * @param {number} [_presentYear]
 * @returns {string}
 */
export function formatErrorDistance(
  guessYearsAgo,
  answerYearsAgo,
  _spanContext,
  _presentYear = ERA_REFERENCE_YEAR
) {
  return formatAbsoluteErrorDistance(Math.abs(guessYearsAgo - answerYearsAgo));
}

/**
 * Human-friendly error from an inclusive answer window (nearest edge).
 * @param {number} guessYearsAgo
 * @param {{ lo: number, hi: number }} bounds
 * @returns {string}
 */
export function formatErrorDistanceBounds(guessYearsAgo, bounds) {
  return formatAbsoluteErrorDistance(errorYearsFromBounds(guessYearsAgo, bounds));
}

/**
 * Era membership using half-open boundaries and a fixed reference year.
 * @param {{ amount: number, unit: string }} answer
 * @param {number} [refYear]
 * @returns {string}
 */
export function eraForAnswer(answer, refYear = ERA_REFERENCE_YEAR) {
  const y = answerToYearsAgo(answer, refYear);
  const bounds = eraBoundsYearsAgo(refYear);
  if (y > bounds.prehistoryMinExclusive) return "prehistory";
  if (y > bounds.ancientEarlyMinExclusive) return "ancient_early";
  if (y > bounds.ancientLateMinExclusive) return "ancient_late";
  if (y > bounds.postclassicalMinExclusive) return "postclassical_early";
  return "recent";
}

/**
 * Half-open era boundaries as yearsAgo relative to refYear.
 * Item belongs to era if yearsAgo ∈ (lowerExclusive, upperInclusive] except
 * recent which is [1000 CE, present] → yearsAgo ∈ [0, yearsAgo(1000 CE)].
 *
 * Equivalently documented as calendar intervals:
 *   prehistory:         older than 12,000 BCE
 *   ancient_early:      [12,000 BCE, 2,000 BCE)
 *   ancient_late:       [2,000 BCE, 1 CE)
 *   postclassical_early:[1 CE, 1000 CE)
 *   recent:             [1000 CE, today]
 *
 * @param {number} refYear
 */
export function eraBoundsYearsAgo(refYear = ERA_REFERENCE_YEAR) {
  const bce = (y) => answerToYearsAgo({ amount: y, unit: "BCE" }, refYear);
  const ce = (y) => answerToYearsAgo({ amount: y, unit: "CE" }, refYear);
  return {
    // prehistory: yearsAgo > 12,000 BCE
    prehistoryMinExclusive: bce(12000),
    // ancient_early: [12,000 BCE, 2,000 BCE) → yearsAgo ∈ (bce(2000), bce(12000)]
    ancientEarlyMinExclusive: bce(2000),
    ancientEarlyMaxInclusive: bce(12000),
    // ancient_late: [2,000 BCE, 1 CE) → yearsAgo ∈ (ce(1), bce(2000)]
    // 1 CE → yearsAgo = refYear - 1; "before 1 CE" means yearsAgo > refYear - 1
    // Actually [2,000 BCE, 1 CE) means from 2000 BCE inclusive up to but not including 1 CE.
    // yearsAgo of 1 CE = refYear - 1. yearsAgo of 1 BCE = refYear.
    // So ancient_late: yearsAgo ∈ [refYear, bce(2000)] = [1 BCE … 2000 BCE]
    // Wait: [2,000 BCE, 1 CE) in calendar order from past to present:
    //   oldest: 2000 BCE, newest exclusive: 1 CE
    // yearsAgo decreases toward present.
    // yearsAgo(2000 BCE) = refYear + 2000 - 1
    // yearsAgo(1 CE) = refYear - 1
    // So yearsAgo ∈ (refYear - 1, refYear + 1999] = (1 CE exclusive, 2000 BCE inclusive]
    ancientLateMinExclusive: ce(1),
    ancientLateMaxInclusive: bce(2000),
    // postclassical_early: [1 CE, 1000 CE) → yearsAgo ∈ (ce(1000), ce(1)]
    postclassicalMinExclusive: ce(1000),
    postclassicalMaxInclusive: ce(1),
    // recent: [1000 CE, today] → yearsAgo ∈ [0, ce(1000)]
    recentMaxInclusive: ce(1000),
  };
}

/** Round to a readable significant-figure value for labels. */
function roundNice(n) {
  if (!Number.isFinite(n)) return n;
  if (n === 0) return 0;
  const abs = Math.abs(n);
  if (abs >= 100) return Math.round(n);
  if (abs >= 10) return Math.round(n * 10) / 10;
  if (abs >= 1) return Math.round(n * 100) / 100;
  return Math.round(n * 1000) / 1000;
}

function formatNumber(n) {
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return n.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

/**
 * Calendar year label digits.
 * CE: no commas. BC: commas from 10,000 upward (20,000 BC / 5000 BC).
 * @param {number} year
 * @param {"CE"|"BCE"} era
 */
function formatCalendarYearNumber(year, era) {
  const n = Math.round(Math.abs(year));
  if (era === "CE") return String(n);
  if (n >= 10_000) return n.toLocaleString("en-US");
  return String(n);
}

/**
 * Snap yearsAgo to a round calendar/unit value for the given step.
 * Where step > 1, snaps to round calendar years or round thousands/millions,
 * not to offsets from presentYear.
 *
 * @param {number} yearsAgo
 * @param {number} step
 * @param {number} presentYear
 * @param {"calendar"|"kya"|"mya"|"bya"} format
 * @returns {number}
 */
export function snapYearsAgo(yearsAgo, step, presentYear, format) {
  if (format === "calendar") {
    if (!(step > 1)) return Math.round(yearsAgo);
    // Snap the *display* year within its era (never via astronomical CE proxy —
    // that mis-rounds BCE, e.g. 753 BCE → 801 BCE).
    const { year, era } = yearsAgoToCalendar(yearsAgo, presentYear);
    let snappedYear = Math.round(year / step) * step;
    if (snappedYear === 0) {
      const toCe = Math.abs(yearsAgo - (presentYear - 1));
      const toBce = Math.abs(yearsAgo - presentYear);
      return toCe <= toBce ? presentYear - 1 : presentYear;
    }
    snappedYear = Math.max(1, snappedYear);
    if (era === "CE") return presentYear - snappedYear;
    return presentYear + snappedYear - 1;
  }
  // ya / deep time: snap yearsAgo itself to multiples of step
  if (!(step > 1)) return Math.round(yearsAgo);
  return Math.round(yearsAgo / step) * step;
}

/**
 * Round a left-edge yearsAgo toward a nice display year for axis labeling,
 * staying within [0, leftYearsAgo].
 * @param {number} leftYearsAgo
 * @param {number} step
 * @param {number} presentYear
 * @returns {number}
 */
export function niceLeftAxisYearsAgo(leftYearsAgo, step, presentYear) {
  const { year, era } = yearsAgoToCalendar(leftYearsAgo, presentYear);
  if (era === "BCE") {
    // Prefer round-to-nearest; if that falls off the right of the track (too young
    // is fine), if too old (ya > left) step younger.
    let y = Math.round(year / step) * step;
    if (y < 1) y = step;
    let ya = presentYear + y - 1;
    if (ya > leftYearsAgo) {
      y = Math.floor(year / step) * step;
      if (y < 1) return Math.min(leftYearsAgo, presentYear - 1); // 1 CE
      ya = presentYear + y - 1;
    }
    return Math.min(leftYearsAgo, Math.max(0, ya));
  }
  let y = Math.round(year / step) * step;
  if (y < 1) y = 1;
  let ya = presentYear - y;
  if (ya > leftYearsAgo) ya = leftYearsAgo;
  return Math.min(leftYearsAgo, Math.max(0, ya));
}
