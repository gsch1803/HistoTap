/**
 * Final results screen: total /1000, per-round list, Share, histogram.
 */

import { GAME_NAME, GAME_URL, SCORE_MAX_TOTAL } from "../config.js";
import {
  answerToYearsAgo,
  displayFormatForYearsAgo,
  formatYearsAgoWithFormat,
  precisionFromAnswer,
  snapYearsAgo,
} from "../dates.js";
import {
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
 *   distribution: { buckets: number[], count: number } | null,
 *   presentYear: number,
 * }} opts
 */
export function renderResults(root, opts) {
  const {
    puzzleNumber,
    items,
    guesses,
    distribution,
    presentYear = new Date().getFullYear(),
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
  scorecard.innerHTML = `
    <p class="round-label">${escapeHtml(GAME_NAME)} #${puzzleNumber}</p>
    <h1 class="results-total"><span class="results-total-num">${total}</span><span class="results-total-max">/${SCORE_MAX_TOTAL}</span></h1>
  `;

  const list = document.createElement("ul");
  list.className = "results-list";
  items.forEach((item, i) => {
    const g = guesses[i];
    const li = document.createElement("li");
    li.className = "results-row";
    const mult = g?.multiplier ?? multiplierForDifficulty(item.difficulty);
    const base = resolveBaseScore(g, mult);
    const tile = tileForScore(base);
    const scoreLabel =
      mult > 1 ? `${tile} ${base} (×${mult})` : `${tile} ${base}`;
    const answerLabel = formatItemAnswer(item, presentYear);
    const guessLabel = formatYearsLabel(g?.guessYearsAgo, presentYear);
    li.innerHTML = `
      <div class="results-row-top">
        <div class="results-row-lead">
          <span class="results-emoji" aria-hidden="true">${escapeHtml(
            item.emoji || ""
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
    `;
    list.append(li);
  });
  scorecard.append(list);

  const details = document.createElement("div");
  details.className = "results-details";
  items.forEach((item, i) => {
    const card = document.createElement("article");
    card.className = "results-detail";
    const g = guesses[i];
    const mult = g?.multiplier ?? multiplierForDifficulty(item.difficulty);
    const base = resolveBaseScore(g, mult);
    const tile = tileForScore(base);
    const answerLabel = formatItemAnswer(item, presentYear);
    const guessLabel = formatYearsLabel(g?.guessYearsAgo, presentYear);

    const title = document.createElement("h2");
    title.className = "results-detail-title";
    title.textContent = `${i + 1}. ${item.event}`;

    const scoreLine = document.createElement("p");
    scoreLine.className = "results-detail-score";
    scoreLine.textContent =
      mult > 1 ? `${tile} ${base} (×${mult})` : `${tile} ${base}`;

    const yearsLine = document.createElement("p");
    yearsLine.className = "results-detail-years";
    yearsLine.innerHTML = `<span class="results-years-answer">Answer ${escapeHtml(
      answerLabel
    )}</span><span class="results-years-sep" aria-hidden="true"> · </span><span class="results-years-guess">Guess ${escapeHtml(
      guessLabel
    )}</span>`;

    card.append(title, scoreLine, yearsLine);

    if (item.story) {
      const story = document.createElement("p");
      story.className = "results-detail-story";
      story.textContent = item.story;
      card.append(story);
    }

    const sourceUrl = item.source?.url || "";
    const sourceTitle = item.source?.title || "Wikipedia";
    if (sourceUrl) {
      const more = document.createElement("p");
      more.className = "results-detail-link";
      more.innerHTML = `<span class="reveal-image-credit__lead">Wikipedia — Read more: </span><a class="reveal-image-credit__more" href="${escapeAttr(
        sourceUrl
      )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
        sourceTitle
      )}</a>`;
      card.append(more);
    }

    details.append(card);
  });

  const histHost = document.createElement("div");
  histHost.className = "histogram-host";

  scroll.append(scorecard, details, histHost);

  const footer = document.createElement("div");
  footer.className = "results-footer";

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
  screen.append(scroll, footer);
  root.append(screen);

  renderHistogram(histHost, { distribution, yourTotal: total });

  return {
    destroy() {
      root.innerHTML = "";
    },
  };
}

export function buildShareText(puzzleNumber, total, items, guesses) {
  const lines = [`${GAME_NAME} #${puzzleNumber} · ${total}/${SCORE_MAX_TOTAL}`];
  items.forEach((item, i) => {
    const g = guesses[i];
    const mult = g?.multiplier ?? multiplierForDifficulty(item.difficulty);
    const base = resolveBaseScore(g, mult);
    const label = mult > 1 ? `${base} (×${mult})` : String(base);
    lines.push(`${item.emoji || ""}${tileForScore(base)} ${label}`);
  });
  lines.push(GAME_URL);
  return lines.join("\n");
}

/**
 * @param {object} item
 * @param {number} presentYear
 */
function formatItemAnswer(item, presentYear) {
  const raw = answerToYearsAgo(item.answer, presentYear);
  const precision = precisionFromAnswer(item.answer);
  const step = snapStepForGuess(raw, presentYear, precision, raw);
  const snapFmt = displayFormatForYearsAgo(raw);
  const ya = snapYearsAgo(raw, step, presentYear, snapFmt);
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
