/**
 * HistoTap API worker: store guesses, score distribution, admin export,
 * and vetted event+prompt pipeline rows.
 * Static assets are served by the ASSETS binding for non-/api routes
 * (see wrangler.jsonc run_worker_first).
 */

const HISTOGRAM_BUCKET_SIZE = 50;
const SCORE_MAX_TOTAL = 1000;
const MAX_BODY_BYTES = 8_192;
const MAX_VETTED_BODY_BYTES = 32_768;
/** Pipeline status after a Good rating in the event+prompt rater. */
const VETTED_STATUS_AWAITING_ANECDOTE = "awaiting approved anecdote";

/**
 * Per-isolate cache keyed by the D1 binding: CREATE TABLE / INDEX for
 * vetted_events runs once per DB. Retries on the next request if bootstrap failed.
 * @type {WeakMap<object, Promise<void>>}
 */
const vettedSchemaByDb = new WeakMap();

/**
 * Idempotent schema matching migrations/0004_vetted_events.sql.
 * Call before any vetted_events query so missing remote migrations self-heal.
 * @param {{ DB: D1Database }} env
 */
async function ensureVettedSchema(env) {
  let ready = vettedSchemaByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS vetted_events (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  era TEXT,
  year_label TEXT,
  year_range_label TEXT,
  theme TEXT,
  why TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting approved anecdote',
  vetted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_vetted_events_status ON vetted_events (status)`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_vetted_events_updated ON vetted_events (updated_at)`
        ),
      ]);
    })().catch((err) => {
      vettedSchemaByDb.delete(env.DB);
      throw err;
    });
    vettedSchemaByDb.set(env.DB, ready);
  }
  await ready;
}

export default {
  /**
   * @param {Request} request
   * @param {{ DB?: D1Database, ASSETS?: { fetch: typeof fetch }, ADMIN_SECRET?: string }} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith("/api/")) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("Not found", { status: 404 });
    }

    try {
      if (!env.DB) {
        return json(
          {
            error: "database_unbound",
            message:
              "D1 binding DB is missing. Create histotap-results and set database_id in wrangler.jsonc.",
          },
          503
        );
      }

      if (url.pathname === "/api/results" && request.method === "POST") {
        return await postResult(request, env);
      }
      if (url.pathname === "/api/distribution" && request.method === "GET") {
        return await getDistribution(url, env);
      }
      if (url.pathname === "/api/admin/summary" && request.method === "GET") {
        return await adminSummary(url, env);
      }
      if (url.pathname === "/api/admin/guesses" && request.method === "GET") {
        return await adminGuesses(url, env);
      }
      if (url.pathname === "/api/admin/export.csv" && request.method === "GET") {
        return await adminExportCsv(url, env);
      }
      if (url.pathname === "/api/vetted" && request.method === "GET") {
        return await listVetted(url, env);
      }
      if (url.pathname === "/api/vetted/export.json" && request.method === "GET") {
        return await exportVettedJson(url, env);
      }
      if (url.pathname === "/api/vetted" && request.method === "POST") {
        return await upsertVetted(request, url, env);
      }
      if (url.pathname === "/api/vetted" && request.method === "DELETE") {
        return await deleteVetted(url, env);
      }
      if (url.pathname === "/api/health" && request.method === "GET") {
        return json({ ok: true });
      }

      return json({ error: "not_found" }, 404);
    } catch (err) {
      console.error(err);
      return json(
        { error: "server_error", message: String(err?.message || err) },
        500
      );
    }
  },
};

/**
 * @param {Request} request
 * @param {{ DB: D1Database }} env
 */
async function postResult(request, env) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }

  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const playerId = String(body.playerId || "").slice(0, 80);
  const puzzleNumber = Number(body.puzzleNumber);
  const itemId = String(body.itemId || "").slice(0, 120);
  const guessYearsAgo = Number(body.guessYearsAgo);
  const score = Math.round(Number(body.score));

  if (
    !playerId ||
    !itemId ||
    !Number.isFinite(puzzleNumber) ||
    !Number.isFinite(guessYearsAgo) ||
    !Number.isFinite(score)
  ) {
    return json({ error: "invalid_fields" }, 400);
  }

  // Skip tutorial reserved id.
  if (puzzleNumber === -1) {
    return json({ ok: true, skipped: "tutorial" });
  }

  const answerYearsAgo =
    body.answerYearsAgo == null ? null : Number(body.answerYearsAgo);
  const baseScore =
    body.baseScore == null ? null : Math.round(Number(body.baseScore));
  const multiplier =
    body.multiplier == null ? null : Number(body.multiplier);
  const scoreVersion =
    body.scoreVersion == null ? null : Math.round(Number(body.scoreVersion));
  const difficulty =
    body.difficulty == null ? null : String(body.difficulty).slice(0, 32);
  const mode =
    puzzleNumber >= 900000
      ? "random"
      : body.mode
        ? String(body.mode).slice(0, 32)
        : "daily";
  const createdAt =
    typeof body.timestamp === "string" && body.timestamp
      ? body.timestamp.slice(0, 40)
      : new Date().toISOString();

  // Optional silent reveal engagement / A/B (may arrive on lock-in or later upsert).
  const anecdoteDwellMs = parseOptionalNonNegInt(body.anecdoteDwellMs);
  const wikipediaClicked = parseOptionalBool01(body.wikipediaClicked);
  const anecdoteVariantId = parseOptionalShortText(body.anecdoteVariantId, 64);
  const anecdoteExperiment = parseOptionalShortText(
    body.anecdoteExperiment,
    80
  );

  await env.DB.prepare(
    `INSERT INTO guesses (
      player_id, puzzle_number, item_id, guess_years_ago, answer_years_ago,
      base_score, multiplier, score, score_version, difficulty, mode, created_at,
      anecdote_dwell_ms, wikipedia_clicked, anecdote_variant_id, anecdote_experiment
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(player_id, puzzle_number, item_id) DO UPDATE SET
      guess_years_ago = excluded.guess_years_ago,
      answer_years_ago = excluded.answer_years_ago,
      base_score = excluded.base_score,
      multiplier = excluded.multiplier,
      score = excluded.score,
      score_version = excluded.score_version,
      difficulty = excluded.difficulty,
      mode = excluded.mode,
      created_at = excluded.created_at,
      anecdote_dwell_ms = CASE
        WHEN excluded.anecdote_dwell_ms IS NULL THEN guesses.anecdote_dwell_ms
        ELSE MAX(COALESCE(guesses.anecdote_dwell_ms, 0), excluded.anecdote_dwell_ms)
      END,
      wikipedia_clicked = CASE
        WHEN excluded.wikipedia_clicked IS NULL THEN guesses.wikipedia_clicked
        ELSE MAX(COALESCE(guesses.wikipedia_clicked, 0), excluded.wikipedia_clicked)
      END,
      anecdote_variant_id = COALESCE(excluded.anecdote_variant_id, guesses.anecdote_variant_id),
      anecdote_experiment = COALESCE(excluded.anecdote_experiment, guesses.anecdote_experiment)`
  )
    .bind(
      playerId,
      Math.floor(puzzleNumber),
      itemId,
      guessYearsAgo,
      Number.isFinite(answerYearsAgo) ? answerYearsAgo : null,
      Number.isFinite(baseScore) ? baseScore : null,
      Number.isFinite(multiplier) ? multiplier : null,
      score,
      Number.isFinite(scoreVersion) ? scoreVersion : null,
      difficulty,
      mode,
      createdAt,
      anecdoteDwellMs,
      wikipediaClicked,
      anecdoteVariantId,
      anecdoteExperiment
    )
    .run();

  return json({ ok: true });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function getDistribution(url, env) {
  const puzzleNumber = Number(url.searchParams.get("puzzle"));
  if (!Number.isFinite(puzzleNumber)) {
    return json({ error: "puzzle_required" }, 400);
  }

  // Completed daily runs only: 5 locked rounds → sum weighted scores.
  const { results } = await env.DB.prepare(
    `SELECT player_id, SUM(score) AS total
     FROM guesses
     WHERE puzzle_number = ? AND mode = 'daily'
     GROUP BY player_id
     HAVING COUNT(*) >= 5`
  )
    .bind(Math.floor(puzzleNumber))
    .all();

  const bucketCount = Math.ceil(SCORE_MAX_TOTAL / HISTOGRAM_BUCKET_SIZE);
  const buckets = new Array(bucketCount).fill(0);
  let count = 0;
  for (const row of results || []) {
    let total = Math.round(Number(row.total) || 0);
    total = Math.max(0, Math.min(SCORE_MAX_TOTAL, total));
    const idx = Math.min(
      bucketCount - 1,
      Math.floor(total / HISTOGRAM_BUCKET_SIZE)
    );
    buckets[idx]++;
    count++;
  }

  if (!count) return json(null);
  return json({ buckets, count });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function adminSummary(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;

  const puzzleParam = url.searchParams.get("puzzle");
  const puzzleFilter =
    puzzleParam != null && puzzleParam !== ""
      ? Math.floor(Number(puzzleParam))
      : null;

  const totals = await env.DB.prepare(
    `SELECT
       COUNT(*) AS guess_rows,
       COUNT(DISTINCT player_id) AS unique_players,
       COUNT(DISTINCT CASE WHEN mode = 'daily' THEN player_id END) AS daily_players,
       COUNT(DISTINCT CASE WHEN mode = 'random' THEN player_id END) AS random_players
     FROM guesses`
  ).first();

  let puzzleStats = null;
  if (Number.isFinite(puzzleFilter)) {
    puzzleStats = await env.DB.prepare(
      `SELECT
         COUNT(*) AS guess_rows,
         COUNT(DISTINCT player_id) AS unique_players,
         COUNT(DISTINCT item_id) AS items,
         (
           SELECT COUNT(*) FROM (
             SELECT player_id FROM guesses
             WHERE puzzle_number = ? AND mode = 'daily'
             GROUP BY player_id HAVING COUNT(*) >= 5
           )
         ) AS completed_runs,
         ROUND(AVG(score), 1) AS avg_round_score,
         ROUND(AVG(base_score), 1) AS avg_base_score
       FROM guesses
       WHERE puzzle_number = ?`
    )
      .bind(puzzleFilter, puzzleFilter)
      .first();

    const byItem = await env.DB.prepare(
      `SELECT
         item_id,
         COUNT(*) AS n,
         COUNT(DISTINCT player_id) AS players,
         ROUND(AVG(guess_years_ago), 2) AS avg_guess_ya,
         ROUND(AVG(answer_years_ago), 2) AS avg_answer_ya,
         ROUND(AVG(base_score), 1) AS avg_base,
         ROUND(AVG(score), 1) AS avg_score
       FROM guesses
       WHERE puzzle_number = ?
       GROUP BY item_id
       ORDER BY n DESC`
    )
      .bind(puzzleFilter)
      .all();

    puzzleStats = { ...puzzleStats, byItem: byItem.results || [] };
  }

  const recentPuzzles = await env.DB.prepare(
    `SELECT
       puzzle_number,
       mode,
       COUNT(*) AS guess_rows,
       COUNT(DISTINCT player_id) AS players
     FROM guesses
     GROUP BY puzzle_number, mode
     ORDER BY puzzle_number DESC
     LIMIT 40`
  ).all();

  return json({
    totals,
    puzzle: puzzleStats,
    recentPuzzles: recentPuzzles.results || [],
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function adminGuesses(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;

  const puzzle = url.searchParams.get("puzzle");
  const itemId = url.searchParams.get("item");
  const mode = url.searchParams.get("mode");
  const limit = Math.min(
    500,
    Math.max(1, Math.floor(Number(url.searchParams.get("limit") || 100)))
  );

  const where = [];
  const binds = [];
  if (puzzle != null && puzzle !== "" && Number.isFinite(Number(puzzle))) {
    where.push("puzzle_number = ?");
    binds.push(Math.floor(Number(puzzle)));
  }
  if (itemId) {
    where.push("item_id = ?");
    binds.push(String(itemId).slice(0, 120));
  }
  if (mode === "daily" || mode === "random") {
    where.push("mode = ?");
    binds.push(mode);
  }
  const sql = `SELECT
      id, player_id, puzzle_number, item_id, guess_years_ago, answer_years_ago,
      base_score, multiplier, score, score_version, difficulty, mode, created_at,
      anecdote_dwell_ms, wikipedia_clicked, anecdote_variant_id, anecdote_experiment
    FROM guesses
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY created_at DESC, id DESC
    LIMIT ?`;
  binds.push(limit);

  const { results } = await env.DB.prepare(sql)
    .bind(...binds)
    .all();
  return json({ guesses: results || [] });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function adminExportCsv(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;

  const puzzle = url.searchParams.get("puzzle");
  const where = [];
  const binds = [];
  if (puzzle != null && puzzle !== "" && Number.isFinite(Number(puzzle))) {
    where.push("puzzle_number = ?");
    binds.push(Math.floor(Number(puzzle)));
  }

  const { results } = await env.DB.prepare(
    `SELECT
      id, player_id, puzzle_number, item_id, guess_years_ago, answer_years_ago,
      base_score, multiplier, score, score_version, difficulty, mode, created_at,
      anecdote_dwell_ms, wikipedia_clicked, anecdote_variant_id, anecdote_experiment
     FROM guesses
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY puzzle_number ASC, created_at ASC, id ASC
     LIMIT 20000`
  )
    .bind(...binds)
    .all();

  const header = [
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
    "anecdote_dwell_ms",
    "wikipedia_clicked",
    "anecdote_variant_id",
    "anecdote_experiment",
  ];
  const lines = [header.join(",")];
  for (const row of results || []) {
    lines.push(
      header
        .map((k) => csvCell(row[k]))
        .join(",")
    );
  }

  return new Response(lines.join("\n") + "\n", {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="histotap-guesses${
        Number.isFinite(Number(puzzle)) ? `-p${Math.floor(Number(puzzle))}` : ""
      }.csv"`,
      "cache-control": "no-store",
    },
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function listVetted(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;
  await ensureVettedSchema(env);
  const rows = await queryVetted(url, env);
  return json({
    count: rows.length,
    status: url.searchParams.get("status") || null,
    events: rows.map(rowToVettedEvent),
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function exportVettedJson(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;
  await ensureVettedSchema(env);
  const status =
    url.searchParams.get("status") || VETTED_STATUS_AWAITING_ANECDOTE;
  const rows = await queryVetted(url, env, status);
  const body = {
    exportedAt: new Date().toISOString(),
    status,
    count: rows.length,
    events: rows.map(rowToVettedEvent),
  };
  const slug = String(status)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return new Response(JSON.stringify(body, null, 2) + "\n", {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="histotap-vetted-${slug || "all"}.json"`,
      "cache-control": "no-store",
    },
  });
}

/**
 * Upsert a Good rating into the vetted pipeline table.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function upsertVetted(request, url, env) {
  const text = await request.text();
  if (text.length > MAX_VETTED_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }
  let body;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const denied = requireAdmin(url, env, {
    headerSecret: request.headers.get("x-admin-secret"),
    bodySecret: body?.secret,
  });
  if (denied) return denied;

  const eventId = String(body.eventId || body.id || "").trim().slice(0, 120);
  const title = String(body.title || "").trim().slice(0, 300);
  const prompt = String(body.prompt || "").trim().slice(0, 1200);
  if (!eventId || !title || !prompt) {
    return json({ error: "invalid_fields", message: "eventId, title, prompt required" }, 400);
  }

  await ensureVettedSchema(env);

  const status = String(body.status || VETTED_STATUS_AWAITING_ANECDOTE).slice(0, 80);
  const now = new Date().toISOString();
  const vettedAt =
    typeof body.vettedAt === "string" && body.vettedAt
      ? body.vettedAt.slice(0, 40)
      : now;

  const payload = {
    eventId,
    batchId: body.batchId == null ? null : String(body.batchId).slice(0, 120),
    title,
    prompt,
    era: body.era == null ? null : String(body.era).slice(0, 64),
    yearLabel: body.yearLabel == null ? null : String(body.yearLabel).slice(0, 80),
    yearRangeLabel:
      body.yearRangeLabel == null ? null : String(body.yearRangeLabel).slice(0, 80),
    theme: body.theme == null ? null : String(body.theme).slice(0, 80),
    why: body.why == null ? null : String(body.why).slice(0, 600),
    note: body.note == null ? null : String(body.note).slice(0, 280),
    status,
    vettedAt,
    year: body.year || null,
    yearRange: body.yearRange || null,
  };

  await env.DB.prepare(
    `INSERT INTO vetted_events (
      event_id, batch_id, title, prompt, era, year_label, year_range_label,
      theme, why, note, status, vetted_at, updated_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_id) DO UPDATE SET
      batch_id = excluded.batch_id,
      title = excluded.title,
      prompt = excluded.prompt,
      era = excluded.era,
      year_label = excluded.year_label,
      year_range_label = excluded.year_range_label,
      theme = excluded.theme,
      why = excluded.why,
      note = excluded.note,
      status = excluded.status,
      vetted_at = vetted_events.vetted_at,
      updated_at = excluded.updated_at,
      payload_json = excluded.payload_json`
  )
    .bind(
      eventId,
      payload.batchId,
      title,
      prompt,
      payload.era,
      payload.yearLabel,
      payload.yearRangeLabel,
      payload.theme,
      payload.why,
      payload.note,
      status,
      vettedAt,
      now,
      JSON.stringify(payload)
    )
    .run();

  return json({
    ok: true,
    eventId,
    status,
    vettedAt,
    updatedAt: now,
  });
}

/**
 * Remove a vetted row when the rater leaves Good.
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function deleteVetted(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;
  const eventId = String(url.searchParams.get("eventId") || "").trim().slice(0, 120);
  if (!eventId) {
    return json({ error: "eventId_required" }, 400);
  }
  await ensureVettedSchema(env);
  const result = await env.DB.prepare(`DELETE FROM vetted_events WHERE event_id = ?`)
    .bind(eventId)
    .run();
  return json({
    ok: true,
    eventId,
    deleted: Number(result?.meta?.changes || 0),
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 * @param {string | null} [forceStatus]
 */
async function queryVetted(url, env, forceStatus = null) {
  const status =
    forceStatus != null
      ? forceStatus
      : url.searchParams.get("status") != null && url.searchParams.get("status") !== ""
        ? url.searchParams.get("status")
        : null;
  const limit = Math.min(
    2000,
    Math.max(1, Math.floor(Number(url.searchParams.get("limit") || 500)))
  );
  if (status) {
    const { results } = await env.DB.prepare(
      `SELECT * FROM vetted_events WHERE status = ? ORDER BY updated_at DESC LIMIT ?`
    )
      .bind(String(status).slice(0, 80), limit)
      .all();
    return results || [];
  }
  const { results } = await env.DB.prepare(
    `SELECT * FROM vetted_events ORDER BY updated_at DESC LIMIT ?`
  )
    .bind(limit)
    .all();
  return results || [];
}

/** @param {Record<string, unknown>} row */
function rowToVettedEvent(row) {
  let payload = null;
  if (typeof row.payload_json === "string" && row.payload_json) {
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = null;
    }
  }
  return {
    eventId: row.event_id,
    batchId: row.batch_id,
    title: row.title,
    prompt: row.prompt,
    era: row.era,
    yearLabel: row.year_label,
    yearRangeLabel: row.year_range_label,
    theme: row.theme,
    why: row.why,
    note: row.note,
    status: row.status,
    vettedAt: row.vetted_at,
    updatedAt: row.updated_at,
    year: payload?.year || null,
    yearRange: payload?.yearRange || null,
  };
}

/**
 * @param {URL} url
 * @param {{ ADMIN_SECRET?: string }} env
 * @param {{ headerSecret?: string | null, bodySecret?: unknown }} [extras]
 */
function requireAdmin(url, env, extras = {}) {
  const secret = env.ADMIN_SECRET;
  if (!secret) {
    return json(
      {
        error: "admin_secret_unset",
        message:
          "Set Worker secret ADMIN_SECRET in the Cloudflare dashboard, then open stats.html.",
      },
      503
    );
  }
  const provided =
    url.searchParams.get("secret") ||
    (extras.headerSecret ? String(extras.headerSecret) : "") ||
    (extras.bodySecret != null ? String(extras.bodySecret) : "") ||
    "";
  if (provided !== secret) {
    return json({ error: "unauthorized" }, 401);
  }
  return null;
}

/** @param {unknown} v */
function csvCell(v) {
  if (v == null) return "";
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** @param {unknown} v @returns {number | null} */
function parseOptionalNonNegInt(v) {
  if (v == null || v === "") return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0) return null;
  // Cap at 24h so a stuck tab cannot blow the column.
  return Math.min(n, 86_400_000);
}

/** @param {unknown} v @returns {0 | 1 | null} */
function parseOptionalBool01(v) {
  if (v == null || v === "") return null;
  if (v === true || v === 1 || v === "1") return 1;
  if (v === false || v === 0 || v === "0") return 0;
  return null;
}

/** @param {unknown} v @param {number} maxLen @returns {string | null} */
function parseOptionalShortText(v, maxLen) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

/** @param {unknown} data @param {number} [status] */
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
