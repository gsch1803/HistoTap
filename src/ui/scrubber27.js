/**
 * Timeline shuttle scrubber.
 * - Drag: handle chases the pointer (accelerate → max speed → decelerate to settle)
 * - Tap / hold left or right of handle: nudge, pause, then accelerate
 * - Live label: CE/BC, "N years ago", or million/billion from 1 mya; number stays pinned
 * - Value snaps to answer measurement precision while scrubbing
 */

import {
  displayFormatForYearsAgo,
  formatYearsAgoWithFormat,
  snapYearsAgo,
} from "../dates.js";
import {
  buildTimelineAxisMarks,
  GAME_EDGE_LABEL_BUFFER_PX,
} from "../axisTicks9.js";
import { snapStepForGuess } from "../scoring.js";

const TAP_MOVE_PX = 8;

/**
 * Chase-drag (simplified, span-space only):
 * - vmax = span / CHASE_FULL_CROSS_SEC
 * - amax = vmax / CHASE_ACCEL_TIME_SEC
 * - Force uses pixel reach toward the track end in the pull direction so peak
 *   accel is only hit when the finger is at that side of the screen/track
 * - Dead-stop when the handle reaches the finger
 */
const CHASE_FULL_CROSS_SEC = 0.45;
/** Time to reach vmax under peak accel from rest (locks amax = vmax / this). */
const CHASE_ACCEL_TIME_SEC = 0.55;
/**
 * Force shape: accel = amax * sign(err) * (pixelReach)^POWER.
 * Higher POWER → soft near the handle; peak only near full-side pull.
 */
const CHASE_FORCE_POWER = 1.85;
/** Snap / dead-stop band as a fraction of timeline span. */
const CHASE_SETTLE_SPAN_FRAC = 0.00035;

/** Before first hold-nudge (distinguishes from drag start). */
const HOLD_ARM_MS = 130;
/** Pause after the initial hold nudge before acceleration begins. */
const HOLD_PAUSE_MS = 380;
/** After the pause, ramp from start → max step rate over this window. */
const HOLD_ACCEL_MS = 1000;
const HOLD_START_STEPS_PER_SEC = 2.5;
const HOLD_MAX_STEPS_PER_SEC = 28;

/** Smallest BC scale beside the digits before BC moves to the unit line. */
const ERA_MIN_SCALE = 0.4;

/**
 * Scale for an era suffix hanging right of the pinned digits.
 * @param {number} roomPx  space between the digits and the right edge
 * @param {number} eraPx   width of the suffix (with its space) at full size
 * @returns {number} scale in (0, 1], or 0 when it belongs on the unit line
 */
export function eraFitScale(roomPx, eraPx) {
  if (!(eraPx > 0) || eraPx <= roomPx) return 1;
  const scale = Math.floor((roomPx / eraPx) * 100) / 100;
  return scale >= ERA_MIN_SCALE ? scale : 0;
}

/**
 * @param {HTMLElement} container
 * @param {{
 *   leftYearsAgo: number,
 *   rightYearsAgo: number,
 *   span: number,
 *   step: number,
 *   presentYear: number,
 *   answerPrecision?: number,
 *   answerYearsAgo?: number,
 *   initialGuess?: number | null,
 *   onChange?: (yearsAgo: number) => void
 * }} opts
 */
export function createSlider(container, opts) {
  const {
    leftYearsAgo,
    span,
    presentYear,
    answerPrecision = 1,
    answerYearsAgo = null,
    initialGuess = null,
    onChange = () => {},
  } = opts;

  let guess = initialGuess == null ? 0 : initialGuess;
  /** True after the player taps/scrubs/holds the timeline at least once. */
  let userMoved = initialGuess != null;
  let continuous = guess;
  let pointerActive = false;
  let scrubbing = false;
  let holding = false;
  let holdDir = 0; // +1 older (left), -1 newer (right)
  let pointerX = 0;
  let downX = 0;
  let moveDist = 0;
  let raf = 0;
  let lastTs = 0;
  let holdArmTimer = 0;
  let holdPauseTimer = 0;
  let holdRaf = 0;
  let holdAccelStartTs = 0;
  let holdStepCarry = 0;
  let holdLastTs = 0;
  /** Chase velocity in yearsAgo / sec (+ = older / left). */
  let chaseVel = 0;
  /** Cached fit-to-width px for deep-time unit strings (keyed by unit|availWidth). */
  const deepUnitFitCache = new Map();
  /** Cached BC scale keyed by digit length and suffix. */
  const eraFitCache = new Map();

  container.innerHTML = "";
  container.classList.add("slider");

  const mainWrap = el("div", "slider-main-wrap");
  const mainTrack = el("div", "slider-track slider-track-main");
  mainTrack.setAttribute("role", "slider");
  mainTrack.setAttribute("tabindex", "0");
  mainTrack.setAttribute("aria-valuemin", "0");
  mainTrack.setAttribute("aria-valuemax", String(leftYearsAgo));
  mainTrack.setAttribute("aria-orientation", "horizontal");
  mainTrack.setAttribute(
    "aria-label",
    "Timeline. Drag to scrub; tap or hold left or right of the marker to nudge."
  );

  const mainFill = el("div", "slider-fill");
  const mainHandle = el("div", "slider-handle");
  mainHandle.setAttribute("aria-hidden", "true");
  // Fill stays in the track; handle is a sibling layer so it can stack above
  // hanging tick hashes without burying those hashes under the track paint.
  mainTrack.append(mainFill);
  const handleLayer = el("div", "slider-handle-layer");
  handleLayer.append(mainHandle);

  const tickRow = el("div", "slider-ticks");
  tickRow.classList.add("slider-ticks--above");

  /**
   * Edge labels stay centered on the timeline ends. Nudge inward if a label
   * would paint past the viewport *or* the #app clip box (desktop wide column
   * sits inset from the window; #app overflow:hidden was cropping year text).
   */
  function layoutEdgeLabels() {
    const fontPx = Number.parseFloat(getComputedStyle(tickRow).fontSize) || 16.8;
    const bufferPx = Math.max(
      GAME_EDGE_LABEL_BUFFER_PX,
      Math.round(fontPx * 0.65)
    );
    const vv = window.visualViewport;
    const viewLeft = vv ? vv.offsetLeft : 0;
    const viewRight = vv ? vv.offsetLeft + vv.width : window.innerWidth;
    if (!(viewRight > viewLeft)) return;
    const appBox = document.getElementById("app")?.getBoundingClientRect();
    const wrapBox = mainWrap.getBoundingClientRect();
    const leftBound = Math.max(
      viewLeft + bufferPx,
      (appBox?.left ?? viewLeft) + bufferPx,
      wrapBox.left + 2
    );
    const rightBound = Math.min(
      viewRight - bufferPx,
      (appBox?.right ?? viewRight) - bufferPx,
      wrapBox.right - 2
    );
    if (!(rightBound > leftBound)) return;
    for (const t of tickRow.querySelectorAll(
      ".slider-tick.is-start, .slider-tick.is-end"
    )) {
      const lab = t.querySelector(".slider-tick-label");
      if (!(lab instanceof HTMLElement)) continue;
      lab.style.removeProperty("--label-nudge");
      const labRect = lab.getBoundingClientRect();
      if (t.classList.contains("is-start")) {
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
  }

  function axisLabelFont() {
    try {
      const cs = getComputedStyle(tickRow);
      const weight = cs.fontWeight || "600";
      const size = cs.fontSize || "16.8px";
      const family = cs.fontFamily || '"VT323", "Courier New", monospace';
      return `${weight} ${size} ${family}`;
    } catch {
      return undefined;
    }
  }

  function rebuildAxisMarks() {
    const trackWidthPx = Math.max(
      120,
      mainWrap.clientWidth || mainTrack.clientWidth || window.innerWidth || 360
    );
    // Match collision math to the rendered tick font (desktop scales up; phone stays 1.05rem).
    const font = axisLabelFont();
    const sizePx = Number.parseFloat(String(font || "").match(/([\d.]+)px/)?.[1] || "16.8");
    const padPx = Math.max(15, Math.round(sizePx * 0.9));
    // Wide desktop: aim for ~10 labels, then step up / force-fit on collision.
    // Phone keeps the default max of 6.
    const desktopWide =
      typeof window !== "undefined" &&
      window.matchMedia?.("(min-width: 640px)")?.matches;
    const { marks } = buildTimelineAxisMarks({
      leftYa: leftYearsAgo,
      rightYa: 0,
      presentYear,
      trackWidthPx,
      font,
      padPx,
      ...(desktopWide
        ? { maxLabelCount: 10, targetDivisor: 9 }
        : {}),
    });
    tickRow.replaceChildren();
    for (const tick of marks) {
      const isMinor = Boolean(tick.minor);
      const t = el(
        "span",
        isMinor ? "slider-tick slider-tick--minor" : "slider-tick slider-tick--major"
      );
      const dash = el("span", "slider-tick-dash");
      dash.setAttribute("aria-hidden", "true");
      t.append(dash);
      if (!isMinor && tick.label) {
        const lab = el("span", "slider-tick-label");
        lab.textContent = tick.label;
        t.append(lab);
      }
      const pct =
        leftYearsAgo > 0 ? (1 - tick.yearsAgo / leftYearsAgo) * 100 : 100;
      t.style.left = `${pct}%`;
      if (!isMinor) {
        if (tick.edge === "start" || pct <= 0.5) t.classList.add("is-start");
        else if (tick.edge === "end" || pct >= 92) t.classList.add("is-end");
      }
      tickRow.append(t);
    }
    layoutEdgeLabels();
  }

  const live = el("p", "slider-live");
  live.setAttribute("aria-live", "polite");
  // Play layout: year readout, then ticks/labels, then track; handle layer on top.
  mainWrap.append(live, tickRow, mainTrack, handleLayer);
  container.append(mainWrap);
  rebuildAxisMarks();

  function clampYears(ya) {
    return Math.min(leftYearsAgo, Math.max(0, ya));
  }

  function formatFor(ya) {
    return displayFormatForYearsAgo(ya);
  }

  function stepAt(ya) {
    return snapStepForGuess(ya, presentYear, answerPrecision, answerYearsAgo);
  }

  /** Snap to measurement precision for value + live readout. */
  function snapValue(ya) {
    const clamped = clampYears(ya);
    const step = stepAt(clamped);
    const fmt = formatFor(clamped);
    return clampYears(snapYearsAgo(clamped, step, presentYear, fmt));
  }

  /**
   * Largest single-line unit font size for the current live width.
   * Applied synchronously (and cached) so drag frames never flash the CSS default.
   * @param {HTMLElement} unitEl
   * @param {string} unitText
   */
  function applyDeepUnitFit(unitEl, unitText) {
    const avail = live.clientWidth;
    if (!(avail > 8)) return;
    const widthKey = Math.round(avail);
    const cacheKey = `${unitText}|${widthKey}`;
    const cached = deepUnitFitCache.get(cacheKey);
    if (cached != null) {
      unitEl.style.fontSize = `${cached}px`;
      return;
    }
    const numEl = live.querySelector(".slider-live__num");
    const numPx = numEl
      ? parseFloat(getComputedStyle(numEl).fontSize) || 48
      : 48;
    // Unit line is smaller than the year but large enough to read; short
    // "years ago" and long "million years ago" share this cap.
    const maxPx = Math.min(avail * 0.995, numPx * 0.68);
    const minPx = Math.max(13, Math.min(maxPx, numPx * 0.34));
    let lo = minPx;
    let hi = maxPx;
    let best = minPx;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      unitEl.style.fontSize = `${mid}px`;
      if (unitEl.scrollWidth <= avail + 0.5) {
        best = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    unitEl.style.fontSize = `${best}px`;
    deepUnitFitCache.set(cacheKey, best);
  }

  /**
   * @param {HTMLElement} dig
   * @param {HTMLElement} era
   */
  function fitEra(dig, era) {
    const key = `${dig.textContent.length}|${era.textContent}`;
    const cached = eraFitCache.get(key);
    if (cached != null) return cached;
    if (!(live.clientWidth > 8)) return 1;
    const range = document.createRange();
    range.selectNodeContents(era);
    const eraPx = range.getBoundingClientRect().width;
    const viewRight = document.documentElement.clientWidth || window.innerWidth;
    const appRight =
      document.getElementById("app")?.getBoundingClientRect().right ?? viewRight;
    const rightBound =
      Math.min(viewRight, appRight, mainWrap.getBoundingClientRect().right) -
      GAME_EDGE_LABEL_BUFFER_PX;
    const scale = eraFitScale(
      rightBound - dig.getBoundingClientRect().right,
      eraPx
    );
    eraFitCache.set(key, scale);
    return scale;
  }

  function refitEra() {
    eraFitCache.clear();
    if (live.isConnected) renderLiveLabel(shownYa());
  }

  function refitDeepUnitOnResize() {
    deepUnitFitCache.clear();
    refitEra();
    const unitEl = live.querySelector(".slider-live__unit");
    if (
      unitEl &&
      !unitEl.hidden &&
      unitEl.style.visibility !== "hidden" &&
      (live.classList.contains("slider-live--stacked") ||
        live.classList.contains("slider-live--deep"))
    ) {
      const text = (unitEl.textContent || "").replace(/\u00a0/g, "").trim();
      if (text) applyDeepUnitFit(unitEl, text);
    }
  }

  /**
   * Always keep number + unit slots. CSS reserves a fixed unit row so the
   * digits stay pinned when unit text appears, disappears, or changes size.
   * @returns {{ num: HTMLElement, unit: HTMLElement }}
   */
  function ensureLiveParts() {
    live.classList.add("slider-live--stacked");
    let num = live.querySelector(".slider-live__num");
    let unit = live.querySelector(".slider-live__unit");
    if (num && unit) return { num, unit };
    live.replaceChildren();
    num = el("span", "slider-live__num");
    unit = el("span", "slider-live__unit");
    live.append(num, unit);
    return { num, unit };
  }

  /**
   * @param {HTMLElement} unit
   * @param {string} unitText
   */
  function setLiveUnit(unit, unitText) {
    if (unitText) {
      unit.hidden = false;
      unit.style.visibility = "";
      if (unit.textContent !== unitText) unit.textContent = unitText;
      applyDeepUnitFit(unit, unitText);
    } else {
      // Row height comes from CSS grid; keep a blank for accessibility.
      unit.hidden = false;
      unit.style.visibility = "hidden";
      unit.style.fontSize = "";
      unit.textContent = "\u00a0";
    }
  }

  /**
   * Digits centered on their own; short BC era stays on the number line to the
   * right (CE is omitted by formatYearsAgoWithFormat). Long unit phrases go on
   * the line below via setLiveUnit — wording and thresholds are unchanged.
   * @returns {boolean} false when the era suffix has no room beside the digits
   */
  function setLiveDigits(numEl, digits, eraSuffix = "") {
    numEl.replaceChildren();
    const pair = document.createElement("span");
    pair.className = "slider-live__pair";
    const dig = document.createElement("span");
    dig.className = "slider-live__digits";
    dig.textContent = digits;
    pair.append(dig);
    numEl.append(pair);
    if (!eraSuffix) return true;
    const era = document.createElement("span");
    era.className = "slider-live__era";
    era.textContent = eraSuffix;
    pair.append(era);
    const scale = fitEra(dig, era);
    if (scale === 0) {
      era.remove();
      return false;
    }
    if (scale < 1) era.style.fontSize = `${scale}em`;
    return true;
  }

  function renderLiveLabel(ya) {
    const { num, unit } = ensureLiveParts();
    if (ya < 0.5) {
      setLiveDigits(num, "Today");
      setLiveUnit(unit, "");
      return "Today";
    }
    const snapped = snapValue(ya);
    const fmt = formatFor(snapped);
    const v = fmt === "calendar" ? Math.round(snapped) : snapped;
    const full = formatYearsAgoWithFormat(v, fmt, presentYear);
    if (fmt === "ya" || fmt === "mya" || fmt === "bya") {
      // Split on the unit phrase (locale-safe — number may use thin spaces).
      const m = full.match(
        /^(.*?)\s+(years ago|million years ago|billion years ago)\s*$/i
      );
      if (m) {
        setLiveDigits(num, m[1].trim());
        setLiveUnit(unit, m[2]);
        return full;
      }
      const fallbackUnit =
        fmt === "bya"
          ? "billion years ago"
          : fmt === "mya"
            ? "million years ago"
            : "years ago";
      setLiveDigits(
        num,
        full.replace(new RegExp(`\\s*${fallbackUnit}\\s*$`, "i"), "").trim() ||
          full
      );
      setLiveUnit(unit, fallbackUnit);
      return full;
    }
    // Calendar: digits outlined; BC stays on the same line without the glow.
    if (fmt === "calendar") {
      const cal = full.match(/^(.*?)\s*(BC|BCE)\s*$/i);
      if (cal) {
        const eraText = cal[2].toUpperCase() === "BCE" ? "BC" : cal[2];
        const beside = setLiveDigits(num, cal[1].trim(), ` ${eraText}`);
        setLiveUnit(unit, beside ? "" : eraText);
        return full;
      }
      setLiveDigits(num, full);
      setLiveUnit(unit, "");
      return full;
    }
    setLiveDigits(num, full);
    setLiveUnit(unit, "");
    return full;
  }

  function commit(ya, { snap = true } = {}) {
    continuous = clampYears(ya);
    if (snap) {
      const snapped = snapValue(continuous);
      guess = snapped;
      continuous = snapped;
    } else {
      guess = clampYears(
        formatFor(continuous) === "calendar"
          ? Math.round(continuous)
          : continuous
      );
    }
    render();
    onChange(guess);
  }

  /** Snapped value for handle + label (measurement precision). */
  function shownYa() {
    return scrubbing ? snapValue(continuous) : guess;
  }

  function handlePct() {
    const ya = shownYa();
    if (!(leftYearsAgo > 0)) return 100;
    return (1 - ya / leftYearsAgo) * 100;
  }

  function render() {
    const ya = shownYa();
    const pct = handlePct();
    mainHandle.style.left = `${pct}%`;
    // Darker toward today (right): fill from handle to right edge
    mainFill.style.width = `${100 - pct}%`;
    mainTrack.setAttribute("aria-valuenow", String(ya));
    const label = renderLiveLabel(ya);
    mainTrack.setAttribute("aria-valuetext", label);
  }

  function directionFromClientX(clientX) {
    const rect = mainTrack.getBoundingClientRect();
    const handleX = rect.left + (handlePct() / 100) * rect.width;
    // Left of handle → older (+); right → newer (−)
    return clientX < handleX ? 1 : -1;
  }

  /** Map pointer X on the track to a yearsAgo target (clamped). */
  function yearsAgoFromClientX(clientX) {
    const rect = mainTrack.getBoundingClientRect();
    if (!(rect.width > 0)) return continuous;
    const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return clampYears(leftYearsAgo * (1 - pct));
  }

  function nudgeByDir(dir) {
    userMoved = true;
    const step = stepAt(guess);
    commit(guess + dir * step, { snap: true });
  }

  function clearHoldTimers() {
    clearTimeout(holdArmTimer);
    clearTimeout(holdPauseTimer);
    cancelAnimationFrame(holdRaf);
    holdArmTimer = 0;
    holdPauseTimer = 0;
    holdRaf = 0;
  }

  function stopHolding() {
    clearHoldTimers();
    holding = false;
    holdDir = 0;
    holdStepCarry = 0;
    holdAccelStartTs = 0;
    holdLastTs = 0;
  }

  function holdAccelTick(ts) {
    if (!pointerActive || scrubbing || !holding) return;
    if (!holdAccelStartTs) holdAccelStartTs = ts;
    if (!holdLastTs) holdLastTs = ts;
    const dt = Math.min(0.05, (ts - holdLastTs) / 1000);
    holdLastTs = ts;

    const elapsed = ts - holdAccelStartTs;
    const t = Math.min(1, elapsed / HOLD_ACCEL_MS);
    // Ease-in to max over 1s after the pause, then hold max speed
    const eased = t * t;
    const stepsPerSec =
      HOLD_START_STEPS_PER_SEC +
      (HOLD_MAX_STEPS_PER_SEC - HOLD_START_STEPS_PER_SEC) * eased;

    holdStepCarry += stepsPerSec * dt;
    while (holdStepCarry >= 1) {
      holdStepCarry -= 1;
      nudgeByDir(holdDir);
    }
    holdRaf = requestAnimationFrame(holdAccelTick);
  }

  function beginHold(dir) {
    holding = true;
    holdDir = dir;
    holdStepCarry = 0;
    nudgeByDir(dir); // initial nudge
    holdPauseTimer = window.setTimeout(() => {
      if (!pointerActive || scrubbing || !holding) return;
      holdAccelStartTs = 0;
      holdLastTs = 0;
      holdRaf = requestAnimationFrame(holdAccelTick);
    }, HOLD_PAUSE_MS);
  }

  function tick(ts) {
    if (!scrubbing) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    const target = yearsAgoFromClientX(pointerX);
    const timelineLen = Math.max(1e-9, span);
    const vmax = timelineLen / CHASE_FULL_CROSS_SEC;
    const amax = vmax / Math.max(1e-3, CHASE_ACCEL_TIME_SEC);
    const settleEps = Math.max(timelineLen * CHASE_SETTLE_SPAN_FRAC, 1e-9);

    let pos = continuous;
    let vel = chaseVel;
    const err = target - pos;
    const dist = Math.abs(err);
    const dir = Math.sign(err);
    const velDir = Math.sign(vel);

    // Dead-stop once we reach the finger.
    if (dist <= settleEps) {
      continuous = target;
      chaseVel = 0;
    } else {
      let a = 0;
      if (velDir !== 0 && velDir !== dir) {
        // Wrong way — brake at peak accel, then reverse.
        a = -velDir * amax;
      } else {
        // Peak accel only when finger is pulled to the track end in that direction.
        const trackRect = mainTrack.getBoundingClientRect();
        const trackW = Math.max(1, trackRect.width);
        const handlePct =
          leftYearsAgo > 0 ? 1 - pos / leftYearsAgo : 1;
        const handleX = trackRect.left + handlePct * trackW;
        const pullDir = Math.sign(pointerX - handleX);
        const edgeX =
          pullDir >= 0 ? trackRect.right : trackRect.left;
        const maxReachPx = Math.max(1, Math.abs(edgeX - handleX));
        const fingerDistPx = Math.abs(pointerX - handleX);
        const frac = Math.min(1, fingerDistPx / maxReachPx);
        const forceFrac = frac ** CHASE_FORCE_POWER;
        a = dir * amax * forceFrac;
      }

      vel += a * dt;
      if (Math.abs(vel) > vmax) vel = Math.sign(vel) * vmax;

      const next = pos + vel * dt;
      // Crossing the finger → hard stop on it.
      if (dir !== 0 && Math.sign(target - next) !== dir) {
        continuous = target;
        chaseVel = 0;
      } else {
        continuous = clampYears(next);
        if (
          (continuous <= 0 && vel < 0) ||
          (continuous >= leftYearsAgo && vel > 0)
        ) {
          chaseVel = 0;
        } else {
          chaseVel = vel;
        }
      }
    }

    // Keep continuous smooth for chase physics; expose snapped guess/label.
    // Drive backdrop from the true scrub position (not only snap steps) so
    // deep-time answers (10–100 mya snaps) still update the background smoothly.
    guess = snapValue(continuous);
    onChange(continuous);
    render();
    raf = requestAnimationFrame(tick);
  }

  const onDown = (ev) => {
    if (ev.button != null && ev.button !== 0) return;
    // Capture on the wrap so overhanging handle / side padding stays grabbable.
    mainWrap.setPointerCapture?.(ev.pointerId);
    pointerActive = true;
    scrubbing = false;
    holding = false;
    chaseVel = 0;
    moveDist = 0;
    pointerX = ev.clientX;
    downX = ev.clientX;
    lastTs = 0;
    continuous = guess;
    clearHoldTimers();
    const dir = directionFromClientX(ev.clientX);
    holdArmTimer = window.setTimeout(() => {
      if (!pointerActive || scrubbing || moveDist >= TAP_MOVE_PX) return;
      beginHold(dir);
    }, HOLD_ARM_MS);
    ev.preventDefault();
  };

  const onMove = (ev) => {
    if (!pointerActive) return;
    const dx = ev.clientX - pointerX;
    pointerX = ev.clientX;
    moveDist += Math.abs(dx);
    if (!scrubbing && moveDist >= TAP_MOVE_PX) {
      stopHolding();
      scrubbing = true;
      userMoved = true;
      chaseVel = 0;
      lastTs = 0;
      mainTrack.classList.add("is-scrubbing");
      mainWrap.classList.add("is-scrubbing");
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    }
  };

  const onUp = (ev) => {
    if (!pointerActive) return;
    pointerActive = false;
    const wasScrubbing = scrubbing;
    const wasHolding = holding;
    scrubbing = false;
    chaseVel = 0;
    mainTrack.classList.remove("is-scrubbing");
    mainWrap.classList.remove("is-scrubbing");
    cancelAnimationFrame(raf);
    raf = 0;
    stopHolding();

    if (!wasScrubbing && !wasHolding && moveDist < TAP_MOVE_PX) {
      // Quick tap: single nudge
      nudgeByDir(directionFromClientX(ev.clientX ?? pointerX));
    } else if (wasScrubbing) {
      commit(continuous, { snap: true });
    }
    render(0);
  };

  const blockSelect = (ev) => {
    ev.preventDefault();
  };

  // Listen on the wrap (includes side padding + overhanging handle hit target).
  mainWrap.addEventListener("pointerdown", onDown);
  mainWrap.addEventListener("pointermove", onMove);
  mainWrap.addEventListener("pointerup", onUp);
  mainWrap.addEventListener("pointercancel", onUp);
  mainWrap.addEventListener("selectstart", blockSelect);
  mainWrap.addEventListener("contextmenu", blockSelect);
  const onResize = () => {
    refitDeepUnitOnResize();
    rebuildAxisMarks();
  };
  window.addEventListener("resize", onResize);
  // Refit BC once the pixel font replaces the fallback it was measured with.
  document.fonts?.addEventListener?.("loadingdone", refitEra);

  render(0);
  queueMicrotask(() => onChange(guess));

  return {
    getGuess: () => guess,
    setGuess(ya) {
      userMoved = true;
      commit(ya, { snap: true });
    },
    hasGuess: () => guess != null,
    /** False until the player interacts with the scrubber (still on Today). */
    hasMoved: () => userMoved,
    destroy() {
      scrubbing = false;
      pointerActive = false;
      stopHolding();
      cancelAnimationFrame(raf);
      mainWrap.removeEventListener("selectstart", blockSelect);
      mainWrap.removeEventListener("contextmenu", blockSelect);
      window.removeEventListener("resize", onResize);
      document.fonts?.removeEventListener?.("loadingdone", refitEra);
      deepUnitFitCache.clear();
      container.innerHTML = "";
    },
  };
}

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
