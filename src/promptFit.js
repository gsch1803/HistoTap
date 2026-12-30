/**
 * Prompt vs year-label collision helpers (pure; DOM wiring lives in playRound25).
 */

/** Smallest readable prompt size on phones (px). */
export const PROMPT_FIT_MIN_PX = 15;

/** Stop when boxes are at least this far apart (px). */
export const PROMPT_FIT_GAP_PX = 4;

/** Font shrink step (px) when overlapping. */
export const PROMPT_FIT_STEP_PX = 1;

/**
 * Vertical overlap (or intrusion) of prompt bottom into year top.
 * Positive = overlapping / too close; <= 0 means clear with optional gap.
 * @param {{ top: number, bottom: number } | null | undefined} promptBox
 * @param {{ top: number, bottom: number } | null | undefined} yearBox
 * @param {number} [gapPx]
 * @returns {number}
 */
export function promptYearOverlapPx(promptBox, yearBox, gapPx = PROMPT_FIT_GAP_PX) {
  if (!promptBox || !yearBox) return 0;
  // How far the prompt extends past (yearTop - gap).
  return promptBox.bottom - (yearBox.top - gapPx);
}

/**
 * Next font size after one shrink step, floored at minPx.
 * @param {number} currentPx
 * @param {{ minPx?: number, stepPx?: number }} [opts]
 * @returns {number}
 */
export function nextPromptFontPx(currentPx, opts = {}) {
  const minPx = opts.minPx ?? PROMPT_FIT_MIN_PX;
  const stepPx = opts.stepPx ?? PROMPT_FIT_STEP_PX;
  const cur = Number(currentPx);
  if (!Number.isFinite(cur) || cur <= minPx) return minPx;
  return Math.max(minPx, cur - stepPx);
}

/**
 * Walk font sizes down until overlap clears (or min reached).
 * `measure` returns current overlap px for the applied size.
 * @param {number} startPx
 * @param {(px: number) => number} measureOverlap
 * @param {{ minPx?: number, stepPx?: number, maxSteps?: number }} [opts]
 * @returns {{ fontPx: number, cleared: boolean, steps: number }}
 */
export function fitPromptFontAwayFromYear(startPx, measureOverlap, opts = {}) {
  const minPx = opts.minPx ?? PROMPT_FIT_MIN_PX;
  const stepPx = opts.stepPx ?? PROMPT_FIT_STEP_PX;
  const maxSteps = opts.maxSteps ?? 48;
  let fontPx = Number(startPx);
  if (!Number.isFinite(fontPx)) fontPx = minPx;
  fontPx = Math.max(minPx, fontPx);

  let steps = 0;
  let overlap = measureOverlap(fontPx);
  while (overlap > 0 && fontPx > minPx && steps < maxSteps) {
    fontPx = nextPromptFontPx(fontPx, { minPx, stepPx });
    overlap = measureOverlap(fontPx);
    steps += 1;
  }
  return { fontPx, cleared: overlap <= 0, steps };
}
