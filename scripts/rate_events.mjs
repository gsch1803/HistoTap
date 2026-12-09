#!/usr/bin/env node
/**
 * Terminal event rater: ↑/y like, ↓/n dislike, →/s skip, ←/u undo, q quit, e export.
 * Usage: node scripts/rate_events.mjs
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const candidatesPath = path.join(root, "data/event-candidates.json");
const outPath = path.join(root, "data/event-candidate-ratings.json");

const data = JSON.parse(fs.readFileSync(candidatesPath, "utf8"));
const events = data.events || [];
let ratings = {};
if (fs.existsSync(outPath)) {
  try {
    ratings = JSON.parse(fs.readFileSync(outPath, "utf8")).ratings || {};
  } catch {
    ratings = {};
  }
}

const queue = [
  ...events.filter((e) => ratings[e.id] == null).map((e) => e.id),
  ...events.filter((e) => ratings[e.id] != null).map((e) => e.id),
];
let i = 0;
const hist = [];

function save() {
  const liked = [];
  const disliked = [];
  for (const e of events) {
    if (ratings[e.id] === 1) liked.push(e);
    if (ratings[e.id] === -1) disliked.push(e);
  }
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        ratings,
        liked,
        disliked,
        counts: {
          likes: liked.length,
          dislikes: disliked.length,
          rated: liked.length + disliked.length,
          total: events.length,
        },
      },
      null,
      2
    ) + "\n"
  );
}

function show() {
  console.clear();
  const id = queue[i];
  if (!id || i >= queue.length) {
    save();
    console.log("Done.\n");
    console.log(`Saved → ${outPath}`);
    console.log(
      `likes ${Object.values(ratings).filter((v) => v === 1).length} · dislikes ${Object.values(ratings).filter((v) => v === -1).length}`
    );
    process.exit(0);
  }
  const e = events.find((x) => x.id === id);
  const mark = ratings[id] === 1 ? " [LIKED]" : ratings[id] === -1 ? " [DISLIKED]" : "";
  const rated = Object.keys(ratings).length;
  console.log(`EVENT ${i + 1}/${queue.length} · rated ${rated}/${events.length}${mark}\n`);
  console.log("═".repeat(72));
  console.log(e.title);
  console.log("─".repeat(72));
  console.log(`WHY IT MATTERS: ${e.significance}`);
  console.log("─".repeat(72));
  console.log(`when:        ${e.when?.label || ""}`);
  console.log(`era:         ${e.era}`);
  console.log(`type:        ${e.type}`);
  console.log(`region:      ${e.region}  (${e.geography || ""})`);
  console.log(`scale:       ${e.scale}`);
  console.log(`domain:      ${(e.domain || []).join(", ")}`);
  console.log(`importance:  ${e.importance}/5`);
  console.log(`popularity:  ${e.popularity}/5`);
  console.log(`actorKind:   ${e.actorKind}`);
  console.log(`stakes:      ${e.stakes}`);
  console.log("═".repeat(72));
  console.log("\n↑/y like · ↓/n dislike · →/s skip · ←/u undo · e save · q quit\n");
}

function rate(v) {
  const id = queue[i];
  if (!id) return;
  ratings[id] = v;
  hist.push(id);
  save();
  i++;
  show();
}

function skip() {
  hist.push(queue[i]);
  i++;
  show();
}

function undo() {
  const prev = hist.pop();
  if (!prev) return;
  delete ratings[prev];
  save();
  i = queue.indexOf(prev);
  if (i < 0) i = 0;
  show();
}

readline.emitKeypressEvents(process.stdin);
if (process.stdin.isTTY) process.stdin.setRawMode(true);

show();
process.stdin.on("keypress", (_str, key) => {
  if (!key) return;
  if (key.ctrl && key.name === "c") process.exit(0);
  if (key.name === "q" || key.name === "escape") {
    save();
    console.log(`\nSaved → ${outPath}`);
    process.exit(0);
  }
  if (key.name === "e") {
    save();
    console.log(`\n(exported) ${outPath}\n`);
    setTimeout(show, 600);
    return;
  }
  if (key.name === "up" || key.name === "y") return rate(1);
  if (key.name === "down" || key.name === "n") return rate(-1);
  if (key.name === "right" || key.name === "s") return skip();
  if (key.name === "left" || key.name === "u" || key.name === "backspace") return undo();
});
