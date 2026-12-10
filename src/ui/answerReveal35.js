/**
 * Reveal screen after lock-in - prompt, image, zoomed timeline, story.
 */

import { buildTimelineAxisMarks } from "../axisTicks9.js";
import {
  TILE_GREEN,
  TILE_ORANGE,
  TILE_YELLOW,
} from "../config.js";
import {
  formatErrorDistance,
  formatYearsAgoWithFormat,
  MYA_AXIS_MIN,
  formatAnswerLabel,
} from "../dates.js";
import { difficultyParts, tileForScore } from "../scoring.js";

/** Compact guess/answer labels on the reveal timeline (prefer mya over long ya). */
function revealPointLabel(yearsAgo, presentYear) {
  const ya = Math.max(0, Number(yearsAgo) || 0);
  if (ya >= 1e9) {
    return formatYearsAgoWithFormat(ya, "bya_short", presentYear);
  }
  if (ya >= MYA_AXIS_MIN) {
    return formatYearsAgoWithFormat(ya, "mya_short", presentYear);
  }
  if (ya >= 20_000) {
    return formatYearsAgoWithFormat(ya, "ya_short", presentYear);
  }
  return formatYearsAgoWithFormat(ya, "calendar_axis", presentYear);
}

/**
 * Answer mark on reveal: keep calendar/ya labels, but force mya/bya short forms.
 * @param {object} answer
 * @param {number} yearsAgo
 * @param {number} presentYear
 */
function compactRevealAnswerLabel(answer, yearsAgo, presentYear) {
  const ya = Math.max(0, Number(yearsAgo) || 0);
  const unit = String(answer?.unit || "").toLowerCase();
  if (
    unit === "mya" ||
    unit === "bya" ||
    ya >= MYA_AXIS_MIN ||
    /million\s+years|billion\s+years/i.test(String(answer?.label || ""))
  ) {
    return revealPointLabel(ya, presentYear);
  }
  return formatAnswerLabel(answer) || revealPointLabel(ya, presentYear);
}

/** CSS colors matching the Wordle-style score squares (=ƒƒ¿ Gëê bright gold). */
function tileCssColor(baseScore) {
  if (baseScore >= TILE_GREEN) return "#22c55e";
  if (baseScore >= TILE_YELLOW) return "#f5c400";
  if (baseScore >= TILE_ORANGE) return "#f97316";
  return "#ef4444";
}

import { ERROR_ANECDOTES } from "../errorAnecdotes.js";

/**
 * @param {HTMLElement} root
 * @param {{
 *   roundIndex: number,
 *   item: object,
 *   guessYearsAgo: number,
 *   answerYearsAgo: number,
 *   score: number,
 *   baseScore?: number,
 *   multiplier?: number,
 *   span: number,
 *   presentYear: number,
 *   isLast: boolean,
 *   onNext: () => void
 * }} opts
 */
export function renderReveal(root, opts) {
  const {
    roundIndex,
    item,
    guessYearsAgo,
    answerYearsAgo,
    score,
    baseScore = score,
    multiplier = 1,
    span,
    presentYear,
    isLast,
    onNext,
  } = opts;

  // Reveal timeline: always compact deep-time units (mya/bya) - never
  // "million years ago", which overlaps neighboring marks.
  const answerLabel = compactRevealAnswerLabel(
    item.answer,
    answerYearsAgo,
    presentYear
  );
  const guessLabel = revealPointLabel(guessYearsAgo, presentYear);
  const errorYears = Math.abs(guessYearsAgo - answerYearsAgo);
  const errorDistance = formatErrorDistance(
    guessYearsAgo,
    answerYearsAgo,
    span,
    presentYear
  );
  // Perfect score (incl. in-range / coarse mya snap) counts as exact for UI.
  const exactHit =
    Number(baseScore) >= 100 ||
    errorDistance === "exact" ||
    Math.abs(guessYearsAgo - answerYearsAgo) < 0.5;
  const errorLabel = exactHit ? "Exact!" : `${errorDistance} off`;
  const tile = tileForScore(baseScore);
  const tileColor = exactHit ? "#22c55e" : tileCssColor(baseScore);
  const multHtml =
    multiplier > 1
      ? ` <span class="reveal-zoom__callout-mult">(x${multiplier})</span>`
      : "";
  const scoreHtml = `<span class="reveal-zoom__callout-score"><span class="reveal-zoom__callout-tile" aria-hidden="true">${tile}</span><span class="reveal-zoom__callout-points">${baseScore}${multHtml}</span></span>`;
  const comparisonQuip = exactHit
    ? "Not even a calendar page between you and the truth."
    : errorComparisonQuip(errorYears);

  root.innerHTML = "";
  const screen = document.createElement("section");
  screen.className = "screen screen-reveal";

  const header = document.createElement("header");
  header.className = "round-header";
  {
    const diff = difficultyParts(item.difficulty);
    const diffHtml = diff.multLabel
      ? `<span class="round-label__diff-name">${escapeHtml(
          diff.name
        )}</span><span class="round-label__diff-mult">${escapeHtml(
          diff.multLabel
        )}</span>`
      : escapeHtml(diff.name);
    header.innerHTML = `<p class="round-label"><span class="round-label__part"><span class="round-label__k">Round</span><span class="round-label__v">${
      roundIndex + 1
    }/5</span></span><span class="round-label__sep" aria-hidden="true">\u00b7</span><span class="round-label__part">Result</span><span class="round-label__sep" aria-hidden="true">\u00b7</span><span class="round-label__part">${diffHtml}</span></p>`;
  }
  screen.append(header);

  // Order: prompt GåÆ timeline GåÆ wiki image/link GåÆ anecdote GåÆ next
  const eventText = document.createElement("h1");
  eventText.className = "reveal-event";
  eventText.textContent = item.event;
  screen.append(eventText);

  const hintText = String(item.hint || item.subprompt || "").trim();
  if (hintText) {
    const hintEl = document.createElement("p");
    hintEl.className = "round-hint reveal-hint";
    hintEl.textContent = hintText;
    screen.append(hintEl);
  }

  screen.append(
    buildZoomTimeline({
      guessYearsAgo,
      answerYearsAgo,
      guessLabel,
      answerLabel,
      errorLabel,
      comparisonQuip,
      scoreHtml,
      tileColor,
      presentYear,
      exact: exactHit,
    })
  );

  const sourceUrl = item.source?.url || "";
  const sourceTitle = item.source?.title || "Wikipedia";
  const image = item.image;

  if (image?.src) {
    const fig = document.createElement("figure");
    fig.className = "reveal-figure";
    const img = document.createElement("img");
    img.className = "reveal-image";
    img.src = image.src;
    img.alt = image.alt || item.event || "";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => {
      // Missing/broken file: keep wiki link, drop the empty image frame.
      img.remove();
      if (!fig.querySelector("a")) fig.remove();
    });
    fig.append(img);

    if (sourceUrl) {
      const cap = document.createElement("figcaption");
      cap.className = "reveal-image-credit";
      cap.innerHTML = `<span class="reveal-image-credit__lead">Wikipedia \u2014 Read more: </span><a class="reveal-image-credit__more" href="${escapeAttr(
        sourceUrl
      )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
        sourceTitle
      )}</a>`;
      fig.append(cap);
    }
    screen.append(fig);
  } else if (sourceUrl) {
    const more = document.createElement("p");
    more.className = "reveal-image-credit";
    more.innerHTML = `<span class="reveal-image-credit__lead">Wikipedia \u2014 Read more: </span><a class="reveal-image-credit__more" href="${escapeAttr(
      sourceUrl
    )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
      sourceTitle
    )}</a>`;
    screen.append(more);
  }

  const story = document.createElement("p");
  story.className = "reveal-story";
  story.textContent = item.story || "";
  screen.append(story);

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "btn btn-primary";
  nextBtn.textContent = isLast ? "See results" : "Next";
  nextBtn.addEventListener("click", onNext);
  screen.append(nextBtn);

  root.append(screen);

  requestAnimationFrame(() => {
    screen.querySelector(".reveal-zoom")?.classList.add("is-ready");
  });

  return {
    destroy() {
      root.innerHTML = "";
    },
  };
}

/**
 * Comparison quip only (“about as long asGÇª”) - not the “Off by GÇª” prefix.
 * @param {number} errYears
 */
function errorComparisonQuip(errYears) {
  const err = Math.max(0, errYears);
  if (err < 0.5) {
    return "Not even a calendar page between you and the truth.";
  }
  if (err < 2) {
    return "Closer than most royal successions.";
  }

  let best = ERROR_ANECDOTES[0];
  let bestScore = Infinity;
  for (const a of ERROR_ANECDOTES) {
    const ratio = err / a.years;
    const inBand = ratio >= 0.45 && ratio <= 2.2;
    const dist = Math.abs(Math.log(Math.max(ratio, 1e-9)));
    const score = inBand ? dist : dist + 2;
    if (score < bestScore) {
      bestScore = score;
      best = a;
    }
  }

  if (err >= best.years) {
    return `longer than ${stripAbout(best.line)}`;
  }
  return best.line;
}

/** @param {string} line */
function stripAbout(line) {
  return line.replace(/^about as long as /i, "").replace(/^longer than /i, "");
}

/** @param {number} years */
function formatLoose(years) {
  if (years < 20) {
    return `${Math.round(years)} year${Math.round(years) === 1 ? "" : "s"}`;
  }
  if (years < 1000) return `about ${Math.round(years)} years`;
  if (years < 1e6) {
    const k = years / 1000;
    const rounded = k >= 10 ? Math.round(k) : Math.round(k * 10) / 10;
    return `about ${rounded.toLocaleString("en-US")} thousand years`;
  }
  if (years < 1e9) {
    const m = years / 1e6;
    const rounded = m >= 10 ? Math.round(m) : Math.round(m * 10) / 10;
    return `about ${rounded.toLocaleString("en-US")} million years`;
  }
  const b = years / 1e9;
  const rounded = b >= 10 ? Math.round(b) : Math.round(b * 10) / 10;
  return `about ${rounded.toLocaleString("en-US")} billion years`;
}

/**
 * @param {{
 *   guessYearsAgo: number,
 *   answerYearsAgo: number,
 *   guessLabel: string,
 *   answerLabel: string,
 *   errorLabel: string,
 *   comparisonQuip: string,
 *   scoreHtml: string,
 *   tileColor: string,
 *   presentYear: number,
 *   exact?: boolean,
 * }} p
 */
function buildZoomTimeline(p) {
  const {
    guessYearsAgo,
    answerYearsAgo,
    guessLabel,
    answerLabel,
    errorLabel,
    comparisonQuip,
    scoreHtml,
    tileColor,
    presentYear,
  } = p;

  const wrap = document.createElement("div");
  wrap.className = "reveal-zoom";
  wrap.style.setProperty("--reveal-tile", tileColor);
  wrap.setAttribute(
    "aria-label",
    p.exact
      ? `Exact answer ${answerLabel}`
      : `Answer ${answerLabel}, your guess ${guessLabel}, ${errorLabel}`
  );

  const { leftYa, rightYa, answerPct, guessPct, yaToPct } = zoomWindow(
    guessYearsAgo,
    answerYearsAgo
  );
  const exact =
    Boolean(p.exact) || Math.abs(guessYearsAgo - answerYearsAgo) < 0.5;
  if (exact) wrap.classList.add("is-exact");
  const windowSpan = leftYa - rightYa;

  const panel = document.createElement("div");
  panel.className = "reveal-zoom__panel";

  const mainWrap = document.createElement("div");
  mainWrap.className = "slider-main-wrap reveal-zoom__slider";

  const track = document.createElement("div");
  track.className = "slider-track reveal-zoom__track";

  const fill = document.createElement("div");
  fill.className = "slider-fill";
  fill.style.width = `${100 - answerPct}%`;
  track.append(fill);

  if (!exact) {
    const x0 = Math.min(guessPct, answerPct);
    const x1 = Math.max(guessPct, answerPct);
    const connector = document.createElement("div");
    connector.className = "reveal-zoom__connector";
    connector.style.left = `${x0}%`;
    connector.style.width = `${Math.max(0.8, x1 - x0)}%`;
    connector.style.background = tileColor;
    connector.style.borderColor = `color-mix(in srgb, ${tileColor} 88%, #111 12%)`;
    track.append(connector);
  }

  const answerHandle = document.createElement("div");
  answerHandle.className =
    "slider-handle reveal-zoom__handle reveal-zoom__handle--answer";
  answerHandle.style.left = `${answerPct}%`;
  answerHandle.title = `Answer: ${answerLabel}`;
  answerHandle.setAttribute("aria-hidden", "true");
  if (exact) {
    track.append(answerHandle);
  } else {
    const guessHandle = document.createElement("div");
    guessHandle.className =
      "slider-handle reveal-zoom__handle reveal-zoom__handle--guess";
    guessHandle.style.left = `${guessPct}%`;
    guessHandle.title = `Guess: ${guessLabel}`;
    guessHandle.setAttribute("aria-hidden", "true");
    track.append(guessHandle, answerHandle);
  }

  // Score callout: “XX years off” + score (no “longer thanGÇª” quip).
  const callout = document.createElement("div");
  callout.className = "reveal-zoom__callout";
  const calloutAnchor = exact ? answerPct : (guessPct + answerPct) / 2;
  callout.style.left = `${calloutAnchor}%`;
  callout.innerHTML = `<span class="reveal-zoom__callout-years${
    exact ? " is-exact" : ""
  }">${escapeHtml(errorLabel)}</span>${scoreHtml}`;

  // Focus Guess/Answer marks live on the track so left:% matches the knobs exactly.
  const focusLayer = document.createElement("div");
  focusLayer.className = "reveal-zoom__focus-layer";

  const answerTick = document.createElement("span");
  answerTick.className =
    "slider-tick reveal-zoom__focus-tick reveal-zoom__focus-tick--answer";
  answerTick.style.left = `${answerPct}%`;
  answerTick.innerHTML = `<span class="reveal-zoom__tick-dash" aria-hidden="true"></span><span class="reveal-zoom__focus-tag">Answer</span><span class="reveal-zoom__focus-year">${escapeHtml(
    answerLabel
  )}</span>`;

  let stacked = false;
  if (exact) {
    focusLayer.append(answerTick);
  } else {
    const guessTick = document.createElement("span");
    guessTick.className =
      "slider-tick reveal-zoom__focus-tick reveal-zoom__focus-tick--guess";
    guessTick.style.left = `${guessPct}%`;
    guessTick.innerHTML = `<span class="reveal-zoom__tick-dash" aria-hidden="true"></span><span class="reveal-zoom__focus-tag">Guess</span><span class="reveal-zoom__focus-year">${escapeHtml(
      guessLabel
    )}</span>`;

    const sep = Math.abs(guessPct - answerPct);
    // Keep labels centered under their knobs (no horizontal nudge).
    // When close, drop Guess text below the timeline so the two don't collide.
    if (sep < 18) {
      guessTick.classList.add("stack-guess-below");
      answerTick.classList.add("stack-answer-aligned");
      stacked = true;
    }

    focusLayer.append(guessTick, answerTick);
  }
  track.append(focusLayer);
  if (stacked) track.classList.add("is-stacked-focus");

  mainWrap.append(track);

  const tickRow = document.createElement("div");
  tickRow.className = "slider-ticks reveal-zoom__ticks";
  if (stacked) tickRow.classList.add("is-stacked");

  const trackWidthPx = Math.max(
    120,
    typeof window !== "undefined" ? Math.min(window.innerWidth - 32, 720) : 360
  );
  const { marks: axisMarks } = buildTimelineAxisMarks({
    leftYa,
    rightYa,
    presentYear,
    trackWidthPx,
    reserved: [
      { yearsAgo: guessYearsAgo, label: guessLabel },
      { yearsAgo: answerYearsAgo, label: answerLabel },
    ],
  });
  for (const t of axisMarks) {
    const pct = yaToPct(t.yearsAgo);
    const el = document.createElement("span");
    const isMinor = Boolean(t.minor);
    el.className = isMinor
      ? "slider-tick slider-tick--minor reveal-zoom__context-tick reveal-zoom__context-tick--minor"
      : "slider-tick reveal-zoom__context-tick";
    el.style.left = `${pct}%`;
    if (isMinor) {
      el.innerHTML = `<span class="reveal-zoom__tick-dash" aria-hidden="true"></span>`;
    } else {
      el.innerHTML = `<span class="reveal-zoom__tick-dash" aria-hidden="true"></span><span class="reveal-zoom__tick-label slider-tick-label">${escapeHtml(
        t.label || ""
      )}</span>`;
    }
    if (!isMinor) {
      if (t.edge === "start" || pct <= 0.5) el.classList.add("is-start");
      else if (t.edge === "end" || pct >= 92) el.classList.add("is-end");
    }
    tickRow.append(el);
  }
  mainWrap.append(tickRow);

  // Center leftmost label on its tick; nudge right if it would clip the frame.
  requestAnimationFrame(() => {
    const bufferPx = 4;
    const rowRect = tickRow.getBoundingClientRect();
    if (!(rowRect.width > 0)) return;
    for (const startEl of tickRow.querySelectorAll(".slider-tick.is-start")) {
      const lab = startEl.querySelector(".slider-tick-label, .reveal-zoom__tick-label");
      if (!(lab instanceof HTMLElement)) continue;
      lab.style.removeProperty("--label-nudge");
      const labRect = lab.getBoundingClientRect();
      if (labRect.left < rowRect.left + bufferPx) {
        lab.style.setProperty(
          "--label-nudge",
          `${rowRect.left + bufferPx - labRect.left}px`
        );
      }
    }
  });

  const flavorEl = document.createElement("p");
  flavorEl.className = "reveal-zoom__flavor";
  // Lead with the miss distance, then the comparison quip.
  // e.g. "4 years off - longer than World War I"
  flavorEl.textContent = exact
    ? comparisonQuip
    : `${errorLabel} \u2014 ${comparisonQuip}`;

  // Quip below the timeline, still inside the timeline panel.
  panel.append(mainWrap, flavorEl);

  // Score callout floats above the panel (can overlap its top edge).
  wrap.append(callout, panel);
  wrap.dataset.windowSpan = String(windowSpan);

  const blockSelect = (ev) => {
    ev.preventDefault();
  };
  // Block phone long-press select/callout on the reveal timeline (keep pan-y scroll).
  wrap.addEventListener("selectstart", blockSelect);
  wrap.addEventListener("contextmenu", blockSelect);
  mainWrap.addEventListener("selectstart", blockSelect);
  mainWrap.addEventListener("contextmenu", blockSelect);

  return wrap;
}

/** @param {number} guessYa @param {number} answerYa */
function zoomWindow(guessYa, answerYa) {
  const g = Math.max(0, Number(guessYa) || 0);
  const a = Math.max(0, Number(answerYa) || 0);
  const err = Math.abs(g - a);
  const minHalf = Math.max(a * 0.02, 5);
  const half = Math.max(err * 1.45, minHalf);

  let leftYa = a + half;
  let rightYa = a - half;
  if (rightYa < 0) {
    rightYa = 0;
    const centerLeft = Math.max(2 * a, minHalf);
    const guessPad = g >= a ? g + Math.max(err * 0.45, minHalf) : centerLeft;
    leftYa = Math.max(leftYa, centerLeft, guessPad);
  }
  if (!(leftYa > rightYa)) {
    leftYa = a + minHalf;
    rightYa = Math.max(0, a - minHalf);
  }

  const span = leftYa - rightYa;
  const yaToPct = (ya) => {
    if (!(span > 0)) return 50;
    // Stretch close to both track edges; edge labels use is-start / is-end.
    return clamp(((leftYa - ya) / span) * 100, 1.25, 98.75);
  };

  return {
    leftYa,
    rightYa,
    answerPct: yaToPct(a),
    guessPct: yaToPct(g),
    yaToPct,
  };
}

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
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
