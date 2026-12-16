#!/usr/bin/env node
/**
 * Taste-fit event/prompt generator for HistoTap.
 *
 * Loads a compact taste pack + seen-events index (not the full chat/profile dump),
 * allocates era quotas (~20/20/20/40), calls an LLM when OPENAI_API_KEY is set,
 * then novelty-filters and writes JSON (+ optional markdown).
 *
 * Usage:
 *   npm run generate:events -- --n 10
 *   npm run generate:events -- --n 10 --md
 *   npm run generate:events -- --n 10 --emit-prompt
 *   npm run generate:events -- --apply path/to/model-response.json --n 10
 *
 * Env:
 *   OPENAI_API_KEY   optional; enables live generation
 *   OPENAI_MODEL     default gpt-4o-mini
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ERA_KEYS,
  allocateEraCounts,
  buildModelMessages,
  buildSeenLookup,
  candidatesToMarkdown,
  eraKeyFromLabel,
  lintPrompt,
  normalizeKey,
  noveltyHit,
  readJson,
  sampleAvoidList,
  stampIso,
  writeJson,
  writeText,
} from "./lib/eventGeneratorShared.mjs";
import {
  banLookupFromPack,
  isBannedCandidate,
} from "./lib/eventFeedback.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TASTE_PACK = path.join(ROOT, "data/generator/taste-pack.json");
const SEEN = path.join(ROOT, "data/generator/seen-events.json");
const OUT_DIR = path.join(ROOT, "data/generator/out");

function parseArgs(argv) {
  const out = {
    n: 10,
    md: false,
    emitPrompt: false,
    apply: null,
    outDir: OUT_DIR,
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    avoidLimit: 120,
    batchId: null,
    allowLint: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--n") out.n = Math.max(1, Number(argv[++i]) || 10);
    else if (a === "--md") out.md = true;
    else if (a === "--emit-prompt") out.emitPrompt = true;
    else if (a === "--apply") out.apply = argv[++i];
    else if (a === "--out") out.outDir = path.resolve(argv[++i]);
    else if (a === "--model") out.model = argv[++i];
    else if (a === "--avoid-limit") out.avoidLimit = Number(argv[++i]) || 120;
    else if (a === "--batch-id") out.batchId = argv[++i];
    else if (a === "--allow-lint") out.allowLint = true;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

function slugBatchId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `gen-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

async function callOpenAI({ system, user, model, n }) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("OPENAI_API_KEY not set");
  }
  const body = {
    model,
    temperature: 0.85,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      {
        role: "user",
        content:
          user +
          `\n\nRespond with JSON only: {"candidates":[...]} with exactly ${n} items.`,
      },
    ],
  };
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OpenAI ${res.status}: ${text.slice(0, 500)}`);
  }
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || "";
  return parseCandidatesJson(content);
}

function parseCandidatesJson(content) {
  let raw = String(content || "").trim();
  if (raw.startsWith("```")) {
    raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.candidates)) return parsed.candidates;
  if (Array.isArray(parsed.events)) return parsed.events;
  throw new Error("Model JSON missing candidates array");
}

function loadApplyFile(filePath) {
  const data = readJson(filePath);
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.candidates)) return data.candidates;
  if (Array.isArray(data.events)) return data.events;
  if (typeof data.content === "string") return parseCandidatesJson(data.content);
  throw new Error(`Cannot find candidates in ${filePath}`);
}

function normalizeCandidate(c, i) {
  const eraLabel = c.era || c.eraLabel || "";
  const year = c.year || c.when || {};
  const yearRange = c.yearRange || c.range || null;
  const id =
    c.id ||
    `gen_${String(c.title || "event")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 48)}`;
  const out = {
    id,
    era: eraLabel,
    title: c.title || c.event || `Candidate ${i + 1}`,
    year: {
      amount: year.amount ?? year.value ?? null,
      unit: year.unit || "CE",
      label: year.label || null,
    },
    prompt: c.prompt || c.question || "",
    theme: c.theme || c.type || null,
    why: c.why || c.significance || null,
  };
  if (!out.year.label && out.year.amount != null) {
    out.year.label = `${out.year.amount} ${out.year.unit}`;
  }
  if (
    yearRange &&
    (yearRange.minAmount != null || yearRange.from != null)
  ) {
    const minAmount = yearRange.minAmount ?? yearRange.from?.amount;
    const maxAmount = yearRange.maxAmount ?? yearRange.to?.amount;
    const unit = yearRange.unit || yearRange.from?.unit || out.year.unit;
    out.yearRange = {
      minAmount,
      maxAmount,
      unit,
      label:
        yearRange.label ||
        (minAmount != null && maxAmount != null
          ? `${minAmount}–${maxAmount} ${unit}`
          : null),
    };
  }
  return out;
}

function selectCandidates({ raw, n, eraCounts, lookup, tastePack, allowLint }) {
  const rejected = [];
  const buckets = Object.fromEntries(ERA_KEYS.map((k) => [k, []]));
  const overflow = [];
  const batchTitles = new Set();
  const batchIds = new Set();
  const banLookup = banLookupFromPack(tastePack);

  // Clone lookup sets so we can add batch accepts
  const live = {
    ids: new Set(lookup.ids),
    titles: new Set(lookup.titles),
    aliases: new Set(lookup.aliases),
  };

  for (const [i, item] of raw.entries()) {
    const c = normalizeCandidate(item, i);
    const eraKey = eraKeyFromLabel(c.era);
    if (!eraKey) {
      rejected.push({ id: c.id, title: c.title, reason: "bad_era", era: c.era });
      continue;
    }
    c.era = tastePack.eraLabels?.[eraKey] || c.era;
    c.eraKey = eraKey;

    if (!c.prompt || !c.title) {
      rejected.push({ id: c.id, title: c.title, reason: "missing_fields" });
      continue;
    }

    const lint = lintPrompt(c.prompt);
    c.lint = lint;
    if (lint.length && !allowLint) {
      rejected.push({ id: c.id, title: c.title, reason: "lint", lint });
      continue;
    }

    const banned = isBannedCandidate(c, banLookup);
    if (banned.hit) {
      rejected.push({ id: c.id, title: c.title, reason: "banned", detail: banned });
      continue;
    }

    const hit = noveltyHit(c, live);
    if (hit.hit) {
      rejected.push({ id: c.id, title: c.title, reason: "seen", detail: hit });
      continue;
    }

    const tKey = normalizeKey(c.title);
    const iKey = normalizeKey(c.id);
    if ((tKey && batchTitles.has(tKey)) || (iKey && batchIds.has(iKey))) {
      rejected.push({ id: c.id, title: c.title, reason: "batch_dupe" });
      continue;
    }

    if (tKey) batchTitles.add(tKey);
    if (iKey) batchIds.add(iKey);
    if (tKey) live.titles.add(tKey);
    if (iKey) live.ids.add(iKey);

    if (buckets[eraKey].length < (eraCounts[eraKey] || 0)) {
      buckets[eraKey].push(c);
    } else {
      overflow.push(c);
    }
  }

  const accepted = [];
  for (const k of ERA_KEYS) {
    accepted.push(...buckets[k]);
  }
  // Fill shortfall from overflow (any era) then stop at n
  for (const c of overflow) {
    if (accepted.length >= n) {
      rejected.push({ id: c.id, title: c.title, reason: "over_n" });
      continue;
    }
    // Prefer filling eras still short
    const short = ERA_KEYS.find(
      (k) =>
        accepted.filter((x) => x.eraKey === k).length < (eraCounts[k] || 0)
    );
    if (short && c.eraKey !== short) {
      // keep as overflow filler only if we still need count
    }
    accepted.push(c);
  }

  // Truncate if somehow over
  while (accepted.length > n) {
    const c = accepted.pop();
    rejected.push({ id: c.id, title: c.title, reason: "trim" });
  }

  const perEra = Object.fromEntries(ERA_KEYS.map((k) => [k, 0]));
  for (const c of accepted) perEra[c.eraKey] = (perEra[c.eraKey] || 0) + 1;

  // Strip internal eraKey from output
  const cleaned = accepted.map(({ eraKey, ...rest }) => rest);

  return { accepted: cleaned, rejected, perEra };
}

function estimateTokens(text) {
  // Rough heuristic ~4 chars/token
  return Math.ceil(String(text).length / 4);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`HistoTap taste-fit event generator

Usage:
  node scripts/generate-events.mjs --n 10 [--md] [--emit-prompt]
  node scripts/generate-events.mjs --apply response.json --n 10 [--md]
  npm run generate:events -- --n 10

Options:
  --n N              number of candidates (default 10)
  --md               also write markdown
  --emit-prompt      write compact prompt files only (no API call)
  --apply FILE       filter/normalize a model JSON response
  --out DIR          output directory (default data/generator/out)
  --model NAME       OpenAI model (default gpt-4o-mini)
  --avoid-limit N    max seen titles sent to the model (default 120)
  --batch-id ID      output filename stem
  --allow-lint       keep prompts that fail mechanical lint

Requires OPENAI_API_KEY for live generation (unless --emit-prompt or --apply).
`);
    process.exit(0);
  }

  if (!fs.existsSync(TASTE_PACK)) {
    throw new Error(`Missing taste pack: ${TASTE_PACK}`);
  }
  if (!fs.existsSync(SEEN)) {
    throw new Error(
      `Missing seen index: ${SEEN}\nRun: npm run generate:events:seen`
    );
  }

  const tastePack = readJson(TASTE_PACK);
  const seen = readJson(SEEN);
  const eraCounts = allocateEraCounts(args.n, tastePack.eraQuotas);
  const avoidTitles = sampleAvoidList(seen, args.avoidLimit);
  const { system, user } = buildModelMessages({
    tastePack,
    eraCounts,
    avoidTitles,
    n: args.n,
  });
  const batchId = args.batchId || slugBatchId();
  const outDir = args.outDir;
  fs.mkdirSync(outDir, { recursive: true });

  const promptMeta = {
    batchId,
    n: args.n,
    eraCounts,
    avoidCount: avoidTitles.length,
    approxTokens: {
      system: estimateTokens(system),
      user: estimateTokens(user),
      total: estimateTokens(system) + estimateTokens(user),
    },
    tastePackVersion: tastePack.version,
    seenUpdatedAt: seen.updatedAt,
  };

  writeText(path.join(outDir, `${batchId}.system.txt`), system);
  writeText(path.join(outDir, `${batchId}.user.txt`), user);
  writeJson(path.join(outDir, `${batchId}.request.json`), {
    ...promptMeta,
    system,
    user,
  });

  console.log(
    `Taste pack v${tastePack.version}; seen ${seen.count} events; era quotas ${JSON.stringify(eraCounts)}`
  );
  console.log(
    `Compact prompt ~${promptMeta.approxTokens.total} tokens (system ${promptMeta.approxTokens.system} + user ${promptMeta.approxTokens.user}); avoid list ${avoidTitles.length}`
  );

  if (args.emitPrompt) {
    console.log(`Wrote prompt files under ${path.relative(ROOT, outDir)} (${batchId}.*)`);
    console.log("No API call (--emit-prompt). Use --apply after you get model JSON.");
    return;
  }

  let raw;
  if (args.apply) {
    raw = loadApplyFile(path.resolve(args.apply));
    console.log(`Loaded ${raw.length} raw candidates from ${args.apply}`);
  } else if (process.env.OPENAI_API_KEY) {
    console.log(`Calling ${args.model}…`);
    // Ask for a few extras so novelty/era filter has headroom
    const askN = Math.min(args.n + Math.ceil(args.n * 0.5), args.n + 8);
    const eraCountsAsk = allocateEraCounts(askN, tastePack.eraQuotas);
    const msgs = buildModelMessages({
      tastePack,
      eraCounts: eraCountsAsk,
      avoidTitles,
      n: askN,
    });
    writeText(path.join(outDir, `${batchId}.system.txt`), msgs.system);
    writeText(path.join(outDir, `${batchId}.user.txt`), msgs.user);
    raw = await callOpenAI({
      system: msgs.system,
      user: msgs.user,
      model: args.model,
      n: askN,
    });
    writeJson(path.join(outDir, `${batchId}.raw.json`), { candidates: raw });
    console.log(`Model returned ${raw.length} candidates`);
  } else {
    console.error(`No OPENAI_API_KEY and no --apply.

Wrote compact prompt files:
  ${path.relative(ROOT, path.join(outDir, batchId + ".system.txt"))}
  ${path.relative(ROOT, path.join(outDir, batchId + ".user.txt"))}
  ${path.relative(ROOT, path.join(outDir, batchId + ".request.json"))}

Next:
  1) Paste system+user into a model chat, or export OPENAI_API_KEY and re-run
  2) Save the JSON response and run:
     npm run generate:events -- --apply response.json --n ${args.n} --md --batch-id ${batchId}
`);
    process.exitCode = 2;
    return;
  }

  const lookup = buildSeenLookup(seen);
  const { accepted, rejected, perEra } = selectCandidates({
    raw,
    n: args.n,
    eraCounts,
    lookup,
    tastePack,
    allowLint: args.allowLint,
  });

  const batch = {
    version: 1,
    batchId,
    generatedAt: stampIso(),
    count: accepted.length,
    requested: args.n,
    eraQuotas: eraCounts,
    eraFilled: perEra,
    tastePackVersion: tastePack.version,
    seenUpdatedAt: seen.updatedAt,
    promptTokensApprox: promptMeta.approxTokens,
    candidates: accepted,
    rejected: rejected.map(({ candidate, ...r }) => r),
  };

  const jsonPath = path.join(outDir, `${batchId}.json`);
  writeJson(jsonPath, batch);
  console.log(
    `Accepted ${accepted.length}/${args.n} (era fill ${JSON.stringify(perEra)}); rejected ${rejected.length}`
  );
  console.log(`Wrote ${path.relative(ROOT, jsonPath)}`);

  if (args.md) {
    const mdPath = path.join(outDir, `${batchId}.md`);
    writeText(mdPath, candidatesToMarkdown(batch));
    console.log(`Wrote ${path.relative(ROOT, mdPath)}`);
  }

  if (accepted.length < args.n) {
    console.warn(
      `Shortfall: got ${accepted.length} of ${args.n}. Re-run with API or a larger --apply set.`
    );
    process.exitCode = 1;
  }
}

// Remove dead filterAndBalance if present - actually it's in the file and unused.
// I'll clean that up with a rewrite of the middle section.

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
