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
import { orderItemsByDifficultyPattern } from "./dayOrder.js";
import {
  prefetchCommittedPuzzle,
  takePrefetchedPuzzle,
  clearPrefetchedPuzzle,
  puzzleItemsHaveWikiMedia,
} from "./puzzlePrefetch.js";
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
  // iOS Safari gesture events + multi-touch must be capture + non-passive so a
  // pinch cannot start before bubble-phase handlers run.
  const captureOpt = { passive: false, capture: true };
  document.addEventListener("gesturestart", block, captureOpt);
  document.addEventListener("gesturechange", block, captureOpt);
  document.addEventListener("gestureend", block, captureOpt);

  /**
   * @param {EventTarget | null} target
   * @returns {Element | null}
   */
  function eventElement(target) {
    if (target instanceof Element) return target;
    return target &&
      /** @type {{ parentElement?: Element | null }} */ (target).parentElement
      ? /** @type {{ parentElement: Element }} */ (target).parentElement
      : null;
  }

  /**
   * Scrollable game surfaces — never freeze these with an eager touchstart
   * preventDefault; only block a stationary second tap on touchend.
   * @param {EventTarget | null} target
   */
  function isScrollableSurface(target) {
    const el = eventElement(target);
    return Boolean(
      el instanceof Element &&
        el.closest(
          ".screen-reveal, .screen-results, .screen-empty, .results-scroll"
        )
    );
  }

  /**
   * Play-round scrubber only — allow the gesture to begin so tap-to-nudge and
   * drag keep working; block zoom on a stationary second tap via touchend.
   * Reveal reuses slider class names but is display-only (scroll via pan-y).
   * @param {EventTarget | null} target
   */
  function isScrubberSurface(target) {
    const el = eventElement(target);
    if (!(el instanceof Element)) return false;
    if (el.closest(".reveal-zoom, .screen-reveal")) return false;
    return Boolean(
      el.closest(
        ".slider-main-wrap, .slider-track, .slider-handle, .slider-live"
      )
    );
  }

  /**
   * Form fields still need native multi-tap behavior; brand / buttons / links
   * must NOT be exempt — rapid taps on `.brand` or Lock-in cooldown used to
   * slip through and trigger Safari double-tap zoom.
   * @param {EventTarget | null} target
   */
  function isZoomExemptControl(target) {
    const el = eventElement(target);
    if (!(el instanceof Element)) return false;
    return Boolean(el.closest("input, textarea, select, label"));
  }

  // Cover iOS Safari's ~350–450ms double-tap zoom window. Scroll is protected by
  // only arming after a stationary tap and deferring preventDefault on
  // scrollable / scrubber surfaces until touchend.
  const DOUBLE_TAP_MS = 480;
  const TAP_MOVE_MAX_PX = 12;
  const TAP_MAX_MS = 450;
  let lastTapAt = 0;
  /** True after we cancel a 2nd-tap touchstart; cleared on its touchend. */
  let zoomBlockArmed = false;
  /** Second tap on scroll/scrubber — decide at touchend if it stayed a tap. */
  let pendingDoubleTap = false;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartAt = 0;
  let touchMoved = false;

  /** @param {EventTarget | null} target */
  function withinDoubleTapWindow(target) {
    const elapsed = Date.now() - lastTapAt;
    if (elapsed <= 0 || elapsed > DOUBLE_TAP_MS) return false;
    if (isZoomExemptControl(target)) return false;
    return true;
  }

  document.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches && e.touches.length > 1) {
        e.preventDefault();
        pendingDoubleTap = false;
        zoomBlockArmed = false;
        lastTapAt = 0;
        return;
      }
      const t = e.touches && e.touches[0];
      touchStartX = t ? t.clientX : 0;
      touchStartY = t ? t.clientY : 0;
      touchStartAt = Date.now();
      touchMoved = false;
      pendingDoubleTap = false;

      if (!withinDoubleTapWindow(e.target)) return;

      // Eager block on non-scrolling chrome (header, round, start, etc.).
      // Defer on scrollable / scrubber so pan + drag still begin.
      if (isScrollableSurface(e.target) || isScrubberSurface(e.target)) {
        pendingDoubleTap = true;
        return;
      }
      e.preventDefault();
      zoomBlockArmed = true;
      lastTapAt = 0;
    },
    captureOpt
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches && e.touches.length > 1) {
        e.preventDefault();
        return;
      }
      const t = e.touches && e.touches[0];
      if (!t) return;
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      if (dx * dx + dy * dy > TAP_MOVE_MAX_PX * TAP_MOVE_MAX_PX) {
        touchMoved = true;
        // A pan/drag is not a double-tap — clear so we don't freeze the next scroll.
        pendingDoubleTap = false;
        lastTapAt = 0;
      }
    },
    captureOpt
  );

  document.addEventListener(
    "touchend",
    (e) => {
      if (zoomBlockArmed) {
        e.preventDefault();
        zoomBlockArmed = false;
        lastTapAt = 0;
        pendingDoubleTap = false;
        return;
      }
      const duration = Date.now() - touchStartAt;
      const wasTap = !touchMoved && duration > 0 && duration <= TAP_MAX_MS;

      if (pendingDoubleTap) {
        pendingDoubleTap = false;
        if (wasTap) {
          e.preventDefault();
          lastTapAt = 0;
          return;
        }
        // Moved (scroll/drag) — let the gesture finish; do not arm another tap.
        lastTapAt = 0;
        return;
      }

      if (withinDoubleTapWindow(e.target) && wasTap) {
        e.preventDefault();
        lastTapAt = 0;
        return;
      }

      // Only stationary short touches arm the double-tap guard (not scroll ends).
      lastTapAt = wasTap ? Date.now() : 0;
    },
    captureOpt
  );

  // If the browser still zooms (iOS can ignore max-scale), snap back.
  const VIEWPORT_CONTENT =
    "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";
  let viewportResetTimer = 0;
  function resetViewportScale() {
    const vv = window.visualViewport;
    if (!vv || vv.scale <= 1.01) return;
    const meta = document.querySelector('meta[name="viewport"]');
    if (meta) {
      // Toggle content so WebKit re-applies the intended scale.
      meta.setAttribute(
        "content",
        "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=0, viewport-fit=cover"
      );
      requestAnimationFrame(() => {
        meta.setAttribute("content", VIEWPORT_CONTENT);
        window.scrollTo(0, 0);
      });
    } else {
      window.scrollTo(0, 0);
    }
  }
  function scheduleViewportReset() {
    if (viewportResetTimer) return;
    viewportResetTimer = window.setTimeout(() => {
      viewportResetTimer = 0;
      resetViewportScale();
    }, 120);
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", scheduleViewportReset);
    window.visualViewport.addEventListener("scroll", scheduleViewportReset);
  }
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

  // Warm today's committed day (and first-round plate) while the title sits idle.
  warmTodaysQuest(eventsById, schedule);

  const resumeToday = dailyQuestResumable();
  view = renderStartScreen(app, {
    resumeToday,
    onToday() {
      // Keep is-start until the next screen paints — removing it early shows the
      // play header over the title hero (mixed frames / layout jump) while
      // beginPuzzle awaits /api/puzzle on days past the static schedule.
      document.body.classList.add("is-start-loading");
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

  // Tear down the title screen and reveal play chrome in the same turn.
  enterPlayFromStart();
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

      enterPlayFromStart();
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
  // Leave is-start on through any async puzzle fetch; showRound/showMessage
  // clear it when the next DOM is ready (avoids title/play mixed frames).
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
    // Daily: static schedule first; beyond that, committed/fallback days from D1.
    const loaded = loadPuzzleItems(puzzleNumber, schedule, eventsById, {
      allowDraft: allowDraft || useAuthorDrafts,
      idAllowlist: approvedIds,
    });
    if (!loaded.error) {
      items = loaded.items;
    } else {
      const remote = await fetchCommittedPuzzle(puzzleNumber);
      if (remote?.items?.length === 5) {
        items = orderItemsByDifficultyPattern(remote.items);
        for (const it of items) {
          if (it?.id) eventsById.set(it.id, it);
        }
      } else {
        showMessage(
          "No puzzle today",
          remote?.message ||
            "No puzzle today — check back tomorrow!"
        );
        return;
      }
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
  enterPlayFromStart();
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
  enterPlayFromStart();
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
  enterPlayFromStart();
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
 * Prefetch today's /api/puzzle (when past the static schedule) and kick the
 * first round's backdrop decode so Today's Quest is ready before the tap.
 * @param {Map<string, object>} eventsById
 * @param {Record<string, string[]>} schedule
 */
function warmTodaysQuest(eventsById, schedule) {
  const { puzzleNumber, presentYear } = resolvePuzzleContext(
    Number.isFinite(puzzleOverride) ? puzzleOverride : null
  );
  const staticIds = schedule[String(puzzleNumber)];
  if (Array.isArray(staticIds) && staticIds.length >= 5) {
    const first = eventsById.get(String(staticIds[0]));
    if (first) {
      const ya = answerToYearsAgo(first.answer, presentYear);
      if (Number.isFinite(ya)) setBackgroundForYearsAgo(ya, presentYear);
    }
    return;
  }
  prefetchCommittedPuzzle(puzzleNumber, fetchCommittedPuzzleNetwork);
  const pending = takePrefetchedPuzzle(puzzleNumber);
  pending?.then((remote) => {
    const first = remote?.items?.[0];
    if (!first) return;
    const ya = answerToYearsAgo(first.answer, presentYear);
    if (Number.isFinite(ya)) setBackgroundForYearsAgo(ya, presentYear);
  });
}

/**
 * Load a D1-committed (or today-fallback) puzzle day beyond static schedule.json.
 * @param {number} puzzleNumber
 * @returns {Promise<{ items: object[], source?: string, message?: string }>}
 */
async function fetchCommittedPuzzle(puzzleNumber) {
  const prefetched = takePrefetchedPuzzle(puzzleNumber);
  if (prefetched) {
    const result = await prefetched;
    // Discard a stale title-screen prefetch that still has empty wiki fields
    // (edge may have cached the pre-#56/#57 empty committed snapshot).
    if (puzzleItemsHaveWikiMedia(result.items)) return result;
    clearPrefetchedPuzzle();
  }
  return fetchCommittedPuzzleNetwork(puzzleNumber);
}

/**
 * @param {number} puzzleNumber
 * @returns {Promise<{ items: object[], source?: string, message?: string }>}
 */
async function fetchCommittedPuzzleNetwork(puzzleNumber) {
  try {
    const url = new URL("/api/puzzle", location.origin);
    url.searchParams.set("n", String(puzzleNumber));
    // Bust edge/browser copies of empty pre-wiki responses (long max-age).
    url.searchParams.set("v", "wiki1");
    const res = await fetch(url.toString(), { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      return {
        items: [],
        message: data?.message || "No puzzle today — check back tomorrow!",
      };
    }
    if (data.source === "static") {
      return { items: [], message: "Static schedule day" };
    }
    const items = Array.isArray(data.items) ? data.items : [];
    if (items.length !== 5) {
      return {
        items: [],
        message: data.message || "No puzzle today — check back tomorrow!",
      };
    }
    return { items, source: data.source };
  } catch (err) {
    console.error(err);
    return {
      items: [],
      message: "No puzzle today — check back tomorrow!",
    };
  }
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
  enterPlayFromStart();
  app.innerHTML = `
    <section class="screen screen-empty">
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(body)}</p>
      <p class="muted">${escapeHtml(GAME_NAME)}</p>
    </section>
  `;
}

/**
 * Swap off the title screen and play header chrome in one turn so Today's Quest
 * never paints the site header over the start hero while puzzle data loads.
 */
function enterPlayFromStart() {
  teardown();
  document.body.classList.remove("is-start", "is-start-loading");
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
