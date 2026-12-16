/**
 * Anecdote dwell clock used by silent reveal engagement.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createDwellClock } from "../src/revealEngagement.js";

describe("createDwellClock", () => {
  it("accumulates only while running", () => {
    let now = 1000;
    const clock = createDwellClock(() => now);

    clock.start();
    now = 1300;
    clock.stop();
    assert.equal(clock.totalMs, 300);

    now = 2000;
    assert.equal(clock.totalMs, 300, "stopped clock ignores wall time");

    clock.start();
    now = 2250;
    assert.equal(clock.totalMs, 550);
    clock.stop();
    assert.equal(clock.totalMs, 550);
  });

  it("start/stop are idempotent", () => {
    let now = 0;
    const clock = createDwellClock(() => now);
    clock.start();
    clock.start();
    now = 100;
    clock.stop();
    clock.stop();
    assert.equal(clock.totalMs, 100);
  });

  it("addBaseline seeds prior dwell", () => {
    let now = 0;
    const clock = createDwellClock(() => now);
    clock.addBaseline(400);
    clock.start();
    now = 50;
    clock.stop();
    assert.equal(clock.totalMs, 450);
  });
});
