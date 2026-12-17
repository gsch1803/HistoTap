/**
 * Final results screen: total /1000, per-round list, Share, histogram.
 */

import { GAME_NAME, GAME_URL, SCORE_MAX_TOTAL } from "../config.js";
import {
  answerHasRange,
  answerToYearsAgo,
  displayFormatForYearsAgo,
  formatAnswerLabel,
  formatYearsAgoWithFormat,
  precisionForItem,
  snapYearsAgo,
} from "../dates.js";
import { displayEmoji } from "../emoji.js";
import {
  formatHoursMinutesUntil,
  msUntilNextLocalMidnight,
} from "../puzzle2.js";
import {
  animalForScore,
  animalForTotalScore,
  difficultyLabel,
  multiplierForDifficulty,
  snapStepForGuess,
  tileForScore,
} from "../scoring.js";
import { renderHistogram } from "./histogram.js";

/**
 * @param {HTMLElement} root
 * @param {{
 *   puzzleNumber: number,
 *   items: object[],
 *   guesses: {
 *     itemId: string,
 *     guessYearsAgo: number,
 *     score: number,
 *     baseScore?: number,
 *     multiplier?: number
 *   }[],
 *   anecdoteTexts?: (string | null | undefined)[],
 *   distribution: { buckets: number[], count: number } | null,
 *   presentYear: number,
 *   showShare?: boolean,
 *   showPuzzleNumber?: boolean,
 *   onReplay?: () => void,
 * }} opts
 */
export function renderResults(root, opts) {
  const {
    puzzleNumber,
    items,
    guesses,
    anecdoteTexts = null,
    distribution,
    presentYear = new Date().getFullYear(),
    showShare = true,
    showPuzzleNumber = true,
    onReplay,
  } = opts;
  const total = guesses.reduce((s, g, i) => {
    const mult = g?.multiplier ?? multiplierForDifficulty(items[i]?.difficulty);
    const base = resolveBaseScore(g, mult);
    return s + Math.round(base * mult);
  }, 0);

  root.innerHTML = "";
  const screen = document.createElement("section");
  screen.className = "screen screen-results";

  const scroll = document.createElement("div");
  scroll.className = "results-scroll";

  const scorecard = document.createElement("div");
  scorecard.className = "results-scorecard";
  const puzzleLabel = showPuzzleNumber
    ? `<p class="round-label">${escapeHtml(GAME_NAME)} #${puzzleNumber}</p>`
    : "";
  // Daily only: countdown to next local-midnight quest under HistoTap #N.
  const nextQuestHtml = showPuzzleNumber
    ? `<p class="results-next-quest" aria-live="polite"></p>`
    : "";
  const totalAnimal = animalForTotalScore(total);
  scorecard.innerHTML = `
    ${puzzleLabel}
    ${nextQuestHtml}
    <h1 class="results-total"><span class="results-total-animal" aria-hidden="true">${totalAnimal}</span><span class="results-total-num">${total}</span><span class="results-total-max">/${SCORE_MAX_TOTAL}</span></h1>
  `;

  /** @type {ReturnType<typeof setInterval> | null} */
  let nextQuestTimer = null;
  const nextQuestEl = scorecard.querySelector(".results-next-quest");
  if (nextQuestEl instanceof HTMLElement) {
    const paintCountdown = () => {
      const left = formatHoursMinutesUntil(msUntilNextLocalMidnight());
      nextQuestEl.textContent = `Next quest in ${left}`;
    };
    paintCountdown();
    nextQuestTimer = setInterval(paintCountdown, 30_000);
  }

  const list = document.createElement("ul");
  list.className = "results-list";
  items.forEach((item, i) => {
    const g = guesses[i];
    const li = document.createElement("li");
    li.className = "results-row";
    const mult = g?.multiplier ?? multiplierForDifficulty(item.difficulty);
    const base = resolveBaseScore(g, mult);
    const animal = animalForScore(base);
    const tile = tileForScore(base);
    // In-game: animal + colored tile; multiplier already on the left via difficulty.
    const scoreLabel = `${animal}${tile} ${base}`;
    const answerLabel = formatItemAnswer(item, presentYear, g);
    const guessLabel = formatYearsLabel(g?.guessYearsAgo, presentYear);
    const sourceUrl = item.source?.url || "";
    const sourceTitle = item.source?.title || "Wikipedia";
    const story = String(
      anecdoteTexts?.[i] != null && anecdoteTexts[i] !== ""
        ? anecdoteTexts[i]
        : item.story || ""
    ).trim();
    let anecdoteHtml = "";
    if (story || sourceUrl) {
      const body = story
        ? `<p class="results-anecdote-body">${escapeHtml(story)}</p>`
        : "";
      const link = sourceUrl
        ? `<p class="results-detail-link"><span class="reveal-image-credit__lead">Wikipedia \u2014 Read more: </span><a class="reveal-image-credit__more" href="${escapeAttr(
            sourceUrl
          )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            sourceTitle
          )}</a></p>`
        : "";
      anecdoteHtml = `
        <details class="results-anecdote">
          <summary class="results-anecdote-summary">Anecdote</summary>
          <div class="results-anecdote-panel">${body}${link}</div>
        </details>`;
    }
    li.innerHTML = `
      <div class="results-row-top">
        <div class="results-row-lead">
          <span class="results-emoji" aria-hidden="true">${escapeHtml(
            displayEmoji(item)
          )}</span>
          <span class="results-diff muted">${escapeHtml(
            difficultyLabel(item.difficulty)
          )}</span>
        </div>
        <span class="results-score">${scoreLabel}</span>
      </div>
      <div class="results-event">
        ${escapeHtml(item.event)}
        <span class="results-years">
          <span class="results-years-answer">Answer ${escapeHtml(
            answerLabel
          )}</span>
          <span class="results-years-guess">Guess ${escapeHtml(
            guessLabel
          )}</span>
        </span>
      </div>
      ${anecdoteHtml}
    `;
    list.append(li);
  });
  scorecard.append(list);

  const histHost = document.createElement("div");
  histHost.className = "histogram-host";

  scroll.append(scorecard, histHost);

  const footer = document.createElement("div");
  footer.className = "results-footer";

  // Daily quests can share; random runs skip Share.
  if (showShare) {
    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "btn btn-primary";
    shareBtn.textContent = "Share";

    const shareStatus = document.createElement("p");
    shareStatus.className = "share-status";
    shareStatus.setAttribute("aria-live", "polite");

    const shareText = buildShareText(puzzleNumber, total, items, guesses);

    shareBtn.addEventListener("click", async () => {
      const ok = await shareResult(shareText);
      shareStatus.textContent = ok
        ? "Copied to clipboard"
        : "Select and copy below";
      if (!ok) showFallback(footer, shareText);
    });

    footer.append(shareBtn, shareStatus);
  }

  // Jump straight into a new random game.
  if (typeof onReplay === "function") {
    const replayBtn = document.createElement("button");
    replayBtn.type = "button";
    replayBtn.className = showShare
      ? "btn btn-secondary results-replay"
      : "btn btn-primary results-replay";
    replayBtn.textContent = "Random Game";
    replayBtn.title = "Play a random game";
    replayBtn.addEventListener("click", () => onReplay());
    footer.append(replayBtn);
  }

  screen.append(scroll, footer);
  root.append(screen);

  renderHistogram(histHost, { distribution, yourTotal: total });

  return {
    destroy() {
      if (nextQuestTimer != null) {
        clearInterval(nextQuestTimer);
        nextQuestTimer = null;
      }
      root.innerHTML = "";
    },
  };
}

export function buildShareText(puzzleNumber, total, items, guesses) {
  // Share: numbers + animal faces only (no colored tiles / topic emojis).
  const lines = [
    `${GAME_NAME} #${puzzleNumber} \u00b7 ${animalForTotalScore(total)} ${total}/${SCORE_MAX_TOTAL}`,
  ];
  items.forEach((item, i) => {
    const g = guesses[i];
    const mult = g?.multiplier ?? multiplierForDifficulty(item.difficulty);
    const base = resolveBaseScore(g, mult);
    const label = mult > 1 ? `${base} (×${mult})` : String(base);
    lines.push(`${animalForScore(base)} ${label}`);
  });
  lines.push(GAME_URL);
  return lines.join("\n");
}

/**
 * Show the answer year or inclusive range on the results list.
 * Ranged answers keep start–end copy; point answers use the snapped year
 * scoring / analytics treat as the true year (midpoint for ranges).
 * @param {object} item
 * @param {number} presentYear
 * @param {{ answerYearsAgo?: number } | null | undefined} [guess]
 */
function formatItemAnswer(item, presentYear, guess) {
  if (answerHasRange(item?.answer)) {
    const ranged = String(formatAnswerLabel(item.answer) || "").trim();
    if (ranged) return ranged;
  }
  let ya =
    guess?.answerYearsAgo != null && Number.isFinite(Number(guess.answerYearsAgo))
      ? Math.max(0, Number(guess.answerYearsAgo))
      : null;
  if (ya == null) {
    const raw = answerToYearsAgo(item.answer, presentYear);
    const precision = precisionForItem(item);
    const step = snapStepForGuess(raw, presentYear, precision, raw);
    const snapFmt = displayFormatForYearsAgo(raw);
    ya = snapYearsAgo(raw, step, presentYear, snapFmt);
  }
  return formatYearsLabel(ya, presentYear);
}

/**
 * @param {number | null | undefined} yearsAgo
 * @param {number} presentYear
 */
function formatYearsLabel(yearsAgo, presentYear) {
  if (yearsAgo == null || !Number.isFinite(Number(yearsAgo))) return "—";
  const ya = Math.max(0, Number(yearsAgo));
  if (ya < 0.5) return "Today";
  const fmt = displayFormatForYearsAgo(ya);
  return formatYearsAgoWithFormat(ya, fmt, presentYear);
}

async function shareResult(text) {
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share({ text });
      return true;
    } catch {
      // fall through to clipboard
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function showFallback(host, text) {
  let ta = host.querySelector(".share-fallback");
  if (!ta) {
    ta = document.createElement("textarea");
    ta.className = "share-fallback";
    ta.readOnly = true;
    host.append(ta);
  }
  ta.value = text;
  ta.focus();
  ta.select();
}

/**
 * Prefer stored baseScore; if an older save only has weighted score, unscale it.
 * @param {{ baseScore?: number, score?: number } | null | undefined} g
 * @param {number} mult
 */
function resolveBaseScore(g, mult) {
  if (g?.baseScore != null) return g.baseScore;
  const score = g?.score ?? 0;
  if (mult > 1 && score > 100) return Math.round(score / mult);
  return score;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}
