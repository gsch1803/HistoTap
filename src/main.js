/**
 * HistoTap app entry — wires puzzle load, screens, persistence.
 */

import { applyBrowserDataset } from "./browser.js";
import { GAME_NAME, SCORE_VERSION, TUTORIAL_PUZZLE_ID } from "./config.js";
import {
  answerToYearsAgo,
  answerYearsAgoBounds,
  displayFormatForYearsAgo,
  precisionForItem,
  snapYearsAgo,
} from "./dates.js";

applyBrowserDataset();
import {
  buildEventsById,
  loadCommittedOverrides,
  mergeSchedule,
  readAuthorSchedule,
} from "./overrides.js";
import {
  loadPuzzleItems,
  pickRandomPuzzleItems,
  resolvePuzzleContext,
} from "./puzzle2.js";
import { getRange, hashString } from "./range.js";
import {
  readTaste,
  summarizeTaste,
  tasteWeightForEvent,
} from "./tasteStore.js";
import {
  multiplierForDifficulty,
  scoreGuessBounds,
  snapStepForGuess,
  weightedScore,
} from "./scoring.js";
import { assignAnecdoteVariant } from "./anecdoteVariants.js";
import { resolveResultsDistribution, selectProvider } from "./stats.js";
import {
  clearAll,
  getPlayerId,
  getState,
  hasPlayedBefore,
  markHasPlayed,
  saveResult,
  saveState,
} from "./storage.js";
import {
  ensureBackgroundArt,
  lockViewportScroll,
  resetBackgroundArt,
  setBackgroundForYearsAgo,
  whenBackgroundReady,
} from "./climatePlates5.js";
import { applyEraTheme } from "./theme.js";
import { renderReveal } from "./ui/answerReveal37.js";
import { renderResults } from "./ui/results9.js";
import { renderRound } from "./ui/playRound25.js";
import { renderStartScreen } from "./ui/startScreen.js";

const params = new URLSearchParams(location.search);

/** Random deals stick via ?random=1&seed=… so refresh resumes the same run. */
let forceRandom = params.get("random") === "1";
let randomSeed = Number(params.get("seed"));
/** @type {number | null} */
let puzzleOverride = params.has("puzzle") ? Number(params.get("puzzle")) : null;

const allowDraft = params.get("dev") === "1";
/** Prefer the newly authored prompt-candidate pool only. */
const onlyNewPrompts = params.get("new") === "1";
/** Apply in-progress author studio drafts from localStorage. */
const useAuthorDrafts =
  params.get("author") === "1" || params.get("studio") === "1";
const stats = selectProvider(params);

/** In-flight result POSTs — results waits so the first completer is counted. */
/** @type {Set<Promise<unknown>>} */
const pendingResultSubmits = new Set();

/**
 * Fire-and-forget submit, still tracked so showResults can await it.
 * @param {object} record
 */
function enqueueResultSubmit(record) {
  const pending = Promise.resolve(stats.submitResult(record)).catch(() => {});
  pendingResultSubmits.add(pending);
  pending.finally(() => {
    pendingResultSubmits.delete(pending);
  });
}

async function flushPendingResultSubmits() {
  while (pendingResultSubmits.size > 0) {
    await Promise.all([...pendingResultSubmits]);
  }
}

const app = document.getElementById("app");
const titleEl = document.querySelector("[data-game-name]");
if (titleEl) titleEl.textContent = GAME_NAME;

/** @type {{ eventsById: Map<string, object>, schedule: Record<string, string[]> } | null} */
let gameCatalog = null;

/** Lock intended scale — block pinch / Safari gesture / double-tap zoom. */
function lockIntendedScale() {
  const block = (e) => {
    e.preventDefault();
  };
  document.addEventListener("gesturestart", block, { passive: false });
  document.addEventListener("gesturechange", block, { passive: false });
  document.addEventListener("gestureend", block, { passive: false });
  document.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches && e.touches.length > 1) e.preventDefault();
    },
    { passive: false }
  );

  /**
   * Only true UI controls are exempt. Scrubber / reveal timeline stay covered —
   * exempting `.slider-main-wrap` re-enabled Safari zoom on the reveal track
   * and the tick area above Today.
   * @param {EventTarget | null} target
   */
  function isZoomExemptControl(target) {
    const el =
      target instanceof Element
        ? target
        : target && /** @type {{ parentElement?: Element | null }} */ (target)
            .parentElement;
    if (!(el instanceof Element)) return false;
    return Boolean(
      el.closest(
        ".btn, button, a, input, textarea, select, label, [role='button'], [role='link']"
      )
    );
  }

  // Keep this tight: a long window + preventDefault on touchstart was freezing
  // scroll (each retry re-armed the double-tap timer).
  const DOUBLE_TAP_MS = 280;
  /** Safari's double-tap zoom window on large text is longer than 280ms. */
  const LIVE_DIGIT_DOUBLE_TAP_MS = 450;
  let lastTouchEndAt = 0;
  /** True after we cancel a 2nd-tap touchstart; cleared on its touchend. */
  let zoomBlockArmed = false;

  /** @param {EventTarget | null} target */
  function eventElement(target) {
    if (target instanceof Element) return target;
    return target &&
      /** @type {{ parentElement?: Element | null }} */ (target).parentElement
      ? /** @type {{ parentElement: Element }} */ (target).parentElement
      : null;
  }

  /** @param {EventTarget | null} target */
  function isLiveDigitReadout(target) {
    const el = eventElement(target);
    return Boolean(el instanceof Element && el.closest(".slider-live"));
  }

  /** @param {EventTarget | null} target */
  function shouldBlockDoubleTap(target) {
    const elapsed = Date.now() - lastTouchEndAt;
    const windowMs = isLiveDigitReadout(target)
      ? LIVE_DIGIT_DOUBLE_TAP_MS
      : DOUBLE_TAP_MS;
    if (elapsed <= 0 || elapsed > windowMs) return false;
    if (isZoomExemptControl(target)) return false;
    return true;
  }

  document.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches && e.touches.length > 1) return;
      if (!shouldBlockDoubleTap(e.target)) return;
      e.preventDefault();
      // Stop the cascade: otherwise the next scroll touchstart is also blocked.
      zoomBlockArmed = true;
      lastTouchEndAt = 0;
    },
    { passive: false, capture: true }
  );
  document.addEventListener(
    "touchend",
    (e) => {
      if (zoomBlockArmed) {
        e.preventDefault();
        zoomBlockArmed = false;
        lastTouchEndAt = 0;
        return;
      }
      if (shouldBlockDoubleTap(e.target)) {
        e.preventDefault();
        lastTouchEndAt = 0;
        return;
      }
      lastTouchEndAt = Date.now();
    },
    { passive: false, capture: true }
  );
}
lockIntendedScale();

/** @type {object | null} */
let view = null;

/** @returns {number} uint32 */
function freshSeed() {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] >>> 0;
  }
  return (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
}

try {
  if (params.get("reset") === "1") {
    clearAll();
    // Clear play deep-links and land on the cover screen.
    const url = new URL(location.href);
    url.searchParams.delete("reset");
    url.searchParams.delete("puzzle");
    url.searchParams.delete("random");
    url.searchParams.delete("seed");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    forceRandom = false;
    randomSeed = NaN;
    puzzleOverride = null;
  } else if (forceRandom && !Number.isFinite(randomSeed)) {
    randomSeed = freshSeed();
    const url = new URL(location.href);
    url.searchParams.set("seed", String(randomSeed));
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
} catch (err) {
  console.error(err);
}

boot().catch((err) => {
  console.error(err);
  showMessage(
    "Something went wrong loading today's puzzle.",
    String(err.message || err)
  );
});

function endBootGate() {
  document.documentElement.classList.remove("is-booting");
}

async function boot() {
  // Hold UI briefly so the first backdrop plate can decode (esp. on phones).
  document.documentElement.classList.add("is-booting");

  try {
    await bootInner();
  } finally {
    endBootGate();
  }
}

async function bootInner() {
  // Mount plates first and strip any zombie .bg-art from stale cached modules.
  ensureBackgroundArt();
  lockViewportScroll();
  resetBackgroundArt();

  // Don't let a slow backdrop image keep the phone on "Loading…" forever.
  const bgReady = whenBackgroundReady({ minMs: 200, timeoutMs: 1200 });
  const [events, scheduleRaw, committed, approved] = await Promise.all([
    fetchJson("./data/events.json"),
    fetchJson("./data/schedule.json"),
    loadCommittedOverrides(fetchJson),
    fetchJson("./data/approvedEvents.json").catch(() => null),
  ]);
  await Promise.race([
    bgReady,
    new Promise((resolve) => window.setTimeout(resolve, 900)),
  ]);

  const eventsById = buildEventsById(events, {
    committed,
    useAuthorDrafts,
  });
  applyApprovedTimelineResolutions(eventsById, approved);
  const approvedIds = approvedEventIdSet(approved);
  const schedule = mergeSchedule(
    scheduleRaw,
    useAuthorDrafts ? readAuthorSchedule() : {}
  );
  gameCatalog = { eventsById, schedule, approvedIds };
  wireHomeBrand();

  const skipStart =
    forceRandom || (puzzleOverride != null && Number.isFinite(puzzleOverride));

  if (!skipStart) {
    showStart(eventsById, schedule);
    return;
  }

  await beginPuzzle(eventsById, schedule, { random: forceRandom });
}

/** Header HistoTap logo → cover screen (keeps saved progress). */
function wireHomeBrand() {
  const brand = document.querySelector(".site-header .brand");
  if (!(brand instanceof HTMLElement) || brand.dataset.homeWired === "1") return;
  brand.dataset.homeWired = "1";
  brand.setAttribute("role", "link");
  brand.setAttribute("tabindex", "0");
  brand.title = "Home";
  const goHome = () => {
    if (!gameCatalog) return;
    if (document.body.classList.contains("is-start")) return;
    const url = new URL(location.href);
    url.searchParams.delete("random");
    url.searchParams.delete("seed");
    url.searchParams.delete("puzzle");
    url.searchParams.delete("reset");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    forceRandom = false;
    randomSeed = NaN;
    puzzleOverride = null;
    showStart(gameCatalog.eventsById, gameCatalog.schedule);
  };
  brand.addEventListener("click", goHome);
  brand.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      goHome();
    }
  });
}

/** True when today's daily run exists and is not finished yet. */
function dailyQuestResumable() {
  const { puzzleNumber } = resolvePuzzleContext(
    Number.isFinite(puzzleOverride) ? puzzleOverride : null
  );
  const state = getState(puzzleNumber);
  return Boolean(state && !state.completed && state.currentRound < 5);
}

/**
 * City landing: Today's Quest or Random game.
 * @param {Map<string, object>} eventsById
 * @param {Record<string, string[]>} schedule
 */
function showStart(eventsById, schedule) {
  teardown();
  document.body.classList.add("is-start");
  document.documentElement.removeAttribute("data-era");
  const presentYear = new Date().getFullYear();
  setBackgroundForYearsAgo(0, presentYear);

  const resumeToday = dailyQuestResumable();
  view = renderStartScreen(app, {
    resumeToday,
    onToday() {
      document.body.classList.remove("is-start");
      const startDaily = () =>
        beginPuzzle(eventsById, schedule, { random: false }).catch((err) => {
          console.error(err);
          showMessage(
            "Something went wrong loading today's puzzle.",
            String(err.message || err)
          );
        });
      // Already mid-quest (or finished tutorial before): skip tutorial.
      if (!hasPlayedBefore() && !resumeToday) {
        startTutorial(eventsById, schedule).catch((err) => {
          console.error(err);
          showMessage(
            "Something went wrong loading the tutorial.",
            String(err.message || err)
          );
        });
        return;
      }
      startDaily();
    },
    onRandom() {
      // Random skips tutorial but still counts as having played.
      markHasPlayed();
      const seed = freshSeed();
      const url = new URL(location.href);
      url.searchParams.set("random", "1");
      url.searchParams.set("seed", String(seed));
      url.searchParams.delete("puzzle");
      location.assign(url.pathname + url.search + url.hash);
    },
  });
}

/**
 * One-round WWII tutorial for first-time players, then today's quest.
 * @param {Map<string, object>} eventsById
 * @param {Record<string, string[]>} schedule
 */
async function startTutorial(eventsById, schedule) {
  document.body.classList.remove("is-start");
  const presentYear = new Date().getFullYear();
  const item = eventsById.get("tutorial-WWII");
  if (!item) {
    markHasPlayed();
    await beginPuzzle(eventsById, schedule, { random: false });
    return;
  }

  const puzzleNumber = TUTORIAL_PUZZLE_ID; // reserved; daily starts at #0
  const range = getRange(item, 1, presentYear);
  applyEraTheme(item.era);

  teardown();
  view = renderRound(app, {
    roundIndex: 0,
    item,
    range,
    presentYear,
    initialGuess: null,
    tutorial: true,
    onLock(guessYearsAgo) {
      const answerYearsAgo = canonicalAnswerYearsAgo(item, presentYear);
      const bounds = answerYearsAgoBounds(item.answer, presentYear);
      const baseScore = scoreGuessBounds(guessYearsAgo, bounds, {
        era: item.era,
        unit: item.answer.unit,
        presentYear,
        span: range.span,
        leftYearsAgo: range.leftYearsAgo,
        step: range.step,
      });
      const multiplier = multiplierForDifficulty(item.difficulty);
      const score = weightedScore(baseScore, item.difficulty);
      const g = {
        itemId: item.id,
        guessYearsAgo,
        baseScore,
        multiplier,
        difficulty: item.difficulty,
        score,
      };

      teardown();
      applyEraTheme(item.era);
      view = renderReveal(app, {
        roundIndex: 0,
        item,
        guessYearsAgo: g.guessYearsAgo,
        answerYearsAgo,
        score: g.score,
        baseScore: g.baseScore,
        multiplier: g.multiplier,
        span: range.span,
        presentYear,
        isLast: true,
        tutorial: true,
        nextLabel: "Begin today's quest",
        onNext() {
          markHasPlayed();
          beginPuzzle(eventsById, schedule, { random: false }).catch((err) => {
            console.error(err);
            showMessage(
              "Something went wrong loading today's puzzle.",
              String(err.message || err)
            );
          });
        },
      });
    },
  });
}

/**
 * Deal and enter today's or a random puzzle.
 * @param {Map<string, object>} eventsById
 * @param {Record<string, string[]>} schedule
 * @param {{ random?: boolean }} [opts]
 */
async function beginPuzzle(eventsById, schedule, opts = {}) {
  document.body.classList.remove("is-start");
  const useRandom = Boolean(opts.random) || forceRandom;

  let puzzleNumber;
  let presentYear;
  /** @type {object[]} */
  let items;

  if (useRandom) {
    const seed = Number.isFinite(randomSeed) ? randomSeed >>> 0 : Date.now() >>> 0;
    const taste = readTaste();
    const tasteSummary = summarizeTaste([...eventsById.values()], taste);
    const picked = pickRandomPuzzleItems(eventsById, {
      allowDraft: allowDraft || useAuthorDrafts,
      seed,
      onlyNewPrompts,
      weightFor: (event) => tasteWeightForEvent(event, taste, tasteSummary),
    });
    if (!picked.items.length) {
      showMessage(
        "No puzzle today",
        allowDraft || useAuthorDrafts
          ? onlyNewPrompts
            ? "Could not deal from the new prompt pool — try ?dev=1&random=1&new=1."
            : "Could not deal a random lineup."
          : "No verified events yet — try ?dev=1 while drafting."
      );
      return;
    }
    items = picked.items;
    puzzleNumber = 900000 + (seed % 100000);
    presentYear = new Date().getFullYear();
  } else {
    ({ puzzleNumber, presentYear } = resolvePuzzleContext(
      Number.isFinite(puzzleOverride) ? puzzleOverride : null
    ));
    const approvedIds = gameCatalog?.approvedIds ?? approvedEventIdSet(null);
    if (!approvedIds.size) {
      showMessage(
        "No puzzle today",
        "Approved event list missing — daily quests need data/approvedEvents.json."
      );
      return;
    }
    // Daily must only use approvedEvents (schedule is optional if it already is).
    const loaded = loadPuzzleItems(puzzleNumber, schedule, eventsById, {
      allowDraft: allowDraft || useAuthorDrafts,
      idAllowlist: approvedIds,
    });
    if (!loaded.error) {
      items = loaded.items;
    } else {
      const picked = pickRandomPuzzleItems(eventsById, {
        allowDraft: allowDraft || useAuthorDrafts,
        seed: hashString(`daily:${puzzleNumber}`),
        idAllowlist: approvedIds,
        excludeIds: ["tutorial-WWII"],
      });
      if (!picked.items.length) {
        showMessage(
          "No puzzle today",
          "Could not deal today's quest from the approved event list."
        );
        return;
      }
      items = picked.items;
    }
  }

  const playerId = getPlayerId();
  let state = getState(puzzleNumber);

  if (!state) {
    state = {
      puzzleNumber,
      currentRound: 0,
      guesses: [null, null, null, null, null],
      completed: false,
      phase: "round",
      itemIds: items.map((it) => it.id),
    };
    saveState(puzzleNumber, state);
  } else if (Array.isArray(state.itemIds) && state.itemIds.length === 5) {
    const resumed = state.itemIds
      .map((id) => eventsById.get(id))
      .filter(Boolean);
    if (resumed.length === 5) items = resumed;
  }

  if (state.completed || state.currentRound >= 5) {
    await showResults(items, state, puzzleNumber, presentYear, playerId);
    return;
  }
  if (state.phase === "reveal" && state.guesses[state.currentRound]) {
    showReveal(items, state, puzzleNumber, presentYear, playerId);
    return;
  }
  showRound(items, state, puzzleNumber, presentYear, playerId);
}

function showRound(items, state, puzzleNumber, presentYear, playerId) {
  teardown();
  const roundIndex = state.currentRound;
  const item = items[roundIndex];
  applyEraTheme(item.era);
  const range = getRange(item, puzzleNumber, presentYear);
  const prior = state.guesses[roundIndex]?.guessYearsAgo ?? null;

  view = renderRound(app, {
    roundIndex,
    item,
    range,
    presentYear,
    initialGuess: prior,
    onLock(guessYearsAgo) {
      const answerYearsAgo = canonicalAnswerYearsAgo(item, presentYear);
      const bounds = answerYearsAgoBounds(item.answer, presentYear);
      const baseScore = scoreGuessBounds(guessYearsAgo, bounds, {
        era: item.era,
        unit: item.answer.unit,
        presentYear,
        span: range.span,
        leftYearsAgo: range.leftYearsAgo,
        step: range.step,
      });
      const multiplier = multiplierForDifficulty(item.difficulty);
      const score = weightedScore(baseScore, item.difficulty);
      const anecdote = assignAnecdoteVariant(item, { playerId });
      const guessRecord = {
        itemId: item.id,
        guessYearsAgo,
        answerYearsAgo,
        baseScore,
        multiplier,
        difficulty: item.difficulty,
        score,
        anecdoteVariantId: anecdote.variantId,
        anecdoteExperiment: anecdote.experiment,
      };
      state.guesses[roundIndex] = guessRecord;
      state.phase = "reveal";
      saveState(puzzleNumber, state);

      const record = {
        playerId,
        puzzleNumber,
        itemId: item.id,
        guessYearsAgo,
        answerYearsAgo,
        baseScore,
        multiplier,
        difficulty: item.difficulty,
        score,
        scoreVersion: SCORE_VERSION,
        mode: puzzleNumber >= 900000 ? "random" : "daily",
        timestamp: new Date().toISOString(),
        anecdoteVariantId: anecdote.variantId,
        anecdoteExperiment: anecdote.experiment,
      };
      saveResult(record);
      enqueueResultSubmit(record);

      showReveal(items, state, puzzleNumber, presentYear, playerId);
    },
  });
}

function showReveal(items, state, puzzleNumber, presentYear, playerId) {
  teardown();
  const roundIndex = state.currentRound;
  const item = items[roundIndex];
  applyEraTheme(item.era);
  const range = getRange(item, puzzleNumber, presentYear);
  const g = state.guesses[roundIndex];
  const answerYearsAgo =
    g.answerYearsAgo ?? canonicalAnswerYearsAgo(item, presentYear);
  const isLast = roundIndex >= 4;
  // Reveal backdrop follows the correct answer, not the guess.
  setBackgroundForYearsAgo(answerYearsAgo, presentYear);

  // Sticky A/B: reuse play-state id on refresh; else deterministic player hash.
  const anecdote = assignAnecdoteVariant(item, {
    playerId,
    stickyVariantId: g.anecdoteVariantId,
  });
  if (
    g.anecdoteVariantId !== anecdote.variantId ||
    g.anecdoteExperiment !== anecdote.experiment
  ) {
    state.guesses[roundIndex] = {
      ...g,
      anecdoteVariantId: anecdote.variantId,
      anecdoteExperiment: anecdote.experiment,
    };
    saveState(puzzleNumber, state);
  }

  /** Last engagement payload posted (avoid identical re-POSTs). */
  let lastPostedKey = "";

  /**
   * Persist silent anecdote engagement onto the existing guess row (local + D1).
   * Dwell/wiki are always tied to the assigned variant id.
   * @param {{ anecdoteDwellMs: number, wikipediaClicked: boolean }} data
   */
  function persistEngagement(data) {
    const dwell = Math.max(0, Math.round(Number(data.anecdoteDwellMs) || 0));
    const wiki = Boolean(data.wikipediaClicked);
    const prev = state.guesses[roundIndex] || g;
    state.guesses[roundIndex] = {
      ...prev,
      anecdoteVariantId: anecdote.variantId,
      anecdoteExperiment: anecdote.experiment,
      anecdoteDwellMs: dwell,
      wikipediaClicked: wiki,
    };
    saveState(puzzleNumber, state);

    const record = {
      playerId,
      puzzleNumber,
      itemId: item.id,
      guessYearsAgo: prev.guessYearsAgo,
      answerYearsAgo,
      baseScore: prev.baseScore ?? prev.score,
      multiplier:
        prev.multiplier ?? multiplierForDifficulty(item.difficulty),
      difficulty: prev.difficulty ?? item.difficulty,
      score: prev.score,
      scoreVersion: SCORE_VERSION,
      mode: puzzleNumber >= 900000 ? "random" : "daily",
      timestamp: new Date().toISOString(),
      anecdoteVariantId: anecdote.variantId,
      anecdoteExperiment: anecdote.experiment,
      anecdoteDwellMs: dwell,
      wikipediaClicked: wiki,
    };
    saveResult(record);

    const key = `${anecdote.variantId}:${dwell}:${wiki ? 1 : 0}`;
    if (key === lastPostedKey) return;
    lastPostedKey = key;
    enqueueResultSubmit(record);
  }

  view = renderReveal(app, {
    roundIndex,
    item,
    storyText: anecdote.text,
    guessYearsAgo: g.guessYearsAgo,
    answerYearsAgo,
    score: g.score,
    baseScore: g.baseScore ?? g.score,
    multiplier: g.multiplier ?? multiplierForDifficulty(item.difficulty),
    span: range.span,
    presentYear,
    isLast,
    baselineDwellMs: g.anecdoteDwellMs || 0,
    baselineWikipediaClicked: Boolean(g.wikipediaClicked),
    onEngagement: persistEngagement,
    onNext() {
      if (isLast) {
        state.currentRound = 5;
        state.completed = true;
        state.phase = "results";
        state.totalScore = state.guesses.reduce((s, x) => s + (x?.score ?? 0), 0);
        saveState(puzzleNumber, state);
        showResults(items, state, puzzleNumber, presentYear, playerId);
      } else {
        state.currentRound = roundIndex + 1;
        state.phase = "round";
        saveState(puzzleNumber, state);
        showRound(items, state, puzzleNumber, presentYear, playerId);
      }
    },
  });
}

async function showResults(items, state, puzzleNumber, presentYear, playerId) {
  teardown();
  applyEraTheme(null);
  const isRandomRun = puzzleNumber >= 900000;
  const yourTotal =
    state.totalScore ??
    state.guesses.reduce((s, x) => s + (x?.score ?? 0), 0);

  if (!isRandomRun) {
    // Re-POST local rounds so a prior D1 schema miss (failed inserts) can
    // self-heal once the Worker adds missing columns, and so the histogram
    // includes this completer even if earlier fire-and-forget POSTs died.
    for (const g of state.guesses) {
      if (!g?.itemId || !Number.isFinite(g.score)) continue;
      enqueueResultSubmit({
        playerId,
        puzzleNumber,
        itemId: g.itemId,
        guessYearsAgo: g.guessYearsAgo,
        answerYearsAgo: g.answerYearsAgo,
        baseScore: g.baseScore ?? g.score,
        multiplier: g.multiplier ?? multiplierForDifficulty(g.difficulty),
        difficulty: g.difficulty,
        score: g.score,
        scoreVersion: SCORE_VERSION,
        mode: "daily",
        timestamp: new Date().toISOString(),
        anecdoteVariantId: g.anecdoteVariantId,
        anecdoteExperiment: g.anecdoteExperiment,
        anecdoteDwellMs: g.anecdoteDwellMs,
        wikipediaClicked: g.wikipediaClicked,
      });
    }
    await flushPendingResultSubmits();
  }

  let apiDistribution = null;
  if (!isRandomRun) {
    try {
      apiDistribution = await stats.getDistribution(puzzleNumber);
    } catch {
      apiDistribution = null;
    }
  }

  // API null (race / empty day) → still plot this player's score as n=1.
  const distribution = resolveResultsDistribution({
    apiDistribution,
    yourTotal,
    isRandomRun,
  });

  // Keep the same anecdote variant the player saw on reveal (sticky id).
  const anecdoteTexts = items.map((item, i) => {
    const g = state.guesses[i];
    return assignAnecdoteVariant(item, {
      playerId,
      stickyVariantId: g?.anecdoteVariantId,
    }).text;
  });
  view = renderResults(app, {
    puzzleNumber,
    items,
    guesses: state.guesses,
    anecdoteTexts,
    distribution,
    presentYear: presentYear ?? new Date().getFullYear(),
    showShare: !isRandomRun,
    showPuzzleNumber: !isRandomRun,
    // Fresh random deal — same path as cover "Random game".
    onReplay() {
      const seed = freshSeed();
      const url = new URL(location.href);
      url.searchParams.set("random", "1");
      url.searchParams.set("seed", String(seed));
      url.searchParams.delete("puzzle");
      url.searchParams.delete("reset");
      location.assign(url.pathname + url.search + url.hash);
    },
  });
}

/**
 * Answer snapped to the same precision grid the slider uses, so a 100y-accurate
 * date like Göbekli Tepe (9500 BCE) is hittable and scored as exact.
 * @param {{ answer: { amount: number, unit: string } }} item
 * @param {number} presentYear
 */
function canonicalAnswerYearsAgo(item, presentYear) {
  const raw = answerToYearsAgo(item.answer, presentYear);
  const precision = precisionForItem(item);
  const step = snapStepForGuess(raw, presentYear, precision, raw);
  const fmt = displayFormatForYearsAgo(raw);
  return snapYearsAgo(raw, step, presentYear, fmt);
}

/**
 * @param {{ events?: object[] } | null | undefined} approved
 * @returns {Set<string>}
 */
function approvedEventIdSet(approved) {
  const list = approved?.events;
  if (!Array.isArray(list)) return new Set();
  return new Set(list.map((row) => row?.id).filter(Boolean));
}

/**
 * Stamp scrub snap resolution from approvedEvents.json onto matching events.
 * @param {Map<string, object>} eventsById
 * @param {{ events?: object[] } | null | undefined} approved
 */
function applyApprovedTimelineResolutions(eventsById, approved) {
  const list = approved?.events;
  if (!Array.isArray(list) || !eventsById) return;
  for (const row of list) {
    const id = row?.id;
    if (!id || !eventsById.has(id)) continue;
    const years = Number(row.timelineResolutionYears);
    if (!(Number.isFinite(years) && years > 0)) continue;
    eventsById.get(id).timelineResolutionYears = years;
  }
}

function showMessage(title, body) {
  teardown();
  app.innerHTML = `
    <section class="screen screen-empty">
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(body)}</p>
      <p class="muted">${escapeHtml(GAME_NAME)}</p>
    </section>
  `;
}

function teardown() {
  if (view?.destroy) view.destroy();
  view = null;
  app.innerHTML = "";
}

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-cache" });
    if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
    return await res.json();
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error(`Timed out loading ${url}`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
