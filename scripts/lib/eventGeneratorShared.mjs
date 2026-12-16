/**
 * Shared helpers for HistoTap taste-fit event generation.
 * Pure Node ESM — no DOM.
 */

import fs from "node:fs";
import path from "node:path";

export const ERA_KEYS = ["deep_time", "prehistory", "ancient", "more_recent"];

export const DEFAULT_ERA_QUOTAS = {
  deep_time: 0.2,
  prehistory: 0.2,
  ancient: 0.2,
  more_recent: 0.4,
};

export const ERA_LABEL_TO_KEY = {
  "deep time": "deep_time",
  deep_time: "deep_time",
  prehistory: "prehistory",
  ancient: "ancient",
  "more recent": "more_recent",
  more_recent: "more_recent",
  recent: "more_recent",
};

/** Normalize titles/ids for novelty matching. */
export function normalizeKey(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[—–−]/g, "-")
    .replace(/[''`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Strip markdown emphasis / parenthetical notes from category labels. */
export function cleanLabel(s) {
  return String(s || "")
    .replace(/\*+[^*]*\*+/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Largest-remainder allocation so counts sum to n and respect ~quotas.
 * @param {number} n
 * @param {Record<string, number>} quotas
 * @returns {Record<string, number>}
 */
export function allocateEraCounts(n, quotas = DEFAULT_ERA_QUOTAS) {
  const keys = ERA_KEYS.filter((k) => quotas[k] != null);
  const raw = keys.map((k) => ({ key: k, exact: n * quotas[k] }));
  const floors = raw.map((r) => ({
    key: r.key,
    count: Math.floor(r.exact),
    frac: r.exact - Math.floor(r.exact),
  }));
  let assigned = floors.reduce((s, r) => s + r.count, 0);
  let left = n - assigned;
  floors.sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < floors.length && left > 0; i++) {
    floors[i].count += 1;
    left -= 1;
  }
  const out = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  for (const r of floors) out[r.key] = r.count;
  return out;
}

export function eraKeyFromLabel(label) {
  const k = ERA_LABEL_TO_KEY[String(label || "").trim().toLowerCase()];
  return k || null;
}

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

export function writeText(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text.endsWith("\n") ? text : text + "\n", "utf8");
}

/**
 * Build a compact SeenIndex lookup from seen-events.json shape.
 * @param {{ events?: object[], titles?: string[], ids?: string[] }} seen
 */
export function buildSeenLookup(seen) {
  const ids = new Set();
  const titles = new Set();
  const aliases = new Set();

  for (const id of seen.ids || []) {
    const n = normalizeKey(id);
    if (n) ids.add(n);
  }
  for (const t of seen.titles || []) {
    const n = normalizeKey(t);
    if (n) titles.add(n);
  }
  for (const e of seen.events || []) {
    if (e.id) ids.add(normalizeKey(e.id));
    if (e.title) titles.add(normalizeKey(e.title));
    for (const a of e.aliases || []) {
      const n = normalizeKey(a);
      if (n) aliases.add(n);
    }
  }
  return { ids, titles, aliases };
}

/**
 * @param {{ id?: string, title?: string, aliases?: string[], prompt?: string }} cand
 * @param {{ ids: Set<string>, titles: Set<string>, aliases: Set<string> }} lookup
 */
export function noveltyHit(cand, lookup) {
  const checks = [];
  if (cand.id) checks.push(["id", normalizeKey(cand.id)]);
  if (cand.title) checks.push(["title", normalizeKey(cand.title)]);
  for (const a of cand.aliases || []) checks.push(["alias", normalizeKey(a)]);

  for (const [kind, key] of checks) {
    if (!key) continue;
    if (lookup.ids.has(key)) return { hit: true, kind, key, via: "id" };
    if (lookup.titles.has(key)) return { hit: true, kind, key, via: "title" };
    if (lookup.aliases.has(key)) return { hit: true, kind, key, via: "alias" };
  }

  // Soft containment: title contained in a seen title or vice versa (len>=12)
  const titleKey = normalizeKey(cand.title || "");
  if (titleKey.length >= 12) {
    for (const t of lookup.titles) {
      if (t.length < 12) continue;
      if (t.includes(titleKey) || titleKey.includes(t)) {
        return { hit: true, kind: "title", key: titleKey, via: "containment", other: t };
      }
    }
  }
  return { hit: false };
}

/** Prompt style lint for taste rules we can check mechanically. */
export function lintPrompt(prompt) {
  const issues = [];
  const p = String(prompt || "");
  if (/[—]/.test(p)) issues.push("em_dash");
  if (/\bfirst invented\b/i.test(p)) issues.push("first_invented");
  if (/\bclearly\b/i.test(p)) issues.push("clearly");
  if (/centuries before\b/i.test(p)) issues.push("date_compare");
  if (/,\s*as the earliest\b/i.test(p)) issues.push("as_the_earliest_tail");
  return issues;
}

/**
 * Sample avoid titles for the model call (token budget), full filter still post-hoc.
 * @param {{ events?: object[], titles?: string[] }} seen
 * @param {number} limit
 */
export function sampleAvoidList(seen, limit = 120) {
  const items = [];
  for (const e of seen.events || []) {
    const title = e.title || e.id;
    if (title) items.push(title);
  }
  if (!items.length) {
    for (const t of seen.titles || []) items.push(t);
  }
  // Prefer shorter unique titles; stable order then take from end (often newer batches)
  const uniq = [];
  const seenN = new Set();
  for (const t of items) {
    const n = normalizeKey(t);
    if (!n || seenN.has(n)) continue;
    seenN.add(n);
    uniq.push(t);
  }
  if (uniq.length <= limit) return uniq;
  // Keep a head of early exemplars + a tail of recent batches
  const head = Math.floor(limit * 0.35);
  const tail = limit - head;
  return [...uniq.slice(0, head), ...uniq.slice(-tail)];
}

/**
 * Compact system+user messages from taste pack (token-efficient).
 */
export function buildModelMessages({ tastePack, eraCounts, avoidTitles, n }) {
  const eraLines = ERA_KEYS.map(
    (k) => `- ${tastePack.eraLabels?.[k] || k}: ${eraCounts[k] || 0}`
  ).join("\n");

  const banRules = (tastePack.bans || []).map(
    (b) => `- [${b.id}] ${b.rule || b.id}`
  );
  const recentBanned = (tastePack.bannedEvents || [])
    .slice(-40)
    .map((b) => `- ${b.title}${b.reason ? ` (${b.reason})` : ""}`);

  const system = [
    "You generate novel HistoTap history-game event candidates.",
    `North star: ${tastePack.northStar}`,
    "",
    "Rubric (in order):",
    ...(tastePack.rubric || []).map((r) => `- ${r}`),
    "",
    "Prompt rules:",
    ...(tastePack.promptRules || []).map((r) => `- ${r}`),
    "",
    "Hard yes (prefer):",
    ...(tastePack.hardYes || []).map((r) => `- ${r}`),
    "",
    "Hard no (skip):",
    ...(tastePack.hardNo || []).map((r) => `- ${r}`),
    "",
    ...(banRules.length
      ? ["Structured bans (from taste + quick feedback):", ...banRules, ""]
      : []),
    "Locked prompt molds (imitate style for NEW events; do not near-dupe):",
    ...(tastePack.lockedPromptExemplars || []).map((r) => `- ${r}`),
    "",
    `Year ranges: ${tastePack.yearRangeGuidance || ""}`,
    "",
    "Return ONLY valid JSON: { \"candidates\": [ ... ] } with exactly the requested counts.",
    "Each candidate: id, era, title, year{amount,unit,label}, prompt, theme, why; optional yearRange{minAmount,maxAmount,unit,label}.",
    "year.unit must be one of CE, BCE, kya, mya, bya.",
    "era must be exactly one of: Deep time, Prehistory, Ancient, More recent.",
  ].join("\n");

  const user = [
    `Generate exactly ${n} novel candidates.`,
    "Era quotas for this batch:",
    eraLines,
    "",
    "Avoid near-duplicates of these already-seen titles/ids (not exhaustive; still invent new events):",
    ...avoidTitles.map((t) => `- ${t}`),
    "",
    ...(recentBanned.length
      ? [
          "Recently banned by feedback (do not propose these or near-similar obscure/specialist cards):",
          ...recentBanned,
          "",
        ]
      : []),
    "Great exemplars to imitate (mold only):",
    ...((tastePack.exemplars && tastePack.exemplars.great) || []).map((t) => `- ${t}`),
  ].join("\n");

  return { system, user };
}

export function candidatesToMarkdown(batch) {
  const lines = [
    `# Generated event candidates`,
    "",
    `- Generated: ${batch.generatedAt}`,
    `- Count: ${batch.count}`,
    `- Era quotas: ${JSON.stringify(batch.eraQuotas)}`,
    "",
  ];
  for (const [i, c] of (batch.candidates || []).entries()) {
    lines.push(`## ${i + 1}. ${c.title}`);
    lines.push("");
    lines.push(`- **id:** \`${c.id}\``);
    lines.push(`- **era:** ${c.era}`);
    const y = c.year || {};
    lines.push(`- **year:** ${y.label || `${y.amount} ${y.unit}`}`);
    if (c.yearRange) {
      lines.push(`- **yearRange:** ${c.yearRange.label || `${c.yearRange.minAmount}–${c.yearRange.maxAmount} ${c.yearRange.unit}`}`);
    }
    if (c.theme) lines.push(`- **theme:** ${c.theme}`);
    if (c.why) lines.push(`- **why:** ${c.why}`);
    lines.push(`- **prompt:** ${c.prompt}`);
    if (c.lint?.length) lines.push(`- **lint:** ${c.lint.join(", ")}`);
    lines.push("");
  }
  return lines.join("\n");
}

export function stampIso() {
  return new Date().toISOString();
}
