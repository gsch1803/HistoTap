/**
 * Shared timeline X-axis label picker (play + reveal).
 *
 * Algorithm (Heckbert / D3-style "nice" ticks + collision cull):
 * 1. Always keep a leftmost ON-GRID label (nice 1–2–5 year / ya — never an
 *    awkward off-grid edge like 10,542 BC) and the right-edge label (Today
 *    when the window includes the present).
 * 2. Choose a 1–2–5 × 10^n step so the total labeled count is closest to
 *    TARGET_LABEL_COUNT (4–5), using a calendar grid for CE/BC eras and a
 *    yearsAgo / mya / bya grid for deep time.
 * 3. Measure each label width (canvas measureText, monospace fallback) plus
 *    padding; drop least-notable middle labels first until nothing overlaps
 *    (including reserved Guess/Answer bands on the reveal page).
 * 4. Sub-ticks use finerAxisStep(visibleLabelStep) — one nice notch finer.
 */

import {
  axisTickFormatForYearsAgo,
  formatYearsAgoWithFormat,
  yearsAgoToCalendar,
} from "./dates.js";
import { YA_DISPLAY_MIN } from "./config.js";
import { finerAxisStep, nearestAxisScaleStep } from "./axisScale4.js";

/** Aim for this many labeled ticks including both edge anchors. */
export const TARGET_LABEL_COUNT = 4.5;
export const TARGET_LABEL_MIN = 4;
export const TARGET_LABEL_MAX = 5;

const NICE_MANTISSAS = [1, 2, 5];

/** Default play/reveal axis font (matches .slider-ticks). */
export const AXIS_LABEL_FONT =
  '600 16.8px "VT323", "Courier New", monospace';

/** Extra air between neighboring label boxes (px). */
export const LABEL_PAD_PX = 10;

/**
 * @typedef {{ yearsAgo: number, label?: string, minor?: boolean, edge?: "start"|"end", anchor?: boolean, notability?: number }} AxisMark
 * @typedef {{ yearsAgo: number, label?: string, halfWidthPx?: number }} ReservedLabel
 */

/**
 * Build labeled majors + unlabeled finer dashes for a timeline window.
 * leftYa = oldest (left), rightYa = newest (right; 0 = Today on play).
 *
 * @param {{
 *   leftYa: number,
 *   rightYa?: number,
 *   presentYear: number,
 *   trackWidthPx: number,
 *   targetCount?: number,
 *   font?: string,
 *   padPx?: number,
 *   reserved?: ReservedLabel[],
 * }} opts
 * @returns {{ marks: AxisMark[], labelStep: number, minorStep: number }}
 */
export function buildTimelineAxisMarks(opts) {
  const leftYa = Math.max(0, Number(opts.leftYa) || 0);
  const rightYa = Math.max(0, Number(opts.rightYa) || 0);
  const presentYear = Number(opts.presentYear) || 2026;
  const trackWidthPx = Math.max(120, Number(opts.trackWidthPx) || 360);
  const targetCount = Number(opts.targetCount) || TARGET_LABEL_COUNT;
  const font = opts.font || AXIS_LABEL_FONT;
  const padPx = opts.padPx ?? LABEL_PAD_PX;
  const reserved = opts.reserved || [];

  const span = Math.max(1e-9, leftYa - rightYa);
  const mode = axisModeForWindow(leftYa, rightYa);

  const { labels, labelStep } = pickLabeledTicks({
    leftYa,
    rightYa,
    presentYear,
    span,
    mode,
    targetCount,
    trackWidthPx,
    font,
    padPx,
    reserved,
  });

  const minorStep = finerAxisStep(labelStep);
  /** @type {AxisMark[]} */
  const marks = labels.map((t) => ({
    ...t,
    minor: false,
    edge:
      t.anchor && t.yearsAgo >= leftYa - 1e-6
        ? "start"
        : t.anchor && t.yearsAgo <= rightYa + 1e-6
          ? "end"
          : undefined,
  }));

  if (minorStep > 0 && minorStep < labelStep - 1e-9) {
    const minors = buildMinorYears({
      leftYa,
      rightYa,
      presentYear,
      mode,
      majorStep: labelStep,
      minorStep,
    });
    const nearLabeled = (ya) =>
      labels.some(
        (t) => Math.abs(t.yearsAgo - ya) < Math.max(1, minorStep * 0.2)
      );
    for (const ya of minors) {
      if (nearLabeled(ya)) continue;
      marks.push({ yearsAgo: ya, minor: true });
    }
  }

  marks.sort((a, b) => b.yearsAgo - a.yearsAgo);
  return { marks, labelStep, minorStep };
}

/**
 * @param {number} leftYa
 * @param {number} rightYa
 * @returns {"deep_ya"|"calendar"}
 */
export function axisModeForWindow(leftYa, rightYa) {
  // ≥20k ya: label in years-ago / mya / bya space (matches axisTickFormat).
  // Below that: CE/BC calendar grid.
  if (leftYa >= YA_DISPLAY_MIN || rightYa >= YA_DISPLAY_MIN) return "deep_ya";
  return "calendar";
}

/**
 * Heckbert/D3-style nice step: mantissa 1|2|5 × 10^n nearest to raw.
 * @param {number} raw
 * @returns {number}
 */
export function niceStepNear(raw) {
  const x = Math.max(1e-12, Number(raw) || 1);
  const exp = Math.floor(Math.log10(x));
  const base = 10 ** exp;
  const err = x / base;
  let mant = 1;
  if (err >= Math.sqrt(50)) mant = 10;
  else if (err >= Math.sqrt(10)) mant = 5;
  else if (err >= Math.sqrt(2)) mant = 2;
  const step = mant * base;
  return mant === 10 ? 10 ** (exp + 1) : step;
}

/**
 * Neighboring 1–2–5 steps around an ideal size (for trying several counts).
 * @param {number} ideal
 * @returns {number[]}
 */
export function niceStepCandidates(ideal) {
  const center = niceStepNear(ideal);
  const exp = Math.floor(Math.log10(center));
  /** @type {number[]} */
  const out = [];
  const seen = new Set();
  for (let e = exp - 2; e <= exp + 2; e++) {
    for (const m of NICE_MANTISSAS) {
      const s = m * 10 ** e;
      if (s >= 1 && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
  }
  // Also keep ladder snaps for deep-time continuity with existing scale.
  const snapped = nearestAxisScaleStep(ideal);
  if (snapped >= 1 && !seen.has(snapped)) out.push(snapped);
  out.sort((a, b) => a - b);
  return out;
}

/** True when |v| is 1, 2, or 5 × 10^n (a classic "nice" label number). */
export function isNiceAbsolute(v) {
  const x = Math.abs(Number(v) || 0);
  if (!(x > 0)) return false;
  const exp = Math.floor(Math.log10(x));
  const mant = x / 10 ** exp;
  return (
    Math.abs(mant - 1) < 1e-6 ||
    Math.abs(mant - 2) < 1e-6 ||
    Math.abs(mant - 5) < 1e-6 ||
    Math.abs(mant - 10) < 1e-6
  );
}

/**
 * Notability: prefer higher-order round numbers when culling.
 * Larger score = more notable (keep preferred).
 * @param {number} value absolute calendar year or yearsAgo
 * @param {number} step
 */
export function notabilityScore(value, step) {
  const v = Math.abs(Math.round(Number(value) || 0));
  if (!(v > 0)) return 0;
  let trailing = 0;
  let x = v;
  while (x % 10 === 0 && trailing < 12) {
    x /= 10;
    trailing++;
  }
  const mant = x % 10;
  const mantScore = mant === 1 ? 3 : mant === 5 ? 2 : mant === 2 ? 1 : 0;
  // Prefer multiples of larger steps too.
  const stepBonus = step > 0 && v % step === 0 ? Math.log10(step) : 0;
  return trailing * 10 + mantScore + stepBonus;
}

/**
 * Measure label pixel width (canvas when available; monospace estimate otherwise).
 * @param {string} label
 * @param {string} [font]
 * @returns {number}
 */
export function measureLabelPx(label, font = AXIS_LABEL_FONT) {
  const text = String(label || "");
  if (!text) return 0;
  try {
    if (typeof document !== "undefined" && document.createElement) {
      const canvas = measureLabelPx._c || (measureLabelPx._c = document.createElement("canvas"));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.font = font;
        return ctx.measureText(text).width;
      }
    }
  } catch {
    /* fall through */
  }
  const sizeMatch = /([0-9.]+)px/.exec(font);
  const size = sizeMatch ? Number(sizeMatch[1]) : 16.8;
  // VT323 is monospace-ish; ~0.55em per glyph is a safe overestimate.
  return text.length * size * 0.55;
}
/** @type {HTMLCanvasElement | undefined} */
measureLabelPx._c = undefined;

/**
 * @param {object} p
 * @returns {{ labels: AxisMark[], labelStep: number }}
 */
function pickLabeledTicks(p) {
  const {
    leftYa,
    rightYa,
    presentYear,
    span,
    mode,
    targetCount,
    trackWidthPx,
    font,
    padPx,
    reserved,
  } = p;

  const ideal = span / Math.max(1, targetCount - 1);
  const candidates = niceStepCandidates(ideal);

  /** @type {{ step: number, labels: AxisMark[], score: number } | null} */
  let best = null;

  for (const step of candidates) {
    const raw = generateCandidateLabels({
      leftYa,
      rightYa,
      presentYear,
      mode,
      step,
    });
    const culled = cullOverlappingLabels(raw, {
      leftYa,
      rightYa,
      trackWidthPx,
      font,
      padPx,
      reserved,
      step,
    });
    const n = culled.length;
    const rawN = raw.length;
    // Prefer counts in [4,5], raw grids that aren't overcrowded, and coarser
    // steps — tiny steps (10/20) produce ugly left edges like "10,540 BC".
    const inBand = n >= TARGET_LABEL_MIN && n <= TARGET_LABEL_MAX ? 0 : 1;
    const rawBusy = rawN > 8 ? rawN - 8 : 0;
    const dist = Math.abs(n - targetCount);
    const score =
      inBand * 1000 +
      rawBusy * 40 +
      dist * 10 +
      Math.abs(rawN - targetCount) * 2 -
      Math.log10(Math.max(10, step)) * 3;
    if (!best || score < best.score) {
      best = { step, labels: culled, score };
    }
  }

  if (!best) {
    return {
      labels: edgeOnlyLabels(leftYa, rightYa, presentYear),
      labelStep: niceStepNear(ideal),
    };
  }
  return { labels: best.labels, labelStep: best.step };
}

/**
 * @returns {AxisMark[]}
 */
function edgeOnlyLabels(leftYa, rightYa, presentYear) {
  const mode = axisModeForWindow(leftYa, rightYa);
  /** @type {AxisMark[]} */
  const out = [];
  out.push(makeLeftAnchor(leftYa, presentYear, mode));
  if (rightYa < 0.5) {
    out.push({
      yearsAgo: 0,
      label: "Today",
      anchor: true,
      notability: 1e9,
    });
  } else if (Math.abs(rightYa - leftYa) > 1e-6) {
    out.push(makeRightAnchor(rightYa, presentYear, mode));
  }
  return out;
}

/**
 * @param {object} p
 * @returns {AxisMark[]}
 */
function generateCandidateLabels(p) {
  const { leftYa, rightYa, presentYear, mode, step } = p;
  /** @type {AxisMark[]} */
  const ticks = [];
  const seen = new Set();

  const push = (ya, label, anchor = false, valueForNote = ya) => {
    if (!(ya >= rightYa - 1e-6) || ya > leftYa + 1e-6) return;
    if (ya < 0) return;
    const key = `${Math.round(ya * 1000)}|${label}`;
    if (seen.has(key)) return;
    const nearEps = Math.max(1, step * 0.05);
    // Anchors always win: drop conflicting non-anchors instead of skipping.
    for (let i = ticks.length - 1; i >= 0; i--) {
      if (Math.abs(ticks[i].yearsAgo - ya) < nearEps) {
        if (anchor && !ticks[i].anchor) {
          ticks.splice(i, 1);
          continue;
        }
        if (!anchor) return;
      }
    }
    seen.add(key);
    ticks.push({
      yearsAgo: ya,
      label,
      anchor,
      notability: anchor
        ? 1e9
        : notabilityScore(valueForNote, step),
    });
  };

  // Leftmost label: outermost ON-GRID nice value at/inside the left edge.
  // Never label an awkward off-grid edge year (e.g. 10,542 BC).
  const leftGrid = outermostOnGridLeft(leftYa, presentYear, mode, step);
  push(leftGrid.ya, leftGrid.label, true, leftGrid.note);

  if (mode === "deep_ya") {
    let ya = Math.floor(leftYa / step) * step;
    if (ya >= leftGrid.ya - step * 1e-9) ya -= step;
    for (; ya > rightYa + step * 0.05; ya -= step) {
      const snapped = Math.round(ya / step) * step;
      if (snapped <= rightYa + 1e-6) break;
      if (snapped >= leftGrid.ya - 1e-6) continue;
      // Keep ya/mya/bya formatting for the whole deep window (avoid "7975BC").
      const fmt =
        snapped >= YA_DISPLAY_MIN
          ? axisTickFormatForYearsAgo(snapped)
          : "ya_short";
      push(
        snapped,
        formatYearsAgoWithFormat(snapped, fmt, presentYear),
        false,
        snapped
      );
    }
  } else {
    // Calendar CE/BC grid (skip the left-grid year — already anchored).
    pushCalendarInteriors(leftYa, rightYa, presentYear, step, (ya, year) => {
      if (Math.abs(ya - leftGrid.ya) < Math.max(1, step * 0.05)) return;
      push(
        ya,
        formatYearsAgoWithFormat(ya, "calendar_axis", presentYear),
        false,
        year
      );
    });
  }

  // Right edge: Today or newest window edge (always after interiors).
  // Strip any accidental "presentYear" calendar tick at ya≈0 first.
  for (let i = ticks.length - 1; i >= 0; i--) {
    if (ticks[i].yearsAgo < 0.5 && ticks[i].label !== "Today") {
      ticks.splice(i, 1);
    }
  }
  if (rightYa < 0.5) {
    push(0, "Today", true, 0);
  } else {
    const right = makeRightAnchor(rightYa, presentYear, mode);
    push(
      right.yearsAgo,
      right.label,
      true,
      leftNoteValue(rightYa, presentYear, mode)
    );
  }

  return ticks.sort((a, b) => b.yearsAgo - a.yearsAgo);
}

/**
 * @param {number} leftYa
 * @param {number} rightYa
 * @param {number} presentYear
 * @param {number} step
 * @param {(ya: number, year: number) => void} onTick
 */
function pushCalendarInteriors(leftYa, rightYa, presentYear, step, onTick) {
  const left = yearsAgoToCalendar(leftYa, presentYear);
  const right = yearsAgoToCalendar(rightYa, presentYear);
  const yaOf = (year, era) =>
    era === "CE" ? presentYear - year : presentYear + year - 1;

  const emit = (year, era) => {
    if (!(year >= 1)) return;
    // Never emit the live present year — that slot is the "Today" anchor.
    if (era === "CE" && year >= presentYear) return;
    const ya = yaOf(year, era);
    if (ya <= rightYa + 1e-6 || ya >= leftYa - 1e-6) return;
    onTick(ya, year);
  };

  if (left.era === "CE" && right.era === "CE") {
    let y = Math.ceil(left.year / step) * step;
    if (y <= left.year + 1e-9) y += step;
    const yMax = Math.floor(right.year / step) * step;
    for (; y <= yMax + 1e-9; y += step) {
      emit(Math.round(y), "CE");
    }
    return;
  }

  if (left.era === "BCE" && (right.era === "BCE" || rightYa < 0.5)) {
    let y = Math.floor(left.year / step) * step;
    if (y >= left.year - 1e-9) y -= step;
    if (y < step) y = 0; // stop
    const yMin =
      right.era === "BCE" && rightYa >= 0.5
        ? Math.ceil(right.year / step) * step
        : step;
    for (; y >= yMin - 1e-9; y -= step) {
      if (y < step) break;
      emit(Math.round(y), "BCE");
    }
    // Optional CE bridge when window reaches the present / CE side.
    if (rightYa < 0.5 || right.era === "CE") {
      const yMax =
        rightYa < 0.5
          ? Math.floor((presentYear - 1) / step) * step
          : Math.floor(right.year / step) * step;
      for (let cy = step; cy <= yMax + 1e-9; cy += step) {
        emit(Math.round(cy), "CE");
      }
    }
    return;
  }

  // Mixed BCE → CE window
  if (left.era === "BCE") {
    let y = Math.floor(left.year / step) * step;
    if (y >= left.year - 1e-9) y -= step;
    for (; y >= step - 1e-9; y -= step) {
      emit(Math.round(y), "BCE");
    }
  }
  if (right.era === "CE" || rightYa < 0.5) {
    const yMax =
      rightYa < 0.5
        ? Math.floor((presentYear - 1) / step) * step
        : Math.floor(right.year / step) * step;
    for (let cy = step; cy <= yMax + 1e-9; cy += step) {
      emit(Math.round(cy), "CE");
    }
  }
}

/**
 * @param {AxisMark[]} labels
 * @param {object} opts
 * @returns {AxisMark[]}
 */
export function cullOverlappingLabels(labels, opts) {
  const {
    leftYa,
    rightYa,
    trackWidthPx,
    font,
    padPx,
    reserved = [],
    step = 1,
  } = opts;
  const span = Math.max(1e-9, leftYa - rightYa);
  const pctOf = (ya) => ((leftYa - ya) / span) * 100;

  /** @type {{ ya: number, lo: number, hi: number }[]} */
  const reservedBoxes = reserved.map((r) => {
    const w =
      r.halfWidthPx != null
        ? r.halfWidthPx * 2
        : measureLabelPx(r.label || "", font) + padPx;
    const halfPct = ((w / 2) / trackWidthPx) * 100;
    const p = pctOf(r.yearsAgo);
    return { ya: r.yearsAgo, lo: p - halfPct, hi: p + halfPct };
  });

  const withBox = labels.map((t) => {
    const w = measureLabelPx(t.label || "", font) + padPx;
    const halfPct = ((w / 2) / trackWidthPx) * 100;
    // Edge anchors left/right-align: box sits inward from the edge.
    let p = pctOf(t.yearsAgo);
    let lo = p - halfPct;
    let hi = p + halfPct;
    if (t.anchor && t.yearsAgo >= leftYa - 1e-6) {
      lo = 0;
      hi = (w / trackWidthPx) * 100;
      p = hi / 2;
    } else if (t.anchor && t.yearsAgo <= rightYa + 1e-6) {
      hi = 100;
      lo = 100 - (w / trackWidthPx) * 100;
      p = (lo + hi) / 2;
    }
    return { t, lo, hi, p };
  });

  // Keep anchors; drop least-notable middle labels first on collision.
  const anchors = withBox.filter((x) => x.t.anchor);
  let middles = withBox
    .filter((x) => !x.t.anchor)
    .sort(
      (a, b) =>
        (a.t.notability || 0) - (b.t.notability || 0) ||
        Math.abs(a.p - 50) - Math.abs(b.p - 50)
    );

  const overlaps = (a, b) => !(a.hi <= b.lo || b.hi <= a.lo);

  const fitsWith = (box, kept) => {
    if (kept.some((k) => overlaps(box, k))) return false;
    if (reservedBoxes.some((r) => overlaps(box, r))) return false;
    return true;
  };

  /** @type {typeof withBox} */
  const kept = [...anchors];
  // Add middles from most notable → least, skipping collisions.
  middles = middles
    .slice()
    .sort(
      (a, b) =>
        (b.t.notability || 0) - (a.t.notability || 0) ||
        Math.abs(a.p - 50) - Math.abs(b.p - 50)
    );
  for (const m of middles) {
    if (fitsWith(m, kept)) kept.push(m);
  }

  // If anchors themselves collide with reserved, still keep anchors.
  return kept
    .map((x) => x.t)
    .sort((a, b) => b.yearsAgo - a.yearsAgo);
}

/**
 * @param {object} p
 * @returns {number[]}
 */
function buildMinorYears(p) {
  const { leftYa, rightYa, presentYear, mode, minorStep } = p;
  /** @type {number[]} */
  const out = [];
  const pushYa = (ya) => {
    if (!(ya > rightYa + 1e-6) || ya >= leftYa - 1e-6) return;
    if (ya < 0.5 && rightYa < 0.5) return;
    out.push(ya);
  };

  if (mode === "deep_ya") {
    let ya = Math.floor(leftYa / minorStep) * minorStep;
    if (ya >= leftYa - 1e-9) ya -= minorStep;
    for (; ya > rightYa + 1e-9; ya -= minorStep) {
      pushYa(Math.round(ya / minorStep) * minorStep);
    }
    return out;
  }

  const yaOf = (year, era) =>
    era === "CE" ? presentYear - year : presentYear + year - 1;
  const left = yearsAgoToCalendar(leftYa, presentYear);
  const right = yearsAgoToCalendar(rightYa, presentYear);

  if (left.era === "BCE") {
    let y = Math.floor(left.year / minorStep) * minorStep;
    if (y >= left.year - 1e-9) y -= minorStep;
    for (; y >= minorStep - 1e-9; y -= minorStep) {
      pushYa(yaOf(Math.round(y / minorStep) * minorStep, "BCE"));
    }
  }
  const yMax =
    rightYa < 0.5
      ? Math.floor((presentYear - 1) / minorStep) * minorStep
      : right.era === "CE"
        ? Math.floor(right.year / minorStep) * minorStep
        : 0;
  if (rightYa < 0.5 || right.era === "CE" || left.era === "CE") {
    let y =
      left.era === "CE"
        ? Math.ceil(left.year / minorStep) * minorStep
        : minorStep;
    if (left.era === "CE" && y <= left.year + 1e-9) y += minorStep;
    for (; y <= yMax + 1e-9; y += minorStep) {
      pushYa(yaOf(Math.round(y / minorStep) * minorStep, "CE"));
    }
  }
  return out;
}

/**
 * Outermost on-grid nice tick at or inside the left edge for the chosen step.
 * @returns {{ ya: number, label: string, note: number }}
 */
export function outermostOnGridLeft(leftYa, presentYear, mode, step) {
  const s = Math.max(1, Number(step) || 1);
  if (mode === "deep_ya") {
    let ya = Math.floor(leftYa / s) * s;
    // If left edge is already on-grid (after range snap), keep it.
    const rounded = Math.round(leftYa / s) * s;
    if (Math.abs(leftYa - rounded) <= Math.max(1, s * 0.02)) ya = rounded;
    if (!(ya > 0)) ya = s;
    if (ya > leftYa + 1e-9) ya = Math.floor(leftYa / s) * s;
    const fmt =
      ya >= YA_DISPLAY_MIN ? axisTickFormatForYearsAgo(ya) : "ya_short";
    return {
      ya,
      label: formatYearsAgoWithFormat(ya, fmt, presentYear),
      note: ya,
    };
  }

  const cal = yearsAgoToCalendar(leftYa, presentYear);
  if (cal.era === "BCE") {
    // Oldest multiple of the visible label step at/inside the left edge.
    // (Step is already a coarse 1–2–5 value, so 10,000 / 8,000 / 6,000 land cleanly.)
    const yCeil = Math.ceil(cal.year / s) * s;
    const yFloor = Math.floor(cal.year / s) * s;
    let y =
      Math.abs(cal.year - yCeil) <= Math.max(0.5, s * 0.02) ? yCeil : yFloor;
    if (y < s) y = s;
    let ya = presentYear + y - 1;
    if (ya > leftYa + 1e-6) {
      y = yFloor >= s ? yFloor : s;
      ya = presentYear + y - 1;
    }
    return {
      ya,
      label: formatYearsAgoWithFormat(ya, "calendar_axis", presentYear),
      note: y,
    };
  }

  // CE: oldest on-grid year still on the track (at or newer than left year).
  let y = Math.ceil(cal.year / s) * s;
  if (y < cal.year - 1e-9) y += s;
  if (y < 1) y = s;
  let ya = presentYear - y;
  if (ya > leftYa + 1e-6) {
    // Shouldn't happen for CE ceil-inside; clamp to left on-grid floor.
    y = Math.floor(cal.year / s) * s;
    if (y < 1) y = 1;
    ya = presentYear - y;
  }
  return {
    ya: Math.max(0, ya),
    label: formatYearsAgoWithFormat(Math.max(0, ya), "calendar_axis", presentYear),
    note: y,
  };
}

function makeLeftAnchor(leftYa, presentYear, mode = "calendar") {
  // Fallback only — prefer outermostOnGridLeft once a step is known.
  const step = niceStepNear(Math.max(1, leftYa) / 3.5);
  const g = outermostOnGridLeft(leftYa, presentYear, mode, step);
  return {
    yearsAgo: g.ya,
    label: g.label,
    anchor: true,
    notability: 1e9,
  };
}

function makeRightAnchor(rightYa, presentYear, mode = "calendar") {
  if (rightYa < 0.5) {
    return { yearsAgo: 0, label: "Today", anchor: true, notability: 1e9 };
  }
  const axisFmt =
    mode === "deep_ya"
      ? axisTickFormatForYearsAgo(rightYa)
      : "calendar_axis";
  return {
    yearsAgo: rightYa,
    label: formatYearsAgoWithFormat(rightYa, axisFmt, presentYear),
    anchor: true,
    notability: 1e9,
  };
}

function leftNoteValue(ya, presentYear, mode) {
  if (mode === "deep_ya") return ya;
  const c = yearsAgoToCalendar(ya, presentYear);
  return c.year;
}

// Re-export finer step so callers can share one import surface.
export { finerAxisStep };
