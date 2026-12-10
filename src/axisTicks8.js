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

export const AXIS_LABEL_FONT =
  '600 16.8px "VT323", "Courier New", monospace';
export const LABEL_PAD_PX = 10;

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

  // --- Pass 1: Today-anchored at span/5 nice step. ---
  // Walk may include one step past the sample so a round left tick (e.g. 6000BC
  // when the sample was 5689BC) can become the true left edge.
  {
    const reachYa = sampledLeftYa + step;
    const labels = buildLabels({
      leftYa: reachYa,
      rightYa,
      presentYear,
      step,
      anchor: "today",
    });
    const oldest = labels.reduce(
      (m, t) => Math.max(m, t.yearsAgo),
      sampledLeftYa
    );
    const leftYa = Math.max(sampledLeftYa, oldest);
    const fitted = tagEdges(
      labels.filter((t) => t.yearsAgo <= leftYa + 1e-6),
      leftYa,
      rightYa
    );
    if (
      !labelsCollide(fitted, {
        leftYa,
        rightYa,
        trackWidthPx,
        font,
        padPx,
        reserved,
      })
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

  // --- Pass 2+: larger steps, snap span UP, anchor from the old end. ---
  let guard = 0;
  while (guard++ < 24) {
    const bigger = nextNiceStep(step);
    if (!(bigger > step)) break;
    step = bigger;

    const leftYa = snapLeftUp(span0, rightYa, step, presentYear);
    const labels = buildLabels({
      leftYa,
      rightYa,
      presentYear,
      step,
      anchor: "left",
    });
    const collided = labelsCollide(labels, {
      leftYa,
      rightYa,
      trackWidthPx,
      font,
      padPx,
      reserved,
    });
    if (!collided) {
      return {
        leftYa,
        rightYa,
        labels,
        labelStep: step,
        needsResample: false,
      };
    }
    if (labels.length <= MIN_LABEL_COUNT) {
      // Absolute minimum still collides → ask getRange to resample extension.
      // For display, drop middles until edges fit (Today + leftmost).
      return {
        leftYa,
        rightYa,
        labels: forceFitLabels(labels, {
          leftYa,
          rightYa,
          trackWidthPx,
          font,
          padPx,
          reserved,
        }),
        labelStep: step,
        needsResample: true,
      };
    }
  }

  const leftYa = snapLeftUp(span0, rightYa, step, presentYear);
  const labels = forceFitLabels(
    buildLabels({
      leftYa,
      rightYa,
      presentYear,
      step,
      anchor: "left",
    }),
    {
      leftYa,
      rightYa,
      trackWidthPx,
      font,
      padPx,
      reserved,
    }
  );
  return {
    leftYa,
    rightYa,
    labels,
    labelStep: step,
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
 * Calendar tracks snap the left calendar year onto the step grid.
 */
export function snapLeftUp(span0, rightYa, step, presentYear) {
  const s = Math.max(1, step);
  const niceSpan = Math.ceil(Math.max(1, span0) / s) * s;
  let leftYa = rightYa + niceSpan;
  const mode = axisModeForWindow(leftYa, rightYa);
  if (mode === "deep_ya") {
    return Math.ceil(leftYa / s) * s;
  }
  const cal = yearsAgoToCalendar(leftYa, presentYear);
  if (cal.era === "BCE") {
    const y = Math.ceil(cal.year / s) * s;
    return presentYear + Math.max(s, y) - 1;
  }
  // CE: older = smaller year
  let y = Math.floor(cal.year / s) * s;
  if (y < 1) y = 1;
  return presentYear - y;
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

  const push = (ya, label, isAnchor = false) => {
    if (!(ya >= rightYa - 1e-9) || ya > leftYa + 1e-6) return;
    if (ya < 0) return;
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
    let p = pctOf(t.yearsAgo);
    let lo = p - half;
    let hi = p + half;
    if (t.edge === "start" || (t.anchor && t.yearsAgo >= leftYa - 1e-6)) {
      lo = 0;
      hi = (w / trackWidthPx) * 100;
    } else if (t.edge === "end" || (t.anchor && t.yearsAgo <= rightYa + 1e-6)) {
      hi = 100;
      lo = 100 - (w / trackWidthPx) * 100;
    }
    for (const b of boxes) {
      if (!(hi <= b.lo || b.hi <= lo)) return true;
    }
    boxes.push({ lo, hi });
  }
  return false;
}

/**
 * Full marks (labels + minors) for a resolved window.
 * @param {object} opts
 * @returns {{ marks: AxisMark[], labelStep: number, minorStep: number, leftYa: number, needsResample: boolean }}
 */
export function buildTimelineAxisMarks(opts) {
  const sampledLeftYa = Math.max(
    0,
    Number(opts.leftYa ?? opts.sampledLeftYa) || 0
  );
  const plan = planAxisFromSampledLeft({
    sampledLeftYa,
    rightYa: opts.rightYa,
    presentYear: opts.presentYear,
    trackWidthPx: opts.trackWidthPx,
    font: opts.font,
    padPx: opts.padPx,
    reserved: opts.reserved,
  });

  const minorStep = finerAxisStep(plan.labelStep);
  /** @type {AxisMark[]} */
  const marks = plan.labels.map((t) => ({
    ...t,
    minor: false,
  }));

  if (minorStep > 0 && minorStep < plan.labelStep - 1e-9) {
    const minors = buildMinors({
      leftYa: plan.leftYa,
      rightYa: plan.rightYa,
      presentYear: opts.presentYear || 2026,
      step: plan.labelStep,
      minorStep,
    });
    for (const ya of minors) {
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

export { finerAxisStep, NICE_MANTISSAS };
