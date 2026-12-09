import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  applyEventOverride,
  mergeEventOverrides,
  mergeSchedule,
} from "../src/overrides.js";

describe("content overrides", () => {
  it("patches prompt, story, and image without dropping other fields", () => {
    const base = {
      id: "rome-founding",
      event: "Old prompt",
      story: "Old story",
      emoji: "📜",
      era: "ancient_late",
      image: { src: "media/events/rome-founding.jpg", alt: "a", credit: "c" },
    };
    const next = applyEventOverride(base, {
      event: "New prompt",
      story: "New anecdote with concrete detail.",
      image: { src: "media/events/custom/rome.jpg", credit: "Me" },
    });
    assert.equal(next.id, "rome-founding");
    assert.equal(next.event, "New prompt");
    assert.equal(next.story, "New anecdote with concrete detail.");
    assert.equal(next.emoji, "📜");
    assert.equal(next.image.src, "media/events/custom/rome.jpg");
    assert.equal(next.image.alt, "a");
    assert.equal(next.image.credit, "Me");
  });

  it("merges a map of overrides onto the pool", () => {
    const map = new Map([
      ["a", { id: "a", event: "A" }],
      ["b", { id: "b", event: "B" }],
    ]);
    const merged = mergeEventOverrides(map, { b: { event: "B2" } });
    assert.equal(merged.get("a").event, "A");
    assert.equal(merged.get("b").event, "B2");
  });

  it("merges schedule slots for future puzzle numbers", () => {
    const schedule = { 1: ["a", "b", "c", "d", "e"] };
    const next = mergeSchedule(schedule, {
      99: ["x", "y", "z", "u", "v"],
    });
    assert.deepEqual(next["1"], schedule["1"]);
    assert.deepEqual(next["99"], ["x", "y", "z", "u", "v"]);
  });
});
