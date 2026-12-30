/**
 * Reveal screen after lock-in - prompt, image, zoomed timeline, story.
 */

import {
  REVEAL_EDGE_LABEL_BUFFER_PX,
  planRevealZoomAxis,
} from "../axisTicks9.js";
import {
  TILE_GREEN,
  TILE_ORANGE,
  TILE_YELLOW,
} from "../config.js";
import {
  answerHasRange,
  answerYearsAgoBounds,
  errorYearsFromBounds,
  formatAnswerLabel,
  formatErrorDistanceBounds,
  formatYearsAgoWithFormat,
  MYA_AXIS_MIN,
  yearsAgoToCalendar,
} from "../dates.js";
import { animalForScore, difficultyParts, tileForScore } from "../scoring.js";

/** No space between number and unit: 5000BC, 622AD, 5000ya, 2mya. */
function compactRevealUnitLabel(label) {
  let s = String(label || "")
    .replace(/\s+BCE\b/gi, "BC")
    .replace(/\bBCE\b/gi, "BC")
    .replace(/\s+BC\b/gi, "BC")
    .replace(/\s+CE\b/gi, "AD")
    .replace(/(\d)CE\b/gi, "$1AD")
    .replace(/\bCE\b/gi, "AD")
    .replace(/\s+AD\b/gi, "AD")
    .replace(/\s+ya\b/gi, "ya")
    .replace(/\s+mya\b/gi, "mya")
    .replace(/\s+bya\b/gi, "bya")
    .replace(/\s+kya\b/gi, "kya");
  // calendar_axis uses a bare year for CE — show compact AD on reveal marks.
  if (/^~?[\d,]+$/.test(s.trim())) {
    s = `${s.trim()}AD`;
  }
  return s;
}

/**
 * Reveal calendar vs ya/kya switch: answers through 17,999 BC stay BC/CE;
 * 18,000 BC (~20kya) and older use ya/kya — matching the guessing timeline.
 * @param {number} yearsAgo
 * @param {number} presentYear
 */
export function revealUsesCalendar(yearsAgo, presentYear) {
  const ya = Math.max(0, Number(yearsAgo) || 0);
  if (ya < 0.5) return true;
  const { year, era } = yearsAgoToCalendar(ya, presentYear);
  if (era === "CE") return true;
  return year < 18_000;
}

/**
 * Metric used for Guess/Answer focus labels.
 * Age rules beat the answer's stored unit so 15kya dog domestication shows
 * ~13,000BC when that age is still on the calendar side of 18,000 BC.
 * @param {object} answer
 * @param {string} answerLabel
 * @param {number} answerYearsAgo
 * @param {number} [presentYear]
 * @returns {"bya"|"mya"|"kya"|"ya"|"calendar"}
 */
export function revealMetricKind(answer, answerLabel, answerYearsAgo, presentYear = 2026) {
  const unit = String(answer?.unit || "").toLowerCase();
  const lab = String(answerLabel || "").toLowerCase();
  if (unit === "bya" || /bya$/.test(lab) || answerYearsAgo >= 1e9) return "bya";
  if (
    unit === "mya" ||
    /mya$/.test(lab) ||
    answerYearsAgo >= MYA_AXIS_MIN ||
    /million\s+years|billion\s+years/i.test(String(answer?.label || ""))
  ) {
    return "mya";
  }
  // Younger than 18,000 BC → calendar even if the event is stored as kya.
  if (revealUsesCalendar(answerYearsAgo, presentYear)) return "calendar";
  if (unit === "kya" || /kya$/.test(lab)) return "kya";
  if (
    unit === "ya" ||
    (/\dya$/.test(lab) && !/(?:k|m|b)ya$/.test(lab)) ||
    !revealUsesCalendar(answerYearsAgo, presentYear)
  ) {
    return "ya";
  }
  return "calendar";
}

/**
 * Calendar focus labels: large BC years round to the nearest thousand so a
 * 15kya answer reads ~13,000BC (matching the guessing-timeline unit), not 12,975BC.
 * @param {number} yearsAgo
 * @param {number} presentYear
 */
function formatRevealCalendarFocus(yearsAgo, presentYear) {
  const ya = Math.max(0, Number(yearsAgo) || 0);
  if (ya < 0.5) return "Today";
  const { year, era } = yearsAgoToCalendar(ya, presentYear);
  if (era === "CE") {
    return compactRevealUnitLabel(
      formatYearsAgoWithFormat(ya, "calendar_axis", presentYear)
    );
  }
  let y = Math.round(Math.abs(year));
  if (y >= 10_000) y = Math.round(y / 1000) * 1000;
  const yearStr =
    y >= 10_000 ? y.toLocaleString("en-US") : String(y);
  return compactRevealUnitLabel(`${yearStr}BC`);
}

/**
 * @param {number} yearsAgo
 * @param {"bya"|"mya"|"kya"|"ya"|"calendar"} kind
 * @param {number} presentYear
 */
function formatRevealByMetric(yearsAgo, kind, presentYear) {
  const ya = Math.max(0, Number(yearsAgo) || 0);
  if (ya < 0.5) return "Today";
  let raw;
  switch (kind) {
    case "bya":
      raw = formatYearsAgoWithFormat(ya, "bya_short", presentYear);
      break;
    case "mya":
      raw = formatYearsAgoWithFormat(ya, "mya_short", presentYear);
      break;
    case "kya":
      raw = formatYearsAgoWithFormat(ya, "kya_short", presentYear);
      break;
    case "ya":
      raw = formatYearsAgoWithFormat(ya, "ya_short", presentYear);
      break;
    default:
      return formatRevealCalendarFocus(ya, presentYear);
  }
  return compactRevealUnitLabel(raw);
}

/** Compact guess/answer labels on the reveal timeline (prefer mya over long ya). */
function revealPointLabel(yearsAgo, presentYear) {
  const ya = Math.max(0, Number(yearsAgo) || 0);
  if (ya < 0.5) return "Today";
  if (ya >= 1e9) return formatRevealByMetric(ya, "bya", presentYear);
  if (ya >= MYA_AXIS_MIN) return formatRevealByMetric(ya, "mya", presentYear);
  if (!revealUsesCalendar(ya, presentYear)) {
    // ≥18,000 BC: compact ya/kya (20kya → ya_short at exact 20k threshold).
    const fmt = ya > 20_000 ? "kya" : "ya";
    return formatRevealByMetric(ya, fmt, presentYear);
  }
  return formatRevealByMetric(ya, "calendar", presentYear);
}

/**
 * Answer mark on reveal: use the same compact value as the timeline point
 * (e.g. ~70kya), never long prose like "~50–70 thousand years ago".
 * @param {object} answer
 * @param {number} yearsAgo
 * @param {number} presentYear
 */
export function compactRevealAnswerLabel(answer, yearsAgo, presentYear) {
  const ya = Math.max(0, Number(yearsAgo) || 0);
  const unit = String(answer?.unit || "").toLowerCase();
  const rawLabel = String(answer?.label || "");
  const approx = /^\s*~/.test(rawLabel);
  const longProse =
    /thousand\s+years|million\s+years|billion\s+years/i.test(rawLabel) ||
    /\d\s*[–\-]\s*\d/.test(rawLabel);
  const useCalendar = revealUsesCalendar(ya, presentYear);

  // Inclusive year windows keep their start–end label (do not collapse to midpoint).
  if (answerHasRange(answer)) {
    const ranged =
      compactRevealUnitLabel(formatAnswerLabel(answer)) ||
      revealPointLabel(ya, presentYear);
    if (ranged) return ranged;
  }

  // Deep-time / ranged / kya–bya: format from the yearsAgo used on the line.
  // Ages still on the calendar side of 18,000 BC stay BC even if unit is kya.
  if (
    !useCalendar &&
    (unit === "kya" ||
      unit === "mya" ||
      unit === "bya" ||
      ya >= 20_000 ||
      longProse)
  ) {
    const metric =
      unit === "bya" || ya >= 1e9
        ? "bya"
        : unit === "mya" || ya >= MYA_AXIS_MIN
          ? "mya"
          : unit === "kya" || /kya|thousand/i.test(rawLabel) || ya > 20_000
            ? "kya"
            : revealMetricKind(answer, "", ya, presentYear);
    let label = formatRevealByMetric(ya, metric, presentYear);
    if (approx && label && !/^\s*~/.test(label)) label = `~${label}`;
    return label;
  }

  if (useCalendar && (unit === "kya" || /kya|thousand/i.test(rawLabel) || longProse)) {
    let label = formatRevealByMetric(ya, "calendar", presentYear);
    if (approx && label && !/^\s*~/.test(label)) label = `~${label}`;
    return label;
  }

  return (
    compactRevealUnitLabel(formatAnswerLabel(answer)) ||
    revealPointLabel(ya, presentYear)
  );
}

/** Snark when the player locks in at Today. */
export const TODAY_GUESS_SNARK =
  "if it happened today it wouldn't be history yet…";

/** CSS colors matching the Wordle-style score squares (=ƒƒ¿ Gëê bright gold). */
function tileCssColor(baseScore) {
  if (baseScore >= TILE_GREEN) return "#22c55e";
  if (baseScore >= TILE_YELLOW) return "#f5c400";
  if (baseScore >= TILE_ORANGE) return "#f97316";
  return "#ef4444";
}

import { ERROR_ANECDOTES } from "../errorAnecdotes.js";
import { attachRevealEngagement } from "../revealEngagement.js";
import { applyEraTheme } from "../theme.js";
import { attachRevealTutorialCoach } from "./tutorialCoach.js";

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
 *   tutorial?: boolean,
 *   nextLabel?: string,
 *   storyText?: string | null,
 *   baselineDwellMs?: number,
 *   baselineWikipediaClicked?: boolean,
 *   onEngagement?: (data: { anecdoteDwellMs: number, wikipediaClicked: boolean }) => void,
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
    span: _span,
    presentYear,
    isLast,
    tutorial = false,
    nextLabel = null,
    storyText = null,
    baselineDwellMs = 0,
    baselineWikipediaClicked = false,
    onEngagement = null,
    onNext,
  } = opts;

  // Reveal timeline: always compact deep-time units (mya/bya) - never
  // "million years ago", which overlaps neighboring marks.
  const answerLabel = compactRevealAnswerLabel(
    item.answer,
    answerYearsAgo,
    presentYear
  );
  // Guess uses the same metric as the answer (16kya → 20kya, not 20,000ya).
  const guessLabel = formatRevealByMetric(
    guessYearsAgo,
    revealMetricKind(item.answer, answerLabel, answerYearsAgo, presentYear),
    presentYear
  );
  // Scoring + copy use nearest-edge distance for inclusive year windows.
  const answerBounds = answerYearsAgoBounds(item.answer, presentYear);
  const errorYears = errorYearsFromBounds(guessYearsAgo, answerBounds);
  const errorDistance = formatErrorDistanceBounds(guessYearsAgo, answerBounds);
  const todayGuess = !(Number(guessYearsAgo) > 0.5);
  // Perfect score (incl. in-range / coarse mya snap) counts as exact for UI.
  // Today is never exact — it always scores 0 with the snark callout.
  const exactHit =
    !todayGuess &&
    (Number(baseScore) >= 100 || errorDistance === "exact");
  // Callout stays short (score bubble); full Today snark lives in the flavor line.
  const errorLabel = exactHit
    ? "Exact!"
    : todayGuess
      ? ""
      : `${errorDistance} off`;
  const animal = animalForScore(baseScore);
  const tile = tileForScore(baseScore);
  const tileColor = exactHit ? "#22c55e" : tileCssColor(baseScore);
  const multHtml =
    multiplier > 1
      ? ` <span class="reveal-zoom__callout-mult">(x${multiplier})</span>`
      : "";
  const scoreHtml = `<span class="reveal-zoom__callout-score"><span class="reveal-zoom__callout-animal" aria-hidden="true">${animal}</span><span class="reveal-zoom__callout-tile" aria-hidden="true">${tile}</span><span class="reveal-zoom__callout-points">${baseScore}${multHtml}</span></span>`;
  const comparisonQuip = todayGuess
    ? TODAY_GUESS_SNARK
    : exactHit
      ? "Not even a calendar page between you and the truth."
      : errorComparisonQuip(errorYears);

  // Keep era ink/outlines; exact only adds a green backdrop tint.
  applyEraTheme(item.era, { exact: exactHit });

  root.innerHTML = "";
  const screen = document.createElement("section");
  screen.className = "screen screen-reveal";
  if (tutorial) screen.classList.add("is-tutorial");
  if (exactHit) screen.classList.add("is-exact-hit");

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
    header.innerHTML = tutorial
      ? `<p class="round-label"><span class="round-label__part"><span class="round-label__k">Tutorial</span></span><span class="round-label__sep" aria-hidden="true">\u00b7</span><span class="round-label__part">Result</span></p>`
      : `<p class="round-label"><span class="round-label__part"><span class="round-label__k">Round</span><span class="round-label__v">${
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

  let revealCoach = null;
  if (tutorial) {
    // Place above the zoom timeline so "GOOD JOB / scroll" is on-screen
    // without needing to scroll first.
    revealCoach = attachRevealTutorialCoach(screen);
  }

  const zoomEl = buildZoomTimeline({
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
  });
  screen.append(zoomEl);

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
  // storyText: assigned A/B variant (falls back to legacy item.story).
  story.textContent =
    storyText != null && storyText !== ""
      ? String(storyText)
      : item.story || "";
  screen.append(story);

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "btn btn-primary";
  nextBtn.textContent =
    nextLabel ||
    (tutorial ? "Begin today's quest" : isLast ? "See results" : "Next");
  nextBtn.addEventListener("click", () => {
    engagement?.flush();
    onNext();
  });
  screen.append(nextBtn);

  root.append(screen);

  /** @type {ReturnType<typeof attachRevealEngagement> | null} */
  let engagement = null;
  if (typeof onEngagement === "function") {
    engagement = attachRevealEngagement({
      anecdoteEl: story,
      wikiLinks: screen.querySelectorAll("a.reveal-image-credit__more"),
      baselineDwellMs,
      baselineWikipediaClicked,
      onUpdate: onEngagement,
    });
  }

  requestAnimationFrame(() => {
    screen.querySelector(".reveal-zoom")?.classList.add("is-ready");
  });

  return {
    destroy() {
      engagement?.flush();
      engagement = null;
      revealCoach?.destroy();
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
function isBcRevealLabel(label) {
  return /\b(?:BC|BCE)\b/i.test(String(label || ""));
}

function stripAdSuffix(label) {
  return String(label || "")
    .replace(/\s*AD\b/gi, "")
    .replace(/\s*CE\b/gi, "")
    .trim();
}

function buildZoomTimeline(p) {
  const {
    guessYearsAgo,
    answerYearsAgo,
    errorLabel,
    comparisonQuip,
    scoreHtml,
    tileColor,
    presentYear,
  } = p;
  let guessLabel = p.guessLabel;
  let answerLabel = p.answerLabel;

  const revealAxis = planRevealZoomAxis({
    answerYa: answerYearsAgo,
    guessYa: guessYearsAgo,
    presentYear,
  });
  const { leftYa, rightYa } = revealAxis;

  // No AD on reveal when nothing on screen is BC (guess, answer, or any
  // timeline edge/mark). Today / bare CE years / AD labels all drop the suffix.
  const timelineLabels = revealAxis.marks
    .map((m) => m.label)
    .filter((lab) => lab != null && String(lab).trim() !== "");
  const anyBc = [guessLabel, answerLabel, ...timelineLabels].some(isBcRevealLabel);
  if (!anyBc) {
    guessLabel = stripAdSuffix(guessLabel);
    answerLabel = stripAdSuffix(answerLabel);
    for (const m of revealAxis.marks) {
      if (m.label) m.label = stripAdSuffix(m.label);
    }
  }

  const wrap = document.createElement("div");
  wrap.className = "reveal-zoom";
  wrap.style.setProperty("--reveal-tile", tileColor);
  wrap.setAttribute(
    "aria-label",
    p.exact
      ? `Exact answer ${answerLabel}`
      : `Answer ${answerLabel}, your guess ${guessLabel}${
          errorLabel ? `, ${errorLabel}` : ""
        }${
          comparisonQuip && comparisonQuip !== errorLabel
            ? `, ${comparisonQuip}`
            : ""
        }`
  );
  const windowSpan = Math.max(1e-9, leftYa - rightYa);
  const yaToPct = (ya) => {
    if (!(windowSpan > 0)) return 50;
    return clamp(((leftYa - ya) / windowSpan) * 100, 0, 100);
  };
  const answerPct = yaToPct(answerYearsAgo);
  const guessPct = yaToPct(guessYearsAgo);
  const exact =
    Boolean(p.exact) || Math.abs(guessYearsAgo - answerYearsAgo) < 0.5;
  if (exact) wrap.classList.add("is-exact");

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
  answerTick.innerHTML = `<span class="reveal-zoom__tick-dash" aria-hidden="true"></span><span class="reveal-zoom__focus-copy"><span class="reveal-zoom__focus-tag">Answer</span><span class="reveal-zoom__focus-year">${escapeHtml(
    answerLabel
  )}</span></span>`;

  let stacked = false;
  /** @type {HTMLElement | null} */
  let guessTick = null;
  if (exact) {
    focusLayer.append(answerTick);
  } else {
    guessTick = document.createElement("span");
    guessTick.className =
      "slider-tick reveal-zoom__focus-tick reveal-zoom__focus-tick--guess";
    guessTick.style.left = `${guessPct}%`;
    guessTick.innerHTML = `<span class="reveal-zoom__tick-dash" aria-hidden="true"></span><span class="reveal-zoom__focus-copy"><span class="reveal-zoom__focus-tag">Guess</span><span class="reveal-zoom__focus-year">${escapeHtml(
      guessLabel
    )}</span></span>`;

    const sep = Math.abs(guessPct - answerPct);
    // When very close, also drop Guess below so vertical stack helps.
    if (sep < 14) {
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

  for (const t of revealAxis.marks) {
    const pct = yaToPct(t.yearsAgo);
    const el = document.createElement("span");
    const isMinor = Boolean(t.minor) || !t.label;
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
      else if (t.edge === "end" || pct >= 99.5) el.classList.add("is-end");
    }
    tickRow.append(el);
  }
  mainWrap.append(tickRow);

  // Edge labels: center on ends, clamp to timeline box; separate overlapping
  // Guess/Answer year copy horizontally (markers/dashes stay fixed).
  requestAnimationFrame(() => {
    const tickFontPx =
      Number.parseFloat(
        getComputedStyle(tickRow).fontSize ||
          getComputedStyle(mainWrap).fontSize
      ) || 16.8;
    const bufferPx = Math.max(
      REVEAL_EDGE_LABEL_BUFFER_PX,
      Math.round(tickFontPx * 0.55)
    );
    const yearGapPx = Math.max(10, Math.round(tickFontPx * 0.55));
    const box = mainWrap.getBoundingClientRect();
    if (!(box.width > 0)) return;
    const appBox = document.getElementById("app")?.getBoundingClientRect();
    const leftBound = Math.max(
      box.left + bufferPx,
      (appBox?.left ?? box.left) + bufferPx
    );
    const rightBound = Math.min(
      box.right - bufferPx,
      (appBox?.right ?? box.right) - bufferPx
    );

    // Keep the “X years off” score chip inside the timeline / viewport.
    {
      const pad = 8;
      const wrapBox = wrap.getBoundingClientRect();
      const r = callout.getBoundingClientRect();
      let shift = 0;
      const leftBound = Math.max(pad, wrapBox.left + pad);
      const rightBound = Math.min(window.innerWidth - pad, wrapBox.right - pad);
      if (r.left < leftBound) shift += leftBound - r.left;
      if (r.right + shift > rightBound) shift -= r.right + shift - rightBound;
      callout.style.transform =
        shift === 0
          ? "translateX(-50%)"
          : `translateX(calc(-50% + ${shift}px))`;
    }

    for (const edgeEl of tickRow.querySelectorAll(
      ".slider-tick.is-start, .slider-tick.is-end"
    )) {
      const lab = edgeEl.querySelector(
        ".slider-tick-label, .reveal-zoom__tick-label"
      );
      if (!(lab instanceof HTMLElement)) continue;
      lab.style.removeProperty("--label-nudge");
      const labRect = lab.getBoundingClientRect();
      if (edgeEl.classList.contains("is-start")) {
        if (labRect.left < leftBound) {
          lab.style.setProperty(
            "--label-nudge",
            `${leftBound - labRect.left}px`
          );
        }
      } else if (labRect.right > rightBound) {
        lab.style.setProperty(
          "--label-nudge",
          `${rightBound - labRect.right}px`
        );
      }
    }

    // Push overlapping axis edge year texts apart (dashes stay on the ends).
    const edgeLabs = [
      ...tickRow.querySelectorAll(
        ".slider-tick.is-start .reveal-zoom__tick-label, .slider-tick.is-end .reveal-zoom__tick-label"
      ),
    ].filter((n) => n instanceof HTMLElement);
    if (edgeLabs.length >= 2) {
      const leftLab = edgeLabs[0];
      const rightLab = edgeLabs[edgeLabs.length - 1];
      const lr = leftLab.getBoundingClientRect();
      const rr = rightLab.getBoundingClientRect();
      const overlap = lr.right + yearGapPx - rr.left;
      if (overlap > 0) {
        const half = overlap / 2;
        const leftNudge =
          Number.parseFloat(leftLab.style.getPropertyValue("--label-nudge")) ||
          0;
        const rightNudge =
          Number.parseFloat(rightLab.style.getPropertyValue("--label-nudge")) ||
          0;
        leftLab.style.setProperty("--label-nudge", `${leftNudge - half}px`);
        rightLab.style.setProperty("--label-nudge", `${rightNudge + half}px`);
      }
    }

    // Guess / Answer year copy: separate horizontally; stems stay on markers.
    if (guessTick && !stacked) {
      const aCopy = answerTick.querySelector(".reveal-zoom__focus-copy");
      const gCopy = guessTick.querySelector(".reveal-zoom__focus-copy");
      if (aCopy instanceof HTMLElement && gCopy instanceof HTMLElement) {
        aCopy.style.removeProperty("--focus-nudge");
        gCopy.style.removeProperty("--focus-nudge");
        const ar = aCopy.getBoundingClientRect();
        const gr = gCopy.getBoundingClientRect();
        const aLeft = ar.left <= gr.left;
        const leftEl = aLeft ? aCopy : gCopy;
        const rightEl = aLeft ? gCopy : aCopy;
        const leftR = leftEl.getBoundingClientRect();
        const rightR = rightEl.getBoundingClientRect();
        const gap = rightR.left - leftR.right;
        if (gap < yearGapPx) {
          const push = (yearGapPx - gap) / 2;
          leftEl.style.setProperty("--focus-nudge", `${-push}px`);
          rightEl.style.setProperty("--focus-nudge", `${push}px`);
        }
      }
    }
  });

  const flavorEl = document.createElement("p");
  flavorEl.className = "reveal-zoom__flavor";
  // Lead with the miss distance, then the comparison quip.
  // e.g. "4 years off - longer than World War I"
  // Today snark / exact quip stand alone; misses lead with "X years off — …".
  flavorEl.textContent =
    exact || !errorLabel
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

  // Mouse / trackpad wheel over the display-only bar must scroll the reveal page.
  const scrollRevealFromWheel = (ev) => {
    const scroller = wrap.closest(".screen-reveal");
    if (!scroller) return;
    if (Math.abs(ev.deltaY) < 0.5 && Math.abs(ev.deltaX) < 0.5) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += ev.deltaY;
    if (scroller.scrollTop !== before) ev.preventDefault();
  };
  wrap.addEventListener("wheel", scrollRevealFromWheel, { passive: false });
  mainWrap.addEventListener("wheel", scrollRevealFromWheel, { passive: false });

  return wrap;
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
