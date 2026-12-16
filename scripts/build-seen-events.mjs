#!/usr/bin/env node
/**
 * Rebuild data/generator/seen-events.json from taste checklists + repo pools.
 *
 * Usage:
 *   node scripts/build-seen-events.mjs
 *   node scripts/build-seen-events.mjs --docs-dir /path/to/docs
 *
 * Default --docs-dir tries (in order):
 *   $HISTOTAP_TASTE_DOCS
 *   Project store docs (cloud agent path)
 *   ./docs (repo)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  cleanLabel,
  normalizeKey,
  readJson,
  stampIso,
  writeJson,
} from "./lib/eventGeneratorShared.mjs";
import { ingestFeedbackIntoSeenMap } from "./lib/eventFeedback.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data/generator/seen-events.json");
const TASTE_PACK = path.join(ROOT, "data/generator/taste-pack.json");
const FEEDBACK_LOG = path.join(ROOT, "data/generator/feedback-log.json");

const STORE_DOCS =
  "/cursor/stores/bc-a5295525-63ed-4ccc-a2fb-381b854267f9/docs";

function parseArgs(argv) {
  const out = { docsDir: null, alsoRepo: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--docs-dir") out.docsDir = argv[++i];
    else if (a === "--no-repo") out.alsoRepo = false;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

function resolveDocsDir(cli) {
  if (cli) return path.resolve(cli);
  if (process.env.HISTOTAP_TASTE_DOCS) {
    return path.resolve(process.env.HISTOTAP_TASTE_DOCS);
  }
  if (fs.existsSync(STORE_DOCS)) return STORE_DOCS;
  return path.join(ROOT, "docs");
}

function addEvent(map, { id, title, aliases = [], source, vote = null }) {
  const titleClean = cleanLabel(title || "");
  const idClean = id == null || id === "" ? "" : String(id).trim();
  const key =
    (idClean && `id:${normalizeKey(idClean)}`) ||
    (titleClean && `title:${normalizeKey(titleClean)}`) ||
    null;
  if (!key) return;

  if (!map.has(key)) {
    map.set(key, {
      id: idClean || null,
      title: titleClean || idClean,
      aliases: [],
      sources: [],
      votes: [],
    });
  }
  const row = map.get(key);
  if (idClean && !row.id) row.id = idClean;
  if (titleClean && (!row.title || row.title === row.id)) row.title = titleClean;
  for (const a of aliases) {
    const c = cleanLabel(a);
    // Skip long free-text (prompts) — they bloat the index without helping novelty.
    if (!c || c.length > 80) continue;
    if (!row.aliases.includes(c)) row.aliases.push(c);
  }
  if (source && !row.sources.includes(source)) row.sources.push(source);
  if (vote && !row.votes.includes(vote)) row.votes.push(vote);
}

function isEventChecklist(name) {
  if (!name.endsWith(".json")) return false;
  if (name.includes("anecdote")) return false;
  return (
    name.startsWith("taste-checklist-") ||
    name.startsWith("candidate-batch-") ||
    name === "taste-questionnaire.json"
  );
}

function ingestChecklist(map, filePath) {
  const base = path.basename(filePath);
  let data;
  try {
    data = readJson(filePath);
  } catch {
    return;
  }

  // Array candidate batches
  if (Array.isArray(data)) {
    for (const it of data) {
      if (!it || typeof it !== "object") continue;
      addEvent(map, {
        id: it.id,
        title: it.title || it.event,
        aliases: it.aliases || [],
        source: base,
      });
    }
    return;
  }

  const labels = data.labels || {};
  for (const [id, title] of Object.entries(labels)) {
    addEvent(map, { id, title, source: base });
  }

  for (const vote of ["likes", "dislikes", "neutral"]) {
    for (const id of data[vote] || []) {
      const title = labels[id] || id;
      addEvent(map, { id, title, source: base, vote });
    }
  }

  for (const cp of data.candidatePrompts || []) {
    addEvent(map, {
      id: cp.id,
      title: cp.title || inferTitleFromPrompt(cp.prompt),
      source: base,
    });
  }

  // categories.selected free text
  const cats = data.categories || {};
  for (const val of Object.values(cats)) {
    if (!val || typeof val !== "object") continue;
    for (const bucket of ["selected", "notSelected", "neutral"]) {
      for (const label of val[bucket] || []) {
        addEvent(map, {
          id: null,
          title: cleanLabel(label),
          source: base,
          vote: bucket === "selected" ? "like_label" : bucket,
        });
      }
    }
  }

  // questionnaire shapes
  if (data.options && Array.isArray(data.options)) {
    for (const opt of data.options) {
      addEvent(map, {
        id: opt.id,
        title: opt.label || opt.title || opt.text,
        source: base,
      });
    }
  }
}

function inferTitleFromPrompt(prompt) {
  if (!prompt) return "";
  // "When did X…" / "When was X…" → soft title from prompt body
  const m = String(prompt).match(/^When (?:did|was|were|is|are)\s+(.+?)(?:\?|$)/i);
  if (m) return cleanLabel(m[1]).slice(0, 120);
  return cleanLabel(prompt).slice(0, 120);
}

function ingestRepoPools(map) {
  const files = [
    "data/events.json",
    "data/production-events.json",
    "data/approvedEvents.json",
    "data/event-candidates.json",
    "data/event-candidates-batch2.json",
    "data/prompt-candidates.json",
    "data/prompt-candidates-batch2.json",
    "data/prompt-candidates-batch3.json",
  ];
  for (const rel of files) {
    const fp = path.join(ROOT, rel);
    if (!fs.existsSync(fp)) continue;
    const data = readJson(fp);
    const base = rel;
    const list = Array.isArray(data)
      ? data
      : data.events || data.prompts || data.candidates || data.items || [];
    for (const it of list) {
      if (!it || typeof it !== "object") continue;
      const title = it.title || it.eventTitle || it.event || null;
      const alt = it.event && title && it.event !== title ? it.event : null;
      // Prefer stable titles/ids over long prompt strings (keeps the index compact).
      addEvent(map, {
        id: it.id || it.eventId,
        title: title || inferTitleFromPrompt(it.prompt) || it.id || it.eventId,
        aliases: [...(it.aliases || []), alt].filter(Boolean),
        source: base,
      });
    }
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Rebuild seen-events index.

Usage:
  node scripts/build-seen-events.mjs [--docs-dir PATH] [--no-repo]

Writes: data/generator/seen-events.json
`);
    process.exit(0);
  }

  const docsDir = resolveDocsDir(args.docsDir);
  const map = new Map();
  const sourcesUsed = [];

  if (fs.existsSync(docsDir)) {
    const names = fs.readdirSync(docsDir).filter(isEventChecklist).sort();
    for (const name of names) {
      const fp = path.join(docsDir, name);
      ingestChecklist(map, fp);
      sourcesUsed.push(path.relative(ROOT, fp).startsWith("..") ? fp : path.relative(ROOT, fp));
    }
  } else {
    console.warn(`Docs dir not found: ${docsDir} (continuing with repo pools only)`);
  }

  if (args.alsoRepo) ingestRepoPools(map);

  // Preserve quick-feedback bans across full rebuilds.
  ingestFeedbackIntoSeenMap(map, {
    logPath: FEEDBACK_LOG,
    packPath: TASTE_PACK,
    addEvent,
  });
  if (fs.existsSync(FEEDBACK_LOG)) sourcesUsed.push(path.relative(ROOT, FEEDBACK_LOG));
  if (fs.existsSync(TASTE_PACK)) sourcesUsed.push(path.relative(ROOT, TASTE_PACK));

  const events = [...map.values()]
    .sort((a, b) => normalizeKey(a.title).localeCompare(normalizeKey(b.title)))
    .map((e) => {
      const aliases = (e.aliases || []).slice(0, 4);
      const row = { id: e.id, title: e.title };
      if (aliases.length) row.aliases = aliases;
      return row;
    });

  const idSet = new Set();
  const titleSet = new Set();
  for (const e of events) {
    if (e.id) idSet.add(normalizeKey(e.id));
    if (e.title) titleSet.add(normalizeKey(e.title));
    for (const a of e.aliases || []) titleSet.add(normalizeKey(a));
  }

  const payload = {
    version: 1,
    updatedAt: stampIso(),
    docsDir: docsDir.startsWith(ROOT) ? path.relative(ROOT, docsDir) : docsDir,
    sourceCount: sourcesUsed.length,
    sources: sourcesUsed.map((s) =>
      s.startsWith(ROOT) ? path.relative(ROOT, s) : path.basename(s)
    ),
    count: events.length,
    uniqueIds: idSet.size,
    uniqueTitles: titleSet.size,
    events,
  };

  writeJson(OUT, payload);
  console.log(
    `Wrote ${events.length} seen events (${idSet.size} ids, ${titleSet.size} titles) → ${path.relative(ROOT, OUT)}`
  );
  console.log(`Docs dir: ${docsDir} (${sourcesUsed.length} checklist/batch files)`);
}

main();
