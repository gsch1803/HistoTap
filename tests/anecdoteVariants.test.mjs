/**
 * Anecdote A/B variant listing + sticky assignment.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  assignAnecdoteVariant,
  listAnecdoteVariants,
  anecdoteExperimentKey,
} from "../src/anecdoteVariants.js";

describe("listAnecdoteVariants", () => {
  it("falls back to story as variant 'default'", () => {
    const list = listAnecdoteVariants({ story: "One tale." });
    assert.deepEqual(list, [{ id: "default", text: "One tale." }]);
  });

  it("prefers anecdotes[] when present (text or story field)", () => {
    const list = listAnecdoteVariants({
      story: "legacy ignored when anecdotes exist",
      anecdotes: [
        { id: "a", text: "Alpha" },
        { id: "b", story: "Beta" },
        { id: "a", text: "dup skipped" },
        { id: "", text: "no id" },
        { id: "c", text: "  " },
      ],
    });
    assert.deepEqual(list, [
      { id: "a", text: "Alpha" },
      { id: "b", text: "Beta" },
    ]);
  });
});

describe("assignAnecdoteVariant", () => {
  const item = {
    id: "evt-1",
    anecdoteExperiment: "evt-1-ab-v1",
    anecdotes: [
      { id: "control", text: "Control copy" },
      { id: "alt", text: "Alt copy" },
    ],
  };

  it("is sticky for the same player + experiment", () => {
    const a = assignAnecdoteVariant(item, { playerId: "p-fixed" });
    const b = assignAnecdoteVariant(item, { playerId: "p-fixed" });
    assert.equal(a.variantId, b.variantId);
    assert.equal(a.experiment, "evt-1-ab-v1");
    assert.ok(a.text === "Control copy" || a.text === "Alt copy");
  });

  it("honors stickyVariantId from play state even if hash would differ", () => {
    const first = assignAnecdoteVariant(item, { playerId: "p1" });
    const otherId = first.variantId === "control" ? "alt" : "control";
    const forced = assignAnecdoteVariant(item, {
      playerId: "p1",
      stickyVariantId: otherId,
    });
    assert.equal(forced.variantId, otherId);
    assert.equal(
      forced.text,
      otherId === "control" ? "Control copy" : "Alt copy"
    );
  });

  it("re-buckets when sticky id is gone from the pool", () => {
    const picked = assignAnecdoteVariant(item, {
      playerId: "p2",
      stickyVariantId: "retired-variant",
    });
    assert.ok(picked.variantId === "control" || picked.variantId === "alt");
  });

  it("defaults experiment key to item.id", () => {
    assert.equal(anecdoteExperimentKey({ id: "rome" }), "rome");
    assert.equal(
      anecdoteExperimentKey({ id: "rome", anecdoteExperiment: "rome-v2" }),
      "rome-v2"
    );
  });
});
