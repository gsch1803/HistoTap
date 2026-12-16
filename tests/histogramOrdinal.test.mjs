/**
 * Ordinal labels for percentile copy on the results histogram.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { formatOrdinal } from "../src/ui/histogram.js";

describe("formatOrdinal", () => {
  it("uses st/nd/rd/th for 1–4", () => {
    assert.equal(formatOrdinal(1), "1st");
    assert.equal(formatOrdinal(2), "2nd");
    assert.equal(formatOrdinal(3), "3rd");
    assert.equal(formatOrdinal(4), "4th");
  });

  it("keeps th for 11–13", () => {
    assert.equal(formatOrdinal(11), "11th");
    assert.equal(formatOrdinal(12), "12th");
    assert.equal(formatOrdinal(13), "13th");
  });

  it("restores st/nd/rd after the teens", () => {
    assert.equal(formatOrdinal(21), "21st");
    assert.equal(formatOrdinal(22), "22nd");
    assert.equal(formatOrdinal(23), "23rd");
    assert.equal(formatOrdinal(93), "93rd");
    assert.equal(formatOrdinal(100), "100th");
  });
});
