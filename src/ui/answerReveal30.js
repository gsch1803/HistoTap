/**
 * Reveal screen after lock-in — prompt, image, zoomed timeline, story.
 */

import {
  axisSpanDivisor,
  isPhoneLayout,
  nearestAxisScaleStep,
} from "../axisScale4.js";
import {
  TILE_GREEN,
  TILE_ORANGE,
  TILE_YELLOW,
  YA_DISPLAY_MIN,
} from "../config.js";
import {
  axisTickFormatForYearsAgo,
  formatErrorDistance,
  formatYearsAgoWithFormat,
  MYA_AXIS_MIN,
  snapYearsAgo,
  yearsAgoToCalendar,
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

  // Reveal timeline: always compact deep-time units (mya/bya) — never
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
 * Comparison quip only (“about as long asGÇª”) — not the “Off by GÇª” prefix.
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

  const contextTicks = buildContextTicks(leftYa, rightYa, presentYear, {
    guessYearsAgo,
    answerYearsAgo,
  });
  for (const t of contextTicks) {
    const pct = yaToPct(t.yearsAgo);
    const el = document.createElement("span");
    el.className = "slider-tick reveal-zoom__context-tick";
    el.style.left = `${pct}%`;
    el.innerHTML = `<span class="reveal-zoom__tick-dash" aria-hidden="true"></span><span class="reveal-zoom__tick-label">${escapeHtml(
      t.label
    )}</span>`;
    // Pin edge labels like the play scrubber (Today = is-end / left = is-start).
    if (pct <= 8) el.classList.add("is-start");
    else if (pct >= 92) el.classList.add("is-end");
    tickRow.append(el);
  }
  mainWrap.append(tickRow);

  const flavorEl = document.createElement("p");
  flavorEl.className = "reveal-zoom__flavor";
  // Lead with the miss distance, then the comparison quip.
  // e.g. "4 years off — longer than World War I"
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

/**
 * Context X labels snapped to round trailing zeros (GÇª0 / GÇª00 / GÇª000GÇª).
 * Across the BC Gåö years-ago threshold (YA_DISPLAY_MIN), calendar ticks stay
 * on round BC/CE years and ya ticks sit on round yearsAgo (20,000 ya — not
 * 22,025 ya from a 20,000 BC conversion).
 * @param {number} leftYa
 * @param {number} rightYa
 * @param {number} presentYear
 * @param {{ guessYearsAgo: number, answerYearsAgo: number }} skipNear
 */
function buildContextTicks(leftYa, rightYa, presentYear, skipNear) {
  const span = Math.max(1, leftYa - rightYa);
  const step = nearestAxisScaleStep(span / axisSpanDivisor());
  const midYa = (leftYa + rightYa) / 2;
  const midFmt = axisTickFormatForYearsAgo(midYa);
  const snapFmt = snapFormatForAxis(midFmt);
  // Keep a tiny air gap only; edge labels left/right-align instead of being dropped.
  const edgePad = span * 0.012;
  /** @type {{ yearsAgo: number, label: string }[]} */
  const ticks = [];
  const seen = new Set();

  // Drop axis labels that would sit too close to Guess/Answer on the track.
  const focusSkipPct = isPhoneLayout() ? 18 : 14;
  const nearFocus = (ya) => {
    const absMin = Math.max(step * 0.55, span * 0.08);
    if (Math.abs(ya - skipNear.guessYearsAgo) < absMin) return true;
    if (Math.abs(ya - skipNear.answerYearsAgo) < absMin) return true;
    const pct = ((leftYa - ya) / span) * 100;
    const gPct = ((leftYa - skipNear.guessYearsAgo) / span) * 100;
    const aPct = ((leftYa - skipNear.answerYearsAgo) / span) * 100;
    return (
      Math.abs(pct - gPct) < focusSkipPct || Math.abs(pct - aPct) < focusSkipPct
    );
  };

  const tryPush = (rawYa) => {
    let ya = Number(rawYa);
    if (!(ya >= 0)) return;
    if (ya >= YA_DISPLAY_MIN) {
      ya = Math.round(ya / step) * step;
    } else {
      ya = snapYearsAgo(ya, step, presentYear, "calendar");
      if (ya >= YA_DISPLAY_MIN) {
        ya = Math.round(ya / step) * step;
      }
    }
    if (ya < rightYa - 1e-6 || ya > leftYa + 1e-6) return;
    if (nearFocus(ya)) return;
    if (ya - rightYa < edgePad || leftYa - ya < edgePad) return;
    const key = Math.round(ya);
    if (seen.has(key)) return;
    seen.add(key);
    const fmt = axisTickFormatForYearsAgo(ya);
    ticks.push({
      yearsAgo: ya,
      label: formatYearsAgoWithFormat(ya, fmt, presentYear),
    });
  };

  const crossesYaThreshold =
    rightYa < YA_DISPLAY_MIN && leftYa >= YA_DISPLAY_MIN;

  if (crossesYaThreshold) {
    pushCalendarRoundTicks(
      Math.min(leftYa, YA_DISPLAY_MIN - 1),
      rightYa,
      presentYear,
      step,
      tryPush
    );
    const startYa = Math.ceil(YA_DISPLAY_MIN / step) * step;
    for (let ya = startYa; ya <= leftYa + step * 1e-9; ya += step) {
      tryPush(ya);
      if (ticks.length >= 8) break;
    }
  } else if (leftYa < YA_DISPLAY_MIN || snapFmt === "calendar") {
    pushCalendarRoundTicks(leftYa, rightYa, presentYear, step, tryPush);
  } else {
    const start = Math.ceil(rightYa / step) * step;
    for (let ya = start; ya <= leftYa + step * 1e-9; ya += step) {
      tryPush(Math.round(ya / step) * step);
      if (ticks.length >= 6) break;
    }
  }

  ticks.sort((a, b) => b.yearsAgo - a.yearsAgo);
  // Reveal labels are large ("16,000 BC"); use a stricter gap than the play scrubber.
  const thinned = thinRevealTicks(ticks, leftYa);
  const cap = isPhoneLayout() ? 3 : 4;
  return thinned.slice(0, cap);
}

/**
 * Thin reveal context labels with a higher min gap than the play timeline.
 * @param {{ yearsAgo: number, label: string }[]} ticks
 * @param {number} leftYearsAgo
 */
function thinRevealTicks(ticks, leftYearsAgo) {
  if (!(leftYearsAgo > 0) || !ticks?.length) return ticks || [];
  const minGap = isPhoneLayout() ? 38 : 22;
  const nearToday = isPhoneLayout() ? 42 : 18;
  const pctOf = (ya) => (1 - ya / leftYearsAgo) * 100;
  const distFromTodayPct = (ya) => (ya / leftYearsAgo) * 100;
  const sorted = ticks.slice().sort((a, b) => b.yearsAgo - a.yearsAgo);
  /** @type {{ yearsAgo: number, label: string }[]} */
  const kept = [];
  /** @type {{ yearsAgo: number, label: string }[]} */
  const todays = [];
  for (const t of sorted) {
    if (t.yearsAgo < 0.5) {
      todays.push(t);
      continue;
    }
    if (distFromTodayPct(t.yearsAgo) < nearToday) continue;
    const p = pctOf(t.yearsAgo);
    const clash = kept.some((k) => Math.abs(pctOf(k.yearsAgo) - p) < minGap);
    if (!clash) kept.push(t);
  }
  if (todays.length) kept.push(todays[0]);
  return kept;
}

/** @param {string} axisFmt */
function snapFormatForAxis(axisFmt) {
  if (axisFmt === "calendar" || axisFmt === "calendar_axis") return "calendar";
  if (axisFmt === "mya" || axisFmt === "mya_short") return "mya";
  if (axisFmt === "bya" || axisFmt === "bya_short") return "bya";
  return "kya";
}

/**
 * Walk on-grid CE/BCE years so labels end in 0 / 00 / 000GÇª for `step`.
 * @param {number} leftYa
 * @param {number} rightYa
 * @param {number} presentYear
 * @param {number} step
 * @param {(ya: number) => void} tryPush
 */
function pushCalendarRoundTicks(leftYa, rightYa, presentYear, step, tryPush) {
  const left = yearsAgoToCalendar(leftYa, presentYear);
  const right = yearsAgoToCalendar(rightYa, presentYear);

  const pushYear = (year, era) => {
    if (!(year >= 1)) return;
    const ya = era === "CE" ? presentYear - year : presentYear + year - 1;
    tryPush(ya);
  };

  // Older edge GåÆ newer edge. CE years increase toward today; BCE years decrease.
  if (left.era === "CE" && right.era === "CE") {
    let y = Math.ceil(left.year / step) * step;
    if (y < 1) y = step;
    const yMax = Math.floor(right.year / step) * step;
    for (; y <= yMax + 1e-9; y += step) {
      if (y === 0) continue;
      pushYear(Math.round(y), "CE");
    }
    return;
  }

  if (left.era === "BCE" && right.era === "BCE") {
    let y = Math.floor(left.year / step) * step;
    if (y < step) y = step;
    const yMin = Math.ceil(right.year / step) * step;
    for (; y >= yMin - 1e-9; y -= step) {
      pushYear(Math.round(y), "BCE");
    }
    return;
  }

  // Window crosses 1 BCE GåÆ 1 CE
  if (left.era === "BCE") {
    let y = Math.floor(left.year / step) * step;
    if (y < step) y = step;
    for (; y >= step - 1e-9; y -= step) {
      pushYear(Math.round(y), "BCE");
    }
  }
  if (right.era === "CE") {
    let y = step;
    const yMax = Math.floor(right.year / step) * step;
    for (; y <= yMax + 1e-9; y += step) {
      pushYear(Math.round(y), "CE");
    }
  }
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
