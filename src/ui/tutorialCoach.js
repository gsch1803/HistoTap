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

  const promptWrap = document.createElement("div");
  promptWrap.className = "tutorial-prompt-wrap";
  // Outline sits around the prompt without moving layout much.
  promptEl.classList.add("tutorial-prompt-target");
  const promptCallout = document.createElement("div");
  promptCallout.className = "tutorial-callout tutorial-callout--prompt";
  promptCallout.textContent =
    "Slide back in time to the date of this event";
  layer.append(promptCallout);

  const rippleHost = document.createElement("div");
  rippleHost.className = "tutorial-ripple-host";
  rippleHost.setAttribute("aria-hidden", "true");
  layer.append(rippleHost);

  const lockCallout = document.createElement("div");
  lockCallout.className = "tutorial-callout tutorial-callout--lock";
  lockCallout.hidden = true;
  lockCallout.textContent = "Lock your answer in when you are ready";
  layer.append(lockCallout);
  lockBtn.classList.add("tutorial-lock-target");

  let stopped = false;
  let rippleTimer = 0;
  let positionRaf = 0;

  function placePromptCallout() {
    const r = promptEl.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    promptCallout.style.left = `${Math.max(8, r.left - sr.left)}px`;
    promptCallout.style.width = `${Math.min(r.width, sr.width - 16)}px`;
    promptCallout.style.top = `${r.bottom - sr.top + 8}px`;
  }

  function placeRippleHost() {
    const handle = getHandleEl();
    if (!handle) return;
    const hr = handle.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    const size = Math.max(hr.width, hr.height);
    rippleHost.style.width = `${size}px`;
    rippleHost.style.height = `${size}px`;
    rippleHost.style.left = `${hr.left - sr.left + hr.width / 2}px`;
    rippleHost.style.top = `${hr.top - sr.top + hr.height / 2}px`;
  }

  function placeLockCallout() {
    const r = lockBtn.getBoundingClientRect();
    const sr = screen.getBoundingClientRect();
    lockCallout.style.left = "50%";
    lockCallout.style.width = `${Math.min(r.width + 24, sr.width - 24)}px`;
    lockCallout.style.top = `${r.top - sr.top - 12}px`;
    lockCallout.style.transform = "translate(-50%, -100%)";
  }

  function spawnRipple() {
    if (stopped) return;
    const ring = document.createElement("span");
    ring.className = "tutorial-ripple";
    rippleHost.append(ring);
    window.setTimeout(() => ring.remove(), 1100);
  }

  function tickPositions() {
    placePromptCallout();
    placeRippleHost();
    if (!lockCallout.hidden) placeLockCallout();
    positionRaf = requestAnimationFrame(tickPositions);
  }

  function stopRipplesAndShowLock() {
    if (stopped) return;
    stopped = true;
    window.clearInterval(rippleTimer);
    rippleHost.replaceChildren();
    rippleHost.hidden = true;
    promptCallout.hidden = true;
    promptEl.classList.remove("tutorial-prompt-target");
    lockCallout.hidden = false;
    placeLockCallout();
    onScrubStart?.();
  }

  placePromptCallout();
  placeRippleHost();
  spawnRipple();
  rippleTimer = window.setInterval(spawnRipple, 500);
  positionRaf = requestAnimationFrame(tickPositions);

  // First scrub interaction stops knob pulses and shows lock tip.
  const scrubRoot =
    screen.querySelector(".slider-main-wrap") ||
    screen.querySelector(".slider-host");
  const onPointerDown = () => stopRipplesAndShowLock();
  scrubRoot?.addEventListener("pointerdown", onPointerDown, { passive: true });

  return {
    destroy() {
      stopped = true;
      window.clearInterval(rippleTimer);
      cancelAnimationFrame(positionRaf);
      scrubRoot?.removeEventListener("pointerdown", onPointerDown);
      promptEl.classList.remove("tutorial-prompt-target");
      lockBtn.classList.remove("tutorial-lock-target");
      layer.remove();
    },
  };
}

/**
 * Reveal coach: scrolls away with the page.
 * @param {HTMLElement} screen
 * @param {HTMLElement} [anchorEl]  insert after this node (usually timeline)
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

  const onScroll = () => {
    const app = document.getElementById("app");
    const scrolled = app ? app.scrollTop : window.scrollY;
    if (scrolled > 72) {
      box.classList.add("is-faded");
    }
    const rect = box.getBoundingClientRect();
    if (rect.bottom < 40) {
      box.classList.add("is-gone");
    }
  };

  const app = document.getElementById("app");
  app?.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  return {
    destroy() {
      app?.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll);
      box.remove();
    },
  };
}
