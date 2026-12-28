/**
 * prompt_queue / event_bank / schedule_forecast API + schema bootstrap.
 * Must not touch dual_reveal_review.
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import worker from "../worker/index.js";

const TOKEN = "080e82cb6d70a2115deba9e2f794e88ed3520691a59efe7e";
const BATCH = "prompt-queue-official-v1";

function makeMockDb() {
  /** @type {Set<string>} */
  const tables = new Set();
  /** @type {Map<string, Record<string, unknown>>} */
  const queueRows = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const bankRows = new Map();
  /** @type {Map<number, Record<string, unknown>>} */
  const forecastRows = new Map();
  /** @type {Record<string, unknown> | null} */
  let forecastMeta = null;
  let batchCalls = 0;

  function execSql(sql, args = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim();

    if (/^CREATE TABLE IF NOT EXISTS prompt_queue_review/i.test(normalized)) {
      tables.add("prompt_queue_review");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS event_bank/i.test(normalized)) {
      tables.add("event_bank");
      return { meta: { changes: 0 } };
    }
    if (/^ALTER TABLE event_bank ADD COLUMN difficulties_json/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS schedule_forecast_meta/i.test(normalized)) {
      tables.add("schedule_forecast_meta");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS schedule_forecast/i.test(normalized)) {
      tables.add("schedule_forecast");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }

    if (/^INSERT INTO prompt_queue_review/i.test(normalized)) {
      if (!tables.has("prompt_queue_review")) {
        throw new Error("no such table: prompt_queue_review");
      }
      queueRows.set(args[0], {
        batch_id: args[0],
        current_index: args[1],
        decisions_json: args[2],
        updated_at: args[3],
      });
      return { meta: { changes: 1 } };
    }
    if (
      /^SELECT batch_id, current_index, decisions_json, updated_at FROM prompt_queue_review/i.test(
        normalized
      )
    ) {
      const row = queueRows.get(args[0]);
      return { results: row ? [row] : [] };
    }

    if (/^INSERT INTO event_bank/i.test(normalized)) {
      if (!tables.has("event_bank")) throw new Error("no such table: event_bank");
      // Supports both legacy 14-bind and multi-diff 15-bind inserts.
      const hasDiffJson = args.length >= 15;
      bankRows.set(args[0], {
        event_id: args[0],
        batch_id: args[1],
        era: args[2],
        title: args[3],
        prompt: args[4],
        anecdote_pick: args[5],
        anecdote_text: args[6],
        difficulty: args[7],
        difficulties_json: hasDiffJson ? args[8] : null,
        feedback: hasDiffJson ? args[9] : args[8],
        theme: hasDiffJson ? args[10] : args[9],
        date_label: hasDiffJson ? args[11] : args[10],
        payload_json: hasDiffJson ? args[12] : args[11],
        approved_at: hasDiffJson ? args[13] : args[12],
        updated_at: hasDiffJson ? args[14] : args[13],
      });
      return { meta: { changes: 1 } };
    }
    if (/^DELETE FROM event_bank WHERE event_id = \?/i.test(normalized)) {
      const had = bankRows.delete(args[0]);
      return { meta: { changes: had ? 1 : 0 } };
    }
    if (/^SELECT .+ FROM event_bank/i.test(normalized)) {
      const results = [...bankRows.values()].sort((a, b) =>
        String(a.approved_at).localeCompare(String(b.approved_at))
      );
      return { results };
    }

    if (/^INSERT INTO schedule_forecast_meta/i.test(normalized)) {
      forecastMeta = {
        id: 1,
        start_puzzle: args[0],
        forecast_days: args[1],
        shortage_json: args[2],
        updated_at: args[3],
      };
      return { meta: { changes: 1 } };
    }
    if (/^INSERT INTO schedule_forecast /i.test(normalized)) {
      forecastRows.set(args[0], {
        puzzle_number: args[0],
        source: args[1],
        event_ids_json: args[2],
        eras_json: args[3],
        titles_json: args[4],
        difficulties_json: args[5],
        updated_at: args[6],
      });
      return { meta: { changes: 1 } };
    }

    // Dual-reveal table must never be created by prompt-queue paths.
    if (/dual_reveal_review/i.test(normalized)) {
      throw new Error("prompt-queue path must not touch dual_reveal_review");
    }

    throw new Error(`unhandled sql: ${normalized.slice(0, 140)}`);
  }

  return {
    get batchCalls() {
      return batchCalls;
    },
    hasQueueTable() {
      return tables.has("prompt_queue_review");
    },
    hasBankTable() {
      return tables.has("event_bank");
    },
    bankSize() {
      return bankRows.size;
    },
    getQueue(batchId) {
      return queueRows.get(batchId) || null;
    },
    getBank(eventId) {
      return bankRows.get(eventId) || null;
    },
    prepare(sql) {
      const stmt = {
        _sql: sql,
        _args: [],
        bind(...args) {
          this._args = args;
          return this;
        },
        run() {
          return Promise.resolve(execSql(this._sql, this._args));
        },
        all() {
          return Promise.resolve(execSql(this._sql, this._args));
        },
        async first() {
          const out = execSql(this._sql, this._args);
          return out.results?.[0] || null;
        },
      };
      return stmt;
    },
    async batch(stmts) {
      batchCalls += 1;
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

function makeAssets(schedule) {
  return {
    async fetch(request) {
      const url = typeof request === "string" ? request : request.url;
      if (String(url).includes("/data/schedule.json")) {
        return new Response(JSON.stringify(schedule), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("missing", { status: 404 });
    },
  };
}

describe("prompt-queue API", () => {
  /** @type {ReturnType<typeof makeMockDb>} */
  let db;
  /** @type {{ DB: ReturnType<typeof makeMockDb>, ASSETS: ReturnType<typeof makeAssets> }} */
  let env;

  beforeEach(() => {
    db = makeMockDb();
    env = {
      DB: db,
      ASSETS: makeAssets({
        "0": ["x1", "x2", "x3", "x4", "x5"],
      }),
    };
  });

  it("rejects missing token", async () => {
    const res = await worker.fetch(
      new Request("https://example.test/api/prompt-queue"),
      env
    );
    assert.equal(res.status, 401);
  });

  it("GET bootstraps schema and returns empty progress + shortage", async () => {
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.index, 0);
    assert.deepEqual(data.decisions, {});
    assert.equal(db.hasQueueTable(), true);
    assert.equal(db.hasBankTable(), true);
    assert.equal(data.shortage.needsBackfill, true);
    assert.ok(data.forecast?.days?.length === 14);
    assert.equal(data.forecast.writesLiveSchedule, false);
  });

  it("approve writes bank, saves decision, refreshes forecast", async () => {
    const card = {
      id: "dual100a_01",
      event: "End-Ordovician mass extinction",
      date: "~444 million years ago",
      era: "deep_time",
      theme: "Natural history",
      prompt: "When…?",
      modern_significance: "Modern text",
      traditional_anecdote: "Anecdote text",
    };
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          index: 2,
          decision: {
            eventId: card.id,
            choice: "approve",
            anecdotePick: "significance",
            difficulty: "medium",
            feedback: "solid",
            card,
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.index, 2);
    assert.equal(data.decisions[card.id].choice, "approve");
    assert.equal(db.bankSize(), 1);
    const bankRow = db.getBank(card.id);
    assert.equal(bankRow.anecdote_pick, "significance");
    assert.equal(bankRow.anecdote_text, "Modern text");
    assert.equal(bankRow.difficulty, "medium");
    assert.deepEqual(JSON.parse(String(bankRow.difficulties_json)), ["medium"]);
    assert.deepEqual(data.decisions[card.id].difficulties, ["medium"]);
    assert.ok(data.forecast);
  });

  it("approve accepts multiple difficulties and keeps legacy difficulty", async () => {
    const card = {
      id: "dual100a_02",
      event: "Flexible event",
      date: "1900",
      era: "more_recent",
      theme: "Politics",
      prompt: "When…?",
      modern_significance: "Modern",
      traditional_anecdote: "Old",
    };
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          index: 1,
          decision: {
            eventId: card.id,
            choice: "approve",
            anecdotePick: "anecdote",
            difficulties: ["hard", "easy"],
            card,
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.decisions[card.id].difficulties, ["easy", "hard"]);
    assert.equal(data.decisions[card.id].difficulty, "easy");
    const bankRow = db.getBank(card.id);
    assert.equal(bankRow.difficulty, "easy");
    assert.deepEqual(JSON.parse(String(bankRow.difficulties_json)), [
      "easy",
      "hard",
    ]);
    const listed = data.bank.find((b) => b.event_id === card.id);
    assert.deepEqual(listed.difficulties, ["easy", "hard"]);
  });

  it("GET normalizes legacy single-difficulty decisions", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          index: 3,
          decisions: {
            legacy_1: {
              choice: "approve",
              anecdotePick: "significance",
              difficulty: "hard",
              feedback: "",
            },
          },
        }),
      }),
      env
    );

    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const data = await res.json();
    assert.equal(data.decisions.legacy_1.difficulty, "hard");
    assert.deepEqual(data.decisions.legacy_1.difficulties, ["hard"]);
  });

  it("disapprove keeps feedback and does not enter bank", async () => {
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          index: 0,
          decision: {
            eventId: "nope_1",
            choice: "disapprove",
            feedback: "too niche",
            card: {
              id: "nope_1",
              event: "Nope",
              era: "ancient",
              prompt: "When?",
              modern_significance: "m",
              traditional_anecdote: "t",
            },
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.decisions.nope_1.choice, "disapprove");
    assert.equal(data.decisions.nope_1.feedback, "too niche");
    assert.equal(db.bankSize(), 0);
  });

  it("GET restores saved index and decisions", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          index: 7,
          decisions: {
            dual100a_01: {
              choice: "approve",
              anecdotePick: "anecdote",
              difficulty: "hard",
              feedback: "",
            },
          },
        }),
      }),
      env
    );

    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const data = await res.json();
    assert.equal(data.index, 7);
    assert.equal(data.decisions.dual100a_01.choice, "approve");
  });
});
