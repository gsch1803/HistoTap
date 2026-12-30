/**
 * Prompt vs year collision: shrink font until boxes clear.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  PROMPT_FIT_MIN_PX,
  fitPromptFontAwayFromYear,
  nextPromptFontPx,
  promptYearOverlapPx,
} from "../src/promptFit.js";

describe("promptYearOverlapPx", () => {
  it("is positive when prompt bottom crosses year top", () => {
    assert.ok(
      promptYearOverlapPx(
        { top: 100, bottom: 220 },
        { top: 200, bottom: 280 },
        4
      ) > 0
    );
  });

  it("is <= 0 when there is a clear gap", () => {
    assert.ok(
      promptYearOverlapPx(
        { top: 100, bottom: 160 },
        { top: 200, bottom: 280 },
        4
      ) <= 0
    );
  });
});

describe("fitPromptFontAwayFromYear", () => {
  it("steps down until overlap clears, stopping at the minimum", () => {
    // Simulate: each 1px shrink reduces overlap by 3px (line wrap collapse).
    // 12px of overlap at 24px → clears by ~20px, still above PROMPT_FIT_MIN_PX.
    const overlapAt24 = 12;
    const result = fitPromptFontAwayFromYear(24, (px) => {
      const shrink = 24 - px;
      return overlapAt24 - shrink * 3;
    });
    assert.equal(result.cleared, true);
    assert.ok(result.fontPx < 24);
    assert.ok(result.fontPx >= PROMPT_FIT_MIN_PX);
    assert.ok(result.steps > 0);
  });

  it("stops at min size even if still overlapping", () => {
    const result = fitPromptFontAwayFromYear(18, () => 40, {
      minPx: PROMPT_FIT_MIN_PX,
    });
    assert.equal(result.fontPx, PROMPT_FIT_MIN_PX);
    assert.equal(result.cleared, false);
  });

  it("nextPromptFontPx floors at the minimum", () => {
    assert.equal(nextPromptFontPx(PROMPT_FIT_MIN_PX), PROMPT_FIT_MIN_PX);
    assert.equal(nextPromptFontPx(PROMPT_FIT_MIN_PX + 1), PROMPT_FIT_MIN_PX);
  });
});

describe("playRound25 prompt fit wiring", () => {
  it("measures bounding boxes and shrinks on resize", () => {
    const src = readFileSync(
      new URL("../src/ui/playRound25.js", import.meta.url),
      "utf8"
    );
    assert.match(src, /fitPromptFontAwayFromYear/);
    assert.match(src, /getBoundingClientRect/);
    assert.match(src, /ResizeObserver/);
    assert.match(src, /PROMPT_FIT_MIN_PX/);
    assert.match(src, /categoryLabelForItem\(item\)/);
    // Extreme prompts: clip at min size rather than cover the year.
    assert.match(src, /maxHeight/);
    assert.match(src, /overflow/);
    // First paint waits for fit so start→round does not flash a huge prompt.
    assert.match(src, /visibility\s*=\s*["']hidden["']/);
    assert.match(src, /allowGrow/);
    // No forced white backgrounds for dark-mode readability.
    assert.ok(!/background:\s*#fff/i.test(src));
    assert.ok(!/background:\s*white/i.test(src));
  });
});

describe("reveal timeline wheel scroll", () => {
  it("forwards wheel deltas from the display-only bar to .screen-reveal", () => {
    const src = readFileSync(
      new URL("../src/ui/answerReveal37.js", import.meta.url),
      "utf8"
    );
    assert.match(src, /scrollRevealFromWheel|scrollTop \+= ev\.deltaY/);
    assert.match(src, /addEventListener\(\s*["']wheel["']/);
  });
});
