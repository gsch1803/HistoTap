/**
 * Dual-reveal phone review for candidate-batch-dual-reveal-100.
 * Progress (votes, notes, picks, card index, text export) persists in D1
 * via /api/dual-reveal-review — not localStorage.
 */

const DATA_URL = new URL(
  "../data/candidate-batch-dual-reveal-100.json",
  import.meta.url
).href;

const BATCH_ID = "candidate-batch-dual-reveal-100";
const BATCH_DATE_LINE = "date: 2026-12-22 America/Chicago";

/** Same unguessable token the Worker expects (also required in the page URL). */
const EXPECTED_TOKEN = "0aee8534a6867a29501cb4ecd6dde6c5c650fff8616ce770";

const LAYERS = [
  { key: "event", label: "Event" },
  { key: "prompt", label: "Prompt" },
  { key: "significance", label: "Significance" },
  { key: "anecdote", label: "Anecdote" },
];

/** @typedef {"yes"|"no"} Vote */
/** @typedef {"event"|"prompt"|"significance"|"anecdote"} Layer */
/** @typedef {"significance"|"anecdote"} RevealPick */

const app = document.getElementById("app");

/** @type {Array<{
 *   id: string,
 *   event: string,
 *   date: string,
 *   era: string,
 *   theme: string,
 *   prompt: string,
 *   modern_significance: string,
 *   traditional_anecdote: string,
 * }>} */
let items = [];
let index = 0;
/** @type {Record<string, Partial<Record<Layer, Vote>>>} */
let votes = {};
/** @type {Record<string, Partial<Record<Layer, string>>>} */
let notes = {};
/** @type {Record<string, RevealPick>} */
let picks = {};
let token = "";
let saveStatus = "";
let saveOk = true;
let copied = false;
let ready = false;
let saveTimer = 0;
let noteTimer = 0;
let saveSeq = 0;

function readTokenFromUrl() {
  const params = new URLSearchParams(location.search);
  return (
    params.get("t") ||
    params.get("token") ||
    ""
  ).trim();
}

async function loadBatch() {
  const res = await fetch(DATA_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`Failed to load batch (${res.status})`);
  const data = await res.json();
  const list = Array.isArray(data?.items) ? data.items : [];
  if (list.length !== 93) {
    throw new Error(`Expected 93 cards, got ${list.length}`);
  }
  return list.map((raw) => ({
    id: String(raw.id || ""),
    event: String(raw.event || ""),
    date: String(raw.date || ""),
    era: String(raw.era || ""),
    theme: String(raw.theme || ""),
    prompt: String(raw.prompt || ""),
    modern_significance: String(raw.modern_significance || ""),
    traditional_anecdote: String(raw.traditional_anecdote || ""),
  }));
}

function apiUrl(path, extra = {}) {
  const url = new URL(path, location.origin);
  url.searchParams.set("t", token);
  url.searchParams.set("batch", BATCH_ID);
  for (const [k, v] of Object.entries(extra)) {
    if (v != null) url.searchParams.set(k, String(v));
  }
  return url;
}

async function loadProgress() {
  const res = await fetch(apiUrl("/api/dual-reveal-review"), {
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Load failed (${res.status})`);
  }
  index = Math.max(0, Number(data.index) || 0);
  votes = data.votes && typeof data.votes === "object" ? data.votes : {};
  notes = data.notes && typeof data.notes === "object" ? data.notes : {};
  picks = data.picks && typeof data.picks === "object" ? data.picks : {};
}

function buildExport() {
  const totalLayers = items.length * LAYERS.length;
  const rated = ratedLayers();
  const yesCount = countVotes("yes");
  const noCount = countVotes("no");
  const picked = items.filter((c) => picks[c.id]).length;
  const lines = [
    `batch: ${BATCH_ID}`,
    BATCH_DATE_LINE,
    `rated_layers: ${rated}/${totalLayers}`,
    `yes: ${yesCount}`,
    `no: ${noCount}`,
    `reveal_picks: ${picked}/${items.length}`,
    "",
    "FORMAT: id | layer | vote | feedback",
    "PICK: id | preferred_reveal | significance|anecdote|unpicked",
    "",
  ];
  for (const card of items) {
    lines.push(`CARD ${card.id} | batch`);
    lines.push(
      `${card.id} | preferred_reveal | ${picks[card.id] ?? "unpicked"}`
    );
    for (const layer of LAYERS) {
      const vote = votes[card.id]?.[layer.key] ?? "unrated";
      const note = (notes[card.id]?.[layer.key] ?? "").trim();
      lines.push(
        note
          ? `${card.id} | ${layer.key} | ${vote} | ${note}`
          : `${card.id} | ${layer.key} | ${vote}`
      );
    }
    lines.push("");
  }
  return lines.join("\n");
}

function buildProgressText() {
  const lines = [
    `batch: ${BATCH_ID}`,
    `saved_card: ${safeIndex() + 1}/${items.length}`,
    `rated_layers: ${ratedLayers()}/${items.length * LAYERS.length}`,
    "",
  ];
  for (const card of items) {
    const hasVote = LAYERS.some((layer) => votes[card.id]?.[layer.key]);
    const hasNote = LAYERS.some(
      (layer) => (notes[card.id]?.[layer.key] ?? "").trim()
    );
    if (!hasVote && !hasNote && !picks[card.id]) continue;
    lines.push(`CARD ${card.id} | ${card.event}`);
    lines.push(
      `${card.id} | preferred_reveal | ${picks[card.id] ?? "unpicked"}`
    );
    for (const layer of LAYERS) {
      const vote = votes[card.id]?.[layer.key] ?? "unrated";
      const note = (notes[card.id]?.[layer.key] ?? "").trim();
      lines.push(
        note
          ? `${card.id} | ${layer.key} | ${vote} | ${note}`
          : `${card.id} | ${layer.key} | ${vote}`
      );
    }
    lines.push("");
  }
  return lines.join("\n");
}

function countVotes(want) {
  let n = 0;
  for (const item of items) {
    for (const layer of LAYERS) {
      if (votes[item.id]?.[layer.key] === want) n += 1;
    }
  }
  return n;
}

function ratedLayers() {
  let n = 0;
  for (const item of items) {
    for (const layer of LAYERS) {
      if (votes[item.id]?.[layer.key]) n += 1;
    }
  }
  return n;
}

function safeIndex() {
  if (!items.length) return 0;
  return Math.min(Math.max(0, index), items.length - 1);
}

function scheduleSave(immediate = false) {
  if (!ready || !token) return;
  window.clearTimeout(saveTimer);
  if (immediate) {
    void persistNow();
    return;
  }
  saveTimer = window.setTimeout(() => {
    void persistNow();
  }, 350);
}

function updateStatus(message, ok = true) {
  saveStatus = message;
  saveOk = ok;
  const el = app?.querySelector(".status");
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("is-ok", ok);
  el.classList.toggle("is-err", !ok);
}

async function persistNow() {
  if (!ready || !token) return;
  const seq = ++saveSeq;
  const payload = {
    batchId: BATCH_ID,
    index: safeIndex(),
    votes,
    notes,
    picks,
    progressText: buildProgressText(),
  };
  try {
    const res = await fetch(apiUrl("/api/dual-reveal-review"), {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-dual-reveal-token": token,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== saveSeq) return;
    if (!res.ok) {
      throw new Error(data.message || data.error || `Save failed (${res.status})`);
    }
    updateStatus(`Saved · card ${payload.index + 1}`, true);
  } catch (err) {
    if (seq !== saveSeq) return;
    console.error(err);
    updateStatus(String(err.message || err), false);
  }
}

function setVote(id, layer, vote) {
  votes = {
    ...votes,
    [id]: { ...(votes[id] || {}), [layer]: vote },
  };
  scheduleSave(true);
  render();
}

function setNote(id, layer, value) {
  notes = {
    ...notes,
    [id]: { ...(notes[id] || {}), [layer]: value },
  };
  window.clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => scheduleSave(true), 400);
}

function setPick(id, value) {
  if (value !== "significance" && value !== "anecdote") {
    const next = { ...picks };
    delete next[id];
    picks = next;
  } else {
    picks = { ...picks, [id]: value };
  }
  scheduleSave(true);
  render();
}

function go(delta) {
  if (!items.length) return;
  index = (safeIndex() + delta + items.length) % items.length;
  scheduleSave(true);
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function jumpTo(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  index = Math.min(Math.max(0, Math.round(n)), items.length - 1);
  scheduleSave(true);
  render();
}

async function copyFeedback() {
  const text = buildExport();
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
      updateStatus("Copied feedback export", true);
      const btn = app?.querySelector('[data-act="copy"]');
      if (btn) btn.textContent = "Copied";
      return;
    }
  } catch (err) {
    console.warn(err);
  }
  copied = false;
  updateStatus("Copy failed — use Download instead", false);
}

function downloadProgress() {
  const text = buildExport();
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "histotap-dual-reveal-100-progress.txt";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  updateStatus("Downloaded progress text", true);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderGate(message) {
  app.innerHTML = `
    <div class="gate">
      <header>
        <h1>HistoTap dual-reveal review</h1>
        <p class="sub">${escapeHtml(message)}</p>
      </header>
    </div>
  `;
}

function render() {
  if (!ready) return;
  const i = safeIndex();
  const item = items[i];
  const totalLayers = items.length * LAYERS.length;
  const rated = ratedLayers();
  const yesCount = countVotes("yes");
  const noCount = countVotes("no");
  const picked = items.filter((c) => picks[c.id]).length;

  const jumpOptions = items
    .map((c, n) => {
      const label = `${n + 1}. ${c.event.slice(0, 42)}${
        c.event.length > 42 ? "…" : ""
      }`;
      return `<option value="${n}" ${n === i ? "selected" : ""}>${escapeHtml(
        label
      )}</option>`;
    })
    .join("");

  const layerBlocks = LAYERS.map((layer) => {
    const vote = votes[item.id]?.[layer.key];
    const note = notes[item.id]?.[layer.key] ?? "";
    return `
      <div class="layer" data-layer="${layer.key}">
        <div class="layer-row">
          <strong>${escapeHtml(layer.label)}</strong>
          <button type="button" data-act="vote" data-vote="yes" class="${
            vote === "yes" ? "is-active" : ""
          }">Yes</button>
          <button type="button" data-act="vote" data-vote="no" class="${
            vote === "no" ? "is-active" : ""
          }">No</button>
        </div>
        <textarea data-act="note" data-layer="${layer.key}" placeholder="${escapeHtml(
          layer.label
        )} feedback">${escapeHtml(note)}</textarea>
      </div>
    `;
  }).join("");

  app.innerHTML = `
    <header>
      <h1>HistoTap dual-reveal review</h1>
      <p class="sub">One card at a time. Votes, notes, reveal picks, and your place save to the server after each change — closing the tab does not wipe them.</p>
      <p class="counts">Rated ${rated}/${totalLayers} · Yes ${yesCount} · No ${noCount} · Picks ${picked}/${items.length}</p>
      <p class="status ${saveOk ? "is-ok" : "is-err"}">${escapeHtml(
        saveStatus || "Ready"
      )}</p>
    </header>

    <div class="nav-row">
      <button type="button" data-act="prev">Prev</button>
      <span class="counts">${i + 1} / ${items.length}</span>
      <button type="button" data-act="next">Next</button>
    </div>
    <label class="hint" for="jump">Jump to card</label>
    <select id="jump" data-act="jump">${jumpOptions}</select>

    <section class="card">
      <div class="card-head">
        <h2 class="event-title">${escapeHtml(item.event)}</h2>
        <p class="card-id">${escapeHtml(item.id)}</p>
      </div>
      <p class="meta">${escapeHtml(item.date)} · ${escapeHtml(
        item.era
      )} · ${escapeHtml(item.theme)}</p>

      <p class="panel-label">Question prompt</p>
      <p class="prompt-text">${escapeHtml(item.prompt)}</p>

      <p class="panel-label">Modern significance</p>
      <p class="body-text">${escapeHtml(item.modern_significance)}</p>

      <p class="panel-label">Traditional anecdote</p>
      <p class="body-text">${escapeHtml(item.traditional_anecdote)}</p>

      <p class="panel-label">Preferred reveal</p>
      <select data-act="pick">
        <option value="" ${!picks[item.id] ? "selected" : ""}>Choose reveal</option>
        <option value="significance" ${
          picks[item.id] === "significance" ? "selected" : ""
        }>Modern significance</option>
        <option value="anecdote" ${
          picks[item.id] === "anecdote" ? "selected" : ""
        }>Traditional anecdote</option>
      </select>

      ${layerBlocks}
    </section>

    <div class="actions">
      <button type="button" class="primary" data-act="copy">${
        copied ? "Copied" : "Copy feedback"
      }</button>
      <button type="button" data-act="download">Download progress text</button>
    </div>
    <p class="hint">Export is votes, picks, and notes only. The same progress text is also stored on the server with your review.</p>
  `;

  bind();
}

function bind() {
  const item = items[safeIndex()];
  app.querySelector('[data-act="prev"]')?.addEventListener("click", () => go(-1));
  app.querySelector('[data-act="next"]')?.addEventListener("click", () => go(1));
  app.querySelector('[data-act="jump"]')?.addEventListener("change", (e) => {
    jumpTo(/** @type {HTMLSelectElement} */ (e.target).value);
  });
  app.querySelector('[data-act="pick"]')?.addEventListener("change", (e) => {
    setPick(item.id, /** @type {HTMLSelectElement} */ (e.target).value);
  });
  app.querySelector('[data-act="copy"]')?.addEventListener("click", () => {
    void copyFeedback();
  });
  app
    .querySelector('[data-act="download"]')
    ?.addEventListener("click", () => downloadProgress());

  for (const btn of app.querySelectorAll('[data-act="vote"]')) {
    btn.addEventListener("click", () => {
      const layerEl = btn.closest("[data-layer]");
      const layer = /** @type {Layer} */ (layerEl?.getAttribute("data-layer"));
      const vote = /** @type {Vote} */ (btn.getAttribute("data-vote"));
      if (!layer || (vote !== "yes" && vote !== "no")) return;
      setVote(item.id, layer, vote);
    });
  }

  for (const ta of app.querySelectorAll('textarea[data-act="note"]')) {
    ta.addEventListener("input", (e) => {
      const el = /** @type {HTMLTextAreaElement} */ (e.target);
      const layer = /** @type {Layer} */ (el.getAttribute("data-layer"));
      if (!layer) return;
      setNote(item.id, layer, el.value);
    });
  }
}

function flushPendingSave() {
  window.clearTimeout(noteTimer);
  window.clearTimeout(saveTimer);
  if (!ready || !token) return;
  const payload = JSON.stringify({
    batchId: BATCH_ID,
    index: safeIndex(),
    votes,
    notes,
    picks,
    progressText: buildProgressText(),
  });
  try {
    void fetch(apiUrl("/api/dual-reveal-review"), {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-dual-reveal-token": token,
      },
      body: payload,
      keepalive: true,
    });
  } catch (err) {
    console.warn(err);
  }
}

async function main() {
  token = readTokenFromUrl();
  if (!token) {
    renderGate(
      "Open this page with the review link that includes ?t=… — that token unlocks server save/load so your phone can reopen without losing progress."
    );
    return;
  }
  if (token !== EXPECTED_TOKEN) {
    renderGate("This review link token is not valid.");
    return;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPendingSave();
  });
  window.addEventListener("pagehide", flushPendingSave);

  try {
    items = await loadBatch();
    await loadProgress();
    if (index >= items.length) index = items.length - 1;
    ready = true;
    saveStatus = "Loaded from server";
    saveOk = true;
    render();
  } catch (err) {
    console.error(err);
    renderGate(String(err.message || err));
  }
}

main();
