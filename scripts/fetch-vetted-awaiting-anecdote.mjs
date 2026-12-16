#!/usr/bin/env node
/**
 * Pull vetted events that still need an approved anecdote.
 *
 * Usage:
 *   HISTOTAP_ADMIN_SECRET=… node scripts/fetch-vetted-awaiting-anecdote.mjs
 *   node scripts/fetch-vetted-awaiting-anecdote.mjs --base https://histotap.gschueller10.workers.dev
 *
 * Writes data/generator/vetted-awaiting-anecdote.json (gitignored under out/ sibling:
 * this path is committed intentionally empty-or-latest for pipeline pickup).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = path.join(ROOT, "data/generator/vetted-awaiting-anecdote.json");
const STATUS = "awaiting approved anecdote";

function parseArgs(argv) {
  const out = {
    base: process.env.HISTOTAP_BASE || "https://histotap.gschueller10.workers.dev",
    secret: process.env.HISTOTAP_ADMIN_SECRET || process.env.ADMIN_SECRET || "",
    out: DEFAULT_OUT,
    status: STATUS,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") out.base = argv[++i];
    else if (a === "--secret") out.secret = argv[++i];
    else if (a === "--out") out.out = path.resolve(argv[++i]);
    else if (a === "--status") out.status = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage: HISTOTAP_ADMIN_SECRET=… node scripts/fetch-vetted-awaiting-anecdote.mjs [--base URL] [--out path]`);
    process.exit(0);
  }
  if (!args.secret) {
    console.error("Set HISTOTAP_ADMIN_SECRET (or ADMIN_SECRET / --secret).");
    process.exit(1);
  }

  const url = new URL("/api/vetted/export.json", args.base.replace(/\/$/, ""));
  url.searchParams.set("secret", args.secret);
  url.searchParams.set("status", args.status);

  const res = await fetch(url, { cache: "no-store" });
  const text = await res.text();
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
    process.exit(1);
  }
  const data = JSON.parse(text);
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log(`Wrote ${data.count} events → ${path.relative(ROOT, args.out)}`);
  console.log(`status=${data.status}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
