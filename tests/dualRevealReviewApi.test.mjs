/**
 * dual_reveal_review schema bootstrap + token-gated save/load/export.
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import worker from "../worker/index.js";

const TOKEN = "0aee8534a6867a29501cb4ecd6dde6c5c650fff8616ce770";
const BATCH = "candidate-batch-dual-reveal-100";

function makeMockDb() {
  /** @type {Set<string>} */
  const tables = new Set();
  /** @type {Map<string, Record<string, unknown>>} */
  const rows = new Map();
  let batchCalls = 0;

  function execSql(sql, args = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim();
    if (/^CREATE TABLE IF NOT EXISTS dual_reveal_review/i.test(normalized)) {
      tables.add("dual_reveal_review");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }
    if (/^INSERT INTO dual_reveal_review/i.test(normalized)) {
      if (!tables.has("dual_reveal_review")) {
        throw new Error("no such table: dual_reveal_review");
      }
      const batchId = args[0];
      rows.set(batchId, {
        batch_id: batchId,
        current_index: args[1],
        votes_json: args[2],
        notes_json: args[3],
        picks_json: args[4],
        progress_text: args[5],
        updated_at: args[6],
      });
      return { meta: { changes: 1 } };
    }
    if (/^SELECT .+ FROM dual_reveal_review WHERE batch_id = \?/i.test(normalized)) {
      if (!tables.has("dual_reveal_review")) {
        throw new Error("no such table: dual_reveal_review");
      }
      const row = rows.get(args[0]);
      return { results: row ? [row] : [] };
    }
    if (/^DELETE FROM dual_reveal_review WHERE batch_id = \?/i.test(normalized)) {
      if (!tables.has("dual_reveal_review")) {
        throw new Error("no such table: dual_reveal_review");
      }
      const had = rows.delete(args[0]);
      return { meta: { changes: had ? 1 : 0 } };
    }
    throw new Error(`unhandled sql: ${normalized.slice(0, 120)}`);
  }

  return {
    get batchCalls() {
      return batchCalls;
    },
    hasTable() {
      return tables.has("dual_reveal_review");
    },
    getRow(batchId) {
      return rows.get(batchId) || null;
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

describe("dual_reveal_review API", () => {
  /** @type {ReturnType<typeof makeMockDb>} */
  let db;
  const env = () => ({ DB: db });

  beforeEach(() => {
    db = makeMockDb();
  });

  it("rejects missing token", async () => {
    const res = await worker.fetch(
      new Request(`https://example.test/api/dual-reveal-review?batch=${BATCH}`),
      env()
    );
    assert.equal(res.status, 401);
  });

  it("PUT creates schema then stores progress; GET restores it", async () => {
    assert.equal(db.hasTable(), false);
    const putRes = await worker.fetch(
      new Request(
        `https://example.test/api/dual-reveal-review?t=${TOKEN}&batch=${BATCH}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            batchId: BATCH,
            index: 7,
            votes: { dual100a_01: { event: "yes" } },
            notes: { dual100a_01: { event: "solid" } },
            picks: { dual100a_01: "significance" },
            progressText: "batch: candidate-batch-dual-reveal-100\nsaved_card: 8/93\n",
          }),
        }
      ),
      env()
    );
    assert.equal(putRes.status, 200);
    assert.equal(db.hasTable(), true);
    assert.equal(db.batchCalls >= 1, true);

    const getRes = await worker.fetch(
      new Request(
        `https://example.test/api/dual-reveal-review?t=${TOKEN}&batch=${BATCH}`
      ),
      env()
    );
    assert.equal(getRes.status, 200);
    const data = await getRes.json();
    assert.equal(data.index, 7);
    assert.equal(data.votes.dual100a_01.event, "yes");
    assert.equal(data.notes.dual100a_01.event, "solid");
    assert.equal(data.picks.dual100a_01, "significance");
    assert.match(data.progressText, /saved_card: 8\/93/);

    const txtRes = await worker.fetch(
      new Request(
        `https://example.test/api/dual-reveal-review/export.txt?t=${TOKEN}&batch=${BATCH}`
      ),
      env()
    );
    assert.equal(txtRes.status, 200);
    assert.match(txtRes.headers.get("content-type") || "", /text\/plain/);
    const body = await txtRes.text();
    assert.match(body, /saved_card: 8\/93/);

    const delRes = await worker.fetch(
      new Request(
        `https://example.test/api/dual-reveal-review?t=${TOKEN}&batch=${BATCH}`,
        { method: "DELETE" }
      ),
      env()
    );
    assert.equal(delRes.status, 200);
    assert.equal(db.getRow(BATCH), null);
  });
});
