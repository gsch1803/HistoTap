/**
 * Title-screen prefetch for today's committed puzzle.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, beforeEach } from "node:test";
import {
  prefetchCommittedPuzzle,
  takePrefetchedPuzzle,
  resetPuzzlePrefetchForTests,
} from "../src/puzzlePrefetch.js";
import { secondsUntilNextPuzzleRoll } from "../worker/promptQueueCore.js";

const mainSrc = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const workerSrc = readFileSync(
  new URL("../worker/index.js", import.meta.url),
  "utf8"
);

beforeEach(() => {
  resetPuzzlePrefetchForTests();
});

describe("puzzlePrefetch", () => {
  it("dedupes in-flight fetches for the same puzzle number", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return { items: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }] };
    };
    prefetchCommittedPuzzle(21, fetcher);
    prefetchCommittedPuzzle(21, fetcher);
    const a = takePrefetchedPuzzle(21);
    const b = takePrefetchedPuzzle(21);
    assert.ok(a && b);
    assert.equal(await a, await b);
    assert.equal(calls, 1);
  });

  it("ignores a prefetch for a different puzzle number", async () => {
    prefetchCommittedPuzzle(21, async () => ({ items: [] }));
    assert.equal(takePrefetchedPuzzle(22), null);
  });
});

describe("secondsUntilNextPuzzleRoll", () => {
  it("returns a positive TTL under one day", () => {
    const ttl = secondsUntilNextPuzzleRoll(new Date("2026-12-31T18:00:00-06:00"));
    assert.ok(ttl > 0 && ttl <= 86_400);
  });
});

describe("Today's Quest warm path wiring", () => {
  it("prefetches on the title screen and reuses the result on begin", () => {
    assert.match(mainSrc, /warmTodaysQuest/);
    assert.match(mainSrc, /prefetchCommittedPuzzle/);
    assert.match(mainSrc, /takePrefetchedPuzzle/);
    assert.match(mainSrc, /fetchCommittedPuzzleNetwork/);
    assert.match(mainSrc, /cache:\s*["']default["']/);
    assert.match(mainSrc, /is-start-loading/);
  });

  it("caches committed /api/puzzle until the Chicago day rolls", () => {
    assert.match(workerSrc, /jsonPuzzleDay/);
    assert.match(workerSrc, /secondsUntilNextPuzzleRoll/);
    assert.match(workerSrc, /cache-control.*s-maxage/);
    assert.match(workerSrc, /Fast path: committed day/);
  });
});
