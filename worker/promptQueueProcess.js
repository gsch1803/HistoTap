/**
 * Prompt-queue process helpers: card pool, rework, outbound generate webhook.
 * Worker-safe. No LLM calls.
 */

import {
  ERA_KEYS,
  CARD_STATUS,
  GENERATE_DEFAULT_COUNT,
  allocateGenerationTargetMix,
  completeDaysCoveredByBank,
  countByEra,
  normalizeQueueCardItem,
  pickNextUnreviewedCard,
  FORECAST_DAYS,
} from "./promptQueueCore.js";

/**
 * @param {string} secret
 * @param {string} bodyText
 * @returns {Promise<string>} hex HMAC-SHA256 (no prefix)
 */
export async function hmacSha256Hex(secret, bodyText) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(bodyText));
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * @param {string} secret
 * @param {string} bodyText
 */
export async function signatureHeaderValue(secret, bodyText) {
  const hex = await hmacSha256Hex(secret, bodyText);
  return `sha256=${hex}`;
}

/** @returns {string} */
export function newRequestId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `pqg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Ensure process tables + current_event_id column exist (additive).
 * @param {{ DB: D1Database }} env
 */
export async function ensurePromptQueueProcessSchema(env) {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS prompt_queue_cards (
  event_id TEXT PRIMARY KEY,
  batch_id TEXT,
  era TEXT NOT NULL,
  title TEXT NOT NULL,
  date_label TEXT,
  theme TEXT,
  prompt TEXT,
  modern_significance TEXT,
  traditional_anecdote TEXT,
  status TEXT NOT NULL DEFAULT 'unreviewed',
  feedback TEXT,
  rework_feedback TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`),
    env.DB.prepare(
      `CREATE INDEX IF NOT EXISTS idx_prompt_queue_cards_status ON prompt_queue_cards (status)`
    ),
    env.DB.prepare(
      `CREATE INDEX IF NOT EXISTS idx_prompt_queue_cards_era_status ON prompt_queue_cards (era, status)`
    ),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS prompt_queue_generate_requests (
  id TEXT PRIMARY KEY,
  batch_id TEXT,
  status TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  completed_at TEXT,
  count INTEGER NOT NULL DEFAULT 20,
  target_mix_json TEXT NOT NULL DEFAULT '{}',
  rework_ids_json TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  updated_at TEXT NOT NULL
)`),
    env.DB.prepare(
      `CREATE INDEX IF NOT EXISTS idx_prompt_queue_generate_status ON prompt_queue_generate_requests (status, requested_at)`
    ),
  ]);
  try {
    await env.DB.prepare(
      `ALTER TABLE prompt_queue_review ADD COLUMN current_event_id TEXT`
    ).run();
  } catch (err) {
    const msg = String(err?.message || err);
    if (!/duplicate column name/i.test(msg)) throw err;
  }
  try {
    await env.DB.prepare(
      `ALTER TABLE prompt_queue_cards ADD COLUMN rework_feedback TEXT`
    ).run();
  } catch (err) {
    const msg = String(err?.message || err);
    if (!/duplicate column name/i.test(msg)) throw err;
  }
}

/**
 * Seed unreviewed cards from the official batch asset; optionally sync statuses
 * from decisions. Never deletes approved event_bank rows.
 *
 * Warm GET loads should pass `{ syncFromDecisions: false }` — PUT/approve already
 * updates card status, and re-syncing hundreds of decisions each load is a major
 * D1 cost.
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 * @param {string} batchId
 * @param {Record<string, unknown>} decisions
 * @param {{ syncFromDecisions?: boolean }} [opts]
 */
export async function seedPromptQueueCards(
  env,
  request,
  batchId,
  decisions,
  opts = {}
) {
  const syncFromDecisions = opts.syncFromDecisions !== false;
  const existing = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM prompt_queue_cards`
  ).first();
  const n = Number(existing?.n) || 0;
  if (n > 0 && !syncFromDecisions) {
    return { seeded: false, synced: false, skipped: true };
  }
  if (n === 0) {
    const items = await loadBatchItems(env, request);
    const now = new Date().toISOString();
    const stmts = [];
    for (const raw of items) {
      const card = normalizeQueueCardItem(raw);
      if (!card) continue;
      const decision = decisions[card.id];
      let status = CARD_STATUS.unreviewed;
      let feedback = "";
      if (decision && typeof decision === "object") {
        const choice = String(
          /** @type {Record<string, unknown>} */ (decision).choice || ""
        );
        feedback = String(
          /** @type {Record<string, unknown>} */ (decision).feedback || ""
        );
        if (choice === "approve") status = CARD_STATUS.approved;
        else if (choice === "scrap") status = CARD_STATUS.scrapped;
        else if (choice === "rework" || choice === "disapprove")
          status = CARD_STATUS.rework;
      }
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO prompt_queue_cards (
            event_id, batch_id, era, title, date_label, theme, prompt,
            modern_significance, traditional_anecdote, status, feedback,
            payload_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          card.id,
          batchId,
          card.era,
          card.title,
          card.date_label,
          card.theme,
          card.prompt,
          card.modern_significance,
          card.traditional_anecdote,
          status,
          feedback,
          JSON.stringify(raw).slice(0, 100_000),
          now,
          now
        )
      );
    }
    // D1 batch limit — chunk
    for (let i = 0; i < stmts.length; i += 40) {
      await env.DB.batch(stmts.slice(i, i + 40));
    }
    return { seeded: true, synced: false, skipped: false };
  }
  // Sync statuses for known decisions without wiping pool.
  const now = new Date().toISOString();
  const stmts = [];
  for (const [eventId, rawDec] of Object.entries(decisions || {})) {
    if (!rawDec || typeof rawDec !== "object") continue;
    const choice = String(
      /** @type {Record<string, unknown>} */ (rawDec).choice || ""
    );
    const feedback = String(
      /** @type {Record<string, unknown>} */ (rawDec).feedback || ""
    );
    let status = null;
    if (choice === "approve") status = CARD_STATUS.approved;
    else if (choice === "scrap") status = CARD_STATUS.scrapped;
    else if (choice === "rework" || choice === "disapprove")
      status = CARD_STATUS.rework;
    if (!status) continue;
    // Do not yank revised cards (rework_feedback set) back into the rework
    // list just because decisions_json still says "rework" from before ingest.
    stmts.push(
      env.DB.prepare(
        `UPDATE prompt_queue_cards
         SET status = ?, feedback = COALESCE(NULLIF(?, ''), feedback), updated_at = ?
         WHERE event_id = ? AND status = 'unreviewed'
           AND (rework_feedback IS NULL OR rework_feedback = '')`
      ).bind(status, feedback, now, eventId)
    );
  }
  for (let i = 0; i < stmts.length; i += 40) {
    if (stmts.slice(i, i + 40).length)
      await env.DB.batch(stmts.slice(i, i + 40));
  }
  return { seeded: false, synced: stmts.length > 0, skipped: false };
}

/**
 * @param {{ ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} request
 */
async function loadBatchItems(env, request) {
  try {
    const origin = new URL(request.url).origin;
    const assetUrl = new URL("/data/prompt-queue-batch.json", origin);
    let res = null;
    if (env.ASSETS?.fetch) {
      res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
    }
    if (!res || !res.ok) {
      res = await fetch(assetUrl.toString());
    }
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
}

/**
 * @param {{ DB: D1Database }} env
 * @param {string} [status]
 */
export async function listPromptQueueCards(env, status) {
  const res = status
    ? await env.DB.prepare(
        `SELECT event_id, batch_id, era, title, date_label, theme, prompt,
                modern_significance, traditional_anecdote, status, feedback,
                rework_feedback, used_in_puzzle, used_in_game_date,
                payload_json, created_at, updated_at
         FROM prompt_queue_cards WHERE status = ? ORDER BY event_id ASC`
      )
        .bind(status)
        .all()
    : await env.DB.prepare(
        `SELECT event_id, batch_id, era, title, date_label, theme, prompt,
                modern_significance, traditional_anecdote, status, feedback,
                rework_feedback, used_in_puzzle, used_in_game_date,
                payload_json, created_at, updated_at
         FROM prompt_queue_cards ORDER BY event_id ASC`
      ).all();
  return (res?.results || []).map(rowToCard);
}

/**
 * @param {Record<string, unknown>} row
 */
function rowToCard(row) {
  const reworkFeedback = String(row.rework_feedback || "").trim();
  const usedInPuzzle =
    row.used_in_puzzle != null && row.used_in_puzzle !== ""
      ? Number(row.used_in_puzzle)
      : null;
  const usedInGameDate = String(row.used_in_game_date || "").trim() || null;
  /** @type {string[]} */
  let preselectedDifficulties = [];
  let newAnecdote = false;
  /** @type {unknown} */
  let wiki = null;
  try {
    const raw = row.payload_json;
    const payload =
      typeof raw === "string" && raw.trim()
        ? JSON.parse(raw)
        : raw && typeof raw === "object"
          ? raw
          : null;
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const p = /** @type {Record<string, unknown>} */ (payload);
      newAnecdote = Boolean(p.newAnecdote);
      if (Array.isArray(p.preselectedDifficulties)) {
        preselectedDifficulties = p.preselectedDifficulties
          .map((d) => String(d).toLowerCase())
          .filter(Boolean);
      }
      if (p.wiki && typeof p.wiki === "object") wiki = p.wiki;
    }
  } catch {
    /* ignore */
  }
  if (String(row.status || "") === CARD_STATUS.needs_anecdote) {
    newAnecdote = false;
  }
  return {
    id: String(row.event_id || ""),
    event_id: String(row.event_id || ""),
    event: String(row.title || ""),
    title: String(row.title || ""),
    date: String(row.date_label || ""),
    date_label: String(row.date_label || ""),
    era: String(row.era || ""),
    theme: String(row.theme || ""),
    prompt: String(row.prompt || ""),
    modern_significance: String(row.modern_significance || ""),
    traditional_anecdote: String(row.traditional_anecdote || ""),
    status: String(row.status || ""),
    feedback: String(row.feedback || ""),
    reworkFeedback,
    reworked: Boolean(reworkFeedback) && !newAnecdote,
    newAnecdote,
    preselectedDifficulties,
    wiki,
    usedInPuzzle: Number.isFinite(usedInPuzzle) ? usedInPuzzle : null,
    usedInGameDate,
    batch_id: row.batch_id != null ? String(row.batch_id) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * @param {{ DB: D1Database }} env
 * @param {string} eventId
 * @param {string} status
 * @param {string} [feedback]
 */
export async function setCardStatus(env, eventId, status, feedback = "") {
  const now = new Date().toISOString();
  // New decisions clear the "Reworked" banner; rework status keeps feedback for the generator.
  await env.DB.prepare(
    `UPDATE prompt_queue_cards
     SET status = ?, feedback = ?, rework_feedback = NULL, updated_at = ?
     WHERE event_id = ?`
  )
    .bind(status, feedback, now, eventId)
    .run();
}

/**
 * Return a revised rework card to the unfiltered queue, keeping prior feedback
 * for the on-card "Reworked" tag. Removes it from the rework list (status change).
 * @param {{ DB: D1Database }} env
 * @param {{
 *   oldId: string,
 *   card: ReturnType<typeof normalizeQueueCardItem>,
 *   batchId: string,
 *   priorFeedback: string,
 *   payloadJson: string,
 *   now: string,
 * }} opts
 */
export async function returnReworkToUnreviewed(env, opts) {
  const card = opts.card;
  if (!card) return;
  const prior = String(opts.priorFeedback || "").trim();
  if (card.id !== opts.oldId) {
    await env.DB.prepare(
      `INSERT INTO prompt_queue_cards (
        event_id, batch_id, era, title, date_label, theme, prompt,
        modern_significance, traditional_anecdote, status, feedback,
        rework_feedback, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', '', ?, ?, ?, ?)`
    )
      .bind(
        card.id,
        opts.batchId,
        card.era,
        card.title,
        card.date_label,
        card.theme,
        card.prompt,
        card.modern_significance,
        card.traditional_anecdote,
        prior || null,
        opts.payloadJson,
        opts.now,
        opts.now
      )
      .run();
    await env.DB.prepare(
      `UPDATE prompt_queue_cards
       SET status = ?, feedback = ?, rework_feedback = NULL, updated_at = ?
       WHERE event_id = ?`
    )
      .bind(CARD_STATUS.scrapped, "replaced_by_rework", opts.now, opts.oldId)
      .run();
    return;
  }
  await env.DB.prepare(
    `UPDATE prompt_queue_cards SET
      era = ?, title = ?, date_label = ?, theme = ?, prompt = ?,
      modern_significance = ?, traditional_anecdote = ?,
      status = 'unreviewed', feedback = '', rework_feedback = ?,
      payload_json = ?, updated_at = ?
     WHERE event_id = ?`
  )
    .bind(
      card.era,
      card.title,
      card.date_label,
      card.theme,
      card.prompt,
      card.modern_significance,
      card.traditional_anecdote,
      prior || null,
      opts.payloadJson,
      opts.now,
      opts.oldId
    )
    .run();
}

/**
 * @param {unknown[]} bank
 * @param {unknown[]} unreviewed
 */
export function buildPoolStats(bank, unreviewed) {
  const approvedCount = Array.isArray(bank) ? bank.length : 0;
  const completeDays = completeDaysCoveredByBank(
    /** @type {any[]} */ (bank || []),
    FORECAST_DAYS
  );
  const unreviewedList = Array.isArray(unreviewed) ? unreviewed : [];
  return {
    unreviewed: {
      total: unreviewedList.length,
      byEra: countByEra(unreviewedList),
    },
    approved: {
      count: approvedCount,
      byEra: countByEra(/** @type {any[]} */ (bank || [])),
      completeDaysCovered: completeDays,
      forecastDays: FORECAST_DAYS,
    },
  };
}

/**
 * Next card for review. Gold bank rows that still need a difficulty always
 * come first (one-time cleanup), ahead of shortage-/quota-based unreviewed
 * ordering. Pass forecast `shortage` so short eras beat raw approved ratios.
 * @param {unknown[]} unreviewed
 * @param {unknown[]} bank
 * @param {string | null} preferredId
 * @param {unknown[]} [goldNeedsDifficulty]
 * @param {{ shortByEra?: Record<string, number>, shortByDifficulty?: Record<string, number> } | null} [shortage]
 */
export function resolveCurrentCard(
  unreviewed,
  bank,
  preferredId,
  goldNeedsDifficulty = [],
  shortage = null
) {
  const gold = Array.isArray(goldNeedsDifficulty) ? goldNeedsDifficulty : [];
  if (gold.length) {
    return gold[0];
  }
  const list = Array.isArray(unreviewed) ? unreviewed : [];
  if (preferredId) {
    const hit = list.find(
      (c) => String(/** @type {any} */ (c).id || "") === preferredId
    );
    if (hit) return hit;
  }
  return pickNextUnreviewedCard(
    /** @type {any[]} */ (list),
    /** @type {any[]} */ (bank || []),
    shortage
  );
}

/**
 * Build generation target mix + rework + anecdote payload snapshot.
 * @param {unknown[]} bank
 * @param {unknown[]} unreviewed
 * @param {unknown[]} reworkCards
 * @param {number} [count]
 * @param {unknown[]} [anecdoteCards]
 */
export function buildGeneratePlan(
  bank,
  unreviewed,
  reworkCards,
  count = GENERATE_DEFAULT_COUNT,
  anecdoteCards = []
) {
  const approvedByEra = countByEra(/** @type {any[]} */ (bank || []));
  const unreviewedByEra = countByEra(/** @type {any[]} */ (unreviewed || []));
  const targetMix = allocateGenerationTargetMix(
    count,
    approvedByEra,
    unreviewedByEra
  );
  const rework = (Array.isArray(reworkCards) ? reworkCards : []).map((c) => {
    const card = /** @type {Record<string, unknown>} */ (c);
    return {
      id: String(card.id || card.event_id || ""),
      event: String(card.event || card.title || ""),
      date: String(card.date || card.date_label || ""),
      era: String(card.era || ""),
      theme: String(card.theme || ""),
      prompt: String(card.prompt || ""),
      modern_significance: String(card.modern_significance || ""),
      traditional_anecdote: String(card.traditional_anecdote || ""),
      feedback: String(card.feedback || ""),
    };
  });
  const anecdotes = (Array.isArray(anecdoteCards) ? anecdoteCards : []).map(
    (c) => {
      const card = /** @type {Record<string, unknown>} */ (c);
      const diffs = Array.isArray(card.difficulties)
        ? card.difficulties.map((d) => String(d).toLowerCase()).filter(Boolean)
        : [];
      return {
        id: String(card.id || card.event_id || ""),
        event: String(card.event || card.title || ""),
        title: String(card.title || card.event || ""),
        date: String(card.date || card.date_label || ""),
        era: String(card.era || ""),
        theme: String(card.theme || ""),
        prompt: String(card.prompt || ""),
        difficulties: diffs,
      };
    }
  );
  return {
    // `count` / targetMix are NEW cards only; rework + anecdote cards are extras.
    count,
    targetMix,
    reworkIds: rework.map((r) => r.id).filter(Boolean),
    reworkCards: rework,
    reworkCount: rework.length,
    anecdoteIds: anecdotes.map((a) => a.id).filter(Boolean),
    anecdoteCards: anecdotes,
    anecdoteCount: anecdotes.length,
  };
}

/**
 * @param {{
 *   requestId: string,
 *   batchId: string,
 *   plan: ReturnType<typeof buildGeneratePlan>,
 *   origin: string,
 *   token: string,
 *   requestedAt: string,
 * }} opts
 */
export function buildWebhookPayload(opts) {
  const ingestUrl = new URL("/api/prompt-queue/ingest", opts.origin);
  ingestUrl.searchParams.set("t", opts.token);
  const pendingUrl = new URL("/api/prompt-queue/generate", opts.origin);
  pendingUrl.searchParams.set("t", opts.token);
  const contextUrl = new URL(
    "/api/prompt-queue/generator-context",
    opts.origin
  );
  contextUrl.searchParams.set("t", opts.token);
  const contextTxtUrl = new URL(
    "/api/prompt-queue/generator-context.txt",
    opts.origin
  );
  contextTxtUrl.searchParams.set("t", opts.token);
  return {
    requestId: opts.requestId,
    batchId: opts.batchId,
    count: opts.plan.count,
    targetMix: opts.plan.targetMix,
    reworkIds: opts.plan.reworkIds,
    reworkCards: opts.plan.reworkCards,
    reworkCount: opts.plan.reworkCount,
    anecdoteIds: opts.plan.anecdoteIds || [],
    anecdoteCards: opts.plan.anecdoteCards || [],
    anecdoteCount: opts.plan.anecdoteCount || 0,
    ingestUrl: ingestUrl.toString(),
    pendingUrl: pendingUrl.toString(),
    generatorContextUrl: contextUrl.toString(),
    generatorContextTxtUrl: contextTxtUrl.toString(),
    generatorContext: opts.generatorContext || null,
    requestedAt: opts.requestedAt,
    eras: ERA_KEYS,
    note:
      "Generate exactly `count` NEW cards matching targetMix (rework and anecdoteCards do not count toward count). Also revise EVERY reworkCards entry using its feedback. For EVERY anecdoteCards entry, write modern_significance + traditional_anecdote (and optionally a cleaned short `event` title); keep the same id and POST as anecdoteReplacements. POST new cards as items, revisions as reworkReplacements, and anecdote fills as anecdoteReplacements to ingestUrl; revised/anecdote cards return to the unfiltered review queue. Never repeat events listed in generatorContext (also GET generatorContextUrl).",
  };
}
