#!/usr/bin/env node
/**
 * Refresh / validate data/generator/prompt-taste-pack.json.
 *
 * Canonical loop (no freeform feedback CLI):
 *   update Project-store taste profile docs → distill into this pack →
 *   refresh:prompt-taste-pack → generate:prompt
 *
 * This script:
 *   1. Validates required keys and locked exemplars
 *   2. Bumps updatedAt
 *   3. Optionally merges structured locked/mold exemplars from --from JSON
 *      (not freeform feedback strings)
 *
 * Durable prose rules live in the Project store docs (event-taste-profile /
 * taste-summary). Distill deltas into the pack by hand, then re-run this script.
 *
 * Usage:
 *   npm run refresh:prompt-taste-pack
 *   npm run refresh:prompt-taste-pack -- --check
 *   npm run refresh:prompt-taste-pack -- --from path/to/extra-exemplars.json
 */

import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_PACK_PATH } from "./lib/promptTaste.mjs";

const REQUIRED = [
  "id",
  "version",
  "northStar",
  "hardBans",
  "styleRules",
  "framing",
  "lockedExemplars",
  "moldExemplars",
  "lint",
  "compactSystemBrief",
];

function parseArgs(argv) {
  const out = { check: false, from: null, pack: DEFAULT_PACK_PATH };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") out.check = true;
    else if (a === "--from") out.from = argv[++i];
    else if (a === "--pack") out.pack = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

function validate(pack) {
  const errors = [];
  for (const key of REQUIRED) {
    if (pack[key] == null) errors.push(`missing ${key}`);
  }
  if (pack.id !== "prompt-taste-pack") {
    errors.push(`id must be prompt-taste-pack (got ${pack.id})`);
  }
  if (!Array.isArray(pack.lockedExemplars) || pack.lockedExemplars.length < 1) {
    errors.push("lockedExemplars must be a non-empty array");
  } else {
    for (const ex of pack.lockedExemplars) {
      if (!ex.prompt) errors.push("lockedExemplar missing prompt");
      if (/[—–]/.test(ex.prompt)) {
        errors.push(`locked exemplar contains em/en dash: ${ex.id || ex.prompt}`);
      }
    }
  }
  if (!pack.compactSystemBrief || pack.compactSystemBrief.length < 80) {
    errors.push("compactSystemBrief too short");
  }
  // Rough token budget guardrail: pack JSON should stay small.
  const size = JSON.stringify(pack).length;
  if (size > 20_000) {
    errors.push(`pack JSON is ${size} chars; keep under ~20k for token efficiency`);
  }
  return errors;
}

function todayStamp() {
  return new Date().toISOString().slice(0, 10);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Refresh prompt-taste-pack

  node scripts/refresh_prompt_taste_pack.mjs
  node scripts/refresh_prompt_taste_pack.mjs --check
  node scripts/refresh_prompt_taste_pack.mjs --from extras.json

extras.json may be { lockedExemplars: [...] } or { moldExemplars: [...] }.
`);
    return;
  }

  const pack = JSON.parse(readFileSync(args.pack, "utf8"));

  if (args.from) {
    const extra = JSON.parse(readFileSync(args.from, "utf8"));
    if (Array.isArray(extra.lockedExemplars)) {
      const seen = new Set(
        (pack.lockedExemplars || []).map((e) => e.prompt || e.id)
      );
      for (const ex of extra.lockedExemplars) {
        const key = ex.prompt || ex.id;
        if (!seen.has(key)) {
          pack.lockedExemplars.push(ex);
          seen.add(key);
        }
      }
    }
    if (Array.isArray(extra.moldExemplars)) {
      const seen = new Set(
        (pack.moldExemplars || []).map((e) => e.prompt || e.id)
      );
      for (const ex of extra.moldExemplars) {
        const key = ex.prompt || ex.id;
        if (!seen.has(key)) {
          pack.moldExemplars.push(ex);
          seen.add(key);
        }
      }
    }
    if (extra.compactSystemBrief) {
      pack.compactSystemBrief = extra.compactSystemBrief;
    }
  }

  const errors = validate(pack);
  if (errors.length) {
    console.error("prompt-taste-pack validation failed:");
    for (const e of errors) console.error(`  - ${e}`);
    process.exitCode = 1;
    return;
  }

  if (args.check) {
    console.log(
      `OK ${args.pack} v${pack.version} (${JSON.stringify(pack).length} chars, ${pack.lockedExemplars.length} locked, ${pack.moldExemplars.length} molds)`
    );
    return;
  }

  pack.updatedAt = todayStamp();
  writeFileSync(args.pack, `${JSON.stringify(pack, null, 2)}\n`, "utf8");
  console.log(
    `Refreshed ${args.pack} (updatedAt=${pack.updatedAt}, ${JSON.stringify(pack).length} chars)`
  );
}

main();
