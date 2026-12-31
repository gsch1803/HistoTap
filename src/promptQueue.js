/**
 * Official prompt-queue phone review — full process for game selection.
 * Need-based next card, dual banks, rework/decline, generate via pending poll.
 * Progress persists in D1 via /api/prompt-queue (not localStorage).
 */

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

const ERA_KEYS = ["deep_time", "prehistory", "ancient", "more_recent"];

/** @typedef {"approve"|"rework"|"scrap"} Choice */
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
  return /** @type {Difficulty[]} */ (DIFFICULTIES.filter((d) => set.has(d)));
}

const app = document.getElementById("app");

/** @type {{
 *   id: string,
 *   event: string,
 *   date: string,
 *   era: string,
 *   theme: string,
 *   prompt: string,
 *   modern_significance: string,
 *   traditional_anecdote: string,
 *   anecdote_pick?: AnecdotePick | "",
 *   goldCleanup?: boolean,
 *   newAnecdote?: boolean,
 *   preselectedDifficulties?: Difficulty[],
 *   reworked?: boolean,
 *   reworkFeedback?: string,
 *   usedInPuzzle?: number | null,
 *   usedInGameDate?: string | null,
 *   wiki?: {
 *     articleTitle?: string,
 *     articleUrl?: string,
 *     images?: Array<{ src?: string, caption?: string, license?: string, file?: string }>,
 *     selectedIndex?: number,
 *     status?: string,
 *   } | null,
 * } | null} */
let current = null;
let wikiSaveSeq = 0;
/** @type {Record<string, {
 *   choice?: Choice | string,
 *   anecdotePick?: AnecdotePick | null,
 *   difficulty?: Difficulty | null,
 *   difficulties?: Difficulty[] | null,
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
/** @type {{ total?: number, byEra?: Record<string, number> } | null} */
let unreviewed = null;
/** @type {{ count?: number, completeDaysCovered?: number, forecastDays?: number, byEra?: Record<string, number> } | null} */
let approved = null;
let reworkCount = 0;
/** @type {Record<string, unknown> | null} */
let generation = null;
/** @type {Array<{
 *   puzzleNumber?: number,
 *   source?: string,
 *   label?: string,
 *   approvedCount?: number,
 *   unreviewedCount?: number,
 * }>} */
let committed = [];
/** @type {Array<Record<string, unknown>>} */
let goldNeedsDifficulty = [];
/** @type {Array<Record<string, unknown>>} */
let nearDuplicates = [];
let anecdoteCount = 0;
let token = "";
let saveStatus = "";
let saveOk = true;
let ready = false;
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

function apiUrl(path, extra = {}) {
  const url = new URL(path, location.origin);
  url.searchParams.set("t", token);
  url.searchParams.set("batch", BATCH_ID);
  for (const [k, v] of Object.entries(extra)) {
    if (v != null) url.searchParams.set(k, String(v));
  }
  return url;
}

/**
 * @param {Record<string, unknown>} data
 */
function applyServerState(data) {
  decisions =
    data.decisions && typeof data.decisions === "object"
      ? /** @type {typeof decisions} */ (data.decisions)
      : decisions;
  forecast = data.forecast || forecast;
  shortage = data.shortage || shortage;
  bank = Array.isArray(data.bank) ? data.bank : bank;
  if (data.unreviewed && typeof data.unreviewed === "object") {
    unreviewed = /** @type {typeof unreviewed} */ (data.unreviewed);
  }
  if (data.approved && typeof data.approved === "object") {
    approved = /** @type {typeof approved} */ (data.approved);
  }
  if (data.reworkCount != null) reworkCount = Number(data.reworkCount) || 0;
  if (data.generation && typeof data.generation === "object") {
    generation = /** @type {Record<string, unknown>} */ (data.generation);
  }
  if (Array.isArray(data.committed)) {
    committed = data.committed;
  }
  if (Array.isArray(data.goldNeedsDifficulty)) {
    goldNeedsDifficulty = data.goldNeedsDifficulty;
  }
  if (Array.isArray(data.nearDuplicates)) {
    nearDuplicates = data.nearDuplicates;
  }
  if (data.anecdoteCount != null) {
    anecdoteCount = Number(data.anecdoteCount) || 0;
  } else if (Array.isArray(data.anecdoteNeeds)) {
    anecdoteCount = data.anecdoteNeeds.length;
  }
  if (data.current && typeof data.current === "object") {
    const c = /** @type {Record<string, unknown>} */ (data.current);
    const reworkFeedback = String(c.reworkFeedback || c.rework_feedback || "").trim();
    const usedPuzzleRaw = c.usedInPuzzle ?? c.used_in_puzzle;
    const usedPuzzle =
      usedPuzzleRaw != null && usedPuzzleRaw !== ""
        ? Number(usedPuzzleRaw)
        : null;
    const pickRaw = String(c.anecdote_pick || c.anecdotePick || "")
      .trim()
      .toLowerCase();
    const anecdotePick =
      pickRaw === "significance" || pickRaw === "anecdote"
        ? /** @type {AnecdotePick} */ (pickRaw)
        : /** @type {""} */ ("");
    const preselected = normalizeDifficulties(
      Array.isArray(c.preselectedDifficulties) ? c.preselectedDifficulties : []
    );
    const newAnecdote = Boolean(c.newAnecdote);
    const wiki =
      c.wiki && typeof c.wiki === "object"
        ? /** @type {NonNullable<typeof current>["wiki"]} */ (c.wiki)
        : null;
    current = {
      id: String(c.id || c.event_id || ""),
      event: String(c.event || c.title || ""),
      date: String(c.date || c.date_label || ""),
      era: String(c.era || ""),
      theme: String(c.theme || ""),
      prompt: String(c.prompt || ""),
      modern_significance: String(c.modern_significance || ""),
      traditional_anecdote: String(c.traditional_anecdote || ""),
      anecdote_pick: anecdotePick,
      goldCleanup: Boolean(c.goldCleanup) || Boolean(c.needs_difficulty),
      newAnecdote,
      preselectedDifficulties: preselected,
      reworked: (Boolean(c.reworked) || Boolean(reworkFeedback)) && !newAnecdote,
      reworkFeedback,
      usedInPuzzle: Number.isFinite(usedPuzzle) ? usedPuzzle : null,
      usedInGameDate: String(c.usedInGameDate || c.used_in_game_date || "").trim() || null,
      wiki,
    };
  } else if (data.current === null) {
    current = null;
  }
}

/**
 * Wikipedia link + 3-image picker. Selection saves alone and never resets drafts.
 * @param {NonNullable<typeof current>} item
 */
function renderWikiPicker(item) {
  const wiki = item.wiki;
  if (!wiki || (!wiki.articleUrl && !(wiki.images && wiki.images.length))) {
    if (wiki?.status === "failed") {
      return `<p class="panel-label">Wikipedia</p>
        <p class="hint">No matching article found yet — backfill will retry.</p>`;
    }
    return `<p class="panel-label">Wikipedia</p>
      <p class="hint">Resolving article and images…</p>`;
  }
  const images = Array.isArray(wiki.images) ? wiki.images : [];
  const selected = Math.max(
    0,
    Math.min(
      Math.max(0, images.length - 1),
      Math.round(Number(wiki.selectedIndex) || 0)
    )
  );
  const link = wiki.articleUrl
    ? `<p class="wiki-link"><a href="${escapeAttr(
        wiki.articleUrl
      )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
        wiki.articleTitle || "Wikipedia article"
      )}</a></p>`
    : `<p class="hint">Article URL missing</p>`;
  const tiles = images.length
    ? `<div class="wiki-images" role="listbox" aria-label="Choose reveal image">
        ${images
          .map((img, i) => {
            const isSel = i === selected;
            return `<button type="button" class="wiki-image-btn ${
              isSel ? "is-selected" : ""
            }" data-act="wiki-img" data-idx="${i}" role="option" aria-selected="${
              isSel ? "true" : "false"
            }">
              <img src="${escapeAttr(String(img.src || ""))}" alt="${escapeAttr(
              img.caption || wiki.articleTitle || `Candidate ${i + 1}`
            )}" loading="lazy" decoding="async" />
              <span class="wiki-image-meta">${escapeHtml(
                img.license || "Wikipedia"
              )}${isSel ? " · selected" : ""}</span>
            </button>`;
          })
          .join("")}
      </div>`
    : `<p class="hint">No usable images on this article yet.</p>`;
  return `<p class="panel-label">Wikipedia image <span class="hint">(tap to select · saves immediately)</span></p>
    ${link}
    ${tiles}`;
}

/**
 * @param {number} index
 */
async function selectWikiImageIndex(index) {
  if (!current || !token) return;
  const wiki = current.wiki;
  if (!wiki?.images?.length) return;
  const idx = Math.max(0, Math.min(wiki.images.length - 1, index));
  // Optimistic local update — never touch decisions / drafts.
  current = {
    ...current,
    wiki: { ...wiki, selectedIndex: idx },
  };
  render();
  const seq = ++wikiSaveSeq;
  try {
    const res = await fetch(apiUrl("/api/prompt-queue/wiki-image"), {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-prompt-queue-token": token,
      },
      body: JSON.stringify({
        eventId: current.id,
        selectedIndex: idx,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== wikiSaveSeq) return;
    if (!res.ok) {
      throw new Error(data.message || data.error || `Save failed (${res.status})`);
    }
    if (data.wiki && current && current.id === String(data.eventId || current.id)) {
      current = { ...current, wiki: data.wiki };
    }
    updateStatus("Image selected", true);
  } catch (err) {
    if (seq !== wikiSaveSeq) return;
    console.error(err);
    updateStatus(String(err.message || err), false);
  }
}

/** @param {string} s */
function escapeAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function loadProgress() {
  const res = await fetch(apiUrl("/api/prompt-queue"), { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Load failed (${res.status})`);
  }
  applyServerState(data);
}

let wikiPollTimer = 0;
let wikiPollTries = 0;

/**
 * Soft-refresh Wikipedia media for the current card without resetting drafts
 * or review decisions. First try a dedicated resolve call, then light polls.
 */
function scheduleWikiPoll() {
  window.clearTimeout(wikiPollTimer);
  const item = current;
  if (!item?.id) return;
  const wiki = item.wiki;
  if (
    wiki &&
    (wiki.status === "ok" ||
      wiki.status === "failed" ||
      (wiki.images && wiki.images.length))
  ) {
    wikiPollTries = 0;
    return;
  }
  if (wikiPollTries >= 6) return;
  wikiPollTimer = window.setTimeout(() => {
    void (async () => {
      wikiPollTries += 1;
      const id = current?.id;
      if (!id || id !== item.id) return;
      try {
        if (wikiPollTries <= 2) {
          const res = await fetch(apiUrl("/api/prompt-queue/wiki-resolve"), {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-prompt-queue-token": token,
            },
            body: JSON.stringify({ eventId: id }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.wiki && current && current.id === id) {
            current = { ...current, wiki: data.wiki };
            render();
            return;
          }
        } else {
          const res = await fetch(apiUrl("/api/prompt-queue"), {
            cache: "no-store",
          });
          const data = await res.json().catch(() => ({}));
          const c = data?.current;
          if (
            c &&
            String(c.id || c.event_id || "") === id &&
            c.wiki &&
            current &&
            current.id === id
          ) {
            current = { ...current, wiki: c.wiki };
            render();
            return;
          }
        }
        scheduleWikiPoll();
      } catch {
        scheduleWikiPoll();
      }
    })();
  }, wikiPollTries === 0 ? 200 : 900);
}

function currentDecision() {
  return current ? decisions[current.id] || null : null;
}

function syncDraftFromDecision() {
  // Reworked cards are a fresh review: prior notes live only in the Reworked banner.
  if (current?.reworked) {
    draftPick = "";
    draftDifficulties = [];
    draftFeedback = "";
    return;
  }
  const d = currentDecision();
  const choice = String(d?.choice || "");
  if (choice === "awaiting_rereview") {
    draftPick = "";
    draftDifficulties = current?.newAnecdote
      ? normalizeDifficulties(current.preselectedDifficulties || [])
      : [];
    draftFeedback = "";
    if (current?.newAnecdote) {
      draftPick = "anecdote";
    }
    return;
  }
  draftPick = /** @type {AnecdotePick | ""} */ (d?.anecdotePick || "");
  draftDifficulties = normalizeDifficulties(d || {});
  draftFeedback = d?.feedback || "";
  // New-anecdote returns: preselect difficulties Garrett already set.
  if (current?.newAnecdote && !draftDifficulties.length) {
    draftDifficulties = normalizeDifficulties(
      current.preselectedDifficulties || []
    );
  }
  // Gold cleanup: traditional anecdote is preselected when both reveals exist.
  if (!draftPick && (current?.goldCleanup || current?.newAnecdote)) {
    draftPick =
      current.anecdote_pick === "significance" ||
      current.anecdote_pick === "anecdote"
        ? current.anecdote_pick
        : "anecdote";
  }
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

function updateStatus(message, ok = true) {
  saveStatus = message;
  saveOk = ok;
  const el = app?.querySelector(".status");
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("is-ok", ok);
  el.classList.toggle("is-err", !ok);
}

/**
 * @param {Choice} choice
 */
async function submitChoice(choice) {
  if (!current || !token) return;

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
  if (choice === "rework" && !draftFeedback.trim()) {
    updateStatus("Add feedback before sending to rework", false);
    return;
  }

  const seq = ++saveSeq;
  const wasGoldCleanup = Boolean(current.goldCleanup);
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
        index: 0,
        decisions,
        decision: {
          eventId: current.id,
          choice,
          anecdotePick: draftPick || null,
          difficulty: draftDifficulties[0] || null,
          difficulties: draftDifficulties,
          feedback: draftFeedback,
          card: current,
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== saveSeq) return;
    if (!res.ok) {
      throw new Error(data.message || data.error || `Save failed (${res.status})`);
    }
    applyServerState(data);
    syncDraftFromDecision();
    const labels = {
      approve: wasGoldCleanup
        ? "Difficulty set · in day assembly"
        : "Approved · added to event bank",
      rework: "Sent to rework",
      scrap: "Declined",
    };
    updateStatus(labels[choice] || "Saved", true);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    if (seq !== saveSeq) return;
    console.error(err);
    updateStatus(String(err.message || err), false);
  }
}

async function requestGenerate() {
  if (!token) return;
  const seq = ++saveSeq;
  updateStatus("Requesting generation…", true);
  try {
    const res = await fetch(apiUrl("/api/prompt-queue/generate"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-prompt-queue-token": token,
      },
      body: JSON.stringify({ batchId: BATCH_ID, count: 20 }),
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== saveSeq) return;
    if (!res.ok) {
      throw new Error(data.message || data.error || `Generate failed (${res.status})`);
    }
    if (data.generation) generation = data.generation;
    else if (data.status) {
      generation = {
        status: data.status,
        requestId: data.requestId,
        message: data.message,
        webhookConfigured: data.webhookConfigured,
        targetMix: data.targetMix,
      };
    }
    updateStatus(String(data.message || "Generation requested"), true);
    render();
  } catch (err) {
    if (seq !== saveSeq) return;
    console.error(err);
    updateStatus(String(err.message || err), false);
  }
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

function renderBars() {
  const uTotal = Number(unreviewed?.total) || 0;
  const uBy = unreviewed?.byEra || {};
  const eraBits = ERA_KEYS.map(
    (e) => `${ERA_LABELS[e] || e} ${Number(uBy[e]) || 0}`
  ).join(" · ");
  const aCount = Number(approved?.count) || bank.length || 0;
  const covered = Number(approved?.completeDaysCovered) || 0;
  const fDays = Number(approved?.forecastDays) || 14;
  const gen = generation || {};
  const genStatus = String(gen.status || "idle");
  const genMsg = String(gen.message || "");
  return `
    <section class="bars" aria-label="Queue banks">
      <div class="bar-card">
        <div class="bar-title">Unfiltered bank</div>
        <div class="bar-metric">${uTotal} left to review</div>
        <div class="bar-sub">${escapeHtml(eraBits)}</div>
      </div>
      <div class="bar-card">
        <div class="bar-title">Approved backlog</div>
        <div class="bar-metric">${covered} / ${fDays} game days</div>
        <div class="bar-sub">${aCount} approved · rework ${reworkCount}</div>
      </div>
    </section>
    <div class="gen-row">
      <button type="button" class="primary" data-act="generate">Generate 20 more</button>
      ${
        anecdoteCount > 0
          ? `<p class="hint awaiting-anecdotes">Awaiting anecdotes: ${anecdoteCount}</p>`
          : ""
      }
      <p class="gen-status" data-gen-status="${escapeHtml(genStatus)}">${escapeHtml(
        genMsg ||
          (genStatus === "pending"
            ? "Queued: generation starts within about 15 minutes. New cards appear in your queue when ready"
            : `Generation: ${genStatus}`)
      )}</p>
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
                )} unused bank card(s) cannot finish dual-quota days.</li>`
              : ""
          }
        </ul>`
      : "";
  return `<div class="shortage" role="status"><p>${escapeHtml(
    s.message
  )}</p>${detail}</div>`;
}

function renderCommittedPanel() {
  const f = /** @type {{ nextUncommittedPuzzle?: number, currentPuzzleNumber?: number, needsCommit?: boolean } | null} */ (
    forecast
  );
  const nextOpen = f?.nextUncommittedPuzzle;
  const note =
    f?.needsCommit && nextOpen != null
      ? `<p class="shortage" role="status">Next game day #${escapeHtml(
          String(nextOpen)
        )} is not committed yet — approve more cards to lock a complete dual-quota set.</p>`
      : "";
  const rows = (committed || [])
    .map((d) => {
      const label =
        d.label ||
        (d.source === "fallback"
          ? `Backup day: ${d.approvedCount ?? "?"} approved + ${
              d.unreviewedCount ?? "?"
            } unreviewed`
          : d.source === "bank"
            ? "committed from bank"
            : String(d.source || "committed"));
      return `<div class="forecast-day"><strong>Day ${escapeHtml(
        String(d.puzzleNumber)
      )}<span class="tag">${escapeHtml(label)}</span></strong></div>`;
    })
    .join("");
  return `
    <section class="panel">
      <h2>Committed / live days</h2>
      <p class="hint">Locked game days beyond the static schedule. Backup days use leftover approved cards plus unreviewed fill for today only.</p>
      ${rows || `<p class="hint">No committed bank days yet.</p>`}
      ${note}
    </section>
  `;
}

function renderForecast() {
  const f = /** @type {{
    startPuzzleNumber?: number,
    currentPuzzleNumber?: number,
    nextUncommittedPuzzle?: number,
    needsCommit?: boolean,
    days?: Array<{
      puzzleNumber: number,
      source: string,
      commitLabel?: string,
      locked?: boolean,
      eventIds: string[],
      titles?: string[],
      eras?: string[],
      difficulties?: string[],
      allowedDifficulties?: string[][],
    }>,
  } | null} */ (forecast);
  if (!f?.days?.length) {
    return `${renderCommittedPanel()}<section class="panel"><h2>2-week forecast</h2><p class="hint">No forecast yet.</p></section>`;
  }
  const days = f.days
    .map((day) => {
      const label =
        day.commitLabel ||
        (day.source === "live"
          ? "live schedule"
          : day.source === "committed"
            ? "committed from bank"
            : day.source === "fallback"
              ? "backup day"
              : day.source === "bank"
                ? "forecast from bank"
                : day.source === "partial"
                  ? "partial bank fill"
                  : "needs bank");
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
                const slotBit = assigned ? ` · slot ${assigned}` : "";
                const allowBit =
                  allowed.length > 1
                    ? ` · allows ${allowed.join("/")}`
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

  return `
    ${renderCommittedPanel()}
    ${renderNearDuplicates()}
    <section class="panel">
      <h2>2-week forecast</h2>
      <p class="hint">
        Complete dual-quota bank days commit automatically into the live game.
        Partial days stay forecast-only.
      </p>
      ${days}
    </section>
  `;
}

/** One-time gold cleanup progress — omitted entirely when none remain. */
function renderGoldCleanupProgress() {
  const n = (goldNeedsDifficulty || []).length;
  if (!n) return "";
  return `<p class="hint gold-cleanup-progress">Gold cleanup: ${n} left</p>`;
}

function renderNearDuplicates() {
  const rows = nearDuplicates || [];
  const n = rows.length;
  if (!n) {
    return `<section class="panel"><h2>Held as possible duplicates (0)</h2><p class="hint">Ingest near-duplicates will appear here for a one-tap release into the queue.</p></section>`;
  }
  const items = rows
    .map((r) => {
      const id = String(r.id || "");
      return `<div class="forecast-day">
        <strong>${escapeHtml(String(r.title || id))}</strong>
        <p class="hint">Matched ${escapeHtml(
          String(r.matchedTitle || r.matchedId || "")
        )} (${escapeHtml(String(r.matchedStatus || ""))}) — ${escapeHtml(
          String(r.reason || "")
        )}</p>
        <button type="button" data-act="release-dup" data-id="${escapeHtml(
          id
        )}">Let through</button>
      </div>`;
    })
    .join("");
  return `<section class="panel">
    <h2>Held as possible duplicates (${n})</h2>
    ${items}
  </section>`;
}

function renderEmptyQueue() {
  app.innerHTML = `
    <header>
      <h1>HistoTap prompt queue</h1>
      <p class="sub">No unreviewed cards left. Generate more or wait for rework ingest.</p>
      ${renderGoldCleanupProgress()}
      <p class="status ${saveOk ? "is-ok" : "is-err"}">${escapeHtml(
        saveStatus || "Ready"
      )}</p>
      ${renderBars()}
      ${renderShortage()}
    </header>
    ${renderForecast()}
  `;
  bind();
}

function render() {
  if (!ready) return;
  if (!current) {
    renderEmptyQueue();
    return;
  }
  const item = current;
  const existing = decisions[item.id];
  const eraLabel = ERA_LABELS[item.era] || item.era;
  const done = Object.values(decisions).filter(
    (d) => d?.choice === "approve" || d?.choice === "rework" || d?.choice === "scrap" || d?.choice === "disapprove"
  ).length;
  const approveLabel = item.goldCleanup
    ? "Confirm → day assembly"
    : "Approve → event bank";

  app.innerHTML = `
    <header>
      <h1>HistoTap prompt queue</h1>
      <p class="sub">Pick an anecdote, select every difficulty that fits, then approve into the game bank — or send to rework / decline. Next card is chosen by era need.</p>
      ${renderGoldCleanupProgress()}
      <p class="counts">Reviewed ${done} · Unreviewed ${
        Number(unreviewed?.total) || 0
      } · Approved ${Number(approved?.count) || bank.length}</p>
      <p class="status ${saveOk ? "is-ok" : "is-err"}">${escapeHtml(
        saveStatus || "Ready"
      )}</p>
      ${renderBars()}
      ${renderShortage()}
    </header>

    <section class="card">
      <div class="card-head">
        <h2 class="event-title">${escapeHtml(item.event)}</h2>
        <p class="card-id">${escapeHtml(item.id)}</p>
      </div>
      <p class="meta">${escapeHtml(item.date)} · ${escapeHtml(
        eraLabel
      )} · ${escapeHtml(item.theme)}</p>
      ${
        item.newAnecdote
          ? `<div class="rework-banner" role="status"><span class="rework-tag">New anecdote</span></div>`
          : item.reworked && item.reworkFeedback
            ? `<div class="rework-banner" role="status">
              <span class="rework-tag">Reworked</span>
              <p class="rework-feedback">${escapeHtml(item.reworkFeedback)}</p>
            </div>`
            : item.reworked
              ? `<div class="rework-banner" role="status"><span class="rework-tag">Reworked</span></div>`
              : ""
      }
      ${
        item.usedInGameDate || item.usedInPuzzle != null
          ? `<p class="hint">Used in game on ${escapeHtml(
              item.usedInGameDate || `puzzle #${item.usedInPuzzle}`
            )}</p>`
          : ""
      }

      <p class="panel-label">Question prompt</p>
      <p class="prompt-text">${escapeHtml(item.prompt)}</p>

      <p class="panel-label">Modern significance</p>
      <p class="body-text">${escapeHtml(item.modern_significance)}</p>

      <p class="panel-label">Traditional anecdote</p>
      <p class="body-text">${escapeHtml(item.traditional_anecdote)}</p>

      ${renderWikiPicker(item)}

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
      <p class="hint">Selected: ${
        draftDifficulties.length
          ? escapeHtml(draftDifficulties.join(", "))
          : "none"
      }</p>

      <p class="panel-label">Feedback</p>
      <textarea data-act="feedback" placeholder="Required for rework">${escapeHtml(
        draftFeedback
      )}</textarea>

      <div class="actions">
        <button type="button" class="primary" data-act="approve">${approveLabel}</button>
        <button type="button" class="warn" data-act="rework">Rework</button>
        <button type="button" data-act="scrap">Decline (uninteresting)</button>
      </div>
      ${
        existing?.choice &&
        existing.choice !== "awaiting_rereview" &&
        !item.reworked
          ? `<p class="hint">Saved as <strong>${escapeHtml(
              String(existing.choice)
            )}</strong>${(() => {
              const diffs = normalizeDifficulties(existing);
              return diffs.length ? ` · ${escapeHtml(diffs.join(" / "))}` : "";
            })()}</p>`
          : ""
      }
    </section>

    ${renderForecast()}
  `;

  bind();
  scheduleWikiPoll();
}

function bind() {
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
  app.querySelector('[data-act="rework"]')?.addEventListener("click", () => {
    void submitChoice("rework");
  });
  app.querySelector('[data-act="scrap"]')?.addEventListener("click", () => {
    void submitChoice("scrap");
  });
  app.querySelector('[data-act="generate"]')?.addEventListener("click", () => {
    void requestGenerate();
  });

  for (const btn of app.querySelectorAll('[data-act="release-dup"]')) {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-id") || "";
      void releaseNearDuplicate(id);
    });
  }

  for (const btn of app.querySelectorAll('[data-act="wiki-img"]')) {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-idx"));
      if (!Number.isFinite(idx)) return;
      void selectWikiImageIndex(idx);
    });
  }
}

/** @param {string} id */
async function releaseNearDuplicate(id) {
  saveStatus = "Releasing held card…";
  saveOk = true;
  render();
  try {
    const res = await fetch(apiUrl("/api/prompt-queue/near-duplicates/release"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    nearDuplicates = nearDuplicates.filter((r) => String(r.id) !== id);
    saveStatus = "Released into unreviewed queue";
    saveOk = true;
    await loadProgress();
    render();
  } catch (err) {
    saveStatus = `Release failed: ${String(err?.message || err)}`;
    saveOk = false;
    render();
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

  try {
    await loadProgress();
    syncDraftFromDecision();
    ready = true;
    saveStatus = "Loaded from server";
    saveOk = true;
    wikiPollTries = 0;
    render();
  } catch (err) {
    console.error(err);
    renderGate(String(err.message || err));
  }
}

main();
