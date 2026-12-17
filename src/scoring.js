/**
 * Pure scoring + step selection. No DOM access.
 * SCORE_VERSION lives in config.js.
 *
 * Scoring uses answer-age bands from scoreBands.js:
 *   (0,100) → (err90,90) → (err70,70) → (err20,20)  [PCHIP]
 *   then asymptote → 1 at one step from the timeline's furthest edge;
 *   the furthest edge alone scores 0.
 */

import {
  DIFFICULTY_MULTIPLIER,
  MODERN_RANGE_START_YEAR,
  SCORE_MAX_TOTAL,
  STEP_EXPONENT_OFFSET,
  STEP_YEAR_CUTOFF,
  TILE_GREEN,
  TILE_ORANGE,
  TILE_YELLOW,
} from "./config.js";
import { scoreBandForAnswerYearsAgo } from "./scoreBands.js";

/**
 * Build a scale object for the answer's age band (and optional timeline span).
 * @param {{
 *   unit?: string,
 *   era?: string,
 *   answerYearsAgo?: number,
 *   presentYear?: number,
 *   span?: number,
 *   leftYearsAgo?: number,
 *   step?: number,
 * }} ctx
 * @returns {{
 *   key: string,
 *   label: string,
 *   err90: number,
 *   err70: number,
 *   err20: number,
 *   maxError: number | null,
 *   edgeStep: number,
 * }}
 */
export function scaleForContext(ctx = {}) {
  const presentYear = ctx.presentYear ?? 2026;
  const ya = ctx.answerYearsAgo ?? 0;
  const band = scoreBandForAnswerYearsAgo(ya, presentYear);
  const left =
    ctx.leftYearsAgo != null && Number.isFinite(ctx.leftYearsAgo)
      ? ctx.leftYearsAgo
      : ctx.span != null && Number.isFinite(ctx.span)
        ? ctx.span
        : null;
  const edgeStep =
    ctx.step != null && Number.isFinite(ctx.step) && ctx.step > 0
      ? ctx.step
      : 1;

  let maxError = null;
  if (left != null && left >= 0) {
    // Furthest timeline point from the answer (right edge is always today = 0).
    maxError = Math.max(ya, left - ya);
  }

  return {
    key: band.id,
    label: band.label,
    err90: band.err90,
    err70: band.err70,
    err20: band.err20,
    maxError,
    edgeStep,
  };
}

/**
 * Score from absolute error in years.
 *
 * @param {number} guessYearsAgo
 * @param {number} answerYearsAgo
 * @param {{
 *   unit?: string,
 *   era?: string,
 *   presentYear?: number,
 *   span?: number,
 *   leftYearsAgo?: number,
 *   step?: number,
 * } | number} [ctxOrSpan]
 *   Prefer `{ era, unit, span/leftYearsAgo, step }`. A bare number is treated
 *   as timeline span (leftYearsAgo).
 * @returns {number} integer 0–100
 */
export function scoreGuess(guessYearsAgo, answerYearsAgo, ctxOrSpan = {}) {
  // "Today" is never history — automatic zero.
  if (!(Number(guessYearsAgo) > 0.5)) return 0;

  const error = Math.abs(guessYearsAgo - answerYearsAgo);
  if (error === 0) return 100;

  const ctx =
    typeof ctxOrSpan === "number"
      ? { answerYearsAgo, span: ctxOrSpan, leftYearsAgo: ctxOrSpan }
      : { ...ctxOrSpan, answerYearsAgo };
  const scale = scaleForContext(ctx);
  return scoreAbsoluteError(error, scale);
}

/**
 * Score a guess against a point or inclusive yearsAgo window.
 * Any guess inside [lo, hi] is exact (100). Outside, distance is to the
 * nearest edge (not the midpoint); the existing band falloff applies from
 * that distance. Band selection still uses the window midpoint as answer age.
 * @param {number} guessYearsAgo
 * @param {{ lo: number, hi: number }} bounds
 * @param {{
 *   unit?: string,
 *   era?: string,
 *   presentYear?: number,
 *   span?: number,
 *   leftYearsAgo?: number,
 *   step?: number,
 * }} [ctx]
 * @returns {number}
 */
export function scoreGuessBounds(guessYearsAgo, bounds, ctx = {}) {
  // "Today" is never history — automatic zero.
  if (!(Number(guessYearsAgo) > 0.5)) return 0;

  const lo = Math.min(bounds.lo, bounds.hi);
  const hi = Math.max(bounds.lo, bounds.hi);
  if (guessYearsAgo >= lo && guessYearsAgo <= hi) return 100;
  const error = guessYearsAgo < lo ? lo - guessYearsAgo : guessYearsAgo - hi;
  // Midpoint only picks the age band; falloff uses nearest-edge error above.
  const answerYearsAgo = (lo + hi) / 2;
  const scale = scaleForContext({ ...ctx, answerYearsAgo });
  return scoreAbsoluteError(error, scale);
}

/**
 * Build sorted unique (errorYears, score) anchors from a band scale.
 * @param {{ err90: number, err70: number, err20: number }} scale
 * @returns {number[][]}
 */
export function scoreAnchors(scale) {
  const pts = [[0, 100]];
  const push = (x, y) => {
    if (!(x > pts[pts.length - 1][0])) return;
    pts.push([x, y]);
  };
  // Prefer new band fields; keep legacy linearEnd/midEnd/logEnd readable.
  if (scale.err90 != null) {
    push(scale.err90, 90);
    push(scale.err70, 70);
    push(scale.err20, 20);
  } else {
    push(scale.linearEnd, scale.linearScore ?? 90);
    if (scale.midEnd != null && scale.midScore != null) {
      push(scale.midEnd, scale.midScore);
    }
    push(scale.logEnd, scale.logScore ?? 20);
  }
  return pts;
}

/**
 * Fritsch–Carlson monotone cubic slopes for PCHIP.
 * @param {number[]} xs
 * @param {number[]} ys
 * @returns {number[]}
 */
function pchipSlopes(xs, ys) {
  const n = xs.length;
  const h = new Array(n - 1);
  const delta = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = xs[i + 1] - xs[i];
    delta[i] = (ys[i + 1] - ys[i]) / h[i];
  }
  const d = new Array(n);
  d[0] = delta[0];
  d[n - 1] = delta[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      d[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      d[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }
  return d;
}

/**
 * Cubic Hermite basis evaluation on [x0, x1].
 */
function evalHermite(x, x0, x1, y0, y1, d0, d1) {
  const h = x1 - x0;
  const t = (x - x0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * y0 + h10 * h * d0 + h01 * y1 + h11 * h * d1;
}

/**
 * Continuous score before rounding.
 * @param {number} errorYears
 * @param {object} scale
 * @returns {number}
 */
export function scoreAbsoluteErrorRaw(errorYears, scale) {
  if (!(errorYears > 0)) return 100;

  const anchors = scoreAnchors(scale);
  const xs = anchors.map((a) => a[0]);
  const ys = anchors.map((a) => a[1]);
  const last = xs.length - 1;
  const slopes = pchipSlopes(xs, ys);

  const maxError =
    scale.maxError != null && Number.isFinite(scale.maxError)
      ? Math.max(0, scale.maxError)
      : null;
  const edgeStep =
    scale.edgeStep != null && scale.edgeStep > 0 ? scale.edgeStep : 1;

  // Furthest timeline point is the only exact 0.
  if (maxError != null && errorYears >= maxError) return 0;

  const farOne =
    maxError != null ? Math.max(xs[last], maxError - edgeStep) : null;

  // One step inside the furthest edge → floor of 1.
  if (farOne != null && errorYears >= farOne) return 1;

  if (errorYears <= xs[last]) {
    let i = 0;
    while (i < last - 1 && errorYears > xs[i + 1]) i++;
    return evalHermite(
      errorYears,
      xs[i],
      xs[i + 1],
      ys[i],
      ys[i + 1],
      slopes[i],
      slopes[i + 1]
    );
  }

  // Past err20: asymptote from 20 → 1 as error → farOne (or soft exp if no span).
  const xE = xs[last];
  const yE = ys[last];
  if (!(yE > 0)) return 0;

  if (farOne != null && farOne > xE) {
    const t = (errorYears - xE) / (farOne - xE);
    // Ease toward 1 (not 0): quadratic decay of the surplus above 1.
    const eased = t * t;
    return 1 + (yE - 1) * (1 - eased);
  }

  // No timeline span: exponential decay toward 1 (never reaches 0).
  const dE = slopes[last];
  const kRaw = dE < 0 ? dE / (yE - 1) : -1 / xE;
  const k = Math.max(kRaw, -1 / xE);
  return 1 + (yE - 1) * Math.exp(k * (errorYears - xE));
}

/**
 * @param {number} errorYears
 * @param {object} scale
 * @returns {number}
 */
export function scoreAbsoluteError(errorYears, scale) {
  return Math.round(clamp(scoreAbsoluteErrorRaw(errorYears, scale), 0, 100));
}

/**
 * Slider step from span (leftYearsAgo).
 * @param {number} span
 * @returns {number}
 */
export function stepForSpan(span) {
  if (!(span > 0)) throw new Error("span must be positive");
  if (span < STEP_YEAR_CUTOFF) return 1;
  const exp = Math.floor(Math.log10(span)) - STEP_EXPONENT_OFFSET;
  return Math.pow(10, exp);
}

/**
 * Round up to a 1–2–5 × 10^n "nice" number (Wilkinson / d3-style ticks).
 * @param {number} x
 * @returns {number}
 */
export function niceNum(x) {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const exp = Math.floor(Math.log10(x));
  const f = x / 10 ** exp;
  let nf;
  if (f <= 1) nf = 1;
  else if (f <= 2) nf = 2;
  else if (f <= 5) nf = 5;
  else nf = 10;
  return nf * 10 ** exp;
}

/**
 * Depth-adaptive *guess* snap (not axis labels).
 * @param {number} yearsAgo
 * @param {number} [_presentYear]
 * @returns {number}
 */
export function stepForDepth(yearsAgo, _presentYear) {
  const ya = Math.max(0, yearsAgo);
  if (ya < 10_000) return 1;
  if (ya < 25_000) return 2_000;
  if (ya < 50_000) return 5_000;
  return Math.max(5_000, niceNum(ya / 5));
}

/**
 * Snap step for a guess.
 * - Explicit resolution > 1 (approvedEvents timelineResolutionYears, or stated
 *   kya/mya precision) is the scrub grid for the whole track.
 * - Fine answers (precision 1): 1y in the recent band; deeper uses depth default.
 * - Answers more recent than 6000 BCE: coarsest scrub step is 100y.
 * @param {number} yearsAgo
 * @param {number} presentYear
 * @param {number} [answerPrecisionYears]
 * @param {number} [answerYearsAgo]  when set, caps coarse steps for recent answers
 */
export function snapStepForGuess(
  yearsAgo,
  presentYear,
  answerPrecisionYears = 1,
  answerYearsAgo = null
) {
  const prec = Math.max(1, answerPrecisionYears || 1);
  let step;
  if (prec > 1) {
    // Honor approved / stated measurement grid (e.g. Bronze Age → 100y).
    // Do not collapse to 1y just because the handle is in the <10kya band.
    step = prec;
  } else {
    const depth = stepForDepth(yearsAgo, presentYear);
    step = depth <= 1 ? 1 : depth;
  }

  // Answers more recent than 6000 BCE: coarsest scrub step is 100y
  // (e.g. a 1000y grid is forced down to 100).
  const anchorYa =
    answerYearsAgo != null && Number.isFinite(answerYearsAgo)
      ? answerYearsAgo
      : yearsAgo;
  const ya6000bce = presentYear + 6000 - 1;
  if (anchorYa < ya6000bce && step > 100) step = 100;

  return step;
}

/**
 * Nice step for axis tick labels from the full left-edge span (~4 intervals).
 * Near-modern tracks (left edge at/after 1900) always use 50-year ticks.
 * @param {number} leftYearsAgo
 * @param {number} [presentYear]
 * @returns {number}
 */
export function axisTickStep(leftYearsAgo, presentYear) {
  if (presentYear != null) {
    const modernMaxLeft = presentYear - MODERN_RANGE_START_YEAR;
    if (leftYearsAgo <= modernMaxLeft + 0.5) return 50;
  }
  const rough = Math.max(100, leftYearsAgo / 4);
  const exp = Math.floor(Math.log10(rough));
  const candidates = [];
  for (let e = Math.max(2, exp - 1); e <= exp + 1; e++) {
    for (const m of [1, 2, 5]) {
      candidates.push(m * 10 ** e);
    }
  }
  return candidates.reduce((best, c) =>
    Math.abs(c - rough) < Math.abs(best - rough) ? c : best
  );
}

/**
 * Multiplier for a difficulty label (easy=1, medium=2, hard=3).
 * @param {string} [difficulty]
 * @returns {number}
 */
export function multiplierForDifficulty(difficulty) {
  return DIFFICULTY_MULTIPLIER[difficulty] ?? 1;
}

/**
 * Apply difficulty weight to a 0–100 accuracy score.
 * @param {number} baseScore 0–100
 * @param {string} [difficulty]
 * @returns {number}
 */
export function weightedScore(baseScore, difficulty) {
  return Math.round(baseScore * multiplierForDifficulty(difficulty));
}

/**
 * Display label like "Medium (2×)" — omit (1×) for easy.
 * @param {string} [difficulty]
 * @returns {string}
 */
export function difficultyLabel(difficulty) {
  const key = difficulty || "easy";
  if (key === "unrated") return "Unrated";
  const name = key.charAt(0).toUpperCase() + key.slice(1);
  const mult = multiplierForDifficulty(key);
  if (mult <= 1) return name;
  // Hair space keeps the multiplier tight against the difficulty word.
  return `${name}\u200A(${mult}×)`;
}

/**
 * Structured difficulty bits for compact round-header markup.
 * @param {string} [difficulty]
 * @returns {{ name: string, multLabel: string | null }}
 */
export function difficultyParts(difficulty) {
  const key = difficulty || "easy";
  if (key === "unrated") return { name: "Unrated", multLabel: null };
  const name = key.charAt(0).toUpperCase() + key.slice(1);
  const mult = multiplierForDifficulty(key);
  return {
    name,
    multLabel: mult > 1 ? `(${mult}×)` : null,
  };
}

/**
 * Tile from raw 0–100 accuracy (not the weighted total).
 * @param {number} baseScore
 * @returns {string}
 */
export function tileForScore(baseScore) {
  if (baseScore >= TILE_GREEN) return "🟩";
  if (baseScore >= TILE_YELLOW) return "🟨";
  if (baseScore >= TILE_ORANGE) return "🟧";
  return "🟥";
}

/**
 * Animal face from a 0–100 score (upper-inclusive tier thresholds).
 * 100 → 🦖, 90–99 → 🦣, 80–89 → 🦬, 60–79 → 🦌,
 * 40–59 → 🦝, 20–39 → 🐔, 10–19 → 🐣, 0–9 → 🥚.
 * @param {number} score
 * @returns {string}
 */
export function animalForScore(score) {
  const n = Number(score);
  if (!Number.isFinite(n) || n < 10) return "🥚";
  if (n >= 100) return "🦖";
  if (n >= 90) return "🦣";
  if (n >= 80) return "🦬";
  if (n >= 60) return "🦌";
  if (n >= 40) return "🦝";
  if (n >= 20) return "🐔";
  return "🐣";
}

/**
 * Animal face for a day total out of `max` (default SCORE_MAX_TOTAL).
 * Maps via percentage onto the same 0–100 animal scale.
 * @param {number} total
 * @param {number} [max=SCORE_MAX_TOTAL]
 * @returns {string}
 */
export function animalForTotalScore(total, max = SCORE_MAX_TOTAL) {
  const t = Number(total);
  const m = Number(max);
  if (!Number.isFinite(t) || !Number.isFinite(m) || m <= 0) return "🥚";
  return animalForScore((t / m) * 100);
}

/**
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 */
export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
