/**
 * First-play tutorial coachmarks: prompt box, knob ripples, lock-in tip,
 * reveal scroll tip.
 */

/**
 * @param {HTMLElement} screen
 * @param {{
 *   promptEl: HTMLElement,
 *   lockBtn: HTMLElement,
 *   getHandleEl: () => HTMLElement | null,
 *   onScrubStart?: () => void,
 * }} opts
 */
export function attachRoundTutorialCoach(screen, opts) {
  const { promptEl, lockBtn, getHandleEl, onScrubStart } = opts;
  const layer = document.createElement("div");
  layer.className = "tutorial-layer";
  layer.setAttribute("aria-live", "polite");
  screen.append(layer);

  // Tight red frame around the prompt glyphs (not the full-width block).
  const promptOutline = document.createElement("div");
  promptOutline.className = "tutorial-prompt-outline";
  promptOutline.setAttribute("aria-hidden", "true");
  layer.append(promptOutline);

  const promptCallout = document.createElement("div");
  promptCallout.className = "tutorial-callout tutorial-callout--prompt";
  promptCallout.textContent =
    "Slide back in time to the date of this event";
  layer.append(promptCallout);

  const knobRippleHost = document.createElement("div");
  knobRippleHost.className = "tutorial-ripple-host tutorial-ripple-host--knob";
  knobRippleHost.setAttribute("aria-hidden", "true");
  layer.append(knobRippleHost);

  const lockCallout = document.createElement("div");
  lockCallout.className = "tutorial-callout tutorial-callout--lock";
  lockCallout.hidden = true;
  lockCallout.textContent = "Lock your answer in when you are ready";
  layer.append(lockCallout);

  const lockRippleHost = document.createElement("div");
  lockRippleHost.className = "tutorial-ripple-host tutorial-ripple-host--lock";
  lockRippleHost.setAttribute("aria-hidden", "true");
  lockRippleHost.hidden = true;
  layer.append(lockRippleHost);

  let phase = "knob"; // knob → lock → done
  let rippleTimer = 0;
  let positionRaf = 0;

  /** Union of visible text rects for a tight horizontal fit. */
  function textBounds(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter(
      (r) => r.width > 0 && r.height > 0
    );
    range.detach?.();
    if (!rects.length) return el.getBoundingClientRect();
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const r of rects) {
      left = Math.min(left, r.left);
      top = Math.min(top, r.top);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function placePromptChrome() {
    const r = textBounds(promptEl);
    const sr = screen.getBoundingClientRect();
    const padX = 6;
    const padY = 4;
    const left = Math.max(6, r.left - sr.left - padX);
    const top = Math.max(4, r.top - sr.top - padY);
    const right = Math.min(sr.width - 6, r.right - sr.left + padX);
    const bottom = r.bottom - sr.top + padY;
    const width = Math.max(24, right - left);
    const height = Math.max(18, bottom - top);

    promptOutline.style.left = `${left}px`;
    promptOutline.style.top = `${top}px`;
    promptOutline.style.width = `${width}px`;
    promptOutline.style.height = `${height}px`;

    const calloutLeft = Math.max(8, left);
    const calloutWidth = Math.min(width, sr.width - calloutLeft - 8);
    promptCallout.style.left = `${calloutLeft}px`;
    promptCallout.style.width = `${calloutWidth}px`;
    promptCallout.style.top = `${bottom + 6}px`;
    promptCallout.style.transform = "";
  }

  function placeRippleHost(host, target) {
    if (!target || host.hidden) return;
    const hr = target.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    const size = Math.max(hr.width, hr.height);
    host.style.width = `${size}px`;
    host.style.height = `${size}px`;
    host.style.left = `${hr.left - sr.left + hr.width / 2}px`;
    host.style.top = `${hr.top - sr.top + hr.height / 2}px`;
  }

  function placeLockCallout() {
    const live =
      screen.querySelector(".slider-live") ||
      screen.querySelector(".slider-main-wrap");
    if (!live) return;
    const r = live.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    const width = Math.min(16.5 * 16, sr.width - 28);
    // Sit above the year readout so it clears the timeline more.
    lockCallout.style.left = "50%";
    lockCallout.style.width = `${width}px`;
    lockCallout.style.top = `${r.top - sr.top - 6}px`;
    lockCallout.style.transform = "translate(-50%, -100%)";
  }

  function spawnRipple(host) {
    if (phase === "done" || host.hidden) return;
    const ring = document.createElement("span");
    ring.className = "tutorial-ripple";
    if (host.classList.contains("tutorial-ripple-host--lock")) {
      ring.classList.add("tutorial-ripple--lock");
    }
    host.append(ring);
    window.setTimeout(() => ring.remove(), 1100);
  }

  function tickPositions() {
    if (phase === "knob") {
      placePromptChrome();
      placeRippleHost(knobRippleHost, getHandleEl());
    } else if (phase === "lock") {
      placeLockCallout();
      placeRippleHost(lockRippleHost, lockBtn);
    }
    positionRaf = requestAnimationFrame(tickPositions);
  }

  function stopKnobAndShowLock() {
    if (phase !== "knob") return;
    phase = "lock";
    window.clearInterval(rippleTimer);
    knobRippleHost.replaceChildren();
    knobRippleHost.hidden = true;
    promptCallout.hidden = true;
    promptOutline.hidden = true;

    lockCallout.hidden = false;
    lockRippleHost.hidden = false;
    placeLockCallout();
    placeRippleHost(lockRippleHost, lockBtn);
    spawnRipple(lockRippleHost);
    rippleTimer = window.setInterval(() => spawnRipple(lockRippleHost), 1000);
    onScrubStart?.();
  }

  placePromptChrome();
  placeRippleHost(knobRippleHost, getHandleEl());
  spawnRipple(knobRippleHost);
  rippleTimer = window.setInterval(() => spawnRipple(knobRippleHost), 1000);
  positionRaf = requestAnimationFrame(tickPositions);

  // First scrub interaction stops knob pulses and shows lock tip + lock ripples.
  const scrubRoot =
    screen.querySelector(".slider-main-wrap") ||
    screen.querySelector(".slider-host");
  const onPointerDown = () => stopKnobAndShowLock();
  scrubRoot?.addEventListener("pointerdown", onPointerDown, { passive: true });

  return {
    destroy() {
      phase = "done";
      window.clearInterval(rippleTimer);
      cancelAnimationFrame(positionRaf);
      scrubRoot?.removeEventListener("pointerdown", onPointerDown);
      layer.remove();
    },
  };
}

/**
 * Reveal coach: scrolls away with the page.
 * @param {HTMLElement} screen
 * @param {HTMLElement} [anchorEl]  insert after this node; omit to append now
 *   (call before appending the zoom timeline so the tip sits above it)
 */
export function attachRevealTutorialCoach(screen, anchorEl) {
  const wrap = document.createElement("div");
  wrap.className = "tutorial-reveal-coach-wrap";

  const box = document.createElement("div");
  box.className = "tutorial-reveal-coach";
  box.innerHTML =
    `<p class="tutorial-reveal-coach__title">GOOD JOB!</p>` +
    `<p class="tutorial-reveal-coach__body">Scroll to learn about this event and move to the next one.</p>`;

  const arrow = document.createElement("span");
  arrow.className = "tutorial-reveal-coach__arrow";
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "↓";

  wrap.append(box, arrow);

  if (anchorEl?.parentNode) {
    anchorEl.insertAdjacentElement("afterend", wrap);
  } else {
    screen.append(wrap);
  }

  const scrollRoots = new Set();
  const app = document.getElementById("app");
  if (app) scrollRoots.add(app);
  scrollRoots.add(screen);
  scrollRoots.add(window);

  const onScroll = () => {
    const rect = box.getBoundingClientRect();
    // Skip until laid out — zero rect would falsely hide the coach.
    if (!(rect.height > 0) || !(rect.width > 0)) return;

    let scrolled = 0;
    if (app) scrolled = Math.max(scrolled, app.scrollTop || 0);
    scrolled = Math.max(scrolled, screen.scrollTop || 0);
    if (typeof window.scrollY === "number") {
      scrolled = Math.max(scrolled, window.scrollY);
    }

    if (scrolled > 72) {
      wrap.classList.add("is-faded");
    }
    if (rect.bottom < 40 && scrolled > 8) {
      wrap.classList.add("is-gone");
    }
  };

  for (const root of scrollRoots) {
    root.addEventListener("scroll", onScroll, { passive: true });
  }
  // After layout, not before — avoids zero-rect false hide.
  requestAnimationFrame(() => requestAnimationFrame(onScroll));

  return {
    destroy() {
      for (const root of scrollRoots) {
        root.removeEventListener("scroll", onScroll);
      }
      wrap.remove();
    },
  };
}
