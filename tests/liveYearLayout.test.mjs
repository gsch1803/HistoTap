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

  it("keeps BC in normal flow so the whole line centers", () => {
    const num = css.match(/\n\.slider-live__num\s*\{([^}]*)\}/)[1];
    assert.match(num, /display:\s*block;/);
    assert.match(num, /white-space:\s*nowrap;/);
    const era = css.match(/\n\.slider-live__era\s*\{([^}]*)\}/)[1];
    assert.doesNotMatch(era, /position|width|display/);
    assert.match(css, /grid-template-columns:\s*minmax\(0, 1fr\);\s*justify-items:\s*center;/);
    assert.match(
      css,
      /\.slider-live--stacked,\s*\.slider-live--deep\s*\{[^}]*justify-items:\s*center;/
    );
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
    assert.match(scrubber, /setLiveDigits\(num,\s*cal\[1\]\.trim\(\),\s*` \$\{/);
    assert.match(scrubber, /setLiveUnit\(unit,\s*""\)/);
  });
});
