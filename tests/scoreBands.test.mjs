/**
 * Answer-age scoring band table + spline/asymptote behavior.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  SCORE_BAND_MAX_YA,
  SCORE_BAND_SEED,
  SCORE_BANDS,
  scoreBandForAnswerYearsAgo,
} from "../src/scoreBands.js";
import {
  scoreAbsoluteError,
  scoreGuess,
  scaleForContext,
} from "../src/scoring.js";
import { answerToYearsAgo } from "../src/dates.js";

const PRESENT = 2026;

describe("SCORE_BAND_SEED table", () => {
  it("starts with the post-1700 key points 10 / 50 / 150", () => {
    const b = SCORE_BAND_SEED[0];
    assert.equal(b.id, "post_1700");
    assert.equal(b.err90, 10);
    assert.equal(b.err70, 50);
    assert.equal(b.err20, 150);
  });

  it("includes the authored historical bands", () => {
    const ids = SCORE_BAND_SEED.map((b) => b.id);
    assert.ok(ids.includes("ce_1400_1700"));
    assert.ok(ids.includes("bce1_ce1400"));
    assert.ok(ids.includes("bce_3000_1"));
    assert.ok(ids.includes("bce_6000_3000"));
    assert.ok(ids.includes("bce_12000_6000"));
    assert.ok(ids.includes("kya_480_240"));
  });

  it("generates deep doublings out to ~15 bya", () => {
    const last = SCORE_BANDS[SCORE_BANDS.length - 1];
    assert.ok(last.maxYa == null || true);
    const older = last.older?.value ?? last.maxYa;
    assert.ok(
      older >= SCORE_BAND_MAX_YA,
      `oldest band should reach ${SCORE_BAND_MAX_YA}, got ${older}`
    );
    // First doubling after 480kya should double the key points.
    const doubled = SCORE_BANDS.find((b) => b.id.startsWith("deep_1_"));
    assert.ok(doubled);
    assert.equal(doubled.err90, 80_000);
    assert.equal(doubled.err70, 200_000);
    assert.equal(doubled.err20, 440_000);
  });
});

describe("scoreBandForAnswerYearsAgo", () => {
  it("maps a 1969 CE answer into post_1700", () => {
    const ya = answerToYearsAgo({ amount: 1969, unit: "CE" }, PRESENT);
    const band = scoreBandForAnswerYearsAgo(ya, PRESENT);
    assert.equal(band.id, "post_1700");
  });

  it("maps 1500 CE into ce_1400_1700", () => {
    const ya = answerToYearsAgo({ amount: 1500, unit: "CE" }, PRESENT);
    const band = scoreBandForAnswerYearsAgo(ya, PRESENT);
    assert.equal(band.id, "ce_1400_1700");
    assert.deepEqual(
      [band.err90, band.err70, band.err20],
      [10, 100, 200]
    );
  });

  it("maps Rome 753 BCE into bce_3000_1", () => {
    const ya = answerToYearsAgo({ amount: 753, unit: "BCE" }, PRESENT);
    const band = scoreBandForAnswerYearsAgo(ya, PRESENT);
    assert.equal(band.id, "bce_3000_1");
    assert.deepEqual(
      [band.err90, band.err70, band.err20],
      [30, 200, 1000]
    );
  });

  it("maps 66 mya into a deep generated band", () => {
    const band = scoreBandForAnswerYearsAgo(66e6, PRESENT);
    assert.ok(band.id.startsWith("deep_") || band.maxYa > 60e6);
    assert.ok(band.err90 > 40_000);
  });
});

describe("scoreGuess band anchors", () => {
  it("post-1700: exact / 10y / 50y / 150y → 100 / 90 / 70 / 20", () => {
    const answer = answerToYearsAgo({ amount: 1969, unit: "CE" }, PRESENT);
    const ctx = { presentYear: PRESENT, answerYearsAgo: answer };
    assert.equal(scoreGuess(answer, answer, ctx), 100);
    assert.equal(scoreGuess(answer + 10, answer, ctx), 90);
    assert.equal(scoreGuess(answer + 50, answer, ctx), 70);
    assert.equal(scoreGuess(answer + 150, answer, ctx), 20);
  });

  it("1400–1700 band uses 10 / 100 / 200", () => {
    const answer = answerToYearsAgo({ amount: 1500, unit: "CE" }, PRESENT);
    const ctx = { presentYear: PRESENT };
    assert.equal(scoreGuess(answer + 10, answer, ctx), 90);
    assert.equal(scoreGuess(answer + 100, answer, ctx), 70);
    assert.equal(scoreGuess(answer + 200, answer, ctx), 20);
  });

  it("1 BCE–1400 CE band uses 20 / 150 / 600", () => {
    const answer = answerToYearsAgo({ amount: 800, unit: "CE" }, PRESENT);
    const ctx = { presentYear: PRESENT };
    assert.equal(scoreGuess(answer + 20, answer, ctx), 90);
    assert.equal(scoreGuess(answer + 150, answer, ctx), 70);
    assert.equal(scoreGuess(answer + 600, answer, ctx), 20);
  });

  it("3000 BCE–1 BCE band uses 30 / 200 / 1000", () => {
    const answer = answerToYearsAgo({ amount: 753, unit: "BCE" }, PRESENT);
    const ctx = { presentYear: PRESENT };
    assert.equal(scoreGuess(answer + 30, answer, ctx), 90);
    assert.equal(scoreGuess(answer + 200, answer, ctx), 70);
    assert.equal(scoreGuess(answer + 1000, answer, ctx), 20);
  });

  it("is monotone nonincreasing in error", () => {
    const answer = answerToYearsAgo({ amount: 1969, unit: "CE" }, PRESENT);
    const ctx = { presentYear: PRESENT, span: 500, leftYearsAgo: 500, step: 1 };
    let prev = 100;
    for (const err of [1, 5, 10, 25, 50, 100, 150, 200, 400]) {
      const s = scoreGuess(answer + err, answer, ctx);
      assert.ok(s <= prev, `score at ${err}y (${s}) > prior ${prev}`);
      prev = s;
    }
  });
});

describe("furthest-edge asymptote", () => {
  it("scores 0 only at the furthest timeline point", () => {
    const answer = 100;
    const leftYearsAgo = 500;
    const step = 1;
    const maxError = Math.max(answer, leftYearsAgo - answer); // 400
    const scale = scaleForContext({
      answerYearsAgo: answer,
      presentYear: PRESENT,
      leftYearsAgo,
      step,
    });
    assert.equal(scale.maxError, maxError);
    assert.equal(scoreAbsoluteError(maxError, scale), 0);
    assert.equal(scoreAbsoluteError(maxError - step, scale), 1);
    assert.ok(scoreAbsoluteError(maxError - step * 2, scale) >= 1);
  });

  it("asymptotes toward 1 past the 20-anchor when span is known", () => {
    const answer = answerToYearsAgo({ amount: 1969, unit: "CE" }, PRESENT);
    const leftYearsAgo = 800; // plenty of room past err20=150
    const scale = scaleForContext({
      answerYearsAgo: answer,
      presentYear: PRESENT,
      leftYearsAgo,
      step: 1,
    });
    const at20 = scoreAbsoluteError(150, scale);
    const mid = scoreAbsoluteError(400, scale);
    const nearEdge = scoreAbsoluteError(scale.maxError - 1, scale);
    assert.equal(at20, 20);
    assert.ok(mid < 20 && mid >= 1, `mid=${mid}`);
    assert.equal(nearEdge, 1);
    assert.equal(scoreAbsoluteError(scale.maxError, scale), 0);
  });
});
