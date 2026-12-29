/**
 * Cheap deterministic near-duplicate guard for prompt-queue ingest.
 *
 * Signals (any strong combination → hold):
 *  1. Token overlap (Jaccard / overlap coeff) after stopword+generic stripping
 *  2. Shared key proper nouns (capitalized tokens from raw titles, length≥4)
 *  3. Date proximity (same/close year for recent; order-of-magnitude overlap for deep time)
 *
 * Thresholds (documented for the PR report):
 *  - TOKEN_OVERLAP_MIN = 0.45  (intersection / min(|A|,|B|))
 *  - TOKEN_JACCARD_MIN = 0.35
 *  - RECENT_YEAR_DELTA_MAX = 5 (CE/BCE point years)
 *  - DEEP_TIME_RATIO_MAX = 1.5 (yearsAgo within factor 1.5)
 *  - Require (token strong OR shared proper noun) AND date proximity when both have dates;
 *    if either date is missing, require stronger token overlap (≥0.55) or proper noun + overlap≥0.35.
 */

import {
  titleTokens,
  normalizeTitle,
  yearsAgoFromLabel,
  displayTitle,
  TITLE_STOPWORDS,
} from "./eventNormalize.js";

export const TOKEN_OVERLAP_MIN = 0.45;
export const TOKEN_JACCARD_MIN = 0.35;
export const TOKEN_OVERLAP_STRONG = 0.55;
export const RECENT_YEAR_DELTA_MAX = 5;
export const DEEP_TIME_RATIO_MAX = 1.5;
export const DEEP_TIME_YEARS = 1e6;

/** Geographic / template words that look like proper nouns but collide across unrelated events. */
export const WEAK_PROPER_NOUNS = new Set(
  [
    "fertile",
    "crescent",
    "china",
    "guinea",
    "mesoamerica",
    "america",
    "africa",
    "asia",
    "europe",
    "india",
    "mediterranean",
    "valley",
    "earth",
    "world",
    "ocean",
    "roman",
    "empire",
    "egypt",
    "greece",
    "persia",
  ].map((w) => w.toLowerCase())
);

/**
 * @param {string[]} a
 * @param {string[]} b
 */
export function tokenOverlapStats(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) {
    return { intersection: 0, union: A.size + B.size, overlap: 0, jaccard: 0 };
  }
  let intersection = 0;
  for (const t of A) if (B.has(t)) intersection += 1;
  const union = A.size + B.size - intersection;
  const overlap = intersection / Math.min(A.size, B.size);
  const jaccard = union ? intersection / union : 0;
  return { intersection, union, overlap, jaccard };
}

/**
 * Proper-noun-ish tokens from the original title/prompt (capitalized words).
 * @param {string} raw
 * @returns {string[]}
 */
export function properNounTokens(raw) {
  const s = String(raw || "");
  const found = s.match(/\b[A-Z][a-zA-Z]{3,}\b/g) || [];
  /** @type {Set<string>} */
  const out = new Set();
  for (const w of found) {
    const n = normalizeTitle(w);
    if (!n || n.length < 4) continue;
    if (TITLE_STOPWORDS.has(n)) continue;
    if (WEAK_PROPER_NOUNS.has(n)) continue;
    out.add(n);
  }
  return [...out];
}

/**
 * @param {number | null} yaA
 * @param {number | null} yaB
 */
export function datesAreProximate(yaA, yaB) {
  if (yaA == null || yaB == null) return null;
  const a = Number(yaA);
  const b = Number(yaB);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const max = Math.max(Math.abs(a), Math.abs(b), 1);
  const min = Math.min(Math.abs(a), Math.abs(b), 1);
  if (max >= DEEP_TIME_YEARS) {
    return max / min <= DEEP_TIME_RATIO_MAX;
  }
  const delta = Math.abs(a - b);
  // Recent CE-ish (within last ~1200 years): allow ±5 calendar years.
  if (max <= 1200) {
    return delta <= RECENT_YEAR_DELTA_MAX;
  }
  // Ancient / late prehistory point years: require the same year.
  // (Thermopylae 480 BCE vs Plataea 479 BCE must not count as proximate.)
  if (max < 15000) {
    return delta === 0;
  }
  // Deep prehistory: allow ~5% relative or 200 years.
  return delta <= Math.max(200, max * 0.05);
}

/**
 * @param {{
 *   id?: string,
 *   title?: string,
 *   event?: string,
 *   prompt?: string,
 *   date?: string,
 *   date_label?: string,
 * }} candidate
 * @param {{
 *   id?: string,
 *   title?: string,
 *   event?: string,
 *   prompt?: string,
 *   date?: string,
 *   date_label?: string,
 *   status?: string,
 *   normalizedKey?: string,
 * }} existing
 */
export function scoreNearDuplicate(candidate, existing) {
  const candTitle = displayTitle(candidate);
  const existTitle = displayTitle(existing);
  const candPrompt = String(candidate.prompt || "");
  const existPrompt = String(existing.prompt || "");
  const candBlob = `${candTitle} ${candPrompt}`;
  const existBlob = `${existTitle} ${existPrompt}`;

  const tok = tokenOverlapStats(titleTokens(candBlob), titleTokens(existBlob));
  const candProper = properNounTokens(`${candidate.event || ""} ${candTitle} ${candPrompt}`);
  const existProper = properNounTokens(
    `${existing.event || ""} ${existTitle} ${existPrompt}`
  );
  const sharedProper = candProper.filter((p) => existProper.includes(p));

  const yaA = yearsAgoFromLabel(
    String(candidate.date || candidate.date_label || "")
  );
  const yaB = yearsAgoFromLabel(
    String(existing.date || existing.date_label || "")
  );
  const dateProx = datesAreProximate(yaA, yaB);

  const tokenStrong =
    tok.overlap >= TOKEN_OVERLAP_MIN || tok.jaccard >= TOKEN_JACCARD_MIN;
  const tokenVeryStrong = tok.overlap >= TOKEN_OVERLAP_STRONG;
  const hasProper = sharedProper.length > 0;

  let isNear = false;
  /** @type {string[]} */
  const reasons = [];

  if (dateProx === true) {
    if (hasProper && (tokenStrong || tok.overlap >= 0.3)) {
      isNear = true;
      reasons.push(
        `shared proper noun (${sharedProper.slice(0, 3).join(", ")}) + close date`
      );
    } else if (tokenStrong) {
      isNear = true;
      reasons.push(
        `token overlap ${tok.overlap.toFixed(2)} / jaccard ${tok.jaccard.toFixed(2)} + close date`
      );
    }
  } else if (dateProx === null) {
    // Missing date(s): need stronger textual evidence.
    if (hasProper && tok.overlap >= 0.35) {
      isNear = true;
      reasons.push(
        `shared proper noun (${sharedProper.slice(0, 3).join(", ")}) without reliable dates`
      );
    } else if (tokenVeryStrong) {
      isNear = true;
      reasons.push(
        `strong token overlap ${tok.overlap.toFixed(2)} without reliable dates`
      );
    }
  } else if (dateProx === false) {
    // Dates disagree — only flag if titles are nearly identical.
    if (tok.overlap >= 0.75 && hasProper) {
      isNear = true;
      reasons.push(
        `very high title overlap despite distant dates (review manually)`
      );
    }
  }

  // Exact normalized title match (ignoring generics) is always near if dates ok/missing.
  if (
    !isNear &&
    normalizeTitle(candTitle) &&
    normalizeTitle(candTitle) === normalizeTitle(existTitle) &&
    dateProx !== false
  ) {
    isNear = true;
    reasons.push("same normalized title");
  }

  return {
    isNear,
    reason: reasons.join("; ") || "not a near-duplicate",
    tokenOverlap: tok.overlap,
    tokenJaccard: tok.jaccard,
    sharedProperNouns: sharedProper,
    dateProximate: dateProx,
  };
}

/**
 * @param {object} candidate
 * @param {object[]} corpus
 * @param {{ allowIds?: Set<string>, selfId?: string }} [opts]
 * @returns {{ match: object, score: ReturnType<typeof scoreNearDuplicate> } | null}
 */
export function findNearDuplicate(candidate, corpus, opts = {}) {
  const allow = opts.allowIds || new Set();
  const selfId = String(opts.selfId || candidate.id || "").trim();
  let best = null;
  for (const existing of corpus || []) {
    const eid = String(existing.id || existing.event_id || "").trim();
    if (!eid) continue;
    if (selfId && eid === selfId) continue;
    if (allow.has(eid)) continue;
    // Rework may match its own original id (already skipped via selfId).
    const score = scoreNearDuplicate(candidate, existing);
    if (!score.isNear) continue;
    if (
      !best ||
      score.tokenOverlap > best.score.tokenOverlap ||
      score.sharedProperNouns.length > best.score.sharedProperNouns.length
    ) {
      best = { match: existing, score };
    }
  }
  return best;
}
