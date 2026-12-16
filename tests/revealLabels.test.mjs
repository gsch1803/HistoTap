/**
 * Reveal focus labels: calendar through 17,999 BC; ya/kya from 18,000 BC.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { answerToYearsAgo } from "../src/dates.js";
import {
  compactRevealAnswerLabel,
  revealMetricKind,
  revealUsesCalendar,
  TODAY_GUESS_SNARK,
} from "../src/ui/answerReveal37.js";

const PRESENT = 2026;

describe("reveal calendar vs ya/kya threshold", () => {
  it("dog domestication (15kya ≈ 13k BC) uses calendar, not kya", () => {
    const answer = {
      amount: 15,
      unit: "kya",
      label: "~15,000 years ago",
    };
    const ya = answerToYearsAgo(answer, PRESENT);
    assert.equal(revealUsesCalendar(ya, PRESENT), true);
    assert.equal(revealMetricKind(answer, "", ya, PRESENT), "calendar");
    const label = compactRevealAnswerLabel(answer, ya, PRESENT);
    assert.match(label, /BC$/i);
    assert.ok(!/kya/i.test(label), `expected BC label, got ${label}`);
    // 15kya → nearest-thousand BC (~13,000BC), not 15kya / 12,975BC
    assert.match(label, /13,?000BC/i);
  });

  it("ages at/after 18,000 BC use ya/kya", () => {
    const ya18000 = PRESENT + 18_000 - 1;
    assert.equal(revealUsesCalendar(ya18000, PRESENT), false);
    assert.equal(revealUsesCalendar(ya18000 - 1, PRESENT), true); // 17,999 BC

    const answer = { amount: 25, unit: "kya", label: "~25kya" };
    const ya = answerToYearsAgo(answer, PRESENT);
    assert.equal(revealMetricKind(answer, "", ya, PRESENT), "kya");
    const label = compactRevealAnswerLabel(answer, ya, PRESENT);
    assert.match(label, /kya/i);
  });

  it("exposes the Today-guess snark copy", () => {
    assert.match(TODAY_GUESS_SNARK, /wouldn't be history yet/i);
  });

  it("keeps inclusive calendar ranges on the answer mark (30–33AD)", () => {
    const answer = {
      amount: 30,
      unit: "CE",
      minAmount: 30,
      maxAmount: 33,
      label: "30–33AD",
      range: {
        from: { amount: 30, unit: "CE" },
        to: { amount: 33, unit: "CE" },
      },
    };
    const ya = answerToYearsAgo(answer, PRESENT);
    const label = compactRevealAnswerLabel(answer, ya, PRESENT);
    assert.match(label, /30/);
    assert.match(label, /33/);
  });
});
