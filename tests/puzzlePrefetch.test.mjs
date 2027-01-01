/**
 * Title-screen prefetch for today's committed puzzle.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, beforeEach } from "node:test";
import {
  prefetchCommittedPuzzle,
  takePrefetchedPuzzle,
  clearPrefetchedPuzzle,
  puzzleItemsHaveWikiMedia,
  resetPuzzlePrefetchForTests,
} from "../src/puzzlePrefetch.js";
import { secondsUntilNextPuzzleRoll } from "../worker/promptQueueCore.js";
import {
  dayEventsHaveWikiMedia,
  playableHasWikiMedia,
  applyWikiToPlayableEvent,
  enrichDayEventsWikiFromStore,
} from "../worker/wikiMedia.js";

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
    assert.match(mainSrc, /cache:\s*["']no-store["']/);
    assert.match(mainSrc, /set\(\s*["']v["']\s*,\s*["']wiki1["']\s*\)/);
    assert.match(mainSrc, /puzzleItemsHaveWikiMedia/);
    assert.match(mainSrc, /clearPrefetchedPuzzle/);
    assert.match(mainSrc, /is-start-loading/);
  });

  it("caches committed /api/puzzle only when wiki media is complete", () => {
    assert.match(workerSrc, /jsonPuzzleDay/);
    assert.match(workerSrc, /secondsUntilNextPuzzleRoll/);
    assert.match(workerSrc, /cache-control.*s-maxage/);
    assert.match(workerSrc, /enrichDayEventsWikiFromStore/);
    assert.match(workerSrc, /private, no-store/);
    assert.match(workerSrc, /wikiComplete/);
  });
});

describe("puzzle wiki media helpers", () => {
  it("detects missing vs filled wiki on playable events", () => {
    assert.equal(
      playableHasWikiMedia({ source: { url: "" }, image: { src: "" } }),
      false
    );
    const filled = applyWikiToPlayableEvent(
      { source: { url: "" }, image: { src: "" }, title: "x" },
      {
        articleTitle: "Trafalgar",
        articleUrl: "https://en.wikipedia.org/wiki/Battle_of_Trafalgar",
        images: [{ src: "https://example.com/t.jpg" }],
        selectedIndex: 0,
        status: "ok",
      }
    );
    assert.equal(playableHasWikiMedia(filled), true);
    assert.equal(dayEventsHaveWikiMedia([filled, filled, filled, filled, filled]), true);
    assert.equal(
      puzzleItemsHaveWikiMedia([
        filled,
        filled,
        filled,
        filled,
        { source: { url: "" }, image: { src: "" } },
      ]),
      false
    );
  });

  it("rehydrates committed events from bank/card payloads without Wikipedia", async () => {
    const bankPayload = JSON.stringify({
      wiki: {
        articleTitle: "Russian Revolution",
        articleUrl: "https://en.wikipedia.org/wiki/Russian_Revolution",
        selectedIndex: 0,
        status: "ok",
        images: [{ src: "https://example.com/rr.jpg", license: "PD" }],
      },
    });
    /** @type {Map<string, string>} */
    const bank = new Map([["dual100a_44", bankPayload]]);
    const env = {
      DB: {
        prepare(sql) {
          const n = String(sql).replace(/\s+/g, " ");
          return {
            bind(...args) {
              this._args = args;
              return this;
            },
            async first() {
              if (/FROM event_bank/i.test(n)) {
                const id = this._args[0];
                return bank.has(id) ? { payload_json: bank.get(id) } : null;
              }
              if (/FROM prompt_queue_cards/i.test(n)) return null;
              return null;
            },
            async run() {
              if (/UPDATE committed_schedule/i.test(n)) {
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 0 } };
            },
          };
        },
      },
    };
    const day = {
      puzzleNumber: 22,
      events: [
        {
          id: "dual100a_44",
          title: "Russian Revolution begins",
          event: "When did the Russian Revolution begin?",
          source: { title: "x", url: "" },
          image: { src: "", alt: "x" },
        },
        {
          id: "missing_wiki",
          title: "No wiki yet",
          event: "When?",
          source: { url: "" },
          image: { src: "" },
        },
      ],
    };
    const result = await enrichDayEventsWikiFromStore(env, day);
    assert.equal(result.patched, 1);
    assert.equal(result.missing.length, 1);
    assert.equal(result.missing[0].id, "missing_wiki");
    assert.match(String(result.day.events[0].source.url), /Russian_Revolution/);
    assert.equal(result.day.events[0].image.src, "https://example.com/rr.jpg");
  });

  it("clearPrefetchedPuzzle drops a stale in-memory prefetch", async () => {
    prefetchCommittedPuzzle(22, async () => ({
      items: [{ source: { url: "" }, image: { src: "" } }],
    }));
    assert.ok(takePrefetchedPuzzle(22));
    clearPrefetchedPuzzle();
    assert.equal(takePrefetchedPuzzle(22), null);
  });
});
