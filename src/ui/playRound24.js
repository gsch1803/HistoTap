/**
 * Round screen: Round n/5, era + type, event text, slider, Lock in.
 */

import {
  ensureBackgroundArt,
  setBackgroundForYearsAgo,
} from "../climatePlates5.js";
import { answerToYearsAgo, precisionForItem } from "../dates.js";
import { difficultyParts } from "../scoring.js";
import { createSlider } from "./scrubber27.js";
import { attachRoundTutorialCoach } from "./tutorialCoach.js";

const TYPE_LABELS = {
  war: "War",
  religion: "Religion",
  politics: "Politics",
  science_tech: "Science & tech",
  natural_history: "Natural history",
  culture: "Culture",
  exploration: "Exploration",
  disaster: "Disaster",
  economy: "Economy",
};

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
  // Single line: Round · category · difficulty (tight inner gaps)
  const type = TYPE_LABELS[item.type] || item.type || "";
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
  lockBtn.disabled = false;

  screen.append(header, eventText);
  if (hintEl) screen.append(hintEl);
  screen.append(sliderHost, lockBtn);
  root.append(screen);

  ensureBackgroundArt();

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
      lockBtn.disabled = slider == null || !slider.hasGuess();
      const ya =
        yearsAgo == null || !Number.isFinite(yearsAgo) ? 0 : yearsAgo;
      setBackgroundForYearsAgo(ya, presentYear);
    },
  });
  lockBtn.disabled = !slider.hasGuess();
  if (!slider.hasGuess()) {
    setBackgroundForYearsAgo(0, presentYear);
  }

  const blockSelect = (ev) => {
    ev.preventDefault();
  };
  lockBtn.addEventListener("selectstart", blockSelect);
  lockBtn.addEventListener("contextmenu", blockSelect);

  lockBtn.addEventListener("click", () => {
    if (!slider.hasGuess()) return;
    lockBtn.disabled = true;
    onLock(slider.getGuess());
  });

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
