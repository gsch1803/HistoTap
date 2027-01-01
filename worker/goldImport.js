/**
 * Idempotent gold → event_bank import. Never mutates existing bank rows.
 * Gold cards land as approved with empty difficulties (needs difficulty).
 */

import {
  displayTitle,
  normalizedEventKey,
  normalizeTitle,
  queueEraFromDateLabel,
  isQueueEra,
} from "./eventNormalize.js";
import { scoreNearDuplicate } from "./nearDuplicate.js";

export const GOLD_SOURCE = "gold";
export const GOLD_BATCH_ID = "gold-molds";
export const NEEDS_DIFFICULTY = "needs_difficulty";
export const NEEDS_ANECDOTE = "needs_anecdote";

/**
 * True when any reveal/anecdote field has non-empty text.
 * @param {Record<string, unknown>} row
 */
export function hasRevealText(row) {
  return Boolean(
    String(row?.traditional_anecdote || "").trim() ||
      String(row?.modern_significance || "").trim() ||
      String(row?.anecdote_text || "").trim()
  );
}

/**
 * Parse gold-prompts.md + gold-anecdotes.md (+ optional dates map).
 * @param {string} promptsMd
 * @param {string} anecdotesMd
 * @param {Record<string, string>} [datesById]
 */
export function parseGoldCatalog(promptsMd, anecdotesMd, datesById = {}) {
  /** @type {Map<string, { id: string, prompt: string, title: string }>} */
  const prompts = new Map();

  // Locked few-shots without backticks.
  const lockedPairs = [
    [
      "locked_chickens",
      "When were chickens first domesticated, from wild red junglefowl in Southeast Asia?",
    ],
    [
      "locked_oldest_photograph",
      "When was the oldest surviving photograph taken, the image that marks the birth of photography?",
    ],
  ];
  for (const [id, prompt] of lockedPairs) {
    if (String(promptsMd).includes(prompt)) {
      prompts.set(id, {
        id,
        prompt,
        title: displayTitle({ id, prompt }),
      });
    }
  }

  const idPromptRe =
    /`([a-z0-9_]+)`\s*\|\s*(When [^?\n]+\?)/gi;
  let m;
  while ((m = idPromptRe.exec(String(promptsMd || "")))) {
    const id = m[1];
    const prompt = m[2].trim();
    prompts.set(id, {
      id,
      prompt,
      title: displayTitle({ id, prompt }),
    });
  }

  /** @type {Map<string, { traditional: string, significance: string }>} */
  const reveals = new Map();
  const blocks = String(anecdotesMd || "").split(/^#{2,4}\s+/m);
  for (const block of blocks) {
    const idMatch = block.match(/^`([a-z0-9_]+)`/);
    if (!idMatch) continue;
    const id = idMatch[1];
    const traditional = extractLabeledText(block, [
      "Gold traditional anecdote",
      "Gold anecdote",
    ]);
    const significance = extractLabeledText(block, ["Gold significance"]);
    if (traditional || significance) {
      reveals.set(id, { traditional, significance });
    }
  }

  /** @type {Array<Record<string, unknown>>} */
  const entries = [];
  for (const [id, p] of prompts) {
    const reveal = reveals.get(id) || { traditional: "", significance: "" };
    const date =
      String(datesById[id] || "").trim() ||
      extractDateFromText(reveal.traditional) ||
      extractDateFromText(reveal.significance) ||
      "";
    const eraInfo = date
      ? queueEraFromDateLabel(date)
      : { era: null, uncertain: true, yearsAgo: null };
    const anecdotePick = reveal.traditional
      ? "anecdote"
      : reveal.significance
        ? "significance"
        : "anecdote";
    const anecdoteText =
      anecdotePick === "significance"
        ? reveal.significance
        : reveal.traditional || reveal.significance;
    entries.push({
      id: `gold_${id}`,
      moldId: id,
      title: p.title,
      prompt: p.prompt,
      date_label: date,
      era: eraInfo.era,
      eraUncertain: Boolean(eraInfo.uncertain || !eraInfo.era),
      traditional_anecdote: reveal.traditional,
      modern_significance: reveal.significance,
      anecdote_pick: anecdotePick,
      anecdote_text: anecdoteText || "",
      source: GOLD_SOURCE,
      needs_difficulty: true,
      difficulties: [],
      difficulty: "",
      normalized_key: normalizedEventKey(p.title, date),
    });
  }
  return entries;
}

/**
 * @param {string} block
 * @param {string[]} labels
 */
function extractLabeledText(block, labels) {
  for (const label of labels) {
    const re = new RegExp(
      `\\*\\*${escapeRegExp(label)}\\*\\*[^=\\n]*:\\s*\\n+([\\s\\S]*?)(?=\\n\\*\\*|\\nTraditional anecdote:|\\nSignificance:|\\nCard preference|\\n####|\\n###|\\n##|$)`,
      "i"
    );
    const m = block.match(re);
    if (m) {
      return m[1]
        .trim()
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
  }
  return "";
}

/** @param {string} s */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Best-effort date scrape from anecdote prose.
 * @param {string} text
 */
function extractDateFromText(text) {
  const s = String(text || "");
  let m = s.match(/\b((?:1[0-9]{3}|20[0-2][0-9]))\b/);
  if (m) return m[1];
  m = s.match(/\b(\d{1,4})\s*(BCE|BC)\b/i);
  if (m) return `${m[1]} BCE`;
  m = s.match(/\b(\d{1,4})\s*(CE|AD)\b/i);
  if (m) return `${m[1]} CE`;
  m = s.match(/~\s*([\d.]+)\s*million\s*years?\s*ago/i);
  if (m) return `~${m[1]} million years ago`;
  m = s.match(/~\s*([\d.]+)\s*billion\s*years?\s*ago/i);
  if (m) return `~${m[1]} billion years ago`;
  return "";
}

/**
 * Exact duplicate if same normalized key, or same mold/event id.
 * Near-match: high title-token overlap with parseable dates close, or same title different date.
 * @param {Record<string, unknown>} gold
 * @param {Array<Record<string, unknown>>} existing
 */
export function classifyGoldAgainstExisting(gold, existing) {
  const gKey = String(gold.normalized_key || "");
  const gTitle = normalizeTitle(String(gold.title || ""));
  const gId = String(gold.moldId || gold.id || "");

  for (const row of existing || []) {
    const id = String(row.id || row.event_id || "");
    const title = displayTitle(row);
    const date = String(row.date || row.date_label || "");
    const key = String(row.normalized_key || normalizedEventKey(title, date));
    if (
      id === gId ||
      id === `gold_${gId}` ||
      id === String(gold.id || "") ||
      (gKey && key === gKey)
    ) {
      return {
        kind: "duplicate",
        matchedId: id,
        matchedTitle: title,
        reason: "exact normalized key or id",
      };
    }
    const sameTitle = gTitle && gTitle === normalizeTitle(title);
    if (sameTitle) {
      return {
        kind: "near",
        matchedId: id,
        matchedTitle: title,
        reason: "same normalized title",
      };
    }
    // Reuse ingest near-dup signals (token + proper noun + date) so template
    // phrasing like "first domesticated … Fertile Crescent" does not collide.
    const score = scoreNearDuplicate(
      {
        id: String(gold.id || gold.moldId || ""),
        title: String(gold.title || ""),
        prompt: String(gold.prompt || ""),
        date: String(gold.date_label || ""),
      },
      {
        id,
        title,
        prompt: String(row.prompt || row.event || ""),
        date,
        status: String(row.status || ""),
      }
    );
    if (score.isNear) {
      return {
        kind: "near",
        matchedId: id,
        matchedTitle: title,
        reason: score.reason,
      };
    }
  }
  return { kind: "new" };
}

/** @type {WeakMap<object, Promise<void>>} */
const goldDeclinedSchemaByDb = new WeakMap();

/**
 * Ensure schema columns/tables for gold + declined + near-dup flags.
 * Cached per isolate+DB so warm prompt-queue loads do not re-run CREATE/ALTER
 * on every listGold / listNeedsAnecdote / peek call.
 * @param {{ DB: D1Database }} env
 */
export async function ensureGoldDeclinedSchema(env) {
  let ready = goldDeclinedSchemaByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS declined_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  date_label TEXT,
  era TEXT,
  normalized_key TEXT NOT NULL,
  feedback TEXT,
  payload_json TEXT,
  declined_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_declined_events_key ON declined_events (normalized_key)`
        ),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS gold_import_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  imported_at TEXT NOT NULL,
  report_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS ingest_near_duplicates (
  id TEXT PRIMARY KEY,
  batch_id TEXT,
  title TEXT NOT NULL,
  date_label TEXT,
  era TEXT,
  prompt TEXT,
  normalized_key TEXT NOT NULL,
  matched_id TEXT,
  matched_title TEXT,
  matched_status TEXT,
  reason TEXT NOT NULL,
  payload_json TEXT,
  status TEXT NOT NULL DEFAULT 'held',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_ingest_near_duplicates_status ON ingest_near_duplicates (status, created_at)`
        ),
      ]);
      for (const sql of [
        `ALTER TABLE event_bank ADD COLUMN source TEXT NOT NULL DEFAULT 'queue'`,
        `ALTER TABLE event_bank ADD COLUMN needs_difficulty INTEGER NOT NULL DEFAULT 0`,
        `ALTER TABLE event_bank ADD COLUMN needs_anecdote INTEGER NOT NULL DEFAULT 0`,
        `ALTER TABLE event_bank ADD COLUMN normalized_key TEXT`,
        `ALTER TABLE event_bank ADD COLUMN traditional_anecdote TEXT`,
        `ALTER TABLE event_bank ADD COLUMN modern_significance TEXT`,
      ]) {
        try {
          await env.DB.prepare(sql).run();
        } catch (err) {
          const msg = String(err?.message || err);
          if (!/duplicate column name/i.test(msg)) throw err;
        }
      }
    })().catch((err) => {
      goldDeclinedSchemaByDb.delete(env.DB);
      throw err;
    });
    goldDeclinedSchemaByDb.set(env.DB, ready);
  }
  await ready;
}

/**
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} [request]
 * @param {{
 *   catalog?: Array<Record<string, unknown>>,
 *   existingRows?: Array<Record<string, unknown>>,
 *   force?: boolean,
 * }} [opts]
 */
/**
 * Cheap check — one row read. Call this before loading schedule/events for matching.
 * @param {{ DB: D1Database }} env
 */
export async function peekGoldImportMeta(env) {
  await ensureGoldDeclinedSchema(env);
  const prior = await env.DB.prepare(
    `SELECT imported_at, report_json FROM gold_import_meta WHERE id = 1`
  ).first();
  if (!prior?.imported_at) return null;
  return {
    ran: false,
    reason: "already_imported",
    report: safeJson(prior.report_json),
    importedAt: String(prior.imported_at),
  };
}

export async function ensureGoldBankImport(env, request, opts = {}) {
  await ensureGoldDeclinedSchema(env);
  if (!opts.force) {
    const prior = await peekGoldImportMeta(env);
    if (prior) return prior;
  }

  const catalog =
    opts.catalog || (await loadGoldCatalogFromAssets(env, request));
  if (!catalog.length) {
    const report = {
      imported: 0,
      skippedDuplicates: 0,
      nearMatches: [],
      uncertainEras: [],
      message: "No gold catalog entries found",
    };
    await writeGoldReport(env, report);
    return { ran: true, reason: "empty_catalog", report };
  }

  const existing = opts.existingRows || (await listExistingForGoldMatch(env));
  /** @type {string[]} */
  const imported = [];
  /** @type {Array<{ id: string, matchedId: string, reason: string }>} */
  const skippedDuplicates = [];
  /** @type {Array<{ id: string, matchedId: string, matchedTitle: string, reason: string }>} */
  const nearMatches = [];
  /** @type {string[]} */
  const uncertainEras = [];
  const now = new Date().toISOString();

  for (const entry of catalog) {
    if (entry.eraUncertain || !isQueueEra(String(entry.era || ""))) {
      uncertainEras.push(String(entry.moldId || entry.id));
    }
    const era = isQueueEra(String(entry.era || ""))
      ? String(entry.era)
      : "more_recent";
    const classification = classifyGoldAgainstExisting(entry, existing);
    if (classification.kind === "duplicate") {
      skippedDuplicates.push({
        id: String(entry.moldId || entry.id),
        matchedId: classification.matchedId,
        reason: classification.reason,
      });
      continue;
    }
    if (classification.kind === "near") {
      nearMatches.push({
        id: String(entry.moldId || entry.id),
        matchedId: classification.matchedId,
        matchedTitle: classification.matchedTitle,
        reason: classification.reason,
      });
      continue;
    }

    const eventId = String(entry.id);
    const payload = {
      source: GOLD_SOURCE,
      moldId: entry.moldId,
      traditional_anecdote: entry.traditional_anecdote,
      modern_significance: entry.modern_significance,
      card: {
        date: entry.date_label,
        era,
        traditional_anecdote: entry.traditional_anecdote,
        modern_significance: entry.modern_significance,
      },
    };
    const traditional = String(entry.traditional_anecdote || "").slice(0, 8000);
    const modern = String(entry.modern_significance || "").slice(0, 8000);
    const anecdoteText = String(entry.anecdote_text || "").slice(0, 8000);
    const needsAnecdote = hasRevealText({
      traditional_anecdote: traditional,
      modern_significance: modern,
      anecdote_text: anecdoteText,
    })
      ? 0
      : 1;
    try {
      const res = await env.DB.prepare(
        `INSERT INTO event_bank (
          event_id, batch_id, era, title, prompt, anecdote_pick, anecdote_text,
          difficulty, difficulties_json, feedback, theme, date_label, payload_json,
          approved_at, updated_at, source, needs_difficulty, needs_anecdote,
          normalized_key, traditional_anecdote, modern_significance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '[]', '', 'culture', ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
      )
        .bind(
          eventId,
          GOLD_BATCH_ID,
          era,
          String(entry.title || "").slice(0, 300),
          String(entry.prompt || "").slice(0, 2000),
          String(entry.anecdote_pick || "anecdote"),
          anecdoteText,
          String(entry.date_label || "").slice(0, 120),
          JSON.stringify(payload).slice(0, 100_000),
          now,
          now,
          GOLD_SOURCE,
          needsAnecdote,
          String(entry.normalized_key || ""),
          traditional,
          modern
        )
        .run();
      // D1 may not throw on conflict depending on driver; check changes.
      if (res?.meta?.changes === 0) {
        skippedDuplicates.push({
          id: String(entry.moldId || entry.id),
          matchedId: eventId,
          reason: "event_id already present",
        });
        continue;
      }
      imported.push(eventId);
      existing.push({
        id: eventId,
        event_id: eventId,
        title: entry.title,
        date_label: entry.date_label,
        prompt: entry.prompt,
        normalized_key: entry.normalized_key,
        status: "bank",
      });
    } catch (err) {
      const msg = String(err?.message || err);
      if (/UNIQUE|primary key|constraint/i.test(msg)) {
        skippedDuplicates.push({
          id: String(entry.moldId || entry.id),
          matchedId: eventId,
          reason: "event_id already present",
        });
        continue;
      }
      throw err;
    }
  }

  const report = {
    imported: imported.length,
    importedIds: imported,
    skippedDuplicates: skippedDuplicates.length,
    skippedDuplicateDetails: skippedDuplicates,
    nearMatches,
    nearMatchCount: nearMatches.length,
    uncertainEras,
    catalogSize: catalog.length,
  };
  await writeGoldReport(env, report);
  return { ran: true, reason: "imported", report };
}

/**
 * @param {{ DB: D1Database }} env
 * @param {object} report
 */
async function writeGoldReport(env, report) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO gold_import_meta (id, imported_at, report_json, updated_at)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       report_json = excluded.report_json,
       updated_at = excluded.updated_at`
  )
    .bind(now, JSON.stringify(report), now)
    .run();
}

/** @param {unknown} raw */
function safeJson(raw) {
  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw || {};
  } catch {
    return {};
  }
}

/**
 * @param {{ DB: D1Database, ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request} [request]
 */
async function loadGoldCatalogFromAssets(env, request) {
  const prompts = await fetchAssetText(
    env,
    request,
    "/data/gold/gold-prompts.md"
  );
  const anecdotes = await fetchAssetText(
    env,
    request,
    "/data/gold/gold-anecdotes.md"
  );
  const datesRaw = await fetchAssetText(
    env,
    request,
    "/data/gold/gold-dates.json"
  );
  let dates = {};
  try {
    const parsed = JSON.parse(datesRaw || "{}");
    dates = parsed.dates || parsed || {};
  } catch {
    dates = {};
  }
  if (!prompts) return [];
  return parseGoldCatalog(prompts, anecdotes || "", dates);
}

/**
 * @param {{ ASSETS?: { fetch: typeof fetch } }} env
 * @param {Request | undefined} request
 * @param {string} pathname
 */
async function fetchAssetText(env, request, pathname) {
  try {
    let res = null;
    if (env.ASSETS?.fetch) {
      res = await env.ASSETS.fetch(
        new Request(`https://assets.local${pathname}`)
      );
    } else if (request) {
      const origin = new URL(request.url).origin;
      res = await fetch(new URL(pathname, origin).toString());
    }
    if (!res?.ok) return "";
    return await res.text();
  } catch {
    return "";
  }
}

/**
 * Build match corpus: bank + committed event titles + static schedule events
 * are passed in by caller when available; here we load bank + declined + cards.
 * @param {{ DB: D1Database }} env
 */
async function listExistingForGoldMatch(env) {
  /** @type {Array<Record<string, unknown>>} */
  const out = [];
  const bank = await env.DB.prepare(
    `SELECT event_id, title, prompt, date_label, era, normalized_key, source
     FROM event_bank`
  ).all();
  for (const row of bank?.results || []) {
    out.push({
      id: row.event_id,
      event_id: row.event_id,
      title: row.title,
      prompt: row.prompt,
      date_label: row.date_label,
      era: row.era,
      normalized_key:
        row.normalized_key ||
        normalizedEventKey(String(row.title || ""), String(row.date_label || "")),
      status: "bank",
    });
  }
  const cards = await env.DB.prepare(
    `SELECT event_id, title, prompt, date_label, era, status
     FROM prompt_queue_cards
     WHERE status IN ('unreviewed','rework','approved')`
  ).all();
  for (const row of cards?.results || []) {
    out.push({
      id: row.event_id,
      title: row.title,
      prompt: row.prompt,
      date_label: row.date_label,
      era: row.era,
      normalized_key: normalizedEventKey(
        String(row.title || ""),
        String(row.date_label || "")
      ),
      status: row.status,
    });
  }
  try {
    const declined = await env.DB.prepare(
      `SELECT id, title, date_label, era, normalized_key FROM declined_events`
    ).all();
    for (const row of declined?.results || []) {
      out.push({
        id: row.id,
        title: row.title,
        date_label: row.date_label,
        era: row.era,
        normalized_key: row.normalized_key,
        status: "declined",
      });
    }
  } catch {
    /* table may not exist yet in older test stubs */
  }
  return out;
}

/**
 * Pull theme + reveal fallbacks from payload_json.
 * @param {Record<string, unknown>} row
 */
function enrichFromPayload(row) {
  let theme = String(row.theme || "");
  let modern = String(row.modern_significance || "");
  let traditional = String(row.traditional_anecdote || "");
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
      if (!modern) modern = String(p.modern_significance || "");
      if (!traditional) traditional = String(p.traditional_anecdote || "");
      const nested =
        p.card && typeof p.card === "object" && !Array.isArray(p.card)
          ? /** @type {Record<string, unknown>} */ (p.card)
          : null;
      if (!theme) theme = String(p.theme || nested?.theme || "");
      if (!modern && nested) modern = String(nested.modern_significance || "");
      if (!traditional && nested) {
        traditional = String(nested.traditional_anecdote || "");
      }
    }
  } catch {
    /* ignore bad payload */
  }
  return { theme, modern, traditional };
}

/**
 * Shape a gold bank row as a normal queue card for the main review flow.
 * @param {Record<string, unknown>} row
 */
export function goldNeedsRowToCard(row) {
  const { theme, modern, traditional } = enrichFromPayload(row);
  const id = String(row.event_id || row.id || "");
  const anecdotePick = String(row.anecdote_pick || "anecdote").toLowerCase();
  return {
    id,
    event_id: id,
    event: String(row.title || ""),
    title: String(row.title || ""),
    date: String(row.date_label || row.date || ""),
    date_label: String(row.date_label || row.date || ""),
    era: String(row.era || ""),
    theme,
    prompt: String(row.prompt || ""),
    modern_significance: modern,
    traditional_anecdote: traditional,
    anecdote_pick:
      anecdotePick === "significance" ? "significance" : "anecdote",
    anecdote_text: String(row.anecdote_text || ""),
    source: String(row.source || GOLD_SOURCE),
    needs_difficulty: true,
    goldCleanup: true,
    difficulties: [],
    status: "approved",
  };
}

/**
 * Parse difficulties from a bank row (preserves Garrett's ratings).
 * @param {Record<string, unknown>} row
 * @returns {string[]}
 */
function difficultiesFromBankRow(row) {
  try {
    const raw = row.difficulties_json;
    if (typeof raw === "string" && raw.trim()) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((d) => String(d).toLowerCase()).filter(Boolean);
      }
    }
  } catch {
    /* ignore */
  }
  const single = String(row.difficulty || "")
    .trim()
    .toLowerCase();
  return single ? [single] : [];
}

/**
 * Bank rows that still need a difficulty assignment (gold) AND already have
 * reveal text. Empty-reveal gold is on the needs_anecdote line instead.
 * @param {{ DB: D1Database }} env
 */
export async function listGoldNeedsDifficulty(env) {
  await ensureGoldDeclinedSchema(env);
  const res = await env.DB.prepare(
    `SELECT event_id, era, title, prompt, anecdote_pick, anecdote_text,
            difficulty, difficulties_json, date_label, payload_json, theme,
            traditional_anecdote, modern_significance, source, needs_difficulty,
            needs_anecdote, normalized_key, approved_at, updated_at
     FROM event_bank
     WHERE (needs_anecdote IS NULL OR needs_anecdote = 0)
       AND (
         needs_difficulty = 1
         OR (source = 'gold' AND (difficulties_json IS NULL OR difficulties_json = '' OR difficulties_json = '[]'))
       )
     ORDER BY approved_at ASC`
  ).all();
  return (res?.results || [])
    .map((row) => goldNeedsRowToCard(/** @type {Record<string, unknown>} */ (row)))
    .filter((card) =>
      hasRevealText({
        traditional_anecdote: card.traditional_anecdote,
        modern_significance: card.modern_significance,
        anecdote_text: card.anecdote_text,
      })
    );
}

/**
 * Shape a needs-anecdote bank row for the generate contract.
 * @param {Record<string, unknown>} row
 */
export function needsAnecdoteRowToCard(row) {
  const { theme, modern, traditional } = enrichFromPayload(row);
  const id = String(row.event_id || row.id || "");
  const difficulties = difficultiesFromBankRow(row);
  return {
    id,
    event_id: id,
    event: String(row.title || ""),
    title: String(row.title || ""),
    date: String(row.date_label || row.date || ""),
    date_label: String(row.date_label || row.date || ""),
    era: String(row.era || ""),
    theme,
    prompt: String(row.prompt || ""),
    modern_significance: modern,
    traditional_anecdote: traditional,
    difficulties,
    source: String(row.source || GOLD_SOURCE),
    needs_anecdote: true,
    status: "needs_anecdote",
  };
}

/**
 * Bank rows flagged needs_anecdote (awaiting generator-written reveals).
 * @param {{ DB: D1Database }} env
 */
export async function listNeedsAnecdote(env) {
  await ensureGoldDeclinedSchema(env);
  const res = await env.DB.prepare(
    `SELECT event_id, era, title, prompt, anecdote_pick, anecdote_text,
            difficulty, difficulties_json, date_label, payload_json, theme,
            traditional_anecdote, modern_significance, source, needs_difficulty,
            needs_anecdote, normalized_key, approved_at, updated_at
     FROM event_bank
     WHERE needs_anecdote = 1
     ORDER BY approved_at ASC`
  ).all();
  return (res?.results || []).map((row) =>
    needsAnecdoteRowToCard(/** @type {Record<string, unknown>} */ (row))
  );
}

/** Bootstrap meta key — warm GET loads skip the N+1 anecdote self-heal. */
export const NEEDS_ANECDOTE_SEED_META_KEY = "needs_anecdote_seeded";

/**
 * @param {{ DB: D1Database }} env
 */
async function ensureBootstrapMetaTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS prompt_queue_bootstrap_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`
  ).run();
}

/**
 * Cheap one-row peek: true when the empty-reveal → needs_anecdote self-heal
 * (plus its uncommit pass) has already completed.
 * @param {{ DB: D1Database }} env
 */
export async function peekNeedsAnecdoteSeedDone(env) {
  await ensureGoldDeclinedSchema(env);
  await ensureBootstrapMetaTable(env);
  const prior = await env.DB.prepare(
    `SELECT value FROM prompt_queue_bootstrap_meta WHERE key = ?`
  )
    .bind(NEEDS_ANECDOTE_SEED_META_KEY)
    .first();
  return Boolean(prior?.value);
}

/**
 * @param {{ DB: D1Database }} env
 * @param {object} report
 */
async function writeNeedsAnecdoteSeedMeta(env, report) {
  await ensureBootstrapMetaTable(env);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO prompt_queue_bootstrap_meta (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(NEEDS_ANECDOTE_SEED_META_KEY, JSON.stringify(report), now)
    .run();
}

/**
 * Flag gold bank rows with empty reveal text as needs_anecdote (additive).
 * Upserts a prompt_queue_cards row with status needs_anecdote so the generate
 * line can list them. Never deletes bank or card rows. Idempotent.
 *
 * After the first successful run (seed + caller uncommit), completion is
 * recorded in prompt_queue_bootstrap_meta so warm loads skip the per-row
 * D1 loop entirely.
 * @param {{ DB: D1Database }} env
 * @param {{ now?: string, batchId?: string, force?: boolean }} [opts]
 */
export async function seedNeedsAnecdoteFromEmptyReveals(env, opts = {}) {
  await ensureGoldDeclinedSchema(env);
  await ensureBootstrapMetaTable(env);
  if (!opts.force) {
    const done = await peekNeedsAnecdoteSeedDone(env);
    if (done) {
      return {
        skipped: true,
        moved: 0,
        movedIds: [],
        ratedMoved: 0,
        ratedMovedIds: [],
        uncommitIds: [],
      };
    }
  }

  const now = opts.now || new Date().toISOString();
  const batchId = opts.batchId || GOLD_BATCH_ID;
  // Include already-flagged rows so card upserts stay additive after gold
  // import (which may set needs_anecdote=1 at INSERT time).
  const res = await env.DB.prepare(
    `SELECT event_id, era, title, prompt, anecdote_pick, anecdote_text,
            difficulty, difficulties_json, date_label, payload_json, theme,
            traditional_anecdote, modern_significance, source, needs_difficulty,
            needs_anecdote, batch_id, approved_at, updated_at
     FROM event_bank
     WHERE source = 'gold'`
  ).all();

  /** @type {string[]} */
  const moved = [];
  /** @type {string[]} */
  const ratedMoved = [];
  /** @type {string[]} */
  const uncommitIds = [];
  for (const raw of res?.results || []) {
    const row = /** @type {Record<string, unknown>} */ (raw);
    const enriched = enrichFromPayload(row);
    if (
      hasRevealText({
        traditional_anecdote: enriched.traditional,
        modern_significance: enriched.modern,
        anecdote_text: row.anecdote_text,
      })
    ) {
      continue;
    }
    const eventId = String(row.event_id || "");
    if (!eventId) continue;
    const difficulties = difficultiesFromBankRow(row);
    const rated = difficulties.length > 0;
    const alreadyFlagged = Number(row.needs_anecdote) === 1;
    if (!alreadyFlagged) {
      await env.DB.prepare(
        `UPDATE event_bank SET needs_anecdote = 1, updated_at = ? WHERE event_id = ?`
      )
        .bind(now, eventId)
        .run();
      moved.push(eventId);
      if (rated) ratedMoved.push(eventId);
    }
    uncommitIds.push(eventId);

    const payload = {
      source: GOLD_SOURCE,
      needs_anecdote: true,
      preselectedDifficulties: difficulties,
      traditional_anecdote: enriched.traditional,
      modern_significance: enriched.modern,
      card: {
        era: row.era,
        theme: enriched.theme || row.theme,
        date: row.date_label,
        prompt: row.prompt,
      },
    };
    const existing = await env.DB.prepare(
      `SELECT event_id, status FROM prompt_queue_cards WHERE event_id = ?`
    )
      .bind(eventId)
      .first();
    if (!existing) {
      await env.DB.prepare(
        `INSERT INTO prompt_queue_cards (
          event_id, batch_id, era, title, date_label, theme, prompt,
          modern_significance, traditional_anecdote, status, feedback,
          payload_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'needs_anecdote', '', ?, ?, ?)`
      )
        .bind(
          eventId,
          String(row.batch_id || batchId),
          String(row.era || ""),
          String(row.title || eventId).slice(0, 300),
          String(row.date_label || "").slice(0, 120),
          String(enriched.theme || row.theme || "").slice(0, 200),
          String(row.prompt || "").slice(0, 2000),
          enriched.modern,
          enriched.traditional,
          JSON.stringify(payload).slice(0, 100_000),
          now,
          now
        )
        .run();
    } else if (String(existing.status) !== "needs_anecdote") {
      // Don't clobber unreviewed/rework/scrapped that happen to share an id;
      // only promote approved (or unknown) gold mirrors into the anecdote line.
      if (
        String(existing.status) === "approved" ||
        !String(existing.status || "").trim()
      ) {
        await env.DB.prepare(
          `UPDATE prompt_queue_cards
           SET status = 'needs_anecdote', payload_json = ?, updated_at = ?,
               title = ?, date_label = ?, theme = ?, prompt = ?,
               modern_significance = ?, traditional_anecdote = ?,
               era = ?
           WHERE event_id = ?`
        )
          .bind(
            JSON.stringify(payload).slice(0, 100_000),
            now,
            String(row.title || eventId).slice(0, 300),
            String(row.date_label || "").slice(0, 120),
            String(enriched.theme || row.theme || "").slice(0, 200),
            String(row.prompt || "").slice(0, 2000),
            enriched.modern,
            enriched.traditional,
            String(row.era || ""),
            eventId
          )
          .run();
      }
    }
  }
  return {
    skipped: false,
    moved: moved.length,
    movedIds: moved,
    ratedMoved: ratedMoved.length,
    ratedMovedIds: ratedMoved,
    uncommitIds,
  };
}

/**
 * Mark the anecdote self-heal (seed + uncommit) complete so warm loads skip.
 * Call only after uncommit has finished for this run.
 * @param {{ DB: D1Database }} env
 * @param {{
 *   moved?: number,
 *   ratedMoved?: number,
 *   uncommittedDays?: number[],
 * }} [report]
 */
export async function markNeedsAnecdoteSeedDone(env, report = {}) {
  await writeNeedsAnecdoteSeedMeta(env, {
    moved: Number(report.moved) || 0,
    ratedMoved: Number(report.ratedMoved) || 0,
    uncommittedDays: Array.isArray(report.uncommittedDays)
      ? report.uncommittedDays
      : [],
    completedAt: new Date().toISOString(),
  });
}
