/**
 * Quick feedback → taste-pack bans + seen-events index.
 * Keeps the generate:events loop tight: "too obscure" blocks similar next run.
 */
import fs from "node:fs";
import path from "node:path";
import {
  normalizeKey,
  readJson,
  stampIso,
  writeJson,
} from "./eventGeneratorShared.mjs";

/** Map free-text notes / CLI tags onto durable ban ids in the taste pack. */
export const TAG_ALIASES = {
  obscure: "obscure",
  too_obscure: "obscure",
  "too obscure": "obscure",
  specialist: "obscure",
  niche: "obscure",
  niche_specialist: "obscure",
  discovery: "discovery_theater",
  discovery_theater: "discovery_theater",
  naming: "discovery_theater",
  find: "discovery_theater",
  near_dupe: "near_dupe",
  duplicate: "near_dupe",
  dupe: "near_dupe",
  repeat: "near_dupe",
  soft: "soft_curiosity",
  etymology: "soft_curiosity",
  folk: "soft_curiosity",
  trivia: "soft_curiosity",
  too_modern: "too_modern",
  modern: "too_modern",
  crispr: "too_modern",
  satellite: "shock_satellite",
  same_date: "shock_satellite",
  overlap: "shock_satellite",
  dislike: "obscure", // default hard-no bucket when no sharper tag
  ban: "obscure",
  hard_no: "obscure",
  skip: "obscure",
};

export function resolveBanId(tagOrNote, tastePack) {
  const raw = String(tagOrNote || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ");
  if (!raw) return "obscure";

  const compact = raw.replace(/\s+/g, "_");
  if (TAG_ALIASES[raw]) return TAG_ALIASES[raw];
  if (TAG_ALIASES[compact]) return TAG_ALIASES[compact];

  for (const ban of tastePack.bans || []) {
    if (ban.id === compact || ban.id === raw) return ban.id;
    for (const t of ban.tags || []) {
      if (t === compact || t === raw || normalizeKey(t) === normalizeKey(raw)) {
        return ban.id;
      }
    }
  }

  // Phrase heuristics
  if (/\bobscure\b|\bspecialist\b|\bniche\b|\bno one (knows|would)\b/i.test(raw)) {
    return "obscure";
  }
  if (/\bdiscover(y|ed)?\b|\bnam(ed|ing)\b|\bfound\b|\bfossil find\b/i.test(raw)) {
    return "discovery_theater";
  }
  if (/\bdupe\b|\bduplicate\b|\brepeat\b|\balready (had|seen)\b/i.test(raw)) {
    return "near_dupe";
  }
  if (/\bmodern\b|\bcrispr\b|\btoo recent\b/i.test(raw)) {
    return "too_modern";
  }
  if (/\bsatellite\b|\bsame.?date\b|\boverlap\b/i.test(raw)) {
    return "shock_satellite";
  }
  if (/\betymolog|\bfolk\b|\btrivia\b|\bsoft\b/i.test(raw)) {
    return "soft_curiosity";
  }
  return "obscure";
}

export function parseFeedbackLine(line) {
  // "too obscure: Battle of Foo" | "obscure|Battle of Foo" | JSON object string
  const s = String(line || "").trim();
  if (!s) return null;
  if (s.startsWith("{")) {
    const obj = JSON.parse(s);
    return normalizeEntry(obj);
  }
  const m = s.match(/^([^|:]+)[:|]\s*(.+)$/);
  if (m) {
    return normalizeEntry({ tag: m[1].trim(), title: m[2].trim(), note: m[1].trim() });
  }
  return normalizeEntry({ title: s, tag: "obscure", note: "ban" });
}

export function normalizeEntry(raw) {
  const title = String(raw.title || raw.event || raw.name || "").trim();
  const id = raw.id != null ? String(raw.id).trim() : null;
  const note = String(raw.note || raw.reason || raw.verdict || "").trim();
  const tag =
    raw.tag ||
    raw.ban ||
    (Array.isArray(raw.tags) ? raw.tags[0] : null) ||
    note ||
    "obscure";
  const aliases = [...(raw.aliases || [])].map(String).filter(Boolean);
  if (!title && !id) {
    throw new Error("Feedback entry needs title or id");
  }
  return {
    id: id || null,
    title: title || id,
    tag: String(tag).trim(),
    note: note || String(tag).trim(),
    aliases,
    verdict: raw.verdict || "ban",
  };
}

/**
 * Apply one or more feedback entries to pack + seen + log.
 * @returns {{ applied: object[], tastePack: object, seen: object, log: object }}
 */
export function applyFeedback({
  entries,
  tastePack,
  seen,
  log,
  source = "cli",
}) {
  const at = stampIso();
  const applied = [];
  const nextPack = structuredClone(tastePack);
  const nextSeen = structuredClone(seen);
  const nextLog = structuredClone(log || { version: 1, entries: [] });

  if (!Array.isArray(nextPack.bans)) nextPack.bans = [];
  if (!Array.isArray(nextPack.bannedEvents)) nextPack.bannedEvents = [];
  if (!Array.isArray(nextPack.hardNo)) nextPack.hardNo = [];
  if (!Array.isArray(nextSeen.events)) nextSeen.events = [];
  if (!Array.isArray(nextLog.entries)) nextLog.entries = [];

  for (const raw of entries) {
    const entry = normalizeEntry(raw);
    const banId = resolveBanId(entry.tag || entry.note, nextPack);
    const ban = (nextPack.bans || []).find((b) => b.id === banId);

    // Ensure ban rule is listed in hardNo strings (compact, once).
    if (ban?.rule) {
      const exists = nextPack.hardNo.some(
        (h) => normalizeKey(h) === normalizeKey(ban.rule) || h.includes(ban.rule.slice(0, 40))
      );
      if (!exists) nextPack.hardNo.push(ban.rule);
    }

    // bannedEvents row
    const bannedRow = {
      title: entry.title,
      reason: banId,
      note: entry.note,
      at,
      source,
    };
    if (entry.id) bannedRow.id = entry.id;
    const alreadyBanned = nextPack.bannedEvents.some(
      (b) =>
        (entry.id && b.id && normalizeKey(b.id) === normalizeKey(entry.id)) ||
        (b.title && normalizeKey(b.title) === normalizeKey(entry.title))
    );
    if (!alreadyBanned) nextPack.bannedEvents.push(bannedRow);

    // seen-events novelty
    upsertSeen(nextSeen, {
      id: entry.id,
      title: entry.title,
      aliases: entry.aliases,
      source: `feedback:${banId}`,
    });

    const logRow = {
      at,
      id: entry.id,
      title: entry.title,
      tag: entry.tag,
      banId,
      note: entry.note,
      aliases: entry.aliases,
      verdict: entry.verdict,
      source,
    };
    nextLog.entries.push(logRow);
    applied.push(logRow);
  }

  nextPack.feedbackUpdatedAt = at;
  nextPack.updatedAt = at.slice(0, 10);
  // Keep bannedEvents from growing without bound in the pack prompt: filter uses full list;
  // model messages sample recent ones separately.
  nextSeen.updatedAt = at;
  nextSeen.count = nextSeen.events.length;
  nextLog.updatedAt = at;
  nextLog.version = nextLog.version || 1;

  return { applied, tastePack: nextPack, seen: nextSeen, log: nextLog };
}

function upsertSeen(seen, { id, title, aliases = [], source }) {
  const events = seen.events;
  const idKey = id ? normalizeKey(id) : null;
  const titleKey = title ? normalizeKey(title) : null;
  let row = events.find(
    (e) =>
      (idKey && e.id && normalizeKey(e.id) === idKey) ||
      (titleKey && e.title && normalizeKey(e.title) === titleKey)
  );
  if (!row) {
    row = { id: id || null, title: title || id };
    if (aliases.length) row.aliases = aliases.slice(0, 4);
    events.push(row);
  } else {
    if (id && !row.id) row.id = id;
    if (title && (!row.title || row.title === row.id)) row.title = title;
    const merged = [...(row.aliases || []), ...aliases]
      .map(String)
      .filter((a) => a && a.length <= 80);
    const uniq = [];
    const seenA = new Set();
    for (const a of merged) {
      const k = normalizeKey(a);
      if (!k || seenA.has(k)) continue;
      seenA.add(k);
      uniq.push(a);
      if (uniq.length >= 4) break;
    }
    if (uniq.length) row.aliases = uniq;
  }
  // Optional breadcrumb for humans; build-seen strips unknown fields on full rebuild
  // so feedback-log is the durable source — stamp a marker on the object root instead.
  if (source) {
    seen.feedbackSources = seen.feedbackSources || [];
    if (!seen.feedbackSources.includes(source)) seen.feedbackSources.push(source);
  }
}

/** Merge feedback-log (+ pack bannedEvents) into a seen map used by build-seen-events. */
export function ingestFeedbackIntoSeenMap(map, { logPath, packPath, addEvent }) {
  if (packPath && fs.existsSync(packPath)) {
    const pack = readJson(packPath);
    for (const b of pack.bannedEvents || []) {
      addEvent(map, {
        id: b.id,
        title: b.title,
        aliases: b.aliases || [],
        source: "taste-pack.bannedEvents",
        vote: "ban",
      });
    }
  }
  if (logPath && fs.existsSync(logPath)) {
    const log = readJson(logPath);
    for (const e of log.entries || []) {
      addEvent(map, {
        id: e.id,
        title: e.title,
        aliases: e.aliases || [],
        source: path.basename(logPath),
        vote: e.banId || "ban",
      });
    }
  }
}

export function loadOrEmptyLog(filePath) {
  if (!fs.existsSync(filePath)) return { version: 1, updatedAt: null, entries: [] };
  return readJson(filePath);
}

export function banLookupFromPack(tastePack) {
  const ids = new Set();
  const titles = new Set();
  for (const b of tastePack.bannedEvents || []) {
    if (b.id) ids.add(normalizeKey(b.id));
    if (b.title) titles.add(normalizeKey(b.title));
  }
  return { ids, titles };
}

export function isBannedCandidate(cand, banLookup) {
  const id = normalizeKey(cand.id);
  const title = normalizeKey(cand.title);
  if (id && banLookup.ids.has(id)) return { hit: true, via: "banned_id" };
  if (title && banLookup.titles.has(title)) return { hit: true, via: "banned_title" };
  if (title && title.length >= 12) {
    for (const t of banLookup.titles) {
      if (t.length < 12) continue;
      if (t.includes(title) || title.includes(t)) {
        return { hit: true, via: "banned_containment" };
      }
    }
  }
  return { hit: false };
}
