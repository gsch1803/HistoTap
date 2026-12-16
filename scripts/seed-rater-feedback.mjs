#!/usr/bin/env node
/**
 * Upsert data/rater-feedback.json into D1 via POST /api/feedback.
 * Also upserts choice=good rows into /api/vetted (awaiting approved anecdote).
 *
 * Usage:
 *   HISTOTAP_ADMIN_SECRET=… npm run seed:feedback
 *   node scripts/seed-rater-feedback.mjs --base https://histotap.gschueller10.workers.dev
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FROM = path.join(ROOT, "data/rater-feedback.json");
const VETTED_STATUS = "awaiting approved anecdote";

function parseArgs(argv) {
  const out = {
    base: process.env.HISTOTAP_BASE || "https://histotap.gschueller10.workers.dev",
    secret: process.env.HISTOTAP_ADMIN_SECRET || process.env.ADMIN_SECRET || "",
    from: DEFAULT_FROM,
    skipVetted: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") out.base = argv[++i];
    else if (a === "--secret") out.secret = argv[++i];
    else if (a === "--from") out.from = path.resolve(argv[++i]);
    else if (a === "--skip-vetted") out.skipVetted = true;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      `Usage: HISTOTAP_ADMIN_SECRET=… node scripts/seed-rater-feedback.mjs [--base URL] [--from path] [--skip-vetted]`
    );
    process.exit(0);
  }
  if (!args.secret) {
    console.error("Set HISTOTAP_ADMIN_SECRET (or ADMIN_SECRET / --secret).");
    process.exit(1);
  }
  const feedback = JSON.parse(fs.readFileSync(args.from, "utf8"));
  const ratings = feedback.ratings || [];
  if (!ratings.length) {
    console.error(`No ratings in ${args.from}`);
    process.exit(1);
  }

  const base = args.base.replace(/\/$/, "");
  const fbRes = await fetch(`${base}/api/feedback`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-secret": args.secret,
    },
    body: JSON.stringify({ secret: args.secret, ratings }),
  });
  const fbText = await fbRes.text();
  if (!fbRes.ok) {
    console.error(`feedback HTTP ${fbRes.status}: ${fbText.slice(0, 400)}`);
    process.exit(1);
  }
  console.log(`feedback: ${fbText}`);

  if (args.skipVetted) return;

  const goods = ratings.filter((r) => r.choice === "good");
  for (const g of goods) {
    const res = await fetch(`${base}/api/vetted`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-admin-secret": args.secret,
      },
      body: JSON.stringify({
        secret: args.secret,
        eventId: g.eventId,
        batchId: g.batchId || feedback.batchId || null,
        title: g.title,
        prompt: g.prompt,
        era: g.era || null,
        theme: g.theme || null,
        why: g.why || null,
        note: g.note || null,
        status: VETTED_STATUS,
        vettedAt: g.ratedAt || undefined,
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`vetted ${g.eventId} HTTP ${res.status}: ${text.slice(0, 300)}`);
      process.exit(1);
    }
    console.log(`vetted ${g.eventId}: ok`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
