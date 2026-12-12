/**
 * Daily results countdown helpers.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  formatHoursMinutesUntil,
  msUntilNextLocalMidnight,
} from "../src/puzzle2.js";

describe("next quest countdown", () => {
  it("measures hours/minutes until next local midnight", () => {
    const now = new Date(2026, 11, 11, 14, 30, 0);
    const ms = msUntilNextLocalMidnight(now);
    assert.equal(ms, 9 * 60 * 60 * 1000 + 30 * 60 * 1000);
    assert.equal(formatHoursMinutesUntil(ms), "9h 30m");
  });

  it("formats under an hour as minutes only", () => {
    assert.equal(formatHoursMinutesUntil(45 * 60_000), "45m");
    assert.equal(formatHoursMinutesUntil(0), "0m");
  });
});
