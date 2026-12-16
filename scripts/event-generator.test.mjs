import test from "node:test";
import assert from "node:assert/strict";
import {
  allocateEraCounts,
  buildSeenLookup,
  lintPrompt,
  normalizeKey,
  noveltyHit,
} from "./lib/eventGeneratorShared.mjs";
import {
  applyFeedback,
  isBannedCandidate,
  banLookupFromPack,
  parseFeedbackLine,
  resolveBanId,
} from "./lib/eventFeedback.mjs";

test("allocateEraCounts n=10 → 2/2/2/4", () => {
  const c = allocateEraCounts(10);
  assert.deepEqual(c, {
    deep_time: 2,
    prehistory: 2,
    ancient: 2,
    more_recent: 4,
  });
  assert.equal(Object.values(c).reduce((a, b) => a + b, 0), 10);
});

test("allocateEraCounts n=5 sums to 5", () => {
  const c = allocateEraCounts(5);
  assert.equal(Object.values(c).reduce((a, b) => a + b, 0), 5);
});

test("normalizeKey strips punctuation and case", () => {
  assert.equal(normalizeKey("Qin — Unify China!"), "qin unify china");
});

test("noveltyHit matches aliases", () => {
  const lookup = buildSeenLookup({
    events: [
      {
        id: "n22_gps",
        title: "GPS",
        aliases: ["Global Positioning System"],
      },
    ],
  });
  assert.equal(noveltyHit({ title: "Global Positioning System" }, lookup).hit, true);
  assert.equal(noveltyHit({ title: "Invention of the seismograph" }, lookup).hit, false);
});

test("lintPrompt catches em dashes and bans", () => {
  assert.deepEqual(lintPrompt("When — did it happen?"), ["em_dash"]);
  assert.ok(lintPrompt("When was X first invented?").includes("first_invented"));
  assert.ok(lintPrompt("centuries before Gutenberg").includes("date_compare"));
  assert.deepEqual(lintPrompt("When was paper invented in China?"), []);
});

test("resolveBanId maps too obscure → obscure", () => {
  const pack = {
    bans: [{ id: "obscure", tags: ["too_obscure"], rule: "Skip obscure" }],
  };
  assert.equal(resolveBanId("too obscure", pack), "obscure");
  assert.equal(resolveBanId("specialist", pack), "obscure");
});

test("parseFeedbackLine accepts tag: title", () => {
  const e = parseFeedbackLine("too obscure: Battle of the Granicus");
  assert.equal(e.title, "Battle of the Granicus");
  assert.match(e.tag.toLowerCase(), /obscure/);
});

test("applyFeedback updates pack bans + seen", () => {
  const tastePack = {
    version: 2,
    hardNo: [],
    bans: [
      {
        id: "obscure",
        tags: ["obscure", "too_obscure"],
        rule: "Skip obscure / specialist events",
      },
    ],
    bannedEvents: [],
  };
  const seen = { version: 1, events: [] };
  const log = { version: 1, entries: [] };
  const { tastePack: next, seen: nextSeen, applied } = applyFeedback({
    entries: [{ title: "Battle of the Granicus", tag: "too obscure", note: "too obscure" }],
    tastePack,
    seen,
    log,
  });
  assert.equal(applied.length, 1);
  assert.equal(applied[0].banId, "obscure");
  assert.ok(next.bannedEvents.some((b) => b.title === "Battle of the Granicus"));
  assert.ok(next.hardNo.some((h) => /obscure/i.test(h)));
  assert.ok(nextSeen.events.some((e) => e.title === "Battle of the Granicus"));
  const lookup = banLookupFromPack(next);
  assert.equal(
    isBannedCandidate({ title: "Battle of the Granicus" }, lookup).hit,
    true
  );
});
