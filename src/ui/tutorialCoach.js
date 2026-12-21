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

  // Fixed to the viewport (not the transformed .screen) so pulses sit above
  // the slider and match the real Lock-in button rectangle.
  const lockRippleHost = document.createElement("div");
  lockRippleHost.className =
    "tutorial-ripple-host tutorial-ripple-host--lock tutorial-ripple-host--fixed";
  lockRippleHost.setAttribute("aria-hidden", "true");
  lockRippleHost.hidden = true;
  document.body.append(lockRippleHost);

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
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  }

  function placePromptChrome() {
    const r = textBounds(promptEl);
    const sr = screen.getBoundingClientRect();
    // Chromium text rects run tighter against glyph ink; give the red frame
    // more air so the border/pulse never clips the prompt.
    const isChromium =
      document.documentElement.dataset.browser === "chromium";
    const padX = isChromium ? 11 : 6;
    const padY = isChromium ? 9 : 4;
    const edgeX = isChromium ? 8 : 6;
    const edgeY = isChromium ? 6 : 4;
    const left = Math.max(edgeX, r.left - sr.left - padX);
    const top = Math.max(edgeY, r.top - sr.top - padY);
    const right = Math.min(sr.width - edgeX, r.right - sr.left + padX);
    const bottom = r.bottom - sr.top + padY;
    const width = Math.max(24, right - left);
    const height = Math.max(18, bottom - top);

    promptOutline.style.left = `${left}px`;
    promptOutline.style.top = `${top}px`;
    promptOutline.style.width = `${width}px`;
    promptOutline.style.height = `${height}px`;

    // Snug to copy: size to content, center under the prompt text.
    // Desktop: drop further so tips clear multi-line prompts on short windows.
    const desktop =
      typeof window !== "undefined" &&
      window.matchMedia?.("(min-width: 640px)")?.matches;
    const center = left + width / 2;
    promptCallout.style.left = `${center}px`;
    promptCallout.style.width = "max-content";
    promptCallout.style.maxWidth = `${Math.min(width + 8, sr.width - 24)}px`;
    promptCallout.style.top = `${bottom + (desktop ? 16 : 6)}px`;
    promptCallout.style.transform = "translateX(-50%)";
  }

  function placeKnobRippleHost() {
    const handle = getHandleEl();
    if (!handle) return;
    const hr = handle.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    const size = Math.max(hr.width, hr.height);
    knobRippleHost.style.width = `${size}px`;
    knobRippleHost.style.height = `${size}px`;
    knobRippleHost.style.left = `${hr.left - sr.left + hr.width / 2}px`;
    knobRippleHost.style.top = `${hr.top - sr.top + hr.height / 2}px`;
  }

  function placeLockRippleHost() {
    if (lockRippleHost.hidden) return;
    const hr = lockBtn.getBoundingClientRect();
    lockRippleHost.style.width = `${hr.width}px`;
    lockRippleHost.style.height = `${hr.height}px`;
    lockRippleHost.style.left = `${hr.left + hr.width / 2}px`;
    lockRippleHost.style.top = `${hr.top + hr.height / 2}px`;
    const radius = getComputedStyle(lockBtn).borderRadius || "4px";
    lockRippleHost.style.setProperty("--tutorial-lock-radius", radius);
  }

  function placeLockCallout() {
    const live =
      screen.querySelector(".slider-live") ||
      screen.querySelector(".slider-main-wrap");
    if (!live) return;
    const r = live.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    // Desktop: nest closer to the year (lower on the page) so the tip never
    // climbs into the prompt on short laptop viewports.
    const desktop =
      typeof window !== "undefined" &&
      window.matchMedia?.("(min-width: 640px)")?.matches;
    const gap = desktop ? 4 : 6;
    lockCallout.style.left = "50%";
    lockCallout.style.width = "max-content";
    lockCallout.style.maxWidth = `${Math.min(sr.width - 28, 18 * 16)}px`;
    lockCallout.style.top = `${r.top - sr.top - gap}px`;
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
      placeKnobRippleHost();
    } else if (phase === "lock") {
      placeLockCallout();
      placeLockRippleHost();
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
    placeLockRippleHost();
    spawnRipple(lockRippleHost);
    rippleTimer = window.setInterval(() => spawnRipple(lockRippleHost), 1000);
    onScrubStart?.();
  }

  placePromptChrome();
  placeKnobRippleHost();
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
      lockRippleHost.remove();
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
