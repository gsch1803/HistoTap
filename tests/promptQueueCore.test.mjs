/**
 * Prompt-queue interleave + 2-week forecast helpers (era + difficulty quotas).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  interleaveByEraRatio,
  allocateEraCounts,
  allocateDifficultyCounts,
  buildScheduleForecast,
  countByEra,
  countByDifficulty,
  forecastStartPuzzle,
  naiveGreedyPickDay,
  maxCompleteDaysFromCounts,
  normalizeDifficulties,
  normalizeBankEvent,
  primaryDifficulty,
  DAY_ERA_QUOTA,
  DAY_DIFFICULTY_QUOTA,
  ERA_KEYS,
  QUEUE_DIFFICULTIES,
  EVENTS_PER_DAY,
  FORECAST_DAYS,
  pickNextUnreviewedCard,
  allocateGenerationTargetMix,
  completeDaysCoveredByBank,
  rankErasByApprovedNeed,
  rankErasForNextCard,
} from "../worker/promptQueueCore.js";

/**
 * One valid dual-quota day pattern:
 * DT hard, PH hard, AN medium, MR easy, MR easy → eras 1/1/1/2, diffs 2E/1M/2H
 * @param {number} day
 * @param {string} [suffix]
 */
function balancedDayBank(day, suffix = "") {
  const tag = `${day}${suffix}`;
  return [
    {
      event_id: `dt${tag}`,
      era: "deep_time",
      difficulty: "hard",
      title: `DT ${tag}`,
    },
    {
      event_id: `ph${tag}`,
      era: "prehistory",
      difficulty: "hard",
      title: `PH ${tag}`,
    },
    {
      event_id: `an${tag}`,
      era: "ancient",
      difficulty: "medium",
      title: `AN ${tag}`,
    },
    {
      event_id: `mr${tag}a`,
      era: "more_recent",
      difficulty: "easy",
      title: `MR ${tag}a`,
    },
    {
      event_id: `mr${tag}b`,
      era: "more_recent",
      difficulty: "easy",
      title: `MR ${tag}b`,
    },
  ];
}

/**
 * Bank where era-slot order + first-fit difficulty strands a valid day:
 * DT lists hard before easy; taking hard first exhausts hard quota before
 * AN/PH hard slots are filled. Valid day still exists if DT takes easy.
 */
function greedyTrapBank() {
  return [
    {
      event_id: "dt_hard",
      era: "deep_time",
      difficulty: "hard",
      title: "DT hard",
    },
    {
      event_id: "dt_easy",
      era: "deep_time",
      difficulty: "easy",
      title: "DT easy",
    },
    {
      event_id: "ph_medium",
      era: "prehistory",
      difficulty: "medium",
      title: "PH medium",
    },
    {
      event_id: "an_hard",
      era: "ancient",
      difficulty: "hard",
      title: "AN hard",
    },
    {
      event_id: "mr_easy",
      era: "more_recent",
      difficulty: "easy",
      title: "MR easy",
    },
    {
      event_id: "mr_hard",
      era: "more_recent",
      difficulty: "hard",
      title: "MR hard",
    },
  ];
}

function assertDayQuotas(day) {
  assert.equal(day.eventIds.length, EVENTS_PER_DAY);
  assert.equal(day.source, "bank");
  const eraCounts = countByEra(
    day.eras.map((era, i) => ({ era, difficulty: day.difficulties[i] }))
  );
  assert.deepEqual(eraCounts, { ...DAY_ERA_QUOTA });
  const diffCounts = countByDifficulty(
    day.difficulties.map((difficulty) => ({ difficulty }))
  );
  assert.deepEqual(diffCounts, { ...DAY_DIFFICULTY_QUOTA });
  // In-game order is always easy/easy/medium/hard/hard.
  assert.deepEqual(day.difficulties, [
    "easy",
    "easy",
    "medium",
    "hard",
    "hard",
  ]);
}

describe("promptQueueCore interleave", () => {
  it("interleaves ~20/20/20/40 without changing card text", () => {
    const items = [];
    for (let i = 0; i < 18; i++)
      items.push({ id: `dt${i}`, era: "deep_time", event: `DT ${i}` });
    for (let i = 0; i < 19; i++)
      items.push({ id: `ph${i}`, era: "prehistory", event: `PH ${i}` });
    for (let i = 0; i < 19; i++)
      items.push({ id: `an${i}`, era: "ancient", event: `AN ${i}` });
    for (let i = 0; i < 37; i++)
      items.push({ id: `mr${i}`, era: "more_recent", event: `MR ${i}` });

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

  it("allocateDifficultyCounts matches per-day 2/1/2", () => {
    assert.deepEqual(allocateDifficultyCounts(14), {
      easy: 28,
      medium: 14,
      hard: 28,
    });
  });
});

describe("promptQueueCore dual-quota forecast", () => {
  it("fills full days meeting both 2/1/1/1 eras and 2/1/2 difficulties", () => {
    const bank = [];
    for (let d = 0; d < 12; d++) bank.push(...balancedDayBank(d));

    const built = buildScheduleForecast({
      startPuzzleNumber: 14,
      liveSchedule: {
        "14": ["a", "b", "c", "d", "e"],
        "15": ["f", "g", "h", "i", "j"],
      },
      bank,
      forecastDays: FORECAST_DAYS,
      eventsPerDay: EVENTS_PER_DAY,
    });

    assert.equal(built.days.length, 14);
    assert.equal(built.days[0].source, "live");
    assert.equal(built.days[1].source, "live");
    const bankDays = built.days.filter((d) => d.source !== "live");
    assert.equal(bankDays.length, 12);
    for (const day of bankDays) assertDayQuotas(day);
    assert.equal(built.bankSlotsFilled, 60);
    assert.equal(built.shortage.needsBackfill, false);
    assert.equal(built.shortage.completeDaysFilled, 12);
  });

  it("keeps live days and reports era + difficulty shortage when bank is short", () => {
    const bank = [];
    for (let d = 0; d < 10; d++) bank.push(...balancedDayBank(d));
    // 50 events / 10 complete days — not enough for 12 unscheduled days (60).

    const built = buildScheduleForecast({
      startPuzzleNumber: 14,
      liveSchedule: {
        "14": ["a", "b", "c", "d", "e"],
        "15": ["f", "g", "h", "i", "j"],
      },
      bank,
      forecastDays: FORECAST_DAYS,
      eventsPerDay: EVENTS_PER_DAY,
    });

    assert.equal(built.bankSlotsTarget, 12 * 5);
    assert.equal(built.bankSlotsFilled, 50);
    assert.equal(built.shortage.needsBackfill, true);
    assert.equal(built.shortage.shortSlots, 10);
    assert.equal(built.shortage.completeDaysFilled, 10);
    assert.equal(built.shortage.shortByEra.deep_time, 2);
    assert.equal(built.shortage.shortByEra.more_recent, 4);
    assert.equal(built.shortage.shortByDifficulty.easy, 4);
    assert.equal(built.shortage.shortByDifficulty.medium, 2);
    assert.equal(built.shortage.shortByDifficulty.hard, 4);
    assert.match(built.shortage.message, /By era:/i);
    assert.match(built.shortage.message, /By difficulty:/i);
  });

  it("finds a valid day when naive greedy era-by-era picking fails", () => {
    const bank = greedyTrapBank();
    assert.equal(
      naiveGreedyPickDay(bank),
      null,
      "naive greedy should strand this inventory"
    );

    const built = buildScheduleForecast({
      startPuzzleNumber: 20,
      liveSchedule: {},
      bank,
      forecastDays: 1,
      eventsPerDay: EVENTS_PER_DAY,
    });

    assert.equal(built.days.length, 1);
    assertDayQuotas(built.days[0]);
    assert.deepEqual(new Set(built.days[0].eventIds), new Set([
      "dt_easy",
      "ph_medium",
      "an_hard",
      "mr_easy",
      "mr_hard",
    ]));
    assert.ok(!built.days[0].eventIds.includes("dt_hard"));
  });

  it("partial days never exceed era or difficulty quotas", () => {
    // Only enough stock for a partial: 1 MR easy, 1 DT hard, 1 PH hard — no AN/medium.
    const bank = [
      {
        event_id: "mr1",
        era: "more_recent",
        difficulty: "easy",
        title: "MR1",
      },
      {
        event_id: "mr2",
        era: "more_recent",
        difficulty: "easy",
        title: "MR2",
      },
      {
        event_id: "mr3",
        era: "more_recent",
        difficulty: "easy",
        title: "MR3",
      },
      {
        event_id: "dt1",
        era: "deep_time",
        difficulty: "hard",
        title: "DT1",
      },
      {
        event_id: "ph1",
        era: "prehistory",
        difficulty: "hard",
        title: "PH1",
      },
      {
        event_id: "ph2",
        era: "prehistory",
        difficulty: "hard",
        title: "PH2",
      },
    ];

    const built = buildScheduleForecast({
      startPuzzleNumber: 30,
      liveSchedule: {},
      bank,
      forecastDays: 2,
      eventsPerDay: EVENTS_PER_DAY,
    });

    for (const day of built.days) {
      assert.ok(day.source === "partial" || day.source === "empty");
      assert.ok(day.eventIds.length < EVENTS_PER_DAY);
      const eras = countByEra(day.eras.map((era) => ({ era })));
      const diffs = countByDifficulty(
        day.difficulties.map((difficulty) => ({ difficulty }))
      );
      for (const era of ERA_KEYS) {
        assert.ok(
          eras[era] <= DAY_ERA_QUOTA[era],
          `${era} quota exceeded on day ${day.puzzleNumber}`
        );
      }
      for (const d of QUEUE_DIFFICULTIES) {
        assert.ok(
          diffs[d] <= DAY_DIFFICULTY_QUOTA[d],
          `${d} quota exceeded on day ${day.puzzleNumber}`
        );
      }
    }

    // Across both days, never schedule a 3rd more_recent on one day or 3rd easy, etc.
    const first = built.days[0];
    assert.ok(first.eventIds.length >= 3, "should fill several quota-legal slots");
    assert.ok(first.eras.filter((e) => e === "more_recent").length <= 2);
    assert.ok(first.eras.filter((e) => e === "prehistory").length <= 1);
    assert.ok(first.difficulties.filter((d) => d === "easy").length <= 2);
    assert.ok(first.difficulties.filter((d) => d === "hard").length <= 2);
  });

  it("reports shape mismatch when totals remain but era×difficulty blocks fills", () => {
    // Plenty of easy more_recent left over, but missing the mix for another day.
    const bank = [
      ...balancedDayBank(0),
      {
        event_id: "extra_mr_easy_1",
        era: "more_recent",
        difficulty: "easy",
        title: "extra",
      },
      {
        event_id: "extra_mr_easy_2",
        era: "more_recent",
        difficulty: "easy",
        title: "extra2",
      },
      {
        event_id: "extra_mr_easy_3",
        era: "more_recent",
        difficulty: "easy",
        title: "extra3",
      },
    ];

    const built = buildScheduleForecast({
      startPuzzleNumber: 40,
      liveSchedule: {},
      bank,
      forecastDays: 2,
      eventsPerDay: EVENTS_PER_DAY,
    });

    assert.equal(built.days[0].source, "bank");
    assertDayQuotas(built.days[0]);
    assert.ok(
      built.days[1].source === "partial" || built.days[1].source === "empty"
    );
    assert.equal(built.shortage.needsBackfill, true);
    assert.equal(built.shortage.shapeMismatch, true);
    assert.ok(built.shortage.remainingUnusedCount > 0);
    assert.match(built.shortage.message, /era×difficulty mix/i);
    assert.ok(built.shortage.shortByDifficulty.hard > 0);
    assert.ok(built.shortage.shortByEra.deep_time > 0);
  });

  it("maxCompleteDaysFromCounts matches dual-quota limits", () => {
    const counts = {
      deep_time: { easy: 0, medium: 0, hard: 2 },
      prehistory: { easy: 0, medium: 0, hard: 2 },
      ancient: { easy: 0, medium: 2, hard: 0 },
      more_recent: { easy: 4, medium: 0, hard: 0 },
    };
    assert.equal(maxCompleteDaysFromCounts(counts), 2);

    const trapped = {
      deep_time: { easy: 1, medium: 0, hard: 1 },
      prehistory: { easy: 0, medium: 1, hard: 0 },
      ancient: { easy: 0, medium: 0, hard: 1 },
      more_recent: { easy: 1, medium: 0, hard: 1 },
    };
    assert.equal(maxCompleteDaysFromCounts(trapped), 1);
  });

  it("forecastStartPuzzle is the day after current", () => {
    assert.equal(forecastStartPuzzle(13), 14);
  });

  it("ignores bank rows without a valid difficulty", () => {
    const bank = balancedDayBank(0).map((row, i) =>
      i === 0 ? { ...row, difficulty: "" } : row
    );
    const built = buildScheduleForecast({
      startPuzzleNumber: 50,
      liveSchedule: {},
      bank,
      forecastDays: 1,
      eventsPerDay: EVENTS_PER_DAY,
    });
    assert.ok(built.days[0].source !== "bank");
    assert.ok(built.days[0].eventIds.length < 5);
  });

  it("normalizes legacy single difficulty and multi-difficulty inputs", () => {
    assert.deepEqual(normalizeDifficulties("hard"), ["hard"]);
    assert.deepEqual(normalizeDifficulties(["hard", "easy"]), ["easy", "hard"]);
    assert.deepEqual(normalizeDifficulties("easy,medium"), ["easy", "medium"]);
    assert.deepEqual(
      normalizeDifficulties({ difficulty: "medium" }),
      ["medium"]
    );
    assert.equal(primaryDifficulty(["medium", "hard"]), "medium");
    const legacy = normalizeBankEvent({
      event_id: "x",
      era: "ancient",
      difficulty: "hard",
      title: "X",
    });
    assert.deepEqual(legacy?.difficulties, ["hard"]);
    const multi = normalizeBankEvent({
      event_id: "y",
      era: "ancient",
      difficulties: ["hard", "easy"],
      title: "Y",
    });
    assert.deepEqual(multi?.difficulties, ["easy", "hard"]);
    assert.equal(multi?.difficulty, "easy");
  });

  it("lets a multi-difficulty card flex into the needed day slot", () => {
    // Only complete day is DT hard, PH hard, AN medium, MR easy, MR easy.
    // If AN were easy-only, the day would be 3 easy / 0 medium / 2 hard — invalid.
    const bank = [
      {
        event_id: "dt_h",
        era: "deep_time",
        difficulty: "hard",
        title: "DT",
      },
      {
        event_id: "ph_h",
        era: "prehistory",
        difficulty: "hard",
        title: "PH",
      },
      {
        event_id: "an_em",
        era: "ancient",
        difficulties: ["easy", "medium"],
        title: "AN flex",
      },
      {
        event_id: "mr_e1",
        era: "more_recent",
        difficulty: "easy",
        title: "MR e1",
      },
      {
        event_id: "mr_e2",
        era: "more_recent",
        difficulty: "easy",
        title: "MR e2",
      },
    ];

    const built = buildScheduleForecast({
      startPuzzleNumber: 60,
      liveSchedule: {},
      bank,
      forecastDays: 1,
      eventsPerDay: EVENTS_PER_DAY,
    });

    assertDayQuotas(built.days[0]);
    const anIdx = built.days[0].eventIds.indexOf("an_em");
    assert.ok(anIdx >= 0);
    assert.equal(built.days[0].difficulties[anIdx], "medium");
    assert.deepEqual(built.days[0].allowedDifficulties[anIdx], [
      "easy",
      "medium",
    ]);
  });

  it("builds a full 93-card mixed bank forecast quickly", () => {
    const eras = [
      "deep_time",
      "prehistory",
      "ancient",
      "more_recent",
      "more_recent",
    ];
    const sets = [
      ["easy"],
      ["medium"],
      ["hard"],
      ["easy", "medium"],
      ["medium", "hard"],
      ["easy", "hard"],
      ["easy", "medium", "hard"],
    ];
    /** @type {Array<Record<string, unknown>>} */
    const bank = [];
    for (let i = 0; i < 93; i++) {
      const diffs = sets[i % sets.length];
      bank.push({
        event_id: `full${i}`,
        era: eras[i % eras.length],
        title: `Full ${i}`,
        difficulty: diffs[0],
        difficulties: diffs,
      });
    }
    const t0 = performance.now();
    const built = buildScheduleForecast({
      startPuzzleNumber: 1,
      liveSchedule: {},
      bank,
      forecastDays: FORECAST_DAYS,
      eventsPerDay: EVENTS_PER_DAY,
    });
    const ms = performance.now() - t0;
    assert.equal(built.days.length, FORECAST_DAYS);
    assert.ok(
      built.shortage.completeDaysFilled >= 1,
      "should form at least one complete day"
    );
    assert.ok(
      ms < 350,
      `forecast for 93 mixed cards took ${ms.toFixed(1)}ms (want <350ms; pre-fix was multi-second)`
    );
  });

  it("picks next unreviewed card from the most underrepresented era", () => {
    const approved = [
      { era: "more_recent", difficulty: "easy" },
      { era: "more_recent", difficulty: "easy" },
      { era: "deep_time", difficulty: "hard" },
      { era: "prehistory", difficulty: "hard" },
      { era: "ancient", difficulty: "medium" },
    ];
    // Equal coverage for one day → next era by stable ERA_KEYS when ratios match.
    // Over-supply more_recent so deep_time/prehistory/ancient stay preferred.
    const approvedSkewed = [
      ...approved,
      { era: "more_recent", difficulty: "easy" },
      { era: "more_recent", difficulty: "hard" },
    ];
    const unreviewed = [
      { id: "mr_z", era: "more_recent" },
      { id: "an_b", era: "ancient" },
      { id: "an_a", era: "ancient" },
      { id: "dt_a", era: "deep_time" },
    ];
    const next = pickNextUnreviewedCard(unreviewed, approvedSkewed);
    assert.equal(next?.id, "dt_a");
    const ranked = rankErasByApprovedNeed(approvedSkewed);
    assert.equal(ranked[0], "deep_time");
  });

  it("falls through to another era when preferred pool is empty", () => {
    const approved = [{ era: "more_recent", difficulty: "easy" }];
    const unreviewed = [
      { id: "mr_a", era: "more_recent" },
      { id: "an_a", era: "ancient" },
    ];
    // deep_time is most needed but empty → prehistory empty → ancient
    const next = pickNextUnreviewedCard(unreviewed, approved);
    assert.equal(next?.id, "an_a");
  });

  it("uses forecast shortage eras over raw approved ratios (live Chaeronea bug)", () => {
    // Mirrors Dec 29 live: approved ancient slightly below quota ratio, but
    // forecast shortage is only more_recent (shortByEra more_recent:4).
    const approved = [
      ...Array.from({ length: 17 }, () => ({
        era: "deep_time",
        difficulty: "hard",
      })),
      ...Array.from({ length: 17 }, () => ({
        era: "prehistory",
        difficulty: "hard",
      })),
      ...Array.from({ length: 16 }, () => ({
        era: "ancient",
        difficulty: "medium",
      })),
      ...Array.from({ length: 33 }, () => ({
        era: "more_recent",
        difficulty: "easy",
      })),
    ];
    const shortage = {
      needsBackfill: true,
      shortByEra: {
        deep_time: 0,
        prehistory: 0,
        ancient: 0,
        more_recent: 4,
      },
      shortByDifficulty: { easy: 4, medium: 0, hard: 0 },
    };
    assert.equal(rankErasByApprovedNeed(approved)[0], "ancient");
    assert.equal(rankErasForNextCard(approved, shortage)[0], "more_recent");

    const unreviewed = [
      { id: "chaeronea", era: "ancient" },
      { id: "an_b", era: "ancient" },
      { id: "mr_easy", era: "more_recent", preselectedDifficulties: ["easy"] },
      { id: "mr_hard", era: "more_recent", preselectedDifficulties: ["hard"] },
      { id: "mr_unk", era: "more_recent" },
    ];
    // Without shortage → ancient (raw ratio). With shortage → more_recent,
    // and among those prefer known easy (short difficulty).
    assert.equal(pickNextUnreviewedCard(unreviewed, approved)?.id, "an_b");
    const next = pickNextUnreviewedCard(unreviewed, approved, shortage);
    assert.equal(next?.id, "mr_easy");
  });

  it("falls back to quota ratios when shortage eras are all zero", () => {
    const approved = [
      { era: "more_recent", difficulty: "easy" },
      { era: "more_recent", difficulty: "easy" },
      { era: "more_recent", difficulty: "hard" },
      { era: "ancient", difficulty: "medium" },
    ];
    const shortage = {
      shortByEra: {
        deep_time: 0,
        prehistory: 0,
        ancient: 0,
        more_recent: 0,
      },
      shortByDifficulty: { easy: 0, medium: 0, hard: 0 },
    };
    const unreviewed = [
      { id: "mr_a", era: "more_recent" },
      { id: "dt_a", era: "deep_time" },
    ];
    const next = pickNextUnreviewedCard(unreviewed, approved, shortage);
    assert.equal(next?.id, "dt_a");
  });

  it("allocates generation mix toward underrepresented eras", () => {
    const mix = allocateGenerationTargetMix(
      20,
      { more_recent: 40, deep_time: 2, prehistory: 2, ancient: 2 },
      { more_recent: 10, deep_time: 0, prehistory: 0, ancient: 0 }
    );
    const sum = ERA_KEYS.reduce((s, k) => s + mix[k], 0);
    assert.equal(sum, 20);
    assert.ok(
      mix.deep_time + mix.prehistory + mix.ancient > mix.more_recent,
      `expected short eras to get more than more_recent, got ${JSON.stringify(mix)}`
    );
  });

  it("completeDaysCoveredByBank matches forecast complete days", () => {
    const bank = [
      ...balancedDayBank(1),
      ...balancedDayBank(2),
      ...balancedDayBank(3),
    ];
    assert.equal(completeDaysCoveredByBank(bank, 14), 3);
  });

  it("does not double-count multi-difficulty cards in shortage fills", () => {
    const bank = [
      {
        event_id: "dt_h",
        era: "deep_time",
        difficulties: ["easy", "medium", "hard"],
        title: "DT",
      },
      {
        event_id: "ph_h",
        era: "prehistory",
        difficulties: ["easy", "medium", "hard"],
        title: "PH",
      },
      {
        event_id: "an_h",
        era: "ancient",
        difficulties: ["easy", "medium", "hard"],
        title: "AN",
      },
      {
        event_id: "mr_a",
        era: "more_recent",
        difficulties: ["easy", "medium", "hard"],
        title: "MR a",
      },
      {
        event_id: "mr_b",
        era: "more_recent",
        difficulties: ["easy", "medium", "hard"],
        title: "MR b",
      },
    ];

    const built = buildScheduleForecast({
      startPuzzleNumber: 70,
      liveSchedule: {},
      bank,
      forecastDays: 2,
      eventsPerDay: EVENTS_PER_DAY,
    });

    assertDayQuotas(built.days[0]);
    assert.equal(built.shortage.completeDaysFilled, 1);
    // One card fills exactly one assigned difficulty slot.
    assert.equal(
      QUEUE_DIFFICULTIES.reduce(
        (s, d) => s + (built.shortage.shortByDifficulty[d] || 0),
        0
      ),
      5
    );
    assert.equal(built.shortage.shortSlots, 5);
  });
});
