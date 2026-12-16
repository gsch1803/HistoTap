/**
 * Phone-friendly event + prompt rater.
 * Local ratings in localStorage; Good also upserts to D1 (ADMIN_SECRET).
 * Save feedback syncs all ratings to D1; Generate new examples calls the Worker generator.
 */

const STORAGE_KEY = "histotap:v1:event-prompt-ratings";
const SECRET_KEY = "histotap:adminSecret";
const LIVE_BATCH_KEY = "histotap:v1:event-prompt-live-batch";
/** Resolve from this module URL so the document path (/event-rate vs /event-rate.html) cannot break the fetch. */
const DATA_URL = new URL("../data/event-prompt-rate-batch.json", import.meta.url).href;
const VETTED_STATUS = "awaiting approved anecdote";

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
/** @type {boolean} */
let busy = false;

boot().catch((err) => {
  console.error(err);
  if (root) {
    root.innerHTML = `<div class="error">Couldn’t load batch: ${escapeHtml(
      String(err.message || err)
    )}</div>`;
  }
});

async function boot() {
  const live = readLiveBatch();
  if (live?.events?.length) {
    batch = live;
  } else {
    const res = await fetch(DATA_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error(`${DATA_URL} ${res.status}`);
    batch = await res.json();
  }
  if (!batch?.events?.length) throw new Error("No events in batch");

  // Drop already-vetted items when secret is known (id + normalized title).
  await filterOutVettedQuietly();

  if (!batch.events.length) {
    throw new Error(
      "Every event in this batch is already vetted. Use Generate new examples on the review screen."
    );
  }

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
  if (root) root.setAttribute("data-booted", "1");
  if (typeof window !== "undefined" && window.__histotapEventRateLoadTimer) {
    clearTimeout(window.__histotapEventRateLoadTimer);
    window.__histotapEventRateLoadTimer = 0;
  }
  render();
}

function normalizeKey(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[—–−]/g, "-")
    .replace(/[''`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function readLiveBatch() {
  try {
    const raw = sessionStorage.getItem(LIVE_BATCH_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeLiveBatch(next) {
  try {
    if (next) sessionStorage.setItem(LIVE_BATCH_KEY, JSON.stringify(next));
    else sessionStorage.removeItem(LIVE_BATCH_KEY);
  } catch (err) {
    console.warn("sessionStorage live batch write failed", err);
  }
}

/** When unlocked, hide events already in vetted_events (never re-rate Goods). */
async function filterOutVettedQuietly() {
  const secret = getSecret();
  if (!secret || !batch?.events?.length) return;
  try {
    const url = new URL("/api/vetted", location.origin);
    url.searchParams.set("secret", secret);
    url.searchParams.set("limit", "5000");
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const events = Array.isArray(data.events) ? data.events : [];
    const ids = new Set();
    const titles = new Set();
    for (const row of events) {
      if (row.eventId) ids.add(normalizeKey(row.eventId));
      if (row.title) titles.add(normalizeKey(row.title));
    }
    const before = batch.events.length;
    batch.events = batch.events.filter((ev) => {
      const idKey = normalizeKey(ev.eventId);
      const titleKey = normalizeKey(ev.title);
      if (idKey && ids.has(idKey)) return false;
      if (titleKey && titles.has(titleKey)) return false;
      return true;
    });
    if (batch.events.length !== before) {
      writeLiveBatch(batch);
    }
  } catch (err) {
    console.warn("vetted filter skipped", err);
  }
}

function getSecret() {
  try {
    return sessionStorage.getItem(SECRET_KEY) || "";
  } catch {
    return "";
  }
}

function setSecret(value) {
  try {
    const v = String(value || "").trim();
    if (v) sessionStorage.setItem(SECRET_KEY, v);
    else sessionStorage.removeItem(SECRET_KEY);
  } catch (err) {
    console.warn("sessionStorage write failed", err);
  }
}

function ensureSecret() {
  let secret = getSecret();
  if (secret) return secret;
  const entered = window.prompt(
    "Enter ADMIN_SECRET (same secret as stats.html) for vetted saves, Save feedback, and Generate new examples."
  );
  if (entered == null) return "";
  secret = String(entered).trim();
  if (!secret) return "";
  setSecret(secret);
  return secret;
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
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        batchId: next.batchId,
        ratings: next.ratings || {},
        updatedAt: next.updatedAt || new Date().toISOString(),
      })
    );
  } catch (err) {
    console.warn("localStorage write failed", err);
  }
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
async function saveChoice(choice) {
  if (busy) return;
  const ev = batch.events[index];
  if (!ev) return;

  const prevChoice = choiceForCurrent();
  const note = String(draftNote || "").trim().slice(0, 280);

  busy = true;
  render();
  try {
    if (choice === "good") {
      const secret = ensureSecret();
      if (!secret) {
        setStatus("Good needs ADMIN_SECRET to write the vetted pipeline.", false);
        return;
      }
      await upsertVetted(ev, note, secret);
    } else if (prevChoice === "good") {
      const secret = getSecret() || ensureSecret();
      if (!secret) {
        setStatus("Leaving Good needs ADMIN_SECRET to un-vet on the server.", false);
        return;
      }
      await unvetEvent(ev.eventId, secret);
    }

    const rating = {
      eventId: ev.eventId,
      title: ev.title,
      prompt: ev.prompt,
      choice,
      note: note || null,
      ratedAt: new Date().toISOString(),
      batchId: batch.batchId,
      vetted: choice === "good",
    };

    const state = readState();
    state.ratings[ev.eventId] = rating;
    state.batchId = batch.batchId;
    state.updatedAt = rating.ratedAt;
    writeState(state);

    const labels = {
      good: "Good — vetted (awaiting approved anecdote)",
      bad_event: "Bad event (feedback only)",
      bad_prompt: "Bad prompt (feedback only)",
    };
    setStatus(`Saved: ${labels[choice] || choice}.`, true);
    advanceAfterSave();
  } catch (err) {
    console.error(err);
    setStatus(String(err.message || err), false);
  } finally {
    busy = false;
    render();
  }
}

async function upsertVetted(ev, note, secret) {
  const res = await fetch("/api/vetted", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-admin-secret": secret,
    },
    body: JSON.stringify({
      secret,
      eventId: ev.eventId,
      batchId: batch.batchId,
      title: ev.title,
      prompt: ev.prompt,
      era: ev.era || null,
      yearLabel: ev.yearLabel || null,
      yearRangeLabel: ev.yearRangeLabel || null,
      theme: ev.theme || null,
      why: ev.why || null,
      note: note || null,
      status: VETTED_STATUS,
      year: ev.year || null,
      yearRange: ev.yearRange || null,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.error === "unauthorized") {
      setSecret("");
      throw new Error("Wrong ADMIN_SECRET — try again.");
    }
    if (data.error === "admin_secret_unset") {
      throw new Error("ADMIN_SECRET is not set on the Worker yet.");
    }
    throw new Error(data.message || data.error || `Vet failed (${res.status})`);
  }
}

async function unvetEvent(eventId, secret) {
  const url = new URL("/api/vetted", location.origin);
  url.searchParams.set("secret", secret);
  url.searchParams.set("eventId", eventId);
  const res = await fetch(url, { method: "DELETE", cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.error === "unauthorized") {
      setSecret("");
      throw new Error("Wrong ADMIN_SECRET — could not un-vet.");
    }
    throw new Error(data.message || data.error || `Un-vet failed (${res.status})`);
  }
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
}

function go(delta) {
  if (busy) return;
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
    if (r.choice === "good") lines.push(`vettedStatus: ${VETTED_STATUS}`);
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
  if (busy) return;
  if (!confirm("Clear all event + prompt ratings on this phone? (Does not delete server vetted rows.)")) {
    return;
  }
  writeState({
    batchId: batch.batchId,
    ratings: {},
    updatedAt: new Date().toISOString(),
  });
  index = 0;
  draftNote = "";
  setStatus("Cleared local progress.", true);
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
  const unlocked = !!getSecret();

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
      <strong>Good</strong> saves to the vetted pipeline (status: awaiting approved anecdote) — needs ADMIN_SECRET.
      Use <strong>Save feedback</strong> on the review screen to sync all ratings + notes to the server.
      ${existing ? `Saved: <strong>${escapeHtml(existing)}</strong>.` : ""}
      ${unlocked ? " Secret unlocked." : ""}
    </p>

    <div class="actions">
      <button type="button" class="btn-good ${existing === "good" ? "is-active" : ""}" data-act="good" ${busy ? "disabled" : ""}>Good</button>
      <button type="button" class="btn-bad-event ${existing === "bad_event" ? "is-active" : ""}" data-act="bad-event" ${busy ? "disabled" : ""}>Bad event</button>
      <button type="button" class="btn-bad-prompt ${existing === "bad_prompt" ? "is-active" : ""}" data-act="bad-prompt" ${busy ? "disabled" : ""}>Bad prompt</button>
    </div>

    <label class="note-label" for="note">Optional feedback</label>
    <textarea id="note" maxlength="280" placeholder="Optional — why this rating" ${busy ? "disabled" : ""}>${escapeHtml(draftNote)}</textarea>

    <div class="nav">
      <button type="button" data-act="prev" ${index === 0 || busy ? "disabled" : ""}>Back</button>
      <button type="button" data-act="next" ${busy ? "disabled" : ""}>${index === total - 1 ? "Finish" : "Next"}</button>
    </div>

    <p class="status ${statusOk ? "is-ok" : ""}">${escapeHtml(busy ? "Saving…" : statusMsg)}</p>

    <div class="toolbar">
      <button type="button" data-act="copy" ${busy ? "disabled" : ""}>Copy results</button>
      <button type="button" data-act="done-view" ${busy ? "disabled" : ""}>Review / export</button>
      <button type="button" data-act="secret" ${busy ? "disabled" : ""}>${unlocked ? "Change secret" : "Unlock secret"}</button>
      <button type="button" data-act="clear" ${busy ? "disabled" : ""}>Clear progress</button>
      <p class="links"><a href="./">← HistoTap</a> · <a href="./vetted.html">Vetted list</a> · <a href="./anecdote-rate.html">Anecdote A/B</a></p>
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
  const unlocked = !!getSecret();
  return `
    <div class="done">
      <h2>${heading}</h2>
      <p>${done} / ${total} rated · batch <code>${escapeHtml(batch.batchId)}</code></p>
      <p class="hint">
        <strong>Save feedback</strong> writes every rating + note to the server (ADMIN_SECRET).
        <strong>Generate new examples</strong> runs the taste-fit generator for 10 fresh events (needs OPENAI_API_KEY on the Worker) and skips anything already vetted.
      </p>
      <div class="actions">
        <button type="button" class="btn-good" data-act="save-feedback" ${busy ? "disabled" : ""}>Save feedback</button>
        <button type="button" class="btn-generate" data-act="generate" ${busy ? "disabled" : ""}>Generate new examples</button>
      </div>
      <button type="button" data-act="copy" ${busy ? "disabled" : ""}>Copy results</button>
      <button type="button" data-act="secret" ${busy ? "disabled" : ""}>${unlocked ? "Change secret" : "Unlock secret"}</button>
      <pre class="export" id="export-pre">${escapeHtml(text)}</pre>
      <p class="status ${statusOk ? "is-ok" : ""}">${escapeHtml(busy ? "Working…" : statusMsg)}</p>
      <div class="nav">
        <button type="button" data-act="restart" ${busy ? "disabled" : ""}>Back to first</button>
        <button type="button" data-act="clear" ${busy ? "disabled" : ""}>Clear progress</button>
      </div>
      <p class="links"><a href="./">← HistoTap</a> · <a href="./vetted.html">Vetted list</a> · <a href="./anecdote-rate.html">Anecdote A/B</a></p>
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
  } else if (act === "secret") {
    const entered = window.prompt("ADMIN_SECRET (same as stats.html)", getSecret());
    if (entered == null) return;
    setSecret(entered);
    setStatus(getSecret() ? "Secret saved in this browser session." : "Secret cleared.", true);
    filterOutVettedQuietly().then(() => render());
  } else if (act === "clear") clearProgress();
  else if (act === "save-feedback") saveFeedbackToServer();
  else if (act === "generate") generateNewExamples();
}

async function saveFeedbackToServer() {
  if (busy || !batch) return;
  const secret = ensureSecret();
  if (!secret) {
    setStatus("Save feedback needs ADMIN_SECRET.", false);
    render();
    return;
  }
  const state = readState();
  const ratings = batch.events
    .map((ev) => {
      const r = state.ratings[ev.eventId];
      if (!r) return null;
      return {
        eventId: ev.eventId,
        batchId: batch.batchId,
        title: ev.title,
        prompt: ev.prompt,
        choice: r.choice,
        note: r.note || null,
        era: ev.era || null,
        theme: ev.theme || null,
        why: ev.why || null,
        ratedAt: r.ratedAt,
        year: ev.year || null,
        yearRange: ev.yearRange || null,
      };
    })
    .filter(Boolean);

  if (!ratings.length) {
    setStatus("No ratings to save yet.", false);
    render();
    return;
  }

  busy = true;
  render();
  try {
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-admin-secret": secret,
      },
      body: JSON.stringify({ secret, ratings }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.error === "unauthorized") {
        setSecret("");
        throw new Error("Wrong ADMIN_SECRET — try again.");
      }
      throw new Error(data.message || data.error || `Save failed (${res.status})`);
    }
    setStatus(`Saved ${data.saved} rating(s) to the server.`, true);
  } catch (err) {
    console.error(err);
    setStatus(String(err.message || err), false);
  } finally {
    busy = false;
    render();
  }
}

async function generateNewExamples() {
  if (busy) return;
  const secret = ensureSecret();
  if (!secret) {
    setStatus("Generate needs ADMIN_SECRET.", false);
    render();
    return;
  }

  busy = true;
  setStatus("Generating 10 fresh events…", true);
  render();
  try {
    const res = await fetch("/api/rater/generate", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-admin-secret": secret,
      },
      body: JSON.stringify({ secret, n: 10 }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.error === "unauthorized") {
        setSecret("");
        throw new Error("Wrong ADMIN_SECRET — try again.");
      }
      if (data.error === "openai_key_unset") {
        throw new Error(
          data.message ||
            "OPENAI_API_KEY is not set on the Worker. Add it in Cloudflare → Worker secrets."
        );
      }
      throw new Error(data.message || data.error || `Generate failed (${res.status})`);
    }
    if (!data.batch?.events?.length) {
      throw new Error("Generator returned an empty batch.");
    }

    batch = data.batch;
    writeLiveBatch(batch);
    writeState({
      batchId: batch.batchId,
      ratings: {},
      updatedAt: new Date().toISOString(),
    });
    index = 0;
    draftNote = "";
    const meta = data.meta || {};
    setStatus(
      `Loaded ${batch.events.length} new events (blocked ${meta.vettedBlocked || 0} vetted).`,
      true
    );
  } catch (err) {
    console.error(err);
    setStatus(String(err.message || err), false);
  } finally {
    busy = false;
    render();
  }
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
