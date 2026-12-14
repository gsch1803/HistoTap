/**
 * Axis label planner — span/5 nice step, step-up + snap left, resample flag.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  MAX_LABEL_COUNT,
  MIN_LABEL_COUNT,
  buildTimelineAxisMarks,
  labelsCollide,
  niceStepNear,
  nextNiceStep,
  planAxisFromSampledLeft,
  planRevealZoomAxis,
  snapRevealCenterYa,
} from "../src/axisTicks9.js";

const PRESENT = 2026;

describe("nice steps", () => {
  it("nearest 1-2-5 for span/5 style raw values", () => {
    assert.equal(niceStepNear(1543), 2000);
    assert.equal(niceStepNear(7725 / 5), 2000);
    assert.equal(nextNiceStep(2000), 5000);
    assert.equal(nextNiceStep(5000), 10000);
  });
});

describe("planAxisFromSampledLeft (user algorithm)", () => {
  it("1000 BC answer with ~5689 BC sample → ~2000 step today-anchored labels", () => {
    // 5689 BC → yearsAgo = 2026 + 5689 - 1 = 7714
    const sampledLeftYa = PRESENT + 5689 - 1;
    const plan = planAxisFromSampledLeft({
      sampledLeftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 720, // wide: prefer first-pass today-anchored
    });
    const labels = plan.labels.map((t) => t.label);
    assert.ok(labels.includes("Today"));
    assert.equal(plan.labelStep, 2000);
    assert.equal(plan.needsResample, false);
    assert.ok(labels.includes("6000BC") || labels.includes("4000BC"));
    // Expect on-grid BC labels (1BC is the era-seam exception), not 5689BC
    for (const t of plan.labels) {
      if (/BC$/i.test(t.label || "") && t.label !== "1BC") {
        const n = Number(String(t.label).replace(/,/g, "").replace(/BC/i, ""));
        assert.equal(n % plan.labelStep, 0, `off-grid ${t.label}`);
      }
    }
    assert.equal(
      labelsCollide(plan.labels, {
        leftYa: plan.leftYa,
        rightYa: 0,
        trackWidthPx: 720,
        font: '600 16.8px "VT323", monospace',
        padPx: 10,
      }),
      false
    );
  });

  it("always labels 1BC when the window crosses the era seam", () => {
    const leftYa = PRESENT + 2000 - 1;
    const { marks } = buildTimelineAxisMarks({
      leftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 720,
    });
    const labels = marks.filter((m) => !m.minor).map((m) => m.label);
    assert.ok(labels.includes("1BC"), `missing 1BC in ${labels.join(",")}`);
    assert.ok(marks.some((m) => m.minor), "expected intermediate minor hashes");
  });

  it("places a minor hash at 1BC when 1BC is not a major label", () => {
    // Wide BC window with coarse majors that skip labeling 1BC.
    const leftYa = PRESENT + 8000 - 1;
    const { marks, labelStep } = buildTimelineAxisMarks({
      leftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 360,
    });
    const labeled = marks.filter((m) => !m.minor && m.label);
    const hasOneBcLabel = labeled.some((t) => t.label === "1BC");
    const hasOneBcMinor = marks.some(
      (m) => m.minor && Math.abs(m.yearsAgo - PRESENT) < 0.5
    );
    assert.ok(
      hasOneBcLabel || hasOneBcMinor,
      `expected 1BC label or minor (step=${labelStep}, labels=${labeled
        .map((t) => t.label)
        .join("|")})`
    );
  });

  it("caps labeled ticks at 6 (4000BC→Today steps up from 1000 to 2000)", () => {
    const leftYa = PRESENT + 4000 - 1;
    const { marks, labelStep } = buildTimelineAxisMarks({
      leftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 720,
    });
    const labeled = marks.filter((m) => !m.minor && m.label);
    assert.ok(
      labeled.length <= MAX_LABEL_COUNT,
      `too many labels (${labeled.length}): ${labeled.map((t) => t.label).join("|")}`
    );
    assert.ok(labelStep >= 2000, `expected step≥2000, got ${labelStep}`);
    const names = labeled.map((t) => t.label);
    assert.ok(names.includes("4000BC") || names[0]?.includes("4000"));
    assert.ok(names.includes("Today"));
  });

  it("forwards denser desktop caps so wide tracks can exceed 6 labels", () => {
    // Modern window where a fine step can fit many majors without colliding.
    const leftYa = PRESENT - 1900; // ~1900 → Today
    const sparse = buildTimelineAxisMarks({
      leftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 1100,
      font: '600 16.8px "VT323", monospace',
      padPx: 10,
    });
    const dense = buildTimelineAxisMarks({
      leftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 1100,
      font: '600 16.8px "VT323", monospace',
      padPx: 10,
      maxLabelCount: 10,
      targetDivisor: 9,
    });
    const sparseN = sparse.marks.filter((m) => !m.minor && m.label).length;
    const denseN = dense.marks.filter((m) => !m.minor && m.label).length;
    assert.ok(sparseN <= MAX_LABEL_COUNT, `default capped at 6, got ${sparseN}`);
    assert.ok(
      denseN > sparseN,
      `dense should beat default (${denseN} vs ${sparseN})`
    );
    assert.ok(denseN <= 10, `dense over cap: ${denseN}`);
  });

  it("display marks stay inside a resolved Confucius-like left (no re-expand)", () => {
    // getRange may snap sample ~4971 → left 6025 (4000BC). Display must not
    // replan into 10,000BC|5000BC|Today off the left edge.
    const leftYa = 6025;
    const { marks, leftYa: plannedLeft } = buildTimelineAxisMarks({
      leftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 360,
    });
    assert.equal(plannedLeft, leftYa);
    const labeled = marks.filter((m) => !m.minor && m.label);
    assert.ok(labeled.length >= MIN_LABEL_COUNT, labeled.map((t) => t.label).join("|"));
    assert.ok(marks.every((m) => m.yearsAgo <= leftYa + 1e-6));
    const start = labeled.find((t) => t.edge === "start") || labeled[0];
    assert.ok(
      Math.abs(start.yearsAgo - leftYa) < 1,
      `left label ${start.label}@${start.yearsAgo} not on left edge ${leftYa}`
    );
    assert.ok(labeled.some((t) => t.label === "Today"));
    assert.ok(
      labeled.some((t) => t.label !== "Today" && t.edge !== "start"),
      "expected at least one intermediate label"
    );
    assert.ok(marks.some((m) => m.minor), "expected minor hashes");
  });

  it("never accepts a 2-label modern axis like 1000|Today", () => {
    for (const left of [PRESENT - 1000, PRESENT - 1500, PRESENT - 1800, 500]) {
      const plan = planAxisFromSampledLeft({
        sampledLeftYa: left,
        rightYa: 0,
        presentYear: PRESENT,
        trackWidthPx: 360,
      });
      assert.ok(
        plan.labels.length >= MIN_LABEL_COUNT || plan.needsResample,
        `too few labels for left=${left}: ${plan.labels.map((t) => t.label).join("|")}`
      );
      if (!plan.needsResample) {
        assert.ok(plan.labels.length >= MIN_LABEL_COUNT);
      }
    }
  });

  it("narrow width steps up and may expand left", () => {
    const sampledLeftYa = PRESENT + 5689 - 1;
    const plan = planAxisFromSampledLeft({
      sampledLeftYa,
      rightYa: 0,
      presentYear: PRESENT,
      trackWidthPx: 280,
    });
    assert.ok(plan.labelStep >= 2000);
    assert.ok(plan.leftYa + 1e-9 >= sampledLeftYa);
    assert.ok(plan.labels.length >= 2);
  });
});

describe("planRevealZoomAxis", () => {
  it("5000BC answer vs 10300BC guess → 15000BC…Today at step 10000", () => {
    const answerYa = PRESENT + 5000 - 1;
    const guessYa = PRESENT + 10300 - 1;
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa,
      presentYear: PRESENT,
    });
    assert.equal(plan.labelStep, 10000);
    assert.equal(Math.round(plan.rightYa), 0);
    assert.equal(Math.round(plan.leftYa), PRESENT + 15000 - 1); // 15000 BC
    const labeled = plan.marks.filter((m) => m.label);
    assert.match(labeled[0].label, /^15,?000BC$/);
    assert.equal(labeled[1].label, "Today");
  });

  it("79 AD answer vs 133 BC guess → 500-year extremes at 500BC and 500", () => {
    const answerYa = PRESENT - 79;
    const guessYa = PRESENT + 133 - 1;
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa,
      presentYear: PRESENT,
    });
    assert.equal(plan.labelStep, 500);
    assert.equal(plan.centerYa, PRESENT); // 1 BC
    assert.equal(Math.round(plan.leftYa), PRESENT + 500 - 1); // 500 BC
    assert.equal(Math.round(plan.rightYa), PRESENT - 500); // 500 AD
    const labeled = plan.marks.filter((m) => m.label);
    assert.equal(labeled.length, 2);
    assert.equal(labeled[0].label, "500BC");
    assert.equal(labeled[1].label, "500");
    assert.ok(
      plan.marks.some(
        (m) => m.minor && Math.abs(m.yearsAgo - PRESENT) < 0.5
      ),
      "expected unlabeled hash at 1 BC"
    );
    assert.equal(snapRevealCenterYa(answerYa, 500, PRESENT), PRESENT);
  });

  it("146BC answer vs 158BC guess → step 20, center 140BC, extremes 160BC…120BC", () => {
    const answerYa = PRESENT + 146 - 1;
    const guessYa = PRESENT + 158 - 1;
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa,
      presentYear: PRESENT,
    });
    assert.equal(plan.labelStep, 20);
    assert.equal(Math.round(plan.centerYa), PRESENT + 140 - 1); // 140 BC
    assert.equal(Math.round(plan.leftYa), PRESENT + 160 - 1); // 160 BC
    assert.equal(Math.round(plan.rightYa), PRESENT + 120 - 1); // 120 BC
    const labeled = plan.marks.filter((m) => m.label);
    assert.equal(labeled[0].label, "160BC");
    assert.equal(labeled[1].label, "120BC");
  });

  it("does not park guess or answer on a labeled extreme (rounds past 1000)", () => {
    // 1000 CE answer, 500 CE guess: step 500 would otherwise put guess on 500.
    const answerYa = PRESENT - 1000;
    const guessYa = PRESENT - 500;
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa,
      presentYear: PRESENT,
    });
    assert.equal(plan.labelStep, 500);
    assert.ok(
      Math.abs(plan.leftYa - guessYa) > 1e-6,
      `left edge must round past guess; left=${plan.leftYa} guess=${guessYa}`
    );
    assert.ok(
      Math.abs(plan.rightYa - guessYa) > 1e-6 || plan.rightYa < 0.5,
      `right edge must not equal guess; right=${plan.rightYa}`
    );
    assert.ok(
      Math.abs(plan.leftYa - answerYa) > 1e-6,
      `left edge must not equal answer; left=${plan.leftYa}`
    );
    assert.ok(plan.leftYa > guessYa + 1e-6);
    assert.ok(plan.rightYa < answerYa - 1e-6 || plan.rightYa < 0.5);
  });

  it("exact ~4 BC (Jesus) zooms to 10BC…1BC — never Today", () => {
    const answerYa = PRESENT + 4 - 1;
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa: answerYa,
      presentYear: PRESENT,
    });
    assert.equal(plan.labelStep, 10);
    assert.equal(Math.round(plan.leftYa), PRESENT + 10 - 1); // 10 BC
    assert.equal(Math.round(plan.rightYa), PRESENT); // 1 BC
    const labeled = plan.marks.filter((m) => m.label);
    assert.equal(labeled[0].label, "10BC");
    assert.equal(labeled[1].label, "1BC");
    assert.ok(plan.rightYa > 0.5, "must not include Today");
  });

  it("exact 1 BC also stays 10BC…1BC without Today", () => {
    const answerYa = PRESENT; // 1 BC
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa: answerYa,
      presentYear: PRESENT,
    });
    assert.equal(plan.labelStep, 10);
    assert.equal(Math.round(plan.rightYa), PRESENT);
    const labeled = plan.marks.filter((m) => m.label);
    assert.equal(labeled[0].label, "10BC");
    assert.equal(labeled[1].label, "1BC");
  });

  it("~4 BC answer vs 74 BC guess keeps a tight window — not 104BC…Today", () => {
    const answerYa = PRESENT + 4 - 1;
    const guessYa = PRESENT + 74 - 1;
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa,
      presentYear: PRESENT,
    });
    assert.equal(plan.labelStep, 100);
    assert.equal(Math.round(plan.leftYa), PRESENT + 100 - 1); // 100 BC
    assert.equal(Math.round(plan.rightYa), PRESENT - 100); // 100 AD
    const labeled = plan.marks.filter((m) => m.label);
    assert.equal(labeled[0].label, "100BC");
    assert.equal(labeled[1].label, "100");
    assert.ok(plan.rightYa > 0.5, "must not stretch to Today");
  });

  it("near-present BCE miss (4BC vs 20BC) does not open to Today", () => {
    const answerYa = PRESENT + 4 - 1;
    const guessYa = PRESENT + 20 - 1;
    const plan = planRevealZoomAxis({
      answerYa,
      guessYa,
      presentYear: PRESENT,
    });
    assert.ok(plan.rightYa > 0.5, `right must not be Today; got ${plan.rightYa}`);
    const labeled = plan.marks.filter((m) => m.label);
    assert.notEqual(labeled[1]?.label, "Today");
  });
});

describe("buildTimelineAxisMarks across spans", () => {
  const spans = [
    100, 500, 1000, 2000, 5000, 10000, 20000, 50000, 1e6, 1e9, 13.8e9,
  ];
  for (const width of [360, 390]) {
    for (const span of spans) {
      it(`span=${span} width=${width}`, () => {
        const { marks, labelStep, leftYa, needsResample } =
          buildTimelineAxisMarks({
            leftYa: span,
            rightYa: 0,
            presentYear: PRESENT,
            trackWidthPx: width,
          });
        const labeled = marks.filter((m) => !m.minor && m.label);
        assert.ok(labeled.some((t) => t.label === "Today"));
        assert.ok(labeled.length >= 2);
        assert.ok(leftYa + 1e-9 >= span * 0.99);
        assert.ok(labelStep >= 1);
        // Soft: resample only when truly stuck at min labels
        if (needsResample) {
          assert.ok(labeled.length <= MIN_LABEL_COUNT + 1);
        }
        assert.equal(
          labelsCollide(labeled, {
            leftYa,
            rightYa: 0,
            trackWidthPx: width,
            font: '600 16.8px "VT323", monospace',
            padPx: 10,
          }),
          false,
          `collide span=${span} labels=${labeled.map((t) => t.label).join(",")}`
        );
      });
    }
  }
});
