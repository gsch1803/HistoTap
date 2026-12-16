/**
 * rater_feedback schema bootstrap + upsert/list for the phone rater.
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import worker from "../worker/index.js";

function makeMockDb() {
  /** @type {Set<string>} */
  const tables = new Set();
  /** @type {Map<string, Record<string, unknown>>} */
  const feedback = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const vetted = new Map();
  let batchCalls = 0;

  function execSql(sql, args = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim();
    if (/^CREATE TABLE IF NOT EXISTS rater_feedback/i.test(normalized)) {
      tables.add("rater_feedback");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS vetted_events/i.test(normalized)) {
      tables.add("vetted_events");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }
    if (/^INSERT INTO rater_feedback/i.test(normalized)) {
      if (!tables.has("rater_feedback")) {
        throw new Error("no such table: rater_feedback");
      }
      const eventId = args[0];
      feedback.set(eventId, {
        event_id: eventId,
        batch_id: args[1],
        title: args[2],
        prompt: args[3],
        choice: args[4],
        note: args[5],
        era: args[6],
        theme: args[7],
        why: args[8],
        rated_at: args[9],
        updated_at: args[10],
        payload_json: args[11],
      });
      return { meta: { changes: 1 } };
    }
    if (/^SELECT \* FROM rater_feedback/i.test(normalized)) {
      let list = [...feedback.values()];
      if (/WHERE choice = \?/i.test(normalized)) {
        list = list.filter((r) => r.choice === args[0]);
      }
      return { results: list };
    }
    if (/FROM vetted_events/i.test(normalized)) {
      return { results: [...vetted.values()] };
    }
    if (/rater_feedback|vetted_events/i.test(normalized) && !tables.has("rater_feedback") && /rater_feedback/i.test(normalized)) {
      throw new Error("no such table: rater_feedback");
    }
    throw new Error(`unhandled sql: ${normalized.slice(0, 100)}`);
  }

  return {
    get batchCalls() {
      return batchCalls;
    },
    hasFeedbackTable() {
      return tables.has("rater_feedback");
    },
    feedbackCount() {
      return feedback.size;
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

describe("rater_feedback API", () => {
  /** @type {ReturnType<typeof makeMockDb>} */
  let db;
  const env = () => ({ DB: db, ADMIN_SECRET: "test-secret" });

  beforeEach(() => {
    db = makeMockDb();
  });

  it("POST /api/feedback creates the table then upserts ratings", async () => {
    assert.equal(db.hasFeedbackTable(), false);
    const res = await worker.fetch(
      new Request("https://example.test/api/feedback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-secret": "test-secret",
        },
        body: JSON.stringify({
          ratings: [
            {
              eventId: "e1",
              title: "Title one",
              prompt: "When?",
              choice: "bad_event",
              note: "too soft",
            },
            {
              eventId: "e2",
              title: "Title two",
              prompt: "When two?",
              choice: "good",
            },
          ],
        }),
      }),
      env()
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.saved, 2);
    assert.equal(db.hasFeedbackTable(), true);
    assert.equal(db.feedbackCount(), 2);

    const list = await worker.fetch(
      new Request("https://example.test/api/feedback?secret=test-secret"),
      env()
    );
    assert.equal(list.status, 200);
    assert.equal((await list.json()).count, 2);
  });

  it("rejects unauthorized feedback writes without creating the table", async () => {
    const res = await worker.fetch(
      new Request("https://example.test/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          secret: "nope",
          ratings: [{ eventId: "x", title: "t", choice: "good" }],
        }),
      }),
      env()
    );
    assert.equal(res.status, 401);
    assert.equal(db.hasFeedbackTable(), false);
  });

  it("POST /api/rater/generate reports openai_key_unset when missing", async () => {
    const res = await worker.fetch(
      new Request("https://example.test/api/rater/generate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-secret": "test-secret",
        },
        body: JSON.stringify({ n: 10 }),
      }),
      env()
    );
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.error, "openai_key_unset");
    assert.match(body.message, /OPENAI_API_KEY/);
  });
});
