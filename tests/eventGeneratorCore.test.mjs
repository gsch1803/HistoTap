import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyRaterFeedbackToTastePack,
  distillFeedbackRules,
  mergeBlockedIntoLookup,
  normalizeKey,
  noveltyHit,
  buildSeenLookup,
  candidatesToRaterBatch,
} from "../scripts/lib/eventGeneratorCore.mjs";

describe("rater feedback distillation", () => {
  it("turns Bad event / Bad prompt notes into rules and Goods into exemplars", () => {
    const distilled = distillFeedbackRules([
      {
        choice: "bad_event",
        note: "too niche specialist battle",
        title: "Obscure skirmish",
      },
      {
        choice: "bad_prompt",
        note: "needs clearer significance cue",
        title: "Printing press",
      },
      {
        choice: "good",
        title: "Gutenberg movable type",
        prompt: "When did Gutenberg introduce movable type in Europe?",
      },
      { choice: "bad_event", note: "too niche specialist battle", title: "dupe" },
    ]);

    assert.equal(distilled.badEventRules.length, 1);
    assert.match(distilled.badEventRules[0], /Avoid events like this/i);
    assert.equal(distilled.badPromptRules.length, 1);
    assert.match(distilled.badPromptRules[0], /Prompt guidance/i);
    assert.deepEqual(distilled.goodTitles, ["Gutenberg movable type"]);
    assert.equal(distilled.goodPrompts.length, 1);
  });

  it("merges distilled rules into the taste pack without dumping raw notes", () => {
    const pack = applyRaterFeedbackToTastePack(
      {
        northStar: "impact",
        hardNo: ["old ban"],
        promptRules: ["old rule"],
        weakFraming: [],
        lockedPromptExemplars: [],
        exemplars: { great: ["Qin unify China"] },
      },
      [
        { choice: "bad_event", note: "skip celebrity trivia" },
        {
          choice: "good",
          title: "Roman Empire peak territorial control",
          prompt: "When did the Roman Empire reach its peak territorial control?",
        },
      ]
    );
    assert.ok(pack.hardNo.some((r) => /celebrity trivia/i.test(r)));
    assert.ok(pack.exemplars.great.includes("Roman Empire peak territorial control"));
    assert.ok(
      !JSON.stringify(pack).includes('"note":'),
      "raw note fields should not be dumped into the pack"
    );
  });
});

describe("vetted novelty blocking", () => {
  it("blocks by stable id and normalized title", () => {
    const lookup = buildSeenLookup({ events: [] });
    mergeBlockedIntoLookup(lookup, [
      { eventId: "gen_gutenberg", title: "Gutenberg movable type" },
    ]);
    assert.equal(
      noveltyHit({ id: "gen_gutenberg", title: "Something else" }, lookup).hit,
      true
    );
    assert.equal(
      noveltyHit(
        { id: "other", title: "Gutenberg  Movable   Type" },
        lookup
      ).hit,
      true
    );
    assert.equal(
      noveltyHit({ id: "fresh", title: "Qin unify China" }, lookup).hit,
      false
    );
    assert.equal(normalizeKey("Gutenberg  Movable   Type"), "gutenberg movable type");
  });
});

describe("candidatesToRaterBatch", () => {
  it("maps generator candidates into the phone batch shape", () => {
    const batch = candidatesToRaterBatch(
      [
        {
          id: "a",
          title: "T",
          era: "Ancient",
          prompt: "When?",
          year: { label: "1 CE" },
        },
      ],
      { generatorBatchId: "gen-test" }
    );
    assert.equal(batch.events.length, 1);
    assert.equal(batch.events[0].eventId, "a");
    assert.equal(batch.events[0].yearLabel, "1 CE");
    assert.match(batch.batchId, /event-prompt-rate/);
  });
});
