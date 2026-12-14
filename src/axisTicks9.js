/**
 * Shared timeline X-axis labels (play + reveal).
 *
 * Simple algorithm (user spec):
 * 1. Keep sampled left edge (answer age + random extension).
 * 2. step0 = nearest 1–2–5 nice step to (span / 5).
 * 3. Place labels from Today backward by step0 (CE/BC or ya/mya/bya).
 *    If text does not collide → done (left edge stays as sampled).
 * 4. Else step up (2000→5000→10000…). Round span UP to a multiple of the
 *    new step (anchor from the old/left end) and relabel.
 * 5. If we are at the minimum of 3 labels and still collide → signal
 *    needsResample so getRange draws a new extension.
 * 6. Minor ticks = one nice notch finer than the chosen label step.
 */

import {
  axisTickFormatForYearsAgo,
  formatYearsAgoWithFormat,
  yearsAgoToCalendar,
} from "./dates.js";
import { YA_DISPLAY_MIN } from "./config.js";
import { finerAxisStep } from "./axisScale4.js";

export const TARGET_DIVISOR = 5;
export const MIN_LABEL_COUNT = 3;
/** Prefer ≤6 labeled ticks; denser plans step up (e.g. 1000→2000). */
export const MAX_LABEL_COUNT = 6;
/** Game page: viewport inset (px) when a centered edge label would clip the window. */
export const GAME_EDGE_LABEL_BUFFER_PX = 10;
/** Reveal page: inset (px) from the timeline box when a centered edge label would clip. */
export const REVEAL_EDGE_LABEL_BUFFER_PX = 3;
/** @deprecated use GAME_ / REVEAL_ specifically */
export const EDGE_LABEL_BUFFER_PX = GAME_EDGE_LABEL_BUFFER_PX;

export const AXIS_LABEL_FONT =
  '600 16.8px "VT323", "Courier New", monospace';
/** Extra air between adjacent play-axis labels (collision pad). */
export const LABEL_PAD_PX = 15;

const NICE_MANTISSAS = [1, 2, 5];

/**
 * @typedef {{ yearsAgo: number, label?: string, minor?: boolean, edge?: "start"|"end", anchor?: boolean }} AxisMark
 * @typedef {{ yearsAgo: number, label?: string, halfWidthPx?: number }} ReservedLabel
 */

/** Heckbert/D3-style nearest 1–2–5 × 10^n. */
export function niceStepNear(raw) {
  const x = Math.max(1e-12, Number(raw) || 1);
  const exp = Math.floor(Math.log10(x));
  const base = 10 ** exp;
  const err = x / base;
  let mant = 1;
  if (err >= Math.sqrt(50)) mant = 10;
  else if (err >= Math.sqrt(10)) mant = 5;
  else if (err >= Math.sqrt(2)) mant = 2;
  return mant === 10 ? 10 ** (exp + 1) : mant * base;
}

/** Next larger 1–2–5 step, or null at the top of the ladder. */
export function nextNiceStep(step) {
  const s = Math.max(1, Number(step) || 1);
  const exp = Math.floor(Math.log10(s));
  const base = 10 ** exp;
  const mant = Math.round(s / base);
  const order = [1, 2, 5, 10];
  let i = order.findIndex((m) => m >= mant - 1e-9);
  if (i < 0) i = 0;
  if (order[i] <= mant + 1e-9) i += 1;
  if (i < order.length) {
    const m = order[i];
    return m === 10 ? 10 ** (exp + 1) : m * base;
  }
  return 10 ** (exp + 1);
}

export function measureLabelPx(label, font = AXIS_LABEL_FONT) {
  const text = String(label || "");
  if (!text) return 0;
  try {
    if (typeof document !== "undefined" && document.createElement) {
      const canvas =
        measureLabelPx._c ||
        (measureLabelPx._c = document.createElement("canvas"));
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
  return text.length * size * 0.55;
}
/** @type {HTMLCanvasElement | undefined} */
measureLabelPx._c = undefined;

export function axisModeForWindow(leftYa, rightYa) {
  if (leftYa >= YA_DISPLAY_MIN || rightYa >= YA_DISPLAY_MIN) return "deep_ya";
  return "calendar";
}

/**
 * Plan labels + possibly expanded left edge from a sampled left.
 * @param {{
 *   sampledLeftYa: number,
 *   rightYa?: number,
 *   presentYear: number,
 *   trackWidthPx: number,
 *   font?: string,
 *   padPx?: number,
 *   reserved?: ReservedLabel[],
 * }} opts
 * @returns {{
 *   leftYa: number,
 *   rightYa: number,
 *   labels: AxisMark[],
 *   labelStep: number,
 *   needsResample: boolean,
 * }}
 */
export function planAxisFromSampledLeft(opts) {
  const sampledLeftYa = Math.max(0, Number(opts.sampledLeftYa) || 0);
  const rightYa = Math.max(0, Number(opts.rightYa) || 0);
  const presentYear = Number(opts.presentYear) || 2026;
  const trackWidthPx = Math.max(120, Number(opts.trackWidthPx) || 360);
  const font = opts.font || AXIS_LABEL_FONT;
  const padPx = opts.padPx ?? LABEL_PAD_PX;
  const reserved = opts.reserved || [];

  const span0 = Math.max(1, sampledLeftYa - rightYa);
  let step = Math.max(1, niceStepNear(span0 / TARGET_DIVISOR));

  const tryPlan = (leftYa, stepUse, anchor) => {
    const labels = tagEdges(
      buildLabels({
        leftYa,
        rightYa,
        presentYear,
        step: stepUse,
        anchor,
      }),
      leftYa,
      rightYa
    );
    const collideOpts = {
      leftYa,
      rightYa,
      trackWidthPx,
      font,
      padPx,
      reserved,
    };
    const collided = labelsCollide(labels, collideOpts);
    return { leftYa, labels, stepUse, collided, collideOpts };
  };

  // --- Pass 1: Today-anchored at span/5 nice step. ---
  {
    const reachYa = sampledLeftYa + step;
    const draft = tryPlan(reachYa, step, "today");
    const oldest = draft.labels.reduce(
      (m, t) => Math.max(m, t.yearsAgo),
      sampledLeftYa
    );
    const leftYa = Math.max(sampledLeftYa, oldest);
    const fitted = tagEdges(
      draft.labels.filter((t) => t.yearsAgo <= leftYa + 1e-6),
      leftYa,
      rightYa
    );
    const collideOpts = {
      leftYa,
      rightYa,
      trackWidthPx,
      font,
      padPx,
      reserved,
    };
    if (
      fitted.length >= MIN_LABEL_COUNT &&
      fitted.length <= MAX_LABEL_COUNT &&
      !labelsCollide(fitted, collideOpts)
    ) {
      return {
        leftYa,
        rightYa,
        labels: fitted,
        labelStep: step,
        needsResample: false,
      };
    }
  }

  // --- Pass 2+: larger steps, snap span UP, require 3–6 labels. ---
  // Only accept plans that clear the *full* pad — loose pad shortcuts were
  // letting dense axes like 1000|1200|…|Today ship as "ok" then collide in UI.
  let guard = 0;
  let last = null;
  while (guard++ < 16) {
    const bigger = nextNiceStep(step);
    if (!(bigger > step)) break;
    // Stop if a coarser step cannot place a middle tick inside the sample.
    if (bigger * 2 > span0 * 2.5) break;
    step = bigger;
    const leftYa = snapLeftUp(span0, rightYa, step, presentYear);
    const draft = tryPlan(leftYa, step, "left");
    last = draft;
    if (
      !draft.collided &&
      draft.labels.length >= MIN_LABEL_COUNT &&
      draft.labels.length <= MAX_LABEL_COUNT
    ) {
      return {
        leftYa,
        rightYa,
        labels: draft.labels,
        labelStep: step,
        needsResample: false,
      };
    }
  }

  // Still stuck → resample extension. Keep the best ≥3-label attempt if any.
  const leftYa = snapLeftUp(span0, rightYa, step, presentYear);
  const fallback = last || tryPlan(leftYa, step, "left");
  let labels = fallback.labels;
  if (labels.length < MIN_LABEL_COUNT) {
    // Revert to the fine span/5 step and expand left until ≥3 labels exist.
    const fine = Math.max(1, niceStepNear(span0 / TARGET_DIVISOR));
    const expanded = snapLeftUp(Math.max(span0, fine * 2), rightYa, fine, presentYear);
    labels = tryPlan(expanded, fine, "left").labels;
    return {
      leftYa: expanded,
      rightYa,
      labels:
        labels.length >= MIN_LABEL_COUNT
          ? labels
          : forceFitLabels(labels, {
              leftYa: expanded,
              rightYa,
              trackWidthPx,
              font,
              padPx,
              reserved,
            }),
      labelStep: fine,
      needsResample: true,
    };
  }
  return {
    leftYa: fallback.leftYa,
    rightYa,
    labels: forceFitLabels(labels, fallback.collideOpts),
    labelStep: fallback.stepUse,
    needsResample: true,
  };
}

/**
 * Keep edge anchors; drop middle labels until nothing collides.
 * @param {AxisMark[]} labels
 * @param {object} opts
 */
function forceFitLabels(labels, opts) {
  let kept = labels.slice();
  if (
    !labelsCollide(kept, opts)
  ) {
    return kept;
  }
  const edges = kept.filter(
    (t) =>
      t.edge === "start" ||
      t.edge === "end" ||
      t.label === "Today" ||
      t.yearsAgo < 0.5
  );
  const middles = kept.filter((t) => !edges.includes(t));
  kept = edges.slice();
  // Prefer 1BC, then a middle near the center.
  const span = Math.max(1e-9, opts.leftYa - opts.rightYa);
  middles.sort((a, b) => {
    const a1 = a.label === "1BC" ? -1 : 0;
    const b1 = b.label === "1BC" ? -1 : 0;
    if (a1 !== b1) return a1 - b1;
    return (
      Math.abs(a.yearsAgo - span / 2) - Math.abs(b.yearsAgo - span / 2)
    );
  });
  for (const m of middles) {
    const trial = [...kept, m].sort((a, b) => b.yearsAgo - a.yearsAgo);
    if (!labelsCollide(trial, opts)) kept = trial;
  }
  if (labelsCollide(kept, opts)) {
    // Edges only.
    kept = labels
      .filter(
        (t) =>
          t.edge === "start" ||
          t.edge === "end" ||
          t.label === "Today" ||
          (t.anchor && (t.yearsAgo >= opts.leftYa - 1e-6 || t.yearsAgo < 0.5))
      )
      .sort((a, b) => b.yearsAgo - a.yearsAgo);
  }
  // Re-tag edges.
  if (kept.length) {
    kept.sort((a, b) => b.yearsAgo - a.yearsAgo);
    kept[0].edge = "start";
    kept[0].anchor = true;
    kept[kept.length - 1].edge = "end";
    kept[kept.length - 1].anchor = true;
  }
  return kept;
}

/**
 * Round span up so `step` blocks fit; return new leftYa (>= sampled span).
 * Left edge always lands on a nice calendar year (CE) or nice BC year / ya.
 */
export function snapLeftUp(span0, rightYa, step, presentYear) {
  const s = Math.max(1, step);
  const niceSpan = Math.ceil(Math.max(1, span0) / s) * s;
  // Room for Today + ≥2 steps (≈3 labels).
  const needYa = rightYa + Math.max(niceSpan, s * 2);
  const mode = axisModeForWindow(needYa, rightYa);
  if (mode === "deep_ya") {
    return Math.ceil(needYa / s) * s;
  }
  const cal = yearsAgoToCalendar(needYa, presentYear);
  if (cal.era === "BCE") {
    const y = Math.ceil(cal.year / s) * s;
    return presentYear + Math.max(s, y) - 1;
  }
  // CE: oldest on-grid calendar year that still covers needYa (never collapse to 1
  // unless the span truly requires it).
  let y = Math.floor(cal.year / s) * s;
  if (y < s) y = s;
  let ya = presentYear - y;
  while (ya < needYa - 1e-9 && y > s) {
    y -= s;
    ya = presentYear - y;
  }
  return ya;
}

/**
 * @param {{ leftYa: number, rightYa: number, presentYear: number, step: number, anchor: "today"|"left" }} p
 * @returns {AxisMark[]}
 */
export function buildLabels(p) {
  const { leftYa, rightYa, presentYear, step, anchor } = p;
  const mode = axisModeForWindow(leftYa, rightYa);
  /** @type {AxisMark[]} */
  const out = [];

  const span = Math.max(1e-9, leftYa - rightYa);
  // CE years like "2000" sit almost on Today on short tracks — skip them.
  const minYaFromToday = Math.max(step * 0.6, span * 0.08);

  const push = (ya, label, isAnchor = false) => {
    if (!(ya >= rightYa - 1e-9) || ya > leftYa + 1e-6) return;
    if (ya < 0) return;
    // Keep Today; drop other marks that sit too close to the present edge.
    if (
      label !== "Today" &&
      ya > rightYa + 1e-6 &&
      ya < rightYa + minYaFromToday
    ) {
      return;
    }
    if (out.some((t) => Math.abs(t.yearsAgo - ya) < Math.max(1, step * 0.05))) {
      return;
    }
    out.push({
      yearsAgo: ya,
      label,
      anchor: isAnchor,
    });
  };

  if (rightYa < 0.5) {
    push(0, "Today", true);
  } else {
    push(
      rightYa,
      formatYearsAgoWithFormat(
        rightYa,
        mode === "deep_ya"
          ? rightYa >= YA_DISPLAY_MIN
            ? axisTickFormatForYearsAgo(rightYa)
            : "ya_short"
          : "calendar_axis",
        presentYear
      ),
      true
    );
  }

  if (mode === "deep_ya") {
    if (anchor === "today") {
      for (let ya = step; ya <= leftYa + 1e-9; ya += step) {
        const snapped = Math.round(ya / step) * step;
        if (snapped > leftYa + 1e-6) break;
        if (snapped <= rightYa + 1e-6) continue;
        const fmt =
          snapped >= YA_DISPLAY_MIN
            ? axisTickFormatForYearsAgo(snapped)
            : "ya_short";
        push(
          snapped,
          formatYearsAgoWithFormat(snapped, fmt, presentYear),
          Math.abs(snapped - leftYa) < Math.max(1, step * 0.05)
        );
      }
    } else {
      // Left-anchored: left edge, then step toward Today.
      push(
        leftYa,
        formatYearsAgoWithFormat(
          leftYa,
          leftYa >= YA_DISPLAY_MIN
            ? axisTickFormatForYearsAgo(leftYa)
            : "ya_short",
          presentYear
        ),
        true
      );
      let ya = leftYa - step;
      for (; ya > rightYa + step * 0.05; ya -= step) {
        const snapped = Math.round(ya / step) * step;
        if (snapped <= rightYa + 1e-6) break;
        const fmt =
          snapped >= YA_DISPLAY_MIN
            ? axisTickFormatForYearsAgo(snapped)
            : "ya_short";
        push(snapped, formatYearsAgoWithFormat(snapped, fmt, presentYear));
      }
    }
  } else {
    // Calendar CE/BC.
    const yaOf = (year, era) =>
      era === "CE" ? presentYear - year : presentYear + year - 1;

    if (anchor === "today") {
      // Walk back from a near-present on-grid year.
      let grid = Math.floor((presentYear - 1) / step) * step;
      if (grid >= presentYear) grid -= step;
      while (grid > -1e12) {
        const cal =
          grid > 0
            ? { year: grid, era: "CE" }
            : grid === 0
              ? { year: 1, era: "BCE" }
              : { year: -grid, era: "BCE" };
        if (cal.era === "CE" && cal.year >= presentYear) {
          grid -= step;
          continue;
        }
        const ya = yaOf(cal.year, cal.era);
        if (ya > leftYa + 1e-6) break;
        if (ya > rightYa + 1e-6) {
          push(
            ya,
            formatYearsAgoWithFormat(ya, "calendar_axis", presentYear),
            Math.abs(ya - leftYa) < Math.max(1, step * 0.15)
          );
        }
        if (cal.era === "CE") grid -= step;
        else if (cal.year === 1 && grid === 0) grid = -step;
        else grid -= step;
        // Safety
        if (out.length > 40) break;
      }
      // Ensure a left-edge label when left is on/near grid.
      const leftCal = yearsAgoToCalendar(leftYa, presentYear);
      const yLeft =
        leftCal.era === "BCE"
          ? Math.floor(leftCal.year / step) * step
          : Math.ceil(leftCal.year / step) * step;
      if (yLeft >= 1) {
        const ya = yaOf(yLeft, leftCal.era);
        if (ya <= leftYa + 1e-6 && ya > rightYa + 1e-6) {
          push(
            ya,
            formatYearsAgoWithFormat(ya, "calendar_axis", presentYear),
            true
          );
        }
      }
    } else {
      // Left-anchored calendar.
      const leftCal = yearsAgoToCalendar(leftYa, presentYear);
      push(
        leftYa,
        formatYearsAgoWithFormat(leftYa, "calendar_axis", presentYear),
        true
      );
      if (leftCal.era === "BCE") {
        let y = Math.floor(leftCal.year / step) * step;
        if (Math.abs(y - leftCal.year) < 1) y -= step;
        for (; y >= step - 1e-9; y -= step) {
          const ya = yaOf(Math.round(y), "BCE");
          if (ya <= rightYa + 1e-6) break;
          push(ya, formatYearsAgoWithFormat(ya, "calendar_axis", presentYear));
        }
        // CE bridge toward Today
        const yMax = Math.floor((presentYear - 1) / step) * step;
        for (let cy = step; cy <= yMax + 1e-9; cy += step) {
          const ya = yaOf(cy, "CE");
          if (ya <= rightYa + 1e-6 || ya >= leftYa - 1e-6) continue;
          push(ya, formatYearsAgoWithFormat(ya, "calendar_axis", presentYear));
        }
      } else {
        let y = Math.ceil(leftCal.year / step) * step;
        if (y <= leftCal.year + 1e-9) y += step;
        const yMax = Math.floor((presentYear - 1) / step) * step;
        for (; y <= yMax + 1e-9; y += step) {
          const ya = yaOf(y, "CE");
          if (ya <= rightYa + 1e-6) continue;
          push(ya, formatYearsAgoWithFormat(ya, "calendar_axis", presentYear));
        }
      }
    }
    // Year 0 does not exist — always show 1BC when the window crosses eras.
    ensureOneBC(out, leftYa, rightYa, presentYear, push);
  }

  return tagEdges(out, leftYa, rightYa);
}

/**
 * Insert 1 BC when the timeline spans the BCE→CE seam (replaces a phantom year 0).
 * @param {AxisMark[]} out
 * @param {number} leftYa
 * @param {number} rightYa
 * @param {number} presentYear
 * @param {(ya: number, label: string, anchor?: boolean) => void} push
 */
function ensureOneBC(out, leftYa, rightYa, presentYear, push) {
  const ya1 = presentYear; // 1 BCE
  if (!(ya1 <= leftYa + 1e-6 && ya1 > rightYa + 1e-6)) return;
  const left = yearsAgoToCalendar(leftYa, presentYear);
  const crosses =
    left.era === "BCE" ||
    out.some((t) => /BC$/i.test(t.label || "")) ||
    leftYa >= ya1;
  if (!crosses) return;
  if (out.some((t) => t.label === "1BC" || Math.abs(t.yearsAgo - ya1) < 0.5)) {
    return;
  }
  push(
    ya1,
    formatYearsAgoWithFormat(ya1, "calendar_axis", presentYear),
    false
  );
}

/** @param {AxisMark[]} labels */
function tagEdges(labels, leftYa, rightYa) {
  const out = labels.slice().sort((a, b) => b.yearsAgo - a.yearsAgo);
  for (const t of out) {
    delete t.edge;
  }
  if (!out.length) return out;
  // Leftmost on-track label = start; Today / rightmost = end.
  let start = out[0];
  for (const t of out) {
    if (Math.abs(t.yearsAgo - leftYa) <= Math.abs(start.yearsAgo - leftYa)) {
      start = t;
    }
  }
  start.anchor = true;
  start.edge = "start";
  const end = out[out.length - 1];
  end.anchor = true;
  end.edge = "end";
  void rightYa;
  return out;
}

/**
 * @param {AxisMark[]} labels
 * @param {object} opts
 */
export function labelsCollide(labels, opts) {
  const {
    leftYa,
    rightYa,
    trackWidthPx,
    font,
    padPx,
    reserved = [],
  } = opts;
  const span = Math.max(1e-9, leftYa - rightYa);
  const pctOf = (ya) => ((leftYa - ya) / span) * 100;

  /** @type {{ lo: number, hi: number }[]} */
  const boxes = [];

  for (const r of reserved) {
    const w =
      r.halfWidthPx != null
        ? r.halfWidthPx * 2
        : measureLabelPx(r.label || "", font) + padPx;
    const half = ((w / 2) / trackWidthPx) * 100;
    const p = pctOf(r.yearsAgo);
    boxes.push({ lo: p - half, hi: p + half });
  }

  for (const t of labels) {
    if (!t.label) continue;
    const w = measureLabelPx(t.label, font) + padPx;
    const half = ((w / 2) / trackWidthPx) * 100;
    const p = pctOf(t.yearsAgo);
    // Prefer centered-on-tick boxes. Window-edge nudging is a visual-only
    // post-pass and is not modeled here (viewport width ≠ track width).
    const lo = p - half;
    const hi = p + half;
    for (const b of boxes) {
      if (!(hi <= b.lo || b.hi <= lo)) return true;
    }
    boxes.push({ lo, hi });
  }
  return false;
}

/**
 * Plan labels inside an already-resolved left edge (display path).
 * Never expands left — getRange owns expansion/resampling.
 * @param {object} opts
 */
export function planAxisForFixedWindow(opts) {
  const leftYa = Math.max(0, Number(opts.leftYa ?? opts.sampledLeftYa) || 0);
  const rightYa = Math.max(0, Number(opts.rightYa) || 0);
  const presentYear = Number(opts.presentYear) || 2026;
  const trackWidthPx = Math.max(120, Number(opts.trackWidthPx) || 360);
  const font = opts.font || AXIS_LABEL_FONT;
  const padPx = opts.padPx ?? LABEL_PAD_PX;
  const reserved = opts.reserved || [];
  const maxLabels = Math.max(
    MIN_LABEL_COUNT,
    Number(opts.maxLabelCount) || MAX_LABEL_COUNT
  );
  const divisor = Math.max(
    3,
    Number(opts.targetDivisor) || TARGET_DIVISOR
  );

  const span0 = Math.max(1, leftYa - rightYa);
  let step = Math.max(1, niceStepNear(span0 / divisor));

  const collideOpts = {
    leftYa,
    rightYa,
    trackWidthPx,
    font,
    padPx,
    reserved,
  };

  const tryFixed = (stepUse, anchor) => {
    const labels = tagEdges(
      buildLabels({
        leftYa,
        rightYa,
        presentYear,
        step: stepUse,
        anchor,
      }).filter((t) => t.yearsAgo <= leftYa + 1e-6 && t.yearsAgo >= rightYa - 1e-9),
      leftYa,
      rightYa
    );
    return {
      labels,
      stepUse,
      collided: labelsCollide(labels, collideOpts),
    };
  };

  // Pass 1: Today-anchored (reject > maxLabels — step up).
  {
    const draft = tryFixed(step, "today");
    if (
      draft.labels.length >= MIN_LABEL_COUNT &&
      draft.labels.length <= maxLabels &&
      !draft.collided
    ) {
      return {
        leftYa,
        rightYa,
        labels: draft.labels,
        labelStep: step,
        needsResample: false,
      };
    }
  }

  // Pass 2+: coarser steps, still locked to this left edge.
  let guard = 0;
  let last = null;
  while (guard++ < 16) {
    const bigger = nextNiceStep(step);
    if (!(bigger > step)) break;
    if (bigger * 2 > span0 * 2.5) break;
    step = bigger;
    const draft = tryFixed(step, "left");
    last = draft;
    if (
      draft.labels.length >= MIN_LABEL_COUNT &&
      draft.labels.length <= maxLabels &&
      !draft.collided
    ) {
      return {
        leftYa,
        rightYa,
        labels: draft.labels,
        labelStep: step,
        needsResample: false,
      };
    }
  }

  const fallback = last || tryFixed(step, "left");
  const labels =
    fallback.labels.length >= MIN_LABEL_COUNT
      ? forceFitLabels(fallback.labels, collideOpts)
      : forceFitLabels(
          tryFixed(Math.max(1, niceStepNear(span0 / divisor)), "left")
            .labels,
          collideOpts
        );
  // Cap denser force-fits at maxLabels (keep edges + prefer 1BC/center).
  let capped = labels;
  if (capped.length > maxLabels) {
    capped = forceFitLabels(capped, collideOpts);
    while (capped.length > maxLabels) {
      const middles = capped.filter(
        (t) => t.edge !== "start" && t.edge !== "end" && t.label !== "Today"
      );
      if (!middles.length) break;
      const drop = middles[middles.length - 1];
      capped = capped.filter((t) => t !== drop);
    }
  }
  const stillBad =
    capped.length < MIN_LABEL_COUNT ||
    capped.length > maxLabels ||
    labelsCollide(capped, collideOpts);
  return {
    leftYa,
    rightYa,
    labels: capped,
    labelStep: fallback.stepUse || step,
    needsResample: stillBad,
  };
}

/**
 * Full marks (labels + minors) for a resolved window.
 * Uses the fixed-window planner so display never re-expands past getRange's left.
 * @param {object} opts
 * @returns {{ marks: AxisMark[], labelStep: number, minorStep: number, leftYa: number, needsResample: boolean }}
 */
export function buildTimelineAxisMarks(opts) {
  const leftYa = Math.max(0, Number(opts.leftYa ?? opts.sampledLeftYa) || 0);
  const plan = planAxisForFixedWindow({
    leftYa,
    rightYa: opts.rightYa,
    presentYear: opts.presentYear,
    trackWidthPx: opts.trackWidthPx,
    font: opts.font,
    padPx: opts.padPx,
    reserved: opts.reserved,
    // Desktop passes denser caps; phone keeps defaults when omitted.
    maxLabelCount: opts.maxLabelCount,
    targetDivisor: opts.targetDivisor,
  });

  const minorStep = finerAxisStep(plan.labelStep);
  /** @type {AxisMark[]} */
  const marks = plan.labels.map((t) => ({
    ...t,
    minor: false,
  }));

  const presentYear = opts.presentYear || 2026;
  if (minorStep > 0 && minorStep < plan.labelStep - 1e-9) {
    const minors = buildMinors({
      leftYa: plan.leftYa,
      rightYa: plan.rightYa,
      presentYear,
      step: plan.labelStep,
      minorStep,
    });
    for (const ya of minors) {
      if (ya > plan.leftYa + 1e-6 || ya < plan.rightYa - 1e-9) continue;
      if (
        plan.labels.some(
          (t) => Math.abs(t.yearsAgo - ya) < Math.max(1, minorStep * 0.2)
        )
      ) {
        continue;
      }
      marks.push({ yearsAgo: ya, minor: true });
    }
  }

  // Era seam: allow a minor hash at 1 BC even when it is off the nice minor grid.
  ensureMinorOneBC(marks, plan.labels, plan.leftYa, plan.rightYa, presentYear);

  marks.sort((a, b) => b.yearsAgo - a.yearsAgo);
  return {
    marks,
    labelStep: plan.labelStep,
    minorStep,
    leftYa: plan.leftYa,
    needsResample: plan.needsResample,
  };
}

function buildMinors(p) {
  const { leftYa, rightYa, presentYear, minorStep } = p;
  /** @type {number[]} */
  const out = [];
  const mode = axisModeForWindow(leftYa, rightYa);
  const push = (ya) => {
    if (ya > rightYa + 1e-6 && ya < leftYa - 1e-6) out.push(ya);
  };
  if (mode === "deep_ya") {
    let ya = Math.floor(leftYa / minorStep) * minorStep;
    if (ya >= leftYa - 1e-9) ya -= minorStep;
    for (; ya > rightYa + 1e-9; ya -= minorStep) {
      push(Math.round(ya / minorStep) * minorStep);
    }
    return out;
  }
  const yaOf = (year, era) =>
    era === "CE" ? presentYear - year : presentYear + year - 1;
  const left = yearsAgoToCalendar(leftYa, presentYear);
  if (left.era === "BCE") {
    let y = Math.floor(left.year / minorStep) * minorStep;
    if (y >= left.year - 1e-9) y -= minorStep;
    for (; y >= minorStep - 1e-9; y -= minorStep) {
      push(yaOf(Math.round(y / minorStep) * minorStep, "BCE"));
    }
    // Year 1 BC is the real era seam (there is no year 0) — include it as a
    // candidate minor whenever the window reaches it.
    push(yaOf(1, "BCE"));
  }
  const yMax = Math.floor((presentYear - 1) / minorStep) * minorStep;
  let y =
    left.era === "CE"
      ? Math.ceil(left.year / minorStep) * minorStep
      : minorStep;
  if (left.era === "CE" && y <= left.year + 1e-9) y += minorStep;
  for (; y <= yMax + 1e-9; y += minorStep) {
    push(yaOf(Math.round(y / minorStep) * minorStep, "CE"));
  }
  return out;
}

/**
 * Ensure a minor hash at 1 BC when the window crosses eras and 1 BC is not labeled.
 * @param {AxisMark[]} marks
 * @param {AxisMark[]} labels
 * @param {number} leftYa
 * @param {number} rightYa
 * @param {number} presentYear
 */
function ensureMinorOneBC(marks, labels, leftYa, rightYa, presentYear) {
  if (axisModeForWindow(leftYa, rightYa) === "deep_ya") return;
  const ya1 = presentYear; // 1 BCE
  if (!(ya1 < leftYa - 1e-6 && ya1 > rightYa + 1e-6)) return;
  const left = yearsAgoToCalendar(leftYa, presentYear);
  if (left.era !== "BCE" && leftYa < ya1) return;
  if (
    labels.some(
      (t) => t.label === "1BC" || Math.abs(t.yearsAgo - ya1) < 0.5
    )
  ) {
    return;
  }
  if (marks.some((t) => Math.abs(t.yearsAgo - ya1) < 0.5)) return;
  marks.push({ yearsAgo: ya1, minor: true });
}

/**
 * Calendar axis grid: CE years positive, 1 BC = 0, older BCE = negative year labels
 * (500 BC → -500). Avoids the no-year-0 off-by-one when stepping across the seam.
 * @param {number} yearsAgo
 * @param {number} presentYear
 */
export function revealGridYear(yearsAgo, presentYear) {
  const cal = yearsAgoToCalendar(Math.max(0, yearsAgo), presentYear);
  if (cal.era === "CE") return cal.year;
  if (cal.year <= 1) return 0;
  return -cal.year;
}

/** @param {number} gridYear @param {number} presentYear */
export function revealGridYearToYa(gridYear, presentYear) {
  const g = Math.round(Number(gridYear) || 0);
  if (g > 0) return Math.max(0, presentYear - g);
  if (g === 0) return presentYear; // 1 BC
  return presentYear + Math.abs(g) - 1; // BCE label |g|
}

/**
 * Snap answer years-ago onto the reveal center grid for `step`.
 * Calendar: round onto the CE/BC grid (0 → 1 BC). Deep time: round yearsAgo.
 * @param {number} answerYa
 * @param {number} step
 * @param {number} presentYear
 */
export function snapRevealCenterYa(answerYa, step, presentYear) {
  const s = Math.max(1, Number(step) || 1);
  const ya = Math.max(0, Number(answerYa) || 0);
  if (ya >= YA_DISPLAY_MIN || axisModeForWindow(ya + s, 0) === "deep_ya") {
    return Math.max(0, Math.round(ya / s) * s);
  }
  const grid = revealGridYear(ya, presentYear);
  const snapped = Math.round(grid / s) * s;
  return revealGridYearToYa(snapped, presentYear);
}

/**
 * Reveal result timeline (user spec, first stab):
 * 1. step = smallest 1–2–5 nice step ≥ |guess − answer|
 * 2. center = answer snapped to that grid (e.g. 79 AD → 1 BC at step 500)
 * 3. extremes = center ± step (widen by more steps until guess+answer fit;
 *    clamp the young edge at Today)
 * 4. Label only the two extremes; intermediate marks are unlabeled hashes
 *
 * @param {{
 *   answerYa: number,
 *   guessYa: number,
 *   presentYear: number,
 * }} opts
 * @returns {{
 *   leftYa: number,
 *   rightYa: number,
 *   centerYa: number,
 *   labelStep: number,
 *   minorStep: number,
 *   marks: AxisMark[],
 * }}
 */
export function planRevealZoomAxis(opts) {
  const presentYear = Number(opts.presentYear) || 2026;
  const answerYa = Math.max(0, Number(opts.answerYa) || 0);
  const guessYa = Math.max(0, Number(opts.guessYa) || 0);
  const err = Math.abs(guessYa - answerYa);
  const exactHit = err < 1e-6;

  let step;
  if (exactHit) {
    // Near-present exact: tight ±10y (e.g. Jesus → 10BC…1BC). Deep-time exact
    // still needs an age-proportional nice window so the axis is readable.
    const deepExact =
      answerYa >= YA_DISPLAY_MIN ||
      axisModeForWindow(answerYa + 10, 0) === "deep_ya";
    step = deepExact
      ? Math.max(1, niceStepNear(Math.max(5, answerYa * 0.05)))
      : 10;
  } else {
    step = Math.max(1, niceStepNear(err));
    let guard = 0;
    while (step + 1e-9 < err && guard++ < 16) {
      const bigger = nextNiceStep(step);
      if (!(bigger > step)) break;
      step = bigger;
    }
  }

  const deep =
    answerYa >= YA_DISPLAY_MIN ||
    guessYa >= YA_DISPLAY_MIN ||
    axisModeForWindow(answerYa + step, 0) === "deep_ya";
  /** On-track, but not sitting on a labeled extreme (Today right edge allowed). */
  const fitsInterior = (ya, left, right) => {
    if (!(ya <= left + 1e-6 && ya >= right - 1e-6)) return false;
    if (Math.abs(ya - left) <= 1e-6) return false;
    // Allow the mark on the young extreme when that edge is 1 BC (exact
    // near-present windows clamp there instead of Today).
    if (right > 0.5 && Math.abs(ya - right) <= 1e-6) {
      if (exactHit && Math.abs(right - presentYear) < 0.5) return true;
      return false;
    }
    return true;
  };

  const answerCal = yearsAgoToCalendar(answerYa, presentYear);
  const guessCal = yearsAgoToCalendar(guessYa, presentYear);
  const bothBce = answerCal.era === "BCE" && guessCal.era === "BCE";

  /**
   * Today-anchored BCE window: left = answerGrid − n·step, right = Today.
   * e.g. answer 5000BC, step 10000 → 15000BC … Today (covers a 10300BC guess).
   */
  const todayAnchoredFromAnswer = () => {
    if (deep || answerCal.era !== "BCE") return null;
    const answerGrid = revealGridYear(answerYa, presentYear);
    for (let n = 1; n < 64; n++) {
      const leftGrid = answerGrid - n * step;
      const left = revealGridYearToYa(leftGrid, presentYear);
      const right = 0;
      if (
        fitsInterior(answerYa, left, right) &&
        fitsInterior(guessYa, left, right)
      ) {
        return {
          leftYa: left,
          rightYa: right,
          centerYa: answerYa,
        };
      }
    }
    return null;
  };

  /**
   * Exact near-present: ±10y calendar window, clamp the young edge at 1 BC
   * (never Today / CE). e.g. ~4 BC exact → 10BC … 1BC.
   */
  const exactNearPresentBounds = () => {
    if (deep || !exactHit) return null;
    const g = revealGridYear(answerYa, presentYear);
    let leftGrid = g - step;
    let rightGrid = g + step;
    if (rightGrid > 0) {
      // Year 0 does not exist — young clamp is 1 BC (grid 0), not Today.
      rightGrid = 0;
      const preferLeft = -step;
      leftGrid = preferLeft < g ? preferLeft : g - step;
    }
    if (leftGrid >= g) leftGrid = g - step;
    const leftYa = revealGridYearToYa(leftGrid, presentYear);
    const rightYa = revealGridYearToYa(rightGrid, presentYear);
    if (
      fitsInterior(answerYa, leftYa, rightYa) &&
      fitsInterior(guessYa, leftYa, rightYa)
    ) {
      return { leftYa, rightYa, centerYa: answerYa };
    }
    return null;
  };

  const snappedCenter = snapRevealCenterYa(answerYa, step, presentYear);
  const symmetricBounds = () => {
    let halfSteps = 1;
    let leftYa = snappedCenter + step;
    let rightYa = Math.max(0, snappedCenter - step);
    for (; halfSteps < 64; halfSteps++) {
      if (deep) {
        leftYa = snappedCenter + halfSteps * step;
        rightYa = snappedCenter - halfSteps * step;
        if (rightYa < 0) {
          rightYa = 0;
          // Round older extreme past the farthest mark (not onto it).
          const needOld = Math.max(answerYa, guessYa, step);
          leftYa = Math.max(
            leftYa,
            Math.floor(needOld / step) * step + step
          );
        }
      } else {
        const centerGrid = revealGridYear(snappedCenter, presentYear);
        let leftGrid = centerGrid - halfSteps * step;
        let rightGrid = centerGrid + halfSteps * step;
        leftYa = revealGridYearToYa(leftGrid, presentYear);
        rightYa = revealGridYearToYa(rightGrid, presentYear);
        if (rightYa < 0 || (exactHit && rightGrid > 0)) {
          // Exact hits clamp to 1 BC; misses may open to Today.
          if (exactHit) {
            rightGrid = 0;
            rightYa = presentYear;
            leftGrid = Math.min(leftGrid, centerGrid - halfSteps * step);
            if (leftGrid >= revealGridYear(answerYa, presentYear)) {
              leftGrid = revealGridYear(answerYa, presentYear) - step;
            }
            leftYa = revealGridYearToYa(leftGrid, presentYear);
          } else {
            rightYa = 0;
            const needOld = Math.max(answerYa, guessYa);
            leftGrid = Math.min(
              leftGrid,
              revealGridYear(needOld, presentYear) - step
            );
            const delta = centerGrid - leftGrid;
            const stepsNeeded = Math.max(halfSteps, Math.ceil(delta / step));
            leftGrid = centerGrid - stepsNeeded * step;
            leftYa = revealGridYearToYa(leftGrid, presentYear);
            rightYa = Math.max(0, rightYa);
          }
        } else {
          rightYa = Math.max(0, rightYa);
        }
      }
      if (
        fitsInterior(answerYa, leftYa, rightYa) &&
        fitsInterior(guessYa, leftYa, rightYa)
      ) {
        return { leftYa, rightYa, centerYa: snappedCenter };
      }
    }
    return {
      leftYa: snappedCenter + step,
      rightYa: Math.max(0, snappedCenter - step),
      centerYa: snappedCenter,
    };
  };

  // Exact near-present first (10BC…1BC), then center ± n·step.
  // Today-anchored (answer−n·step … Today) is only for wide BCE misses whose
  // symmetric window already clamps to Today (e.g. 5000BC vs 10300BC).
  // Do NOT replace a finite CE right edge (100BC…100AD) with Today — that
  // wrongly stretched near-present misses like ~4BC vs 74BC into 104BC…Today.
  let chosen = exactNearPresentBounds() || symmetricBounds();
  if (!deep && !exactHit && bothBce) {
    const rightIsToday = chosen.rightYa < 0.5;
    if (rightIsToday) {
      const todayWin = todayAnchoredFromAnswer();
      if (todayWin) chosen = todayWin;
    }
  }

  const { leftYa, rightYa, centerYa } = chosen;

  const fmtFor = (ya) => {
    if (ya < 0.5) return "Today";
    const mode = axisModeForWindow(leftYa, rightYa);
    if (mode === "deep_ya") {
      const fmt =
        ya >= YA_DISPLAY_MIN
          ? axisTickFormatForYearsAgo(ya)
          : "ya_short";
      return formatYearsAgoWithFormat(ya, fmt, presentYear);
    }
    return formatYearsAgoWithFormat(ya, "calendar_axis", presentYear);
  };

  /** @type {AxisMark[]} */
  const marks = [
    {
      yearsAgo: leftYa,
      label: fmtFor(leftYa),
      edge: "start",
      anchor: true,
      minor: false,
    },
    {
      yearsAgo: rightYa,
      label: fmtFor(rightYa),
      edge: "end",
      anchor: true,
      minor: false,
    },
  ];

  const minorStep = finerAxisStep(step);
  const pushHash = (ya) => {
    if (!(ya < leftYa - 1e-6 && ya > rightYa + 1e-6)) return;
    if (
      marks.some(
        (t) => Math.abs(t.yearsAgo - ya) < Math.max(1, minorStep * 0.2)
      )
    ) {
      return;
    }
    marks.push({ yearsAgo: ya, minor: true });
  };

  // Intermediate hashes on the label step (e.g. 1 BC between 500 BC and 500 AD).
  if (deep || axisModeForWindow(leftYa, rightYa) === "deep_ya") {
    let ya = Math.floor(leftYa / step) * step;
    if (ya >= leftYa - 1e-9) ya -= step;
    for (; ya > rightYa + 1e-9; ya -= step) {
      pushHash(Math.round(ya / step) * step);
    }
  } else {
    const leftGrid = revealGridYear(leftYa, presentYear);
    const rightGrid = revealGridYear(rightYa, presentYear);
    for (let g = leftGrid + step; g <= rightGrid - step + 1e-9; g += step) {
      pushHash(revealGridYearToYa(g, presentYear));
    }
  }

  // Finer unlabeled hashes between the step marks.
  if (minorStep > 0 && minorStep < step - 1e-9) {
    const fine = buildMinors({
      leftYa,
      rightYa,
      presentYear,
      step,
      minorStep,
    });
    for (const ya of fine) pushHash(ya);
  }

  marks.sort((a, b) => b.yearsAgo - a.yearsAgo);
  return {
    leftYa,
    rightYa,
    centerYa,
    labelStep: step,
    minorStep,
    marks,
  };
}

export { finerAxisStep, NICE_MANTISSAS };
