/**
 * Landing screen: city backdrop, brand, Today's Quest + Random.
 */

import { GAME_NAME } from "../config.js";

/**
 * @param {HTMLElement} root
 * @param {{
 *   onToday: () => void,
 *   onRandom: () => void,
 * }} opts
 */
export function renderStartScreen(root, opts) {
  const { onToday, onRandom } = opts;
  root.innerHTML = "";

  const screen = document.createElement("section");
  screen.className = "screen screen-start";

  const hero = document.createElement("div");
  hero.className = "start-hero";

  const brand = document.createElement("h1");
  brand.className = "start-brand";
  brand.textContent = GAME_NAME;

  const tag = document.createElement("p");
  tag.className = "start-tag";
  tag.innerHTML =
    '<span class="start-tag__line">Build an understanding</span> ' +
    '<span class="start-tag__line">of history, one</span> ' +
    '<span class="start-tag__line">day at a time</span>';

  const pitch = document.createElement("p");
  pitch.className = "start-pitch";
  pitch.textContent =
    "Travel back in time to the most important events in history";

  const actions = document.createElement("div");
  actions.className = "start-actions";

  const todayBtn = document.createElement("button");
  todayBtn.type = "button";
  todayBtn.className = "btn btn-primary start-cta";
  todayBtn.textContent = "Today's Quest";

  const randomBtn = document.createElement("button");
  randomBtn.type = "button";
  randomBtn.className = "btn start-random";
  randomBtn.textContent = "Random game";

  actions.append(todayBtn, randomBtn);
  hero.append(brand, tag, pitch, actions);
  screen.append(hero);
  root.append(screen);

  todayBtn.addEventListener("click", () => onToday());
  randomBtn.addEventListener("click", () => onRandom());

  return {
    destroy() {
      root.innerHTML = "";
    },
  };
}
