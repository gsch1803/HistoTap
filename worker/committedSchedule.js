/**
 * Commit complete dual-quota bank days (and today-only fallback days) into D1
 * for the live game. Worker-safe. Additive schema only.
 */

import {
  ERA_KEYS,
  DAY_ERA_QUOTA,
  DAY_DIFFICULTY_QUOTA,
  QUEUE_DIFFICULTIES,
  EVENTS_PER_DAY,
  FORECAST_DAYS,
  buildScheduleForecast,
  forecastStartPuzzle,
  puzzleNumberForNow,
  normalizeDifficulties,
  primaryDifficulty,
  selectBestCompleteDay,
  selectPartialDay,
  buildPool,
  orderDaySlotsByDifficultyPattern,
  orderItemsByDifficultyPattern,
} from "./promptQueueCore.js";

const REF_YEAR = 2026;

/** @typedef {'bank' | 'fallback'} CommitSource */

/**
 * Parse a prompt-queue date_label into a game answer { amount, unit }.
 * @param {string} raw
 * @returns {{ amount: number, unit: string } | null}
 */
export function parseDateLabelToAnswer(raw) {
  const s = String(raw || "")
    .trim()
    .replace(/,/g, "")
    .replace(/\s+/g, " ");
  if (!s) return null;

  let m = s.match(/^~?\s*([\d.]+)\s*million\s*years?(?:\s*ago)?$/i);
  if (m) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 0) return { amount, unit: "mya" };
  }
  m = s.match(/^~?\s*([\d.]+)\s*billion\s*years?(?:\s*ago)?$/i);
  if (m) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 0) return { amount, unit: "bya" };
  }
  m = s.match(/^~?\s*([\d.]+)\s*years?\s*ago$/i);
  if (m) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 0) {
      if (amount >= 1000 && amount % 1000 === 0) {
        return { amount: amount / 1000, unit: "kya" };
      }
      return { amount, unit: "ya" };
    }
  }
  m = s.match(/^~?\s*([\d.]+)\s*(BCE|BC)\b/i);
  if (m) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 0) return { amount, unit: "BCE" };
  }
  m = s.match(/^~?\s*([\d.]+)\s*(CE|AD)\b/i);
  if (m) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 0) return { amount, unit: "CE" };
  }
  m = s.match(/^~?\s*(\d{1,4})$/);
  if (m) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 0 && amount <= REF_YEAR + 1) {
      return { amount, unit: "CE" };
    }
  }
  return null;
}

/**
 * @param {{ amount: number, unit: string }} answer
 */
export function gameEraForAnswer(answer) {
  const y = answerToYearsAgoLocal(answer, REF_YEAR);
  const bce = (n) => REF_YEAR + n - 1;
  const ce = (n) => REF_YEAR - n;
  if (y > bce(12000)) return "prehistory";
  if (y > bce(2000)) return "ancient_early";
  if (y > ce(1)) return "ancient_late";
  if (y > ce(1000)) return "postclassical_early";
  return "recent";
}

/** @param {{ amount: number, unit: string }} answer @param {number} presentYear */
function answerToYearsAgoLocal(answer, presentYear) {
  const { amount, unit } = answer;
  switch (unit) {
    case "CE":
      return presentYear - amount;
    case "BCE":
    case "BC":
      return presentYear + amount - 1;
    case "kya":
      return amount * 1e3;
    case "mya":
      return amount * 1e6;
    case "bya":
      return amount * 1e9;
    case "ya":
      return amount;
    default:
      return presentYear;
  }
}

/**
 * @param {Record<string, unknown>} bankRow
 * @param {string} assignedDifficulty
 * @param {{ fromUnreviewed?: boolean }} [opts]
 */
export function bankRowToPlayableEvent(bankRow, assignedDifficulty, opts = {}) {
  const id = String(bankRow.event_id || bankRow.id || "").trim();
  const prompt = String(bankRow.prompt || "").trim();
  const title = String(bankRow.title || bankRow.event || id).trim();
  let anecdoteText = String(bankRow.anecdote_text || "").trim();
  const dateLabel = String(bankRow.date_label || bankRow.date || "").trim();
  let payload = {};
  try {
    if (typeof bankRow.payload_json === "string" && bankRow.payload_json) {
      payload = JSON.parse(bankRow.payload_json);
    }
  } catch {
    payload = {};
  }
  const card =
    payload.card && typeof payload.card === "object"
      ? /** @type {Record<string, unknown>} */ (payload.card)
      : {};

  if (!anecdoteText) {
    const traditional = String(
      bankRow.traditional_anecdote ||
        payload.traditional_anecdote ||
        card.traditional_anecdote ||
        ""
    ).trim();
    const modern = String(
      bankRow.modern_significance ||
        payload.modern_significance ||
        card.modern_significance ||
        ""
    ).trim();
    const pick = String(bankRow.anecdote_pick || "").toLowerCase();
    if (opts.fromUnreviewed) anecdoteText = traditional || modern;
    else if (pick === "significance") anecdoteText = modern || traditional;
    else anecdoteText = traditional || modern;
  }

  const dateFromCard = String(card.date || card.date_label || dateLabel);
  const answer =
    parseDateLabelToAnswer(dateFromCard) || parseDateLabelToAnswer(dateLabel);
  if (!id || !prompt || !answer) return null;

  const difficulty = String(
    assignedDifficulty ||
      primaryDifficulty(
        normalizeDifficulties(bankRow.difficulties ?? bankRow.difficulty)
      ) ||
      "medium"
  );
  const queueEra = String(bankRow.era || card.era || "");
  const gameEra = gameEraForAnswer(answer);

  const playable = {
    id,
    event: prompt,
    title,
    answer,
    era: gameEra,
    queue_era: queueEra,
    difficulty,
    // Source theme; /api/puzzle maps it to one category when serving.
    type: String(bankRow.theme || card.theme || card.type || ""),
    story: anecdoteText,
    anecdotes: anecdoteText ? [anecdoteText] : [],
    status: "verified",
    pool: opts.fromUnreviewed ? "fallback_unreviewed" : "event_bank",
    date_label: dateFromCard || dateLabel,
    anecdote_pick: opts.fromUnreviewed
      ? "anecdote"
      : String(bankRow.anecdote_pick || "anecdote"),
    source: {
      title: title || id,
      url: "",
    },
    image: {
      src: "",
      alt: title || prompt,
    },
  };

  // Wikipedia article + selected image from queue/bank payload (wiki media picker).
  try {
    const wikiRaw =
      payload.wiki ||
      (card.wiki && typeof card.wiki === "object" ? card.wiki : null);
    if (wikiRaw && typeof wikiRaw === "object") {
      const images = Array.isArray(wikiRaw.images) ? wikiRaw.images : [];
      const selectedIndex = Math.max(
        0,
        Math.min(
          Math.max(0, images.length - 1),
          Math.round(Number(wikiRaw.selectedIndex) || 0)
        )
      );
      const picked = images[selectedIndex] || images[0] || null;
      const articleUrl = String(wikiRaw.articleUrl || "").trim();
      const articleTitle = String(wikiRaw.articleTitle || "").trim();
      if (articleUrl) {
        playable.source = {
          title: articleTitle
            ? `${articleTitle} — Wikipedia`
            : title || id,
          url: articleUrl,
        };
      }
      if (picked && typeof picked === "object" && String(picked.src || "").trim()) {
        const creditBits = ["Wikipedia"];
        if (articleTitle) creditBits.push(articleTitle);
        if (picked.license) creditBits.push(String(picked.license));
        playable.image = {
          src: String(picked.src).trim(),
          alt: String(picked.caption || articleTitle || title || prompt),
          credit: creditBits.join(" — "),
        };
      }
      playable.wiki = {
        articleTitle,
        articleUrl,
        images,
        selectedIndex: images.length ? selectedIndex : 0,
        status: String(wikiRaw.status || (articleUrl ? "ok" : "")),
      };
    }
  } catch {
    /* ignore bad wiki payload */
  }

  return playable;
}

/**
 * Normalize an unreviewed queue card into a bank-like row for the solver.
 * Unreviewed cards are difficulty-flexible so day slots can be filled.
 * @param {Record<string, unknown>} card
 */
export function unreviewedToBankLike(card) {
  const id = String(card.id || card.event_id || "").trim();
  const era = String(card.era || "").trim();
  if (!id || !ERA_KEYS.includes(era)) return null;
  const traditional = String(card.traditional_anecdote || "").trim();
  const modern = String(card.modern_significance || "").trim();
  if (!String(card.prompt || "").trim()) return null;
  if (!parseDateLabelToAnswer(String(card.date || card.date_label || ""))) {
    return null;
  }
  return {
    event_id: id,
    id,
    era,
    title: String(card.event || card.title || id),
    prompt: String(card.prompt || ""),
    date_label: String(card.date || card.date_label || ""),
    date: String(card.date || card.date_label || ""),
    theme: String(card.theme || ""),
    traditional_anecdote: traditional,
    modern_significance: modern,
    anecdote_text: traditional || modern,
    anecdote_pick: "anecdote",
    difficulty: "medium",
    difficulties: [...QUEUE_DIFFICULTIES],
    from_unreviewed: true,
  };
}

/**
 * Ensure committed_schedule (+ card used-in-game columns) exist.
 * @param {{ DB: D1Database }} env
 */
/** @type {WeakMap<object, Promise<void>>} */
const committedSchemaByDb = new WeakMap();

export async function ensureCommittedScheduleSchema(env) {
  let ready = committedSchemaByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS committed_schedule (
  puzzle_number INTEGER PRIMARY KEY,
  event_ids_json TEXT NOT NULL,
  events_json TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'bank',
  unreviewed_ids_json TEXT NOT NULL DEFAULT '[]',
  meta_json TEXT NOT NULL DEFAULT '{}',
  committed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS idx_committed_schedule_committed ON committed_schedule (committed_at)`
        ),
      ]);
      for (const sql of [
        `ALTER TABLE committed_schedule ADD COLUMN source TEXT NOT NULL DEFAULT 'bank'`,
        `ALTER TABLE committed_schedule ADD COLUMN unreviewed_ids_json TEXT NOT NULL DEFAULT '[]'`,
        `ALTER TABLE committed_schedule ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'`,
        `ALTER TABLE prompt_queue_cards ADD COLUMN used_in_puzzle INTEGER`,
        `ALTER TABLE prompt_queue_cards ADD COLUMN used_in_game_date TEXT`,
      ]) {
        try {
          await env.DB.prepare(sql).run();
        } catch (err) {
          const msg = String(err?.message || err);
          if (!/duplicate column name/i.test(msg)) throw err;
        }
      }
    })().catch((err) => {
      committedSchemaByDb.delete(env.DB);
      throw err;
    });
    committedSchemaByDb.set(env.DB, ready);
  }
  await ready;
}

/**
 * @param {{ DB: D1Database }} env
 */
export async function listCommittedDays(env) {
  const res = await env.DB.prepare(
    `SELECT puzzle_number, event_ids_json, events_json, source,
            unreviewed_ids_json, meta_json, committed_at, updated_at
     FROM committed_schedule
     ORDER BY puzzle_number ASC`
  ).all();
  return (res?.results || []).map(rowToCommittedDay);
}

/**
 * @param {Record<string, unknown>} row
 */
function rowToCommittedDay(row) {
  const source = String(row.source || "bank");
  const unreviewedIds = parseJsonArray(row.unreviewed_ids_json).map(String);
  const meta = parseJsonObject(row.meta_json);
  const eventIds = parseJsonArray(row.event_ids_json).map(String);
  const events = parseJsonArray(row.events_json);
  // Read-time reorder: older commits may still be era-slot order in D1.
  // Do not rewrite D1 here — only serve play order.
  const ordered = orderDaySlotsByDifficultyPattern({ eventIds, events });
  return {
    puzzleNumber: Number(row.puzzle_number),
    eventIds: /** @type {string[]} */ (ordered.eventIds || eventIds),
    events: /** @type {object[]} */ (ordered.events || events),
    source,
    unreviewedIds,
    meta,
    approvedCount: Math.max(0, eventIds.length - unreviewedIds.length),
    unreviewedCount: unreviewedIds.length,
    committedAt: String(row.committed_at || ""),
    updatedAt: String(row.updated_at || ""),
  };
}

/**
 * @param {{ DB: D1Database }} env
 * @param {number} puzzleNumber
 */
export async function getCommittedDay(env, puzzleNumber) {
  const row = await env.DB.prepare(
    `SELECT puzzle_number, event_ids_json, events_json, source,
            unreviewed_ids_json, meta_json, committed_at, updated_at
     FROM committed_schedule WHERE puzzle_number = ?`
  )
    .bind(Math.floor(Number(puzzleNumber)))
    .first();
  if (!row) return null;
  const day = rowToCommittedDay(row);
  if (!Array.isArray(day.events) || day.events.length !== EVENTS_PER_DAY) {
    return null;
  }
  return day;
}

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

/** @param {unknown} raw */
function parseJsonObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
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
 * @param {Record<string, unknown>} liveSchedule
 */
export function maxScheduledPuzzle(liveSchedule) {
  let max = -1;
  for (const key of Object.keys(liveSchedule || {})) {
    const n = Number(key);
    if (!Number.isFinite(n) || n <= max) continue;
    const ids = liveSchedule[key];
    if (Array.isArray(ids) && ids.length >= EVENTS_PER_DAY) max = n;
  }
  return max;
}

/**
 * @param {Record<string, string[]>} staticSchedule
 * @param {Array<{ puzzleNumber: number, eventIds: string[] }>} committed
 */
export function mergeScheduleMaps(staticSchedule, committed) {
  /** @type {Record<string, string[]>} */
  const out = { ...(staticSchedule || {}) };
  for (const day of committed || []) {
    const key = String(day.puzzleNumber);
    if (!out[key] && Array.isArray(day.eventIds) && day.eventIds.length) {
      out[key] = day.eventIds.map(String);
    }
  }
  return out;
}

/**
 * @param {number} staticMax
 * @param {Array<{ puzzleNumber: number }>} committed
 */
export function nextCommitPuzzle(staticMax, committed) {
  let max = Math.max(-1, Math.floor(Number(staticMax) || -1));
  const nums = (committed || [])
    .map((d) => Number(d.puzzleNumber))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  for (const n of nums) {
    if (n === max + 1) max = n;
    else if (n > max + 1) break;
  }
  return max + 1;
}

/**
 * @param {{ eventIds: string[], difficulties: string[] }} day
 * @param {Map<string, Record<string, unknown>>} bankById
 * @param {Set<string>} [unreviewedIds]
 */
export function buildCommittedEventsForDay(day, bankById, unreviewedIds) {
  /** @type {object[]} */
  const events = [];
  const ids = [];
  const unreviewedUsed = [];
  for (let i = 0; i < EVENTS_PER_DAY; i++) {
    const id = String(day.eventIds[i] || "");
    const row = bankById.get(id);
    if (!row) return null;
    const fromUnreviewed = Boolean(
      row.from_unreviewed || unreviewedIds?.has(id)
    );
    const assigned = String(day.difficulties[i] || "").toLowerCase();
    const playable = bankRowToPlayableEvent(row, assigned, { fromUnreviewed });
    if (!playable) return null;
    events.push(playable);
    ids.push(id);
    if (fromUnreviewed) unreviewedUsed.push(id);
  }
  if (events.length !== EVENTS_PER_DAY) return null;
  // Persist + serve as easy/easy/medium/hard/hard (assigned slot kept).
  const ordered = orderItemsByDifficultyPattern(events);
  const orderedIds = ordered.map((e) => String(e.id));
  return {
    eventIds: orderedIds,
    events: ordered,
    unreviewedIds: unreviewedUsed,
  };
}

/**
 * Build a best-effort fallback day: approved leftovers first, then unreviewed.
 * @param {Array<Record<string, unknown>>} approvedUnused
 * @param {Array<Record<string, unknown>>} unreviewedCards
 * @returns {{
 *   eventIds: string[],
 *   difficulties: string[],
 *   eras: string[],
 *   titles: string[],
 *   rows: Record<string, unknown>[],
 *   approvedCount: number,
 *   unreviewedCount: number,
 * } | null}
 */
export function buildFallbackDaySelection(approvedUnused, unreviewedCards) {
  /** @type {Record<string, unknown>[]} */
  const approved = [];
  for (const row of approvedUnused || []) {
    const n = {
      ...row,
      event_id: String(row.event_id || row.id || ""),
      difficulties: normalizeDifficulties(row.difficulties ?? row.difficulty),
      from_unreviewed: false,
    };
    if (!n.event_id || !ERA_KEYS.includes(String(n.era || ""))) continue;
    if (!n.difficulties.length) {
      n.difficulties = [
        primaryDifficulty(normalizeDifficulties(row.difficulty)) || "medium",
      ];
    }
    // Must be convertible to a playable event.
    if (
      !bankRowToPlayableEvent(n, n.difficulties[0], { fromUnreviewed: false })
    ) {
      continue;
    }
    approved.push(n);
  }

  /** @type {Record<string, unknown>[]} */
  const unreviewed = [];
  for (const card of unreviewedCards || []) {
    const n = unreviewedToBankLike(card);
    if (!n) continue;
    unreviewed.push(n);
  }

  if (approved.length + unreviewed.length < EVENTS_PER_DAY) return null;

  /** @type {Set<string>} */
  const unreviewedIds = new Set(unreviewed.map((r) => String(r.event_id)));
  /** @type {Map<string, Record<string, unknown>>} */
  const fullById = new Map();
  for (const row of [...approved, ...unreviewed]) {
    fullById.set(String(row.event_id), row);
  }

  // 1) Prefer a complete dual-quota day from approved only.
  let pool = buildPool(/** @type {any[]} */ (approved), new Set());
  let picked = selectBestCompleteDay(pool);
  if (picked && picked.length === EVENTS_PER_DAY) {
    return selectionFromPicked(picked, unreviewedIds, fullById);
  }

  // 2) Approved + unreviewed (unreviewed are difficulty-flexible).
  const combined = [...approved, ...unreviewed];
  pool = buildPool(/** @type {any[]} */ (combined), new Set());
  picked = selectBestCompleteDay(pool);
  if (picked && picked.length === EVENTS_PER_DAY) {
    return selectionFromPicked(picked, unreviewedIds, fullById);
  }

  // 3) Closest partial fill (still need 5 cards).
  pool = buildPool(/** @type {any[]} */ (combined), new Set());
  picked = selectPartialDay(pool);
  if (!picked || picked.length < EVENTS_PER_DAY) {
    // Last resort: take any 5 by stable id, assigning era/diff greedily.
    picked = greedyFive(combined);
  }
  if (!picked || picked.length < EVENTS_PER_DAY) return null;
  return selectionFromPicked(picked, unreviewedIds, fullById);
}

/**
 * @param {Array<Record<string, unknown> & { event_id?: string, assignedDifficulty?: string, era?: string, title?: string, from_unreviewed?: boolean }>} picked
 * @param {Set<string>} unreviewedIds
 * @param {Map<string, Record<string, unknown>>} fullById
 */
function selectionFromPicked(picked, unreviewedIds, fullById) {
  const rows = picked.map((r) => {
    const id = String(r.event_id || "");
    const full = fullById.get(id) || {};
    return {
      ...full,
      ...r,
      event_id: id,
      from_unreviewed: Boolean(full.from_unreviewed) || unreviewedIds.has(id),
    };
  });
  const unreviewedCount = rows.filter((r) => r.from_unreviewed).length;
  const selection = {
    eventIds: rows.map((r) => String(r.event_id)),
    difficulties: rows.map((r) =>
      String(r.assignedDifficulty || r.difficulty || "medium")
    ),
    eras: rows.map((r) => String(r.era || "")),
    titles: rows.map((r) => String(r.title || "")),
    rows,
    approvedCount: rows.length - unreviewedCount,
    unreviewedCount,
  };
  return /** @type {typeof selection} */ (
    orderDaySlotsByDifficultyPattern(selection)
  );
}

/**
 * Greedy 5-card pick favoring era quotas then difficulty quotas.
 * @param {Record<string, unknown>[]} combined
 */
function greedyFive(combined) {
  const byEra = Object.fromEntries(ERA_KEYS.map((e) => [e, []]));
  for (const row of combined) {
    const era = String(row.era || "");
    if (byEra[era]) byEra[era].push(row);
  }
  for (const era of ERA_KEYS) {
    byEra[era].sort((a, b) =>
      String(a.event_id).localeCompare(String(b.event_id))
    );
  }
  /** @type {Array<Record<string, unknown>>} */
  const chosen = [];
  const used = new Set();
  const eraHave = Object.fromEntries(ERA_KEYS.map((e) => [e, 0]));
  const diffHave = Object.fromEntries(QUEUE_DIFFICULTIES.map((d) => [d, 0]));

  const eraOrder = [...ERA_KEYS].sort((a, b) => {
    const needA = (DAY_ERA_QUOTA[a] || 0) - (eraHave[a] || 0);
    const needB = (DAY_ERA_QUOTA[b] || 0) - (eraHave[b] || 0);
    if (needA !== needB) return needB - needA;
    return ERA_KEYS.indexOf(a) - ERA_KEYS.indexOf(b);
  });

  // Fill preferred era slots first.
  for (const era of ["deep_time", "prehistory", "ancient", "more_recent", "more_recent"]) {
    if (chosen.length >= EVENTS_PER_DAY) break;
    const cand = byEra[era]?.find((r) => !used.has(String(r.event_id)));
    if (!cand) continue;
    const diffs = normalizeDifficulties(cand.difficulties ?? cand.difficulty);
    const neededDiff =
      QUEUE_DIFFICULTIES.find(
        (d) =>
          (diffHave[d] || 0) < (DAY_DIFFICULTY_QUOTA[d] || 0) &&
          (diffs.includes(d) || cand.from_unreviewed)
      ) ||
      diffs[0] ||
      "medium";
    chosen.push({
      ...cand,
      assignedDifficulty: neededDiff,
      difficulty: neededDiff,
    });
    used.add(String(cand.event_id));
    eraHave[era] = (eraHave[era] || 0) + 1;
    diffHave[neededDiff] = (diffHave[neededDiff] || 0) + 1;
  }

  // Top up to 5 from leftovers.
  const rest = combined
    .filter((r) => !used.has(String(r.event_id)))
    .sort((a, b) => String(a.event_id).localeCompare(String(b.event_id)));
  for (const cand of rest) {
    if (chosen.length >= EVENTS_PER_DAY) break;
    const diffs = normalizeDifficulties(cand.difficulties ?? cand.difficulty);
    const neededDiff =
      QUEUE_DIFFICULTIES.find(
        (d) =>
          (diffHave[d] || 0) < (DAY_DIFFICULTY_QUOTA[d] || 0) &&
          (diffs.includes(d) || cand.from_unreviewed)
      ) ||
      diffs[0] ||
      "medium";
    chosen.push({
      ...cand,
      assignedDifficulty: neededDiff,
      difficulty: neededDiff,
    });
    used.add(String(cand.event_id));
    const era = String(cand.era || "");
    if (eraHave[era] != null) eraHave[era] += 1;
    diffHave[neededDiff] = (diffHave[neededDiff] || 0) + 1;
  }

  void eraOrder;
  return chosen.length === EVENTS_PER_DAY ? chosen : null;
}

/**
 * Commit complete bank days gaplessly (not fallback).
 * @param {{
 *   env: { DB: D1Database },
 *   staticSchedule: Record<string, string[]>,
 *   bank: Array<Record<string, unknown>>,
 *   now?: Date,
 * }} opts
 */
export async function commitCompleteDaysFromBank(opts) {
  const { env, staticSchedule, bank } = opts;
  const nowDate = opts.now || new Date();
  const nowIso = nowDate.toISOString();
  const currentPuzzle = puzzleNumberForNow(nowDate);

  await ensureCommittedScheduleSchema(env);
  const committed = await listCommittedDays(env);
  const staticMax = maxScheduledPuzzle(staticSchedule);
  let next = nextCommitPuzzle(staticMax, committed);

  const fillStart = next;
  const fillEnd = Math.max(
    currentPuzzle + FORECAST_DAYS,
    fillStart + FORECAST_DAYS - 1
  );
  // Warm path: nothing left to commit in the forecast window.
  if (next > fillEnd) {
    return {
      staticMax,
      currentPuzzle,
      nextOpen: next,
      newlyCommitted: [],
      committed,
    };
  }

  // Cheap unused-bank check before the expensive dual-quota search.
  /** @type {Set<string>} */
  const usedIds = new Set();
  for (const ids of Object.values(staticSchedule || {})) {
    if (!Array.isArray(ids)) continue;
    for (const id of ids) if (id) usedIds.add(String(id));
  }
  for (const day of committed) {
    for (const id of day.eventIds) usedIds.add(String(id));
  }
  const unusedCount = (bank || []).filter(
    (row) => !usedIds.has(String(row.event_id || row.id || ""))
  ).length;
  if (unusedCount < EVENTS_PER_DAY) {
    return {
      staticMax,
      currentPuzzle,
      nextOpen: next,
      newlyCommitted: [],
      committed,
    };
  }

  const fillDays = Math.max(1, fillEnd - fillStart + 1);
  const mergedLive = mergeScheduleMaps(staticSchedule, committed);
  const built = buildScheduleForecast({
    startPuzzleNumber: fillStart,
    liveSchedule: mergedLive,
    bank,
    eventsPerDay: EVENTS_PER_DAY,
    forecastDays: fillDays,
  });

  /** @type {Map<string, Record<string, unknown>>} */
  const bankById = new Map();
  for (const row of bank || []) {
    const id = String(row.event_id || row.id || "");
    if (id) bankById.set(id, { ...row, from_unreviewed: false });
  }

  /** @type {number[]} */
  const newlyCommitted = [];
  for (const day of built.days) {
    if (day.puzzleNumber < next) continue;
    if (day.puzzleNumber > next) break;
    if (day.source !== "bank" || day.eventIds.length < EVENTS_PER_DAY) break;

    const existing = committed.find((d) => d.puzzleNumber === day.puzzleNumber);
    if (existing) {
      next = day.puzzleNumber + 1;
      continue;
    }

    const payload = buildCommittedEventsForDay(day, bankById, new Set());
    if (!payload) break;

    await insertCommittedDay(env, {
      puzzleNumber: day.puzzleNumber,
      eventIds: payload.eventIds,
      events: payload.events,
      source: "bank",
      unreviewedIds: [],
      meta: { approvedCount: EVENTS_PER_DAY, unreviewedCount: 0 },
      nowIso,
    });
    newlyCommitted.push(day.puzzleNumber);
    next = day.puzzleNumber + 1;
  }

  const after = await listCommittedDays(env);
  return {
    staticMax,
    currentPuzzle,
    nextOpen: nextCommitPuzzle(staticMax, after),
    newlyCommitted,
    committed: after,
  };
}

/**
 * Create (or return) today's fallback day when no committed/static day exists.
 * Never builds ahead for future puzzle numbers.
 * @param {{
 *   env: { DB: D1Database },
 *   puzzleNumber: number,
 *   staticSchedule: Record<string, string[]>,
 *   bank: Array<Record<string, unknown>>,
 *   unreviewedCards: Array<Record<string, unknown>>,
 *   now?: Date,
 * }} opts
 */
export async function ensureFallbackDayForToday(opts) {
  const nowDate = opts.now || new Date();
  const currentPuzzle = puzzleNumberForNow(nowDate);
  const puzzleNumber = Math.floor(Number(opts.puzzleNumber));

  // Only today — never ahead of time.
  if (puzzleNumber !== currentPuzzle) {
    return { created: false, reason: "not_today", day: null };
  }

  await ensureCommittedScheduleSchema(opts.env);

  const staticIds = opts.staticSchedule?.[String(puzzleNumber)];
  if (Array.isArray(staticIds) && staticIds.length >= EVENTS_PER_DAY) {
    return { created: false, reason: "static", day: null };
  }

  const existing = await getCommittedDay(opts.env, puzzleNumber);
  if (existing) {
    return { created: false, reason: "already_committed", day: existing };
  }

  const committed = await listCommittedDays(opts.env);
  /** @type {Set<string>} */
  const used = new Set();
  for (const ids of Object.values(opts.staticSchedule || {})) {
    if (!Array.isArray(ids)) continue;
    for (const id of ids) if (id) used.add(String(id));
  }
  for (const day of committed) {
    for (const id of day.eventIds) used.add(String(id));
  }

  const approvedUnused = (opts.bank || []).filter(
    (row) => !used.has(String(row.event_id || row.id || ""))
  );
  const unreviewedUnused = (opts.unreviewedCards || []).filter((card) => {
    const id = String(card.id || card.event_id || "");
    return id && !used.has(id);
  });

  const selection = buildFallbackDaySelection(
    approvedUnused,
    unreviewedUnused
  );
  if (!selection) {
    return { created: false, reason: "insufficient_cards", day: null };
  }

  /** @type {Map<string, Record<string, unknown>>} */
  const byId = new Map();
  for (const row of selection.rows) {
    byId.set(String(row.event_id), row);
  }
  const unreviewedSet = new Set(
    selection.rows
      .filter((r) => r.from_unreviewed)
      .map((r) => String(r.event_id))
  );
  const payload = buildCommittedEventsForDay(selection, byId, unreviewedSet);
  if (!payload) {
    return { created: false, reason: "unplayable", day: null };
  }

  const nowIso = nowDate.toISOString();
  const gameDate = chicagoYmd(nowDate);
  await insertCommittedDay(opts.env, {
    puzzleNumber,
    eventIds: payload.eventIds,
    events: payload.events,
    source: "fallback",
    unreviewedIds: payload.unreviewedIds,
    meta: {
      approvedCount: selection.approvedCount,
      unreviewedCount: selection.unreviewedCount,
      label: `Backup day: ${selection.approvedCount} approved + ${selection.unreviewedCount} unreviewed`,
    },
    nowIso,
  });

  // Mark unreviewed cards used in game (they stay in the review queue).
  for (const id of payload.unreviewedIds) {
    try {
      await opts.env.DB.prepare(
        `UPDATE prompt_queue_cards
         SET used_in_puzzle = ?, used_in_game_date = ?, updated_at = ?
         WHERE event_id = ?`
      )
        .bind(puzzleNumber, gameDate, nowIso, id)
        .run();
    } catch {
      // Column may be missing until self-heal; ignore soft failure.
    }
  }

  const day = await getCommittedDay(opts.env, puzzleNumber);
  return { created: true, reason: "created", day };
}

/**
 * @param {{ DB: D1Database }} env
 * @param {{
 *   puzzleNumber: number,
 *   eventIds: string[],
 *   events: object[],
 *   source: CommitSource,
 *   unreviewedIds: string[],
 *   meta: Record<string, unknown>,
 *   nowIso: string,
 * }} opts
 */
async function insertCommittedDay(env, opts) {
  await env.DB.prepare(
    `INSERT INTO committed_schedule (
      puzzle_number, event_ids_json, events_json, source,
      unreviewed_ids_json, meta_json, committed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(puzzle_number) DO NOTHING`
  )
    .bind(
      opts.puzzleNumber,
      JSON.stringify(opts.eventIds),
      JSON.stringify(opts.events),
      opts.source,
      JSON.stringify(opts.unreviewedIds || []),
      JSON.stringify(opts.meta || {}),
      opts.nowIso,
      opts.nowIso
    )
    .run();
}

/**
 * @param {Date} now
 */
function chicagoYmd(now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Drop every committed day at or after `cutFrom`. Never touches days
 * at or before `currentPuzzle` (today). Returns removed puzzle numbers.
 * @param {{ DB: D1Database }} env
 * @param {number} cutFrom
 * @param {number} currentPuzzle
 * @param {Array<{ puzzleNumber: number }>} [days]
 */
export async function uncommitFromPuzzleOnward(
  env,
  cutFrom,
  currentPuzzle,
  days
) {
  if (cutFrom == null || !(cutFrom > currentPuzzle)) {
    return { removed: /** @type {number[]} */ ([]) };
  }
  await ensureCommittedScheduleSchema(env);
  const list = days || (await listCommittedDays(env));
  /** @type {number[]} */
  const removed = [];
  for (const day of list) {
    if (day.puzzleNumber <= currentPuzzle) continue;
    if (day.puzzleNumber >= cutFrom) {
      await env.DB.prepare(
        `DELETE FROM committed_schedule WHERE puzzle_number = ?`
      )
        .bind(day.puzzleNumber)
        .run();
      removed.push(day.puzzleNumber);
    }
  }
  return { removed, cutFrom, currentPuzzle };
}

/**
 * If a bank event id sits in a future committed day, drop that day and all
 * later committed days. Never touch today or the past.
 * @param {{ DB: D1Database }} env
 * @param {string} eventId
 * @param {Date} [now]
 */
export async function uncommitFromEventId(env, eventId, now = new Date()) {
  const id = String(eventId || "").trim();
  if (!id) return { removed: [] };
  await ensureCommittedScheduleSchema(env);
  const currentPuzzle = puzzleNumberForNow(now);
  const days = await listCommittedDays(env);
  let cutFrom = null;
  for (const day of days) {
    if (day.puzzleNumber <= currentPuzzle) continue;
    if (day.eventIds.map(String).includes(id)) {
      cutFrom = day.puzzleNumber;
      break;
    }
  }
  if (cutFrom == null) return { removed: [] };
  return uncommitFromPuzzleOnward(env, cutFrom, currentPuzzle, days);
}

/**
 * Uncommit the earliest future day that contains any of `eventIds`, plus every
 * later committed day (gapless). Today and earlier stay locked.
 * @param {{ DB: D1Database }} env
 * @param {Iterable<string>} eventIds
 * @param {Date} [now]
 */
export async function uncommitFutureDaysContaining(
  env,
  eventIds,
  now = new Date()
) {
  /** @type {Set<string>} */
  const ids = new Set(
    [...(eventIds || [])].map((x) => String(x || "").trim()).filter(Boolean)
  );
  if (!ids.size) return { removed: [], cutFrom: null, currentPuzzle: null };
  await ensureCommittedScheduleSchema(env);
  const currentPuzzle = puzzleNumberForNow(now);
  const days = await listCommittedDays(env);
  let cutFrom = null;
  for (const day of days) {
    if (day.puzzleNumber <= currentPuzzle) continue;
    if (day.eventIds.some((eid) => ids.has(String(eid)))) {
      cutFrom =
        cutFrom == null
          ? day.puzzleNumber
          : Math.min(cutFrom, day.puzzleNumber);
    }
  }
  if (cutFrom == null) {
    return { removed: [], cutFrom: null, currentPuzzle };
  }
  return uncommitFromPuzzleOnward(env, cutFrom, currentPuzzle, days);
}

/**
 * @param {{
 *   startPuzzleNumber: number,
 *   staticSchedule: Record<string, string[]>,
 *   committed: Array<{ puzzleNumber: number, eventIds: string[] }>,
 *   bank: unknown[],
 *   forecastDays?: number,
 * }} opts
 */
export function buildForecastWithCommitted(opts) {
  const live = mergeScheduleMaps(opts.staticSchedule, opts.committed);
  return buildScheduleForecast({
    startPuzzleNumber: opts.startPuzzleNumber,
    liveSchedule: live,
    bank: /** @type {any[]} */ (opts.bank),
    eventsPerDay: EVENTS_PER_DAY,
    forecastDays: opts.forecastDays ?? FORECAST_DAYS,
  });
}

/**
 * Human-readable commit label for the prompt-queue UI.
 * @param {{ source?: string, approvedCount?: number, unreviewedCount?: number, meta?: Record<string, unknown> }} day
 */
export function committedDayLabel(day) {
  if (day?.source === "fallback") {
    const a =
      day.meta?.approvedCount != null
        ? Number(day.meta.approvedCount)
        : Number(day.approvedCount) || 0;
    const u =
      day.meta?.unreviewedCount != null
        ? Number(day.meta.unreviewedCount)
        : Number(day.unreviewedCount) || 0;
    return `Backup day: ${a} approved + ${u} unreviewed`;
  }
  if (day?.source === "bank") return "committed from bank";
  return String(day?.source || "committed");
}

export {
  forecastStartPuzzle,
  puzzleNumberForNow,
  FORECAST_DAYS,
  EVENTS_PER_DAY,
};
