#!/usr/bin/env node
/**
 * Distill phone-rater feedback into the durable taste profile + taste pack
 * (rules, not a raw note dump). Generators read taste-pack.json only.
 *
 * Usage:
 *   npm run distill:feedback
 *   node scripts/distill-rater-feedback.mjs --from data/rater-feedback.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyRaterFeedbackToTastePack,
  distillFeedbackRules,
  readJson,
  writeJson,
  writeText,
} from "./lib/eventGeneratorShared.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FROM = path.join(ROOT, "data/rater-feedback.json");
const TASTE_PACK = path.join(ROOT, "data/generator/taste-pack.json");
const PROFILE_MD = path.join(ROOT, "data/event-taste-profile.md");

function parseArgs(argv) {
  const out = { from: DEFAULT_FROM, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--from") out.from = path.resolve(argv[++i]);
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

function renderProfileMarkdown(basePack, distilled, feedbackMeta) {
  const lines = [
    `# HistoTap event taste profile`,
    ``,
    `Durable prose for humans. The generator reads the distilled pack at`,
    `[\`data/generator/taste-pack.json\`](./generator/taste-pack.json) — keep them in sync via`,
    `\`npm run distill:feedback\` after fetching rater feedback.`,
    ``,
    `- Pack version: **${basePack.version}**`,
    `- Updated: **${new Date().toISOString().slice(0, 10)}**`,
    `- Feedback source: ${feedbackMeta}`,
    ``,
    `## North star`,
    ``,
    basePack.northStar || "",
    ``,
    `## Rubric`,
    ``,
    ...(basePack.rubric || []).map((r) => `- ${r}`),
    ``,
    `## Hard yes`,
    ``,
    ...(basePack.hardYes || []).map((r) => `- ${r}`),
    ``,
    `## Hard no`,
    ``,
    ...(basePack.hardNo || []).map((r) => `- ${r}`),
    ``,
    `## Prompt guidance`,
    ``,
    ...(basePack.promptRules || []).map((r) => `- ${r}`),
    ``,
    `## Weak framing / rewrite cues`,
    ``,
    ...(basePack.weakFraming || []).map((r) => `- ${r}`),
    ``,
    `## From phone rater feedback (distilled)`,
    ``,
    `Bad **event** notes become avoid-rules; bad **prompt** notes become prompt guidance;`,
    `**Good** items become positive exemplars / locked prompt molds. Raw notes are not dumped here.`,
    ``,
    `### Avoid (from Bad event)`,
    ``,
  ];
  if (distilled.badEventRules.length) {
    for (const r of distilled.badEventRules) lines.push(`- ${r}`);
  } else {
    lines.push(`- _(none yet)_`);
  }
  lines.push(``, `### Prompt adjustments (from Bad prompt)`, ``);
  if (distilled.badPromptRules.length) {
    for (const r of distilled.badPromptRules) lines.push(`- ${r}`);
  } else {
    lines.push(`- _(none yet)_`);
  }
  lines.push(``, `### Weak framing / rewrite cues`, ``);
  if (distilled.weakFraming?.length) {
    for (const r of distilled.weakFraming) lines.push(`- ${r}`);
  } else {
    lines.push(`- _(none yet)_`);
  }
  lines.push(``, `### Positive exemplars (from Good)`, ``);
  if (distilled.goodTitles.length) {
    for (const t of distilled.goodTitles) lines.push(`- ${t}`);
  } else {
    lines.push(`- _(none yet)_`);
  }
  lines.push(``, `### Locked prompt molds (from Good)`, ``);
  if (distilled.goodPrompts.length) {
    for (const p of distilled.goodPrompts) lines.push(`- ${p}`);
  } else {
    lines.push(`- _(none yet)_`);
  }
  lines.push(``);
  return lines.join("\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      `Usage: node scripts/distill-rater-feedback.mjs [--from data/rater-feedback.json] [--dry-run]`
    );
    process.exit(0);
  }

  if (!fs.existsSync(args.from)) {
    console.error(`Missing feedback file: ${args.from}`);
    console.error(`Fetch first: HISTOTAP_ADMIN_SECRET=… npm run fetch:feedback`);
    process.exit(1);
  }
  if (!fs.existsSync(TASTE_PACK)) {
    console.error(`Missing taste pack: ${TASTE_PACK}`);
    process.exit(1);
  }

  const feedback = readJson(args.from);
  const ratings = feedback.ratings || feedback.events || [];
  const distilled = distillFeedbackRules(ratings);
  const basePack = readJson(TASTE_PACK);
  const nextPack =
    ratings.length > 0 ? applyRaterFeedbackToTastePack(basePack, ratings) : { ...basePack };
  if (ratings.length > 0) {
    nextPack.updatedAt = new Date().toISOString().slice(0, 10);
    nextPack.source = `${String(basePack.source || "taste pack").replace(
      / \+ distilled rater feedback \(\d+ ratings\)$/,
      ""
    )} + distilled rater feedback (${ratings.length} ratings)`;
    delete nextPack.raterFeedback;
  }

  const md = renderProfileMarkdown(nextPack, distilled, path.relative(ROOT, args.from));

  console.log(
    `Distilled ${ratings.length} ratings → ${distilled.badEventRules.length} event rules, ${distilled.badPromptRules.length} prompt rules, ${distilled.goodTitles.length} good titles`
  );

  if (args.dryRun) {
    console.log(md.slice(0, 800) + (md.length > 800 ? "\n…\n" : ""));
    return;
  }

  if (ratings.length > 0) {
    writeJson(TASTE_PACK, nextPack);
    console.log(`Updated ${path.relative(ROOT, TASTE_PACK)}`);
  } else {
    console.log(`No ratings yet — left ${path.relative(ROOT, TASTE_PACK)} unchanged`);
  }
  writeText(PROFILE_MD, md);
  console.log(`Updated ${path.relative(ROOT, PROFILE_MD)}`);
}

main();
