/**
 * Persist Wikipedia article + candidate images on queue/bank rows, apply them
 * to playable events, and run a cheap idempotent backfill that never blocks
 * page loads (background via waitUntil; at most a few cards per tick).
 */

import { resolveWikiMedia, WIKI_IMAGE_COUNT } from "./wikiResolve.js";

export { WIKI_IMAGE_COUNT };

const BOOTSTRAP_KEY = "wiki_media_backfill_v1";
const BACKFILL_BATCH = 2;

/**
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
export function parsePayload(raw) {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return /** @type {Record<string, unknown>} */ (raw);
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return /** @type {Record<string, unknown>} */ (parsed);
      }
    } catch {
      /* ignore */
    }
  }
  return {};
}

/**
 * @param {unknown} wiki
 * @returns {null | {
 *   articleTitle: string,
 *   articleUrl: string,
 *   images: object[],
 *   selectedIndex: number,
 *   resolvedAt?: string,
 *   status: string,
 * }}
 */
export function normalizeWiki(wiki) {
  if (!wiki || typeof wiki !== "object" || Array.isArray(wiki)) return null;
  const w = /** @type {Record<string, unknown>} */ (wiki);
  const articleUrl = String(w.articleUrl || "").trim();
  const articleTitle = String(w.articleTitle || "").trim();
  const images = Array.isArray(w.images)
    ? w.images
        .filter((img) => img && typeof img === "object" && String(img.src || "").trim())
        .map((img) => {
          const i = /** @type {Record<string, unknown>} */ (img);
          return {
            file: String(i.file || ""),
            src: String(i.src || "").trim(),
            width: Number(i.width) || 0,
            height: Number(i.height) || 0,
            license: String(i.license || ""),
            licenseUrl: String(i.licenseUrl || ""),
            artist: String(i.artist || ""),
            pageUrl: String(i.pageUrl || ""),
            caption: String(i.caption || ""),
          };
        })
        .slice(0, WIKI_IMAGE_COUNT)
    : [];
  if (!articleUrl && !images.length) {
    if (String(w.status || "") === "failed" || String(w.status || "") === "pending") {
      return {
        articleTitle: "",
        articleUrl: "",
        images: [],
        selectedIndex: 0,
        resolvedAt: w.resolvedAt ? String(w.resolvedAt) : undefined,
        status: String(w.status),
      };
    }
    return null;
  }
  let selectedIndex = Math.round(Number(w.selectedIndex));
  if (!Number.isFinite(selectedIndex) || selectedIndex < 0) selectedIndex = 0;
  if (images.length) selectedIndex = Math.min(selectedIndex, images.length - 1);
  else selectedIndex = 0;
  return {
    articleTitle,
    articleUrl,
    images,
    selectedIndex,
    resolvedAt: w.resolvedAt ? String(w.resolvedAt) : undefined,
    status: String(w.status || (articleUrl ? "ok" : "failed")),
  };
}

/** @param {unknown} payloadLike */
export function wikiFromPayload(payloadLike) {
  const payload = parsePayload(payloadLike);
  return normalizeWiki(payload.wiki);
}

/**
 * Fill source/url + image fields on a playable event from stored wiki data.
 * @param {Record<string, unknown>} event
 * @param {ReturnType<typeof normalizeWiki>} wiki
 */
export function applyWikiToPlayableEvent(event, wiki) {
  if (!event || !wiki) return event;
  const images = wiki.images || [];
  const picked =
    images[wiki.selectedIndex] || images[0] || null;
  const articleTitle = wiki.articleTitle || "";
  const articleUrl = wiki.articleUrl || "";
  if (articleUrl) {
    event.source = {
      title: articleTitle
        ? `${articleTitle} — Wikipedia`
        : String(
            /** @type {{ title?: string }} */ (event.source)?.title ||
              event.title ||
              "Wikipedia"
          ),
      url: articleUrl,
    };
  }
  if (picked?.src) {
    const creditBits = ["Wikipedia"];
    if (articleTitle) creditBits.push(articleTitle);
    if (picked.license) creditBits.push(picked.license);
    event.image = {
      src: picked.src,
      alt:
        picked.caption ||
        articleTitle ||
        String(event.title || event.event || ""),
      credit: creditBits.join(" — "),
      file: picked.file || "",
      license: picked.license || "",
      licenseUrl: picked.licenseUrl || "",
      artist: picked.artist || "",
    };
  }
  event.wiki = wiki;
  return event;
}

/**
 * @param {unknown} payloadLike
 * @param {ReturnType<typeof normalizeWiki>} wiki
 */
export function mergeWikiIntoPayload(payloadLike, wiki) {
  const payload = parsePayload(payloadLike);
  payload.wiki = wiki;
  return payload;
}

/**
 * @param {{ DB: D1Database }} env
 */
export async function ensureWikiMediaSchema(env) {
  for (const sql of [
    `ALTER TABLE prompt_queue_cards ADD COLUMN wiki_status TEXT`,
    `ALTER TABLE event_bank ADD COLUMN wiki_status TEXT`,
  ]) {
    try {
      await env.DB.prepare(sql).run();
    } catch (err) {
      // Duplicate column, missing table during early bootstrap, or test stubs.
      const msg = String(err?.message || err);
      if (
        !/duplicate column name|no such table|unhandled sql/i.test(msg)
      ) {
        throw err;
      }
    }
  }
  try {
    await env.DB.prepare(
      `CREATE INDEX IF NOT EXISTS idx_prompt_queue_cards_wiki_status
       ON prompt_queue_cards (wiki_status)`
    ).run();
  } catch {
    /* ignore */
  }
}

/**
 * @param {{ DB: D1Database }} env
 */
async function ensureBootstrapMeta(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS prompt_queue_bootstrap_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`
  ).run();
}

/**
 * @param {{ DB: D1Database }} env
 */
export async function peekWikiBackfillDone(env) {
  await ensureBootstrapMeta(env);
  const row = await env.DB.prepare(
    `SELECT value FROM prompt_queue_bootstrap_meta WHERE key = ?`
  )
    .bind(BOOTSTRAP_KEY)
    .first();
  if (!row?.value) return false;
  try {
    const v = JSON.parse(String(row.value));
    return Boolean(v?.done);
  } catch {
    return false;
  }
}

/**
 * @param {{ DB: D1Database }} env
 * @param {Record<string, unknown>} value
 */
async function writeBackfillMeta(env, value) {
  await ensureBootstrapMeta(env);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO prompt_queue_bootstrap_meta (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`
  )
    .bind(BOOTSTRAP_KEY, JSON.stringify(value), now)
    .run();
}

/**
 * Update committed_schedule.events_json snapshots for an event id.
 * @param {{ DB: D1Database }} env
 * @param {string} eventId
 * @param {ReturnType<typeof normalizeWiki>} wiki
 */
export async function patchCommittedEventsWiki(env, eventId, wiki) {
  if (!eventId || !wiki) return 0;
  const res = await env.DB.prepare(
    `SELECT puzzle_number, events_json FROM committed_schedule
     WHERE event_ids_json LIKE ?`
  )
    .bind(`%${eventId}%`)
    .all();
  let patched = 0;
  for (const row of res?.results || []) {
    let events;
    try {
      events = JSON.parse(String(row.events_json || "[]"));
    } catch {
      continue;
    }
    if (!Array.isArray(events)) continue;
    let changed = false;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev || typeof ev !== "object") continue;
      if (String(ev.id || "") !== eventId) continue;
      applyWikiToPlayableEvent(/** @type {Record<string, unknown>} */ (ev), wiki);
      changed = true;
    }
    if (!changed) continue;
    await env.DB.prepare(
      `UPDATE committed_schedule
       SET events_json = ?, updated_at = ?
       WHERE puzzle_number = ?`
    )
      .bind(JSON.stringify(events), new Date().toISOString(), row.puzzle_number)
      .run();
    patched += 1;
  }
  return patched;
}

/**
 * Persist wiki onto card + bank payloads and any committed day snapshots.
 * Preserves an existing selectedIndex when the same article/images are kept.
 * @param {{ DB: D1Database }} env
 * @param {string} eventId
 * @param {ReturnType<typeof normalizeWiki>} wiki
 * @param {{ preserveSelection?: boolean }} [opts]
 */
export async function persistWikiForEvent(env, eventId, wiki, opts = {}) {
  const now = new Date().toISOString();
  const status = wiki?.status === "ok" || wiki?.articleUrl ? "ok" : "failed";

  const card = await env.DB.prepare(
    `SELECT payload_json, wiki_status FROM prompt_queue_cards WHERE event_id = ?`
  )
    .bind(eventId)
    .first();
  if (card) {
    const prev = wikiFromPayload(card.payload_json);
    let next = wiki;
    if (
      opts.preserveSelection !== false &&
      prev &&
      next &&
      prev.articleUrl === next.articleUrl &&
      Number.isFinite(prev.selectedIndex)
    ) {
      next = { ...next, selectedIndex: prev.selectedIndex };
      if (next.images?.length) {
        next.selectedIndex = Math.min(
          next.selectedIndex,
          next.images.length - 1
        );
      }
    }
    const payload = mergeWikiIntoPayload(card.payload_json, next);
    try {
      await env.DB.prepare(
        `UPDATE prompt_queue_cards
         SET payload_json = ?, wiki_status = ?, updated_at = ?
         WHERE event_id = ?`
      )
        .bind(JSON.stringify(payload).slice(0, 100_000), status, now, eventId)
        .run();
    } catch (err) {
      if (!/no such column/i.test(String(err?.message || err))) throw err;
      await env.DB.prepare(
        `UPDATE prompt_queue_cards SET payload_json = ?, updated_at = ? WHERE event_id = ?`
      )
        .bind(JSON.stringify(payload).slice(0, 100_000), now, eventId)
        .run();
    }
  }

  const bank = await env.DB.prepare(
    `SELECT payload_json FROM event_bank WHERE event_id = ?`
  )
    .bind(eventId)
    .first();
  if (bank) {
    const prev = wikiFromPayload(bank.payload_json);
    let next = wiki;
    if (
      opts.preserveSelection !== false &&
      prev &&
      next &&
      prev.articleUrl === next.articleUrl &&
      Number.isFinite(prev.selectedIndex)
    ) {
      next = { ...next, selectedIndex: prev.selectedIndex };
      if (next.images?.length) {
        next.selectedIndex = Math.min(
          next.selectedIndex,
          next.images.length - 1
        );
      }
    }
    const payload = mergeWikiIntoPayload(bank.payload_json, next);
    try {
      await env.DB.prepare(
        `UPDATE event_bank
         SET payload_json = ?, wiki_status = ?, updated_at = ?
         WHERE event_id = ?`
      )
        .bind(JSON.stringify(payload).slice(0, 100_000), status, now, eventId)
        .run();
    } catch (err) {
      if (!/no such column/i.test(String(err?.message || err))) throw err;
      await env.DB.prepare(
        `UPDATE event_bank SET payload_json = ?, updated_at = ? WHERE event_id = ?`
      )
        .bind(JSON.stringify(payload).slice(0, 100_000), now, eventId)
        .run();
    }
  }

  await patchCommittedEventsWiki(env, eventId, wiki);
  return wiki;
}

/**
 * Set the selected candidate image without touching review decisions.
 * @param {{ DB: D1Database }} env
 * @param {string} eventId
 * @param {number} selectedIndex
 */
export async function selectWikiImage(env, eventId, selectedIndex) {
  const card = await env.DB.prepare(
    `SELECT payload_json FROM prompt_queue_cards WHERE event_id = ?`
  )
    .bind(eventId)
    .first();
  const bank = await env.DB.prepare(
    `SELECT payload_json FROM event_bank WHERE event_id = ?`
  )
    .bind(eventId)
    .first();
  const wiki =
    wikiFromPayload(card?.payload_json) || wikiFromPayload(bank?.payload_json);
  if (!wiki || !wiki.images?.length) {
    return { ok: false, error: "wiki_not_ready" };
  }
  const idx = Math.max(
    0,
    Math.min(wiki.images.length - 1, Math.round(Number(selectedIndex) || 0))
  );
  const next = { ...wiki, selectedIndex: idx };
  await persistWikiForEvent(env, eventId, next, { preserveSelection: false });
  return { ok: true, wiki: next };
}

/**
 * Resolve Wikipedia media for one subject and store it.
 * @param {{ DB: D1Database }} env
 * @param {{ id: string, title: string, prompt?: string }} subject
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 */
export async function resolveAndStoreWiki(env, subject, opts = {}) {
  const eventId = String(subject.id || "").trim();
  if (!eventId) return null;
  let resolved;
  try {
    resolved = await resolveWikiMedia(
      { title: subject.title, prompt: subject.prompt || "" },
      { fetchImpl: opts.fetchImpl }
    );
  } catch (err) {
    const failed = {
      articleTitle: "",
      articleUrl: "",
      images: [],
      selectedIndex: 0,
      resolvedAt: new Date().toISOString(),
      status: "failed",
      error: String(err?.message || err).slice(0, 200),
    };
    await persistWikiForEvent(env, eventId, failed, {
      preserveSelection: false,
    });
    return failed;
  }
  const wiki = resolved
    ? {
        articleTitle: resolved.articleTitle,
        articleUrl: resolved.articleUrl,
        images: resolved.images || [],
        selectedIndex: 0,
        resolvedAt: new Date().toISOString(),
        status: "ok",
      }
    : {
        articleTitle: "",
        articleUrl: "",
        images: [],
        selectedIndex: 0,
        resolvedAt: new Date().toISOString(),
        status: "failed",
      };
  await persistWikiForEvent(env, eventId, wiki);
  return wiki;
}

/**
 * @param {{ DB: D1Database }} env
 * @param {number} [limit]
 */
async function listPendingWikiCards(env, limit = BACKFILL_BATCH) {
  await ensureWikiMediaSchema(env);
  try {
    const res = await env.DB.prepare(
      `SELECT event_id, title, prompt, payload_json, wiki_status
       FROM prompt_queue_cards
       WHERE wiki_status IS NULL OR wiki_status = '' OR wiki_status = 'pending'
       ORDER BY created_at ASC
       LIMIT ?`
    )
      .bind(limit)
      .all();
    return res?.results || [];
  } catch (err) {
    if (!/no such column/i.test(String(err?.message || err))) throw err;
    const res = await env.DB.prepare(
      `SELECT event_id, title, prompt, payload_json
       FROM prompt_queue_cards
       ORDER BY created_at ASC
       LIMIT 40`
    ).all();
    return (res?.results || [])
      .filter((row) => !wikiFromPayload(row.payload_json))
      .slice(0, limit);
  }
}

/**
 * Also backfill bank-only rows (gold / committed) that never got a card wiki.
 * @param {{ DB: D1Database }} env
 * @param {number} [limit]
 */
async function listPendingWikiBank(env, limit = BACKFILL_BATCH) {
  await ensureWikiMediaSchema(env);
  try {
    const res = await env.DB.prepare(
      `SELECT event_id, title, prompt, payload_json, wiki_status
       FROM event_bank
       WHERE wiki_status IS NULL OR wiki_status = '' OR wiki_status = 'pending'
       ORDER BY approved_at ASC
       LIMIT ?`
    )
      .bind(limit)
      .all();
    return res?.results || [];
  } catch (err) {
    if (!/no such column/i.test(String(err?.message || err))) throw err;
    return [];
  }
}

/**
 * Idempotent background tick: resolve a few missing wiki rows, then stop.
 * Safe to call on every GET; warm loads exit cheaply once meta says done.
 * @param {{ DB: D1Database }} env
 * @param {{ fetchImpl?: typeof fetch, force?: boolean, limit?: number }} [opts]
 */
export async function runWikiMediaBackfillTick(env, opts = {}) {
  await ensureWikiMediaSchema(env);
  if (!opts.force && (await peekWikiBackfillDone(env))) {
    return { skipped: true, resolved: 0, pending: 0 };
  }

  const limit = Math.max(1, Math.min(5, Number(opts.limit) || BACKFILL_BATCH));
  let pending = await listPendingWikiCards(env, limit);
  if (!pending.length) {
    pending = await listPendingWikiBank(env, limit);
  }

  if (!pending.length) {
    await writeBackfillMeta(env, {
      done: true,
      finishedAt: new Date().toISOString(),
    });
    return { skipped: false, resolved: 0, pending: 0, done: true };
  }

  // Clear done flag while work remains (e.g. new ingest arrived).
  await writeBackfillMeta(env, {
    done: false,
    lastTickAt: new Date().toISOString(),
  });

  let resolved = 0;
  for (const row of pending) {
    const eventId = String(row.event_id || "");
    if (!eventId) continue;
    if (wikiFromPayload(row.payload_json)?.status === "ok") {
      // Column lag — just mark status.
      await persistWikiForEvent(
        env,
        eventId,
        wikiFromPayload(row.payload_json),
        { preserveSelection: true }
      );
      resolved += 1;
      continue;
    }
    await resolveAndStoreWiki(
      env,
      {
        id: eventId,
        title: String(row.title || eventId),
        prompt: String(row.prompt || ""),
      },
      { fetchImpl: opts.fetchImpl }
    );
    resolved += 1;
  }

  const stillCards = await listPendingWikiCards(env, 1);
  const stillBank = stillCards.length
    ? []
    : await listPendingWikiBank(env, 1);
  const pendingLeft = stillCards.length + stillBank.length;
  if (!pendingLeft) {
    await writeBackfillMeta(env, {
      done: true,
      finishedAt: new Date().toISOString(),
    });
  }

  return {
    skipped: false,
    resolved,
    pending: pendingLeft,
    done: pendingLeft === 0,
  };
}

/**
 * Mark new/updated cards as needing wiki so backfill picks them up.
 * @param {{ DB: D1Database }} env
 * @param {string[]} eventIds
 */
export async function markWikiPending(env, eventIds) {
  await ensureWikiMediaSchema(env);
  const now = new Date().toISOString();
  for (const id of eventIds) {
    const eventId = String(id || "").trim();
    if (!eventId) continue;
    try {
      await env.DB.prepare(
        `UPDATE prompt_queue_cards SET wiki_status = 'pending', updated_at = ?
         WHERE event_id = ? AND (wiki_status IS NULL OR wiki_status = '' OR wiki_status = 'pending' OR wiki_status = 'failed')`
      )
        .bind(now, eventId)
        .run();
    } catch (err) {
      if (!/no such column/i.test(String(err?.message || err))) throw err;
    }
  }
  await writeBackfillMeta(env, {
    done: false,
    reopenedAt: now,
    reason: "ingest",
  });
}

/**
 * Ensure the current review card has wiki media (one card, sync).
 * @param {{ DB: D1Database }} env
 * @param {{ id?: string, event_id?: string, event?: string, title?: string, prompt?: string, wiki?: unknown, payload_json?: unknown }} card
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 */
export async function ensureCardWiki(env, card, opts = {}) {
  if (!card) return null;
  const existing =
    normalizeWiki(card.wiki) || wikiFromPayload(card.payload_json);
  if (existing && (existing.status === "ok" || existing.status === "failed")) {
    return existing;
  }
  const eventId = String(card.id || card.event_id || "").trim();
  if (!eventId) return null;
  return resolveAndStoreWiki(
    env,
    {
      id: eventId,
      title: String(card.event || card.title || eventId),
      prompt: String(card.prompt || ""),
    },
    opts
  );
}
