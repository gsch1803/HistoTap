/**
 * Tests for the 1-second lock-in delay in playRound25.js.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLAY_ROUND_SRC = join(__dirname, "../src/ui/playRound25.js");
const MAIN_SRC = join(__dirname, "../src/main.js");
const STYLES_SRC = join(__dirname, "../styles.css");

describe("lock-in delay constant", () => {
  it("LOCK_IN_DELAY_MS is exported and equals 2000", () => {
    const sourceCode = readFileSync(PLAY_ROUND_SRC, "utf-8");
    const match = sourceCode.match(
      /export\s+const\s+LOCK_IN_DELAY_MS\s*=\s*(\d+)/
    );
    assert.ok(match, "LOCK_IN_DELAY_MS should be exported");
    assert.equal(parseInt(match[1], 10), 2000);
  });

  it("main.js wires playRound25 (not an older round without the delay)", () => {
    const main = readFileSync(MAIN_SRC, "utf-8");
    assert.match(main, /from\s+["']\.\/ui\/playRound25\.js["']/);
  });
});

describe("lock-in delay implementation", () => {
  it("uses a timestamp-based ready check (not only a boolean flip)", () => {
    const sourceCode = readFileSync(PLAY_ROUND_SRC, "utf-8");
    assert.ok(
      sourceCode.includes("lockReadyAt") &&
        sourceCode.includes("performance.now()"),
      "Should gate lock-in with a performance.now() timestamp"
    );
    assert.ok(
      sourceCode.includes("function isLockInReady"),
      "Should expose isLockInReady()"
    );
  });

  it("schedules a UI unlock timer with LOCK_IN_DELAY_MS", () => {
    const sourceCode = readFileSync(PLAY_ROUND_SRC, "utf-8");
    assert.ok(
      sourceCode.includes("window.setTimeout") &&
        sourceCode.includes("LOCK_IN_DELAY_MS"),
      "Should use setTimeout with LOCK_IN_DELAY_MS"
    );
  });

  it("guards tryLockIn / click with isLockInReady", () => {
    const sourceCode = readFileSync(PLAY_ROUND_SRC, "utf-8");
    assert.ok(
      sourceCode.includes("if (!isLockInReady()) return"),
      "Lock-in path should check isLockInReady"
    );
    assert.ok(
      sourceCode.includes("function tryLockIn"),
      "Should centralize lock-in in tryLockIn"
    );
  });

  it("clears the timer on destroy", () => {
    const sourceCode = readFileSync(PLAY_ROUND_SRC, "utf-8");
    assert.ok(
      sourceCode.includes("window.clearTimeout(lockInDelayTimer)"),
      "destroy() should clear the timer"
    );
  });

  it("reflects pending state without using disabled for the cooldown", () => {
    const sourceCode = readFileSync(PLAY_ROUND_SRC, "utf-8");
    assert.ok(
      sourceCode.includes("is-lock-pending"),
      "Should toggle is-lock-pending class while waiting"
    );
    assert.ok(
      sourceCode.includes("lockBtn.disabled = false") &&
        sourceCode.includes('aria-disabled'),
      "cooldown uses is-lock-pending + aria-disabled; disabled stays false so the move-slider nudge can fire"
    );
    assert.ok(
      sourceCode.includes('root.append(screen, lockBtn)'),
      "Lock button must sit outside .screen so fixed position is stable"
    );
  });

  it("CSS keeps pending lock button fully opaque and non-clickable", () => {
    const css = readFileSync(STYLES_SRC, "utf-8");
    assert.ok(
      css.includes(".btn-lock.is-lock-pending") &&
        css.includes("pointer-events: none"),
      "Pending lock button should not receive pointer events"
    );
    assert.match(
      css,
      /\.btn-lock\.is-lock-pending[\s\S]*?opacity:\s*1/,
      "Pending lock button should not look ghosted"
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

  it("blocks lock-in until 2000ms after prompt load", () => {
    const lockReadyAt = currentTime + 2000;
    const isLockInReady = () => currentTime >= lockReadyAt;
    let submitted = false;

    mockSetTimeout(() => {}, 2000);

    function tryLockIn() {
      if (!isLockInReady()) return;
      submitted = true;
    }

    tryLockIn();
    assert.equal(submitted, false);

    advanceTimers(1000);
    tryLockIn();
    assert.equal(submitted, false);

    advanceTimers(1000);
    tryLockIn();
    assert.equal(submitted, true);
  });

  it("timer can be cleared before firing (destroy)", () => {
    let unlockedUi = false;
    const id = mockSetTimeout(() => {
      unlockedUi = true;
    }, 2000);

    mockClearTimeout(id);
    advanceTimers(2500);

    assert.equal(unlockedUi, false);
  });

  it("each new prompt resets its own ready timestamp", () => {
    let lockReadyAt = currentTime + 2000;
    const isLockInReady = () => currentTime >= lockReadyAt;

    advanceTimers(2000);
    assert.equal(isLockInReady(), true);

    // Next prompt
    lockReadyAt = currentTime + 2000;
    assert.equal(isLockInReady(), false);

    advanceTimers(1000);
    assert.equal(isLockInReady(), false);

    advanceTimers(1000);
    assert.equal(isLockInReady(), true);
  });
});
