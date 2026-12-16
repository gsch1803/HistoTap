#!/usr/bin/env node
/**
 * Validate events.json + schedule.json for HistoTap.
 *
 * Usage:
 *   node scripts/validate.mjs
 *   node scripts/validate.mjs --allow-draft
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

const ERAS = [
  "prehistory",
  "ancient_early",
  "ancient_late",
  "postclassical_early",
  "recent",
];
const DIFFICULTIES = ["easy", "medium", "hard", "unrated"];
const TYPES = [
  "war",
  "religion",
  "politics",
  "science_tech",
  "natural_history",
  "culture",
  "exploration",
  "disaster",
  "economy",
];
const UNITS = ["CE", "BCE", "kya", "mya", "bya"];
const PHRASINGS = [
  "named_actor",
  "battle",
  "founding",
  "invention",
  "discovery",
  "monument",
  "catastrophe",
  "natural_origin",
  "decree_reform",
  "cultural_work",
];
const REGIONS = [
  "Africa",
  "Asia",
  "Europe",
  "North America",
  "South America",
  "Oceania",
  "Global",
];
const DIFFICULTY_PATTERN = ["easy", "easy", "medium", "hard", "hard"];
const ERA_REFERENCE_YEAR = 2026;
const EMOJI_BLACKLIST = [
  "🦕",
  "🦖",
  "🗿",
  "🗽",
  "🎌",
  "🇪🇬",
  "🇨🇳",
  "🇺🇸",
  "🇬🇧",
  "🇫🇷",
  "🇩🇪",
  "🇯🇵",
  "🇷🇺",
  "🇮🇳",
  "🇧🇷",
  "🇦🇺",
  "🇨🇦",
  "🇮🇹",
  "🇪🇸",
  "🇬🇷",
  "🇹🇷",
  "🇮🇷",
  "🇮🇶",
  "🇮🇱",
  "🇵🇸",
  "🇺🇦",
  "🇰🇷",
  "🇰🇵",
  "🇲🇽",
  "🇿🇦",
];

const allowDraft = process.argv.includes("--allow-draft");

const errors = [];
const warnings = [];

function fail(msg) {
  errors.push(msg);
}
function warn(msg) {
  warnings.push(msg);
}

function answerToYearsAgo(answer, presentYear) {
  const { amount, unit } = answer;
  switch (unit) {
    case "CE":
      return presentYear - amount;
    case "BCE":
      return presentYear + amount - 1;
    case "kya":
      return amount * 1e3;
    case "mya":
      return amount * 1e6;
    case "bya":
      return amount * 1e9;
    default:
      throw new Error(`Unknown unit: ${unit}`);
  }
}

/**
 * Half-open era membership (absolute calendar via fixed ERA_REFERENCE_YEAR):
 *   prehistory:         older than 12,000 BCE
 *   ancient_early:      [12,000 BCE, 2,000 BCE)
 *   ancient_late:       [2,000 BCE, 1 CE)
 *   postclassical_early:[1 CE, 1000 CE)
 *   recent:             [1000 CE, today]
 */
function eraForAnswer(answer, refYear = ERA_REFERENCE_YEAR) {
  const y = answerToYearsAgo(answer, refYear);
  const bce = (n) => answerToYearsAgo({ amount: n, unit: "BCE" }, refYear);
  const ce = (n) => answerToYearsAgo({ amount: n, unit: "CE" }, refYear);
  if (y > bce(12000)) return "prehistory";
  if (y > bce(2000)) return "ancient_early";
  if (y > ce(1)) return "ancient_late";
  if (y > ce(1000)) return "postclassical_early";
  return "recent";
}

function wordCount(s) {
  return String(s || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

const events = JSON.parse(readFileSync(join(root, "data/events.json"), "utf8"));
const schedule = JSON.parse(readFileSync(join(root, "data/schedule.json"), "utf8"));

if (!Array.isArray(events)) fail("events.json must be an array");

const ids = new Set();
const byId = new Map();

for (const item of events) {
  if (!item || typeof item !== "object") {
    fail("Event entry is not an object");
    continue;
  }
  const req = [
    "id",
    "event",
    "answer",
    "era",
    "difficulty",
    "type",
    "region",
    "emoji",
    "story",
    "source",
    "status",
  ];
  for (const k of req) {
    if (item[k] == null || item[k] === "") fail(`Event missing ${k}: ${item.id || "(unknown)"}`);
  }
  if (ids.has(item.id)) fail(`Duplicate id: ${item.id}`);
  ids.add(item.id);
  byId.set(item.id, item);

  if (!ERAS.includes(item.era)) fail(`${item.id}: invalid era ${item.era}`);
  if (!DIFFICULTIES.includes(item.difficulty))
    fail(`${item.id}: invalid difficulty ${item.difficulty}`);
  if (!TYPES.includes(item.type)) fail(`${item.id}: invalid type ${item.type}`);
  if (!["draft", "verified"].includes(item.status))
    fail(`${item.id}: invalid status ${item.status}`);
  if (!REGIONS.includes(item.region)) {
    fail(`${item.id}: invalid region ${item.region}`);
  }
  if (!Number.isInteger(item.importance) || item.importance < 1 || item.importance > 5) {
    fail(`${item.id}: importance must be integer 1–5`);
  }
  if (!Number.isInteger(item.popularity) || item.popularity < 1 || item.popularity > 5) {
    fail(`${item.id}: popularity must be integer 1–5`);
  }
  if (!PHRASINGS.includes(item.phrasing)) {
    fail(`${item.id}: invalid phrasing ${item.phrasing}`);
  }

  const ans = item.answer;
  if (!ans || !UNITS.includes(ans.unit) || typeof ans.amount !== "number") {
    fail(`${item.id}: invalid answer`);
  } else {
    if (ans.unit === "CE" || ans.unit === "BCE") {
      if (!Number.isInteger(ans.amount) || ans.amount < 1) {
        fail(`${item.id}: CE/BCE amount must be integer >= 1 (no year 0)`);
      }
    }
    // Optional inclusive year window: minAmount/maxAmount and/or range.from/to.
    const hasMinMax =
      ans.minAmount != null ||
      ans.maxAmount != null ||
      (ans.range && (ans.range.from || ans.range.to));
    if (hasMinMax) {
      const fromAmt =
        ans.range?.from?.amount != null
          ? Number(ans.range.from.amount)
          : ans.minAmount != null
            ? Number(ans.minAmount)
            : null;
      const toAmt =
        ans.range?.to?.amount != null
          ? Number(ans.range.to.amount)
          : ans.maxAmount != null
            ? Number(ans.maxAmount)
            : null;
      const fromUnit = ans.range?.from?.unit || ans.unit;
      const toUnit = ans.range?.to?.unit || ans.unit;
      if (
        !Number.isFinite(fromAmt) ||
        !Number.isFinite(toAmt) ||
        !UNITS.includes(fromUnit) ||
        !UNITS.includes(toUnit)
      ) {
        fail(`${item.id}: ranged answer needs finite min/max (or range.from/to)`);
      } else if (fromUnit !== toUnit) {
        fail(`${item.id}: ranged answer units must match (${fromUnit} vs ${toUnit})`);
      } else if (fromAmt === toAmt) {
        warn(`${item.id}: ranged answer has identical endpoints (use a point amount)`);
      } else {
        if (
          (fromUnit === "CE" || fromUnit === "BCE") &&
          (!Number.isInteger(fromAmt) ||
            !Number.isInteger(toAmt) ||
            fromAmt < 1 ||
            toAmt < 1)
        ) {
          fail(`${item.id}: CE/BCE range amounts must be integers >= 1`);
        }
        // Keep amount inside the inclusive window (midpoint convention for analytics).
        const lo = Math.min(fromAmt, toAmt);
        const hi = Math.max(fromAmt, toAmt);
        if (ans.amount < lo || ans.amount > hi) {
          fail(
            `${item.id}: answer.amount ${ans.amount} must lie within range [${lo}, ${hi}]`
          );
        }
      }
    }
    const computed = eraForAnswer(ans);
    if (computed !== item.era) {
      fail(
        `${item.id}: answer falls in era "${computed}" but labeled "${item.era}" (refYear=${ERA_REFERENCE_YEAR})`
      );
    }
  }

  if (!item.source?.title || !item.source?.url) {
    warn(`${item.id}: story/source incomplete (missing source title or url)`);
  } else if (!/^https?:\/\//i.test(item.source.url)) {
    warn(`${item.id}: source url should be http(s)`);
  }

  if (!item.story || !String(item.story).trim()) {
    warn(`${item.id}: missing story`);
  } else {
    const wc = wordCount(item.story);
    if (wc < 40 || wc > 60) {
      warn(`${item.id}: story has ${wc} words (expected 40–60)`);
    }
  }

  if (EMOJI_BLACKLIST.includes(item.emoji)) {
    warn(`${item.id}: emoji ${item.emoji} is on the era/identity blacklist`);
  }

  if (item.image != null) {
    const img = item.image;
    if (typeof img !== "object" || !img.src || !img.alt) {
      fail(`${item.id}: image must be { src, alt, credit? }`);
    } else if (!String(img.src).startsWith("media/")) {
      warn(`${item.id}: image.src should be a local media/ path (lazy-loaded on reveal)`);
    } else {
      const imgPath = join(root, img.src);
      if (!existsSync(imgPath)) {
        fail(`${item.id}: image file missing at ${img.src}`);
      }
    }
  }

  // Event text should not obviously reveal a year numeral matching the answer
  if (ans && item.event) {
    const amountStr = String(ans.amount);
    if (amountStr.length >= 3 && item.event.includes(amountStr)) {
      warn(`${item.id}: event text contains answer amount "${amountStr}"`);
    }
  }
}

// Schedule checks
if (!schedule || typeof schedule !== "object") {
  fail("schedule.json must be an object");
} else {
  for (const [key, idsArr] of Object.entries(schedule)) {
    if (!/^\d+$/.test(key) || Number(key) < 0) {
      fail(`schedule key must be puzzle number >= 0, got "${key}"`);
      continue;
    }
    if (!Array.isArray(idsArr) || idsArr.length !== 5) {
      fail(`puzzle ${key}: must have exactly 5 item ids`);
      continue;
    }

    const erasSeen = new Set();
    for (let i = 0; i < 5; i++) {
      const id = idsArr[i];
      const item = byId.get(id);
      if (!item) {
        fail(`puzzle ${key}: unknown id "${id}"`);
        continue;
      }
      if (item.status === "draft" && !allowDraft) {
        fail(
          `puzzle ${key}: scheduled draft item "${id}" (use --allow-draft while seeding)`
        );
      }
      if (item.difficulty !== DIFFICULTY_PATTERN[i]) {
        fail(
          `puzzle ${key} slot ${i + 1}: expected difficulty ${DIFFICULTY_PATTERN[i]}, got ${item.difficulty} (${id})`
        );
      }
      if (erasSeen.has(item.era)) {
        // Approved-pool schedules can exhaust scarce eras (e.g. ancient_early)
        // before hard prompts run out — warn, don't block the calendar.
        warn(`puzzle ${key}: duplicate era ${item.era}`);
      }
      erasSeen.add(item.era);
    }
    for (const era of ERAS) {
      if (!erasSeen.has(era)) warn(`puzzle ${key}: missing era ${era}`);
    }
  }
}

if (warnings.length) {
  console.log("Warnings:");
  for (const w of warnings) console.log(`  ⚠ ${w}`);
  console.log("");
}

if (errors.length) {
  console.error("Validation FAILED:");
  for (const e of errors) console.error(`  ✖ ${e}`);
  process.exit(1);
}

console.log(
  `Validation OK (${events.length} events, ${Object.keys(schedule).length} puzzles)${allowDraft ? " [--allow-draft]" : ""}`
);
