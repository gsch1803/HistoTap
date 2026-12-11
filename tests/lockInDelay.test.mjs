/**
 * Tests for the 1-second lock-in delay in playRound25.js.
 *
 * Tests the LOCK_IN_DELAY_MS constant value and verifies the delay logic
 * implementation pattern. Full UI behavior is tested separately via
 * browser-based integration tests.
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

describe("lock-in delay constant", () => {
  it("LOCK_IN_DELAY_MS is exported and equals 1000", () => {
    const sourceCode = readFileSync(
      join(__dirname, "../src/ui/playRound25.js"),
      "utf-8"
    );
    const match = sourceCode.match(
      /export\s+const\s+LOCK_IN_DELAY_MS\s*=\s*(\d+)/
    );
    assert.ok(match, "LOCK_IN_DELAY_MS should be exported");
    assert.equal(
      parseInt(match[1], 10),
      1000,
      "Lock-in delay should be 1000ms"
    );
  });
});

describe("lock-in delay implementation", () => {
  it("initializes lockInReady to false", () => {
    const sourceCode = readFileSync(
      join(__dirname, "../src/ui/playRound25.js"),
      "utf-8"
    );
    assert.ok(
      sourceCode.includes("let lockInReady = false"),
      "lockInReady should be initialized to false"
    );
  });

  it("sets up a timer to enable lock-in after LOCK_IN_DELAY_MS", () => {
    const sourceCode = readFileSync(
      join(__dirname, "../src/ui/playRound25.js"),
      "utf-8"
    );
    assert.ok(
      sourceCode.includes("window.setTimeout") &&
        sourceCode.includes("LOCK_IN_DELAY_MS"),
      "Should use setTimeout with LOCK_IN_DELAY_MS"
    );
    assert.ok(
      sourceCode.includes("lockInReady = true"),
      "Timer should set lockInReady to true"
    );
  });

  it("guards lock button click with lockInReady check", () => {
    const sourceCode = readFileSync(
      join(__dirname, "../src/ui/playRound25.js"),
      "utf-8"
    );
    assert.ok(
      sourceCode.includes("if (!lockInReady) return"),
      "Click handler should check lockInReady"
    );
  });

  it("clears the timer on destroy", () => {
    const sourceCode = readFileSync(
      join(__dirname, "../src/ui/playRound25.js"),
      "utf-8"
    );
    assert.ok(
      sourceCode.includes("window.clearTimeout(lockInDelayTimer)"),
      "destroy() should clear the timer"
    );
  });

  it("updates button disabled state based on lockInReady and hasGuess", () => {
    const sourceCode = readFileSync(
      join(__dirname, "../src/ui/playRound25.js"),
      "utf-8"
    );
    assert.ok(
      sourceCode.includes("!hasGuess || !lockInReady") ||
        sourceCode.includes("!lockInReady || !hasGuess"),
      "Button disabled state should depend on both hasGuess and lockInReady"
    );
  });
});

describe("lock-in delay timer logic", () => {
  let timers;
  let nextTimerId;
  let currentTime;

  function mockSetTimeout(fn, delay) {
    const id = nextTimerId++;
    timers.push({ id, fn, time: currentTime + delay, cleared: false });
    return id;
  }

  function mockClearTimeout(id) {
    const timer = timers.find((t) => t.id === id);
    if (timer) timer.cleared = true;
  }

  function advanceTimers(ms) {
    currentTime += ms;
    const due = timers.filter((t) => !t.cleared && t.time <= currentTime);
    for (const timer of due) {
      timer.cleared = true;
      timer.fn();
    }
  }

  beforeEach(() => {
    timers = [];
    nextTimerId = 1;
    currentTime = 0;
  });

  it("simulates the delay pattern correctly", () => {
    let lockInReady = false;
    let lockInDelayTimer = mockSetTimeout(() => {
      lockInReady = true;
      lockInDelayTimer = 0;
    }, 1000);

    assert.equal(lockInReady, false, "lockInReady should start false");

    // Before delay
    advanceTimers(500);
    assert.equal(lockInReady, false, "lockInReady should be false before 1000ms");

    // After delay
    advanceTimers(500);
    assert.equal(lockInReady, true, "lockInReady should be true after 1000ms");
    assert.equal(lockInDelayTimer, 0, "Timer ID should be cleared to 0");
  });

  it("timer can be cleared before firing", () => {
    let lockInReady = false;
    let lockInDelayTimer = mockSetTimeout(() => {
      lockInReady = true;
      lockInDelayTimer = 0;
    }, 1000);

    // Clear the timer (simulating destroy)
    mockClearTimeout(lockInDelayTimer);
    lockInDelayTimer = 0;

    // Advance past when it would have fired
    advanceTimers(1500);

    assert.equal(lockInReady, false, "lockInReady should remain false when timer is cleared");
  });

  it("lock-in guard prevents early submission", () => {
    let lockInReady = false;
    let submitted = false;

    function simulateLockClick() {
      if (!lockInReady) return;
      submitted = true;
    }

    mockSetTimeout(() => {
      lockInReady = true;
    }, 1000);

    // Click before delay
    simulateLockClick();
    assert.equal(submitted, false, "Should not submit before delay");

    // Click after delay
    advanceTimers(1000);
    simulateLockClick();
    assert.equal(submitted, true, "Should submit after delay");
  });

  it("each new round resets the delay", () => {
    let lockInReady = false;

    // First round
    let timer = mockSetTimeout(() => {
      lockInReady = true;
    }, 1000);

    advanceTimers(1000);
    assert.equal(lockInReady, true, "First round: lockInReady should be true");

    // Clear and reset for second round (simulates destroy + new render)
    mockClearTimeout(timer);
    lockInReady = false;

    timer = mockSetTimeout(() => {
      lockInReady = true;
    }, 1000);

    // Before delay on second round
    assert.equal(lockInReady, false, "Second round: should start false");

    advanceTimers(500);
    assert.equal(lockInReady, false, "Second round: should be false before 1000ms");

    advanceTimers(500);
    assert.equal(lockInReady, true, "Second round: should be true after 1000ms");
  });
});
