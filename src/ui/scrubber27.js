/**
 * Timeline shuttle scrubber.
 * - Drag: handle chases the pointer (accelerate → max speed → decelerate to settle)
 * - Tap / hold left or right of handle: nudge, pause, then accelerate
 * - Live label: CE/BC (plain year if ≥1900) or "N years ago"; axis ticks use "N ya"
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
 * Chase-drag tunables (easy to tweak):
 * - CHASE_FULL_CROSS_SEC: at max speed, seconds to cross the whole timeline (~0.6–1).
 * - CHASE_SLOW_RAMP_TICKS: ease-in covers this many tap-nudge/tick steps.
 * - CHASE_SLOW_RAMP_SEC: wall time to cover those ticks (keeps ramp feel tick-consistent).
 * - CHASE_SLOW_ACCEL_TIME_SEC / CHASE_CRUISE_ACCEL_TIME_SEC: peak-accel times for ramp vs cruise climb.
 * - CHASE_ACCEL_EASE_POWER: ease-in curve for accel (2=quadratic, 3=cubic, 4=quartic).
 * - CHASE_ACCEL_FLOOR: starting accel as a fraction of peak (keeps motion leaving rest).
 * - CHASE_BRAKE_MULT: braking accel as a multiple of peak accel (stop on target).
 * - CHASE_SETTLE_SPAN_FRAC: snap when within this fraction of the span (and nearly stopped).
 */
const CHASE_FULL_CROSS_SEC = 0.8;
/**
 * Grab-distance scaling for the slow initial ramp:
 * - Near grab (≈0 span): longer phase (NEAR_*) + slower accel than baseline.
 * - Far grab (≥ CHASE_GRAB_FAR_FRAC of span): ramp → 0s, rates = baseline (FAR_*).
 */
const CHASE_GRAB_FAR_FRAC = 1 / 3;
/** Near-grab slow ramp length (tick units) — “current” long feel. */
const CHASE_NEAR_RAMP_TICKS = 1.5;
const CHASE_NEAR_RAMP_SEC = 0.135;
/** Near-grab peak-accel time (larger = slower rate than baseline). */
const CHASE_NEAR_SLOW_ACCEL_TIME_SEC = 0.32;
/** Far-grab: ramp collapses; rates match the prior baseline. */
const CHASE_FAR_RAMP_TICKS = 0;
const CHASE_FAR_RAMP_SEC = 0;
const CHASE_FAR_SLOW_ACCEL_TIME_SEC = 0.135;
/**
 * After the slow ramp, time to close the remaining speed gap (cruiseVmax − slowVmax).
 * Larger = slower second-phase acceleration (velocity continues from ramp exit).
 */
const CHASE_CRUISE_ACCEL_TIME_SEC = 1.2;
const CHASE_ACCEL_EASE_POWER = 4;
const CHASE_ACCEL_FLOOR = 0.03;
const CHASE_BRAKE_MULT = 1.25;
const CHASE_SETTLE_SPAN_FRAC = 0.00035;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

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
  /** |pointer−handle|/span at scrub start — scales slow-ramp length & rate. */
  let chaseGrabSpanFrac = 0;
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
  // Fill stays in the track; handle is a sibling layer so it can stack above
  // hanging tick hashes without burying those hashes under the track paint.
  mainTrack.append(mainFill);
  const handleLayer = el("div", "slider-handle-layer");
  handleLayer.append(mainHandle);

  const tickRow = el("div", "slider-ticks");
  tickRow.classList.add("slider-ticks--above");

  /**
   * Edge labels stay centered on the timeline ends. Only if a label would
   * paint past the *page window* edge do we nudge it inward by a small buffer.
   */
  function layoutEdgeLabels() {
    const bufferPx = GAME_EDGE_LABEL_BUFFER_PX;
    const vv = window.visualViewport;
    const viewLeft = vv ? vv.offsetLeft : 0;
    const viewRight = vv ? vv.offsetLeft + vv.width : window.innerWidth;
    if (!(viewRight > viewLeft)) return;
    for (const t of tickRow.querySelectorAll(
      ".slider-tick.is-start, .slider-tick.is-end"
    )) {
      const lab = t.querySelector(".slider-tick-label");
      if (!(lab instanceof HTMLElement)) continue;
      lab.style.removeProperty("--label-nudge");
      const labRect = lab.getBoundingClientRect();
      if (t.classList.contains("is-start")) {
        if (labRect.left < viewLeft + bufferPx) {
          lab.style.setProperty(
            "--label-nudge",
            `${viewLeft + bufferPx - labRect.left}px`
          );
        }
      } else if (labRect.right > viewRight - bufferPx) {
        lab.style.setProperty(
          "--label-nudge",
          `${viewRight - bufferPx - labRect.right}px`
        );
      }
    }
  }

  function rebuildAxisMarks() {
    const trackWidthPx = Math.max(
      120,
      mainWrap.clientWidth || mainTrack.clientWidth || window.innerWidth || 360
    );
    const { marks } = buildTimelineAxisMarks({
      leftYa: leftYearsAgo,
      rightYa: 0,
      presentYear,
      trackWidthPx,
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
    const stepNow = Math.max(1e-12, stepAt(continuous));
    const cruiseVmax = Math.max(1e-9, span / CHASE_FULL_CROSS_SEC);
    // Near grab → long/slow ramp; far grab (≥1/3 span) → ramp≈0, baseline rates.
    const grabT = Math.min(
      1,
      Math.max(0, chaseGrabSpanFrac / CHASE_GRAB_FAR_FRAC)
    );
    const rampTicksRaw = lerp(
      CHASE_NEAR_RAMP_TICKS,
      CHASE_FAR_RAMP_TICKS,
      grabT
    );
    const rampSec = lerp(CHASE_NEAR_RAMP_SEC, CHASE_FAR_RAMP_SEC, grabT);
    const slowAccelTime = lerp(
      CHASE_NEAR_SLOW_ACCEL_TIME_SEC,
      CHASE_FAR_SLOW_ACCEL_TIME_SEC,
      grabT
    );
    const rampTicks = Math.max(0, rampTicksRaw);
    const skipSlowRamp = rampTicks < 0.05 || rampSec < 0.02;
    // Tick-local slow-ramp exit speed from the blended ramp window.
    const rampDist = Math.max(rampTicks, 1e-6) * stepNow;
    const slowVmax = skipSlowRamp
      ? 0
      : Math.max(
          stepNow / 0.2,
          rampDist / Math.max(0.05, rampSec)
        );
    const inSlowRamp =
      !skipSlowRamp && chaseAccelTicks < rampTicks - 1e-9;
    const vmax = inSlowRamp ? Math.min(cruiseVmax, slowVmax) : cruiseVmax;
    // Phase 1: ease up to slowVmax. Phase 2: keep exit speed and climb to cruise.
    const accelPeak = inSlowRamp
      ? slowVmax / Math.max(1e-3, slowAccelTime)
      : Math.max(0, cruiseVmax - (skipSlowRamp ? 0 : slowVmax)) /
        Math.max(1e-3, CHASE_CRUISE_ACCEL_TIME_SEC);
    const brake =
      (cruiseVmax / Math.max(1e-3, CHASE_CRUISE_ACCEL_TIME_SEC)) *
      CHASE_BRAKE_MULT;
    const settleEps = Math.max(span * CHASE_SETTLE_SPAN_FRAC, 1e-9);

    let pos = continuous;
    let vel = chaseVel;
    const err = target - pos;
    const dist = Math.abs(err);
    const dir = Math.sign(err);
    const velDir = Math.sign(vel);
    const sameDir = velDir === 0 || velDir === dir;
    const stopDist = (vel * vel) / (2 * Math.max(brake, 1e-12));

    if (dist <= settleEps && Math.abs(vel) < cruiseVmax * 0.02) {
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
        // Forward accel: ease-in over the slow ramp, then hold phase-2 rate.
        if (!chaseAccelArmed) {
          const speedFrac = Math.min(
            1,
            Math.abs(vel) / Math.max(slowVmax, 1e-9)
          );
          const inv =
            CHASE_ACCEL_EASE_POWER <= 0
              ? speedFrac
              : speedFrac ** (1 / CHASE_ACCEL_EASE_POWER);
          chaseAccelTicks = rampTicks * inv;
          chaseAccelArmed = true;
        }
        if (inSlowRamp) {
          const tNorm = Math.min(1, chaseAccelTicks / rampTicks);
          const shaped =
            CHASE_ACCEL_FLOOR +
            (1 - CHASE_ACCEL_FLOOR) *
              easeIn01(tNorm, CHASE_ACCEL_EASE_POWER);
          a = dir * accelPeak * shaped;
        } else {
          // Second stage: continue from ramp-exit velocity at the slower rate.
          a = dir * accelPeak;
        }
      } else {
        a = 0;
        vel = dir * vmax;
        if (!inSlowRamp) chaseAccelTicks = rampTicks;
        chaseAccelArmed = true;
      }

      vel += a * dt;
      if (sameDir && dist > stopDist && Math.abs(vel) > vmax) {
        vel = dir * vmax;
      }

      const next = pos + vel * dt;
      // Slow-ramp progress is strictly tick-space: years moved ÷ current tap-tick step.
      if (
        !skipSlowRamp &&
        chaseAccelArmed &&
        sameDir &&
        dist > stopDist
      ) {
        const ticksMoved = Math.abs(next - pos) / stepNow;
        chaseAccelTicks = Math.min(
          rampTicks,
          chaseAccelTicks + ticksMoved
        );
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
      // Scale slow ramp by how far the finger is from the handle at grab.
      const grabTarget = yearsAgoFromClientX(pointerX);
      chaseGrabSpanFrac = Math.min(
        1,
        Math.abs(grabTarget - continuous) / Math.max(1e-9, span)
      );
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
  const onResize = () => {
    refitDeepUnitOnResize();
    rebuildAxisMarks();
  };
  window.addEventListener("resize", onResize);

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
      window.removeEventListener("resize", onResize);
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
