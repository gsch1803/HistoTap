/**
 * Silent reveal-anecdote engagement: dwell while the story is in view,
 * plus Wikipedia link clicks. No UI — callers persist via existing guess records.
 */

/**
 * Accumulates visible-time in ms. start/stop are idempotent.
 * @param {() => number} [nowFn]
 */
export function createDwellClock(nowFn = () => performance.now()) {
  let totalMs = 0;
  /** @type {number | null} */
  let runningSince = null;

  return {
    /** Current total including an open segment. */
    get totalMs() {
      if (runningSince == null) return totalMs;
      return totalMs + Math.max(0, Math.round(nowFn() - runningSince));
    },
    /** Seed prior dwell (e.g. resumed reveal). */
    addBaseline(ms) {
      const n = Math.round(Number(ms));
      if (Number.isFinite(n) && n > 0) totalMs += n;
    },
    start() {
      if (runningSince == null) runningSince = nowFn();
    },
    stop() {
      if (runningSince == null) return;
      totalMs += Math.max(0, Math.round(nowFn() - runningSince));
      runningSince = null;
    },
  };
}

/**
 * Watch an anecdote element + optional wiki anchors.
 * Timing runs only when the element intersects the viewport and the page is visible.
 *
 * @param {{
 *   anecdoteEl: Element,
 *   wikiLinks?: Iterable<Element>,
 *   baselineDwellMs?: number,
 *   baselineWikipediaClicked?: boolean,
 *   onUpdate?: (data: { anecdoteDwellMs: number, wikipediaClicked: boolean }) => void,
 * }} opts
 */
export function attachRevealEngagement(opts) {
  const {
    anecdoteEl,
    wikiLinks = [],
    baselineDwellMs = 0,
    baselineWikipediaClicked = false,
    onUpdate,
  } = opts;

  const clock = createDwellClock();
  clock.addBaseline(baselineDwellMs);

  let wikipediaClicked = Boolean(baselineWikipediaClicked);
  let inView = false;
  let pageVisible =
    typeof document === "undefined"
      ? true
      : document.visibilityState !== "hidden";
  let finished = false;

  function active() {
    return inView && pageVisible && !finished;
  }

  function syncClock() {
    if (active()) clock.start();
    else clock.stop();
  }

  function snapshot() {
    return {
      anecdoteDwellMs: clock.totalMs,
      wikipediaClicked,
    };
  }

  function emit() {
    onUpdate?.(snapshot());
  }

  /** Pause the open segment (if any) and persist — used when leaving view / hiding. */
  function pauseAndEmit() {
    clock.stop();
    emit();
  }

  /** @type {IntersectionObserver | null} */
  let io = null;
  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target !== anecdoteEl) continue;
          const next = Boolean(
            entry.isIntersecting && entry.intersectionRatio > 0
          );
          if (next === inView) continue;
          inView = next;
          if (next) syncClock();
          else pauseAndEmit();
        }
      },
      { threshold: [0, 0.01, 0.25] }
    );
    io.observe(anecdoteEl);
  } else {
    // No IO: treat as in view while mounted.
    inView = true;
    syncClock();
  }

  function onVisibility() {
    const next = document.visibilityState !== "hidden";
    if (next === pageVisible) return;
    pageVisible = next;
    if (next) syncClock();
    else pauseAndEmit();
  }

  function onPageHide() {
    pageVisible = false;
    pauseAndEmit();
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onPageHide);
  }

  const linkList = [...wikiLinks];
  /** @param {Event} ev */
  function onWikiClick(ev) {
    const t = /** @type {Element | null} */ (ev.currentTarget);
    if (!t) return;
    wikipediaClicked = true;
    emit();
  }
  for (const el of linkList) {
    el.addEventListener("click", onWikiClick);
  }

  return {
    snapshot,
    /** Finalise: stop clock, detach listeners, emit once more. Idempotent. */
    flush() {
      if (finished) return snapshot();
      finished = true;
      clock.stop();
      io?.disconnect();
      io = null;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
      }
      for (const el of linkList) {
        el.removeEventListener("click", onWikiClick);
      }
      const data = snapshot();
      onUpdate?.(data);
      return data;
    },
  };
}
