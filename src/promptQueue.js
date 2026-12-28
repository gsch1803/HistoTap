/**
 * Official prompt-queue phone review.
 * Queues dual-reveal cards in ~era ratio; approve → event bank → 2-week D1 forecast.
 * Progress persists in D1 via /api/prompt-queue (not localStorage).
 */

const DATA_URL = new URL("../data/prompt-queue-batch.json", import.meta.url).href;

const BATCH_ID = "prompt-queue-official-v1";

/** Same unguessable token the Worker expects (also required in the page URL). */
const EXPECTED_TOKEN = "080e82cb6d70a2115deba9e2f794e88ed3520691a59efe7e";

const DIFFICULTIES = ["easy", "medium", "hard"];

const ERA_LABELS = {
  deep_time: "Deep time",
  prehistory: "Prehistory",
  ancient: "Ancient",
  more_recent: "More recent",
};

/** @typedef {"approve"|"disapprove"} Choice */
/** @typedef {"significance"|"anecdote"} AnecdotePick */
/** @typedef {"easy"|"medium"|"hard"} Difficulty */

/**
 * @param {unknown} input
 * @returns {Difficulty[]}
 */
function normalizeDifficulties(input) {
  /** @type {unknown[]} */
  let raw = [];
  if (Array.isArray(input)) raw = input;
  else if (typeof input === "string" && input.trim()) raw = [input.trim()];
  else if (input && typeof input === "object") {
    const obj = /** @type {Record<string, unknown>} */ (input);
    if (Array.isArray(obj.difficulties)) raw = obj.difficulties;
    else if (obj.difficulty != null) raw = [obj.difficulty];
  }
  /** @type {Set<string>} */
  const set = new Set();
  for (const x of raw) {
    const d = String(x || "")
      .trim()
      .toLowerCase();
    if (DIFFICULTIES.includes(/** @type {Difficulty} */ (d))) set.add(d);
  }
  return /** @type {Difficulty[]} */ (
    DIFFICULTIES.filter((d) => set.has(d))
  );
}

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
/** @type {Record<string, {
 *   choice?: Choice,
 *   anecdotePick?: AnecdotePick | null,
 *   difficulty?: Difficulty | null,
 *   feedback?: string,
 *   updatedAt?: string,
 * }>} */
let decisions = {};
/** @type {unknown} */
let forecast = null;
/** @type {unknown} */
let shortage = null;
/** @type {unknown[]} */
let bank = [];
let token = "";
let saveStatus = "";
let saveOk = true;
let ready = false;
let saveTimer = 0;
let noteTimer = 0;
let saveSeq = 0;

/** Draft fields for the current card before submit. */
let draftPick = /** @type {AnecdotePick | ""} */ ("");
/** @type {Difficulty[]} */
let draftDifficulties = [];
let draftFeedback = "";

function readTokenFromUrl() {
  const params = new URLSearchParams(location.search);
  return (params.get("t") || params.get("token") || "").trim();
}

async function loadBatch() {
  const res = await fetch(DATA_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`Failed to load queue batch (${res.status})`);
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
  const res = await fetch(apiUrl("/api/prompt-queue"), { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Load failed (${res.status})`);
  }
  index = Math.max(0, Number(data.index) || 0);
  decisions =
    data.decisions && typeof data.decisions === "object" ? data.decisions : {};
  forecast = data.forecast || null;
  shortage = data.shortage || null;
  bank = Array.isArray(data.bank) ? data.bank : [];
}

function safeIndex() {
  if (!items.length) return 0;
  return Math.min(Math.max(0, index), items.length - 1);
}

function currentDecision() {
  const item = items[safeIndex()];
  return item ? decisions[item.id] || null : null;
}

function syncDraftFromDecision() {
  const d = currentDecision();
  draftPick = /** @type {AnecdotePick | ""} */ (d?.anecdotePick || "");
  draftDifficulties = normalizeDifficulties(d || {});
  draftFeedback = d?.feedback || "";
}

/**
 * @param {Difficulty} diff
 */
function toggleDraftDifficulty(diff) {
  if (draftDifficulties.includes(diff)) {
    draftDifficulties = draftDifficulties.filter((d) => d !== diff);
  } else {
    draftDifficulties = normalizeDifficulties([...draftDifficulties, diff]);
  }
}

function counted() {
  let approved = 0;
  let disapproved = 0;
  for (const item of items) {
    const c = decisions[item.id]?.choice;
    if (c === "approve") approved += 1;
    if (c === "disapprove") disapproved += 1;
  }
  return { approved, disapproved, done: approved + disapproved };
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

function scheduleIndexSave() {
  if (!ready || !token) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    void persistIndexOnly();
  }, 350);
}

async function persistIndexOnly() {
  if (!ready || !token) return;
  const seq = ++saveSeq;
  try {
    const res = await fetch(apiUrl("/api/prompt-queue"), {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-prompt-queue-token": token,
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        index: safeIndex(),
        decisions,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== saveSeq) return;
    if (!res.ok) {
      throw new Error(data.message || data.error || `Save failed (${res.status})`);
    }
    if (data.forecast) forecast = data.forecast;
    if (data.shortage) shortage = data.shortage;
    if (Array.isArray(data.bank)) bank = data.bank;
    updateStatus(`Saved · card ${safeIndex() + 1}`, true);
  } catch (err) {
    if (seq !== saveSeq) return;
    console.error(err);
    updateStatus(String(err.message || err), false);
  }
}

/**
 * @param {Choice} choice
 */
async function submitChoice(choice) {
  const item = items[safeIndex()];
  if (!item || !token) return;

  if (choice === "approve") {
    if (draftPick !== "significance" && draftPick !== "anecdote") {
      updateStatus("Pick which anecdote to keep before approving", false);
      return;
    }
    if (!draftDifficulties.length) {
      updateStatus(
        "Select at least one difficulty (easy / medium / hard) before approving",
        false
      );
      return;
    }
  }

  const seq = ++saveSeq;
  updateStatus("Saving…", true);
  try {
    const res = await fetch(apiUrl("/api/prompt-queue"), {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-prompt-queue-token": token,
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        index: safeIndex(),
        decisions,
        decision: {
          eventId: item.id,
          choice,
          anecdotePick: draftPick || null,
          difficulty: draftDifficulties[0] || null,
          difficulties: draftDifficulties,
          feedback: draftFeedback,
          card: item,
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== saveSeq) return;
    if (!res.ok) {
      throw new Error(data.message || data.error || `Save failed (${res.status})`);
    }
    decisions =
      data.decisions && typeof data.decisions === "object"
        ? data.decisions
        : decisions;
    forecast = data.forecast || forecast;
    shortage = data.shortage || shortage;
    bank = Array.isArray(data.bank) ? data.bank : bank;
    updateStatus(
      choice === "approve"
        ? "Approved · added to event bank"
        : "Disapproved · feedback saved",
      true
    );
    render();
  } catch (err) {
    if (seq !== saveSeq) return;
    console.error(err);
    updateStatus(String(err.message || err), false);
  }
}

function go(delta) {
  if (!items.length) return;
  index = (safeIndex() + delta + items.length) % items.length;
  syncDraftFromDecision();
  scheduleIndexSave();
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function jumpTo(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  index = Math.min(Math.max(0, Math.round(n)), items.length - 1);
  syncDraftFromDecision();
  scheduleIndexSave();
  render();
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
        <h1>HistoTap prompt queue</h1>
        <p class="sub">${escapeHtml(message)}</p>
      </header>
    </div>
  `;
}

function renderShortage() {
  const s = /** @type {{
    needsBackfill?: boolean,
    message?: string,
    shortByEra?: Record<string, number>,
    shortByDifficulty?: Record<string, number>,
    shapeMismatch?: boolean,
    remainingUnusedCount?: number,
  } | null} */ (shortage);
  if (!s?.needsBackfill || !s.message) return "";
  const eraBits = Object.entries(s.shortByEra || {})
    .filter(([, n]) => Number(n) > 0)
    .map(([era, n]) => `${ERA_LABELS[era] || era}: ${n}`);
  const diffBits = Object.entries(s.shortByDifficulty || {})
    .filter(([, n]) => Number(n) > 0)
    .map(([d, n]) => `${d}: ${n}`);
  const detail =
    eraBits.length || diffBits.length
      ? `<ul class="shortage-list">
          ${
            eraBits.length
              ? `<li><span class="shortage-label">Era shortfalls</span> ${escapeHtml(
                  eraBits.join(" · ")
                )}</li>`
              : ""
          }
          ${
            diffBits.length
              ? `<li><span class="shortage-label">Difficulty shortfalls</span> ${escapeHtml(
                  diffBits.join(" · ")
                )}</li>`
              : ""
          }
          ${
            s.shapeMismatch
              ? `<li><span class="shortage-label">Mix mismatch</span> ${escapeHtml(
                  String(s.remainingUnusedCount || 0)
                )} unused bank card(s) cannot finish dual-quota days (2 more recent / 1 each other era + 2 easy / 1 medium / 2 hard).</li>`
              : ""
          }
        </ul>`
      : "";
  return `<div class="shortage" role="status"><p>${escapeHtml(
    s.message
  )}</p>${detail}</div>`;
}

function renderForecast() {
  const f = /** @type {{
    startPuzzleNumber?: number,
    currentPuzzleNumber?: number,
    days?: Array<{
      puzzleNumber: number,
      source: string,
      eventIds: string[],
      titles?: string[],
      eras?: string[],
      difficulties?: string[],
      allowedDifficulties?: string[][],
    }>,
    writesLiveSchedule?: boolean,
  } | null} */ (forecast);
  if (!f?.days?.length) {
    return `<section class="panel"><h2>2-week forecast</h2><p class="hint">No forecast yet.</p></section>`;
  }
  const days = f.days
    .map((day) => {
      const label =
        day.source === "live"
          ? "live schedule"
          : day.source === "bank"
            ? "from bank"
            : day.source === "partial"
              ? "partial bank fill"
              : "needs bank";
      const lines =
        day.eventIds?.length
          ? day.eventIds
              .map((id, i) => {
                const title = day.titles?.[i];
                const era = day.eras?.[i];
                const assigned = day.difficulties?.[i];
                const allowed = day.allowedDifficulties?.[i] || [];
                const show = title || id;
                const eraBit = era ? ` · ${ERA_LABELS[era] || era}` : "";
                const slotBit = assigned
                  ? ` · slot ${assigned}`
                  : "";
                const allowBit =
                  allowed.length > 1
                    ? ` · allows ${allowed.join("/")}`
                    : allowed.length === 1 && allowed[0] !== assigned
                      ? ` · allows ${allowed[0]}`
                      : "";
                return `<div>${escapeHtml(show)}${escapeHtml(
                  eraBit
                )}${escapeHtml(slotBit)}${escapeHtml(allowBit)}</div>`;
              })
              .join("")
          : `<div class="hint">Empty — approve more cards</div>`;
      return `
        <div class="forecast-day">
          <strong>Day ${day.puzzleNumber}<span class="tag">${escapeHtml(
            label
          )}</span></strong>
          ${lines}
        </div>
      `;
    })
    .join("");

  const bankLines =
    bank.length > 0
      ? `<details class="bank-details"><summary>Event bank (${
          bank.length
        })</summary>${bank
          .map((raw) => {
            const row = /** @type {Record<string, unknown>} */ (raw);
            const title = String(row.title || row.event_id || "");
            const era = String(row.era || "");
            const diffs = normalizeDifficulties(row);
            return `<div class="bank-row">${escapeHtml(title)} · ${escapeHtml(
              ERA_LABELS[era] || era
            )} · ${escapeHtml(diffs.join(" / ") || "?")}</div>`;
          })
          .join("")}</details>`
      : "";

  return `
    <section class="panel">
      <h2>2-week forecast</h2>
      <p class="hint">
        Plans ${f.days.length} days starting at puzzle #${Number(
          f.startPuzzleNumber
        ) || "?"}
        (today is #${Number(f.currentPuzzleNumber) || "?"}).
        Live schedule days stay as-is; bank fills unscheduled days with
        2 more recent / 1 deep time / 1 prehistory / 1 ancient and
        2 easy / 1 medium / 2 hard (a multi-difficulty card can fill any one
        of its allowed slots).
        This forecast is stored in D1 and does <em>not</em> write data/schedule.json.
      </p>
      ${bankLines}
      ${days}
    </section>
  `;
}

function render() {
  if (!ready) return;
  const i = safeIndex();
  const item = items[i];
  const { approved, disapproved, done } = counted();
  const existing = decisions[item.id];

  const jumpOptions = items
    .map((c, n) => {
      const mark =
        decisions[c.id]?.choice === "approve"
          ? "✓ "
          : decisions[c.id]?.choice === "disapprove"
            ? "✗ "
            : "";
      const label = `${n + 1}. ${mark}${c.event.slice(0, 40)}${
        c.event.length > 40 ? "…" : ""
      }`;
      return `<option value="${n}" ${n === i ? "selected" : ""}>${escapeHtml(
        label
      )}</option>`;
    })
    .join("");

  const eraLabel = ERA_LABELS[item.era] || item.era;

  app.innerHTML = `
    <header>
      <h1>HistoTap prompt queue</h1>
      <p class="sub">Cards are interleaved ~20% deep time / 20% prehistory / 20% ancient / 40% more recent. Pick an anecdote, select one or more difficulties (an event can fit any selected slot), approve into the event bank (or disapprove with feedback). Each bank-filled day needs 2 more recent + 1 of each other era, and 2 easy + 1 medium + 2 hard. Progress saves to the server.</p>
      <p class="counts">Done ${done}/${items.length} · Bank ${bank.length} · Approved ${approved} · Disapproved ${disapproved}</p>
      <p class="status ${saveOk ? "is-ok" : "is-err"}">${escapeHtml(
        saveStatus || "Ready"
      )}</p>
      ${renderShortage()}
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
        eraLabel
      )} · ${escapeHtml(item.theme)}</p>

      <p class="panel-label">Question prompt</p>
      <p class="prompt-text">${escapeHtml(item.prompt)}</p>

      <p class="panel-label">Modern significance</p>
      <p class="body-text">${escapeHtml(item.modern_significance)}</p>

      <p class="panel-label">Traditional anecdote</p>
      <p class="body-text">${escapeHtml(item.traditional_anecdote)}</p>

      <p class="panel-label">Which anecdote?</p>
      <div class="choice-row">
        <button type="button" data-act="pick" data-pick="significance" class="${
          draftPick === "significance" ? "is-active" : ""
        }">Modern significance</button>
        <button type="button" data-act="pick" data-pick="anecdote" class="${
          draftPick === "anecdote" ? "is-active" : ""
        }">Traditional anecdote</button>
      </div>

      <p class="panel-label">Difficulty <span class="hint">(tap all that fit)</span></p>
      <div class="choice-row" role="group" aria-label="Allowed difficulties">
        ${DIFFICULTIES.map(
          (d) => `
          <button type="button" data-act="diff" data-diff="${d}" aria-pressed="${
            draftDifficulties.includes(d) ? "true" : "false"
          }" class="${
            draftDifficulties.includes(d) ? "is-active" : ""
          }">${d}</button>`
        ).join("")}
      </div>
      <p class="hint">Select every difficulty this event could run as. Forecast assigns it to one matching slot (2 easy / 1 medium / 2 hard per day). Selected: ${
        draftDifficulties.length
          ? escapeHtml(draftDifficulties.join(", "))
          : "none"
      }</p>

      <p class="panel-label">Feedback</p>
      <textarea data-act="feedback" placeholder="Optional note">${escapeHtml(
        draftFeedback
      )}</textarea>

      <div class="actions">
        <button type="button" class="primary" data-act="approve">Approve → event bank</button>
        <button type="button" class="warn" data-act="disapprove">Disapprove</button>
      </div>
      ${
        existing?.choice
          ? `<p class="hint">Saved as <strong>${escapeHtml(
              existing.choice
            )}</strong>${(() => {
              const diffs = normalizeDifficulties(existing);
              return diffs.length
                ? ` · ${escapeHtml(diffs.join(" / "))}`
                : existing.difficulty
                  ? ` · ${escapeHtml(String(existing.difficulty))}`
                  : "";
            })()}${
              existing.anecdotePick
                ? ` · ${escapeHtml(existing.anecdotePick)}`
                : ""
            }</p>`
          : ""
      }
    </section>

    ${renderForecast()}
  `;

  bind();
}

function bind() {
  app.querySelector('[data-act="prev"]')?.addEventListener("click", () => go(-1));
  app.querySelector('[data-act="next"]')?.addEventListener("click", () => go(1));
  app.querySelector('[data-act="jump"]')?.addEventListener("change", (e) => {
    jumpTo(/** @type {HTMLSelectElement} */ (e.target).value);
  });
  for (const btn of app.querySelectorAll('[data-act="pick"]')) {
    btn.addEventListener("click", () => {
      draftPick = /** @type {AnecdotePick} */ (btn.getAttribute("data-pick"));
      render();
    });
  }
  for (const btn of app.querySelectorAll('[data-act="diff"]')) {
    btn.addEventListener("click", () => {
      const diff = /** @type {Difficulty} */ (btn.getAttribute("data-diff"));
      if (DIFFICULTIES.includes(diff)) toggleDraftDifficulty(diff);
      render();
    });
  }
  app.querySelector('[data-act="feedback"]')?.addEventListener("input", (e) => {
    draftFeedback = /** @type {HTMLTextAreaElement} */ (e.target).value;
    window.clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => {}, 400);
  });
  app.querySelector('[data-act="approve"]')?.addEventListener("click", () => {
    void submitChoice("approve");
  });
  app.querySelector('[data-act="disapprove"]')?.addEventListener("click", () => {
    void submitChoice("disapprove");
  });
}

function flushPendingSave() {
  window.clearTimeout(noteTimer);
  window.clearTimeout(saveTimer);
  if (!ready || !token) return;
  const payload = JSON.stringify({
    batchId: BATCH_ID,
    index: safeIndex(),
    decisions,
  });
  try {
    void fetch(apiUrl("/api/prompt-queue"), {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-prompt-queue-token": token,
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
      "Open this page with the queue link that includes ?t=… — that token unlocks server save/load so your phone can reopen without losing progress."
    );
    return;
  }
  if (token !== EXPECTED_TOKEN) {
    renderGate("This queue link token is not valid.");
    return;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPendingSave();
  });
  window.addEventListener("pagehide", flushPendingSave);

  try {
    items = await loadBatch();
    await loadProgress();
    if (index >= items.length) index = Math.max(0, items.length - 1);
    syncDraftFromDecision();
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
