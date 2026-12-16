#!/usr/bin/env node
/**
 * Copy a generate:events batch JSON into the phone rater seed file.
 *
 * Usage:
 *   npm run generate:events -- --n 10 --md --batch-id my-batch
 *   node scripts/prepare-event-prompt-rate-batch.mjs data/generator/out/my-batch.json
 *   # optional: --out data/event-prompt-rate-batch.json --batch-id event-prompt-rate-v2
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = path.join(ROOT, "data/event-prompt-rate-batch.json");

function parseArgs(argv) {
  const out = { input: null, out: DEFAULT_OUT, batchId: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") out.out = path.resolve(argv[++i]);
    else if (a === "--batch-id") out.batchId = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
    else if (!a.startsWith("-") && !out.input) out.input = path.resolve(a);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.input) {
    console.log(`Usage: node scripts/prepare-event-prompt-rate-batch.mjs <generator-batch.json> [--out path] [--batch-id id]`);
    process.exit(args.help ? 0 : 1);
  }

  const raw = JSON.parse(fs.readFileSync(args.input, "utf8"));
  const candidates = raw.candidates || raw.events;
  if (!Array.isArray(candidates) || !candidates.length) {
    throw new Error(`No candidates in ${args.input}`);
  }

  const batchId =
    args.batchId ||
    `event-prompt-rate-${String(raw.batchId || "batch").replace(/^gen-/, "")}`;

  const events = candidates.map((c) => ({
    eventId: c.id || c.eventId,
    era: c.era || null,
    title: c.title,
    yearLabel: c.year?.label || c.yearLabel || null,
    yearRangeLabel: c.yearRange?.label || c.yearRangeLabel || null,
    prompt: c.prompt || "",
    theme: c.theme || null,
    why: c.why || null,
  }));

  const batch = {
    batchId,
    title: `Event + prompt rating — ${batchId}`,
    version: 1,
    createdAt: new Date().toISOString().slice(0, 10),
    source: {
      generator: "npm run generate:events",
      generatorBatchId: raw.batchId || null,
      tastePackVersion: raw.tastePackVersion || null,
      generatedAt: raw.generatedAt || null,
      inputPath: path.relative(ROOT, args.input),
    },
    schema: {
      rating: {
        eventId: "string",
        choice: "good | bad_event | bad_prompt",
        note: "optional one-line string",
        ratedAt: "ISO-8601 timestamp",
        batchId: "string",
      },
    },
    ux: {
      good: "Event and prompt are both keepable.",
      bad_event: "Wrong or weak event (prompt may be fine).",
      bad_prompt: "Event idea is fine; rewrite the prompt.",
    },
    events,
  };

  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(batch, null, 2) + "\n", "utf8");
  console.log(`Wrote ${events.length} events → ${path.relative(ROOT, args.out)} (${batchId})`);
}

main();
