/**
 * Landing screen: city backdrop, brand, Today's Quest + Random.
 */

import { GAME_NAME } from "../config.js";

/**
 * @param {HTMLElement} root
 * @param {{
 *   onToday: () => void,
 *   onRandom: () => void,
 *   resumeToday?: boolean,
 * }} opts
 */
export function renderStartScreen(root, opts) {
  const { onToday, onRandom, resumeToday = false } = opts;
  root.innerHTML = "";

  const screen = document.createElement("section");
  screen.className = "screen screen-start";

  const top = document.createElement("div");
  top.className = "start-top";

  const brand = document.createElement("h1");
  brand.className = "start-brand";
  brand.setAttribute("aria-label", GAME_NAME);
  // Per-letter spans drive the periodic wave animation.
  brand.innerHTML = [...String(GAME_NAME)]
    .map((ch, i) => {
      const safe = ch === " " ? "&nbsp;" : escapeHtml(ch);
      return `<span class="start-brand__ch" style="--i:${i}">${safe}</span>`;
    })
    .join("");

  const tag = document.createElement("p");
  tag.className = "start-tag";
  tag.innerHTML =
    '<span class="start-tag__line">Build an understanding</span> ' +
    '<span class="start-tag__line">of history, one</span> ' +
    '<span class="start-tag__line">day at a time</span>';

  top.append(brand, tag);

  const bottom = document.createElement("div");
  bottom.className = "start-bottom";

  const pitch = document.createElement("p");
  pitch.className = "start-pitch";
  pitch.textContent =
    "Travel back in time to the most important events in history";

  const actions = document.createElement("div");
  actions.className = "start-actions";

  const todayBtn = document.createElement("button");
  todayBtn.type = "button";
  todayBtn.className = "btn btn-primary start-cta";
  if (resumeToday) {
    todayBtn.classList.add("start-cta--resume");
    todayBtn.textContent = "Resume today's quest";
  } else {
    todayBtn.textContent = "Today's Quest";
  }

  const randomBtn = document.createElement("button");
  randomBtn.type = "button";
  /* No .btn — that class forces large Lock/Next sizing and kept winning visually. */
  randomBtn.className = "start-random";
  randomBtn.textContent = "Random game";

  actions.append(todayBtn, randomBtn);
  bottom.append(pitch, actions);
  screen.append(top, bottom);
  root.append(screen);

  const stopWave = attachRandomBrandWave(brand);

  todayBtn.addEventListener("click", () => onToday());
  randomBtn.addEventListener("click", () => onRandom());

  return {
    destroy() {
      stopWave();
      root.innerHTML = "";
    },
  };
}

/**
 * Trigger a short letter-wave on a random 2–8s cadence.
 * @param {HTMLElement} brand
 */
function attachRandomBrandWave(brand) {
  const chars = [...brand.querySelectorAll(".start-brand__ch")];
  if (!chars.length) return () => {};

  const reduced =
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced) return () => {};

  let waitTimer = 0;
  let clearTimer = 0;
  let stopped = false;

  function waveOnce() {
    for (const ch of chars) {
      ch.classList.remove("is-waving");
    }
    // Force reflow so re-adding the class restarts the animation.
    void brand.offsetWidth;
    for (const ch of chars) {
      ch.classList.add("is-waving");
    }
    // Match CSS duration + stagger so the settle isn't cut off early.
    clearTimer = window.setTimeout(() => {
      for (const ch of chars) ch.classList.remove("is-waving");
    }, 1600);
  }

  function scheduleNext() {
    if (stopped) return;
    const waitMs = 2000 + Math.random() * 6000; // 2–8 seconds
    waitTimer = window.setTimeout(() => {
      if (stopped) return;
      waveOnce();
      scheduleNext();
    }, waitMs);
  }

  scheduleNext();

  return () => {
    stopped = true;
    window.clearTimeout(waitTimer);
    window.clearTimeout(clearTimer);
  };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
