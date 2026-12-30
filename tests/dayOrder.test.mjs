/**
 * In-game day order: easy, easy, medium, hard, hard.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DIFFICULTY_PATTERN } from "../src/config.js";
import {
  matchesDifficultyPattern,
  orderItemsByDifficultyPattern,
} from "../src/dayOrder.js";
import {
  PLAY_DIFFICULTY_PATTERN,
  orderDaySlotsByDifficultyPattern,
  orderItemsByDifficultyPattern as orderWorker,
} from "../worker/promptQueueCore.js";

describe("orderItemsByDifficultyPattern", () => {
  it("matches the shared easy/easy/medium/hard/hard pattern", () => {
    assert.deepEqual([...DIFFICULTY_PATTERN], [...PLAY_DIFFICULTY_PATTERN]);
  });

  it("reorders era-slot packing into play order and keeps assigned slots", () => {
    // Typical bank pack: DT hard, PH hard, AN medium, MR easy, MR easy
    const packed = [
      { id: "dt", difficulty: "hard", era: "deep_time" },
      { id: "ph", difficulty: "hard", era: "prehistory" },
      { id: "an", difficulty: "medium", era: "ancient" },
      { id: "mr1", difficulty: "easy", era: "more_recent" },
      { id: "mr2", difficulty: "easy", era: "more_recent" },
    ];
    const ordered = orderItemsByDifficultyPattern(packed);
    assert.deepEqual(
      ordered.map((x) => x.difficulty),
      ["easy", "easy", "medium", "hard", "hard"]
    );
    assert.deepEqual(
      ordered.map((x) => x.id),
      ["mr1", "mr2", "an", "dt", "ph"]
    );
    assert.ok(matchesDifficultyPattern(ordered));
  });

  it("keeps a multi-diff card in its assignedDifficulty slot", () => {
    const packed = [
      { id: "flex", assignedDifficulty: "medium", difficulty: "medium" },
      { id: "e1", difficulty: "easy" },
      { id: "e2", difficulty: "easy" },
      { id: "h1", difficulty: "hard" },
      { id: "h2", difficulty: "hard" },
    ];
    const ordered = orderItemsByDifficultyPattern(packed);
    assert.equal(ordered[2].id, "flex");
    assert.equal(ordered[2].assignedDifficulty, "medium");
  });

  it("worker helper matches client reorder", () => {
    const items = [
      { id: "a", difficulty: "hard" },
      { id: "b", difficulty: "easy" },
      { id: "c", difficulty: "medium" },
      { id: "d", difficulty: "hard" },
      { id: "e", difficulty: "easy" },
    ];
    assert.deepEqual(
      orderItemsByDifficultyPattern(items).map((x) => x.id),
      orderWorker(items).map((x) => x.id)
    );
  });
});

describe("orderDaySlotsByDifficultyPattern", () => {
  it("reorders parallel day arrays together", () => {
    const day = {
      eventIds: ["dt", "ph", "an", "mr1", "mr2"],
      difficulties: ["hard", "hard", "medium", "easy", "easy"],
      eras: [
        "deep_time",
        "prehistory",
        "ancient",
        "more_recent",
        "more_recent",
      ],
      titles: ["DT", "PH", "AN", "MR1", "MR2"],
    };
    const ordered = orderDaySlotsByDifficultyPattern(day);
    assert.deepEqual(ordered.difficulties, [
      "easy",
      "easy",
      "medium",
      "hard",
      "hard",
    ]);
    assert.deepEqual(ordered.eventIds, ["mr1", "mr2", "an", "dt", "ph"]);
    assert.deepEqual(ordered.eras[2], "ancient");
    assert.deepEqual(ordered.titles[0], "MR1");
  });
});
