/**
 * guesses table self-heal: CREATE + engagement ADD COLUMN, then multi-player
 * distribution aggregation (HAVING COUNT(*) >= 5).
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import worker from "../worker/index.js";

/**
 * Minimal D1 stand-in: starts with base guesses columns only (pre-0002),
 * so INSERT with anecdote_* fails until ensureGuessesSchema ALTERs.
 */
function makeGuessesDb() {
  /** @type {Set<string>} */
  const columns = new Set([
    "id",
    "player_id",
    "puzzle_number",
    "item_id",
    "guess_years_ago",
    "answer_years_ago",
    "base_score",
    "multiplier",
    "score",
    "score_version",
    "difficulty",
    "mode",
    "created_at",
  ]);
  /** @type {Map<string, Record<string, unknown>>} */
  const rows = new Map();
  let nextId = 1;
  let createBatches = 0;
  let alterCalls = 0;
  let tableExists = false;

  function rowKey(playerId, puzzleNumber, itemId) {
    return `${playerId}|${puzzleNumber}|${itemId}`;
  }

  function requireColumns(names) {
    for (const name of names) {
      if (!columns.has(name)) {
        throw new Error(
          `D1_ERROR: table guesses has no column named ${name}: SQLITE_ERROR`
        );
      }
    }
  }

  function execSql(sql, args = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim();

    if (/^CREATE TABLE IF NOT EXISTS guesses/i.test(normalized)) {
      tableExists = true;
      return { meta: { changes: 0 } };
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }
    if (/^ALTER TABLE guesses ADD COLUMN/i.test(normalized)) {
      alterCalls += 1;
      const m = normalized.match(/ADD COLUMN\s+(\w+)/i);
      const col = m?.[1];
      if (!col) throw new Error(`bad alter: ${normalized}`);
      if (columns.has(col)) {
        throw new Error(`duplicate column name: ${col}`);
      }
      columns.add(col);
      return { meta: { changes: 0 } };
    }

    if (!tableExists && /guesses/i.test(normalized)) {
      throw new Error("no such table: guesses");
    }

    if (/^INSERT INTO guesses/i.test(normalized)) {
      // Column list must exist before bind values are accepted.
      const colMatch = normalized.match(/INSERT INTO guesses\s*\(([^)]+)\)/i);
      const insertCols = (colMatch?.[1] || "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      requireColumns(insertCols);

      const playerId = args[0];
      const puzzleNumber = args[1];
      const itemId = args[2];
      const key = rowKey(playerId, puzzleNumber, itemId);
      const existing = rows.get(key);
      const row = {
        id: existing?.id ?? nextId++,
        player_id: playerId,
        puzzle_number: puzzleNumber,
        item_id: itemId,
        guess_years_ago: args[3],
        answer_years_ago: args[4],
        base_score: args[5],
        multiplier: args[6],
        score: args[7],
        score_version: args[8],
        difficulty: args[9],
        mode: args[10],
        created_at: args[11],
        anecdote_dwell_ms: args[12],
        wikipedia_clicked: args[13],
        anecdote_variant_id: args[14],
        anecdote_experiment: args[15],
      };
      rows.set(key, row);
      return { meta: { changes: 1 } };
    }

    if (
      /^SELECT player_id, SUM\(score\) AS total FROM guesses/i.test(normalized)
    ) {
      const puzzleNumber = args[0];
      /** @type {Map<string, { total: number, count: number }>} */
      const byPlayer = new Map();
      for (const row of rows.values()) {
        if (row.puzzle_number !== puzzleNumber) continue;
        if (row.mode !== "daily") continue;
        const cur = byPlayer.get(row.player_id) || { total: 0, count: 0 };
        cur.total += Number(row.score) || 0;
        cur.count += 1;
        byPlayer.set(row.player_id, cur);
      }
      const results = [];
      for (const [player_id, agg] of byPlayer) {
        if (agg.count >= 5) {
          results.push({ player_id, total: agg.total });
        }
      }
      return { results };
    }

    throw new Error(`unhandled sql: ${normalized.slice(0, 100)}`);
  }

  return {
    get createBatches() {
      return createBatches;
    },
    get alterCalls() {
      return alterCalls;
    },
    get rowCount() {
      return rows.size;
    },
    hasColumn(name) {
      return columns.has(name);
    },
    hasTable() {
      return tableExists;
    },
    /** Start as a legacy production DB: table exists, engagement cols missing. */
    seedLegacyTable() {
      tableExists = true;
    },
    prepare(sql) {
      const stmt = {
        _sql: sql,
        _args: [],
        bind(...bindArgs) {
          this._args = bindArgs;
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
      createBatches += 1;
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

function resultBody(playerId, puzzleNumber, itemId, score) {
  return JSON.stringify({
    playerId,
    puzzleNumber,
    itemId,
    guessYearsAgo: 100,
    answerYearsAgo: 100,
    baseScore: score,
    multiplier: 1,
    difficulty: "medium",
    score,
    scoreVersion: 1,
    mode: "daily",
    timestamp: "2026-12-17T12:00:00.000Z",
    anecdoteDwellMs: 12,
    wikipediaClicked: false,
    anecdoteVariantId: "control",
    anecdoteExperiment: "anecdote_v1",
  });
}

async function postResult(env, playerId, puzzleNumber, itemId, score) {
  return worker.fetch(
    new Request("https://example.test/api/results", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: resultBody(playerId, puzzleNumber, itemId, score),
    }),
    env
  );
}

describe("guesses schema bootstrap", () => {
  /** @type {ReturnType<typeof makeGuessesDb>} */
  let db;
  const env = () => ({ DB: db });

  beforeEach(() => {
    db = makeGuessesDb();
  });

  it("adds missing engagement columns on a legacy guesses table before insert", async () => {
    db.seedLegacyTable();
    assert.equal(db.hasColumn("anecdote_dwell_ms"), false);

    const res = await postResult(env(), "p1", 7, "item-a", 100);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.equal(db.hasColumn("anecdote_dwell_ms"), true);
    assert.equal(db.hasColumn("wikipedia_clicked"), true);
    assert.equal(db.hasColumn("anecdote_variant_id"), true);
    assert.equal(db.hasColumn("anecdote_experiment"), true);
    assert.equal(db.rowCount, 1);
    assert.ok(db.alterCalls >= 4);
  });

  it("creates the guesses table when completely missing", async () => {
    assert.equal(db.hasTable(), false);
    const res = await postResult(env(), "p1", 7, "item-a", 80);
    assert.equal(res.status, 200);
    assert.equal(db.hasTable(), true);
    assert.equal(db.createBatches, 1);
    assert.equal(db.rowCount, 1);
  });

  it("reuses the isolate schema cache across submits", async () => {
    db.seedLegacyTable();
    const e = env();
    assert.equal((await postResult(e, "p1", 7, "a", 10)).status, 200);
    const altersAfterFirst = db.alterCalls;
    assert.equal((await postResult(e, "p1", 7, "b", 20)).status, 200);
    assert.equal(db.alterCalls, altersAfterFirst);
    assert.equal(db.createBatches, 1);
  });

  it("aggregates multi-player completed dailies in /api/distribution", async () => {
    db.seedLegacyTable();
    const e = env();
    const puzzle = 7;

    // Two completers (5 rounds each) + one incomplete (3 rounds).
    for (const player of ["alice", "bob"]) {
      for (let i = 0; i < 5; i++) {
        const res = await postResult(e, player, puzzle, `item-${i}`, 100 + i);
        assert.equal(res.status, 200);
      }
    }
    for (let i = 0; i < 3; i++) {
      assert.equal(
        (await postResult(e, "carol", puzzle, `item-${i}`, 50)).status,
        200
      );
    }

    const distRes = await worker.fetch(
      new Request(`https://example.test/api/distribution?puzzle=${puzzle}`),
      e
    );
    assert.equal(distRes.status, 200);
    const dist = await distRes.json();
    assert.ok(dist);
    assert.equal(dist.count, 2); // alice + bob only
    assert.equal(
      dist.buckets.reduce((s, n) => s + n, 0),
      2
    );

    // alice total = 100+101+102+103+104 = 510 → bucket floor(510/50)=10
    // bob total = same 510 → same bucket
    assert.equal(dist.buckets[Math.floor(510 / 50)], 2);
  });

  it("returns null distribution when nobody has 5 daily rounds", async () => {
    db.seedLegacyTable();
    const e = env();
    await postResult(e, "solo", 7, "item-0", 200);
    await postResult(e, "solo", 7, "item-1", 200);

    const distRes = await worker.fetch(
      new Request("https://example.test/api/distribution?puzzle=7"),
      e
    );
    assert.equal(distRes.status, 200);
    assert.equal(await distRes.json(), null);
  });
});
