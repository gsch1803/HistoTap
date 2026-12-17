/**
 * Share-copy text: animal + tile per round; no animal on the total line.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { GAME_NAME, GAME_URL, SCORE_MAX_TOTAL } from "../src/config.js";
import { buildShareText } from "../src/ui/results9.js";

describe("buildShareText", () => {
  const items = [
    { difficulty: "easy", emoji: "✝️", event: "A" },
    { difficulty: "medium", emoji: "🏛️", event: "B" },
    { difficulty: "hard", emoji: "🥊", event: "C" },
  ];
  const guesses = [
    { baseScore: 100, multiplier: 1 },
    { baseScore: 85, multiplier: 2 },
    { baseScore: 9, multiplier: 3 },
  ];
  const total = 100 + 170 + 27;

  it("puts numbers-only total, then animal+tile round lines", () => {
    const text = buildShareText(42, total, items, guesses);
    const lines = text.split("\n");
    assert.equal(lines[0], `${GAME_NAME} #42 \u00b7 ${total}/${SCORE_MAX_TOTAL}`);
    assert.equal(lines[1], "🦖🟩 100");
    assert.equal(lines[2], "🦬🟩 85 (×2)");
    assert.equal(lines[3], "🥚🟥 9 (×3)");
    assert.equal(lines[4], GAME_URL);
  });

  it("omits topic emojis and a total-line animal", () => {
    const text = buildShareText(42, total, items, guesses);
    assert.equal(text.includes("✝️"), false);
    assert.equal(text.includes("🏛️"), false);
    assert.equal(text.includes("🥊"), false);
    // Total line has no animal face before the score.
    assert.match(text.split("\n")[0], new RegExp(`^${GAME_NAME} #42 · \\d+/${SCORE_MAX_TOTAL}$`));
  });
});
