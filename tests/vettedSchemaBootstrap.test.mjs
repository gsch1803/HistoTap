/**
 * Ensures vetted API handlers create vetted_events when the table is missing,
 * and that CREATE runs only once per isolate (shared promise cache).
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import worker from "../worker/index.js";

function makeMockDb() {
  /** @type {Set<string>} */
  const tables = new Set();
  /** @type {Map<string, Record<string, unknown>>} */
  const rows = new Map();
  let batchCalls = 0;
  let prepareCalls = 0;

  function execSql(sql, args = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim();
    if (/^CREATE TABLE IF NOT EXISTS vetted_events/i.test(normalized)) {
      tables.add("vetted_events");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }
    if (!tables.has("vetted_events") && /vetted_events/i.test(normalized)) {
      throw new Error("no such table: vetted_events");
    }
    if (/^INSERT INTO vetted_events/i.test(normalized)) {
      const eventId = args[0];
      const existing = rows.get(eventId);
      rows.set(eventId, {
        event_id: eventId,
        batch_id: args[1],
        title: args[2],
        prompt: args[3],
        era: args[4],
        year_label: args[5],
        year_range_label: args[6],
        theme: args[7],
        why: args[8],
        note: args[9],
        status: args[10],
        vetted_at: existing?.vetted_at || args[11],
        updated_at: args[12],
        payload_json: args[13],
      });
      return { meta: { changes: 1 } };
    }
    if (/^DELETE FROM vetted_events/i.test(normalized)) {
      const had = rows.delete(args[0]);
      return { meta: { changes: had ? 1 : 0 } };
    }
    if (/^SELECT \* FROM vetted_events/i.test(normalized)) {
      let list = [...rows.values()];
      if (/WHERE status = \?/i.test(normalized)) {
        list = list.filter((r) => r.status === args[0]);
      }
      list.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      const limit = Number(args[args.length - 1] || 500);
      return { results: list.slice(0, limit) };
    }
    throw new Error(`unhandled sql: ${normalized.slice(0, 80)}`);
  }

  return {
    get batchCalls() {
      return batchCalls;
    },
    get prepareCalls() {
      return prepareCalls;
    },
    get rowCount() {
      return rows.size;
    },
    hasTable() {
      return tables.has("vetted_events");
    },
    prepare(sql) {
      prepareCalls += 1;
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

describe("vetted_events schema bootstrap", () => {
  /** @type {ReturnType<typeof makeMockDb>} */
  let db;
  const env = () => ({ DB: db, ADMIN_SECRET: "test-secret" });

  beforeEach(() => {
    db = makeMockDb();
  });

  it("POST creates the table then upserts without no-such-table", async () => {
    assert.equal(db.hasTable(), false);
    const res = await worker.fetch(
      new Request("https://example.test/api/vetted", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-secret": "test-secret",
        },
        body: JSON.stringify({
          eventId: "ev-1",
          title: "Test title",
          prompt: "Test prompt?",
          status: "awaiting approved anecdote",
        }),
      }),
      env()
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.eventId, "ev-1");
    assert.equal(db.hasTable(), true);
    assert.equal(db.rowCount, 1);
    assert.equal(db.batchCalls, 1);
  });

  it("second vetted call reuses the isolate cache (one CREATE batch)", async () => {
    const e = env();
    const post = (id) =>
      worker.fetch(
        new Request("https://example.test/api/vetted", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-admin-secret": "test-secret",
          },
          body: JSON.stringify({
            eventId: id,
            title: "T",
            prompt: "P?",
          }),
        }),
        e
      );

    assert.equal((await post("a")).status, 200);
    assert.equal((await post("b")).status, 200);
    assert.equal(db.batchCalls, 1);
    assert.equal(db.rowCount, 2);

    const list = await worker.fetch(
      new Request("https://example.test/api/vetted?secret=test-secret"),
      e
    );
    assert.equal(list.status, 200);
    const listed = await list.json();
    assert.equal(listed.count, 2);
    assert.equal(db.batchCalls, 1);
  });

  it("DELETE and list work after bootstrap; un-vet removes the row", async () => {
    const e = env();
    await worker.fetch(
      new Request("https://example.test/api/vetted", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-secret": "test-secret",
        },
        body: JSON.stringify({
          eventId: "ev-del",
          title: "Gone soon",
          prompt: "Prompt",
        }),
      }),
      e
    );

    const del = await worker.fetch(
      new Request(
        "https://example.test/api/vetted?secret=test-secret&eventId=ev-del",
        { method: "DELETE" }
      ),
      e
    );
    assert.equal(del.status, 200);
    assert.equal((await del.json()).deleted, 1);
    assert.equal(db.rowCount, 0);

    const list = await worker.fetch(
      new Request("https://example.test/api/vetted?secret=test-secret"),
      e
    );
    assert.equal((await list.json()).count, 0);
  });

  it("does not create schema for unauthorized callers", async () => {
    const res = await worker.fetch(
      new Request("https://example.test/api/vetted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eventId: "x",
          title: "t",
          prompt: "p",
          secret: "wrong",
        }),
      }),
      env()
    );
    assert.equal(res.status, 401);
    assert.equal(db.hasTable(), false);
    assert.equal(db.batchCalls, 0);
  });
});
