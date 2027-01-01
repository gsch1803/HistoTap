/**
 * HistoTap API worker: store guesses, score distribution, admin export,
 * vetted event+prompt pipeline rows, rater feedback, live batch generation,
 * dual-reveal phone-review progress, and the official prompt-queue / event bank.
 * Static assets are served by the ASSETS binding for non-/api routes
 * (see wrangler.jsonc run_worker_first).
 */

import { generateRaterBatch } from "./raterGenerate.js";
import {
  QUEUE_DIFFICULTIES,
  FORECAST_DAYS,
  EVENTS_PER_DAY,
  buildScheduleForecast,
  forecastStartPuzzle,
  puzzleNumberForNow,
  secondsUntilNextPuzzleRoll,
  normalizeDifficulties,
  primaryDifficulty,
  normalizeDecisionsMap,
  normalizeBankEvent,
  CARD_STATUS,
  GENERATE_DEFAULT_COUNT,
  normalizeQueueCardItem,
} from "./promptQueueCore.js";
import {
  ensurePromptQueueProcessSchema,
  seedPromptQueueCards,
  listPromptQueueCards,
  setCardStatus,
  buildPoolStats,
  resolveCurrentCard,
  buildGeneratePlan,
  buildWebhookPayload,
  returnReworkToUnreviewed,
  signatureHeaderValue,
  newRequestId,
} from "./promptQueueProcess.js";
import {
  ensureCommittedScheduleSchema,
  listCommittedDays,
  getCommittedDay,
  commitCompleteDaysFromBank,
  ensureFallbackDayForToday,
  uncommitFromEventId,
  uncommitFutureDaysContaining,
  buildForecastWithCommitted,
  committedDayLabel,
  maxScheduledPuzzle,
  nextCommitPuzzle,
} from "./committedSchedule.js";
import { withFixedCategory } from "../src/categoryLabel.js";
import {
  ensureGoldDeclinedSchema,
  ensureGoldBankImport,
  peekGoldImportMeta,
  listGoldNeedsDifficulty,
  listNeedsAnecdote,
  seedNeedsAnecdoteFromEmptyReveals,
  markNeedsAnecdoteSeedDone,
  GOLD_SOURCE,
} from "./goldImport.js";
import {
  recordDeclinedEvent,
  seedDeclinedFromScrapped,
  listDeclinedEvents,
} from "./declinedEvents.js";
import { loadGeneratorContext } from "./generatorContext.js";
import { findNearDuplicate } from "./nearDuplicate.js";
import {
  displayTitle,
  normalizedEventKey,
} from "./eventNormalize.js";
import {
  ensureWikiMediaSchema,
  ensureCardWiki,
  selectWikiImage,
  runWikiMediaBackfillTick,
  markWikiPending,
  wikiFromPayload,
  normalizeWiki,
} from "./wikiMedia.js";

const HISTOGRAM_BUCKET_SIZE = 50;
const SCORE_MAX_TOTAL = 1000;
const MAX_BODY_BYTES = 8_192;
const MAX_VETTED_BODY_BYTES = 32_768;
const MAX_FEEDBACK_BODY_BYTES = 262_144;
const MAX_DUAL_REVEAL_BODY_BYTES = 524_288;
const MAX_PROMPT_QUEUE_BODY_BYTES = 524_288;
/** Unguessable URL token for the dual-reveal phone review (not ADMIN_SECRET). */
const DUAL_REVEAL_REVIEW_TOKEN =
  "0aee8534a6867a29501cb4ecd6dde6c5c650fff8616ce770";
const DUAL_REVEAL_DEFAULT_BATCH = "candidate-batch-dual-reveal-100";
/** Unguessable URL token for the official prompt-queue phone review. */
const PROMPT_QUEUE_TOKEN =
  "080e82cb6d70a2115deba9e2f794e88ed3520691a59efe7e";
const PROMPT_QUEUE_DEFAULT_BATCH = "prompt-queue-official-v1";
/** Pipeline status after a Good rating in the event+prompt rater. */
const VETTED_STATUS_AWAITING_ANECDOTE = "awaiting approved anecdote";

/**
 * Per-isolate cache keyed by the D1 binding: guesses table + engagement
 * columns (migrations 0001–0003). Retries on the next request if bootstrap failed.
 * @type {WeakMap<object, Promise<void>>}
 */
const guessesSchemaByDb = new WeakMap();

/**
 * Idempotent guesses schema: CREATE TABLE/INDEX + ADD COLUMN for engagement
 * fields. Production D1 sometimes lags Wrangler migrations; without this,
 * POST /api/results fails with "no column named anecdote_dwell_ms" and the
 * daily histogram stays empty (client falls back to local n=1).
 * @param {{ DB: D1Database }} env
 */
async function ensureGuessesSchema(env) {
  let ready = guessesSchemaByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS guesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  puzzle_number INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  guess_years_ago REAL NOT NULL,
  answer_years_ago REAL,
  base_score INTEGER,
  multiplier REAL,
  score INTEGER NOT NULL,
  score_version INTEGER,
  difficulty TEXT,
  mode TEXT NOT NULL DEFAULT 'daily',
  created_at TEXT NOT NULL,
  UNIQUE (player_id, puzzle_number, item_id)
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_guesses_puzzle ON guesses (puzzle_number)`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_guesses_item ON guesses (item_id)`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_guesses_created ON guesses (created_at)`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_guesses_mode_puzzle ON guesses (mode, puzzle_number)`
        ),
      ]);

      // SQLite rejects duplicate ADD COLUMN; ignore those so re-runs are safe.
      const engagementColumns = [
        "anecdote_dwell_ms INTEGER",
        "wikipedia_clicked INTEGER",
        "anecdote_variant_id TEXT",
        "anecdote_experiment TEXT",
      ];
      for (const col of engagementColumns) {
        try {
          await env.DB.prepare(`ALTER TABLE guesses ADD COLUMN ${col}`).run();
        } catch (err) {
          const msg = String(err?.message || err);
          if (!/duplicate column name/i.test(msg)) throw err;
        }
      }
    })().catch((err) => {
      guessesSchemaByDb.delete(env.DB);
      throw err;
    });
    guessesSchemaByDb.set(env.DB, ready);
  }
  await ready;
}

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

/**
 * Per-isolate cache for rater_feedback schema bootstrap.
 * @type {WeakMap<object, Promise<void>>}
 */
const feedbackSchemaByDb = new WeakMap();

/**
 * Idempotent schema matching migrations/0005_rater_feedback.sql.
 * @param {{ DB: D1Database }} env
 */
async function ensureFeedbackSchema(env) {
  let ready = feedbackSchemaByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS rater_feedback (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  title TEXT NOT NULL,
  prompt TEXT,
  choice TEXT NOT NULL,
  note TEXT,
  era TEXT,
  theme TEXT,
  why TEXT,
  rated_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_rater_feedback_choice ON rater_feedback (choice)`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_rater_feedback_updated ON rater_feedback (updated_at)`
        ),
      ]);
    })().catch((err) => {
      feedbackSchemaByDb.delete(env.DB);
      throw err;
    });
    feedbackSchemaByDb.set(env.DB, ready);
  }
  await ready;
}

/**
 * Per-isolate cache for dual_reveal_review schema bootstrap.
 * @type {WeakMap<object, Promise<void>>}
 */
const dualRevealSchemaByDb = new WeakMap();

/**
 * Idempotent schema matching migrations/0006_dual_reveal_review.sql.
 * @param {{ DB: D1Database }} env
 */
async function ensureDualRevealSchema(env) {
  let ready = dualRevealSchemaByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS dual_reveal_review (
  batch_id TEXT PRIMARY KEY,
  current_index INTEGER NOT NULL DEFAULT 0,
  votes_json TEXT NOT NULL DEFAULT '{}',
  notes_json TEXT NOT NULL DEFAULT '{}',
  picks_json TEXT NOT NULL DEFAULT '{}',
  progress_text TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_dual_reveal_review_updated ON dual_reveal_review (updated_at)`
        ),
      ]);
    })().catch((err) => {
      dualRevealSchemaByDb.delete(env.DB);
      throw err;
    });
    dualRevealSchemaByDb.set(env.DB, ready);
  }
  await ready;
}

/**
 * Per-isolate cache for prompt-queue / event-bank / forecast schema bootstrap.
 * @type {WeakMap<object, Promise<void>>}
 */
const promptQueueSchemaByDb = new WeakMap();

/**
 * Idempotent schema matching migrations/0007_prompt_queue.sql.
 * Does not alter dual_reveal_review.
 * @param {{ DB: D1Database }} env
 */
async function ensurePromptQueueSchema(env) {
  let ready = promptQueueSchemaByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS prompt_queue_review (
  batch_id TEXT PRIMARY KEY,
  current_index INTEGER NOT NULL DEFAULT 0,
  decisions_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_prompt_queue_review_updated ON prompt_queue_review (updated_at)`
        ),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS event_bank (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  era TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT,
  anecdote_pick TEXT NOT NULL,
  anecdote_text TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  difficulties_json TEXT,
  feedback TEXT,
  theme TEXT,
  date_label TEXT,
  payload_json TEXT,
  approved_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_event_bank_era ON event_bank (era)`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_event_bank_updated ON event_bank (updated_at)`
        ),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS schedule_forecast (
  puzzle_number INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  event_ids_json TEXT NOT NULL,
  eras_json TEXT NOT NULL DEFAULT '[]',
  titles_json TEXT NOT NULL DEFAULT '[]',
  difficulties_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_schedule_forecast_updated ON schedule_forecast (updated_at)`
        ),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS schedule_forecast_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  start_puzzle INTEGER NOT NULL DEFAULT 0,
  forecast_days INTEGER NOT NULL DEFAULT 14,
  shortage_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
)`),
      ]);
      // Live D1 may predate multi-difficulty; ADD COLUMN is idempotent via catch.
      try {
        await env.DB.prepare(
          `ALTER TABLE event_bank ADD COLUMN difficulties_json TEXT`
        ).run();
      } catch (err) {
        const msg = String(err?.message || err);
        if (!/duplicate column name/i.test(msg)) throw err;
      }
      await ensurePromptQueueProcessSchema(env);
      await ensureCommittedScheduleSchema(env);
      await ensureGoldDeclinedSchema(env);
      await ensureWikiMediaSchema(env);
    })().catch((err) => {
      promptQueueSchemaByDb.delete(env.DB);
      throw err;
    });
    promptQueueSchemaByDb.set(env.DB, ready);
  }
  await ready;
}

export default {
  /**
   * @param {Request} request
   * @param {{
   *   DB?: D1Database,
   *   ASSETS?: { fetch: typeof fetch },
   *   ADMIN_SECRET?: string,
   *   OPENAI_API_KEY?: string,
   *   OPENAI_MODEL?: string,
   *   GENERATE_WEBHOOK_URL?: string,
   *   GENERATE_WEBHOOK_SECRET?: string,
   * }} env
   */
  async fetch(request, env, ctx) {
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
      if (url.pathname === "/api/feedback" && request.method === "POST") {
        return await upsertFeedback(request, url, env);
      }
      if (url.pathname === "/api/feedback" && request.method === "GET") {
        return await listFeedback(url, env);
      }
      if (url.pathname === "/api/feedback/export.json" && request.method === "GET") {
        return await exportFeedbackJson(url, env);
      }
      if (url.pathname === "/api/rater/generate" && request.method === "POST") {
        return await generateRaterBatchHandler(request, url, env);
      }
      if (url.pathname === "/api/dual-reveal-review" && request.method === "GET") {
        return await getDualRevealReview(url, env);
      }
      if (url.pathname === "/api/dual-reveal-review" && request.method === "PUT") {
        return await putDualRevealReview(request, url, env);
      }
      if (url.pathname === "/api/dual-reveal-review" && request.method === "DELETE") {
        return await deleteDualRevealReview(url, env);
      }
      if (
        url.pathname === "/api/dual-reveal-review/export.txt" &&
        request.method === "GET"
      ) {
        return await exportDualRevealReviewText(url, env);
      }
      if (url.pathname === "/api/prompt-queue" && request.method === "GET") {
        return await getPromptQueue(url, env, request, ctx);
      }
      if (url.pathname === "/api/prompt-queue" && request.method === "PUT") {
        return await putPromptQueue(request, url, env);
      }
      if (
        url.pathname === "/api/prompt-queue/wiki-image" &&
        request.method === "PUT"
      ) {
        return await putPromptQueueWikiImage(request, url, env);
      }
      if (
        url.pathname === "/api/prompt-queue/wiki-resolve" &&
        request.method === "POST"
      ) {
        return await postPromptQueueWikiResolve(request, url, env);
      }
      if (url.pathname === "/api/prompt-queue/forecast" && request.method === "GET") {
        return await getPromptQueueForecast(url, env, request);
      }
      if (url.pathname === "/api/prompt-queue/generate" && request.method === "GET") {
        return await getPromptQueueGenerate(url, env, request);
      }
      if (url.pathname === "/api/prompt-queue/generate" && request.method === "POST") {
        return await postPromptQueueGenerate(request, url, env);
      }
      if (url.pathname === "/api/prompt-queue/ingest" && request.method === "POST") {
        return await postPromptQueueIngest(request, url, env, ctx);
      }
      if (
        (url.pathname === "/api/prompt-queue/generator-context" ||
          url.pathname === "/api/prompt-queue/generator-context.txt") &&
        request.method === "GET"
      ) {
        return await getPromptQueueGeneratorContext(url, env, request);
      }
      if (url.pathname === "/api/prompt-queue/gold-import" && request.method === "POST") {
        return await postGoldImport(request, url, env);
      }
      if (url.pathname === "/api/prompt-queue/gold" && request.method === "PUT") {
        return await putGoldDifficulty(request, url, env);
      }
      if (
        url.pathname === "/api/prompt-queue/near-duplicates" &&
        request.method === "GET"
      ) {
        return await getNearDuplicates(url, env);
      }
      if (
        url.pathname === "/api/prompt-queue/near-duplicates/release" &&
        request.method === "POST"
      ) {
        return await postReleaseNearDuplicate(request, url, env);
      }
      if (url.pathname === "/api/puzzle" && request.method === "GET") {
        return await getPuzzleDay(url, env, request);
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

  await ensureGuessesSchema(env);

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

  await ensureGuessesSchema(env);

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
 * Persist phone-rater ratings (all choices + notes) for pipeline / taste distillation.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function upsertFeedback(request, url, env) {
  const text = await request.text();
  if (text.length > MAX_FEEDBACK_BODY_BYTES) {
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

  await ensureFeedbackSchema(env);

  const ratings = Array.isArray(body.ratings)
    ? body.ratings
    : body.eventId
      ? [body]
      : [];
  if (!ratings.length) {
    return json({ error: "ratings_required" }, 400);
  }

  const now = new Date().toISOString();
  let saved = 0;
  const stmts = [];

  for (const raw of ratings.slice(0, 500)) {
    const eventId = String(raw.eventId || raw.id || "")
      .trim()
      .slice(0, 120);
    const title = String(raw.title || "")
      .trim()
      .slice(0, 300);
    const choice = String(raw.choice || "")
      .trim()
      .slice(0, 32);
    if (!eventId || !title || !["good", "bad_event", "bad_prompt"].includes(choice)) {
      continue;
    }
    const prompt = raw.prompt == null ? null : String(raw.prompt).slice(0, 1200);
    const note = raw.note == null ? null : String(raw.note).slice(0, 280);
    const batchId = raw.batchId == null ? null : String(raw.batchId).slice(0, 120);
    const era = raw.era == null ? null : String(raw.era).slice(0, 64);
    const theme = raw.theme == null ? null : String(raw.theme).slice(0, 80);
    const why = raw.why == null ? null : String(raw.why).slice(0, 600);
    const ratedAt =
      typeof raw.ratedAt === "string" && raw.ratedAt
        ? raw.ratedAt.slice(0, 40)
        : now;
    const payload = {
      eventId,
      batchId,
      title,
      prompt,
      choice,
      note,
      era,
      theme,
      why,
      ratedAt,
      year: raw.year || null,
      yearRange: raw.yearRange || null,
    };

    stmts.push(
      env.DB.prepare(
        `INSERT INTO rater_feedback (
          event_id, batch_id, title, prompt, choice, note, era, theme, why,
          rated_at, updated_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(event_id) DO UPDATE SET
          batch_id = excluded.batch_id,
          title = excluded.title,
          prompt = excluded.prompt,
          choice = excluded.choice,
          note = excluded.note,
          era = excluded.era,
          theme = excluded.theme,
          why = excluded.why,
          rated_at = excluded.rated_at,
          updated_at = excluded.updated_at,
          payload_json = excluded.payload_json`
      ).bind(
        eventId,
        batchId,
        title,
        prompt,
        choice,
        note,
        era,
        theme,
        why,
        ratedAt,
        now,
        JSON.stringify(payload)
      )
    );
    saved += 1;
  }

  if (!stmts.length) {
    return json({ error: "no_valid_ratings" }, 400);
  }

  // D1 batch max is generous; chunk for safety.
  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  return json({ ok: true, saved, updatedAt: now });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function listFeedback(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;
  await ensureFeedbackSchema(env);
  const rows = await queryFeedback(url, env);
  return json({
    count: rows.length,
    choice: url.searchParams.get("choice") || null,
    events: rows.map(rowToFeedback),
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ADMIN_SECRET?: string }} env
 */
async function exportFeedbackJson(url, env) {
  const denied = requireAdmin(url, env);
  if (denied) return denied;
  await ensureFeedbackSchema(env);
  const rows = await queryFeedback(url, env);
  const body = {
    exportedAt: new Date().toISOString(),
    choice: url.searchParams.get("choice") || null,
    count: rows.length,
    ratings: rows.map(rowToFeedback),
  };
  return new Response(JSON.stringify(body, null, 2) + "\n", {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="histotap-rater-feedback.json"',
      "cache-control": "no-store",
    },
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function queryFeedback(url, env) {
  const choice = url.searchParams.get("choice");
  const limit = Math.min(
    5000,
    Math.max(1, Math.floor(Number(url.searchParams.get("limit") || 2000)))
  );
  if (choice) {
    const { results } = await env.DB.prepare(
      `SELECT * FROM rater_feedback WHERE choice = ? ORDER BY updated_at DESC LIMIT ?`
    )
      .bind(String(choice).slice(0, 32), limit)
      .all();
    return results || [];
  }
  const { results } = await env.DB.prepare(
    `SELECT * FROM rater_feedback ORDER BY updated_at DESC LIMIT ?`
  )
    .bind(limit)
    .all();
  return results || [];
}

/** @param {Record<string, unknown>} row */
function rowToFeedback(row) {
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
    choice: row.choice,
    note: row.note,
    era: row.era,
    theme: row.theme,
    why: row.why,
    ratedAt: row.rated_at,
    updatedAt: row.updated_at,
    year: payload?.year || null,
    yearRange: payload?.yearRange || null,
  };
}

/**
 * Generate a fresh 10-event rater batch using the taste-fit generator + feedback.
 * Requires Worker secret OPENAI_API_KEY (and ADMIN_SECRET).
 * @param {Request} request
 * @param {URL} url
 * @param {{
 *   DB: D1Database,
 *   ASSETS?: { fetch: typeof fetch },
 *   ADMIN_SECRET?: string,
 *   OPENAI_API_KEY?: string,
 *   OPENAI_MODEL?: string,
 * }} env
 */
async function generateRaterBatchHandler(request, url, env) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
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

  if (!env.OPENAI_API_KEY) {
    return json(
      {
        error: "openai_key_unset",
        message:
          "Set Worker secret OPENAI_API_KEY in the Cloudflare dashboard (same place as ADMIN_SECRET) so Generate new examples can call the taste-fit generator. Optional: OPENAI_MODEL (default gpt-4o-mini).",
      },
      503
    );
  }

  if (!env.ASSETS) {
    return json(
      {
        error: "assets_unbound",
        message: "ASSETS binding missing — cannot load taste-pack / seen-events.",
      },
      503
    );
  }

  await ensureVettedSchema(env);
  await ensureFeedbackSchema(env);

  const [tastePack, seen, vettedRows, feedbackRows] = await Promise.all([
    fetchAssetJson(env, "/data/generator/taste-pack.json"),
    fetchAssetJson(env, "/data/generator/seen-events.json"),
    listAllVettedTitles(env),
    listAllFeedback(env),
  ]);

  try {
    const result = await generateRaterBatch({
      tastePack,
      seen,
      feedbackRows,
      vettedRows,
      openaiKey: env.OPENAI_API_KEY,
      model: env.OPENAI_MODEL || body.model || "gpt-4o-mini",
      n: body.n || 10,
    });
    return json({ ok: true, ...result });
  } catch (err) {
    const code = err?.code || "generate_failed";
    const status = code === "openai_error" && err.status === 401 ? 502 : 500;
    return json(
      {
        error: code,
        message: String(err?.message || err),
        rejected: err?.rejected || undefined,
      },
      status
    );
  }
}

/**
 * @param {{ ASSETS: { fetch: typeof fetch } }} env
 * @param {string} pathname
 */
async function fetchAssetJson(env, pathname) {
  const res = await env.ASSETS.fetch(new Request(`https://assets.local${pathname}`));
  if (!res.ok) {
    throw new Error(`Failed to load ${pathname}: ${res.status}`);
  }
  return res.json();
}

/** @param {{ DB: D1Database }} env */
async function listAllVettedTitles(env) {
  const { results } = await env.DB.prepare(
    `SELECT event_id AS eventId, title FROM vetted_events LIMIT 5000`
  ).all();
  return results || [];
}

/** @param {{ DB: D1Database }} env */
async function listAllFeedback(env) {
  const { results } = await env.DB.prepare(
    `SELECT event_id AS eventId, title, prompt, choice, note FROM rater_feedback LIMIT 5000`
  ).all();
  return (results || []).map((r) => ({
    eventId: r.eventId,
    title: r.title,
    prompt: r.prompt,
    choice: r.choice,
    note: r.note,
  }));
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
 * Dual-reveal phone review: load votes, notes, picks, and current card index.
 * Auth is the unguessable URL token (not ADMIN_SECRET).
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function getDualRevealReview(url, env) {
  const denied = requireDualRevealToken(url);
  if (denied) return denied;
  await ensureDualRevealSchema(env);

  const batchId = dualRevealBatchId(url);
  const row = await env.DB.prepare(
    `SELECT batch_id, current_index, votes_json, notes_json, picks_json,
            progress_text, updated_at
     FROM dual_reveal_review WHERE batch_id = ?`
  )
    .bind(batchId)
    .first();

  if (!row) {
    return json({
      ok: true,
      batchId,
      index: 0,
      votes: {},
      notes: {},
      picks: {},
      progressText: "",
      updatedAt: null,
    });
  }

  return json({
    ok: true,
    batchId: row.batch_id,
    index: Number(row.current_index) || 0,
    votes: parseJsonObject(row.votes_json),
    notes: parseJsonObject(row.notes_json),
    picks: parseJsonObject(row.picks_json),
    progressText: String(row.progress_text || ""),
    updatedAt: row.updated_at || null,
  });
}

/**
 * Dual-reveal phone review: upsert progress after each vote / note / pick / page.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function putDualRevealReview(request, url, env) {
  const text = await request.text();
  if (text.length > MAX_DUAL_REVEAL_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }
  let body;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const denied = requireDualRevealToken(url, {
    headerToken: request.headers.get("x-dual-reveal-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensureDualRevealSchema(env);

  const batchId = String(body.batchId || dualRevealBatchId(url))
    .trim()
    .slice(0, 120);
  if (!batchId) {
    return json({ error: "batch_required" }, 400);
  }

  const index = Math.max(0, Math.min(10_000, Math.round(Number(body.index) || 0)));
  const votes = body.votes && typeof body.votes === "object" ? body.votes : {};
  const notes = body.notes && typeof body.notes === "object" ? body.notes : {};
  const picks = body.picks && typeof body.picks === "object" ? body.picks : {};
  const progressText =
    body.progressText == null ? "" : String(body.progressText).slice(0, 400_000);
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO dual_reveal_review (
      batch_id, current_index, votes_json, notes_json, picks_json,
      progress_text, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(batch_id) DO UPDATE SET
      current_index = excluded.current_index,
      votes_json = excluded.votes_json,
      notes_json = excluded.notes_json,
      picks_json = excluded.picks_json,
      progress_text = excluded.progress_text,
      updated_at = excluded.updated_at`
  )
    .bind(
      batchId,
      index,
      JSON.stringify(votes),
      JSON.stringify(notes),
      JSON.stringify(picks),
      progressText,
      now
    )
    .run();

  return json({ ok: true, batchId, index, updatedAt: now });
}

/**
 * Clear dual-reveal review progress for a batch (token-gated).
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function deleteDualRevealReview(url, env) {
  const denied = requireDualRevealToken(url);
  if (denied) return denied;
  await ensureDualRevealSchema(env);

  const batchId = dualRevealBatchId(url);
  const result = await env.DB.prepare(
    `DELETE FROM dual_reveal_review WHERE batch_id = ?`
  )
    .bind(batchId)
    .run();

  return json({
    ok: true,
    batchId,
    deleted: Number(result?.meta?.changes || 0),
  });
}

/**
 * Text export of dual-reveal review progress stored on the server.
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function exportDualRevealReviewText(url, env) {
  const denied = requireDualRevealToken(url);
  if (denied) return denied;
  await ensureDualRevealSchema(env);

  const batchId = dualRevealBatchId(url);
  const row = await env.DB.prepare(
    `SELECT progress_text, updated_at FROM dual_reveal_review WHERE batch_id = ?`
  )
    .bind(batchId)
    .first();

  const body =
    row && String(row.progress_text || "").trim()
      ? String(row.progress_text)
      : `batch: ${batchId}\n(no progress saved yet)\n`;

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="histotap-${batchId}-progress.txt"`,
    },
  });
}

/**
 * @param {URL} url
 * @param {{ headerToken?: string | null, bodyToken?: unknown }} [extras]
 */
function requireDualRevealToken(url, extras = {}) {
  const provided =
    url.searchParams.get("t") ||
    url.searchParams.get("token") ||
    (extras.headerToken ? String(extras.headerToken) : "") ||
    (extras.bodyToken != null ? String(extras.bodyToken) : "") ||
    "";
  if (provided !== DUAL_REVEAL_REVIEW_TOKEN) {
    return json({ error: "unauthorized" }, 401);
  }
  return null;
}

/** @param {URL} url */
function dualRevealBatchId(url) {
  const fromQuery =
    url.searchParams.get("batch") || url.searchParams.get("batchId") || "";
  const id = String(fromQuery || DUAL_REVEAL_DEFAULT_BATCH)
    .trim()
    .slice(0, 120);
  return id || DUAL_REVEAL_DEFAULT_BATCH;
}

/** @param {unknown} raw */
function parseJsonObject(raw) {
  if (raw == null || raw === "") return {};
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

/**
 * Official prompt queue: load decisions, bank, and 2-week D1 forecast.
 * Auth is the unguessable URL token (not ADMIN_SECRET). Leaves dual_reveal_review alone.
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function getPromptQueue(url, env, request, ctx) {
  const denied = requirePromptQueueToken(url);
  if (denied) return denied;
  await ensurePromptQueueSchema(env);

  const batchId = promptQueueBatchId(url);
  const row = await env.DB.prepare(
    `SELECT batch_id, current_index, current_event_id, decisions_json, updated_at
     FROM prompt_queue_review WHERE batch_id = ?`
  )
    .bind(batchId)
    .first();

  const decisions = row
    ? normalizeDecisionsMap(parseJsonObject(row.decisions_json))
    : {};
  // Warm GET: skip re-syncing every decision into cards (PUT already updates).
  await seedPromptQueueCards(env, request, batchId, decisions, {
    syncFromDecisions: false,
  });

  // One-time legacy scrap → declined seed (cheap skip after first run).
  await seedDeclinedFromScrapped(env);

  // Gold import: peek meta first so warm loads skip schedule/events matching.
  let goldImport = await peekGoldImportMeta(env);
  if (!goldImport) {
    const staticEvents = await loadStaticEventsForContext(env, request);
    goldImport = await ensureGoldBankImport(env, request, {
      existingRows: [
        ...staticEvents,
        ...(await listBankAndCardRowsForMatch(env)),
      ],
    });
  }

  // Empty-reveal gold → needs_anecdote line (one-time; warm loads skip via meta).
  const anecdoteSeed = await seedNeedsAnecdoteFromEmptyReveals(env, {
    batchId,
  });
  let anecdoteUncommit = { removed: [], cutFrom: null, currentPuzzle: null };
  if (!anecdoteSeed.skipped) {
    const anecdoteUncommitIds =
      anecdoteSeed.uncommitIds?.length > 0
        ? anecdoteSeed.uncommitIds
        : anecdoteSeed.movedIds || [];
    if (anecdoteUncommitIds.length) {
      anecdoteUncommit = await uncommitFutureDaysContaining(
        env,
        anecdoteUncommitIds
      );
    }
    // Record completion only after seed + uncommit so a failed uncommit retries.
    await markNeedsAnecdoteSeedDone(env, {
      moved: anecdoteSeed.moved,
      ratedMoved: anecdoteSeed.ratedMoved,
      uncommittedDays: anecdoteUncommit.removed || [],
    });
  }

  const preferredId = row?.current_event_id
    ? String(row.current_event_id)
    : null;

  const [
    bank,
    unreviewed,
    rework,
    goldNeedsDifficulty,
    anecdoteNeeds,
    nearDuplicates,
    generation,
  ] = await Promise.all([
    listEventBank(env),
    listPromptQueueCards(env, CARD_STATUS.unreviewed),
    listPromptQueueCards(env, CARD_STATUS.rework),
    listGoldNeedsDifficulty(env),
    listNeedsAnecdote(env),
    listHeldNearDuplicates(env),
    getGenerationStatus(env, batchId),
  ]);

  // Day assembly ignores gold until difficulties + reveals are set.
  const bankForPool = bank.filter(
    (b) => !b.needs_difficulty && !b.needs_anecdote
  );
  const pool = buildPoolStats(bankForPool, unreviewed);
  // Forecast first so the next-card picker can use shortage (not raw ratios).
  const forecastBundle = await rebuildAndPersistForecast(env, request, {
    bankAll: bank,
  });
  // Gold needing difficulty (with reveals) is shown first in the main review flow.
  let current = resolveCurrentCard(
    unreviewed,
    bankForPool,
    preferredId,
    goldNeedsDifficulty,
    forecastBundle.shortage
  );

  // Never resolve Wikipedia on the request path (seed-slowdown lesson). Prefer
  // payload.wiki already stored; resolve current + a few pending rows in waitUntil.
  if (current && !current.wiki) {
    const fromPayload = wikiFromPayload(
      /** @type {{ payload_json?: unknown }} */ (current).payload_json
    );
    if (fromPayload) current = { ...current, wiki: fromPayload };
  }
  if (ctx && typeof ctx.waitUntil === "function") {
    const currentCard = current;
    ctx.waitUntil(
      (async () => {
        if (currentCard) {
          try {
            await ensureCardWiki(env, currentCard);
          } catch (err) {
            console.error("wiki resolve current", err);
          }
        }
        await runWikiMediaBackfillTick(env);
      })().catch((err) => console.error("wiki backfill", err))
    );
  }

  return json({
    ok: true,
    batchId,
    index: row ? Number(row.current_index) || 0 : 0,
    currentEventId: current ? current.id : null,
    current,
    decisions,
    updatedAt: row?.updated_at || null,
    difficulties: QUEUE_DIFFICULTIES,
    bank,
    unreviewed: pool.unreviewed,
    approved: pool.approved,
    reworkCount: rework.length,
    anecdoteCount: anecdoteNeeds.length,
    generation,
    forecast: forecastBundle.forecast,
    shortage: forecastBundle.shortage,
    committed: forecastBundle.committed || [],
    newlyCommitted: forecastBundle.newlyCommitted || [],
    goldNeedsDifficulty,
    goldImport,
    anecdoteNeeds,
    anecdoteSeed: {
      skipped: Boolean(anecdoteSeed.skipped),
      moved: anecdoteSeed.moved,
      ratedMoved: anecdoteSeed.ratedMoved,
      uncommittedDays: anecdoteUncommit.removed || [],
    },
    nearDuplicates,
    webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function getPromptQueueForecast(url, env, request) {
  const denied = requirePromptQueueToken(url);
  if (denied) return denied;
  await ensurePromptQueueSchema(env);
  const forecastBundle = await rebuildAndPersistForecast(env, request);
  return json({
    ok: true,
    forecast: forecastBundle.forecast,
    shortage: forecastBundle.shortage,
    bankCount: forecastBundle.bankCount,
    committed: forecastBundle.committed || [],
    newlyCommitted: forecastBundle.newlyCommitted || [],
  });
}

/**
 * Save queue progress; approve upserts event_bank and refreshes the D1 forecast.
 * Disapprove keeps feedback in decisions only (no bank row).
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 */
async function putPromptQueue(request, url, env) {
  const text = await request.text();
  if (text.length > MAX_PROMPT_QUEUE_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }
  let body;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);

  const batchId = String(body.batchId || promptQueueBatchId(url))
    .trim()
    .slice(0, 120);
  if (!batchId) {
    return json({ error: "batch_required" }, 400);
  }

  const index = Math.max(
    0,
    Math.min(10_000, Math.round(Number(body.index) || 0))
  );
  let decisions =
    body.decisions && typeof body.decisions === "object" ? body.decisions : {};

  const decision = body.decision && typeof body.decision === "object"
    ? body.decision
    : null;
  const now = new Date().toISOString();

  if (decision) {
    const eventId = String(decision.eventId || decision.id || "")
      .trim()
      .slice(0, 160);
    if (!eventId) {
      return json({ error: "event_id_required" }, 400);
    }
    let choice = String(decision.choice || "").trim().toLowerCase();
    // Legacy "disapprove" maps to rework (keep card + feedback for generator).
    if (choice === "disapprove") choice = "rework";
    if (choice === "decline") choice = "scrap";
    if (choice !== "approve" && choice !== "rework" && choice !== "scrap") {
      return json({ error: "choice_required" }, 400);
    }
    const anecdotePick = String(decision.anecdotePick || "")
      .trim()
      .toLowerCase();
    if (
      choice === "approve" &&
      anecdotePick !== "significance" &&
      anecdotePick !== "anecdote"
    ) {
      return json({ error: "anecdote_pick_required" }, 400);
    }
    const difficulties = normalizeDifficulties(
      decision.difficulties != null ? decision.difficulties : decision.difficulty
    );
    if (choice === "approve" && !difficulties.length) {
      return json(
        {
          error: "difficulty_required",
          message: `Select at least one difficulty: ${QUEUE_DIFFICULTIES.join(", ")}`,
        },
        400
      );
    }
    const difficulty = primaryDifficulty(difficulties);

    const feedback =
      decision.feedback == null ? "" : String(decision.feedback).slice(0, 4000);
    if (choice === "rework" && !feedback.trim()) {
      return json(
        {
          error: "feedback_required",
          message: "Add feedback before sending a card to rework",
        },
        400
      );
    }
    const card = decision.card && typeof decision.card === "object"
      ? decision.card
      : {};
    const era = String(card.era || decision.era || "").trim();
    const title = String(card.event || card.title || decision.title || eventId)
      .trim()
      .slice(0, 300);
    const prompt = String(card.prompt || decision.prompt || "").slice(0, 2000);
    const theme = String(card.theme || "").slice(0, 200);
    const dateLabel = String(card.date || "").slice(0, 120);
    const modern = String(card.modern_significance || "");
    const traditional = String(card.traditional_anecdote || "");
    const anecdoteText =
      anecdotePick === "significance"
        ? modern
        : anecdotePick === "anecdote"
          ? traditional
          : "";

    await seedPromptQueueCards(env, request, batchId, decisions);

    decisions = {
      ...decisions,
      [eventId]: {
        choice,
        anecdotePick: anecdotePick || null,
        difficulty: difficulty || null,
        difficulties: difficulties.length ? difficulties : null,
        feedback,
        updatedAt: now,
      },
    };

    const isGoldCleanup =
      Boolean(card.goldCleanup) ||
      String(card.source || "").toLowerCase() === GOLD_SOURCE ||
      Boolean(card.needs_difficulty);

    if (choice === "approve") {
      if (!era) {
        return json({ error: "era_required" }, 400);
      }
      const difficultiesJson = JSON.stringify(difficulties);
      if (isGoldCleanup) {
        // Gold is already in the bank — set difficulties and clear the flag.
        // source: gold stays untouched.
        await env.DB.prepare(
          `UPDATE event_bank
           SET difficulty = ?, difficulties_json = ?, needs_difficulty = 0,
               anecdote_pick = ?, anecdote_text = ?, feedback = ?,
               traditional_anecdote = COALESCE(NULLIF(?, ''), traditional_anecdote),
               modern_significance = COALESCE(NULLIF(?, ''), modern_significance),
               updated_at = ?
           WHERE event_id = ?`
        )
          .bind(
            difficulty,
            difficultiesJson,
            anecdotePick,
            anecdoteText.slice(0, 8000),
            feedback,
            traditional,
            modern,
            now,
            eventId
          )
          .run();
      } else {
        // Prefer wiki already on the review card; fall back to stored payload.
        let wiki = normalizeWiki(card.wiki);
        if (!wiki) {
          const existingCard = await env.DB.prepare(
            `SELECT payload_json FROM prompt_queue_cards WHERE event_id = ?`
          )
            .bind(eventId)
            .first();
          wiki = wikiFromPayload(existingCard?.payload_json);
        }
        await env.DB.prepare(
          `INSERT INTO event_bank (
            event_id, batch_id, era, title, prompt, anecdote_pick, anecdote_text,
            difficulty, difficulties_json, feedback, theme, date_label, payload_json,
            approved_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(event_id) DO UPDATE SET
            batch_id = excluded.batch_id,
            era = excluded.era,
            title = excluded.title,
            prompt = excluded.prompt,
            anecdote_pick = excluded.anecdote_pick,
            anecdote_text = excluded.anecdote_text,
            difficulty = excluded.difficulty,
            difficulties_json = excluded.difficulties_json,
            feedback = excluded.feedback,
            theme = excluded.theme,
            date_label = excluded.date_label,
            payload_json = excluded.payload_json,
            needs_difficulty = 0,
            updated_at = excluded.updated_at`
        )
          .bind(
            eventId,
            batchId,
            era,
            title,
            prompt,
            anecdotePick,
            anecdoteText.slice(0, 8000),
            difficulty,
            difficultiesJson,
            feedback,
            theme,
            dateLabel,
            JSON.stringify({
              modern_significance: modern,
              traditional_anecdote: traditional,
              difficulties,
              card,
              ...(wiki ? { wiki } : {}),
            }).slice(0, 100_000),
            now,
            now
          )
          .run();
      }
      await ensurePromptQueueCardForDecision(env, {
        eventId,
        batchId,
        card: {
          era,
          title,
          date_label: dateLabel,
          theme,
          prompt,
          modern_significance: modern,
          traditional_anecdote: traditional,
        },
        status: CARD_STATUS.approved,
        feedback,
        now,
      });
    } else if (choice === "rework") {
      await env.DB.prepare(`DELETE FROM event_bank WHERE event_id = ?`)
        .bind(eventId)
        .run();
      await ensurePromptQueueCardForDecision(env, {
        eventId,
        batchId,
        card: {
          era,
          title,
          date_label: dateLabel,
          theme,
          prompt,
          modern_significance: modern,
          traditional_anecdote: traditional,
        },
        status: CARD_STATUS.rework,
        feedback,
        now,
      });
      await uncommitFromEventId(env, eventId);
    } else {
      // scrap / decline (uninteresting) — keep card status + declined_events row
      await env.DB.prepare(`DELETE FROM event_bank WHERE event_id = ?`)
        .bind(eventId)
        .run();
      await ensurePromptQueueCardForDecision(env, {
        eventId,
        batchId,
        card: {
          era,
          title,
          date_label: dateLabel,
          theme,
          prompt,
          modern_significance: modern,
          traditional_anecdote: traditional,
        },
        status: CARD_STATUS.scrapped,
        feedback,
        now,
      });
      await recordDeclinedEvent(env, {
        id: eventId,
        title,
        date_label: dateLabel,
        era,
        feedback,
        payload: { card, choice: "decline" },
      }, now);
      await uncommitFromEventId(env, eventId);
    }
  } else if (body.decisions && typeof body.decisions === "object") {
    decisions = normalizeDecisionsMap(body.decisions);
  }

  decisions = normalizeDecisionsMap(decisions);
  await seedPromptQueueCards(env, request, batchId, decisions);

  const bank = await listEventBank(env);
  const unreviewed = await listPromptQueueCards(env, CARD_STATUS.unreviewed);
  const rework = await listPromptQueueCards(env, CARD_STATUS.rework);
  const goldNeedsDifficulty = await listGoldNeedsDifficulty(env);
  const anecdoteNeeds = await listNeedsAnecdote(env);
  const bankForPool = bank.filter(
    (b) => !b.needs_difficulty && !b.needs_anecdote
  );
  const forecastBundle = await rebuildAndPersistForecast(env, request, {
    bankAll: bank,
  });
  let next = resolveCurrentCard(
    unreviewed,
    bankForPool,
    null,
    goldNeedsDifficulty,
    forecastBundle.shortage
  );
  if (next && !next.wiki) {
    const fromPayload = wikiFromPayload(
      /** @type {{ payload_json?: unknown }} */ (next).payload_json
    );
    if (fromPayload) next = { ...next, wiki: fromPayload };
  }
  const currentEventId = next ? next.id : null;

  await env.DB.prepare(
    `INSERT INTO prompt_queue_review (
      batch_id, current_index, current_event_id, decisions_json, updated_at
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(batch_id) DO UPDATE SET
      current_index = excluded.current_index,
      current_event_id = excluded.current_event_id,
      decisions_json = excluded.decisions_json,
      updated_at = excluded.updated_at`
  )
    .bind(batchId, index, currentEventId, JSON.stringify(decisions), now)
    .run();

  const pool = buildPoolStats(bankForPool, unreviewed);
  const generation = await getGenerationStatus(env, batchId);

  return json({
    ok: true,
    batchId,
    index,
    currentEventId,
    current: next,
    decisions,
    updatedAt: now,
    bank,
    unreviewed: pool.unreviewed,
    approved: pool.approved,
    reworkCount: rework.length,
    anecdoteCount: anecdoteNeeds.length,
    generation,
    forecast: forecastBundle.forecast,
    shortage: forecastBundle.shortage,
    committed: forecastBundle.committed || [],
    newlyCommitted: forecastBundle.newlyCommitted || [],
    goldNeedsDifficulty,
    anecdoteNeeds,
    webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
  });
}

/**
 * Upsert a prompt_queue_cards row then set status. Gold cleanup cards live only
 * in event_bank until a decision; rework/decline need a cards row.
 * @param {{ DB: D1Database }} env
 * @param {{
 *   eventId: string,
 *   batchId: string,
 *   card: Record<string, unknown>,
 *   status: string,
 *   feedback: string,
 *   now: string,
 * }} opts
 */
async function ensurePromptQueueCardForDecision(env, opts) {
  const c = opts.card || {};
  const existing = await env.DB.prepare(
    `SELECT event_id FROM prompt_queue_cards WHERE event_id = ?`
  )
    .bind(opts.eventId)
    .first();
  if (!existing) {
    await env.DB.prepare(
      `INSERT INTO prompt_queue_cards (
        event_id, batch_id, era, title, date_label, theme, prompt,
        modern_significance, traditional_anecdote, status, feedback,
        payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        opts.eventId,
        opts.batchId,
        String(c.era || ""),
        String(c.title || opts.eventId).slice(0, 300),
        String(c.date_label || "").slice(0, 120),
        String(c.theme || "").slice(0, 200),
        String(c.prompt || "").slice(0, 2000),
        String(c.modern_significance || ""),
        String(c.traditional_anecdote || ""),
        opts.status,
        opts.feedback || "",
        JSON.stringify({ card: c }).slice(0, 100_000),
        opts.now,
        opts.now
      )
      .run();
    return;
  }
  await setCardStatus(env, opts.eventId, opts.status, opts.feedback);
}

/**
 * @param {{ DB: D1Database }} env
 */
async function listEventBank(env) {
  let res;
  try {
    res = await env.DB.prepare(
      `SELECT event_id, batch_id, era, title, prompt, anecdote_pick, anecdote_text,
              difficulty, difficulties_json, feedback, theme, date_label,
              payload_json, approved_at, updated_at, source, needs_difficulty,
              needs_anecdote, normalized_key, traditional_anecdote,
              modern_significance
       FROM event_bank
       ORDER BY approved_at ASC`
    ).all();
  } catch (err) {
    const msg = String(err?.message || err);
    if (!/no such column/i.test(msg)) throw err;
    res = await env.DB.prepare(
      `SELECT event_id, batch_id, era, title, prompt, anecdote_pick, anecdote_text,
              difficulty, difficulties_json, feedback, theme, date_label,
              payload_json, approved_at, updated_at
       FROM event_bank
       ORDER BY approved_at ASC`
    ).all();
  }
  return (res?.results || []).map((row) => {
    const difficulties = normalizeDifficulties(
      row.difficulties_json != null && String(row.difficulties_json).trim()
        ? row.difficulties_json
        : row.difficulty
    );
    const needsAnecdote = Number(row.needs_anecdote) === 1;
    const needsDiff =
      !needsAnecdote &&
      (Number(row.needs_difficulty) === 1 ||
        (String(row.source || "") === GOLD_SOURCE && !difficulties.length));
    const normalized =
      needsDiff || needsAnecdote
        ? null
        : normalizeBankEvent({
            ...row,
            difficulties,
          }) || {
            event_id: String(row.event_id || ""),
            era: String(row.era || ""),
            difficulty: difficulties[0] || String(row.difficulty || ""),
            difficulties,
          };
    return {
      event_id: row.event_id,
      batch_id: row.batch_id,
      era: row.era,
      title: row.title,
      prompt: row.prompt,
      anecdote_pick: row.anecdote_pick,
      anecdote_text: row.anecdote_text,
      traditional_anecdote: row.traditional_anecdote || "",
      modern_significance: row.modern_significance || "",
      difficulty: difficulties[0] || row.difficulty || "",
      difficulties,
      feedback: row.feedback,
      theme: row.theme,
      date_label: row.date_label,
      payload_json: row.payload_json,
      approved_at: row.approved_at,
      updated_at: row.updated_at,
      source: row.source || "queue",
      needs_difficulty: needsDiff,
      needs_anecdote: needsAnecdote,
      normalized_key:
        row.normalized_key ||
        normalizedEventKey(String(row.title || ""), String(row.date_label || "")),
    };
  });
}

/**
 * Stable fingerprint of the day-assembly bank so warm GETs can reuse a
 * persisted forecast instead of rewriting 14 D1 rows every load.
 * @param {Array<Record<string, unknown>>} bank
 */
function bankForecastFingerprint(bank) {
  const ids = (bank || [])
    .map((b) => String(b.event_id || b.id || ""))
    .filter(Boolean)
    .sort();
  let h = 2166136261;
  for (const id of ids) {
    for (let i = 0; i < id.length; i += 1) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= 124;
    h = Math.imul(h, 16777619);
  }
  return `${ids.length}:${(h >>> 0).toString(16)}`;
}

/**
 * @param {{ DB: D1Database }} env
 */
async function ensureForecastMetaFingerprintColumn(env) {
  try {
    await env.DB.prepare(
      `ALTER TABLE schedule_forecast_meta ADD COLUMN bank_fingerprint TEXT`
    ).run();
  } catch (err) {
    const msg = String(err?.message || err);
    if (!/duplicate column name/i.test(msg)) throw err;
  }
}

/**
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 * @param {{ bankAll?: Array<Record<string, unknown>>, forceRebuild?: boolean }} [opts]
 */
async function rebuildAndPersistForecast(env, request, opts = {}) {
  const liveSchedule = await loadLiveSchedule(env, request);
  const bankAll = opts.bankAll || (await listEventBank(env));
  // Gold / needs-difficulty / needs-anecdote stay out of day assembly.
  const bank = bankAll.filter(
    (b) =>
      !b.needs_difficulty && !b.needs_anecdote && b.difficulties?.length
  );
  const nowDate = new Date();
  const currentPuzzle = puzzleNumberForNow(nowDate);
  const startPuzzleNumber = forecastStartPuzzle(currentPuzzle);
  const bankFp = bankForecastFingerprint(bank);

  // Gapless commit of complete dual-quota bank days beyond static schedule.
  const commitResult = await commitCompleteDaysFromBank({
    env,
    staticSchedule: liveSchedule,
    bank,
    now: nowDate,
  });
  const committed = commitResult.committed;
  const committedByPuzzle = new Map(
    committed.map((d) => [d.puzzleNumber, d])
  );
  const staticMax = maxScheduledPuzzle(liveSchedule);
  const nextOpen = nextCommitPuzzle(staticMax, committed);

  const mapCommitted = () =>
    committed.map((d) => ({
      puzzleNumber: d.puzzleNumber,
      source: d.source,
      eventIds: d.eventIds,
      label: committedDayLabel(d),
      approvedCount: d.approvedCount,
      unreviewedCount: d.unreviewedCount,
      committedAt: d.committedAt,
    }));

  // Warm path: reuse persisted forecast when bank + window unchanged.
  if (!opts.forceRebuild && !(commitResult.newlyCommitted || []).length) {
    await ensureForecastMetaFingerprintColumn(env);
    let meta = null;
    try {
      meta = await env.DB.prepare(
        `SELECT start_puzzle, forecast_days, shortage_json, updated_at,
                bank_fingerprint
         FROM schedule_forecast_meta WHERE id = 1`
      ).first();
    } catch (err) {
      const msg = String(err?.message || err);
      if (!/no such column/i.test(msg)) throw err;
      meta = await env.DB.prepare(
        `SELECT start_puzzle, forecast_days, shortage_json, updated_at
         FROM schedule_forecast_meta WHERE id = 1`
      ).first();
    }
    if (
      meta &&
      Number(meta.start_puzzle) === startPuzzleNumber &&
      Number(meta.forecast_days) === FORECAST_DAYS &&
      String(meta.bank_fingerprint || "") === bankFp
    ) {
      const cached = await env.DB.prepare(
        `SELECT puzzle_number, source, event_ids_json, eras_json, titles_json,
                difficulties_json, updated_at
         FROM schedule_forecast
         WHERE puzzle_number >= ? AND puzzle_number < ?
         ORDER BY puzzle_number ASC`
      )
        .bind(startPuzzleNumber, startPuzzleNumber + FORECAST_DAYS)
        .all();
      const rows = cached?.results || [];
      if (rows.length === FORECAST_DAYS) {
        const shortage = parseJsonObject(meta.shortage_json);
        const days = rows.map((row) => {
          const puzzleNumber = Number(row.puzzle_number);
          const eventIds = parseJsonArray(row.event_ids_json).map(String);
          const eras = parseJsonArray(row.eras_json);
          const titles = parseJsonArray(row.titles_json);
          const difficulties = parseJsonArray(row.difficulties_json);
          const c = committedByPuzzle.get(puzzleNumber);
          const base = {
            puzzleNumber,
            source: String(row.source || "bank"),
            eventIds,
            eras,
            titles,
            difficulties,
          };
          if (c) {
            return {
              ...base,
              source: c.source === "fallback" ? "fallback" : "committed",
              commitLabel: committedDayLabel(c),
              locked: true,
            };
          }
          if (base.source === "live") {
            return { ...base, commitLabel: "live schedule", locked: true };
          }
          return { ...base, locked: false };
        });
        return {
          forecast: {
            startPuzzleNumber,
            currentPuzzleNumber: currentPuzzle,
            forecastDays: FORECAST_DAYS,
            eventsPerDay: EVENTS_PER_DAY,
            days,
            bankSlotsTarget: shortage.bankDaysTarget
              ? shortage.bankDaysTarget * EVENTS_PER_DAY
              : FORECAST_DAYS * EVENTS_PER_DAY,
            bankSlotsFilled: Number(shortage.completeDaysFilled || 0) * EVENTS_PER_DAY,
            writesLiveSchedule: false,
            updatedAt: String(meta.updated_at || ""),
            nextUncommittedPuzzle: nextOpen,
            needsCommit:
              nextOpen <= currentPuzzle + FORECAST_DAYS &&
              !committedByPuzzle.has(nextOpen) &&
              !(
                Array.isArray(liveSchedule[String(nextOpen)]) &&
                liveSchedule[String(nextOpen)].length >= EVENTS_PER_DAY
              ),
            cached: true,
          },
          shortage,
          bankCount: bank.length,
          committed: mapCommitted(),
          newlyCommitted: [],
        };
      }
    }
  }

  const built = buildForecastWithCommitted({
    startPuzzleNumber,
    staticSchedule: liveSchedule,
    committed,
    bank,
    forecastDays: FORECAST_DAYS,
  });
  const now = nowDate.toISOString();

  // Annotate forecast days that are already committed / static.
  const days = built.days.map((day) => {
    const c = committedByPuzzle.get(day.puzzleNumber);
    if (c) {
      return {
        ...day,
        source: c.source === "fallback" ? "fallback" : "committed",
        commitLabel: committedDayLabel(c),
        locked: true,
      };
    }
    if (day.source === "live") {
      return { ...day, commitLabel: "live schedule", locked: true };
    }
    return { ...day, locked: false };
  });

  await ensureForecastMetaFingerprintColumn(env);
  const stmts = [];
  for (const day of days) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO schedule_forecast (
          puzzle_number, source, event_ids_json, eras_json, titles_json,
          difficulties_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(puzzle_number) DO UPDATE SET
          source = excluded.source,
          event_ids_json = excluded.event_ids_json,
          eras_json = excluded.eras_json,
          titles_json = excluded.titles_json,
          difficulties_json = excluded.difficulties_json,
          updated_at = excluded.updated_at`
      ).bind(
        day.puzzleNumber,
        day.source,
        JSON.stringify(day.eventIds),
        JSON.stringify(day.eras),
        JSON.stringify(day.titles),
        JSON.stringify(day.difficulties),
        now
      )
    );
  }
  stmts.push(
    env.DB.prepare(
      `INSERT INTO schedule_forecast_meta (
        id, start_puzzle, forecast_days, shortage_json, updated_at, bank_fingerprint
      ) VALUES (1, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        start_puzzle = excluded.start_puzzle,
        forecast_days = excluded.forecast_days,
        shortage_json = excluded.shortage_json,
        updated_at = excluded.updated_at,
        bank_fingerprint = excluded.bank_fingerprint`
    ).bind(
      startPuzzleNumber,
      FORECAST_DAYS,
      JSON.stringify(built.shortage),
      now,
      bankFp
    )
  );
  if (stmts.length) await env.DB.batch(stmts);

  return {
    forecast: {
      startPuzzleNumber: built.startPuzzleNumber,
      currentPuzzleNumber: currentPuzzle,
      forecastDays: built.forecastDays,
      eventsPerDay: built.eventsPerDay,
      days,
      bankSlotsTarget: built.bankSlotsTarget,
      bankSlotsFilled: built.bankSlotsFilled,
      writesLiveSchedule: false,
      updatedAt: now,
      nextUncommittedPuzzle: nextOpen,
      needsCommit:
        nextOpen <= currentPuzzle + FORECAST_DAYS &&
        !committedByPuzzle.has(nextOpen) &&
        !(Array.isArray(liveSchedule[String(nextOpen)]) &&
          liveSchedule[String(nextOpen)].length >= EVENTS_PER_DAY),
      cached: false,
    },
    shortage: built.shortage,
    bankCount: bank.length,
    committed: mapCommitted(),
    newlyCommitted: commitResult.newlyCommitted,
  };
}

/**
 * Live puzzle day beyond static schedule.json (committed bank or today-fallback).
 * Public read — no queue token (same as serving schedule.json).
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function getPuzzleDay(url, env, request) {
  if (!env.DB) return json({ error: "db_unavailable" }, 503);

  const raw =
    url.searchParams.get("n") ||
    url.searchParams.get("puzzle") ||
    url.searchParams.get("puzzleNumber") ||
    "";
  const puzzleNumber = Math.floor(Number(raw));
  if (!Number.isFinite(puzzleNumber) || puzzleNumber < 0) {
    return json({ error: "puzzle_required" }, 400);
  }

  const liveSchedule = await loadLiveSchedule(env, request);
  const staticIds = liveSchedule[String(puzzleNumber)];
  if (Array.isArray(staticIds) && staticIds.length >= EVENTS_PER_DAY) {
    return json({
      ok: true,
      puzzleNumber,
      source: "static",
      eventIds: staticIds.slice(0, EVENTS_PER_DAY).map(String),
      items: null,
      message: "Use data/schedule.json + events.json for static days",
    });
  }

  // Fast path: committed day needs only one D1 read — skip schema bootstrap.
  let day = null;
  try {
    day = await getCommittedDay(env, puzzleNumber);
  } catch {
    day = null;
  }
  if (day) {
    return jsonPuzzleDay(day, { cacheable: true });
  }

  await ensurePromptQueueSchema(env);
  day = await getCommittedDay(env, puzzleNumber);
  if (!day) {
    // Only today may build a locked fallback from approved leftovers + unreviewed.
    const bank = await listEventBank(env);
    const unreviewed = await listPromptQueueCards(env, CARD_STATUS.unreviewed);
    const fallback = await ensureFallbackDayForToday({
      env,
      puzzleNumber,
      staticSchedule: liveSchedule,
      bank,
      unreviewedCards: unreviewed,
    });
    day = fallback.day;
    if (!day) {
      return json(
        {
          ok: false,
          puzzleNumber,
          error: "no_puzzle",
          reason: fallback.reason,
          message: "No puzzle today — check back tomorrow!",
        },
        404
      );
    }
    // Fallback days are built on read — never cache.
    return jsonPuzzleDay(day, { cacheable: false });
  }

  return jsonPuzzleDay(day, { cacheable: true });
}

/**
 * @param {object} day
 * @param {{ cacheable?: boolean }} [opts]
 */
function jsonPuzzleDay(day, opts = {}) {
  const body = {
    ok: true,
    puzzleNumber: day.puzzleNumber,
    source: day.source || "committed",
    eventIds: day.eventIds,
    // Serve one fixed category per card; stored events keep their source theme.
    items: (day.events || []).map(withFixedCategory),
    label: committedDayLabel(day),
    unreviewedIds: day.unreviewedIds || [],
    committedAt: day.committedAt,
  };
  if (!opts.cacheable) return json(body);
  const ttl = Math.min(86_400, secondsUntilNextPuzzleRoll());
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // Edge + browser may reuse today's committed day until Chicago midnight.
      "cache-control": `public, max-age=${ttl}, s-maxage=${ttl}`,
      vary: "accept-encoding",
    },
  });
}

/**
 * @param {{ DB: D1Database, GENERATE_WEBHOOK_URL?: string }} env
 * @param {string} batchId
 */
async function getGenerationStatus(env, batchId) {
  const pending = await env.DB.prepare(
    `SELECT id, status, requested_at, completed_at, count, target_mix_json,
            rework_ids_json, error, updated_at
     FROM prompt_queue_generate_requests
     WHERE batch_id = ? AND status = 'pending'
     ORDER BY requested_at DESC LIMIT 1`
  )
    .bind(batchId)
    .first();
  if (pending) {
    return {
      status: "pending",
      requestId: pending.id,
      id: pending.id,
      count: Number(pending.count) || GENERATE_DEFAULT_COUNT,
      targetMix: parseJsonObject(pending.target_mix_json),
      reworkIds: parseJsonArray(pending.rework_ids_json),
      requestedAt: pending.requested_at,
      message: env.GENERATE_WEBHOOK_URL
        ? "Generation request pending — waiting for outside agent ingest"
        : "Queued: generation starts within about 15 minutes. New cards appear in your queue when ready",
      webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
    };
  }
  const latest = await env.DB.prepare(
    `SELECT id, status, requested_at, completed_at, count, error
     FROM prompt_queue_generate_requests
     WHERE batch_id = ?
     ORDER BY requested_at DESC LIMIT 1`
  )
    .bind(batchId)
    .first();
  if (!latest) {
    // Webhook is optional — the outside poller reads pending requests from GET.
    return {
      status: "idle",
      requestId: null,
      id: null,
      message: env.GENERATE_WEBHOOK_URL
        ? "No generation request yet"
        : "Generate queues a request — the poller picks it up within about 15 minutes",
      webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
    };
  }
  return {
    status: String(latest.status || "idle"),
    requestId: latest.id,
    id: latest.id,
    count: Number(latest.count) || GENERATE_DEFAULT_COUNT,
    requestedAt: latest.requested_at,
    completedAt: latest.completed_at,
    error: latest.error || null,
    message:
      latest.status === "done"
        ? "Last generation completed"
        : latest.error
          ? String(latest.error)
          : String(latest.status),
    webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
  };
}

const QUEUED_POLL_MESSAGE =
  "Queued: generation starts within about 15 minutes. New cards appear in your queue when ready";

/** @param {unknown} raw */
function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw == null || raw === "") return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * List pending generation requests (and optional latest) for outside agents.
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch }, GENERATE_WEBHOOK_URL?: string }} env
 * @param {Request} request
 */
async function getPromptQueueGenerate(url, env, request) {
  const denied = requirePromptQueueToken(url);
  if (denied) return denied;
  await ensurePromptQueueSchema(env);
  const batchId = promptQueueBatchId(url);
  const res = await env.DB.prepare(
    `SELECT id, batch_id, status, requested_at, completed_at, count,
            target_mix_json, rework_ids_json, error, updated_at
     FROM prompt_queue_generate_requests
     WHERE batch_id = ? AND status = 'pending'
     ORDER BY requested_at ASC`
  )
    .bind(batchId)
    .all();
  // Rework + anecdote lines — every generate run must cover these; they do not
  // count toward the new-card `count`.
  const rework = await listPromptQueueCards(env, CARD_STATUS.rework);
  const anecdoteNeeds = await listNeedsAnecdote(env);
  const reworkById = new Map(rework.map((c) => [c.id, c]));
  const mapReworkCard = (c) => ({
    id: c.id,
    event: c.event,
    date: c.date,
    era: c.era,
    theme: c.theme,
    prompt: c.prompt,
    modern_significance: c.modern_significance,
    traditional_anecdote: c.traditional_anecdote,
    feedback: c.feedback,
  });
  const mapAnecdoteCard = (c) => ({
    id: c.id,
    event: c.event || c.title,
    title: c.title || c.event,
    date: c.date || c.date_label,
    era: c.era,
    theme: c.theme,
    prompt: c.prompt,
    difficulties: Array.isArray(c.difficulties) ? c.difficulties : [],
  });
  const liveAnecdoteCards = anecdoteNeeds.map(mapAnecdoteCard);
  const pending = (res?.results || []).map((row) => {
    const reworkIds = parseJsonArray(row.rework_ids_json).map(String);
    const reworkCards = reworkIds
      .map((id) => reworkById.get(id))
      .filter(Boolean)
      .map(mapReworkCard);
    // If snapshot ids are stale, still expose the live rework pool.
    const cards =
      reworkCards.length > 0 ? reworkCards : rework.map(mapReworkCard);
    return {
      // Poller reads /pending/0/id — keep requestId for older clients.
      id: row.id,
      requestId: row.id,
      batchId: row.batch_id,
      status: row.status,
      count: Number(row.count) || GENERATE_DEFAULT_COUNT,
      targetMix: parseJsonObject(row.target_mix_json),
      reworkIds: reworkIds.length ? reworkIds : rework.map((c) => c.id),
      reworkCards: cards,
      anecdoteIds: liveAnecdoteCards.map((c) => c.id),
      anecdoteCards: liveAnecdoteCards,
      anecdoteCount: liveAnecdoteCards.length,
      requestedAt: row.requested_at,
      error: row.error || null,
    };
  });
  // Generator-context is for the outside poller / webhook — not for phone page loads.
  const generatorContext = await loadGeneratorContext({
    env,
    request,
    listEventBank,
    listPromptQueueCards,
    loadStaticEvents: loadStaticEventsForContext,
  });

  return json({
    ok: true,
    batchId,
    webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
    pending,
    reworkCards: rework.map(mapReworkCard),
    anecdoteCards: liveAnecdoteCards,
    anecdoteCount: liveAnecdoteCards.length,
    generatorContext: {
      generatedAt: generatorContext.generatedAt,
      count: generatorContext.count,
      entries: generatorContext.entries,
    },
  });
}

/**
 * Create (or return existing) pending generation request; ping webhook.
 * @param {Request} request
 * @param {URL} url
 * @param {{
 *   DB: D1Database,
 *   ASSETS?: { fetch: typeof fetch },
 *   GENERATE_WEBHOOK_URL?: string,
 *   GENERATE_WEBHOOK_SECRET?: string,
 * }} env
 */
async function postPromptQueueGenerate(request, url, env) {
  const text = await request.text();
  if (text.length > MAX_PROMPT_QUEUE_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);

  const batchId = String(body.batchId || promptQueueBatchId(url))
    .trim()
    .slice(0, 120);
  const count = Math.min(
    40,
    Math.max(1, Math.round(Number(body.count) || GENERATE_DEFAULT_COUNT))
  );

  const existing = await env.DB.prepare(
    `SELECT id, status, requested_at, count, target_mix_json, rework_ids_json, error
     FROM prompt_queue_generate_requests
     WHERE batch_id = ? AND status = 'pending'
     ORDER BY requested_at DESC LIMIT 1`
  )
    .bind(batchId)
    .first();
  if (existing) {
    // Refresh rework snapshot so a pending request always includes every card
    // currently marked for rework (with feedback), even if it was empty at create.
    const bankExisting = await listEventBank(env);
    const unreviewedExisting = await listPromptQueueCards(
      env,
      CARD_STATUS.unreviewed
    );
    const reworkExisting = await listPromptQueueCards(env, CARD_STATUS.rework);
    const anecdoteExisting = await listNeedsAnecdote(env);
    const refreshPlan = buildGeneratePlan(
      bankExisting.filter((b) => !b.needs_difficulty && !b.needs_anecdote),
      unreviewedExisting,
      reworkExisting,
      Number(existing.count) || count,
      anecdoteExisting
    );
    const refreshNow = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE prompt_queue_generate_requests
       SET rework_ids_json = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(JSON.stringify(refreshPlan.reworkIds), refreshNow, existing.id)
      .run();
    return json({
      ok: true,
      idempotent: true,
      requestId: existing.id,
      status: "pending",
      count: Number(existing.count) || count,
      targetMix: parseJsonObject(existing.target_mix_json),
      reworkIds: refreshPlan.reworkIds,
      reworkCards: refreshPlan.reworkCards,
      reworkCount: refreshPlan.reworkCount,
      anecdoteIds: refreshPlan.anecdoteIds,
      anecdoteCards: refreshPlan.anecdoteCards,
      anecdoteCount: refreshPlan.anecdoteCount,
      requestedAt: existing.requested_at,
      webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
      message: env.GENERATE_WEBHOOK_URL
        ? "Existing pending generation request (rework list refreshed)"
        : QUEUED_POLL_MESSAGE,
      generation: await getGenerationStatus(env, batchId),
    });
  }

  const decisionsRow = await env.DB.prepare(
    `SELECT decisions_json FROM prompt_queue_review WHERE batch_id = ?`
  )
    .bind(batchId)
    .first();
  const decisions = normalizeDecisionsMap(
    parseJsonObject(decisionsRow?.decisions_json)
  );
  await seedPromptQueueCards(env, request, batchId, decisions);

  const bank = await listEventBank(env);
  const unreviewed = await listPromptQueueCards(env, CARD_STATUS.unreviewed);
  const rework = await listPromptQueueCards(env, CARD_STATUS.rework);
  const anecdoteNeeds = await listNeedsAnecdote(env);
  const plan = buildGeneratePlan(
    bank.filter((b) => !b.needs_difficulty && !b.needs_anecdote),
    unreviewed,
    rework,
    count,
    anecdoteNeeds
  );
  const requestId = newRequestId();
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO prompt_queue_generate_requests (
      id, batch_id, status, requested_at, completed_at, count,
      target_mix_json, rework_ids_json, error, updated_at
    ) VALUES (?, ?, 'pending', ?, NULL, ?, ?, ?, NULL, ?)`
  )
    .bind(
      requestId,
      batchId,
      now,
      plan.count,
      JSON.stringify(plan.targetMix),
      JSON.stringify(plan.reworkIds),
      now
    )
    .run();

  let webhookDelivered = false;
  let webhookError = null;
  if (env.GENERATE_WEBHOOK_URL) {
    // Only build the heavy no-repeat context when a webhook will receive it.
    // The poller loads it from GET /api/prompt-queue/generate instead.
    const generatorContext = await loadGeneratorContext({
      env,
      request,
      listEventBank,
      listPromptQueueCards,
      loadStaticEvents: loadStaticEventsForContext,
    });
    const token =
      url.searchParams.get("t") ||
      url.searchParams.get("token") ||
      request.headers.get("x-prompt-queue-token") ||
      "";
    const payload = buildWebhookPayload({
      requestId,
      batchId,
      plan,
      origin: url.origin,
      token,
      requestedAt: now,
      generatorContext: {
        generatedAt: generatorContext.generatedAt,
        count: generatorContext.count,
        entries: generatorContext.entries,
      },
    });
    const bodyText = JSON.stringify(payload);
    /** @type {Record<string, string>} */
    const headers = {
      "content-type": "application/json",
      "x-prompt-queue-request-id": requestId,
    };
    if (env.GENERATE_WEBHOOK_SECRET) {
      headers["x-signature-256"] = await signatureHeaderValue(
        env.GENERATE_WEBHOOK_SECRET,
        bodyText
      );
    }
    try {
      const res = await fetch(env.GENERATE_WEBHOOK_URL, {
        method: "POST",
        headers,
        body: bodyText,
      });
      webhookDelivered = res.ok;
      if (!res.ok) {
        webhookError = `webhook_http_${res.status}`;
      }
    } catch (err) {
      webhookError = String(err?.message || err);
    }
  }

  return json({
    ok: true,
    idempotent: false,
    requestId,
    status: "pending",
    count: plan.count,
    targetMix: plan.targetMix,
    reworkIds: plan.reworkIds,
    reworkCards: plan.reworkCards,
    reworkCount: plan.reworkCount,
    anecdoteIds: plan.anecdoteIds,
    anecdoteCards: plan.anecdoteCards,
    anecdoteCount: plan.anecdoteCount,
    requestedAt: now,
    webhookConfigured: Boolean(env.GENERATE_WEBHOOK_URL),
    webhookDelivered,
    webhookError,
    message: env.GENERATE_WEBHOOK_URL
      ? webhookDelivered
        ? "Generation request recorded and webhook pinged"
        : `Generation request recorded; webhook ping failed (${webhookError})`
      : QUEUED_POLL_MESSAGE,
    generation: await getGenerationStatus(env, batchId),
  });
}

/**
 * Ingest generated / revised cards from the outside agent.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 */
async function postPromptQueueIngest(request, url, env, ctx) {
  const text = await request.text();
  if (text.length > MAX_PROMPT_QUEUE_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }
  let body;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);

  const batchId = String(body.batchId || promptQueueBatchId(url))
    .trim()
    .slice(0, 120);
  const requestId = String(body.requestId || "").trim();
  if (!requestId) {
    return json({ error: "request_id_required" }, 400);
  }
  const reqRow = await env.DB.prepare(
    `SELECT id, status, batch_id FROM prompt_queue_generate_requests WHERE id = ?`
  )
    .bind(requestId)
    .first();
  if (!reqRow) {
    return json({ error: "request_not_found" }, 404);
  }
  if (String(reqRow.status) === "done") {
    return json({
      ok: true,
      idempotent: true,
      requestId,
      status: "done",
      message: "Request already completed",
    });
  }

  const items = Array.isArray(body.items) ? body.items : [];
  const replacements = Array.isArray(body.reworkReplacements)
    ? body.reworkReplacements
    : [];
  const anecdoteReplacements = Array.isArray(body.anecdoteReplacements)
    ? body.anecdoteReplacements
    : [];
  /** @type {Set<string>} */
  const allowNear = new Set(
    [
      ...(Array.isArray(body.allowNearDuplicateIds)
        ? body.allowNearDuplicateIds
        : []),
      ...(Array.isArray(body.releaseNearDuplicateIds)
        ? body.releaseNearDuplicateIds
        : []),
    ].map((x) => String(x || "").trim()).filter(Boolean)
  );
  const now = new Date().toISOString();
  /** @type {string[]} */
  const inserted = [];
  /** @type {string[]} */
  const duplicates = [];
  /** @type {string[]} */
  const replaced = [];
  /** @type {string[]} */
  const anecdoteFilled = [];
  /** @type {string[]} */
  const rejected = [];
  /** @type {object[]} */
  const nearDuplicates = [];

  const corpus = await buildIngestCorpus(env, request);
  /** @type {object[]} */
  const batchSeen = [];

  for (const raw of items) {
    const card = normalizeQueueCardItem(
      /** @type {Record<string, unknown>} */ (raw)
    );
    if (!card) {
      rejected.push(String(raw?.id || ""));
      continue;
    }
    const exists = await env.DB.prepare(
      `SELECT event_id FROM prompt_queue_cards WHERE event_id = ?`
    )
      .bind(card.id)
      .first();
    if (exists) {
      duplicates.push(card.id);
      continue;
    }
    const cand = {
      id: card.id,
      title: card.title,
      event: card.title,
      prompt: card.prompt,
      date: card.date_label,
      date_label: card.date_label,
      era: card.era,
    };
    if (!allowNear.has(card.id)) {
      const hit =
        findNearDuplicate(cand, corpus, { allowIds: allowNear }) ||
        findNearDuplicate(cand, batchSeen, { allowIds: allowNear });
      if (hit) {
        nearDuplicates.push({
          id: card.id,
          title: card.title,
          date: card.date_label,
          era: card.era,
          matchedId: hit.match.id || hit.match.event_id,
          matchedTitle: displayTitle(hit.match),
          matchedStatus: hit.match.status || "",
          reason: hit.score.reason,
        });
        await holdNearDuplicate(env, {
          card,
          batchId,
          hit,
          raw,
          now,
        });
        continue;
      }
    }
    await env.DB.prepare(
      `INSERT INTO prompt_queue_cards (
        event_id, batch_id, era, title, date_label, theme, prompt,
        modern_significance, traditional_anecdote, status, feedback,
        payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', '', ?, ?, ?)`
    )
      .bind(
        card.id,
        batchId,
        card.era,
        card.title,
        card.date_label,
        card.theme,
        card.prompt,
        card.modern_significance,
        card.traditional_anecdote,
        JSON.stringify(raw).slice(0, 100_000),
        now,
        now
      )
      .run();
    inserted.push(card.id);
    batchSeen.push({ ...cand, status: "batch" });
    corpus.push({ ...cand, status: "unreviewed" });
  }

  for (const rep of replacements) {
    const oldId = String(rep?.id || rep?.replacesId || "").trim();
    const item = normalizeQueueCardItem(
      /** @type {Record<string, unknown>} */ (rep?.item || rep || {})
    );
    if (!oldId || !item) {
      rejected.push(oldId || "");
      continue;
    }
    const priorRow = await env.DB.prepare(
      `SELECT feedback, rework_feedback FROM prompt_queue_cards WHERE event_id = ?`
    )
      .bind(oldId)
      .first();
    const priorFeedback = String(
      priorRow?.feedback || priorRow?.rework_feedback || rep?.feedback || ""
    ).trim();

    const cand = {
      id: item.id,
      title: item.title,
      event: item.title,
      prompt: item.prompt,
      date: item.date_label,
      date_label: item.date_label,
      era: item.era,
    };
    // Reworked card may match its own original id.
    if (!allowNear.has(item.id)) {
      const hit =
        findNearDuplicate(cand, corpus, {
          allowIds: allowNear,
          selfId: oldId,
        }) ||
        findNearDuplicate(cand, batchSeen, {
          allowIds: allowNear,
          selfId: oldId,
        });
      if (hit) {
        nearDuplicates.push({
          id: item.id,
          title: item.title,
          date: item.date_label,
          era: item.era,
          matchedId: hit.match.id || hit.match.event_id,
          matchedTitle: displayTitle(hit.match),
          matchedStatus: hit.match.status || "",
          reason: hit.score.reason,
          replacesId: oldId,
        });
        await holdNearDuplicate(env, {
          card: item,
          batchId,
          hit,
          raw: rep,
          now,
          replacesId: oldId,
        });
        continue;
      }
    }

    // Revised card may keep same id or take a new id; leaves rework list and
    // rejoins the unfiltered queue with a visible prior-feedback tag.
    if (item.id !== oldId) {
      const clash = await env.DB.prepare(
        `SELECT event_id FROM prompt_queue_cards WHERE event_id = ?`
      )
        .bind(item.id)
        .first();
      if (clash) {
        duplicates.push(item.id);
        continue;
      }
    }
    await returnReworkToUnreviewed(env, {
      oldId,
      card: item,
      batchId,
      priorFeedback,
      payloadJson: JSON.stringify(rep?.item || rep).slice(0, 100_000),
      now,
    });
    replaced.push(item.id !== oldId ? `${oldId}->${item.id}` : oldId);
    batchSeen.push({ ...cand, status: "batch" });
  }

  for (const rep of anecdoteReplacements) {
    const eventId = String(rep?.id || rep?.eventId || "").trim();
    if (!eventId) {
      rejected.push("");
      continue;
    }
    const bankRow = await env.DB.prepare(
      `SELECT event_id, era, title, prompt, theme, date_label, difficulty,
              difficulties_json, payload_json, source, needs_anecdote,
              traditional_anecdote, modern_significance, anecdote_text
       FROM event_bank WHERE event_id = ?`
    )
      .bind(eventId)
      .first();
    const cardRow = await env.DB.prepare(
      `SELECT event_id, era, title, prompt, theme, date_label, payload_json,
              status, modern_significance, traditional_anecdote
       FROM prompt_queue_cards WHERE event_id = ?`
    )
      .bind(eventId)
      .first();
    if (!bankRow && !cardRow) {
      rejected.push(eventId);
      continue;
    }

    const modern = String(
      rep?.modern_significance ?? rep?.item?.modern_significance ?? ""
    ).trim();
    const traditional = String(
      rep?.traditional_anecdote ?? rep?.item?.traditional_anecdote ?? ""
    ).trim();
    if (!modern && !traditional) {
      rejected.push(eventId);
      continue;
    }

    let preselected = [];
    try {
      const diffsJson = bankRow?.difficulties_json;
      if (typeof diffsJson === "string" && diffsJson.trim()) {
        const parsed = JSON.parse(diffsJson);
        if (Array.isArray(parsed)) {
          preselected = normalizeDifficulties(parsed);
        }
      }
      if (!preselected.length && bankRow?.difficulty) {
        preselected = normalizeDifficulties(bankRow.difficulty);
      }
      if (!preselected.length && cardRow?.payload_json) {
        const p = parseJsonObject(cardRow.payload_json);
        if (Array.isArray(p.preselectedDifficulties)) {
          preselected = normalizeDifficulties(p.preselectedDifficulties);
        }
      }
    } catch {
      /* ignore */
    }

    const era = String(
      rep?.item?.era || rep?.era || bankRow?.era || cardRow?.era || ""
    ).trim();
    const title = String(
      rep?.event ||
        rep?.title ||
        rep?.item?.event ||
        rep?.item?.title ||
        bankRow?.title ||
        cardRow?.title ||
        eventId
    )
      .trim()
      .slice(0, 300);
    const prompt = String(
      rep?.item?.prompt || rep?.prompt || bankRow?.prompt || cardRow?.prompt || ""
    ).slice(0, 2000);
    const theme = String(
      rep?.item?.theme || rep?.theme || bankRow?.theme || cardRow?.theme || ""
    ).slice(0, 200);
    const dateLabel = String(
      rep?.item?.date ||
        rep?.date ||
        bankRow?.date_label ||
        cardRow?.date_label ||
        ""
    ).slice(0, 120);

    const cand = {
      id: eventId,
      title,
      event: title,
      prompt,
      date: dateLabel,
      date_label: dateLabel,
      era,
    };
    // Near-dup only against other entries — never against this card's own id.
    if (!allowNear.has(eventId)) {
      const hit =
        findNearDuplicate(cand, corpus, {
          allowIds: allowNear,
          selfId: eventId,
        }) ||
        findNearDuplicate(cand, batchSeen, {
          allowIds: allowNear,
          selfId: eventId,
        });
      if (hit) {
        nearDuplicates.push({
          id: eventId,
          title,
          date: dateLabel,
          era,
          matchedId: hit.match.id || hit.match.event_id,
          matchedTitle: displayTitle(hit.match),
          matchedStatus: hit.match.status || "",
          reason: hit.score.reason,
          anecdoteOf: eventId,
        });
        await holdNearDuplicate(env, {
          card: {
            id: eventId,
            era,
            title,
            date_label: dateLabel,
            theme,
            prompt,
            modern_significance: modern,
            traditional_anecdote: traditional,
          },
          batchId,
          hit,
          raw: rep,
          now,
          replacesId: eventId,
        });
        continue;
      }
    }

    const payload = {
      newAnecdote: true,
      preselectedDifficulties: preselected,
      source: bankRow?.source || GOLD_SOURCE,
      modern_significance: modern,
      traditional_anecdote: traditional,
    };

    // Leave the approved bank: card returns to unfiltered review.
    await env.DB.prepare(`DELETE FROM event_bank WHERE event_id = ?`)
      .bind(eventId)
      .run();

    if (cardRow) {
      await env.DB.prepare(
        `UPDATE prompt_queue_cards SET
           era = ?, title = ?, date_label = ?, theme = ?, prompt = ?,
           modern_significance = ?, traditional_anecdote = ?,
           status = 'unreviewed', feedback = '', rework_feedback = NULL,
           payload_json = ?, updated_at = ?
         WHERE event_id = ?`
      )
        .bind(
          era,
          title,
          dateLabel,
          theme,
          prompt,
          modern,
          traditional,
          JSON.stringify(payload).slice(0, 100_000),
          now,
          eventId
        )
        .run();
    } else {
      await env.DB.prepare(
        `INSERT INTO prompt_queue_cards (
          event_id, batch_id, era, title, date_label, theme, prompt,
          modern_significance, traditional_anecdote, status, feedback,
          payload_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', '', ?, ?, ?)`
      )
        .bind(
          eventId,
          batchId,
          era,
          title,
          dateLabel,
          theme,
          prompt,
          modern,
          traditional,
          JSON.stringify(payload).slice(0, 100_000),
          now,
          now
        )
        .run();
    }

    anecdoteFilled.push(eventId);
    batchSeen.push({ ...cand, status: "batch" });
    corpus.push({ ...cand, status: "unreviewed" });
  }

  await env.DB.prepare(
    `UPDATE prompt_queue_generate_requests
     SET status = 'done', completed_at = ?, updated_at = ?, error = NULL
     WHERE id = ?`
  )
    .bind(now, now, requestId)
    .run();

  // Clear rework/approve choices for resolved ids so GET seed sync cannot re-queue them.
  if (replaced.length || anecdoteFilled.length) {
    const review = await env.DB.prepare(
      `SELECT decisions_json FROM prompt_queue_review WHERE batch_id = ?`
    )
      .bind(batchId)
      .first();
    const decisions = normalizeDecisionsMap(
      parseJsonObject(review?.decisions_json)
    );
    let changed = false;
    for (const entry of replaced) {
      const oldId = String(entry).includes("->")
        ? String(entry).split("->")[0]
        : String(entry);
      const newId = String(entry).includes("->")
        ? String(entry).split("->")[1]
        : String(entry);
      for (const id of [oldId, newId]) {
        if (!id || !decisions[id]) continue;
        const prev = /** @type {Record<string, unknown>} */ (decisions[id]);
        if (
          prev.choice === "rework" ||
          prev.choice === "disapprove" ||
          prev.choice === "scrap"
        ) {
          decisions[id] = {
            ...prev,
            choice: "awaiting_rereview",
            updatedAt: now,
          };
          changed = true;
        }
      }
    }
    for (const id of anecdoteFilled) {
      const prev = decisions[id]
        ? /** @type {Record<string, unknown>} */ (decisions[id])
        : {};
      decisions[id] = {
        ...prev,
        choice: "awaiting_rereview",
        difficulties: Array.isArray(prev.difficulties)
          ? prev.difficulties
          : null,
        difficulty: prev.difficulty || null,
        updatedAt: now,
      };
      changed = true;
    }
    if (changed) {
      await env.DB.prepare(
        `UPDATE prompt_queue_review
         SET decisions_json = ?, updated_at = ?
         WHERE batch_id = ?`
      )
        .bind(JSON.stringify(decisions), now, batchId)
        .run();
    }
  }

  const wikiIds = [...inserted, ...replaced.map((e) => {
    const s = String(e);
    return s.includes("->") ? s.split("->")[1] : s;
  }), ...anecdoteFilled].filter(Boolean);
  if (wikiIds.length) {
    await markWikiPending(env, wikiIds);
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(
        runWikiMediaBackfillTick(env, { force: true, limit: 2 }).catch((err) =>
          console.error("wiki backfill after ingest", err)
        )
      );
    }
  }

  return json({
    ok: true,
    requestId,
    status: "done",
    inserted,
    duplicates,
    replaced,
    anecdoteFilled,
    rejected: rejected.filter(Boolean),
    nearDuplicates,
    message: `Ingested ${inserted.length} new card(s); resolved ${replaced.length} rework replacement(s); filled ${anecdoteFilled.length} anecdote(s); held ${nearDuplicates.length} near-duplicate(s)`,
  });
}

/**
 * Resolve Wikipedia for a single card (on-demand). Does not touch decisions.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function postPromptQueueWikiResolve(request, url, env) {
  const text = await request.text();
  if (text.length > 8_192) {
    return json({ error: "payload_too_large" }, 413);
  }
  let body;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);

  const eventId = String(body.eventId || body.id || "")
    .trim()
    .slice(0, 160);
  if (!eventId) return json({ error: "event_id_required" }, 400);

  const card = await env.DB.prepare(
    `SELECT event_id, title, prompt, payload_json FROM prompt_queue_cards WHERE event_id = ?`
  )
    .bind(eventId)
    .first();
  const bank = card
    ? null
    : await env.DB.prepare(
        `SELECT event_id, title, prompt, payload_json FROM event_bank WHERE event_id = ?`
      )
        .bind(eventId)
        .first();
  const row = card || bank;
  if (!row) return json({ error: "not_found" }, 404);

  const existing = wikiFromPayload(row.payload_json);
  if (
    existing &&
    existing.status === "ok" &&
    !body.force &&
    (existing.images?.length || existing.articleUrl)
  ) {
    return json({ ok: true, eventId, wiki: existing, cached: true });
  }

  const wiki = await ensureCardWiki(env, {
    id: eventId,
    title: String(row.title || eventId),
    prompt: String(row.prompt || ""),
    payload_json: row.payload_json,
  });
  return json({ ok: true, eventId, wiki, cached: false });
}

/**
 * Save the selected Wikipedia candidate image for a card. Does not touch
 * decisions, current index, or approve/rework/scrap progress.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function putPromptQueueWikiImage(request, url, env) {
  const text = await request.text();
  if (text.length > 8_192) {
    return json({ error: "payload_too_large" }, 413);
  }
  let body;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);

  const eventId = String(body.eventId || body.id || "")
    .trim()
    .slice(0, 160);
  if (!eventId) return json({ error: "event_id_required" }, 400);
  const selectedIndex = Math.round(Number(body.selectedIndex));
  if (!Number.isFinite(selectedIndex) || selectedIndex < 0) {
    return json({ error: "selected_index_required" }, 400);
  }

  const result = await selectWikiImage(env, eventId, selectedIndex);
  if (!result.ok) {
    return json(
      { error: result.error || "wiki_select_failed", message: "Resolve Wikipedia images before selecting" },
      409
    );
  }
  return json({ ok: true, eventId, wiki: result.wiki });
}

/**
 * Static schedule events (id/title/date/era) for generator-context + gold match.
 * @param {{ ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function loadStaticEventsForContext(env, request) {
  try {
    const schedule = await loadLiveSchedule(env, request);
    /** @type {Set<string>} */
    const ids = new Set();
    for (const arr of Object.values(schedule || {})) {
      if (!Array.isArray(arr)) continue;
      for (const id of arr) if (id) ids.add(String(id));
    }
    const events = await loadEventsJson(env, request);
    /** @type {Array<Record<string, unknown>>} */
    const out = [];
    for (const ev of events) {
      const id = String(ev.id || "");
      if (!id || !ids.has(id)) continue;
      const title = String(ev.event || ev.title || id);
      const date = formatAnswerAsDateLabel(ev.answer);
      out.push({
        id,
        title,
        event: title,
        date,
        date_label: date,
        era: String(ev.era || ""),
        normalized_key: normalizedEventKey(title, date),
        status: "static",
      });
    }
    return out;
  } catch (err) {
    console.warn("loadStaticEventsForContext failed", err);
    return [];
  }
}

/**
 * @param {{ ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function loadEventsJson(env, request) {
  try {
    const origin = new URL(request.url).origin;
    const assetUrl = new URL("/data/events.json", origin);
    let res = null;
    if (env.ASSETS?.fetch) {
      res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
    } else {
      res = await fetch(assetUrl.toString());
    }
    if (!res?.ok) return [];
    const data = await res.json();
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.events)) return data.events;
    return [];
  } catch {
    return [];
  }
}

/** @param {unknown} answer */
function formatAnswerAsDateLabel(answer) {
  if (!answer || typeof answer !== "object") return "";
  const a = /** @type {{ amount?: number, unit?: string }} */ (answer);
  const amount = a.amount;
  const unit = String(a.unit || "");
  if (amount == null || !Number.isFinite(Number(amount))) return "";
  if (unit === "mya") return `~${amount} million years ago`;
  if (unit === "bya") return `~${amount} billion years ago`;
  if (unit === "kya") return `~${amount}000 years ago`;
  if (unit === "ya") return `~${amount} years ago`;
  if (unit === "BCE" || unit === "BC") return `${amount} BCE`;
  if (unit === "CE" || unit === "AD") return String(amount);
  return `${amount} ${unit}`.trim();
}

/**
 * @param {{ DB: D1Database }} env
 */
async function listBankAndCardRowsForMatch(env) {
  const bank = await listEventBank(env);
  const unreviewed = await listPromptQueueCards(env, CARD_STATUS.unreviewed);
  const rework = await listPromptQueueCards(env, CARD_STATUS.rework);
  const declined = await listDeclinedEvents(env);
  const committed = await listCommittedDays(env);
  /** @type {Array<Record<string, unknown>>} */
  const out = [];
  for (const b of bank) {
    out.push({
      id: b.event_id,
      title: b.title,
      prompt: b.prompt,
      date_label: b.date_label,
      era: b.era,
      normalized_key: b.normalized_key,
      status: "bank",
    });
  }
  for (const c of [...unreviewed, ...rework]) {
    out.push({
      id: c.id,
      title: c.event || c.title,
      prompt: c.prompt,
      date_label: c.date || c.date_label,
      era: c.era,
      status: c.status || "unreviewed",
    });
  }
  for (const d of declined) {
    out.push({
      id: d.id,
      title: d.title,
      date_label: d.date_label || d.date,
      era: d.era,
      normalized_key: d.normalizedKey,
      status: "declined",
    });
  }
  for (const day of committed) {
    for (const ev of day.events || []) {
      out.push({
        id: ev.id,
        title: ev.title || ev.event,
        date_label: ev.date_label,
        era: ev.queue_era || ev.era,
        status: day.source === "fallback" ? "fallback" : "committed",
      });
    }
  }
  return out;
}

/**
 * Full corpus for ingest near-duplicate checks.
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function buildIngestCorpus(env, request) {
  const staticEvents = await loadStaticEventsForContext(env, request);
  const rest = await listBankAndCardRowsForMatch(env);
  return [...staticEvents, ...rest];
}

/**
 * @param {{ DB: D1Database }} env
 * @param {{ card: object, batchId: string, hit: object, raw: unknown, now: string, replacesId?: string }} opts
 */
async function holdNearDuplicate(env, opts) {
  await ensureGoldDeclinedSchema(env);
  const card = opts.card;
  const title = displayTitle(card);
  const dateLabel = String(card.date_label || card.date || "");
  await env.DB.prepare(
    `INSERT INTO ingest_near_duplicates (
      id, batch_id, title, date_label, era, prompt, normalized_key,
      matched_id, matched_title, matched_status, reason, payload_json,
      status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      reason = excluded.reason,
      matched_id = excluded.matched_id,
      matched_title = excluded.matched_title,
      matched_status = excluded.matched_status,
      payload_json = excluded.payload_json,
      status = 'held',
      updated_at = excluded.updated_at`
  )
    .bind(
      String(card.id),
      opts.batchId,
      title.slice(0, 300),
      dateLabel.slice(0, 120),
      String(card.era || "").slice(0, 40),
      String(card.prompt || "").slice(0, 2000),
      normalizedEventKey(title, dateLabel),
      String(opts.hit.match.id || opts.hit.match.event_id || ""),
      displayTitle(opts.hit.match).slice(0, 300),
      String(opts.hit.match.status || ""),
      String(opts.hit.score.reason || "near-duplicate").slice(0, 500),
      JSON.stringify({
        card,
        raw: opts.raw,
        replacesId: opts.replacesId || null,
      }).slice(0, 100_000),
      opts.now,
      opts.now
    )
    .run();
}

/**
 * @param {{ DB: D1Database }} env
 */
async function listHeldNearDuplicates(env) {
  await ensureGoldDeclinedSchema(env);
  const res = await env.DB.prepare(
    `SELECT id, batch_id, title, date_label, era, prompt, normalized_key,
            matched_id, matched_title, matched_status, reason, status,
            created_at, updated_at
     FROM ingest_near_duplicates
     WHERE status = 'held'
     ORDER BY created_at DESC`
  ).all();
  return (res?.results || []).map((row) => ({
    id: row.id,
    batchId: row.batch_id,
    title: row.title,
    date: row.date_label,
    era: row.era,
    prompt: row.prompt,
    normalizedKey: row.normalized_key,
    matchedId: row.matched_id,
    matchedTitle: row.matched_title,
    matchedStatus: row.matched_status,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
  }));
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function getPromptQueueGeneratorContext(url, env, request) {
  const denied = requirePromptQueueToken(url);
  if (denied) return denied;
  await ensurePromptQueueSchema(env);
  const ctx = await loadGeneratorContext({
    env,
    request,
    listEventBank,
    listPromptQueueCards,
    loadStaticEvents: loadStaticEventsForContext,
  });
  if (url.pathname.endsWith(".txt")) {
    return new Response(ctx.text, {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  return json({
    ok: true,
    generatedAt: ctx.generatedAt,
    count: ctx.count,
    entries: ctx.entries,
  });
}

/**
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 */
async function postGoldImport(request, url, env) {
  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);
  const staticEvents = await loadStaticEventsForContext(env, request);
  const result = await ensureGoldBankImport(env, request, {
    force: true,
    existingRows: [...staticEvents, ...(await listBankAndCardRowsForMatch(env))],
  });
  return json({ ok: true, ...result });
}

/**
 * Set difficulties (and optional anecdote pick) on a gold bank row.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function putGoldDifficulty(request, url, env) {
  const text = await request.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);
  const eventId = String(body.eventId || body.id || "").trim();
  if (!eventId) return json({ error: "event_id_required" }, 400);
  const difficulties = normalizeDifficulties(
    body.difficulties != null ? body.difficulties : body.difficulty
  );
  if (!difficulties.length) {
    return json({ error: "difficulty_required" }, 400);
  }
  let anecdotePick = String(body.anecdotePick || "").trim().toLowerCase();
  if (anecdotePick && anecdotePick !== "significance" && anecdotePick !== "anecdote") {
    return json({ error: "anecdote_pick_invalid" }, 400);
  }
  const row = await env.DB.prepare(
    `SELECT event_id, anecdote_pick, traditional_anecdote, modern_significance,
            anecdote_text, payload_json, source
     FROM event_bank WHERE event_id = ?`
  )
    .bind(eventId)
    .first();
  if (!row) return json({ error: "not_found" }, 404);
  if (!anecdotePick) anecdotePick = String(row.anecdote_pick || "anecdote");
  const traditional = String(row.traditional_anecdote || "");
  const modern = String(row.modern_significance || "");
  const anecdoteText =
    anecdotePick === "significance"
      ? modern || String(row.anecdote_text || "")
      : traditional || String(row.anecdote_text || "");
  const now = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE event_bank
     SET difficulty = ?, difficulties_json = ?, needs_difficulty = 0,
         anecdote_pick = ?, anecdote_text = ?, updated_at = ?
     WHERE event_id = ?`
  )
    .bind(
      primaryDifficulty(difficulties),
      JSON.stringify(difficulties),
      anecdotePick,
      anecdoteText.slice(0, 8000),
      now,
      eventId
    )
    .run();
  return json({
    ok: true,
    eventId,
    difficulties,
    anecdotePick,
    needs_difficulty: false,
  });
}

/**
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function getNearDuplicates(url, env) {
  const denied = requirePromptQueueToken(url);
  if (denied) return denied;
  await ensurePromptQueueSchema(env);
  const held = await listHeldNearDuplicates(env);
  return json({ ok: true, count: held.length, nearDuplicates: held });
}

/**
 * One-tap: release a held near-duplicate into the unreviewed queue.
 * @param {Request} request
 * @param {URL} url
 * @param {{ DB: D1Database }} env
 */
async function postReleaseNearDuplicate(request, url, env) {
  const text = await request.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const denied = requirePromptQueueToken(url, {
    headerToken: request.headers.get("x-prompt-queue-token"),
    bodyToken: body?.token,
  });
  if (denied) return denied;
  await ensurePromptQueueSchema(env);
  const id = String(body.id || body.eventId || "").trim();
  if (!id) return json({ error: "id_required" }, 400);
  const row = await env.DB.prepare(
    `SELECT id, batch_id, title, date_label, era, prompt, payload_json, status
     FROM ingest_near_duplicates WHERE id = ?`
  )
    .bind(id)
    .first();
  if (!row) return json({ error: "not_found" }, 404);
  if (String(row.status) !== "held") {
    return json({ ok: true, idempotent: true, id, status: row.status });
  }
  let payload = {};
  try {
    payload =
      typeof row.payload_json === "string"
        ? JSON.parse(row.payload_json)
        : row.payload_json || {};
  } catch {
    payload = {};
  }
  const card =
    normalizeQueueCardItem(
      /** @type {Record<string, unknown>} */ (payload.card || payload.raw || {
        id: row.id,
        event: row.title,
        date: row.date_label,
        era: row.era,
        prompt: row.prompt,
        modern_significance: "",
        traditional_anecdote: "",
      })
    ) || null;
  if (!card) return json({ error: "invalid_held_card" }, 400);
  const now = new Date().toISOString();
  const exists = await env.DB.prepare(
    `SELECT event_id FROM prompt_queue_cards WHERE event_id = ?`
  )
    .bind(card.id)
    .first();
  if (!exists) {
    await env.DB.prepare(
      `INSERT INTO prompt_queue_cards (
        event_id, batch_id, era, title, date_label, theme, prompt,
        modern_significance, traditional_anecdote, status, feedback,
        payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', '', ?, ?, ?)`
    )
      .bind(
        card.id,
        String(row.batch_id || promptQueueBatchId(url)),
        card.era,
        card.title,
        card.date_label,
        card.theme,
        card.prompt,
        card.modern_significance,
        card.traditional_anecdote,
        JSON.stringify(payload).slice(0, 100_000),
        now,
        now
      )
      .run();
  }
  await env.DB.prepare(
    `UPDATE ingest_near_duplicates SET status = 'released', updated_at = ? WHERE id = ?`
  )
    .bind(now, id)
    .run();
  return json({ ok: true, id, status: "released", inserted: !exists });
}

/** Isolate-lifetime cache for static schedule.json (never mutated). */
const liveScheduleCache = { value: /** @type {Record<string, string[]> | null} */ (null) };

/**
 * Load production schedule.json via ASSETS (read-only). Never mutated.
 * @param {{ ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function loadLiveSchedule(env, request) {
  if (liveScheduleCache.value) return liveScheduleCache.value;
  try {
    const origin = new URL(request.url).origin;
    const assetUrl = new URL("/data/schedule.json", origin);
    let res = null;
    if (env.ASSETS?.fetch) {
      res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
    } else {
      res = await fetch(assetUrl.toString());
    }
    if (!res?.ok) return {};
    const data = await res.json();
    const schedule =
      data && typeof data === "object" && !Array.isArray(data) ? data : {};
    liveScheduleCache.value = /** @type {Record<string, string[]>} */ (schedule);
    return liveScheduleCache.value;
  } catch (err) {
    console.warn("loadLiveSchedule failed", err);
    return {};
  }
}

/**
 * @param {URL} url
 * @param {{ headerToken?: string | null, bodyToken?: unknown }} [extras]
 */
function requirePromptQueueToken(url, extras = {}) {
  const provided =
    url.searchParams.get("t") ||
    url.searchParams.get("token") ||
    (extras.headerToken ? String(extras.headerToken) : "") ||
    (extras.bodyToken != null ? String(extras.bodyToken) : "") ||
    "";
  if (provided !== PROMPT_QUEUE_TOKEN) {
    return json({ error: "unauthorized" }, 401);
  }
  return null;
}

/** @param {URL} url */
function promptQueueBatchId(url) {
  const fromQuery =
    url.searchParams.get("batch") || url.searchParams.get("batchId") || "";
  const id = String(fromQuery || PROMPT_QUEUE_DEFAULT_BATCH)
    .trim()
    .slice(0, 120);
  return id || PROMPT_QUEUE_DEFAULT_BATCH;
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
