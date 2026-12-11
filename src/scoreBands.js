/**
 * Answer-age scoring bands — edit err90 / err70 / err20 here.
 *
 * Each band applies to answers whose age falls in [minYa, maxYa).
 * Calendar bounds are resolved with the puzzle's presentYear.
 *
 * err90 / err70 / err20 = absolute error in years that should score 90 / 70 / 20.
 * Between those anchors we PCHIP-spline; past err20 we asymptote toward 1
 * as the guess approaches one step from the timeline's furthest edge
 * (the furthest edge itself is the only score of 0).
 */

/** Universe age ceiling for generated deep bands (years ago). */
export const SCORE_BAND_MAX_YA = 15_000_000_000;

/**
 * Hand-authored bands from recent history through 480–240 kya.
 * Bounds are half-open on answer age: [newer edge → older edge).
 *
 * Bound kinds:
 *   - { kind: "ya", value }           absolute yearsAgo
 *   - { kind: "ce", year }            CE calendar year → ya = presentYear - year
 *   - { kind: "bce", year }           BCE calendar year → ya = presentYear + year - 1
 *
 * The 12,000 BCE → 30 kya band uses 12,000 BCE as its newer edge so bands
 * stay contiguous (the brief 15k–12k BCE gap in the design notes is closed).
 *
 * @type {readonly {
 *   id: string,
 *   label: string,
 *   newer: { kind: string, value?: number, year?: number },
 *   older: { kind: string, value?: number, year?: number },
 *   err90: number,
 *   err70: number,
 *   err20: number,
 * }[]}
 */
export const SCORE_BAND_SEED = Object.freeze([
  {
    id: "post_1700",
    label: "More recent than 1700 CE",
    newer: { kind: "ya", value: 0 },
    older: { kind: "ce", year: 1700 },
    err90: 10,
    err70: 50,
    err20: 150,
  },
  {
    id: "ce_1400_1700",
    label: "1400 CE – 1700 CE",
    newer: { kind: "ce", year: 1700 },
    older: { kind: "ce", year: 1400 },
    err90: 10,
    err70: 100,
    err20: 200,
  },
  {
    id: "bce1_ce1400",
    label: "1 BCE – 1400 CE",
    newer: { kind: "ce", year: 1400 },
    older: { kind: "bce", year: 1 },
    err90: 20,
    err70: 150,
    err20: 600,
  },
  {
    id: "bce_3000_1",
    label: "3000 BCE – 1 BCE",
    newer: { kind: "bce", year: 1 },
    older: { kind: "bce", year: 3000 },
    err90: 30,
    err70: 200,
    err20: 1000,
  },
  {
    id: "bce_6000_3000",
    label: "6000 BCE – 3000 BCE",
    newer: { kind: "bce", year: 3000 },
    older: { kind: "bce", year: 6000 },
    err90: 200,
    err70: 800,
    err20: 2400,
  },
  {
    id: "bce_12000_6000",
    label: "12,000 BCE – 6000 BCE",
    newer: { kind: "bce", year: 6000 },
    older: { kind: "bce", year: 12_000 },
    err90: 500,
    err70: 2000,
    err20: 6000,
  },
  {
    id: "ya_30k_bce12000",
    label: "30,000 ya – 12,000 BCE",
    newer: { kind: "bce", year: 12_000 },
    older: { kind: "ya", value: 30_000 },
    err90: 2000,
    err70: 6000,
    err20: 18_000,
  },
  {
    id: "kya_60_30",
    label: "60–30 kya",
    newer: { kind: "ya", value: 30_000 },
    older: { kind: "ya", value: 60_000 },
    err90: 4000,
    err70: 12_000,
    err20: 36_000,
  },
  {
    id: "kya_120_60",
    label: "120–60 kya",
    newer: { kind: "ya", value: 60_000 },
    older: { kind: "ya", value: 120_000 },
    err90: 10_000,
    err70: 20_000,
    err20: 60_000,
  },
  {
    id: "kya_240_120",
    label: "240–120 kya",
    newer: { kind: "ya", value: 120_000 },
    older: { kind: "ya", value: 240_000 },
    err90: 20_000,
    err70: 50_000,
    err20: 110_000,
  },
  {
    id: "kya_480_240",
    label: "480–240 kya",
    newer: { kind: "ya", value: 240_000 },
    older: { kind: "ya", value: 480_000 },
    err90: 40_000,
    err70: 100_000,
    err20: 220_000,
  },
]);

/**
 * Resolve a band bound to yearsAgo.
 * @param {{ kind: string, value?: number, year?: number }} bound
 * @param {number} presentYear
 * @returns {number}
 */
export function boundToYearsAgo(bound, presentYear) {
  if (!bound || typeof bound !== "object") return 0;
  if (bound.kind === "ya") return Number(bound.value) || 0;
  if (bound.kind === "ce") return presentYear - Number(bound.year);
  if (bound.kind === "bce") return presentYear + Number(bound.year) - 1;
  return 0;
}

/**
 * Double age-range + key points from the last seed band out to SCORE_BAND_MAX_YA.
 * @returns {typeof SCORE_BAND_SEED[number][]}
 */
export function buildDoubledDeepBands() {
  const last = SCORE_BAND_SEED[SCORE_BAND_SEED.length - 1];
  /** @type {typeof SCORE_BAND_SEED[number][]} */
  const out = [];
  let newerYa = last.older.kind === "ya" ? last.older.value : 480_000;
  let olderYa = newerYa * 2;
  let err90 = last.err90 * 2;
  let err70 = last.err70 * 2;
  let err20 = last.err20 * 2;
  let n = 0;

  while (newerYa < SCORE_BAND_MAX_YA) {
    const capOlder = Math.min(olderYa, SCORE_BAND_MAX_YA);
    n += 1;
    const kyaNewer = newerYa >= 1000 ? Math.round(newerYa / 1000) : newerYa;
    const kyaOlder = capOlder >= 1000 ? Math.round(capOlder / 1000) : capOlder;
    out.push({
      id: `deep_${n}_${newerYa}_${capOlder}`,
      label:
        capOlder >= 1_000_000
          ? `${(newerYa / 1e6).toPrecision(3)}–${(capOlder / 1e6).toPrecision(3)} mya`
          : `${kyaNewer}–${kyaOlder} kya`,
      newer: { kind: "ya", value: newerYa },
      older: { kind: "ya", value: capOlder },
      err90,
      err70,
      err20,
    });
    if (capOlder >= SCORE_BAND_MAX_YA) break;
    newerYa = olderYa;
    olderYa = newerYa * 2;
    err90 *= 2;
    err70 *= 2;
    err20 *= 2;
  }
  return out;
}

/**
 * Full editable band list: seed + generated deep doublings.
 * Prefer editing SCORE_BAND_SEED; deep rows follow automatically.
 */
export const SCORE_BANDS = Object.freeze([
  ...SCORE_BAND_SEED,
  ...buildDoubledDeepBands(),
]);

/**
 * Pick the scoring band for an answer age.
 * @param {number} answerYearsAgo
 * @param {number} [presentYear=2026]
 * @returns {{
 *   id: string,
 *   label: string,
 *   err90: number,
 *   err70: number,
 *   err20: number,
 *   minYa: number,
 *   maxYa: number,
 * }}
 */
export function scoreBandForAnswerYearsAgo(
  answerYearsAgo,
  presentYear = 2026
) {
  const ya = Math.max(0, Number(answerYearsAgo) || 0);
  let fallback = null;

  for (const band of SCORE_BANDS) {
    const minYa = boundToYearsAgo(band.newer, presentYear);
    const maxYa = boundToYearsAgo(band.older, presentYear);
    const lo = Math.min(minYa, maxYa);
    const hi = Math.max(minYa, maxYa);
    const resolved = {
      id: band.id,
      label: band.label,
      err90: band.err90,
      err70: band.err70,
      err20: band.err20,
      minYa: lo,
      maxYa: hi,
    };
    fallback = resolved;
    // Half-open [lo, hi) except the oldest band which includes hi.
    const isOldest = hi >= SCORE_BAND_MAX_YA - 0.5;
    if (ya >= lo && (ya < hi || (isOldest && ya <= hi))) {
      return resolved;
    }
  }

  return (
    fallback || {
      id: "fallback",
      label: "Fallback",
      err90: 10,
      err70: 50,
      err20: 150,
      minYa: 0,
      maxYa: SCORE_BAND_MAX_YA,
    }
  );
}
