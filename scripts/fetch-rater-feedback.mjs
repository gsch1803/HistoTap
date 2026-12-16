#!/usr/bin/env node
/**
 * Pull phone-rater feedback (Good / Bad event / Bad prompt + notes).
 *
 * Usage:
 *   HISTOTAP_ADMIN_SECRET=… npm run fetch:feedback
 *   node scripts/fetch-rater-feedback.mjs --base https://histotap.gschueller10.workers.dev
 *
 * Writes data/rater-feedback.json for distill:taste / pipeline pickup.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = path.join(ROOT, "data/rater-feedback.json");

function parseArgs(argv) {
  const out = {
    base: process.env.HISTOTAP_BASE || "https://histotap.gschueller10.workers.dev",
    secret: process.env.HISTOTAP_ADMIN_SECRET || process.env.ADMIN_SECRET || "",
    out: DEFAULT_OUT,
    choice: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") out.base = argv[++i];
    else if (a === "--secret") out.secret = argv[++i];
    else if (a === "--out") out.out = path.resolve(argv[++i]);
    else if (a === "--choice") out.choice = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      `Usage: HISTOTAP_ADMIN_SECRET=… node scripts/fetch-rater-feedback.mjs [--base URL] [--out path] [--choice good|bad_event|bad_prompt]`
    );
    process.exit(0);
  }
  if (!args.secret) {
    console.error("Set HISTOTAP_ADMIN_SECRET (or ADMIN_SECRET / --secret).");
    process.exit(1);
  }

  const url = new URL("/api/feedback/export.json", args.base.replace(/\/$/, ""));
  url.searchParams.set("secret", args.secret);
  if (args.choice) url.searchParams.set("choice", args.choice);

  const res = await fetch(url, { cache: "no-store" });
  const text = await res.text();
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
    process.exit(1);
  }
  const data = JSON.parse(text);
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log(`Wrote ${data.count} ratings → ${path.relative(ROOT, args.out)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
