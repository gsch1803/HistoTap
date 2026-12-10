/**
 * Author studio — refine prompts / stories / images for any puzzle number.
 * Drafts live in localStorage (survive ?reset=1). Export to data/overrides.json
 * when ready to commit.
 */

import { DIFFICULTY_PATTERN, ERAS } from "./config.js";
import {
  clearAuthorDrafts,
  loadCommittedOverrides,
  mergeSchedule,
  readAuthorOverrides,
  readAuthorSchedule,
  writeAuthorOverrides,
  writeAuthorSchedule,
} from "./overrides.js";
import {
  dateForPuzzleNumber,
  puzzleNumberForDate,
  localYmd,
} from "./puzzle.js";

const EDITABLE = [
  "event",
  "story",
  "emoji",
  "difficulty",
  "era",
  "type",
  "region",
  "status",
];

const root = document.getElementById("author-app");

boot().catch((err) => {
  console.error(err);
  root.innerHTML = `<p class="muted">Studio failed to load: ${escapeHtml(
    String(err.message || err)
  )}</p>`;
});

async function boot() {
  const [events, scheduleRaw, committed] = await Promise.all([
    fetchJson("./data/events.json"),
    fetchJson("./data/schedule.json"),
    loadCommittedOverrides(fetchJson),
  ]);

  const state = {
    events,
    eventsById: Object.fromEntries(events.map((e) => [e.id, e])),
    scheduleBase: structuredClone(scheduleRaw),
    schedule: mergeSchedule(scheduleRaw, readAuthorSchedule()),
    committed,
    drafts: readAuthorOverrides(),
    puzzleNumber: Math.max(0, puzzleNumberForDate(localYmd())),
    status: "",
  };

  // Prefer ?puzzle=N when opened from a playtest link
  const params = new URLSearchParams(location.search);
  if (params.has("puzzle")) {
    const n = Number(params.get("puzzle"));
    if (Number.isFinite(n) && n >= 0) state.puzzleNumber = Math.floor(n);
  }

  render(state);
}

/**
 * @param {any} state
 */
function render(state) {
  const date = dateForPuzzleNumber(state.puzzleNumber);
  const dateLabel = `${date.year}-${pad(date.month)}-${pad(date.day)}`;
  const ids = ensureScheduleSlot(state, state.puzzleNumber);
  const poolIds = Object.keys(state.eventsById).sort();

  root.innerHTML = "";
  const shell = el("div", "author-shell");

  const toolbar = el("section", "author-toolbar");
  toolbar.innerHTML = `
    <label class="author-field author-field-inline">
      <span>Puzzle #</span>
      <input type="number" min="1" step="1" data-puzzle-input value="${state.puzzleNumber}" />
    </label>
    <p class="author-date muted">Calendar date: <strong>${escapeHtml(
      dateLabel
    )}</strong></p>
    <div class="author-actions">
      <button type="button" class="btn" data-act="save">Save browser draft</button>
      <button type="button" class="btn btn-primary" data-act="playtest">Playtest</button>
      <button type="button" class="btn" data-act="export-overrides">Export overrides.json</button>
      <button type="button" class="btn" data-act="export-schedule">Export schedule patch</button>
      <button type="button" class="btn" data-act="clear">Clear browser drafts</button>
    </div>
    <p class="author-hint muted">
      Browser drafts apply in-game with <code>?dev=1&amp;puzzle=${state.puzzleNumber}&amp;author=1</code>.
      Export replaces <code>data/overrides.json</code> (and optionally merge schedule) when you are ready to ship.
      Custom images: drop files into <code>media/events/</code> then set the path below.
      Open anytime: <a href="./author.html">/author.html</a>
    </p>
    ${
      state.status
        ? `<p class="author-status" role="status">${escapeHtml(state.status)}</p>`
        : ""
    }
  `;

  const rounds = el("div", "author-rounds");
  ids.forEach((id, index) => {
    rounds.append(renderRoundCard(state, index, id, poolIds));
  });

  shell.append(toolbar, rounds);
  root.append(shell);

  toolbar.querySelector("[data-puzzle-input]").addEventListener("change", (ev) => {
    const n = Math.max(1, Math.floor(Number(ev.target.value) || 1));
    state.puzzleNumber = n;
    ensureScheduleSlot(state, n);
    state.status = `Switched to puzzle #${n}`;
    render(state);
  });

  toolbar.querySelector("[data-act=save]").addEventListener("click", () => {
    harvest(state);
    writeAuthorOverrides(state.drafts);
    writeAuthorSchedule(pickScheduleOverrides(state));
    state.status = "Saved browser draft (prompts, stories, images, schedule slot).";
    render(state);
  });

  toolbar.querySelector("[data-act=playtest]").addEventListener("click", () => {
    harvest(state);
    writeAuthorOverrides(state.drafts);
    writeAuthorSchedule(pickScheduleOverrides(state));
    const url = `./?dev=1&puzzle=${state.puzzleNumber}&author=1&reset=1`;
    location.href = url;
  });

  toolbar.querySelector("[data-act=export-overrides]").addEventListener("click", () => {
    harvest(state);
    const merged = { ...state.committed, ...state.drafts };
    // Drop empty stubs
    for (const [id, patch] of Object.entries(merged)) {
      if (!patch || !Object.keys(patch).length) delete merged[id];
    }
    downloadJson("overrides.json", merged);
    state.status =
      "Downloaded overrides.json — replace data/overrides.json with this file.";
    render(state);
  });

  toolbar.querySelector("[data-act=export-schedule]").addEventListener("click", () => {
    harvest(state);
    const patch = pickScheduleOverrides(state);
    downloadJson("schedule-patch.json", patch);
    state.status =
      "Downloaded schedule-patch.json — merge these keys into data/schedule.json.";
    render(state);
  });

  toolbar.querySelector("[data-act=clear]").addEventListener("click", () => {
    if (!confirm("Clear all browser author drafts? Committed overrides.json is untouched.")) {
      return;
    }
    clearAuthorDrafts();
    state.drafts = {};
    state.schedule = structuredClone(state.scheduleBase);
    state.status = "Browser drafts cleared.";
    render(state);
  });
}

/**
 * @param {any} state
 * @param {number} index
 * @param {string} id
 * @param {string[]} poolIds
 */
function renderRoundCard(state, index, id, poolIds) {
  const base = state.eventsById[id] || blankEvent(id);
  const effective = effectiveEvent(state, id);
  const card = el("section", "author-card");
  card.dataset.round = String(index);

  const diffHint = DIFFICULTY_PATTERN[index] || "";
  card.innerHTML = `
    <header class="author-card-head">
      <h2>Round ${index + 1}/5 <span class="muted">(${escapeHtml(
        diffHint
      )})</span></h2>
      <label class="author-field author-field-inline">
        <span>Event id</span>
        <select data-field="id">
          ${poolIds
            .map(
              (pid) =>
                `<option value="${escapeAttr(pid)}" ${
                  pid === id ? "selected" : ""
                }>${escapeHtml(pid)}</option>`
            )
            .join("")}
        </select>
      </label>
    </header>
    <label class="author-field">
      <span>Prompt (event)</span>
      <textarea data-field="event" rows="3">${escapeHtml(
        effective.event || ""
      )}</textarea>
    </label>
    <label class="author-field">
      <span>Anecdote (story)</span>
      <textarea data-field="story" rows="5">${escapeHtml(
        effective.story || ""
      )}</textarea>
      <span class="author-wordcount muted" data-wordcount></span>
    </label>
    <div class="author-grid">
      <label class="author-field">
        <span>Image path</span>
        <input data-field="image.src" type="text" value="${escapeAttr(
          effective.image?.src || `media/events/${id}.jpg`
        )}" />
      </label>
      <label class="author-field">
        <span>Image credit</span>
        <input data-field="image.credit" type="text" value="${escapeAttr(
          effective.image?.credit || ""
        )}" />
      </label>
      <label class="author-field">
        <span>Image alt</span>
        <input data-field="image.alt" type="text" value="${escapeAttr(
          effective.image?.alt || effective.event || ""
        )}" />
      </label>
      <label class="author-field">
        <span>Emoji</span>
        <input data-field="emoji" type="text" value="${escapeAttr(
          effective.emoji || ""
        )}" />
      </label>
    </div>
    <div class="author-preview">
      ${
        effective.image?.src
          ? `<img src="${escapeAttr(
              effective.image.src
            )}" alt="" class="author-thumb" loading="lazy" />`
          : `<div class="author-thumb author-thumb-empty">${escapeHtml(
              effective.emoji || "—"
            )}</div>`
      }
      <p class="muted">Base id <code>${escapeHtml(base.id)}</code> · status ${escapeHtml(
        effective.status || "?"
      )}</p>
    </div>
  `;

  const story = card.querySelector('[data-field="story"]');
  const wc = card.querySelector("[data-wordcount]");
  const updateWc = () => {
    const n = wordCount(story.value);
    wc.textContent = `${n} words (aim 40–60)`;
  };
  story.addEventListener("input", updateWc);
  updateWc();

  card.querySelector('[data-field="id"]').addEventListener("change", (ev) => {
    harvest(state);
    const nextId = ev.target.value;
    const ids = ensureScheduleSlot(state, state.puzzleNumber);
    ids[index] = nextId;
    state.schedule[String(state.puzzleNumber)] = ids;
    state.status = `Round ${index + 1} → ${nextId}`;
    render(state);
  });

  return card;
}

function harvest(state) {
  const ids = ensureScheduleSlot(state, state.puzzleNumber);
  const cards = root.querySelectorAll(".author-card");
  cards.forEach((card, index) => {
    const id = ids[index];
    if (!id) return;
    const base = state.eventsById[id] || blankEvent(id);
    const committed = state.committed[id] || {};
    const baseline = {
      ...base,
      ...committed,
      image: { ...(base.image || {}), ...(committed.image || {}) },
    };
    const patch = {};

    for (const key of EDITABLE) {
      const node = card.querySelector(`[data-field="${key}"]`);
      if (!node) continue;
      const val = node.value;
      if (String(val) !== String(baseline[key] ?? "")) patch[key] = val;
    }

    const img = {
      src: card.querySelector('[data-field="image.src"]')?.value?.trim() || "",
      credit:
        card.querySelector('[data-field="image.credit"]')?.value?.trim() || "",
      alt: card.querySelector('[data-field="image.alt"]')?.value?.trim() || "",
    };
    const baseImg = baseline.image || {};
    if (
      img.src !== (baseImg.src || "") ||
      img.credit !== (baseImg.credit || "") ||
      img.alt !== (baseImg.alt || "")
    ) {
      patch.image = img;
    }

    if (Object.keys(patch).length) state.drafts[id] = patch;
    else delete state.drafts[id];
  });
}

function effectiveEvent(state, id) {
  const base = state.eventsById[id] || blankEvent(id);
  const committed = state.committed[id] || {};
  const draft = state.drafts[id] || {};
  return {
    ...base,
    ...committed,
    ...draft,
    answer: { ...base.answer, ...(committed.answer || {}), ...(draft.answer || {}) },
    source: { ...base.source, ...(committed.source || {}), ...(draft.source || {}) },
    image: { ...(base.image || {}), ...(committed.image || {}), ...(draft.image || {}) },
  };
}

function ensureScheduleSlot(state, puzzleNumber) {
  const key = String(puzzleNumber);
  if (!Array.isArray(state.schedule[key]) || state.schedule[key].length !== 5) {
    // Seed a new future day from puzzle 1 pattern as a starting point
    const seed = state.schedule["1"] || Object.keys(state.eventsById).slice(0, 5);
    state.schedule[key] = [...seed];
  }
  return state.schedule[key];
}

function pickScheduleOverrides(state) {
  const out = { ...readAuthorSchedule() };
  const key = String(state.puzzleNumber);
  const ids = [...ensureScheduleSlot(state, state.puzzleNumber)];
  const base = state.scheduleBase[key];
  const changed =
    !Array.isArray(base) ||
    base.length !== 5 ||
    ids.some((id, i) => id !== base[i]);
  if (changed) out[key] = ids;
  else delete out[key];
  return out;
}

function blankEvent(id) {
  return {
    id,
    event: "",
    story: "",
    emoji: "",
    era: ERAS[0],
    difficulty: "medium",
    type: "culture",
    region: "",
    answer: { amount: 1, unit: "CE" },
    source: { title: "", url: "" },
    status: "draft",
    image: { src: `media/events/${id}.jpg`, alt: "", credit: "" },
  };
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return res.json();
}

function wordCount(s) {
  return String(s || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function el(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}
