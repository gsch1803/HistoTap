/**
 * Keyboard prompt-taste trainer: rate events ↑/↓ to bias random deals.
 */

import { difficultyLabel } from "./scoring.js";
import {
  buildTasteExport,
  clearAllTaste,
  clearEventRating,
  rateEvent,
  readTaste,
  summarizeTaste,
} from "./tasteStore.js";

const ERA_LABELS = {
  prehistory: "Prehistory",
  ancient_early: "Ancient (early)",
  ancient_late: "Ancient (late)",
  postclassical_early: "Postclassical (early)",
  recent: "Recent",
};

const root = document.getElementById("taste-app");
/** @type {object[]} */
let events = [];
/** @type {string[]} */
let queue = [];
let index = 0;
/** @type {string[]} */
let history = [];

boot().catch((err) => {
  console.error(err);
  if (root) {
    root.innerHTML = `<section class="taste-card"><h1>Couldn’t load prompts</h1><p>${escapeHtml(
      String(err.message || err)
    )}</p></section>`;
  }
});

async function boot() {
  const res = await fetch("./data/events.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`events.json ${res.status}`);
  events = await res.json();
  rebuildQueue();
  render();
  window.addEventListener("keydown", onKey);
}

function rebuildQueue() {
  const taste = readTaste();
  // Unrated first (shuffled), then already-rated for optional revisit at end.
  const unrated = shuffle(
    events.filter((e) => taste.ratings[e.id] == null).map((e) => e.id)
  );
  const rated = shuffle(
    events.filter((e) => taste.ratings[e.id] != null).map((e) => e.id)
  );
  queue = [...unrated, ...rated];
  index = 0;
  history = [];
}

function currentEvent() {
  const id = queue[index];
  return events.find((e) => e.id === id) || null;
}

function onKey(ev) {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const tag = (ev.target && ev.target.tagName) || "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

  if (ev.key === "ArrowUp") {
    ev.preventDefault();
    rate(1);
  } else if (ev.key === "ArrowDown") {
    ev.preventDefault();
    rate(-1);
  } else if (ev.key === "ArrowRight") {
    ev.preventDefault();
    skip();
  } else if (ev.key === "ArrowLeft") {
    ev.preventDefault();
    undo();
  }
}

/** @param {1 | -1} rating */
function rate(rating) {
  const ev = currentEvent();
  if (!ev) return;
  rateEvent(ev.id, rating);
  history.push(ev.id);
  advance();
}

function skip() {
  const ev = currentEvent();
  if (!ev) return;
  history.push(ev.id);
  advance();
}

function undo() {
  const prevId = history.pop();
  if (!prevId) return;
  clearEventRating(prevId);
  const at = queue.indexOf(prevId);
  if (at >= 0) index = at;
  render();
}

function advance() {
  if (index < queue.length - 1) index += 1;
  else index = queue.length; // done
  render();
}

function render() {
  if (!root) return;
  const taste = readTaste();
  const summary = summarizeTaste(events, taste);
  const ev = currentEvent();
  const done = !ev || index >= queue.length;

  const progress = `${summary.rated} rated · ${summary.likes}↑ ${summary.dislikes}↓ · ${
    events.length - summary.rated
  } left`;

  if (done) {
    root.innerHTML = `
      <section class="taste-card taste-done">
        <p class="taste-progress">${escapeHtml(progress)}</p>
        <h1>Taste pass complete</h1>
        <p class="taste-lead">Random games now prefer your ↑ prompts and avoid ↓ ones.</p>
        ${renderInsights(summary)}
        <div class="taste-actions">
          <a class="btn btn-primary" href="./?dev=1&amp;mockstats=1&amp;reset=1">Deal a biased game</a>
          <button type="button" class="btn" data-taste-export>Export for prompt agent</button>
          <button type="button" class="btn" data-taste-restart>Rate again</button>
          <button type="button" class="btn" data-taste-clear>Clear ratings</button>
        </div>
        <p class="muted">Save the download as <code>data/taste-ratings.json</code> so the prompt-writer agent can read it.</p>
        <p class="taste-keys muted">↑ like · ↓ dislike · ← undo · → skip</p>
      </section>
    `;
    root.querySelector("[data-taste-restart]")?.addEventListener("click", () => {
      rebuildQueue();
      render();
    });
    root.querySelector("[data-taste-clear]")?.addEventListener("click", () => {
      clearAllTaste();
      rebuildQueue();
      render();
    });
    root.querySelector("[data-taste-export]")?.addEventListener("click", () => {
      downloadTasteExport();
    });
    return;
  }

  const existing = taste.ratings[ev.id];
  const badge =
    existing === 1 ? "liked" : existing === -1 ? "disliked" : "unrated";

  root.innerHTML = `
    <section class="taste-layout">
      <article class="taste-card" data-badge="${badge}">
        <p class="taste-progress">${escapeHtml(progress)} · ${index + 1}/${queue.length}</p>
        <p class="taste-meta">
          <span class="taste-diff">${escapeHtml(difficultyLabel(ev.difficulty))}</span>
          <span>${escapeHtml(ERA_LABELS[ev.era] || ev.era)}</span>
          <span>${escapeHtml(ev.type || "")}</span>
          <span>${escapeHtml(ev.region || "")}</span>
        </p>
        <p class="taste-facets">
          <span>Impact ${escapeHtml(String(ev.importance ?? "?"))}/5</span>
          <span>Fame ${escapeHtml(String(ev.popularity ?? "?"))}/5</span>
          <span>${escapeHtml(phrasingLabel(ev.phrasing))}</span>
        </p>
        <h1 class="taste-prompt">${escapeHtml(ev.event)}</h1>
        <p class="taste-answer muted">${escapeHtml(formatAnswer(ev.answer))}</p>
        <div class="taste-thumbs" aria-hidden="true">
          <span class="taste-thumb taste-down">↓</span>
          <span class="taste-thumb taste-up">↑</span>
        </div>
        <p class="taste-keys muted">↑ like · ↓ dislike · ← undo · → skip</p>
      </article>
      <aside class="taste-side">
        <h2>Learning</h2>
        ${renderInsights(summary)}
        <p class="muted taste-side-note">Biased deals use these ratings automatically.</p>
        <p><a href="./?dev=1&amp;mockstats=1&amp;reset=1">Try a biased random game</a></p>
        <p><button type="button" class="btn" data-taste-export>Export for prompt agent</button></p>
      </aside>
    </section>
  `;
  root.querySelector("[data-taste-export]")?.addEventListener("click", () => {
    downloadTasteExport();
  });
}

function downloadTasteExport() {
  const payload = buildTasteExport(events, readTaste());
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "taste-ratings.json";
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * @param {ReturnType<typeof summarizeTaste>} summary
 */
function renderInsights(summary) {
  if (summary.rated === 0) {
    return `<p class="muted">Rate a few prompts to learn era, place, impact, fame, and phrasing leanings.</p>`;
  }
  return `
    <div class="taste-insights">
      <p><strong>${summary.likes}</strong> likes · <strong>${summary.dislikes}</strong> dislikes</p>
      ${facetBlock("Eras", summary.eras, (k) => ERA_LABELS[k] || k)}
      ${facetBlock("Types", summary.types)}
      ${facetBlock("Regions", summary.regions)}
      ${facetBlock("Phrasing", summary.phrasings, phrasingLabel)}
      ${facetBlock("Importance", summary.importance)}
      ${facetBlock("Popularity", summary.popularity)}
    </div>
  `;
}

/**
 * @param {string} title
 * @param {Record<string, { likes: number, dislikes: number }>} bag
 * @param {(k: string) => string} [labelFn]
 */
function facetBlock(title, bag, labelFn = (k) => k) {
  const bits = topFacets(bag, 4)
    .map(
      ([k, v]) =>
        `<li><strong>${escapeHtml(labelFn(k))}</strong> ${v.likes}↑ ${v.dislikes}↓</li>`
    )
    .join("");
  return `<h3>${escapeHtml(title)}</h3><ul>${bits || "<li class='muted'>—</li>"}</ul>`;
}

/** @param {string} [p] */
function phrasingLabel(p) {
  const map = {
    named_actor: "Named people / actors",
    battle: "Battle / conflict",
    founding: "Founding / origin of an institution",
    invention: "Invention / tech first",
    discovery: "Discovery / finding",
    monument: "Monument / built work",
    catastrophe: "Catastrophe / collapse",
    natural_origin: "Natural / evolutionary origin",
    decree_reform: "Law / decree / reform",
    cultural_work: "Art / cultural work",
  };
  return map[p] || p || "—";
}

/**
 * @param {Record<string, { likes: number, dislikes: number }>} bag
 * @param {number} n
 */
function topFacets(bag, n) {
  return Object.entries(bag)
    .sort((a, b) => b[1].likes + b[1].dislikes - (a[1].likes + a[1].dislikes))
    .slice(0, n);
}

/** @param {{ amount: number, unit: string }} answer */
function formatAnswer(answer) {
  if (!answer) return "";
  const { amount, unit } = answer;
  if (unit === "CE" || unit === "BCE") return `${amount} ${unit}`;
  return `${amount} ${unit}`;
}

/** @param {string[]} ids */
function shuffle(ids) {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
