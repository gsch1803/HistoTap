/**
 * Committed bank days + today-only fallback for the live game.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseDateLabelToAnswer,
  bankRowToPlayableEvent,
  buildFallbackDaySelection,
  nextCommitPuzzle,
  maxScheduledPuzzle,
  committedDayLabel,
  ensureFallbackDayForToday,
  commitCompleteDaysFromBank,
  getCommittedDay,
  ensureCommittedScheduleSchema,
  uncommitFutureDaysContaining,
  listCommittedDays,
} from "../worker/committedSchedule.js";
import { withFixedCategory } from "../src/categoryLabel.js";
import { puzzleNumberForNow, FORECAST_DAYS } from "../worker/promptQueueCore.js";

function bankCard(id, era, difficulty, extra = {}) {
  const diffs = Array.isArray(difficulty) ? difficulty : [difficulty];
  return {
    event_id: id,
    era,
    title: id,
    prompt: `When did ${id}?`,
    anecdote_pick: "anecdote",
    anecdote_text: `Story for ${id}`,
    difficulty: diffs[0],
    difficulties: diffs,
    date_label: extra.date || "1066",
    theme: "culture",
    payload_json: JSON.stringify({
      card: { date: extra.date || "1066", traditional_anecdote: `Story for ${id}` },
    }),
    ...extra,
  };
}

function unreviewedCard(id, era, date = "1066") {
  return {
    id,
    event_id: id,
    event: id,
    era,
    date,
    date_label: date,
    theme: "culture",
    prompt: `When did ${id}?`,
    modern_significance: `Modern ${id}`,
    traditional_anecdote: `Traditional ${id}`,
  };
}

/** Minimal in-memory D1 stub for committed_schedule + optional card updates. */
function makeDb() {
  /** @type {Map<number, Record<string, unknown>>} */
  const committed = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const cards = new Map();

  function exec(sql, args = []) {
    const n = String(sql).replace(/\s+/g, " ").trim();
    if (/^CREATE TABLE IF NOT EXISTS committed_schedule/i.test(n)) {
      return { meta: { changes: 0 } };
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(n)) {
      return { meta: { changes: 0 } };
    }
    if (/^ALTER TABLE/i.test(n)) {
      return { meta: { changes: 0 } };
    }
    if (/^INSERT INTO committed_schedule/i.test(n)) {
      const puzzle = Number(args[0]);
      if (!committed.has(puzzle)) {
        committed.set(puzzle, {
          puzzle_number: puzzle,
          event_ids_json: args[1],
          events_json: args[2],
          source: args[3],
          unreviewed_ids_json: args[4],
          meta_json: args[5],
          committed_at: args[6],
          updated_at: args[7],
        });
      }
      return { meta: { changes: 1 } };
    }
    if (/^DELETE FROM committed_schedule/i.test(n)) {
      committed.delete(Number(args[0]));
      return { meta: { changes: 1 } };
    }
    if (/FROM committed_schedule WHERE puzzle_number = \?/i.test(n)) {
      const row = committed.get(Number(args[0]));
      return { results: row ? [row] : [] };
    }
    if (/FROM committed_schedule/i.test(n)) {
      return {
        results: [...committed.values()].sort(
          (a, b) => Number(a.puzzle_number) - Number(b.puzzle_number)
        ),
      };
    }
    if (/^UPDATE prompt_queue_cards\s+SET used_in_puzzle/i.test(n)) {
      const id = args[3];
      const row = cards.get(id) || { event_id: id };
      row.used_in_puzzle = args[0];
      row.used_in_game_date = args[1];
      row.updated_at = args[2];
      cards.set(id, row);
      return { meta: { changes: 1 } };
    }
    throw new Error(`unhandled sql: ${n.slice(0, 120)}`);
  }

  return {
    committed,
    cards,
    prepare(sql) {
      return {
        _sql: sql,
        _args: [],
        bind(...args) {
          this._args = args;
          return this;
        },
        run() {
          return Promise.resolve(exec(this._sql, this._args));
        },
        all() {
          return Promise.resolve(exec(this._sql, this._args));
        },
        async first() {
          const out = exec(this._sql, this._args);
          return out.results?.[0] || null;
        },
      };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

describe("parseDateLabelToAnswer", () => {
  it("parses mya, BCE, and bare CE years", () => {
    assert.deepEqual(parseDateLabelToAnswer("~444 million years ago"), {
      amount: 444,
      unit: "mya",
    });
    assert.deepEqual(parseDateLabelToAnswer("480 BCE"), {
      amount: 480,
      unit: "BCE",
    });
    assert.deepEqual(parseDateLabelToAnswer("1066"), {
      amount: 1066,
      unit: "CE",
    });
  });
});

describe("bankRowToPlayableEvent", () => {
  it("builds a verified playable event with answer + story", () => {
    const playable = bankRowToPlayableEvent(
      bankCard("e1", "more_recent", "easy"),
      "easy"
    );
    assert.equal(playable.id, "e1");
    assert.equal(playable.difficulty, "easy");
    assert.equal(playable.status, "verified");
    assert.equal(playable.answer.unit, "CE");
    assert.ok(playable.story);
  });

  it("keeps the source theme in storage and serves one TYPES key", () => {
    const playable = bankRowToPlayableEvent(
      bankCard("nh1", "deep_time", "hard", {
        date: "~444 million years ago",
        theme: "Natural history / disasters / extinctions",
      }),
      "hard"
    );
    assert.equal(playable.type, "Natural history / disasters / extinctions");
    assert.equal(withFixedCategory(playable).type, "natural_history");
  });

  it("serves Wikipedia url + selected image from payload.wiki", () => {
    const playable = bankRowToPlayableEvent(
      bankCard("wiki1", "more_recent", "easy", {
        date: "1066",
        payload_json: JSON.stringify({
          traditional_anecdote: "Norman conquest.",
          wiki: {
            articleTitle: "Battle of Hastings",
            articleUrl: "https://en.wikipedia.org/wiki/Battle_of_Hastings",
            selectedIndex: 1,
            status: "ok",
            images: [
              { src: "https://example.com/a.jpg", caption: "A" },
              { src: "https://example.com/b.jpg", caption: "B" },
              { src: "https://example.com/c.jpg", caption: "C" },
            ],
          },
        }),
      }),
      "easy"
    );
    assert.equal(
      playable.source.url,
      "https://en.wikipedia.org/wiki/Battle_of_Hastings"
    );
    assert.equal(playable.image.src, "https://example.com/b.jpg");
    assert.equal(playable.wiki.selectedIndex, 1);
  });
});

describe("fallback day play order", () => {
  it("returns difficulties as easy/easy/medium/hard/hard", () => {
    const approved = [
      bankCard("dt", "deep_time", "hard", { date: "~444 million years ago" }),
      bankCard("ph", "prehistory", "hard", { date: "~10000 years ago" }),
      bankCard("an", "ancient", "medium", { date: "480 BCE" }),
      bankCard("mr1", "more_recent", "easy", { date: "1066" }),
      bankCard("mr2", "more_recent", "easy", { date: "1648" }),
    ];
    const sel = buildFallbackDaySelection(approved, []);
    assert.ok(sel);
    assert.deepEqual(sel.difficulties, [
      "easy",
      "easy",
      "medium",
      "hard",
      "hard",
    ]);
    // Multi-diff-style: assigned slot preserved after reorder.
    assert.equal(sel.eventIds[2], "an");
    assert.ok(sel.eventIds.slice(0, 2).includes("mr1"));
    assert.ok(sel.eventIds.slice(0, 2).includes("mr2"));
  });
});

describe("fallback day selection", () => {
  it("returns null when fewer than 5 usable cards", () => {
    const sel = buildFallbackDaySelection(
      [bankCard("a", "more_recent", "easy")],
      [unreviewedCard("b", "ancient")]
    );
    assert.equal(sel, null);
  });

  it("prefers approved leftovers before unreviewed", () => {
    const approved = [
      bankCard("dt", "deep_time", "hard", { date: "~444 million years ago" }),
      bankCard("ph", "prehistory", "hard", { date: "~10000 years ago" }),
      bankCard("an", "ancient", "medium", { date: "480 BCE" }),
      bankCard("mr1", "more_recent", "easy", { date: "1066" }),
      bankCard("mr2", "more_recent", "easy", { date: "1648" }),
    ];
    const unreviewed = [
      unreviewedCard("u1", "deep_time", "~500 million years ago"),
      unreviewedCard("u2", "prehistory", "~8000 years ago"),
    ];
    const sel = buildFallbackDaySelection(approved, unreviewed);
    assert.ok(sel);
    assert.equal(sel.approvedCount, 5);
    assert.equal(sel.unreviewedCount, 0);
    assert.ok(sel.eventIds.every((id) => !id.startsWith("u")));
  });

  it("fills with unreviewed when approved alone cannot complete a day", () => {
    const approved = [
      bankCard("mr1", "more_recent", "easy", { date: "1066" }),
      bankCard("mr2", "more_recent", "easy", { date: "1648" }),
    ];
    const unreviewed = [
      unreviewedCard("u_dt", "deep_time", "~444 million years ago"),
      unreviewedCard("u_ph", "prehistory", "~10000 years ago"),
      unreviewedCard("u_an", "ancient", "480 BCE"),
      unreviewedCard("u_x", "more_recent", "1900"),
    ];
    const sel = buildFallbackDaySelection(approved, unreviewed);
    assert.ok(sel);
    assert.equal(sel.eventIds.length, 5);
    assert.ok(sel.approvedCount >= 1);
    assert.ok(sel.unreviewedCount >= 1);
    assert.ok(sel.eventIds.includes("mr1") || sel.eventIds.includes("mr2"));
  });

  it("matches era quotas when a complete day is possible", () => {
    const approved = [
      bankCard("dt", "deep_time", ["hard", "medium"], {
        date: "~444 million years ago",
      }),
      bankCard("ph", "prehistory", ["hard", "easy"], {
        date: "~10000 years ago",
      }),
      bankCard("an", "ancient", ["medium", "easy"], { date: "480 BCE" }),
      bankCard("mr1", "more_recent", ["easy", "medium"], { date: "1066" }),
      bankCard("mr2", "more_recent", ["easy", "hard"], { date: "1648" }),
    ];
    const sel = buildFallbackDaySelection(approved, []);
    assert.ok(sel);
    const eras = sel.eras.slice().sort();
    assert.deepEqual(eras, [
      "ancient",
      "deep_time",
      "more_recent",
      "more_recent",
      "prehistory",
    ]);
  });
});

describe("commit helpers", () => {
  it("uncommitFutureDaysContaining drops the hit day and every later day", async () => {
    const db = makeDb();
    const env = { DB: db };
    const today = puzzleNumberForNow(new Date());
    db.committed.set(today, {
      puzzle_number: today,
      event_ids_json: JSON.stringify(["today_card"]),
      events_json: "[]",
      source: "fallback",
      unreviewed_ids_json: "[]",
      meta_json: "{}",
      committed_at: "t",
      updated_at: "t",
    });
    db.committed.set(today + 1, {
      puzzle_number: today + 1,
      event_ids_json: JSON.stringify(["safe_a"]),
      events_json: "[]",
      source: "bank",
      unreviewed_ids_json: "[]",
      meta_json: "{}",
      committed_at: "t",
      updated_at: "t",
    });
    db.committed.set(today + 2, {
      puzzle_number: today + 2,
      event_ids_json: JSON.stringify([
        "gold_n26_cotton_indus",
        "gold_n25_transistor",
      ]),
      events_json: "[]",
      source: "bank",
      unreviewed_ids_json: "[]",
      meta_json: "{}",
      committed_at: "t",
      updated_at: "t",
    });
    db.committed.set(today + 3, {
      puzzle_number: today + 3,
      event_ids_json: JSON.stringify(["later"]),
      events_json: "[]",
      source: "bank",
      unreviewed_ids_json: "[]",
      meta_json: "{}",
      committed_at: "t",
      updated_at: "t",
    });

    const result = await uncommitFutureDaysContaining(env, [
      "gold_n26_cotton_indus",
      "gold_n25_transistor",
    ]);
    assert.equal(result.cutFrom, today + 2);
    assert.deepEqual(result.removed, [today + 2, today + 3]);
    const left = await listCommittedDays(env);
    assert.deepEqual(
      left.map((d) => d.puzzleNumber),
      [today, today + 1]
    );
  });

  it("nextCommitPuzzle is gapless after static + committed", () => {
    assert.equal(nextCommitPuzzle(18, []), 19);
    assert.equal(nextCommitPuzzle(18, [{ puzzleNumber: 19 }]), 20);
    assert.equal(
      nextCommitPuzzle(18, [{ puzzleNumber: 19 }, { puzzleNumber: 21 }]),
      20
    );
  });

  it("maxScheduledPuzzle reads complete static days only", () => {
    assert.equal(
      maxScheduledPuzzle({
        "17": ["a", "b", "c", "d", "e"],
        "18": ["a", "b", "c", "d", "e"],
        "19": ["a"],
      }),
      18
    );
  });

  it("committedDayLabel distinguishes fallback backups", () => {
    assert.match(
      committedDayLabel({
        source: "fallback",
        approvedCount: 3,
        unreviewedCount: 2,
      }),
      /Backup day: 3 approved \+ 2 unreviewed/
    );
    assert.equal(
      committedDayLabel({ source: "bank" }),
      "committed from bank"
    );
  });
});

describe("ensureFallbackDayForToday", () => {
  it("creates a locked fallback for today and is idempotent", async () => {
    const db = makeDb();
    const env = { DB: db };
    await ensureCommittedScheduleSchema(env);
    const today = puzzleNumberForNow(new Date());
    // Static ends before today.
    const staticSchedule = {};
    for (let i = 0; i < Math.min(today, 19); i++) {
      if (i === today) continue;
      staticSchedule[String(i)] = ["a", "b", "c", "d", "e"];
    }
    // Ensure today is not in static.
    delete staticSchedule[String(today)];

    const bank = [
      bankCard("dt", "deep_time", "hard", { date: "~444 million years ago" }),
      bankCard("ph", "prehistory", "hard", { date: "~10000 years ago" }),
    ];
    const unreviewed = [
      unreviewedCard("u_an", "ancient", "480 BCE"),
      unreviewedCard("u_mr1", "more_recent", "1066"),
      unreviewedCard("u_mr2", "more_recent", "1648"),
      unreviewedCard("u_extra", "more_recent", "1900"),
    ];

    const first = await ensureFallbackDayForToday({
      env,
      puzzleNumber: today,
      staticSchedule,
      bank,
      unreviewedCards: unreviewed,
    });
    assert.equal(first.created, true);
    assert.ok(first.day);
    assert.equal(first.day.source, "fallback");
    assert.equal(first.day.events.length, 5);

    const second = await ensureFallbackDayForToday({
      env,
      puzzleNumber: today,
      staticSchedule,
      bank,
      unreviewedCards: unreviewed,
    });
    assert.equal(second.created, false);
    assert.equal(second.reason, "already_committed");
    assert.deepEqual(second.day.eventIds, first.day.eventIds);

    const loaded = await getCommittedDay(env, today);
    assert.deepEqual(loaded.eventIds, first.day.eventIds);
  });

  it("does not create fallback for a future puzzle number", async () => {
    const db = makeDb();
    const env = { DB: db };
    const today = puzzleNumberForNow(new Date());
    const future = today + 3;
    const bank = [
      bankCard("dt", "deep_time", "hard", { date: "~444 million years ago" }),
      bankCard("ph", "prehistory", "hard", { date: "~10000 years ago" }),
      bankCard("an", "ancient", "medium", { date: "480 BCE" }),
      bankCard("mr1", "more_recent", "easy", { date: "1066" }),
      bankCard("mr2", "more_recent", "easy", { date: "1648" }),
    ];
    const result = await ensureFallbackDayForToday({
      env,
      puzzleNumber: future,
      staticSchedule: {},
      bank,
      unreviewedCards: [],
    });
    assert.equal(result.created, false);
    assert.equal(result.reason, "not_today");
    assert.equal(result.day, null);
  });
});

describe("commitCompleteDaysFromBank", () => {
  it("commits consecutive complete bank days after the static schedule", async () => {
    const db = makeDb();
    const env = { DB: db };
    const today = puzzleNumberForNow(new Date());
    const staticMax = today - 1;
    /** @type {Record<string, string[]>} */
    const staticSchedule = {};
    for (let i = 0; i <= staticMax; i++) {
      staticSchedule[String(i)] = ["s1", "s2", "s3", "s4", "s5"];
    }

    // Enough cards for a few complete dual-quota days.
    /** @type {ReturnType<typeof bankCard>[]} */
    const bank = [];
    for (let d = 0; d < 6; d++) {
      bank.push(
        bankCard(`dt${d}`, "deep_time", "hard", {
          date: "~444 million years ago",
        }),
        bankCard(`ph${d}`, "prehistory", "hard", {
          date: "~10000 years ago",
        }),
        bankCard(`an${d}`, "ancient", "medium", { date: "480 BCE" }),
        bankCard(`mr${d}a`, "more_recent", "easy", { date: "1066" }),
        bankCard(`mr${d}b`, "more_recent", "easy", { date: "1648" })
      );
    }

    const result = await commitCompleteDaysFromBank({
      env,
      staticSchedule,
      bank,
      now: new Date(),
    });
    assert.ok(result.newlyCommitted.length >= 1);
    assert.equal(result.newlyCommitted[0], today);
    assert.ok(result.committed.some((d) => d.puzzleNumber === today));
    void FORECAST_DAYS;
  });
});
