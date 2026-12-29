/**
 * Shared title/date/era normalization for gold import, declined events,
 * generator-context, and ingest near-duplicate checks.
 */

import { ERA_KEYS } from "./promptQueueCore.js";
import { parseDateLabelToAnswer } from "./committedSchedule.js";

const REF_YEAR = 2026;

/** Stopwords + generic history words stripped before token overlap. */
export const TITLE_STOPWORDS = new Set(
  [
    "a",
    "an",
    "the",
    "of",
    "in",
    "on",
    "at",
    "to",
    "for",
    "and",
    "or",
    "from",
    "by",
    "with",
    "as",
    "into",
    "over",
    "after",
    "before",
    "during",
    "between",
    "first",
    "second",
    "third",
    "battle",
    "war",
    "founding",
    "foundation",
    "invention",
    "invented",
    "discovery",
    "discovered",
    "introduction",
    "introduced",
    "domesticated",
    "domestication",
    "fertile",
    "crescent",
    "wild",
    "beginning",
    "began",
    "start",
    "started",
    "end",
    "ended",
    "when",
    "did",
    "was",
    "were",
    "is",
    "are",
    "be",
    "been",
    "being",
    "that",
    "which",
    "who",
    "whom",
    "whose",
    "this",
    "these",
    "those",
    "its",
    "their",
    "his",
    "her",
    "our",
    "your",
  ].map((w) => w.toLowerCase())
);

/**
 * @param {string} raw
 */
export function normalizeTitle(raw) {
  return String(raw || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Content tokens for overlap (stopwords + generics removed).
 * @param {string} raw
 * @returns {string[]}
 */
export function titleTokens(raw) {
  const norm = normalizeTitle(raw);
  if (!norm) return [];
  return norm.split(" ").filter((t) => t.length > 1 && !TITLE_STOPWORDS.has(t));
}

/**
 * Stable key: normalized title + normalized date label.
 * @param {string} title
 * @param {string} dateLabel
 */
export function normalizedEventKey(title, dateLabel) {
  const t = normalizeTitle(title);
  const d = normalizeTitle(String(dateLabel || "").replace(/,/g, ""));
  return `${t}|${d}`;
}

/**
 * @param {{ amount: number, unit: string }} answer
 * @param {number} [presentYear]
 */
export function answerToYearsAgo(answer, presentYear = REF_YEAR) {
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
      return presentYear;
  }
}

/**
 * Queue era buckets used by the prompt-queue batch / dual quotas.
 * Heuristic aligned to data/prompt-queue-batch.json date/era pairs:
 *   deep_time  — mya / bya / ≥ 1e6 ya
 *   prehistory — older than ~2000 BCE (and not deep time)
 *   ancient    — ~2000 BCE through ~500 CE
 *   more_recent — after ~500 CE
 * @param {string} dateLabel
 * @returns {{ era: string | null, uncertain: boolean, yearsAgo: number | null }}
 */
export function queueEraFromDateLabel(dateLabel) {
  const answer = parseDateLabelToAnswer(dateLabel);
  if (!answer) return { era: null, uncertain: true, yearsAgo: null };
  const y = answerToYearsAgo(answer);
  const unit = String(answer.unit || "").toLowerCase();
  if (unit === "mya" || unit === "bya" || y >= 1e6) {
    return { era: "deep_time", uncertain: false, yearsAgo: y };
  }
  const bce2000 = answerToYearsAgo({ amount: 2000, unit: "BCE" });
  const ce500 = answerToYearsAgo({ amount: 500, unit: "CE" });
  if (y > bce2000) {
    // Near the prehistory/ancient seam (~2500–2000 BCE) mark uncertain.
    const bce2500 = answerToYearsAgo({ amount: 2500, unit: "BCE" });
    const uncertain = y <= bce2500;
    return { era: "prehistory", uncertain, yearsAgo: y };
  }
  if (y > ce500) {
    const ce1 = answerToYearsAgo({ amount: 1, unit: "CE" });
    const uncertain = y <= ce1 + 500; // early CE / late antiquity fuzz
    return { era: "ancient", uncertain: Boolean(uncertain && y < ce500 + 200), yearsAgo: y };
  }
  return { era: "more_recent", uncertain: false, yearsAgo: y };
}

/**
 * @param {string} era
 */
export function isQueueEra(era) {
  return ERA_KEYS.includes(String(era || ""));
}

/**
 * Short title from a gold mold id (`n29_gutenberg` → `Gutenberg`).
 * @param {string} id
 */
export function titleFromGoldId(id) {
  const raw = String(id || "");
  const stripped = raw
    .replace(/^(locked_|n\d+r?_|dual\d*r?\d*_)/i, "")
    .replace(/_/g, " ")
    .trim();
  if (!stripped) return raw;
  return stripped.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Prefer an event title; fall back to prompt subject.
 * @param {{ title?: string, event?: string, prompt?: string, id?: string }} row
 */
export function displayTitle(row) {
  const t = String(row.title || row.event || "").trim();
  if (t) return t;
  const prompt = String(row.prompt || "").trim();
  if (prompt) {
    const m = prompt.match(
      /^When (?:did|was|were|does|is|are)\s+(.+?)(?:\?|$)/i
    );
    if (m) {
      let s = m[1].trim();
      // Truncate at first comma for long gold prompts.
      if (s.length > 80) s = s.slice(0, 80).replace(/\s+\S*$/, "");
      return s.charAt(0).toUpperCase() + s.slice(1);
    }
  }
  if (row.id) return titleFromGoldId(String(row.id));
  return "Untitled";
}

/**
 * Years-ago midpoint for date proximity (null if unparseable).
 * @param {string} dateLabel
 */
export function yearsAgoFromLabel(dateLabel) {
  const answer = parseDateLabelToAnswer(dateLabel);
  if (!answer) return null;
  return answerToYearsAgo(answer);
}
