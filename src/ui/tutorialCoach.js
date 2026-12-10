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

  promptEl.classList.add("tutorial-prompt-target");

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

  function placePromptCallout() {
    const r = promptEl.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    const left = Math.max(8, r.left - sr.left);
    const width = Math.min(r.width, sr.width - left - 8);
    promptCallout.style.left = `${left}px`;
    promptCallout.style.width = `${width}px`;
    promptCallout.style.top = `${r.bottom - sr.top + 6}px`;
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
    const width = Math.min(r.width, sr.width - 24);
    lockCallout.style.left = "50%";
    lockCallout.style.width = `${width}px`;
    lockCallout.style.top = `${r.bottom - sr.top + 6}px`;
    lockCallout.style.transform = "translateX(-50%)";
  }

  function spawnRipple(host) {
    if (phase === "done" || host.hidden) return;
    const ring = document.createElement("span");
    ring.className = "tutorial-ripple";
    host.append(ring);
    window.setTimeout(() => ring.remove(), 1100);
  }

  function tickPositions() {
    if (phase === "knob") {
      placePromptCallout();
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
    promptEl.classList.remove("tutorial-prompt-target");

    lockCallout.hidden = false;
    lockRippleHost.hidden = false;
    placeLockCallout();
    placeRippleHost(lockRippleHost, lockBtn);
    spawnRipple(lockRippleHost);
    rippleTimer = window.setInterval(() => spawnRipple(lockRippleHost), 1000);
    onScrubStart?.();
  }

  placePromptCallout();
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
      promptEl.classList.remove("tutorial-prompt-target");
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
  const box = document.createElement("div");
  box.className = "tutorial-reveal-coach";
  box.innerHTML =
    `<p class="tutorial-reveal-coach__title">GOOD JOB!</p>` +
    `<p class="tutorial-reveal-coach__body">Scroll to learn about this event and move to the next one.</p>` +
    `<span class="tutorial-reveal-coach__arrow" aria-hidden="true">↓</span>`;

  if (anchorEl?.parentNode) {
    anchorEl.insertAdjacentElement("afterend", box);
  } else {
    screen.append(box);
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
      box.classList.add("is-faded");
    }
    if (rect.bottom < 40 && scrolled > 8) {
      box.classList.add("is-gone");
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
      box.remove();
    },
  };
}
