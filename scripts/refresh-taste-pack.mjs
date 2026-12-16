#!/usr/bin/env node
/**
 * Validate / refresh data/generator/taste-pack.json.
 *
 * Workflow Garrett wants:
 *   1. Edit taste profile docs (Project store event-taste-profile.md / taste-summary.md)
 *   2. Distill deltas into this compact pack (hand-edit or --from JSON)
 *   3. npm run refresh:taste-pack -- --check
 *   4. npm run generate:events   # reads the pack (+ seen index)
 *
 * Usage:
 *   npm run refresh:taste-pack
 *   npm run refresh:taste-pack -- --check
 *   npm run refresh:taste-pack -- --from path/to/deltas.json
 *   npm run refresh:taste-pack -- --docs-dir /path/to/taste-docs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_PACK = path.join(ROOT, "data/generator/taste-pack.json");
const STORE_DOCS =
  "/cursor/stores/bc-a5295525-63ed-4ccc-a2fb-381b854267f9/docs";

const REQUIRED = [
  "version",
  "northStar",
  "rubric",
  "eraQuotas",
  "hardYes",
  "hardNo",
  "promptRules",
  "lockedPromptExemplars",
];

function parseArgs(argv) {
  const out = { check: false, from: null, pack: DEFAULT_PACK, docsDir: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") out.check = true;
    else if (a === "--from") out.from = argv[++i];
    else if (a === "--pack") out.pack = path.resolve(argv[++i]);
    else if (a === "--docs-dir") out.docsDir = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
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

function validate(pack) {
  const errors = [];
  for (const key of REQUIRED) {
    if (pack[key] == null) errors.push(`missing ${key}`);
  }
  if (!Array.isArray(pack.rubric) || pack.rubric.length < 4) {
    errors.push("rubric should list the five-part bar");
  }
  const q = pack.eraQuotas || {};
  const sum =
    Number(q.deep_time || 0) +
    Number(q.prehistory || 0) +
    Number(q.ancient || 0) +
    Number(q.more_recent || 0);
  if (Math.abs(sum - 1) > 0.02) {
    errors.push(`eraQuotas should sum ~1 (got ${sum})`);
  }
  if (!Array.isArray(pack.hardNo) || pack.hardNo.length < 3) {
    errors.push("hardNo too short");
  }
  const obscure =
    (pack.hardNo || []).some((h) => /obscure/i.test(h)) ||
    (pack.bans || []).some((b) => b.id === "obscure");
  if (!obscure) {
    errors.push("pack should encode obscure/specialist as a hard ban (hardNo or bans)");
  }
  if (!Array.isArray(pack.lockedPromptExemplars) || !pack.lockedPromptExemplars.length) {
    errors.push("lockedPromptExemplars required");
  } else {
    for (const p of pack.lockedPromptExemplars) {
      if (/[—]/.test(p)) errors.push(`locked exemplar has em dash: ${p.slice(0, 48)}…`);
    }
  }
  const size = JSON.stringify(pack).length;
  if (size > 25_000) {
    errors.push(`pack JSON is ${size} chars; keep under ~25k for token efficiency`);
  }
  return errors;
}

function mergeFrom(pack, extra) {
  const listKeys = [
    "hardYes",
    "hardNo",
    "promptRules",
    "weakFraming",
    "lockedPromptExemplars",
    "bans",
  ];
  for (const key of listKeys) {
    if (!Array.isArray(extra[key])) continue;
    if (!Array.isArray(pack[key])) pack[key] = [];
    if (key === "bans") {
      const byId = new Map(pack.bans.map((b) => [b.id, b]));
      for (const b of extra.bans) {
        if (b?.id) byId.set(b.id, { ...byId.get(b.id), ...b });
      }
      pack.bans = [...byId.values()];
      continue;
    }
    const seen = new Set(pack[key].map((x) => String(x).toLowerCase()));
    for (const item of extra[key]) {
      const k = String(item).toLowerCase();
      if (!seen.has(k)) {
        pack[key].push(item);
        seen.add(k);
      }
    }
  }
  for (const key of ["northStar", "yearRangeGuidance", "source"]) {
    if (typeof extra[key] === "string" && extra[key].trim()) pack[key] = extra[key];
  }
  if (extra.eraQuotas && typeof extra.eraQuotas === "object") {
    pack.eraQuotas = { ...pack.eraQuotas, ...extra.eraQuotas };
  }
  if (extra.exemplars && typeof extra.exemplars === "object") {
    pack.exemplars = {
      ...(pack.exemplars || {}),
      ...extra.exemplars,
      great: extra.exemplars.great || pack.exemplars?.great,
      lockedLikes: extra.exemplars.lockedLikes || pack.exemplars?.lockedLikes,
    };
  }
}

function noteDocs(docsDir) {
  const profile = path.join(docsDir, "event-taste-profile.md");
  const summary = path.join(docsDir, "taste-summary.md");
  const found = [];
  for (const f of [profile, summary]) {
    if (fs.existsSync(f)) found.push(path.basename(f));
  }
  return { docsDir, found };
}

function todayStamp() {
  return new Date().toISOString().slice(0, 10);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Refresh event taste-pack

  npm run refresh:taste-pack
  npm run refresh:taste-pack -- --check
  npm run refresh:taste-pack -- --from deltas.json
  npm run refresh:taste-pack -- --docs-dir /path/to/taste-docs

Edit Project store taste docs → distill into data/generator/taste-pack.json →
refresh/check → generate:events reads the pack.
`);
    return;
  }

  if (!fs.existsSync(args.pack)) {
    throw new Error(`Missing pack: ${args.pack}`);
  }
  const pack = JSON.parse(fs.readFileSync(args.pack, "utf8"));

  if (args.from) {
    const extra = JSON.parse(fs.readFileSync(path.resolve(args.from), "utf8"));
    mergeFrom(pack, extra);
  }

  const docs = noteDocs(resolveDocsDir(args.docsDir));
  pack.sourceDocs = docs.found.map((f) => path.join(docs.docsDir, f));

  const errors = validate(pack);
  if (errors.length) {
    console.error("taste-pack validation failed:");
    for (const e of errors) console.error(`  - ${e}`);
    process.exitCode = 1;
    return;
  }

  if (args.check) {
    console.log(
      `OK ${path.relative(ROOT, args.pack)} v${pack.version} (${JSON.stringify(pack).length} chars)`
    );
    console.log(
      `Source docs (${docs.docsDir}): ${docs.found.length ? docs.found.join(", ") : "(none found — set --docs-dir / HISTOTAP_TASTE_DOCS)"}`
    );
    return;
  }

  pack.updatedAt = todayStamp();
  fs.writeFileSync(args.pack, `${JSON.stringify(pack, null, 2)}\n`, "utf8");
  console.log(
    `Refreshed ${path.relative(ROOT, args.pack)} (updatedAt=${pack.updatedAt}, ${JSON.stringify(pack).length} chars)`
  );
  console.log(
    `Profile docs: ${docs.found.length ? docs.found.join(", ") : "not found"} under ${docs.docsDir}`
  );
  console.log(
    "If you changed event-taste-profile.md / taste-summary.md, distill hard yes/no + prompt rules into this pack (or pass --from), then re-run --check."
  );
}

main();
