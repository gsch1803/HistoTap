/**
 * Phone-friendly event + prompt rater.
 * Persists ratings in localStorage; Copy results for Cursor paste.
 */

const STORAGE_KEY = "histotap:v1:event-prompt-ratings";
const DATA_URL = "./data/event-prompt-rate-batch.json";

const root = document.getElementById("app");

/** @type {{ batchId: string, events: Array<any>, ux?: Record<string, string> } | null} */
let batch = null;
/** @type {number} */
let index = 0;
/** @type {string} */
let draftNote = "";
/** @type {string} */
let statusMsg = "";
/** @type {boolean} */
let statusOk = false;

boot().catch((err) => {
  console.error(err);
  if (root) {
    root.innerHTML = `<div class="error">Couldn’t load batch: ${escapeHtml(
      String(err.message || err)
    )}</div>`;
  }
});

async function boot() {
  const res = await fetch(DATA_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${DATA_URL} ${res.status}`);
  batch = await res.json();
  if (!batch?.events?.length) throw new Error("No events in batch");

  const state = readState();
  if (state.batchId && state.batchId !== batch.batchId) {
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
  draftNote = noteForCurrent();
  render();
}

function firstOpenIndex() {
  const ratings = readState().ratings || {};
  const i = batch.events.findIndex((e) => !ratings[e.eventId]);
  return i === -1 ? 0 : i;
}

function noteForCurrent() {
  const ev = batch.events[index];
  if (!ev) return "";
  return readState().ratings?.[ev.eventId]?.note || "";
}

function choiceForCurrent() {
  const ev = batch.events[index];
  if (!ev) return null;
  return readState().ratings?.[ev.eventId]?.choice || null;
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
  return batch.events.filter((e) => ratings[e.eventId]).length;
}

function allRated() {
  return ratedCount() === batch.events.length;
}

/**
 * @param {'good'|'bad_event'|'bad_prompt'} choice
 */
function saveChoice(choice) {
  const ev = batch.events[index];
  if (!ev) return;

  const note = String(draftNote || "").trim().slice(0, 280);
  const rating = {
    eventId: ev.eventId,
    title: ev.title,
    prompt: ev.prompt,
    choice,
    note: note || null,
    ratedAt: new Date().toISOString(),
    batchId: batch.batchId,
  };

  const state = readState();
  state.ratings[ev.eventId] = rating;
  state.batchId = batch.batchId;
  state.updatedAt = rating.ratedAt;
  writeState(state);

  const labels = {
    good: "Good (event + prompt)",
    bad_event: "Bad event",
    bad_prompt: "Bad prompt",
  };
  setStatus(`Saved: ${labels[choice] || choice}.`, true);
  advanceAfterSave();
}

function advanceAfterSave() {
  const next = batch.events.findIndex((e, i) => i > index && !readState().ratings[e.eventId]);
  if (next !== -1) {
    index = next;
  } else if (allRated()) {
    index = batch.events.length;
  } else {
    index = Math.min(index + 1, batch.events.length - 1);
  }
  draftNote = noteForCurrent();
  render();
}

function go(delta) {
  const next = index + delta;
  if (next < 0 || next >= batch.events.length) return;
  index = next;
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
  lines.push(`HistoTap event + prompt ratings — ${batch.batchId}`);
  lines.push(`Updated: ${state.updatedAt || "(none)"}`);
  lines.push("");
  for (const ev of batch.events) {
    const r = state.ratings[ev.eventId];
    lines.push(`## ${ev.title} (${ev.eventId})`);
    lines.push(`era: ${ev.era || "?"}`);
    lines.push(`year: ${ev.yearLabel || "?"}`);
    lines.push(`prompt: ${ev.prompt || ""}`);
    if (!r) {
      lines.push("choice: (unrated)");
      lines.push("");
      continue;
    }
    lines.push(`choice: ${r.choice}`);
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
        ratings: batch.events.map((e) => state.ratings[e.eventId] || null).filter(Boolean),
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
  if (!confirm("Clear all event + prompt ratings on this phone?")) return;
  writeState({
    batchId: batch.batchId,
    ratings: {},
    updatedAt: new Date().toISOString(),
  });
  index = 0;
  draftNote = "";
  setStatus("Cleared.", true);
  render();
}

function render() {
  if (!root || !batch) return;

  if (index >= batch.events.length || (allRated() && index === batch.events.length)) {
    root.innerHTML = renderDone();
    wireCommon();
    return;
  }

  const ev = batch.events[index];
  const total = batch.events.length;
  const done = ratedCount();
  const pct = Math.round((done / total) * 100);
  const existing = choiceForCurrent();
  const yearBits = [ev.yearLabel, ev.yearRangeLabel].filter(Boolean).join(" · ");

  root.innerHTML = `
    <div class="progress-row">
      <p class="progress">${index + 1} / ${total} · ${done} rated</p>
      <div class="bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
    </div>
    <p class="meta">
      <span>${escapeHtml(ev.era || "Event")}</span>
      ${ev.theme ? `<span>${escapeHtml(formatTheme(ev.theme))}</span>` : ""}
    </p>
    <h2 class="event-title">${escapeHtml(ev.title)}</h2>
    <p class="year">${escapeHtml(yearBits || "Year TBD")}</p>

    <section class="panel" aria-label="Generated prompt">
      <p class="panel-label">Prompt</p>
      <p class="prompt-text">${escapeHtml(ev.prompt || "")}</p>
    </section>

    ${
      ev.why
        ? `<section class="panel" aria-label="Why this event">
      <p class="panel-label">Why</p>
      <p class="why-text">${escapeHtml(ev.why)}</p>
    </section>`
        : ""
    }

    <p class="hint">
      <strong>Good</strong> = keep event and prompt.
      <strong>Bad event</strong> = weak/wrong event.
      <strong>Bad prompt</strong> = keep the event idea, rewrite the prompt.
      ${existing ? `Saved: <strong>${escapeHtml(existing)}</strong>.` : ""}
    </p>

    <div class="actions">
      <button type="button" class="btn-good ${existing === "good" ? "is-active" : ""}" data-act="good">Good</button>
      <button type="button" class="btn-bad-event ${existing === "bad_event" ? "is-active" : ""}" data-act="bad-event">Bad event</button>
      <button type="button" class="btn-bad-prompt ${existing === "bad_prompt" ? "is-active" : ""}" data-act="bad-prompt">Bad prompt</button>
    </div>

    <label class="note-label" for="note">Optional feedback</label>
    <textarea id="note" maxlength="280" placeholder="Optional — why this rating">${escapeHtml(draftNote)}</textarea>

    <div class="nav">
      <button type="button" data-act="prev" ${index === 0 ? "disabled" : ""}>Back</button>
      <button type="button" data-act="next">${index === total - 1 ? "Finish" : "Next"}</button>
    </div>

    <p class="status ${statusOk ? "is-ok" : ""}">${escapeHtml(statusMsg)}</p>

    <div class="toolbar">
      <button type="button" data-act="copy">Copy results</button>
      <button type="button" data-act="done-view">Review / export</button>
      <button type="button" data-act="clear">Clear progress</button>
      <p class="links"><a href="./">← HistoTap</a> · <a href="./anecdote-rate.html">Anecdote A/B</a></p>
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
  const total = batch.events.length;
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
      <p class="links"><a href="./">← HistoTap</a> · <a href="./anecdote-rate.html">Anecdote A/B</a></p>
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
  if (act === "good") saveChoice("good");
  else if (act === "bad-event") saveChoice("bad_event");
  else if (act === "bad-prompt") saveChoice("bad_prompt");
  else if (act === "prev") go(-1);
  else if (act === "next") {
    if (index >= batch.events.length - 1) {
      index = batch.events.length;
      setStatus("", false);
      render();
    } else {
      go(1);
    }
  } else if (act === "copy") copyResults();
  else if (act === "done-view") {
    index = batch.events.length;
    setStatus("", false);
    render();
  } else if (act === "restart") {
    index = 0;
    draftNote = noteForCurrent();
    setStatus("", false);
    render();
  } else if (act === "clear") clearProgress();
}

function formatTheme(theme) {
  return String(theme || "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
