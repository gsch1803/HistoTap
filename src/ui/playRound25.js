/**
 * Round screen: Round n/5, era + type, event text, slider, Lock in.
 * Adds 2-second lock-in delay to prevent accidental submissions
 * (e.g. rapid Next → Lock in ghost clicks).
 */

import {
  ensureBackgroundArt,
  setBackgroundForYearsAgo,
} from "../climatePlates5.js";
import { primaryCategoryLabel } from "../categoryLabel.js";
import { answerToYearsAgo, precisionForItem } from "../dates.js";
import {
  PROMPT_FIT_GAP_PX,
  PROMPT_FIT_MIN_PX,
  fitPromptFontAwayFromYear,
  promptYearOverlapPx,
} from "../promptFit.js";
import { difficultyParts } from "../scoring.js";
import { createSlider } from "./scrubber27.js";
import { attachRoundTutorialCoach } from "./tutorialCoach.js";

/** Delay in ms before lock-in is allowed after a prompt loads. */
export const LOCK_IN_DELAY_MS = 2000;

/**
 * @param {HTMLElement} root
 * @param {{
 *   roundIndex: number,  // 0–4
 *   item: object,
 *   range: object,
 *   presentYear: number,
 *   initialGuess?: number | null,
 *   tutorial?: boolean,
 *   onLock: (guessYearsAgo: number) => void
 * }} opts
 */
export function renderRound(root, opts) {
  const {
    roundIndex,
    item,
    range,
    presentYear,
    initialGuess = null,
    tutorial = false,
    onLock,
  } = opts;

  root.innerHTML = "";
  const screen = document.createElement("section");
  screen.className = "screen screen-round";
  if (tutorial) screen.classList.add("is-tutorial");

  const header = document.createElement("header");
  header.className = "round-header";
  // Single line: Round · one category · difficulty (never a theme slash-list)
  const type = primaryCategoryLabel(item.type || item.theme || "");
  const diff = difficultyParts(item.difficulty);
  const diffHtml = diff.multLabel
    ? `<span class="round-label__diff-name">${escapeHtml(
        diff.name
      )}</span><span class="round-label__diff-mult">${escapeHtml(
        diff.multLabel
      )}</span>`
    : escapeHtml(diff.name);
  const parts = tutorial
    ? [
        `<span class="round-label__k">Tutorial</span>`,
        escapeHtml(type || "War"),
        escapeHtml(diff.name),
      ]
    : [
        `<span class="round-label__k">Round</span><span class="round-label__v">${
          roundIndex + 1
        }/5</span>`,
      ];
  if (!tutorial) {
    if (type) parts.push(escapeHtml(type));
    parts.push(diffHtml);
  }
  header.innerHTML = `<p class="round-label">${parts
    .map(
      (b, i) =>
        `${
          i
            ? `<span class="round-label__sep" aria-hidden="true">\u00b7</span>`
            : ""
        }<span class="round-label__part">${b}</span>`
    )
    .join("")}</p>`;

  const eventText = document.createElement("h1");
  eventText.className = "round-event";
  eventText.textContent = item.event;

  const hintText = String(item.hint || item.subprompt || "").trim();
  let hintEl = null;
  if (hintText) {
    hintEl = document.createElement("p");
    hintEl.className = "round-hint";
    hintEl.textContent = hintText;
  }

  const sliderHost = document.createElement("div");
  sliderHost.className = "slider-host";

  const lockBtn = document.createElement("button");
  lockBtn.type = "button";
  lockBtn.className = "btn btn-primary btn-lock";
  lockBtn.textContent = "Lock in";

  screen.append(header, eventText);
  if (hintEl) screen.append(hintEl);
  screen.append(sliderHost);
  // Keep Lock in outside .screen — the rise animation's transform would
  // otherwise retarget position:fixed and make the button jump after ~0.3s.
  root.append(screen, lockBtn);

  ensureBackgroundArt();

  // Timestamp-based delay: immune to stale timer races. Reset on every render.
  const lockReadyAt = performance.now() + LOCK_IN_DELAY_MS;
  /** @returns {boolean} */
  function isLockInReady() {
    return performance.now() >= lockReadyAt;
  }

  let lockInDelayTimer = window.setTimeout(() => {
    lockInDelayTimer = 0;
    updateLockBtnState();
  }, LOCK_IN_DELAY_MS);

  let slider;
  slider = createSlider(sliderHost, {
    leftYearsAgo: range.leftYearsAgo,
    rightYearsAgo: range.rightYearsAgo,
    span: range.span,
    step: range.step,
    presentYear,
    answerPrecision: precisionForItem(item),
    answerYearsAgo: answerToYearsAgo(item.answer, presentYear),
    initialGuess,
    onChange(yearsAgo) {
      updateLockBtnState();
      if (slider?.hasMoved?.()) hideMoveSliderNudge();
      const ya =
        yearsAgo == null || !Number.isFinite(yearsAgo) ? 0 : yearsAgo;
      setBackgroundForYearsAgo(ya, presentYear);
    },
  });

  // After layout (and on resize), shrink prompt until it clears the year.
  // Hide until the first fit so start→round never flashes a large prompt.
  eventText.style.visibility = "hidden";
  const yearEl = () => sliderHost.querySelector(".slider-live");
  let promptFitRaf = 0;
  let promptFitting = false;
  let promptFitRo = null;

  function reobservePromptFit() {
    if (!promptFitRo) return;
    promptFitRo.disconnect();
    promptFitRo.observe(screen);
    promptFitRo.observe(eventText);
    const liveNow = yearEl();
    if (liveNow) promptFitRo.observe(liveNow);
  }

  /**
   * @param {{ allowGrow?: boolean }} [opts]
   */
  function measureAndFitPrompt(opts = {}) {
    const allowGrow = Boolean(opts.allowGrow);
    const live = yearEl();
    if (!live || !eventText.isConnected || promptFitting) return;
    promptFitting = true;
    // Ignore ResizeObserver noise from our own font-size writes.
    promptFitRo?.disconnect();
    try {
      eventText.style.maxHeight = "";
      eventText.style.overflow = "";

      // Read CSS base without leaving a large size painted (restore same turn).
      const prevInline = eventText.style.fontSize;
      eventText.style.fontSize = "";
      const cssBase = parseFloat(getComputedStyle(eventText).fontSize) || 24;
      if (prevInline && !allowGrow) {
        eventText.style.fontSize = prevInline;
      }

      const currentPx = prevInline
        ? parseFloat(prevInline) || cssBase
        : cssBase;
      // Subsequent settles only shrink further unless allowGrow (viewport grew).
      const startPx = allowGrow ? cssBase : Math.min(cssBase, currentPx);

      const result = fitPromptFontAwayFromYear(startPx, (px) => {
        eventText.style.fontSize = `${px}px`;
        return promptYearOverlapPx(
          eventText.getBoundingClientRect(),
          live.getBoundingClientRect(),
          PROMPT_FIT_GAP_PX
        );
      }, { minPx: PROMPT_FIT_MIN_PX });

      if (result.fontPx >= cssBase - 0.25) {
        eventText.style.fontSize = "";
      } else {
        eventText.style.fontSize = `${result.fontPx}px`;
      }

      // If still overlapping at the readable minimum, clip rather than cover the year.
      const still =
        promptYearOverlapPx(
          eventText.getBoundingClientRect(),
          live.getBoundingClientRect(),
          PROMPT_FIT_GAP_PX
        ) > 0;
      if (still) {
        const maxBottom =
          live.getBoundingClientRect().top - PROMPT_FIT_GAP_PX;
        const top = eventText.getBoundingClientRect().top;
        const maxH = Math.max(48, maxBottom - top);
        eventText.style.maxHeight = `${maxH}px`;
        eventText.style.overflow = "hidden";
      }
      eventText.style.visibility = "";
    } finally {
      promptFitting = false;
      reobservePromptFit();
    }
  }
  function schedulePromptFit(opts) {
    if (promptFitRaf) cancelAnimationFrame(promptFitRaf);
    promptFitRaf = requestAnimationFrame(() => {
      promptFitRaf = 0;
      measureAndFitPrompt(opts);
    });
  }
  schedulePromptFit({ allowGrow: true });
  // After rise animation + fonts settle — allow grow once, no mid-frame flash.
  const promptFitSettle = window.setTimeout(
    () => schedulePromptFit({ allowGrow: true }),
    360
  );
  if (typeof ResizeObserver !== "undefined") {
    promptFitRo = new ResizeObserver(() =>
      schedulePromptFit({ allowGrow: true })
    );
    reobservePromptFit();
  }
  function onPromptFitResize() {
    schedulePromptFit({ allowGrow: true });
  }
  window.addEventListener("resize", onPromptFitResize);

  /** Coach-style nudge when Lock in is pressed before moving the scrubber. */
  let moveNudgeEl = null;
  let moveNudgeTimer = 0;
  function showMoveSliderNudge() {
    if (!moveNudgeEl) {
      moveNudgeEl = document.createElement("div");
      moveNudgeEl.className = "lock-move-nudge";
      moveNudgeEl.setAttribute("role", "status");
      moveNudgeEl.setAttribute("aria-live", "polite");
      moveNudgeEl.innerHTML = `<p class="lock-move-nudge__title">Hold up</p><p class="lock-move-nudge__body">Drag the slider to your desired date before locking in.</p>`;
      screen.append(moveNudgeEl);
    }
    moveNudgeEl.classList.add("is-visible");
    if (moveNudgeTimer) window.clearTimeout(moveNudgeTimer);
    moveNudgeTimer = window.setTimeout(() => {
      moveNudgeTimer = 0;
      moveNudgeEl?.classList.remove("is-visible");
    }, 3200);
  }

  function hideMoveSliderNudge() {
    if (moveNudgeTimer) {
      window.clearTimeout(moveNudgeTimer);
      moveNudgeTimer = 0;
    }
    moveNudgeEl?.classList.remove("is-visible");
  }

  /**
   * Cooldown uses is-lock-pending (full visual, not clickable).
   * After cooldown, Lock stays clickable even before the scrubber moves so we
   * can show the “drag the slider” nudge instead of a dead control.
   */
  function updateLockBtnState() {
    const hasGuess = slider != null && slider.hasGuess();
    const ready = isLockInReady();
    lockBtn.disabled = false;
    lockBtn.classList.toggle("is-lock-pending", !ready);
    lockBtn.setAttribute(
      "aria-disabled",
      ready && hasGuess ? "false" : "true"
    );
  }

  // Initial state: pending until delay elapses.
  updateLockBtnState();
  if (!slider.hasGuess()) {
    setBackgroundForYearsAgo(0, presentYear);
  }

  const blockSelect = (ev) => {
    ev.preventDefault();
  };
  lockBtn.addEventListener("selectstart", blockSelect);
  lockBtn.addEventListener("contextmenu", blockSelect);

  /**
   * Guard every lock-in path: pending class (pointer-events), timestamp check,
   * and hasGuess — so Next → Lock in ghost taps cannot submit early.
   * Unmoved scrubber (still on Today) shows a styled nudge instead of locking.
   */
  let lockSubmitted = false;
  function tryLockIn() {
    if (lockSubmitted) return;
    if (!isLockInReady()) return;
    if (!slider.hasGuess()) return;
    if (!slider.hasMoved()) {
      showMoveSliderNudge();
      return;
    }
    hideMoveSliderNudge();
    lockSubmitted = true;
    lockBtn.disabled = true;
    lockBtn.classList.remove("is-lock-pending");
    onLock(slider.getGuess());
  }

  lockBtn.addEventListener("click", tryLockIn);
  // Capture-phase pointerup: block ghost taps while pending; on touch, also
  // fire lock directly — Chromium mobile often drops the synthetic click when
  // tutorial lock ripples previously sat above the button.
  lockBtn.addEventListener(
    "pointerup",
    (ev) => {
      if (!isLockInReady()) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      if (ev.pointerType === "touch" || ev.pointerType === "pen") {
        tryLockIn();
      }
    },
    true
  );

  let tutorialCoach = null;
  if (tutorial) {
    tutorialCoach = attachRoundTutorialCoach(screen, {
      promptEl: eventText,
      lockBtn,
      getHandleEl: () =>
        sliderHost.querySelector(".slider-handle") ||
        screen.querySelector(".slider-handle"),
    });
  }

  return {
    destroy() {
      // Clean up the lock-in delay timer to prevent stale unlocks.
      if (lockInDelayTimer) {
        window.clearTimeout(lockInDelayTimer);
        lockInDelayTimer = 0;
      }
      if (moveNudgeTimer) {
        window.clearTimeout(moveNudgeTimer);
        moveNudgeTimer = 0;
      }
      if (promptFitRaf) cancelAnimationFrame(promptFitRaf);
      window.clearTimeout(promptFitSettle);
      window.removeEventListener("resize", onPromptFitResize);
      promptFitRo?.disconnect();
      tutorialCoach?.destroy();
      slider.destroy();
      root.innerHTML = "";
    },
  };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
