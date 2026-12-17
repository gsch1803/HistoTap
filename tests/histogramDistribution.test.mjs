/**
 * Score histogram: n=1 / empty / multi-player bucket building + results resolve.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { HISTOGRAM_BUCKET_SIZE, SCORE_MAX_TOTAL } from "../src/config.js";
import {
  buildDistributionFromTotals,
  resolveResultsDistribution,
} from "../src/stats.js";
import { formatOrdinal, renderHistogram } from "../src/ui/histogram.js";

/** Minimal DOM so renderHistogram can run under node:test. */
function createEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    className: "",
    textContent: "",
    innerHTML: "",
    style: {},
    children: [],
    attributes: {},
    classList: {
      add(...names) {
        const set = new Set(String(el.className || "").split(/\s+/).filter(Boolean));
        for (const name of names) set.add(name);
        el.className = [...set].join(" ");
      },
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    append(...nodes) {
      for (const n of nodes) this.children.push(n);
    },
    prepend(...nodes) {
      this.children.unshift(...nodes);
    },
    querySelector(sel) {
      return queryAll(this, sel)[0] || null;
    },
    querySelectorAll(sel) {
      return queryAll(this, sel);
    },
  };
  return el;
}

function matches(el, sel) {
  if (sel.startsWith(".")) {
    const parts = sel.slice(1).split(".");
    const classes = String(el.className || "").split(/\s+/);
    return parts.every((p) => classes.includes(p));
  }
  return el.tagName === sel.toUpperCase();
}

function queryAll(root, sel) {
  const out = [];
  const walk = (node) => {
    for (const child of node.children || []) {
      if (matches(child, sel)) out.push(child);
      walk(child);
    }
  };
  walk(root);
  return out;
}

// Always install: some environments expose a partial `document` without classList.
globalThis.document = { createElement: createEl };

describe("buildDistributionFromTotals", () => {
  it("returns null for an empty day", () => {
    assert.equal(buildDistributionFromTotals([]), null);
  });

  it("buckets a single completed score (n=1)", () => {
    const dist = buildDistributionFromTotals([640]);
    assert.ok(dist);
    assert.equal(dist.count, 1);
    assert.equal(dist.buckets.length, Math.ceil(SCORE_MAX_TOTAL / HISTOGRAM_BUCKET_SIZE));
    const idx = Math.floor(640 / HISTOGRAM_BUCKET_SIZE);
    assert.equal(dist.buckets[idx], 1);
    assert.equal(
      dist.buckets.reduce((s, n) => s + n, 0),
      1
    );
  });

  it("clamps scores to 0–SCORE_MAX_TOTAL", () => {
    const dist = buildDistributionFromTotals([-20, SCORE_MAX_TOTAL + 50]);
    assert.equal(dist.count, 2);
    assert.equal(dist.buckets[0], 1);
    assert.equal(dist.buckets[dist.buckets.length - 1], 1);
  });

  it("stacks multiple players in the same bucket", () => {
    const dist = buildDistributionFromTotals([100, 120, 800]);
    assert.equal(dist.count, 3);
    assert.equal(dist.buckets[Math.floor(100 / HISTOGRAM_BUCKET_SIZE)], 2);
    assert.equal(dist.buckets[Math.floor(800 / HISTOGRAM_BUCKET_SIZE)], 1);
  });
});

describe("resolveResultsDistribution", () => {
  it("hides the chart for random runs", () => {
    assert.equal(
      resolveResultsDistribution({
        apiDistribution: { buckets: [1], count: 1 },
        yourTotal: 500,
        isRandomRun: true,
      }),
      null
    );
  });

  it("keeps a valid API histogram", () => {
    const api = buildDistributionFromTotals([400, 700]);
    const resolved = resolveResultsDistribution({
      apiDistribution: api,
      yourTotal: 400,
    });
    assert.equal(resolved, api);
  });

  it("synthesizes n=1 from the local total when the API is empty", () => {
    const resolved = resolveResultsDistribution({
      apiDistribution: null,
      yourTotal: 555,
    });
    assert.ok(resolved);
    assert.equal(resolved.count, 1);
    assert.equal(resolved.buckets[Math.floor(555 / HISTOGRAM_BUCKET_SIZE)], 1);
  });

  it("rejects count: 0 / empty buckets from the API and falls back", () => {
    const resolved = resolveResultsDistribution({
      apiDistribution: { buckets: new Array(20).fill(0), count: 0 },
      yourTotal: 210,
    });
    assert.equal(resolved.count, 1);
    assert.equal(resolved.buckets[Math.floor(210 / HISTOGRAM_BUCKET_SIZE)], 1);
  });
});

describe("renderHistogram n=1", () => {
  it("renders a chart (not the coming-soon note) for a single bucket", () => {
    const root = document.createElement("div");
    const distribution = buildDistributionFromTotals([640]);
    renderHistogram(root, { distribution, yourTotal: 640 });

    assert.equal(root.querySelector(".histogram-note"), null);
    assert.ok(root.querySelector(".histogram-chart"));
    assert.match(root.querySelector(".histogram-sub")?.textContent || "", /n=1/);
    assert.match(
      root.querySelector(".histogram-sub")?.textContent || "",
      /First score today/
    );

    const youCol = root.querySelector(".histogram-bar-wrap.is-you");
    assert.ok(youCol);
    assert.ok(youCol.querySelector(".histogram-you"));
    assert.equal(root.querySelectorAll(".histogram-bar").length, distribution.buckets.length);

    const youBar = youCol.querySelector(".histogram-bar");
    assert.equal(youBar?.style.height, "100%");

    const emptyBar = [...root.querySelectorAll(".histogram-bar")].find(
      (el) => el.style.height === "0%"
    );
    assert.ok(emptyBar);
    assert.equal(emptyBar.style.minHeight, "0");
  });

  it("still formats ordinals used by multi-player copy", () => {
    assert.equal(formatOrdinal(50), "50th");
  });
});
