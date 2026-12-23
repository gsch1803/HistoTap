/**
 * Prompt-queue interleave + 2-week forecast helpers.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  interleaveByEraRatio,
  allocateEraCounts,
  buildScheduleForecast,
  countByEra,
  forecastStartPuzzle,
  ERA_KEYS,
  EVENTS_PER_DAY,
  FORECAST_DAYS,
} from "../worker/promptQueueCore.js";

describe("promptQueueCore interleave", () => {
  it("interleaves ~20/20/20/40 without changing card text", () => {
    const items = [];
    for (let i = 0; i < 18; i++) items.push({ id: `dt${i}`, era: "deep_time", event: `DT ${i}` });
    for (let i = 0; i < 19; i++) items.push({ id: `ph${i}`, era: "prehistory", event: `PH ${i}` });
    for (let i = 0; i < 19; i++) items.push({ id: `an${i}`, era: "ancient", event: `AN ${i}` });
    for (let i = 0; i < 37; i++) items.push({ id: `mr${i}`, era: "more_recent", event: `MR ${i}` });

    const out = interleaveByEraRatio(items);
    assert.equal(out.length, 93);
    assert.deepEqual(
      new Set(out.map((x) => x.id)),
      new Set(items.map((x) => x.id))
    );
    assert.deepEqual(countByEra(out), {
      deep_time: 18,
      prehistory: 19,
      ancient: 19,
      more_recent: 37,
    });
    // First 10 should be the DT/PH/AN/MR/MR pattern twice.
    assert.deepEqual(
      out.slice(0, 10).map((x) => x.era),
      [
        "deep_time",
        "prehistory",
        "ancient",
        "more_recent",
        "more_recent",
        "deep_time",
        "prehistory",
        "ancient",
        "more_recent",
        "more_recent",
      ]
    );
    // Text unchanged
    const byId = Object.fromEntries(items.map((x) => [x.id, x]));
    for (const card of out) {
      assert.equal(card.event, byId[card.id].event);
    }
  });

  it("allocateEraCounts matches 14*5 = 70 targets", () => {
    const counts = allocateEraCounts(70);
    assert.equal(
      ERA_KEYS.reduce((s, k) => s + counts[k], 0),
      70
    );
    assert.deepEqual(counts, {
      deep_time: 14,
      prehistory: 14,
      ancient: 14,
      more_recent: 28,
    });
  });
});

describe("promptQueueCore forecast", () => {
  it("keeps live schedule days and fills gaps from bank; reports shortage", () => {
    const live = {
      "14": ["a", "b", "c", "d", "e"],
      "15": ["f", "g", "h", "i", "j"],
    };
    const bank = [];
    for (let i = 0; i < 10; i++) {
      bank.push({ event_id: `dt${i}`, era: "deep_time", title: `DT ${i}` });
      bank.push({ event_id: `ph${i}`, era: "prehistory", title: `PH ${i}` });
      bank.push({ event_id: `an${i}`, era: "ancient", title: `AN ${i}` });
      bank.push({ event_id: `mr${i}a`, era: "more_recent", title: `MR ${i}a` });
      bank.push({ event_id: `mr${i}b`, era: "more_recent", title: `MR ${i}b` });
    }
    // 50 bank events — not enough for 12 unscheduled days (60 slots).
    const built = buildScheduleForecast({
      startPuzzleNumber: 14,
      liveSchedule: live,
      bank,
      forecastDays: FORECAST_DAYS,
      eventsPerDay: EVENTS_PER_DAY,
    });

    assert.equal(built.days.length, 14);
    assert.equal(built.days[0].source, "live");
    assert.deepEqual(built.days[0].eventIds, ["a", "b", "c", "d", "e"]);
    assert.equal(built.days[1].source, "live");
    assert.equal(built.bankSlotsTarget, 12 * 5);
    assert.equal(built.bankSlotsFilled, 50);
    assert.equal(built.shortage.needsBackfill, true);
    assert.equal(built.shortage.shortSlots, 10);
    assert.match(built.shortage.message, /need/i);
  });

  it("forecastStartPuzzle is the day after current", () => {
    assert.equal(forecastStartPuzzle(13), 14);
  });
});
