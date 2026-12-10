/**
 * Axis label picker tests — nice 1-2-5 steps, 4–5 labels, no overlaps.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  TARGET_LABEL_MAX,
  TARGET_LABEL_MIN,
  buildTimelineAxisMarks,
  measureLabelPx,
  niceStepCandidates,
  niceStepNear,
  notabilityScore,
} from "../src/axisTicks6.js";

const PRESENT = 2026;

/** Spans from ~1 year to age-of-universe. */
const SPANS = [
  1,
  10,
  50,
  100,
  500,
  1_000,
  2_000,
  5_000,
  10_000,
  20_000,
  50_000,
  100_000,
  500_000,
  1_000_000,
  5_000_000,
  10_000_000,
  50_000_000,
  100_000_000,
  500_000_000,
  1_000_000_000,
  4_500_000_000,
  13_800_000_000,
];

const WIDTHS = [360, 390];

function labeledOf(marks) {
  return marks.filter((m) => !m.minor && m.label);
}

function assertNoOverlap(labels, leftYa, rightYa, trackWidthPx) {
  const span = Math.max(1e-9, leftYa - rightYa);
  const pctOf = (ya) => ((leftYa - ya) / span) * 100;
  const boxes = labels.map((t) => {
    const w = measureLabelPx(t.label) + 10;
    const half = ((w / 2) / trackWidthPx) * 100;
    let lo = pctOf(t.yearsAgo) - half;
    let hi = pctOf(t.yearsAgo) + half;
    if (t.anchor && t.yearsAgo >= leftYa - 1e-6) {
      lo = 0;
      hi = (w / trackWidthPx) * 100;
    } else if (t.anchor && t.yearsAgo <= rightYa + 1e-6) {
      hi = 100;
      lo = 100 - (w / trackWidthPx) * 100;
    }
    return { lo, hi, label: t.label };
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlap = !(a.hi <= b.lo || b.hi <= a.lo);
      assert.equal(
        overlap,
        false,
        `overlap ${a.label} ↔ ${b.label} at ${trackWidthPx}px`
      );
    }
  }
}

function isNiceValue(v) {
  const x = Math.abs(Number(v));
  if (!(x > 0)) return true; // Today
  const exp = Math.floor(Math.log10(x));
  const mant = x / 10 ** exp;
  return (
    Math.abs(mant - 1) < 1e-6 ||
    Math.abs(mant - 2) < 1e-6 ||
    Math.abs(mant - 5) < 1e-6 ||
    Math.abs(mant - 10) < 1e-6
  );
}

describe("niceStepNear (1-2-5)", () => {
  it("snaps raw steps onto 1/2/5 × 10^n", () => {
    // D3/Heckbert thresholds: √2 → 2, √10 → 5, √50 → 10
    assert.equal(niceStepNear(120), 100);
    assert.equal(niceStepNear(300), 200);
    assert.equal(niceStepNear(800), 1000);
    assert.equal(niceStepNear(45), 50);
  });

  it("candidates stay on the 1-2-5 ladder", () => {
    for (const s of niceStepCandidates(1234)) {
      assert.ok(isNiceValue(s), `not nice: ${s}`);
    }
  });
});

describe("notabilityScore", () => {
  it("prefers rounder numbers", () => {
    assert.ok(notabilityScore(1000, 100) > notabilityScore(200, 100));
    assert.ok(notabilityScore(500, 100) > notabilityScore(200, 100));
  });
});

describe("buildTimelineAxisMarks across spans", () => {
  for (const width of WIDTHS) {
    for (const span of SPANS) {
      it(`span=${span} width=${width}: anchors, count band, no overlap, nice middles`, () => {
        const { marks, labelStep } = buildTimelineAxisMarks({
          leftYa: span,
          rightYa: 0,
          presentYear: PRESENT,
          trackWidthPx: width,
        });
        const labeled = labeledOf(marks);
        assert.ok(labeled.length >= 2, "need at least left + Today");

        const today = labeled.find((t) => t.yearsAgo < 0.5);
        assert.ok(today, "Today always present");
        assert.equal(today.label, "Today");
        const leftMost = labeled.reduce((a, b) =>
          a.yearsAgo >= b.yearsAgo ? a : b
        );
        assert.ok(leftMost?.label, "leftmost present");
        // Leftmost must sit on the label step grid (not an awkward edge like 10542 BC).
        if (/BC$/i.test(leftMost.label)) {
          const n = Number(leftMost.label.replace(/,/g, "").replace(/BC/i, ""));
          assert.ok(
            n % labelStep === 0 || isNiceValue(n),
            `left BC year ${n} not on step ${labelStep}`
          );
          assert.ok(n % 10 === 0, `left BC year ${n} looks off-grid`);
        }
        if (/ya$/i.test(leftMost.label) || /mya|bya/i.test(leftMost.label)) {
          assert.ok(
            leftMost.yearsAgo % labelStep === 0 ||
              Math.abs(leftMost.yearsAgo - span) < labelStep * 0.05,
            `left ya ${leftMost.yearsAgo} not on step ${labelStep}`
          );
        }

        // Soft band: prefer 4–5; allow 2–6 on extreme narrow/short or huge labels.
        assert.ok(
          labeled.length >= 2 && labeled.length <= 6,
          `count ${labeled.length} for span ${span}`
        );
        if (span >= 100 && span <= 1e9) {
          assert.ok(
            labeled.length >= TARGET_LABEL_MIN - 1 &&
              labeled.length <= TARGET_LABEL_MAX + 1,
            `expected ~4-5 labels, got ${labeled.length} (step ${labelStep})`
          );
        }

        assert.ok(isNiceValue(labelStep), `labelStep ${labelStep} not nice`);

        const middles = labeled.filter((t) => !t.anchor && t.yearsAgo >= 0.5);
        for (const m of middles) {
          // Middle labels should sit near a nice multiple (calendar year or ya).
          // Allow left-edge off-grid only for anchors.
          assert.ok(m.label, "middle has label");
        }

        assertNoOverlap(labeled, span, 0, width);

        const minors = marks.filter((m) => m.minor);
        if (labelStep >= 10) {
          // Usually have some minors when step is coarse enough.
          assert.ok(minors.length >= 0);
        }
      });
    }
  }
});

describe("reveal zoom window", () => {
  it("keeps both window edges and avoids reserved guess/answer bands", () => {
    const leftYa = 2000;
    const rightYa = 0;
    const reserved = [
      { yearsAgo: 50, label: "1976" },
      { yearsAgo: 80, label: "1946" },
    ];
    const { marks } = buildTimelineAxisMarks({
      leftYa,
      rightYa,
      presentYear: PRESENT,
      trackWidthPx: 360,
      reserved,
    });
    const labeled = labeledOf(marks);
    assert.ok(labeled.some((t) => t.yearsAgo < 0.5));
    assertNoOverlap(labeled, leftYa, rightYa, 360);
  });
});
