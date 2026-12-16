#!/usr/bin/env node
/**
 * Ingest quick event feedback into the compact taste pack + seen index.
 *
 * Examples:
 *   npm run generate:events:feedback -- --title "Battle of the Granicus" --tag obscure
 *   npm run generate:events:feedback -- --title "X" --note "too obscure"
 *   npm run generate:events:feedback -- "too obscure: Battle of the Granicus"
 *   npm run generate:events:feedback -- --from feedback-batch.json
 *
 * Next `npm run generate:events` loads the updated pack/index automatically.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyFeedback,
  loadOrEmptyLog,
  parseFeedbackLine,
} from "./lib/eventFeedback.mjs";
import { readJson, writeJson } from "./lib/eventGeneratorShared.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TASTE_PACK = path.join(ROOT, "data/generator/taste-pack.json");
const SEEN = path.join(ROOT, "data/generator/seen-events.json");
const LOG = path.join(ROOT, "data/generator/feedback-log.json");

function parseArgs(argv) {
  const out = {
    title: null,
    id: null,
    tag: null,
    note: null,
    from: null,
    line: null,
    dryRun: false,
  };
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--title") out.title = argv[++i];
    else if (a === "--id") out.id = argv[++i];
    else if (a === "--tag" || a === "--ban") out.tag = argv[++i];
    else if (a === "--note" || a === "--reason") out.note = argv[++i];
    else if (a === "--from") out.from = argv[++i];
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (!a.startsWith("-")) positionals.push(a);
  }
  if (positionals.length) out.line = positionals.join(" ");
  return out;
}

function loadEntries(args) {
  if (args.from) {
    const data = readJson(path.resolve(args.from));
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.entries)) return data.entries;
    if (Array.isArray(data.feedback)) return data.feedback;
    throw new Error(`No entries array in ${args.from}`);
  }
  if (args.line) {
    const one = parseFeedbackLine(args.line);
    return one ? [one] : [];
  }
  if (args.title || args.id) {
    return [
      {
        title: args.title,
        id: args.id,
        tag: args.tag || args.note || "obscure",
        note: args.note || args.tag || "ban",
      },
    ];
  }
  return [];
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Ingest event feedback into taste-pack + seen-events.

Usage:
  npm run generate:events:feedback -- --title "Event" --tag obscure
  npm run generate:events:feedback -- --title "Event" --note "too obscure"
  npm run generate:events:feedback -- "too obscure: Event title"
  npm run generate:events:feedback -- --from batch.json

Writes:
  data/generator/taste-pack.json   (bans / bannedEvents / hardNo)
  data/generator/seen-events.json  (novelty block)
  data/generator/feedback-log.json (append-only log)

Then run: npm run generate:events -- --n 10
`);
    process.exit(0);
  }

  if (!fs.existsSync(TASTE_PACK) || !fs.existsSync(SEEN)) {
    throw new Error("Missing taste-pack.json or seen-events.json under data/generator/");
  }

  const entries = loadEntries(args);
  if (!entries.length) {
    console.error("No feedback entries. Pass --title/--tag, a 'tag: title' line, or --from FILE.");
    process.exit(2);
  }

  const tastePack = readJson(TASTE_PACK);
  const seen = readJson(SEEN);
  const log = loadOrEmptyLog(LOG);

  const result = applyFeedback({
    entries,
    tastePack,
    seen,
    log,
    source: args.from ? `file:${path.basename(args.from)}` : "cli",
  });

  if (args.dryRun) {
    console.log(JSON.stringify({ dryRun: true, applied: result.applied }, null, 2));
    return;
  }

  writeJson(TASTE_PACK, result.tastePack);
  writeJson(SEEN, result.seen);
  writeJson(LOG, result.log);

  console.log(`Applied ${result.applied.length} feedback entr${result.applied.length === 1 ? "y" : "ies"}:`);
  for (const a of result.applied) {
    console.log(`  [${a.banId}] ${a.title}${a.note ? ` — ${a.note}` : ""}`);
  }
  console.log(
    `Updated ${path.relative(ROOT, TASTE_PACK)}, ${path.relative(ROOT, SEEN)}, ${path.relative(ROOT, LOG)}`
  );
  console.log("Next: npm run generate:events -- --n 10");
}

main();
