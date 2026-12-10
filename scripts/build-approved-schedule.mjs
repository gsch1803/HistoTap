/**
 * Build data/schedule.json from approvedEvents, starting at a given local date
 * (default: today). Stops when hard prompts run out (2 hard / day).
 *
 * Usage:
 *   node scripts/build-approved-schedule.mjs
 *   node scripts/build-approved-schedule.mjs --start=2026-12-10
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DIFFICULTY_PATTERN, ERAS } from "../src/config.js";
import {
  dateForPuzzleNumber,
  puzzleNumberForDate,
} from "../src/puzzle2.js";
import { hashString, mulberry32 } from "../src/range.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TUTORIAL_ID = "tutorial-WWII";

function parseArgs(argv) {
  let start = null;
  for (const a of argv) {
    if (a.startsWith("--start=")) {
      const [y, m, d] = a
        .slice("--start=".length)
        .split("-")
        .map((n) => Number(n));
      if ([y, m, d].every((n) => Number.isFinite(n))) {
        start = { year: y, month: m, day: d };
      }
    }
  }
  return { start };
}

function ymdLabel(ymd) {
  const m = String(ymd.month).padStart(2, "0");
  const d = String(ymd.day).padStart(2, "0");
  return `${ymd.year}-${m}-${d}`;
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Deal one day: DIFFICULTY_PATTERN slots. Place scarcer eras first into any
 * open slot they can fill, then fill leftovers preferring unused eras.
 * @param {object[]} pool
 * @param {Set<string>} used
 * @param {number} seed
 * @returns {object[] | null}
 */
function dealDay(pool, used, seed) {
  const rng = mulberry32(seed >>> 0);
  /** @type {object[]} */
  const available = pool.filter((e) => !used.has(e.id));
  if (available.length < DIFFICULTY_PATTERN.length) return null;

  const take = (pred) => {
    const cands = available.filter(pred);
    if (!cands.length) return null;
    const pick = cands[Math.floor(rng() * cands.length)];
    const idx = available.findIndex((e) => e.id === pick.id);
    if (idx >= 0) available.splice(idx, 1);
    return pick;
  };

  const remainingFor = (era) => available.filter((e) => e.era === era).length;
  const erasByScarcity = shuffle([...ERAS], rng).sort(
    (a, b) => remainingFor(a) - remainingFor(b)
  );

  /** @type {(object | null)[]} */
  const slots = DIFFICULTY_PATTERN.map(() => null);

  // Pass 1: seat scarce eras into any open difficulty slot they can fill.
  for (const era of erasByScarcity) {
    if (remainingFor(era) <= 0) continue;
    const open = shuffle(
      slots.map((_, i) => i).filter((i) => !slots[i]),
      rng
    );
    for (const i of open) {
      const pick = take(
        (e) => e.era === era && e.difficulty === DIFFICULTY_PATTERN[i]
      );
      if (pick) {
        slots[i] = pick;
        break;
      }
    }
  }

  // Pass 2: fill remaining difficulty slots; prefer eras not already used today.
  for (let i = 0; i < slots.length; i++) {
    if (slots[i]) continue;
    const difficulty = DIFFICULTY_PATTERN[i];
    const usedEras = new Set(slots.filter(Boolean).map((e) => e.era));
    const eraOrder = shuffle([...ERAS], rng).sort((a, b) => {
      const aUsed = usedEras.has(a) ? 1 : 0;
      const bUsed = usedEras.has(b) ? 1 : 0;
      if (aUsed !== bUsed) return aUsed - bUsed;
      return remainingFor(a) - remainingFor(b);
    });
    let pick = null;
    for (const era of eraOrder) {
      pick = take((e) => e.difficulty === difficulty && e.era === era);
      if (pick) break;
    }
    if (!pick) pick = take((e) => e.difficulty === difficulty);
    if (!pick) return null;
    slots[i] = pick;
  }

  for (const item of slots) used.add(item.id);
  return /** @type {object[]} */ (slots);
}

const { start: startArg } = parseArgs(process.argv.slice(2));
const startYmd = startArg ?? {
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
  day: new Date().getDate(),
};
const startPuzzle = puzzleNumberForDate(startYmd);

const approved = JSON.parse(
  readFileSync(join(root, "data/approvedEvents.json"), "utf8")
);
const events = JSON.parse(readFileSync(join(root, "data/events.json"), "utf8"));
const approvedIds = new Set(
  (approved.events || []).map((e) => e?.id).filter(Boolean)
);
const pool = events.filter(
  (e) =>
    approvedIds.has(e.id) &&
    e.id !== TUTORIAL_ID &&
    e.status === "verified" &&
    e.difficulty !== "unrated"
);

const hardCount = pool.filter((e) => e.difficulty === "hard").length;
const maxDays = Math.floor(hardCount / 2);

const used = new Set();
/** @type {Record<string, string[]>} */
const schedule = {};
/** @type {{ puzzle: number, date: string, ids: string[], erasUnique: boolean }[]} */
const days = [];

for (let i = 0; i < maxDays; i++) {
  const puzzleNumber = startPuzzle + i;
  const seed = hashString(`approved-schedule:v2:${puzzleNumber}`);
  const dealt = dealDay(pool, used, seed);
  if (!dealt) break;
  const ids = dealt.map((e) => e.id);
  const eras = new Set(dealt.map((e) => e.era));
  schedule[String(puzzleNumber)] = ids;
  days.push({
    puzzle: puzzleNumber,
    date: ymdLabel(dateForPuzzleNumber(puzzleNumber)),
    ids,
    erasUnique: eras.size === ERAS.length,
  });
}

const outPath = join(root, "data/schedule.json");
writeFileSync(outPath, `${JSON.stringify(schedule, null, 2)}\n`, "utf8");

const leftover = {
  easy: pool.filter((e) => e.difficulty === "easy" && !used.has(e.id)).length,
  medium: pool.filter((e) => e.difficulty === "medium" && !used.has(e.id))
    .length,
  hard: pool.filter((e) => e.difficulty === "hard" && !used.has(e.id)).length,
};

console.log(
  JSON.stringify(
    {
      start: ymdLabel(startYmd),
      startPuzzle,
      days: days.length,
      end: days.at(-1)?.date ?? null,
      endPuzzle: days.at(-1)?.puzzle ?? null,
      fullEraDays: days.filter((d) => d.erasUnique).length,
      hardAvailable: hardCount,
      leftover,
      wrote: "data/schedule.json",
    },
    null,
    2
  )
);
