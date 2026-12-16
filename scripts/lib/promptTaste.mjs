/**
 * Prompt-taste pack helpers for HistoTap event → prompt generation.
 * Token-efficient: load data/generator/prompt-taste-pack.json, not chat history.
 * Shares data/generator/ with the companion event generator (taste-pack.json).
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(__dirname, "../..");
export const DEFAULT_PACK_PATH = join(
  ROOT,
  "data/generator/prompt-taste-pack.json"
);

/** @typedef {{ title?: string, event?: string, year?: number|string, yearEnd?: number|string, yearRange?: string, notes?: string, significance?: string, type?: string, frame?: string, id?: string }} EventInput */

/**
 * @param {string} [packPath]
 */
export function loadPromptTastePack(packPath = DEFAULT_PACK_PATH) {
  const raw = readFileSync(packPath, "utf8");
  const pack = JSON.parse(raw);
  if (!pack || pack.id !== "prompt-taste-pack") {
    throw new Error(`Invalid prompt taste pack at ${packPath}`);
  }
  return pack;
}

/**
 * Normalize CLI / JSON event objects into a common shape.
 * @param {Record<string, unknown>} input
 * @returns {EventInput}
 */
export function normalizeEventInput(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Event input must be an object");
  }
  const title =
    str(input.title) ||
    str(input.event) ||
    str(input.name) ||
    str(input.promptTitle);
  if (!title) {
    throw new Error("Event needs title/event/name");
  }
  const year =
    input.year ??
    input.when ??
    (input.answer && typeof input.answer === "object"
      ? /** @type {Record<string, unknown>} */ (input.answer).year
      : undefined);
  const yearEnd = input.yearEnd ?? input.year_end ?? input.endYear;
  const yearRange = str(input.yearRange) || str(input.range) || str(input.whenLabel);
  const notes =
    str(input.notes) ||
    str(input.significance) ||
    str(input.hint) ||
    str(input.context);
  return {
    id: str(input.id) || undefined,
    title,
    event: title,
    year: year == null || year === "" ? undefined : year,
    yearEnd: yearEnd == null || yearEnd === "" ? undefined : yearEnd,
    yearRange: yearRange || undefined,
    notes: notes || undefined,
    significance: str(input.significance) || undefined,
    type: str(input.type) || undefined,
    frame: str(input.frame) || undefined,
  };
}

function str(v) {
  if (v == null) return "";
  return String(v).trim();
}

/**
 * Infer framing category from title/notes/type using pack categoryHints.
 * @param {EventInput} event
 * @param {object} pack
 */
export function inferFrame(event, pack) {
  if (event.frame) return event.frame;
  if (event.type) {
    const t = event.type.toLowerCase();
    if (t.includes("natural")) return "natural_history";
    if (t.includes("science") || t.includes("tech")) return "science";
    if (t.includes("war")) return "battle";
    if (t.includes("religion") || t.includes("law")) return "law_creed";
  }
  const blob = `${event.title || ""} ${event.notes || ""} ${event.significance || ""}`.toLowerCase();
  const hints = pack.categoryHints || {};
  let best = "general";
  let bestScore = 0;
  for (const [cat, needles] of Object.entries(hints)) {
    let score = 0;
    for (const n of needles) {
      if (blob.includes(String(n).toLowerCase())) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }
  return best;
}

/**
 * Build a compact LLM / human instruction from the pack + one event.
 * Designed to stay token-light versus dumping checklist chat history.
 * @param {object} pack
 * @param {EventInput} event
 */
export function buildGenerationBrief(pack, event) {
  const frame = inferFrame(event, pack);
  const framingNotes = pack.framing?.[frame] || pack.framing?.[mapFrame(frame)] || [];
  const locked = (pack.lockedExemplars || [])
    .map((e) => `- ${e.prompt}`)
    .join("\n");
  const molds = (pack.moldExemplars || [])
    .slice(0, 6)
    .map((e) => `- ${e.prompt}`)
    .join("\n");
  const bans = (pack.hardBans || []).map((b) => `- ${b.rule}`).join("\n");
  const styles = (pack.styleRules || []).map((s) => `- ${s.rule}`).join("\n");

  const whenLine = formatWhen(event);

  return [
    pack.compactSystemBrief || pack.northStar,
    "",
    "Hard bans:",
    bans,
    "",
    "Style:",
    styles,
    "",
    framingNotes.length ? `Framing (${frame}):` : null,
    framingNotes.length ? framingNotes.map((r) => `- ${r}`).join("\n") : null,
    "",
    "Locked molds (imitate structure; do not near-dupe):",
    locked,
    "",
    "More molds:",
    molds,
    "",
    "Event to prompt:",
    `- Title: ${event.title}`,
    whenLine ? `- When (metadata only; do not put the answer year in the prompt unless essential to identify the event): ${whenLine}` : null,
    event.notes ? `- Notes: ${event.notes}` : null,
    event.significance && event.significance !== event.notes
      ? `- Significance: ${event.significance}`
      : null,
    event.type ? `- Type: ${event.type}` : null,
    `- Inferred frame: ${frame}`,
    "",
    "Write one HistoTap player prompt for this event.",
  ]
    .filter((line) => line != null)
    .join("\n");
}

function mapFrame(frame) {
  if (frame === "domestication") return "domestication";
  if (frame === "invention") return "invention";
  if (frame === "extinction" || frame === "natural_history") return "natural_history";
  if (frame === "science") return "science";
  if (frame === "battle" || frame === "law_creed") return "power_law_battle";
  return null;
}

function formatWhen(event) {
  if (event.yearRange) return String(event.yearRange);
  if (event.year != null && event.yearEnd != null) {
    return `${event.year}–${event.yearEnd}`;
  }
  if (event.year != null) return String(event.year);
  return "";
}

/**
 * Deterministic draft prompt when no LLM is available.
 * Uses title + notes + framing heuristics; still runs through lintPrompt.
 * Prefer --llm for final copy; local mode is a taste-shaped scaffold.
 * @param {EventInput} event
 * @param {object} pack
 */
export function draftPromptLocally(event, pack) {
  const frame = inferFrame(event, pack);
  const title = cleanTitle(event.title);
  const notes = normalizeNotes(event.notes || event.significance || "");
  const flags = [`frame:${frame}`, "generator:local"];

  let prompt;

  // Titles that already read as a dated action ("X publishes Y", "X reaches Y")
  const action = matchActionTitle(title);
  if (action) {
    const named = promoteFullName(action.subject, notes);
    const sig = significanceClause(named.remainingNotes, {
      dropEchoes: [action.subject, named.subject, action.object],
    });
    prompt = sig
      ? `When did ${named.subject} ${action.verb} ${action.object}, ${sig}?`
      : `When did ${named.subject} ${action.verb} ${action.object}?`;
    flags.push("framing:action_title");
  } else if (frame === "domestication") {
    const clause = notes ? `, ${stripLeadingWhen(notes)}` : "";
    prompt = `When were ${pluralish(title)} first domesticated${clause}?`;
    flags.push("framing:domestication_first");
  } else if (frame === "invention") {
    const place = extractPlaceHint(notes);
    const sig = significanceClause(notes, { dropPlace: place });
    const inventedBit = place ? ` invented ${place}` : " invented";
    prompt = sig
      ? `When was ${article(title)}${inventedBit}, ${sig}?`
      : `When was ${article(title)}${inventedBit}?`;
    flags.push(place ? "framing:invention_place" : "framing:invention");
  } else if (frame === "extinction") {
    if (notes && /\d+%|~|percent|species|wipe/.test(notes.toLowerCase())) {
      prompt = `When ${stripLeadingWhen(notes)}?`;
      flags.push("framing:extinction_from_notes");
    } else {
      prompt = `When did ${title} wipe out large shares of life on Earth?`;
      flags.push("framing:extinction_generic");
    }
  } else if (frame === "ancestor") {
    const sig = significanceClause(notes) || "a human ancestor";
    prompt = `When did ${title}, ${sig}?`;
    flags.push("framing:human_ancestors");
  } else if (frame === "science" && notes) {
    const sig = significanceClause(notes);
    prompt = sig
      ? `When did ${title}, ${sig}?`
      : `When did ${title}?`;
    flags.push("framing:science_significance");
  } else if (notes) {
    const needsClarify =
      title.split(/\s+/).length <= 4 || /[A-Z]{2,}|\b(PETM|GOE|LGM)\b/.test(title);
    const sig = significanceClause(notes);
    if (needsClarify && sig) {
      prompt = `When did ${title}, ${sig}?`;
      flags.push("framing:clarify_significance");
    } else {
      prompt = `When did ${title}?`;
      flags.push("framing:direct");
    }
  } else {
    prompt = `When did ${title}?`;
    flags.push("framing:direct");
  }

  prompt = polishDraft(prompt);
  const linted = lintPrompt(prompt, pack, { answerYear: event.year });
  return {
    prompt: linted.prompt,
    flags: [...flags, ...linted.flags],
    frame,
    generator: "local",
  };
}

function normalizeNotes(notes) {
  return String(notes || "")
    .replace(/[—–]/g, ", ")
    .replace(/;/g, ",")
    .replace(/\s+/g, " ")
    .trim();
}

/** @returns {{ subject: string, verb: string, object: string } | null} */
function matchActionTitle(title) {
  const m = String(title).match(
    /^(.+?)\s+(publishes|published|invents|invented|reaches|reached|opens|opened|defeats|defeated|founds|founded|unifies|unified|lands|landed|sends|sent|demonstrates|demonstrated|patents|patented)\s+(.+)$/i
  );
  if (!m) return null;
  const verbMap = {
    publishes: "publish",
    published: "publish",
    invents: "invent",
    invented: "invent",
    reaches: "reach",
    reached: "reach",
    opens: "open",
    opened: "open",
    defeats: "defeat",
    defeated: "defeat",
    founds: "found",
    founded: "found",
    unifies: "unify",
    unified: "unify",
    lands: "land",
    landed: "land",
    sends: "send",
    sent: "send",
    demonstrates: "demonstrate",
    demonstrated: "demonstrate",
    patents: "patent",
    patented: "patent",
  };
  const raw = m[2].toLowerCase();
  return {
    subject: m[1].trim(),
    verb: verbMap[raw] || raw.replace(/s$/, ""),
    object: m[3].trim(),
  };
}

/**
 * If notes lead with a full name whose surname matches subject, promote it.
 * @param {string} subject
 * @param {string} notes
 */
function promoteFullName(subject, notes) {
  if (!notes) return { subject, remainingNotes: "" };
  const m = notes.match(
    /^([A-Z][a-z]+(?:\s+[A-Z][a-z.'-]+){1,3})(?:,\s*|\s+)/
  );
  if (m) {
    const full = m[1].trim();
    const parts = full.split(/\s+/);
    const surname = parts[parts.length - 1];
    if (surname.toLowerCase() === subject.toLowerCase() || full.toLowerCase().endsWith(subject.toLowerCase())) {
      return {
        subject: full,
        remainingNotes: notes.slice(m[0].length).replace(/^[,\s]+/, "").trim(),
      };
    }
  }
  return { subject, remainingNotes: notes };
}

/**
 * Turn freeform notes into a short consequence / clarify clause.
 * @param {string} notes
 * @param {{ dropPlace?: string, dropEchoes?: string[] }} [opts]
 */
function significanceClause(notes, opts = {}) {
  if (!notes) return "";
  let rest = stripLeadingWhen(notes);
  if (opts.dropPlace) {
    rest = rest.replace(opts.dropPlace, "").replace(/^[,\s]+|[,\s]+$/g, "");
  }
  // Drop redundant "invented …" when we already say invented in the stem
  rest = rest.replace(/^(?:was\s+)?invented\s+/i, "");
  rest = rest.replace(/\binvented\b,?\s*/gi, "");
  for (const echo of opts.dropEchoes || []) {
    if (!echo) continue;
    const re = new RegExp(
      `\\b${escapeRegExp(echo)}\\b[,:]?\\s*`,
      "ig"
    );
    rest = rest.replace(re, "");
  }
  rest = rest.replace(/^[,\s]+|[,\s]+$/g, "").replace(/\s+/g, " ").trim();
  if (!rest || rest.length < 8) return "";
  // Drop notes that mostly repeat words already in the title/object
  const echoes = (opts.dropEchoes || [])
    .join(" ")
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 3);
  if (echoes.length) {
    const noteWords = rest.toLowerCase().split(/\W+/).filter(Boolean);
    const overlap = noteWords.filter((w) => echoes.includes(w)).length;
    if (noteWords.length && overlap / noteWords.length >= 0.6) {
      return "";
    }
  }
  if (rest.length > 110) {
    const first = rest.split(/,(?![^()]*\))/)[0].trim();
    rest = first.length >= 8 ? first : rest.slice(0, 110).trim();
  }
  return rest.replace(/\?+$/, "");
}

function cleanTitle(title) {
  return String(title || "")
    .replace(/^the\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function pluralish(title) {
  const t = cleanTitle(title).toLowerCase();
  if (/\b(chicken|dog|horse|cattle|sheep|goat|pig)s?\b/.test(t)) {
    if (t.endsWith("s")) return t;
    if (t === "cattle") return "cattle";
    return `${t}s`;
  }
  return cleanTitle(title);
}

function article(title) {
  const t = cleanTitle(title);
  if (/^(a|an|the)\s/i.test(t)) return t;
  // Proper nouns / named inventions often drop article
  if (/^[A-Z]/.test(title) && /\b(Code|Empire|War|Battle|Event)\b/.test(title)) {
    return `the ${t}`;
  }
  if (/^[A-Z][a-z]+(?:\s[A-Z][a-z]+)+$/.test(title)) return t; // multi proper
  // Common countable inventions read better with "the"
  if (/^(transistor|wheel|plow|compass|astrolabe|telephone|battery|lightbulb|printing press)\b/i.test(t)) {
    return `the ${t}`;
  }
  const first = t[0]?.toLowerCase() || "a";
  return `${"aeiou".includes(first) ? "an" : "a"} ${t}`;
}

function stripLeadingWhen(notes) {
  return String(notes)
    .replace(/^when\s+/i, "")
    .replace(/\?+$/, "")
    .trim();
}

function extractPlaceHint(notes) {
  if (!notes) return "";
  if (/earlier|elsewhere|before/.test(notes.toLowerCase())) return "";
  const m = notes.match(
    /\b(?:in|on|at|from)\s+(?:the\s+)?([A-Z][A-Za-z0-9]*(?:\s+[A-Z][A-Za-z0-9]*){0,3}|China|India|Paris|Mesopotamia|Egypt|Africa|Europe|Asia|Australia|Ethiopia|Andes|Fertile Crescent|Eurasian steppe|Near East|Southeast Asia|Bell Labs)/
  );
  if (!m) return "";
  return m[0].trim();
}

function polishDraft(prompt) {
  let p = prompt.replace(/\s+/g, " ").trim();
  p = p.replace(/\s+\?/g, "?");
  p = p.replace(/,\s*,/g, ",");
  p = p.replace(/\?\?+/g, "?");
  if (!p.endsWith("?")) p += "?";
  // Capitalize When
  p = p.replace(/^when\b/i, "When");
  return p;
}

/**
 * Lint / lightly auto-fix a prompt against pack hard bans.
 * @param {string} prompt
 * @param {object} pack
 * @param {{ answerYear?: number|string }} [opts]
 */
export function lintPrompt(prompt, pack, opts = {}) {
  let text = String(prompt || "").trim();
  /** @type {string[]} */
  const flags = [];

  // Em dashes / en dashes → comma
  if (/[—–]/.test(text)) {
    text = text.replace(/\s*[—–]\s*/g, ", ");
    flags.push("fixed:em_dash");
  }

  // first invented → invented
  if (/\bfirst invented\b/i.test(text)) {
    text = text.replace(/\bfirst invented\b/gi, "invented");
    flags.push("fixed:first_invented");
  }

  // clearly → drop
  if (/\bclearly\b/i.test(text)) {
    text = text.replace(/\bclearly\s+/gi, "");
    flags.push("fixed:weasel_clearly");
  }

  // about N → ~N
  if (/\babout\s+(\d)/i.test(text)) {
    text = text.replace(/\babout\s+(\d)/gi, "~$1");
    flags.push("fixed:about_quantity");
  }

  // tuber jargon warning (no auto rewrite without crop context)
  if (/\btuber\b/i.test(text)) {
    flags.push("warn:tuber_jargon");
  }

  // date-compare
  if (/\b(centuries|decades|years)\s+before\b/i.test(text) || /\blong before\b/i.test(text)) {
    flags.push("warn:date_compare");
  }

  // filler tail
  if (/,\s*as the earliest\b/i.test(text)) {
    flags.push("warn:filler_as_the_earliest");
  }

  // answer year leaked into prompt
  if (opts.answerYear != null && String(opts.answerYear).trim() !== "") {
    const y = String(opts.answerYear).replace(/[^\d-]/g, "");
    if (y && new RegExp(`\\b${escapeRegExp(y)}\\b`).test(text)) {
      flags.push("warn:year_in_prompt");
    }
  }

  // generic year patterns (soft warn)
  const lint = pack.lint || {};
  if (lint.yearInPrompt?.pattern) {
    try {
      const re = new RegExp(lint.yearInPrompt.pattern, "i");
      if (re.test(text) && !flags.includes("warn:year_in_prompt")) {
        flags.push("warn:year_in_prompt");
      }
    } catch {
      /* ignore bad pattern */
    }
  }

  text = polishDraft(text);
  return { prompt: text, flags };
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Generate a prompt for one event.
 * @param {EventInput|Record<string, unknown>} eventInput
 * @param {{ pack?: object, packPath?: string, llm?: boolean, llmFn?: Function }} [options]
 */
export async function generatePromptForEvent(eventInput, options = {}) {
  const pack = options.pack || loadPromptTastePack(options.packPath);
  const event = normalizeEventInput(eventInput);

  let result;
  if (options.llm && typeof options.llmFn === "function") {
    const brief = buildGenerationBrief(pack, event);
    const raw = await options.llmFn(brief, event, pack);
    const linted = lintPrompt(String(raw || ""), pack, { answerYear: event.year });
    result = {
      prompt: linted.prompt,
      flags: [`generator:llm`, `frame:${inferFrame(event, pack)}`, ...linted.flags],
      frame: inferFrame(event, pack),
      generator: "llm",
      brief,
    };
  } else {
    result = draftPromptLocally(event, pack);
  }

  return {
    prompt: result.prompt,
    event: {
      id: event.id,
      title: event.title,
      year: event.year,
      yearEnd: event.yearEnd,
      yearRange: event.yearRange,
    },
    flags: result.flags,
    frame: result.frame,
    generator: result.generator,
    brief: result.brief,
    pack: { id: pack.id, version: pack.version },
  };
}
