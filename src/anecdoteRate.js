/**
 * Phone-friendly anecdote A/B rater.
 * Persists ratings in localStorage; Copy results for Cursor paste.
 */

const STORAGE_KEY = "histotap:v1:anecdote-ab-ratings";
const DATA_URL = "./data/anecdote-ab-pairs.json";

const root = document.getElementById("app");

/** @type {{ batchId: string, pairs: Array<any>, ux?: { goodAsIs?: string } } | null} */
let batch = null;
/** @type {number} */
let index = 0;
/** @type {'A'|'B'|null} */
let pendingPrefer = null;
/** @type {string} */
let draftNote = "";
/** @type {string} */
let statusMsg = "";
/** @type {boolean} */
let statusOk = false;

boot().catch((err) => {
  console.error(err);
  if (root) {
    root.innerHTML = `<div class="error">Couldn’t load pairs: ${escapeHtml(
      String(err.message || err)
    )}</div>`;
  }
});

async function boot() {
  const res = await fetch(DATA_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${DATA_URL} ${res.status}`);
  batch = await res.json();
  if (!batch?.pairs?.length) throw new Error("No pairs in batch");

  const state = readState();
  if (state.batchId && state.batchId !== batch.batchId) {
    // New seed batch: keep old ratings under prior key dump via export, start fresh pointer.
    writeState({
      batchId: batch.batchId,
      ratings: {},
      updatedAt: new Date().toISOString(),
    });
  } else if (!state.batchId) {
    writeState({
      batchId: batch.batchId,
      ratings: state.ratings || {},
      updatedAt: new Date().toISOString(),
    });
  }

  index = firstOpenIndex();
  pendingPrefer = preferredForCurrent() || null;
  draftNote = noteForCurrent();
  render();
}

function firstOpenIndex() {
  const ratings = readState().ratings || {};
  const i = batch.pairs.findIndex((p) => !ratings[p.eventId]);
  return i === -1 ? 0 : i;
}

function preferredForCurrent() {
  const pair = batch.pairs[index];
  if (!pair) return null;
  const r = readState().ratings?.[pair.eventId];
  if (!r) return null;
  if (r.choice === "A" || r.choice === "B") return r.choice;
  if (r.choice === "good_as_is" && (r.preferredSide === "A" || r.preferredSide === "B")) {
    return r.preferredSide;
  }
  return null;
}

function noteForCurrent() {
  const pair = batch.pairs[index];
  if (!pair) return "";
  return readState().ratings?.[pair.eventId]?.note || "";
}

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { batchId: null, ratings: {}, updatedAt: null };
    const parsed = JSON.parse(raw);
    return {
      batchId: parsed.batchId || null,
      ratings: parsed.ratings && typeof parsed.ratings === "object" ? parsed.ratings : {},
      updatedAt: parsed.updatedAt || null,
    };
  } catch {
    return { batchId: null, ratings: {}, updatedAt: null };
  }
}

function writeState(next) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      batchId: next.batchId,
      ratings: next.ratings || {},
      updatedAt: next.updatedAt || new Date().toISOString(),
    })
  );
}

function ratedCount() {
  const ratings = readState().ratings || {};
  return batch.pairs.filter((p) => ratings[p.eventId]).length;
}

function allRated() {
  return ratedCount() === batch.pairs.length;
}

/**
 * @param {'A'|'B'|'both_bad'|'good_as_is'} choice
 */
function saveChoice(choice) {
  const pair = batch.pairs[index];
  if (!pair) return;

  if (choice === "good_as_is" && pendingPrefer !== "A" && pendingPrefer !== "B") {
    setStatus("Prefer A or Prefer B first, then Good as-is.", false);
    render();
    return;
  }

  /** @type {'A'|'B'|null} */
  let preferredSide = null;
  if (choice === "A" || choice === "B") preferredSide = choice;
  if (choice === "good_as_is") preferredSide = pendingPrefer;

  const note = String(draftNote || "").trim().slice(0, 280);
  const rating = {
    eventId: pair.eventId,
    choice,
    preferredSide,
    note: note || null,
    ratedAt: new Date().toISOString(),
    batchId: batch.batchId,
  };

  const state = readState();
  state.ratings[pair.eventId] = rating;
  state.batchId = batch.batchId;
  state.updatedAt = rating.ratedAt;
  writeState(state);

  if (choice === "A" || choice === "B") {
    pendingPrefer = choice;
    setStatus(`Preferred ${choice}. Tap Good as-is to keep it, or Next.`, true);
  } else if (choice === "both_bad") {
    pendingPrefer = null;
    setStatus("Marked both bad.", true);
    advanceAfterSave();
    return;
  } else if (choice === "good_as_is") {
    setStatus(`Good as-is on ${preferredSide}.`, true);
    advanceAfterSave();
    return;
  }

  render();
}

function advanceAfterSave() {
  const next = batch.pairs.findIndex((p, i) => i > index && !readState().ratings[p.eventId]);
  if (next !== -1) {
    index = next;
  } else if (allRated()) {
    index = batch.pairs.length; // done view
  } else {
    index = Math.min(index + 1, batch.pairs.length - 1);
  }
  pendingPrefer = preferredForCurrent() || null;
  draftNote = noteForCurrent();
  render();
}

function go(delta) {
  const next = index + delta;
  if (next < 0 || next >= batch.pairs.length) return;
  index = next;
  pendingPrefer = preferredForCurrent() || null;
  draftNote = noteForCurrent();
  setStatus("", false);
  render();
}

function setStatus(msg, ok) {
  statusMsg = msg || "";
  statusOk = !!ok;
}

function formatExport() {
  const state = readState();
  const lines = [];
  lines.push(`HistoTap anecdote A/B ratings — ${batch.batchId}`);
  lines.push(`Updated: ${state.updatedAt || "(none)"}`);
  lines.push("");
  for (const pair of batch.pairs) {
    const r = state.ratings[pair.eventId];
    lines.push(`## ${pair.title} (${pair.eventId})`);
    if (!r) {
      lines.push("choice: (unrated)");
      lines.push("");
      continue;
    }
    lines.push(`choice: ${r.choice}`);
    if (r.preferredSide) lines.push(`preferredSide: ${r.preferredSide}`);
    if (r.note) lines.push(`note: ${r.note}`);
    lines.push(`ratedAt: ${r.ratedAt}`);
    lines.push("");
  }
  lines.push("--- JSON ---");
  lines.push(
    JSON.stringify(
      {
        batchId: batch.batchId,
        updatedAt: state.updatedAt,
        ratings: batch.pairs.map((p) => state.ratings[p.eventId] || null).filter(Boolean),
      },
      null,
      2
    )
  );
  return lines.join("\n");
}

async function copyResults() {
  const text = formatExport();
  try {
    await navigator.clipboard.writeText(text);
    setStatus("Copied results to clipboard.", true);
  } catch {
    // Fallback: select the pre if present
    const pre = document.getElementById("export-pre");
    if (pre) {
      const range = document.createRange();
      range.selectNodeContents(pre);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      setStatus("Clipboard blocked — select/copy the text below.", false);
    } else {
      setStatus("Clipboard blocked — use Export view.", false);
    }
  }
  render();
}

function clearProgress() {
  if (!confirm("Clear all anecdote A/B ratings on this phone?")) return;
  writeState({
    batchId: batch.batchId,
    ratings: {},
    updatedAt: new Date().toISOString(),
  });
  index = 0;
  pendingPrefer = null;
  draftNote = "";
  setStatus("Cleared.", true);
  render();
}

function render() {
  if (!root || !batch) return;

  if (index >= batch.pairs.length || (allRated() && index === batch.pairs.length)) {
    root.innerHTML = renderDone();
    wireCommon();
    return;
  }

  const pair = batch.pairs[index];
  const total = batch.pairs.length;
  const done = ratedCount();
  const pct = Math.round((done / total) * 100);
  const existing = readState().ratings?.[pair.eventId];
  const goodDisabled = pendingPrefer !== "A" && pendingPrefer !== "B";

  root.innerHTML = `
    <div class="progress-row">
      <p class="progress">${index + 1} / ${total} · ${done} rated</p>
      <div class="bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
    </div>
    <h2 class="event-title">${escapeHtml(pair.title)}</h2>
    <p class="prompt">${escapeHtml(pair.prompt || "")}</p>

    <section class="variant ${pendingPrefer === "A" ? "is-preferred" : ""}" aria-label="Anecdote A">
      <p class="variant-label">A</p>
      <p class="variant-text">${escapeHtml(pair.a.text)}</p>
    </section>
    <section class="variant ${pendingPrefer === "B" ? "is-preferred" : ""}" aria-label="Anecdote B">
      <p class="variant-label">B</p>
      <p class="variant-text">${escapeHtml(pair.b.text)}</p>
    </section>

    <p class="hint">
      Prefer A or B first. <strong>Good as-is</strong> means that preferred draft is keepable without rewrite.
      ${existing ? `Saved: <strong>${escapeHtml(existing.choice)}</strong>${existing.preferredSide ? ` (${escapeHtml(existing.preferredSide)})` : ""}.` : ""}
    </p>

    <div class="actions">
      <button type="button" class="btn-prefer ${pendingPrefer === "A" ? "is-active" : ""}" data-act="prefer-A">Prefer A</button>
      <button type="button" class="btn-prefer ${pendingPrefer === "B" ? "is-active" : ""}" data-act="prefer-B">Prefer B</button>
      <button type="button" class="btn-bad" data-act="both-bad">Both bad</button>
      <button type="button" class="btn-good" data-act="good-as-is" ${goodDisabled ? "disabled" : ""}>Good as-is</button>
    </div>

    <label class="note-label" for="note">Optional one-line note</label>
    <textarea id="note" maxlength="280" placeholder="Optional — why this pick">${escapeHtml(draftNote)}</textarea>

    <div class="nav">
      <button type="button" data-act="prev" ${index === 0 ? "disabled" : ""}>Back</button>
      <button type="button" data-act="next">${index === total - 1 ? "Finish" : "Next"}</button>
    </div>

    <p class="status ${statusOk ? "is-ok" : ""}">${escapeHtml(statusMsg)}</p>

    <div class="toolbar">
      <button type="button" data-act="copy">Copy results</button>
      <button type="button" data-act="done-view">Review / export</button>
      <button type="button" data-act="clear">Clear progress</button>
      <p class="links"><a href="./">← HistoTap</a></p>
    </div>
  `;

  wireCommon();
  const noteEl = document.getElementById("note");
  if (noteEl) {
    noteEl.addEventListener("input", () => {
      draftNote = noteEl.value;
    });
  }
}

function renderDone() {
  const text = formatExport();
  const done = ratedCount();
  const total = batch.pairs.length;
  const heading = done >= total ? "Batch complete" : "Review / export";
  return `
    <div class="done">
      <h2>${heading}</h2>
      <p>${done} / ${total} rated · batch <code>${escapeHtml(batch.batchId)}</code></p>
      <p class="hint">Copy the block below into Cursor chat. Progress stays in localStorage on this phone.</p>
      <button type="button" data-act="copy">Copy results</button>
      <pre class="export" id="export-pre">${escapeHtml(text)}</pre>
      <p class="status ${statusOk ? "is-ok" : ""}">${escapeHtml(statusMsg)}</p>
      <div class="nav">
        <button type="button" data-act="restart">Back to first</button>
        <button type="button" data-act="clear">Clear progress</button>
      </div>
      <p class="links"><a href="./">← HistoTap</a></p>
    </div>
  `;
}

function wireCommon() {
  root.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", onAction);
  });
}

function onAction(ev) {
  const act = ev.currentTarget.getAttribute("data-act");
  if (act === "prefer-A") saveChoice("A");
  else if (act === "prefer-B") saveChoice("B");
  else if (act === "both-bad") saveChoice("both_bad");
  else if (act === "good-as-is") saveChoice("good_as_is");
  else if (act === "prev") go(-1);
  else if (act === "next") {
    if (index >= batch.pairs.length - 1) {
      index = batch.pairs.length;
      setStatus("", false);
      render();
    } else {
      go(1);
    }
  } else if (act === "copy") copyResults();
  else if (act === "done-view") {
    index = batch.pairs.length;
    setStatus("", false);
    render();
  } else if (act === "restart") {
    index = 0;
    pendingPrefer = preferredForCurrent() || null;
    draftNote = noteForCurrent();
    setStatus("", false);
    render();
  } else if (act === "clear") clearProgress();
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
