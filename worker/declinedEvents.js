/**
 * Declined (formerly "scrapped") events — permanent no-repeat list.
 */

import { CARD_STATUS } from "./promptQueueCore.js";
import {
  displayTitle,
  normalizedEventKey,
} from "./eventNormalize.js";
import { ensureGoldDeclinedSchema } from "./goldImport.js";

/**
 * @param {{ DB: D1Database }} env
 * @param {{
 *   id: string,
 *   title?: string,
 *   event?: string,
 *   date?: string,
 *   date_label?: string,
 *   era?: string,
 *   feedback?: string,
 *   payload?: unknown,
 * }} entry
 * @param {string} [nowIso]
 */
export async function recordDeclinedEvent(env, entry, nowIso) {
  await ensureGoldDeclinedSchema(env);
  const id = String(entry.id || "").trim();
  if (!id) return null;
  const title = displayTitle(entry).slice(0, 300);
  const dateLabel = String(entry.date || entry.date_label || "").slice(0, 120);
  const era = String(entry.era || "").slice(0, 40);
  const key = normalizedEventKey(title, dateLabel);
  const now = nowIso || new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO declined_events (
      id, title, date_label, era, normalized_key, feedback, payload_json,
      declined_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      date_label = excluded.date_label,
      era = excluded.era,
      normalized_key = excluded.normalized_key,
      feedback = excluded.feedback,
      payload_json = excluded.payload_json,
      updated_at = excluded.updated_at`
  )
    .bind(
      id,
      title,
      dateLabel,
      era,
      key,
      String(entry.feedback || "").slice(0, 4000),
      JSON.stringify(entry.payload || entry).slice(0, 100_000),
      now,
      now
    )
    .run();
  return { id, title, date_label: dateLabel, era, normalized_key: key };
}

/**
 * Seed declined_events from already-scrapped prompt_queue_cards.
 * Runs once (bootstrap meta); later declines go through recordDeclinedEvent.
 * @param {{ DB: D1Database }} env
 * @param {{ force?: boolean }} [opts]
 */
export async function seedDeclinedFromScrapped(env, opts = {}) {
  await ensureGoldDeclinedSchema(env);
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS prompt_queue_bootstrap_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`
  ).run();
  if (!opts.force) {
    const prior = await env.DB.prepare(
      `SELECT value FROM prompt_queue_bootstrap_meta WHERE key = 'declined_seeded'`
    ).first();
    if (prior?.value) {
      return { seeded: 0, skipped: true };
    }
  }
  const res = await env.DB.prepare(
    `SELECT event_id, title, date_label, era, feedback, payload_json, updated_at
     FROM prompt_queue_cards WHERE status = ?`
  )
    .bind(CARD_STATUS.scrapped)
    .all();
  let seeded = 0;
  for (const row of res?.results || []) {
    await recordDeclinedEvent(
      env,
      {
        id: String(row.event_id),
        title: String(row.title || ""),
        date_label: String(row.date_label || ""),
        era: String(row.era || ""),
        feedback: String(row.feedback || ""),
        payload: safeParse(row.payload_json),
      },
      String(row.updated_at || new Date().toISOString())
    );
    seeded += 1;
  }
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO prompt_queue_bootstrap_meta (key, value, updated_at)
     VALUES ('declined_seeded', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(String(seeded), now)
    .run();
  return { seeded, skipped: false };
}

/**
 * @param {{ DB: D1Database }} env
 */
export async function listDeclinedEvents(env) {
  await ensureGoldDeclinedSchema(env);
  const res = await env.DB.prepare(
    `SELECT id, title, date_label, era, normalized_key, feedback,
            declined_at, updated_at
     FROM declined_events
     ORDER BY declined_at DESC`
  ).all();
  return (res?.results || []).map((row) => ({
    id: row.id,
    title: row.title,
    date: row.date_label,
    date_label: row.date_label,
    era: row.era,
    normalizedKey: row.normalized_key,
    feedback: row.feedback || "",
    declinedAt: row.declined_at,
    status: "declined",
  }));
}

/** @param {unknown} raw */
function safeParse(raw) {
  if (raw == null || raw === "") return {};
  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return {};
  }
}
