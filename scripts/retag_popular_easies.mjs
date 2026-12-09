#!/usr/bin/env node
/** Retag obscure easies; keep prehistory almost never easy; add famous replacements. */
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const path = join(dirname(fileURLToPath(import.meta.url)), "../data/events.json");
const events = JSON.parse(fs.readFileSync(path, "utf8"));
const byId = new Map(events.map((e) => [e.id, e]));

function setDiff(id, difficulty) {
  const e = byId.get(id);
  if (!e) throw new Error(`missing ${id}`);
  e.difficulty = difficulty;
}

// Prehistory: only Lascaux stays easy.
setDiff("altamira-cave", "medium");
setDiff("sulawesi-pig-art", "hard");
setDiff("hohle-fels-flute", "hard");

// Obscure ancient_early easy → medium; promote famous Stonehenge.
setDiff("newgrange-passage", "medium");
setDiff("stonehenge-sarsen", "easy");

function story(text) {
  return text.trim().replace(/\s+/g, " ");
}

const added = [
  {
    id: "wright-first-flight",
    event:
      "The Wright brothers make the first sustained powered airplane flights at Kitty Hawk, North Carolina",
    answer: { amount: 1903, unit: "CE" },
    era: "recent",
    difficulty: "easy",
    type: "science_tech",
    region: "North America",
    emoji: "✈️",
    story: story(
      `On the Outer Banks dunes, Orville and Wilbur Wright flew a wood-and-fabric flyer in short hops that proved controlled powered flight was possible. The December flights at Kill Devil Hills launched the airplane age and turned two bicycle builders into symbols of American invention.`
    ),
    source: {
      title: "Wright brothers — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Wright_brothers",
    },
    status: "draft",
  },
  {
    id: "declaration-independence",
    event:
      "The Continental Congress adopts the Declaration of Independence in Philadelphia",
    answer: { amount: 1776, unit: "CE" },
    era: "recent",
    difficulty: "easy",
    type: "politics",
    region: "North America",
    emoji: "📜",
    story: story(
      `Delegates in Philadelphia approved a statement asserting that the thirteen colonies were free states independent of Britain. Drafted chiefly by Thomas Jefferson, the Declaration became a founding text of the United States and a global reference point for later independence movements.`
    ),
    source: {
      title: "United States Declaration of Independence — Wikipedia",
      url: "https://en.wikipedia.org/wiki/United_States_Declaration_of_Independence",
    },
    status: "draft",
  },
  {
    id: "tutankhamun-tomb",
    event:
      "Howard Carter opens the nearly intact tomb of Tutankhamun in Egypt’s Valley of the Kings",
    answer: { amount: 1922, unit: "CE" },
    era: "recent",
    difficulty: "easy",
    type: "exploration",
    region: "Africa",
    emoji: "⚱️",
    story: story(
      `After years of digging for Lord Carnarvon, Howard Carter found sealed doorways in the Valley of the Kings. The largely undisturbed tomb of the boy king Tutankhamun, packed with funerary treasures, ignited a worldwide Egyptomania and remains among archaeology’s most famous discoveries.`
    ),
    source: {
      title: "Tutankhamun — Wikipedia",
      url: "https://en.wikipedia.org/wiki/Tutankhamun",
    },
    status: "draft",
  },
];

for (const e of added) {
  if (byId.has(e.id)) throw new Error(`dup ${e.id}`);
  events.push(e);
  byId.set(e.id, e);
}

// Schedule puzzle 4 uses stonehenge as medium in slot 3 — now easy. Fix schedule.
const schedulePath = join(dirname(fileURLToPath(import.meta.url)), "../data/schedule.json");
const schedule = JSON.parse(fs.readFileSync(schedulePath, "utf8"));
// Pattern: easy, easy, medium, hard, hard
// Puzzle 5 has stonehenge-sarsen in medium slot — replace with catalhoyuk or chauvet or venus or altamira
for (const [key, ids] of Object.entries(schedule)) {
  if (ids[2] === "stonehenge-sarsen") {
    ids[2] = "altamira-cave"; // medium prehistory — wait eras must be unique
    // puzzle 5: columbus recent, lascaux prehistory, stonehenge ae, trojan al, edict pc
    // If we replace stonehenge (ae medium) with catalhoyuk (ae medium) — same era OK
    ids[2] = "catalhoyuk";
  }
}

fs.writeFileSync(path, JSON.stringify(events, null, 2) + "\n");
fs.writeFileSync(schedulePath, JSON.stringify(schedule, null, 2) + "\n");

const counts = { easy: 0, medium: 0, hard: 0 };
const preEasy = [];
for (const e of events) {
  counts[e.difficulty]++;
  if (e.era === "prehistory" && e.difficulty === "easy") preEasy.push(e.id);
}
console.log(counts, "prehistory easy:", preEasy);
console.log("events", events.length);
