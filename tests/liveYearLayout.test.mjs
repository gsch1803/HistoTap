/**
 * Live year readout: number stays pinned; long units sit on a reserved row below.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  displayFormatForYearsAgo,
  formatYearsAgoWithFormat,
} from "../src/dates.js";
import { eraFitScale } from "../src/ui/scrubber27.js";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const scrubber = readFileSync(
  new URL("../src/ui/scrubber27.js", import.meta.url),
  "utf8"
);

describe("live year layout CSS", () => {
  it("reserves a fixed unit row from the number font size, not the unit em", () => {
    assert.match(
      css,
      /\.slider-live--stacked,\s*\n\s*\.slider-live--deep\s*\{[^}]*grid-template-rows:\s*auto\s+0\.8em/s
    );
    assert.match(
      css,
      /\.slider-live__unit\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;/s
    );
    assert.doesNotMatch(
      css,
      /\.slider-live__unit\s*\{[^}]*min-height:\s*1\.65em/s
    );
  });

  it("centers the digits and hangs BC off their right edge", () => {
    assert.match(
      css,
      /\.slider-live__num\s*\{[^}]*justify-content:\s*center;/s
    );
    assert.match(
      css,
      /\.slider-live__pair\s*\{[^}]*align-items:\s*baseline;/s
    );
    assert.match(css, /\.slider-live__era\s*\{[^}]*width:\s*0;/s);
  });

  it("keeps the space before BC", () => {
    assert.match(css, /\.slider-live__era\s*\{[^}]*white-space:\s*pre;/s);
  });
});

describe("eraFitScale", () => {
  it("keeps BC full size when it fits", () => {
    assert.equal(eraFitScale(120, 100), 1);
    assert.equal(eraFitScale(100, 100), 1);
  });

  it("shrinks BC to stay inside the edge", () => {
    const scale = eraFitScale(73, 106);
    assert.ok(scale < 1 && scale * 106 <= 73);
  });

  it("moves BC to the unit line when there is too little room", () => {
    assert.equal(eraFitScale(20, 100), 0);
    assert.equal(eraFitScale(-5, 100), 0);
  });
});

describe("live year text split (placement only)", () => {
  it("still formats with the same unit thresholds and wording", () => {
    assert.equal(displayFormatForYearsAgo(19_999), "calendar");
    assert.equal(displayFormatForYearsAgo(20_000), "ya");
    assert.equal(displayFormatForYearsAgo(1_000_000), "mya");
    assert.equal(displayFormatForYearsAgo(1e9), "bya");
    assert.equal(
      formatYearsAgoWithFormat(66_000_000, "mya", 2026),
      "66 million years ago"
    );
    assert.equal(
      formatYearsAgoWithFormat(3.8e9, "bya", 2026),
      "3.8 billion years ago"
    );
    assert.equal(formatYearsAgoWithFormat(500, "calendar", 2026), "1526");
    assert.match(formatYearsAgoWithFormat(2500, "calendar", 2026), /BC$/);
  });

  it("splits long units onto the unit line and keeps BC on the number line", () => {
    assert.match(
      scrubber,
      /years ago\|million years ago\|billion years ago/
    );
    assert.match(scrubber, /setLiveUnit\(unit,\s*m\[2\]\)/);
    assert.match(scrubber, /setLiveDigits\(num,\s*cal\[1\]\.trim\(\),\s*` \$\{eraText\}`\)/);
    assert.match(scrubber, /slider-live__pair/);
    assert.match(scrubber, /setLiveUnit\(unit,\s*""\)/);
  });
});
