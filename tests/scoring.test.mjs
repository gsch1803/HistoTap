/**
 * HistoTap scoring / step / BCE conversion tests (node:test, no deps).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { modernScoreTune } from "../src/config.js";
import {
  answerHasRange,
  answerToYearsAgo,
  answerYearsAgoBounds,
  displayFormatForYearsAgo,
  errorYearsFromBounds,
  formatAnswerLabel,
  formatErrorDistanceBounds,
  precisionFromAnswer,
  snapYearsAgo,
  yearsAgoToCalendar,
} from "../src/dates.js";
import { getRange, hashString, mulberry32 } from "../src/range.js";
import {
  animalForScore,
  animalForTotalScore,
  difficultyLabel,
  multiplierForDifficulty,
  niceNum,
  scoreAbsoluteError,
  scoreGuess,
  scoreGuessBounds,
  snapStepForGuess,
  stepForDepth,
  stepForSpan,
  weightedScore,
} from "../src/scoring.js";
import { compactRevealAnswerLabel } from "../src/ui/answerReveal37.js";

describe("BCE / CE conversions", () => {
  it("753 BCE with presentYear 2026 gives yearsAgo 2778", () => {
    assert.equal(answerToYearsAgo({ amount: 753, unit: "BCE" }, 2026), 2778);
  });

  it("1969 CE with presentYear 2026 gives yearsAgo 57", () => {
    assert.equal(answerToYearsAgo({ amount: 1969, unit: "CE" }, 2026), 57);
  });

  it("1 BCE then 1 CE are adjacent (no year 0)", () => {
    const bce1 = answerToYearsAgo({ amount: 1, unit: "BCE" }, 2026);
    const ce1 = answerToYearsAgo({ amount: 1, unit: "CE" }, 2026);
    assert.equal(bce1 - ce1, 1);
    assert.equal(bce1, 2026);
    assert.equal(ce1, 2025);
  });

  it("deep time units scale correctly", () => {
    assert.equal(answerToYearsAgo({ amount: 66, unit: "mya" }, 2026), 66e6);
    assert.equal(answerToYearsAgo({ amount: 36, unit: "kya" }, 2026), 36000);
    assert.equal(answerToYearsAgo({ amount: 4.5, unit: "bya" }, 2026), 4.5e9);
  });
});

describe("Today guess scores 0", () => {
  const ctx = { presentYear: 2026, unit: "BCE" };
  const answer = answerToYearsAgo({ amount: 753, unit: "BCE" }, 2026);

  it("scoreGuess(Today) is always 0", () => {
    assert.equal(scoreGuess(0, answer, ctx), 0);
    assert.equal(scoreGuess(0.4, answer, { ...ctx, span: 5000, leftYearsAgo: 5000 }), 0);
  });

  it("scoreGuessBounds(Today) is always 0 even inside a window", () => {
    assert.equal(
      scoreGuessBounds(0, { lo: 0, hi: 10 }, { ...ctx, answerYearsAgo: 5 }),
      0
    );
  });
});

describe("inclusive year-range scoring (crucifixion 30–33 CE)", () => {
  const presentYear = 2026;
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
  const bounds = answerYearsAgoBounds(answer, presentYear);
  const ctx = {
    presentYear,
    unit: "CE",
    era: "postclassical_early",
    span: 5_000,
    leftYearsAgo: 5_000,
    step: 1,
  };
  const ya = (ceYear) => presentYear - ceYear;

  it("parses an inclusive CE window and keeps a midpoint for analytics", () => {
    assert.equal(answerHasRange(answer), true);
    // 33 CE is newer (smaller yearsAgo) than 30 CE.
    assert.deepEqual(bounds, { lo: ya(33), hi: ya(30) });
    assert.equal(answerToYearsAgo(answer, presentYear), (ya(30) + ya(33)) / 2);
  });

  it("scores 100 for every year inside the inclusive window", () => {
    for (const year of [30, 31, 32, 33]) {
      assert.equal(scoreGuessBounds(ya(year), bounds, ctx), 100, `CE ${year}`);
      assert.equal(errorYearsFromBounds(ya(year), bounds), 0);
      assert.equal(formatErrorDistanceBounds(ya(year), bounds), "exact");
    }
  });

  it("falls off from the nearest edge just outside each end", () => {
    // 29 CE is 1y outside the older edge (30); 34 CE is 1y outside 33.
    assert.equal(errorYearsFromBounds(ya(29), bounds), 1);
    assert.equal(errorYearsFromBounds(ya(34), bounds), 1);
    const outsideOld = scoreGuessBounds(ya(29), bounds, ctx);
    const outsideNew = scoreGuessBounds(ya(34), bounds, ctx);
    assert.equal(outsideOld, scoreGuess(ya(29), ya(30), ctx));
    assert.equal(outsideNew, scoreGuess(ya(34), ya(33), ctx));
    assert.ok(outsideOld < 100);
    assert.ok(outsideNew < 100);
  });

  it("matches single-year scoring when lo === hi", () => {
    const point = answerYearsAgoBounds({ amount: 1969, unit: "CE" }, presentYear);
    assert.equal(point.lo, point.hi);
    const answerYa = point.lo;
    assert.equal(scoreGuessBounds(answerYa, point, ctx), 100);
    assert.equal(
      scoreGuessBounds(answerYa + 10, point, ctx),
      scoreGuess(answerYa + 10, answerYa, ctx)
    );
  });

  it("formats the reveal/results range label without collapsing to midpoint", () => {
    assert.match(formatAnswerLabel(answer), /30\s*[–-]\s*33/i);
    const mid = answerToYearsAgo(answer, presentYear);
    const label = compactRevealAnswerLabel(answer, mid, presentYear);
    assert.match(label, /30/);
    assert.match(label, /33/);
    assert.ok(!/^~?3[012]AD$/i.test(label), `collapsed label: ${label}`);
  });
});

describe("BCE range nearest-edge scoring", () => {
  const presentYear = 2026;
  // Late Bronze Age collapse style window: 1200–1150 BCE inclusive.
  const answer = {
    amount: 1175,
    unit: "BCE",
    minAmount: 1150,
    maxAmount: 1200,
    label: "~1200–1150BC",
    range: {
      from: { amount: 1150, unit: "BCE" },
      to: { amount: 1200, unit: "BCE" },
    },
  };
  const bounds = answerYearsAgoBounds(answer, presentYear);
  const ctx = {
    presentYear,
    unit: "BCE",
    era: "ancient_late",
    span: 20_000,
    leftYearsAgo: 20_000,
    step: 1,
  };
  const yaBce = (bceYear) => presentYear + bceYear - 1;

  it("treats the BCE window as inclusive with no year 0 quirks", () => {
    assert.equal(answerHasRange(answer), true);
    assert.equal(bounds.lo, yaBce(1150));
    assert.equal(bounds.hi, yaBce(1200));
    assert.equal(scoreGuessBounds(yaBce(1150), bounds, ctx), 100);
    assert.equal(scoreGuessBounds(yaBce(1200), bounds, ctx), 100);
    assert.equal(scoreGuessBounds(yaBce(1175), bounds, ctx), 100);
  });

  it("uses the nearer BCE edge for falloff (1y outside each end)", () => {
    assert.equal(errorYearsFromBounds(yaBce(1149), bounds), 1);
    assert.equal(errorYearsFromBounds(yaBce(1201), bounds), 1);
    assert.equal(
      scoreGuessBounds(yaBce(1149), bounds, ctx),
      scoreGuess(yaBce(1149), yaBce(1150), ctx)
    );
    assert.equal(
      scoreGuessBounds(yaBce(1201), bounds, ctx),
      scoreGuess(yaBce(1201), yaBce(1200), ctx)
    );
  });
});

describe("scoreGuess Rome-scale (3000 BCE – 1 BCE band)", () => {
  const ctx = { presentYear: 2026, unit: "BCE" };
  const answer = answerToYearsAgo({ amount: 753, unit: "BCE" }, 2026);

  it("exact hit scores 100", () => {
    assert.equal(scoreGuess(answer, answer, ctx), 100);
  });

  it("hits band spline anchors exactly (30 / 200 / 1000 → 90 / 70 / 20)", () => {
    assert.equal(scoreGuess(answer + 30, answer, ctx), 90);
    assert.equal(scoreGuess(answer + 200, answer, ctx), 70);
    assert.equal(scoreGuess(answer + 1000, answer, ctx), 20);
  });

  it("is monotone nonincreasing in error", () => {
    let prev = 100;
    for (const err of [1, 5, 30, 100, 200, 500, 1000, 2000, 5000]) {
      const s = scoreGuess(answer + err, answer, {
        ...ctx,
        span: 20_000,
        leftYearsAgo: 20_000,
        step: 100,
      });
      assert.ok(s <= prev, `score at ${err}y (${s}) > prior ${prev}`);
      prev = s;
    }
  });

  it("uses timeline span so the furthest edge alone is 0", () => {
    const leftYearsAgo = 10_000;
    const step = 100;
    const maxError = Math.max(answer, leftYearsAgo - answer);
    const withSpan = {
      ...ctx,
      leftYearsAgo,
      span: leftYearsAgo,
      step,
    };
    assert.equal(scoreGuess(answer + maxError, answer, withSpan), 0);
    assert.equal(
      scoreGuess(answer + Math.max(0, maxError - step), answer, withSpan),
      1
    );
  });

  it("bare-number third arg is treated as timeline span", () => {
    // Anchors before the edge still match; span only affects the far asymptote.
    assert.equal(scoreGuess(answer + 30, answer, 50_000), 90);
  });
});

describe("scoreGuess deep_mya (dinosaur-scale band)", () => {
  const answer = 66e6;
  const ctx = { presentYear: 2026, unit: "mya", answerYearsAgo: answer };

  it("exact deep-time hit scores 100", () => {
    assert.equal(scoreGuess(answer, answer, ctx), 100);
  });

  it("uses a deep band with large err90", () => {
    const s90 = scoreGuess(answer + 1e6, answer, ctx);
    // 1 mya error is inside the deep band's generous curve → high but ≤ 90.
    assert.ok(s90 <= 100 && s90 >= 70, `got ${s90}`);
  });

  it("scores the furthest edge as 0 when span is provided", () => {
    const leftYearsAgo = 200e6;
    const step = 1_000_000;
    const maxError = Math.max(answer, leftYearsAgo - answer);
    assert.equal(
      scoreGuess(answer + maxError, answer, {
        ...ctx,
        leftYearsAgo,
        span: leftYearsAgo,
        step,
      }),
      0
    );
  });
});

describe("scoreAbsoluteError post-1700 anchors", () => {
  it("passes through band anchors", () => {
    const s = { ...modernScoreTune };
    assert.equal(scoreAbsoluteError(0, s), 100);
    assert.equal(scoreAbsoluteError(10, s), 90);
    assert.equal(scoreAbsoluteError(50, s), 70);
    assert.equal(scoreAbsoluteError(150, s), 20);
  });

  it("decays toward 1 after the 20-anchor without a span", () => {
    const s = { ...modernScoreTune };
    assert.ok(scoreAbsoluteError(300, s) < 20);
    assert.ok(scoreAbsoluteError(300, s) >= 1);
  });
});

describe("stepForSpan cutoffs", () => {
  it("span < 10,000 → step 1", () => {
    assert.equal(stepForSpan(9999), 1);
    assert.equal(stepForSpan(2000), 1);
  });

  it("span >= 10,000 → 100", () => {
    assert.equal(stepForSpan(10_000), 100);
    assert.equal(stepForSpan(50_000), 100);
  });

  it("span >= 100,000 → 1,000", () => {
    assert.equal(stepForSpan(100_000), 1000);
  });

  it("span >= 1,000,000 → 10,000", () => {
    assert.equal(stepForSpan(1_000_000), 10_000);
  });

  it("span >= 10,000,000 → 100,000", () => {
    assert.equal(stepForSpan(10_000_000), 100_000);
  });

  it("span >= 100,000,000 → 1,000,000", () => {
    assert.equal(stepForSpan(100_000_000), 1_000_000);
  });

  it("span >= 1,000,000,000 → 10,000,000", () => {
    assert.equal(stepForSpan(1_000_000_000), 10_000_000);
  });

  it("span >= 10,000,000,000 → 100,000,000", () => {
    assert.equal(stepForSpan(10_000_000_000), 100_000_000);
  });

  it("early-ancient ~20,000-year span gets 100-year step (span wins over era)", () => {
    assert.equal(stepForSpan(20_000), 100);
  });
});

describe("stepForDepth (guess snap)", () => {
  const presentYear = 2026;

  it("within last 10,000 years uses 1-year precision", () => {
    assert.equal(stepForDepth(0, presentYear), 1);
    assert.equal(stepForDepth(4025, presentYear), 1);
    assert.equal(stepForDepth(9999, presentYear), 1);
  });

  it("≥ 10,000 ya uses 2000-year precision", () => {
    assert.equal(stepForDepth(10_000, presentYear), 2000);
    assert.equal(stepForDepth(24_999, presentYear), 2000);
  });

  it("≥ 25,000 ya uses 5000-year precision", () => {
    assert.equal(stepForDepth(25_000, presentYear), 5000);
  });

  it("deeper ages follow 1–2–5 nice numbers (~ya/5)", () => {
    assert.equal(stepForDepth(100_000, presentYear), niceNum(100_000 / 5));
  });
});

describe("difficulty multipliers (day max 1000)", () => {
  it("maps easy/medium/hard to 1×/2×/3×", () => {
    assert.equal(multiplierForDifficulty("easy"), 1);
    assert.equal(multiplierForDifficulty("medium"), 2);
    assert.equal(multiplierForDifficulty("hard"), 3);
    assert.equal(weightedScore(90, "medium"), 180);
    assert.equal(weightedScore(100, "hard"), 300);
  });

  it("labels omit 1× and show higher multipliers", () => {
    assert.equal(difficultyLabel("easy"), "Easy");
    assert.equal(difficultyLabel("medium"), "Medium (2×)");
    assert.equal(difficultyLabel("hard"), "Hard (3×)");
  });

  it("pattern 1+1+2+3+3 reaches 1000 on perfect play", () => {
    const mults = [1, 1, 2, 3, 3];
    const total = mults.reduce((s, m) => s + 100 * m, 0);
    assert.equal(total, 1000);
  });
});

describe("animalForScore (8-tier animal scale)", () => {
  const cases = [
    [0, "🥚"],
    [9, "🥚"],
    [10, "🐣"],
    [19, "🐣"],
    [20, "🐔"],
    [39, "🐔"],
    [40, "🦝"],
    [59, "🦝"],
    [60, "🦌"],
    [79, "🦌"],
    [80, "🦬"],
    [89, "🦬"],
    [90, "🦣"],
    [99, "🦣"],
    [100, "🦖"],
  ];

  for (const [score, emoji] of cases) {
    it(`${score} → ${emoji}`, () => {
      assert.equal(animalForScore(score), emoji);
    });
  }

  it("maps day totals via percentage onto the same scale", () => {
    assert.equal(animalForTotalScore(0), "🥚");
    assert.equal(animalForTotalScore(90), "🥚"); // 9%
    assert.equal(animalForTotalScore(100), "🐣"); // 10%
    assert.equal(animalForTotalScore(200), "🐔"); // 20%
    assert.equal(animalForTotalScore(400), "🦝"); // 40%
    assert.equal(animalForTotalScore(600), "🦌"); // 60%
    assert.equal(animalForTotalScore(800), "🦬"); // 80%
    assert.equal(animalForTotalScore(900), "🦣"); // 90%
    assert.equal(animalForTotalScore(1000), "🦖"); // 100%
  });
});

describe("precisionFromAnswer / snapStepForGuess", () => {
  const presentYear = 2026;

  it("reads century precision from Göbekli Tepe-style answers", () => {
    assert.equal(precisionFromAnswer({ amount: 9500, unit: "BCE" }), 100);
    assert.equal(precisionFromAnswer({ amount: 753, unit: "BCE" }), 1);
    assert.equal(precisionFromAnswer({ amount: 36, unit: "kya" }), 1000);
    assert.equal(precisionFromAnswer({ amount: 3.2, unit: "mya" }), 100_000);
  });

  it("lets a 100y-accurate deep answer land on the stated year", () => {
    const answer = { amount: 9500, unit: "BCE" };
    const ya = answerToYearsAgo(answer, presentYear);
    const precision = precisionFromAnswer(answer);
    const step = snapStepForGuess(ya, presentYear, precision);
    assert.equal(step, 100);
    const snapped = snapYearsAgo(
      ya,
      step,
      presentYear,
      displayFormatForYearsAgo(ya)
    );
    const { year, era } = yearsAgoToCalendar(snapped, presentYear);
    assert.equal(era, "BCE");
    assert.equal(year, 9500);
    assert.equal(scoreGuess(snapped, snapped, { era: "ancient_early", unit: "BCE" }), 100);
  });

  it("keeps mya measurement precision on the whole track", () => {
    const answer = { amount: 66, unit: "mya" };
    const precision = precisionFromAnswer(answer);
    assert.equal(precision, 1_000_000);
    assert.equal(snapStepForGuess(66e6, presentYear, precision), 1_000_000);
    assert.equal(snapStepForGuess(100, presentYear, precision), 1_000_000);
  });

  it("honors approved 100y resolution inside the <10kya band (Bronze Age)", () => {
    const answerYa = presentYear + 3000 - 1; // ~3000 BC
    assert.equal(snapStepForGuess(answerYa, presentYear, 100, answerYa), 100);
    assert.equal(snapStepForGuess(4_000, presentYear, 100, answerYa), 100);
    assert.equal(snapStepForGuess(500, presentYear, 100, answerYa), 100);
  });
});

describe("snapYearsAgo calendar", () => {
  it("snaps BCE by display year, not astronomical proxy", async () => {
    const { snapYearsAgo, yearsAgoToCalendar } = await import("../src/dates.js");
    const ya753 = answerToYearsAgo({ amount: 753, unit: "BCE" }, 2026);
    const snapped = snapYearsAgo(ya753, 100, 2026, "calendar");
    const { year, era } = yearsAgoToCalendar(snapped, 2026);
    assert.equal(era, "BCE");
    assert.equal(year, 800);
  });

  it("1-year step keeps the scrubbed year", async () => {
    const { snapYearsAgo } = await import("../src/dates.js");
    const ya = answerToYearsAgo({ amount: 1453, unit: "CE" }, 2026);
    assert.equal(snapYearsAgo(ya, 1, 2026, "calendar"), Math.round(ya));
  });
});

describe("getRange", () => {
  it("is deterministic for the same puzzleNumber:itemId", () => {
    const item = { id: "rome-founding", answer: { amount: 753, unit: "BCE" } };
    const a = getRange(item, 1, 2026);
    const b = getRange(item, 1, 2026);
    assert.deepEqual(a, b);
    assert.equal(a.rightYearsAgo, 0);
    assert.ok(a.leftYearsAgo > a.age);
    assert.ok(a.f >= 0.75 && a.f <= 4.0);
  });

  it("snaps left edge to 1800 when the sample would be more recent", () => {
    const item = { id: "berlin-wall-fall", answer: { amount: 1989, unit: "CE" } };
    const r = getRange(item, 1, 2026);
    assert.equal(r.modern, true);
    // Sampled left for a 1989 answer is always newer than 1800 → floor at 1800.
    assert.equal(r.leftYearsAgo, 2026 - 1800);
    assert.ok(r.leftYearsAgo > r.age);
  });

  it("never opens a CE left edge more recent than 1800", () => {
    const present = 2026;
    const items = [
      { id: "a", answer: { amount: 1989, unit: "CE" } },
      { id: "b", answer: { amount: 1969, unit: "CE" } },
      { id: "c", answer: { amount: 2001, unit: "CE" } },
      { id: "d", answer: { amount: 1945, unit: "CE" } },
    ];
    for (let seed = 1; seed <= 40; seed++) {
      for (const item of items) {
        const r = getRange(item, seed, present);
        const leftYear = present - r.leftYearsAgo;
        assert.ok(
          leftYear <= 1800 + 1e-9,
          `${item.id} seed ${seed} leftYear=${leftYear}`
        );
      }
    }
  });

  it("keeps an older sampled left edge past 1800", () => {
    // Large age → buffer pushes left well before 1800.
    const item = { id: "rome-founding", answer: { amount: 753, unit: "BCE" } };
    const r = getRange(item, 1, 2026);
    assert.ok(r.leftYearsAgo >= 2026 - 1800);
    const leftYear = 2026 - r.leftYearsAgo;
    assert.ok(leftYear <= 1800);
  });

  it("seeded PRNG is stable", () => {
    const rng = mulberry32(hashString("1:rome-founding"));
    const first = rng();
    const rng2 = mulberry32(hashString("1:rome-founding"));
    assert.equal(rng2(), first);
  });
});
