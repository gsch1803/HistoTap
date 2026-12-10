/**
 * Pure scoring + step selection. No DOM access.
 * SCORE_VERSION lives in config.js.
 */

import {
  DIFFICULTY_MULTIPLIER,
  MODERN_RANGE_START_YEAR,
  modernScoreTune,
  SCORE_SCALES,
  STEP_EXPONENT_OFFSET,
  STEP_YEAR_CUTOFF,
  TILE_GREEN,
  TILE_ORANGE,
  TILE_YELLOW,
} from "./config.js";

/**
 * Pick a scoring scale from the answer's unit / era / age.
 * Modern (≤ ~4000 BCE calendar history) uses the user-confirmed 10y/1000y curve.
 * Deeper eras are provisional placeholders for later tuning.
 *
 * @param {{ unit?: string, era?: string, answerYearsAgo?: number }} ctx
 * @returns {{ linearEnd: number, linearScore: number, logEnd: number, logScore: number, key: string }}
 */
export function scaleForContext(ctx = {}) {
  const unit = ctx.unit;
  const era = ctx.era;
  const ya = ctx.answerYearsAgo ?? 0;

  if (unit === "mya" || unit === "bya" || ya >= 1_000_000) {
    return { ...SCORE_SCALES.deep_mya, key: "deep_mya" };
  }
  if (unit === "kya" || era === "prehistory" || ya >= 10_000) {
    return { ...SCORE_SCALES.deep_kya, key: "deep_kya" };
  }
  if (era === "ancient_early") {
    return { ...SCORE_SCALES.mid, key: "mid" };
  }
  // recent, postclassical_early, ancient_late — live-tunable modern curve
  return { ...modernScoreTune, key: "modern" };
}

/**
 * Score from absolute error in years (not span-relative).
 *
 * Monotone cubic Hermite (PCHIP) through anchors
 * (0,100) → (linearEnd,linearScore) → optional mid → (logEnd,logScore),
 * then exponential asymptotic decay toward 0 past the rightmost point.
 *
 * @param {number} guessYearsAgo
 * @param {number} answerYearsAgo
 * @param {{ unit?: string, era?: string } | number} [ctxOrSpan]
 *   Pass `{ era, unit }` (preferred). A bare number is accepted as legacy
 *   unused span for older call sites and ignored.
 * @returns {number} integer 0–100
 */
export function scoreGuess(guessYearsAgo, answerYearsAgo, ctxOrSpan = {}) {
  const error = Math.abs(guessYearsAgo - answerYearsAgo);
  if (error === 0) return 100;

  const ctx =
    typeof ctxOrSpan === "number"
      ? { answerYearsAgo }
      : { ...ctxOrSpan, answerYearsAgo };
  const scale = scaleForContext(ctx);
  return scoreAbsoluteError(error, scale);
}

/**
 * Score a guess against a point or inclusive yearsAgo window.
 * Any guess inside [lo, hi] is exact (100).
 * @param {number} guessYearsAgo
 * @param {{ lo: number, hi: number }} bounds
 * @param {{ unit?: string, era?: string }} [ctx]
 * @returns {number}
 */
export function scoreGuessBounds(guessYearsAgo, bounds, ctx = {}) {
  const lo = Math.min(bounds.lo, bounds.hi);
  const hi = Math.max(bounds.lo, bounds.hi);
  if (guessYearsAgo >= lo && guessYearsAgo <= hi) return 100;
  const error = guessYearsAgo < lo ? lo - guessYearsAgo : guessYearsAgo - hi;
  const answerYearsAgo = (lo + hi) / 2;
  const scale = scaleForContext({ ...ctx, answerYearsAgo });
  return scoreAbsoluteError(error, scale);
}

/**
 * Build sorted unique (errorYears, score) anchors from a scale object.
 * @param {{
 *   linearEnd: number,
 *   linearScore: number,
 *   midEnd?: number,
 *   midScore?: number,
 *   logEnd: number,
 *   logScore: number
 * }} scale
 * @returns {number[][]}
 */
export function scoreAnchors(scale) {
  const pts = [[0, 100]];
  const push = (x, y) => {
    if (!(x > pts[pts.length - 1][0])) return;
    pts.push([x, y]);
  };
  push(scale.linearEnd, scale.linearScore);
  if (scale.midEnd != null && scale.midScore != null) {
    push(scale.midEnd, scale.midScore);
  }
  push(scale.logEnd, scale.logScore);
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
 * Continuous score before rounding (for charts / asymptote).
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

  if (errorYears >= xs[last]) {
    const xE = xs[last];
    const yE = ys[last];
    const dE = slopes[last];
    if (!(yE > 0)) return 0;
    // Exponential → 0. Cap the rate so a steep final spline segment
    // doesn't nuke the score immediately past the rightmost anchor
    // (characteristic length ≥ xE ⇒ about 1/e by 2·xE).
    const kRaw = dE < 0 ? dE / yE : -1 / xE;
    const k = Math.max(kRaw, -1 / xE);
    return yE * Math.exp(k * (errorYears - xE));
  }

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

/**
 * @param {number} errorYears
 * @param {{
 *   linearEnd: number,
 *   linearScore: number,
 *   midEnd?: number,
 *   midScore?: number,
 *   logEnd: number,
 *   logScore: number
 * }} scale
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
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 */
export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
