/**
 * Timeline shuttle scrubber.
 * - Drag: handle chases the pointer (accelerate → max speed → decelerate to settle)
 * - Tap / hold left or right of handle: nudge, pause, then accelerate
 * - Live label: CE/BC (plain year if ≥1900) or "N years ago"; axis ticks use "N ya"
 * - Value snaps to answer measurement precision while scrubbing
 */

import {
  axisTickFormatForYearsAgo,
  displayFormatForYearsAgo,
  formatYearsAgoWithFormat,
  snapYearsAgo,
  yearsAgoToCalendar,
} from "../dates.js";
import { YA_DISPLAY_MIN } from "../config.js";
import {
  axisLabelStep,
  axisSpanDivisor,
  finerAxisStep,
  minNearTodayPct,
  nearestAxisScaleStep,
  thinTicksByMinGap,
} from "../axisScale4.js";
import { snapStepForGuess } from "../scoring.js";

/** Nice calendar ticks start from this year (not the live presentYear like 2026). */
const TICK_EPOCH_YEAR = 2000;

const TAP_MOVE_PX = 8;

/**
 * Chase-drag tunables (easy to tweak):
 * - CHASE_FULL_CROSS_SEC: at max speed, seconds to cross the whole timeline (~0.6–1).
 * - CHASE_SLOW_RAMP_TICKS: ease-in covers this many tap-nudge/tick steps (scale-independent).
 * - CHASE_ACCEL_TIME_SEC: time to reach vmax under *peak* accel (sets accel magnitude only).
 * - CHASE_ACCEL_EASE_POWER: ease-in curve for accel (2=quadratic, 3=cubic, 4=quartic).
 * - CHASE_ACCEL_FLOOR: starting accel as a fraction of peak (keeps motion leaving rest).
 * - CHASE_BRAKE_MULT: braking accel as a multiple of peak accel (stop on target).
 * - CHASE_SETTLE_SPAN_FRAC: snap when within this fraction of the span (and nearly stopped).
 */
const CHASE_FULL_CROSS_SEC = 0.8;
/** Slow initial accel phase length, in current tick units (same as one tap nudge). */
const CHASE_SLOW_RAMP_TICKS = 6;
const CHASE_ACCEL_TIME_SEC = 0.5;
const CHASE_ACCEL_EASE_POWER = 4;
const CHASE_ACCEL_FLOOR = 0.03;
const CHASE_BRAKE_MULT = 1.25;
const CHASE_SETTLE_SPAN_FRAC = 0.00035;

/** Before first hold-nudge (distinguishes from drag start). */
const HOLD_ARM_MS = 130;
/** Pause after the initial hold nudge before acceleration begins. */
const HOLD_PAUSE_MS = 380;
/** After the pause, ramp from start → max step rate over this window. */
const HOLD_ACCEL_MS = 1000;
const HOLD_START_STEPS_PER_SEC = 2.5;
const HOLD_MAX_STEPS_PER_SEC = 28;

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
  /** Tick units traveled during the current forward-accel ease-in ramp. */
  let chaseAccelTicks = 0;
  /** True while we are applying forward ease-in accel (not braking/reversing). */
  let chaseAccelArmed = false;
  /** After drag starts, first tick is applied instantly before the ease-in ramp. */
  let chaseNeedsFirstTick = false;
  /** Cached fit-to-width px for deep-time unit strings (keyed by unit|availWidth). */
  const deepUnitFitCache = new Map();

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
  mainTrack.append(mainFill, mainHandle);

  const tickRow = el("div", "slider-ticks");
  const axisMarks = buildAxisMarks(leftYearsAgo, presentYear);
  for (const tick of axisMarks) {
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
    // Position by true yearsAgo along the track (0% = left/old, 100% = today).
    const pct =
      leftYearsAgo > 0 ? (1 - tick.yearsAgo / leftYearsAgo) * 100 : 100;
    t.style.left = `${pct}%`;
    // Pin edge labels so wide years ("12,000 BC") aren't clipped.
    if (!isMinor) {
      if (tick.edge === "start" || pct <= 8) t.classList.add("is-start");
      else if (tick.edge === "end" || pct >= 92) t.classList.add("is-end");
    }
    tickRow.append(t);
  }

  const live = el("p", "slider-live");
  live.setAttribute("aria-live", "polite");
  // Play layout: year readout, then ticks/labels, then track (ticks hang into the bar).
  tickRow.classList.add("slider-ticks--above");
  mainWrap.append(live, tickRow, mainTrack);
  container.append(mainWrap);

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
    const maxPx = Math.min(avail * 0.995, numPx * 0.92);
    const minPx = Math.max(11, Math.min(maxPx, numPx * 0.28));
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

  function refitDeepUnitOnResize() {
    deepUnitFitCache.clear();
    const unitEl = live.querySelector(".slider-live__unit");
    if (unitEl && live.classList.contains("slider-live--deep")) {
      applyDeepUnitFit(unitEl, unitEl.textContent || "");
    }
  }

  /**
   * Live label:
   * - calendar / "N years ago": plain text (may wrap naturally)
   * - mya/bya: number on its own line; unit on one line below (nowrap, fit width)
   */
  function renderLiveLabel(ya) {
    if (ya < 0.5) {
      live.classList.remove("slider-live--deep");
      live.textContent = "Today";
      return "Today";
    }
    const snapped = snapValue(ya);
    const fmt = formatFor(snapped);
    const v = fmt === "calendar" ? Math.round(snapped) : snapped;
    const full = formatYearsAgoWithFormat(v, fmt, presentYear);
    if (fmt === "mya" || fmt === "bya") {
      const m = full.match(
        /^([\d.,]+)\s+(million years ago|billion years ago)$/i
      );
      if (m) {
        const unitText = m[2];
        let num = live.querySelector(".slider-live__num");
        let unit = live.querySelector(".slider-live__unit");
        const reuse =
          live.classList.contains("slider-live--deep") && num && unit;
        if (!reuse) {
          live.classList.add("slider-live--deep");
          live.replaceChildren();
          num = el("span", "slider-live__num");
          unit = el("span", "slider-live__unit");
          live.append(num, unit);
        } else {
          live.classList.add("slider-live--deep");
        }
        num.textContent = m[1];
        if (unit.textContent !== unitText) unit.textContent = unitText;
        // Sync fit every update so drag/animation never shows the small default.
        applyDeepUnitFit(unit, unitText);
        return full;
      }
    }
    live.classList.remove("slider-live--deep");
    live.textContent = full;
    return full;
  }

  /** Instant one-tick jump toward the pointer when a drag begins. */
  function applyInstantFirstTick() {
    const target = yearsAgoFromClientX(pointerX);
    const err = target - continuous;
    if (!(Math.abs(err) > 1e-12)) return;
    const dir = Math.sign(err);
    // Same tick unit as a tap nudge (precision step at this position).
    const step = Math.max(1e-12, stepAt(continuous));
    const jump = Math.min(step, Math.abs(err));
    continuous = clampYears(continuous + dir * jump);
    chaseVel = 0;
    // Instant first tick is NOT part of the slow ramp — ramp progress starts at 0
    // and then advances only by ticks traveled (Δyears / stepAt).
    chaseAccelTicks = 0;
    chaseAccelArmed = true;
    guess = snapValue(continuous);
    onChange(continuous);
    render();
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

  function resetChaseAccelRamp() {
    chaseAccelTicks = 0;
    chaseAccelArmed = false;
  }

  /**
   * Ease-in 0→1 (power 2=quadratic, 3=cubic). Used to ramp forward accel
   * from a low floor up toward peak while keeping vmax / settle unchanged.
   * @param {number} t
   * @param {number} power
   */
  function easeIn01(t, power) {
    const x = Math.min(1, Math.max(0, t));
    return x ** power;
  }

  function tick(ts) {
    if (!scrubbing) return;
    if (chaseNeedsFirstTick) {
      chaseNeedsFirstTick = false;
      applyInstantFirstTick();
      lastTs = ts;
      raf = requestAnimationFrame(tick);
      return;
    }
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    const target = yearsAgoFromClientX(pointerX);
    const vmax = Math.max(1e-9, span / CHASE_FULL_CROSS_SEC);
    // Peak accel magnitude (settle/brake + full-speed cruise). Slow-ramp
    // *progress* is measured in tick units, not as a span fraction.
    const accelPeak = vmax / Math.max(1e-3, CHASE_ACCEL_TIME_SEC);
    const brake = accelPeak * CHASE_BRAKE_MULT;
    const settleEps = Math.max(span * CHASE_SETTLE_SPAN_FRAC, 1e-9);
    const rampTicks = Math.max(1e-6, CHASE_SLOW_RAMP_TICKS);

    let pos = continuous;
    let vel = chaseVel;
    const err = target - pos;
    const dist = Math.abs(err);
    const dir = Math.sign(err);
    const velDir = Math.sign(vel);
    const sameDir = velDir === 0 || velDir === dir;
    const stopDist = (vel * vel) / (2 * Math.max(brake, 1e-12));

    if (dist <= settleEps && Math.abs(vel) < vmax * 0.02) {
      continuous = target;
      chaseVel = 0;
      resetChaseAccelRamp();
    } else {
      let a = 0;
      if (!sameDir) {
        // Wrong way — brake, then reverse toward the pointer.
        resetChaseAccelRamp();
        a = -velDir * brake;
      } else if (dist <= stopDist) {
        // Decelerate so we stop exactly on the cursor/finger.
        resetChaseAccelRamp();
        if (dist > 1e-12) {
          const ideal = (vel * vel) / (2 * dist);
          a = -dir * Math.min(Math.max(ideal, brake * 0.15), brake * 2);
        } else {
          a = -dir * brake;
        }
      } else if (Math.abs(vel) < vmax) {
        // Forward accel: ease-in over CHASE_SLOW_RAMP_TICKS tick units.
        if (!chaseAccelArmed) {
          // Seed ramp progress from current speed so mid-chase resumes smoothly.
          const speedFrac = Math.min(1, Math.abs(vel) / vmax);
          const inv =
            CHASE_ACCEL_EASE_POWER <= 0
              ? speedFrac
              : speedFrac ** (1 / CHASE_ACCEL_EASE_POWER);
          chaseAccelTicks = rampTicks * inv;
          chaseAccelArmed = true;
        }
        const tNorm = Math.min(1, chaseAccelTicks / rampTicks);
        const shaped =
          CHASE_ACCEL_FLOOR +
          (1 - CHASE_ACCEL_FLOOR) *
            easeIn01(tNorm, CHASE_ACCEL_EASE_POWER);
        a = dir * accelPeak * shaped;
      } else {
        a = 0;
        vel = dir * vmax;
        chaseAccelTicks = rampTicks;
        chaseAccelArmed = true;
      }

      vel += a * dt;
      if (sameDir && dist > stopDist && Math.abs(vel) > vmax) {
        vel = dir * vmax;
      }

      const next = pos + vel * dt;
      // Slow-ramp progress is strictly tick-space: years moved ÷ current tap-tick step.
      // Independent of total timeline span / zoom length (only stepAt changes with scale).
      if (chaseAccelArmed && sameDir && dist > stopDist) {
        const stepNow = Math.max(1e-12, stepAt(pos));
        const ticksMoved = Math.abs(next - pos) / stepNow;
        chaseAccelTicks = Math.min(rampTicks, chaseAccelTicks + ticksMoved);
      }
      // Clamp overshoot when approaching the live pointer target.
      if (dir !== 0 && Math.sign(target - next) !== dir) {
        continuous = target;
        chaseVel = 0;
        resetChaseAccelRamp();
      } else {
        continuous = clampYears(next);
        if (
          (continuous <= 0 && vel < 0) ||
          (continuous >= leftYearsAgo && vel > 0)
        ) {
          chaseVel = 0;
          resetChaseAccelRamp();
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
    resetChaseAccelRamp();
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
      chaseVel = 0;
      chaseAccelTicks = 0;
      chaseAccelArmed = false;
      chaseNeedsFirstTick = true;
      lastTs = 0;
      mainTrack.classList.add("is-scrubbing");
      mainWrap.classList.add("is-scrubbing");
      cancelAnimationFrame(raf);
      // First tick applies immediately on the next frame, then the ease-in ramp.
      raf = requestAnimationFrame(tick);
    }
  };

  const onUp = (ev) => {
    if (!pointerActive) return;
    pointerActive = false;
    const wasScrubbing = scrubbing;
    const wasHolding = holding;
    scrubbing = false;
    chaseNeedsFirstTick = false;
    chaseVel = 0;
    resetChaseAccelRamp();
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
  window.addEventListener("resize", refitDeepUnitOnResize);

  render(0);
  queueMicrotask(() => onChange(guess));

  return {
    getGuess: () => guess,
    setGuess(ya) {
      commit(ya, { snap: true });
    },
    hasGuess: () => guess != null,
    destroy() {
      scrubbing = false;
      pointerActive = false;
      stopHolding();
      cancelAnimationFrame(raf);
      mainWrap.removeEventListener("selectstart", blockSelect);
      mainWrap.removeEventListener("contextmenu", blockSelect);
      window.removeEventListener("resize", refitDeepUnitOnResize);
      deepUnitFitCache.clear();
      container.innerHTML = "";
    },
  };
}

/**
 * X-axis ticks: step = nearest SCALE_STEPS to (timelineLength / N).
 * N = 5 on desktop, 3 on phone (fewer labels).
 *
 * - left > 20k ya (or MYA/BYA): start at the true left end, step toward Today
 *   e.g. 1.2 BYA → step 200M → 1.2B, 1B, 800M … 200M, Today
 *   e.g. 20,000 BC → step 5000 → 20,000 BC … 5000 BC, 1 BC, Today
 * - shorter tracks: walk back from year 2000 (skip if too near Today),
 *   land on 1 BC (not 1 CE), then older BC years.
 */
function buildTicks(leftYearsAgo, presentYear) {
  const raw =
    leftYearsAgo > YA_DISPLAY_MIN
      ? buildLeftAnchoredTicks(leftYearsAgo, presentYear)
      : buildModernAnchoredTicks(leftYearsAgo, presentYear);
  return thinTicksByMinGap(raw, leftYearsAgo);
}

/**
 * Labeled majors + unlabeled finer dashes for the scrubber axis.
 * @returns {{ yearsAgo: number, label?: string, minor?: boolean, edge?: "start"|"end" }[]}
 */
function buildAxisMarks(leftYearsAgo, presentYear) {
  const labeled = buildTicks(leftYearsAgo, presentYear);
  const marks = labeled.map((t, i) => ({
    ...t,
    minor: false,
    edge:
      i === 0 && t.yearsAgo > 0.5
        ? "start"
        : t.yearsAgo < 0.5
          ? "end"
          : undefined,
  }));

  // Minor spacing = one notch finer than the *visible* labeled gap
  // (after thinning). Example: labels every 5000 → minors every 1000
  // (not every 500 from a pre-thin step of 1000).
  const majorStep = effectiveMajorStepFromLabeled(
    labeled,
    leftYearsAgo,
    presentYear
  );
  const minorStep = finerAxisStep(majorStep);
  if (!(minorStep > 0) || !(minorStep < majorStep - 1e-9)) {
    return marks.sort((a, b) => b.yearsAgo - a.yearsAgo);
  }

  const minorYears = buildMinorYearsAgo(
    leftYearsAgo,
    presentYear,
    majorStep,
    minorStep
  );
  const nearLabeled = (ya) =>
    labeled.some((t) => Math.abs(t.yearsAgo - ya) < Math.max(1, minorStep * 0.2));

  for (const ya of minorYears) {
    if (nearLabeled(ya)) continue;
    marks.push({ yearsAgo: ya, minor: true });
  }

  return marks.sort((a, b) => b.yearsAgo - a.yearsAgo);
}

/** Fallback generator step (may be finer than what survives thinning). */
function labelStepForTrack(leftYearsAgo, presentYear) {
  let step = axisLabelStep(leftYearsAgo);
  if (leftYearsAgo <= YA_DISPLAY_MIN) {
    const left = yearsAgoToCalendar(leftYearsAgo, presentYear);
    if (left.era === "BCE" && step > 1000) step = 1000;
  }
  return step;
}

/**
 * Major step from gaps between on-screen labeled ticks (excludes Today).
 * Snaps to AXIS scale so finerAxisStep stays on the intended ladder.
 * @param {{ yearsAgo: number, label?: string }[]} labeled
 */
function effectiveMajorStepFromLabeled(labeled, leftYearsAgo, presentYear) {
  const fallback = labelStepForTrack(leftYearsAgo, presentYear);
  const pts = labeled
    .filter((t) => t.yearsAgo > 0.5)
    .slice()
    .sort((a, b) => b.yearsAgo - a.yearsAgo);
  if (pts.length < 2) return fallback;

  /** @type {number[]} */
  const gaps = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = yearsAgoToCalendar(pts[i].yearsAgo, presentYear);
    const b = yearsAgoToCalendar(pts[i + 1].yearsAgo, presentYear);
    let gap;
    if (leftYearsAgo >= 1_000_000) {
      gap = Math.abs(pts[i].yearsAgo - pts[i + 1].yearsAgo);
    } else if (a.era === b.era) {
      gap = Math.abs(a.year - b.year);
    } else {
      // Crossing CE/BCE: signed calendar distance.
      const signed = (c) => (c.era === "CE" ? c.year : 1 - c.year);
      gap = Math.abs(signed(a) - signed(b));
    }
    if (gap > 1) gaps.push(gap);
  }
  if (!gaps.length) return fallback;

  gaps.sort((x, y) => x - y);
  const mid = gaps[Math.floor(gaps.length / 2)];
  // Prefer the median visible gap; snap to nearest scale step.
  return nearestAxisScaleStep(mid) || fallback;
}

/**
 * Intermediate mark yearsAgo values on the true label grid.
 * @returns {number[]}
 */
function buildMinorYearsAgo(leftYearsAgo, presentYear, majorStep, minorStep) {
  /** @type {number[]} */
  const out = [];
  const pushYa = (ya) => {
    if (!(ya > 0.5) || ya > leftYearsAgo - 0.5) return;
    out.push(ya);
  };
  const yaFromCal = (year, era) =>
    era === "CE" ? presentYear - year : presentYear + year - 1;

  // Deep deep-time: labels are yearsAgo multiples — minors too.
  if (leftYearsAgo >= 1_000_000) {
    let ya = Math.floor(leftYearsAgo / minorStep) * minorStep;
    if (ya >= leftYearsAgo - 1e-9) ya -= minorStep;
    for (; ya >= minorStep - 1e-9; ya -= minorStep) {
      const snapped = Math.round(ya / minorStep) * minorStep;
      pushYa(snapped);
    }
    return out;
  }

  // Calendar tracks (prehistory + modern): walk CE/BCE years at minorStep.
  const left = yearsAgoToCalendar(leftYearsAgo, presentYear);

  if (leftYearsAgo > YA_DISPLAY_MIN) {
    // Deep calendar: same BC/CE walk as buildDeepCalendarTicks, finer step.
    if (left.era === "BCE") {
      let y = Math.floor(left.year / minorStep) * minorStep;
      if (y < minorStep) y = minorStep;
      for (; y >= minorStep - 1e-9; y -= minorStep) {
        const yy = Math.round(y / minorStep) * minorStep;
        // Do not skip majorStep multiples — visible labels may be thinned,
        // so e.g. 20,000 BC must still appear between 30k and 10k labels.
        pushYa(yaFromCal(yy, "BCE"));
      }
    } else {
      let y = Math.floor(left.year / minorStep) * minorStep;
      if (y < minorStep) y = minorStep;
      for (; y >= minorStep - 1e-9; y -= minorStep) {
        const yy = Math.round(y / minorStep) * minorStep;
        pushYa(yaFromCal(yy, "CE"));
      }
    }
    return out;
  }

  // Modern / short tracks — mirror buildModernAnchoredTicks grid.
  if (left.era === "CE") {
    let y = Math.ceil(left.year / minorStep) * minorStep;
    if (y < left.year - 1e-9) y += minorStep;
    for (; y < presentYear - 0.5; y += minorStep) {
      const yy = Math.round(y / minorStep) * minorStep;
      pushYa(yaFromCal(yy, "CE"));
    }
    return out;
  }

  // Mixed/BCE short track: walk the signed grid used by gridToCalendar.
  let a = TICK_EPOCH_YEAR;
  // Start from an on-grid value at or above the epoch, then step by -minorStep.
  a = Math.ceil(a / minorStep) * minorStep;
  while (a > -1e9) {
    const cal = gridToCalendar(a);
    const ya = yaFromCal(cal.year, cal.era);
    if (ya > leftYearsAgo + 0.01) {
      a -= minorStep;
      continue;
    }
    if (ya <= 0.5) break;
    // nearLabeled in buildAxisMarks drops positions that already have labels.
    pushYa(ya);
    a -= minorStep;
  }
  return out;
}

/**
 * Left-anchored walk for deep tracks (span ÷ N → step).
 * MYA/BYA: step in yearsAgo. Calendar (>20k ya): step in BC years.
 * Always includes the true left end, then Today (and 1 BC on calendar tracks).
 */
function buildLeftAnchoredTicks(leftYearsAgo, presentYear) {
  const step = nearestAxisScaleStep(leftYearsAgo / axisSpanDivisor());
  if (leftYearsAgo >= 1_000_000) {
    return buildDeepYearsAgoTicks(leftYearsAgo, presentYear, step);
  }
  return buildDeepCalendarTicks(leftYearsAgo, presentYear, step);
}

/** Deep time (MYA/BYA): left end, then yearsAgo multiples of step → Today. */
function buildDeepYearsAgoTicks(leftYearsAgo, presentYear, step) {
  const ticks = [];
  const seen = new Set();
  const addYa = (ya) => {
    if (!(ya > 0.5) || ya > leftYearsAgo + 0.01) return;
    const fmt = axisTickFormatForYearsAgo(ya);
    const label = formatYearsAgoWithFormat(ya, fmt, presentYear);
    if (seen.has(label)) return;
    seen.add(label);
    ticks.push({ yearsAgo: ya, label });
  };

  addYa(leftYearsAgo);
  // Next lower multiple of step (skip when left is already on-grid)
  let ya = Math.floor(leftYearsAgo / step) * step;
  if (ya >= leftYearsAgo - step * 1e-9) ya -= step;
  for (; ya >= step - 1e-9; ya -= step) {
    addYa(Math.round(ya / step) * step);
  }

  ticks.sort((a, b) => b.yearsAgo - a.yearsAgo);
  ticks.push({ yearsAgo: 0, label: "Today" });
  return ticks;
}

/**
 * Prehistory calendar (>20k ya): left BC year, then step down in BC years,
 * then 1 BC, Today. e.g. 20,000 / 15,000 / 10,000 / 5000 / 1 BC / Today.
 */
function buildDeepCalendarTicks(leftYearsAgo, presentYear, step) {
  const ticks = [];
  const seen = new Set();
  const addCal = (year, era) => {
    const ya =
      era === "CE" ? presentYear - year : presentYear + year - 1;
    if (!(ya > 0.5) || ya > leftYearsAgo + 0.01) return;
    const label = formatYearsAgoWithFormat(ya, "calendar_axis", presentYear);
    if (seen.has(label)) return;
    seen.add(label);
    ticks.push({ yearsAgo: ya, label });
  };

  const left = yearsAgoToCalendar(leftYearsAgo, presentYear);
  // Leftmost on-grid BC/CE year (range is snapped outward in getRange so
  // this matches the track edge — never an awkward 19,534 BC).
  if (left.era === "BCE") {
    let y = Math.floor(left.year / step) * step;
    if (y < step) y = step;
    for (; y >= step - 1e-9; y -= step) {
      addCal(Math.round(y / step) * step, "BCE");
    }
  } else {
    let y = Math.floor(left.year / step) * step;
    if (y < step) y = step;
    for (; y >= step - 1e-9; y -= step) {
      addCal(Math.round(y / step) * step, "CE");
    }
  }

  // 1 BC only when far enough from Today that labels won't overlap
  const ya1bc = presentYear; // 1 BC
  if (farEnoughFromToday(ya1bc, leftYearsAgo)) {
    addCal(1, "BCE");
  }
  ticks.sort((a, b) => b.yearsAgo - a.yearsAgo);
  ticks.push({ yearsAgo: 0, label: "Today" });
  return ticks;
}

/**
 * Near-modern / short tracks (≤20k ya).
 * CE left edge: walk forward from the on-grid left year toward Today
 * (guarantees 1800 appears when the track opens at 1800).
 * Otherwise walk back from year 2000 onto BC as before.
 */
function buildModernAnchoredTicks(leftYearsAgo, presentYear) {
  let step = nearestAxisScaleStep(leftYearsAgo / axisSpanDivisor());
  const left = yearsAgoToCalendar(leftYearsAgo, presentYear);
  // On tracks that reach BC, keep CE steps ≤1000 so 2000→BC isn't one huge gap.
  if (left.era === "BCE" && step > 1000) step = 1000;
  const ticks = [];
  const seen = new Set();
  const ya2000 = presentYear - TICK_EPOCH_YEAR;
  const show2000 = farEnoughFromToday(ya2000, leftYearsAgo);

  const addCal = (year, era) => {
    const ya =
      era === "CE" ? presentYear - year : presentYear + year - 1;
    if (!(ya > 0.5) || ya > leftYearsAgo + 0.01) return;
    if (era === "CE" && year === TICK_EPOCH_YEAR && !show2000) return;
    if (era === "BCE" && year === 1 && !farEnoughFromToday(ya, leftYearsAgo)) {
      return;
    }
    const label = formatYearsAgoWithFormat(ya, "calendar_axis", presentYear);
    if (seen.has(label)) return;
    seen.add(label);
    ticks.push({ yearsAgo: ya, label });
  };

  if (left.era === "CE") {
    // Oldest on-grid CE year still on the track
    let y = Math.ceil(left.year / step) * step;
    if (y < left.year - 1e-9) y += step;
    for (; y < presentYear - 0.5; y += step) {
      addCal(Math.round(y / step) * step, "CE");
    }
  } else {
    // Mixed/BCE short track: walk back from 2000
    let a = TICK_EPOCH_YEAR;
    while (true) {
      const cal = gridToCalendar(a);
      const ya =
        cal.era === "CE"
          ? presentYear - cal.year
          : presentYear + cal.year - 1;
      if (ya > leftYearsAgo + 0.01) break;
      addCal(cal.year, cal.era);
      a -= step;
      if (a < -1e9) break;
    }
    // Guarantee a mid-CE bridge when the coarse walk still skipped it.
    addCal(1000, "CE");
  }

  ticks.sort((x, y) => y.yearsAgo - x.yearsAgo);
  ticks.push({ yearsAgo: 0, label: "Today" });
  return ticks;
}

/**
 * Grid value → calendar. a > 0 → CE year; a === 0 → 1 BC; a < 0 → BC year.
 * @param {number} a
 * @returns {{ year: number, era: "CE"|"BCE" }}
 */
function gridToCalendar(a) {
  if (a > 0) return { year: a, era: "CE" };
  if (a === 0) return { year: 1, era: "BCE" }; // "1 BC"
  return { year: -a, era: "BCE" };
}

/** True when a tick at yearsAgo sits far enough left of Today to avoid label overlap. */
function farEnoughFromToday(yearsAgo, leftYearsAgo) {
  if (!(yearsAgo > 0.5) || !(leftYearsAgo > 0)) return false;
  return (yearsAgo / leftYearsAgo) * 100 >= minNearTodayPct();
}

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
