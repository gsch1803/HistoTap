/**
 * Generator no-repeat context: every event the outside generator must not redo.
 */

import { CARD_STATUS } from "./promptQueueCore.js";
import {
  displayTitle,
  normalizedEventKey,
} from "./eventNormalize.js";
import { listDeclinedEvents } from "./declinedEvents.js";
import { listCommittedDays } from "./committedSchedule.js";
import { ensureGoldDeclinedSchema } from "./goldImport.js";

/**
 * @param {{
 *   staticEvents?: Array<Record<string, unknown>>,
 *   committed?: Array<{ puzzleNumber?: number, source?: string, eventIds?: string[], events?: object[] }>,
 *   bank?: Array<Record<string, unknown>>,
 *   unreviewed?: Array<Record<string, unknown>>,
 *   rework?: Array<Record<string, unknown>>,
 *   declined?: Array<Record<string, unknown>>,
 * }} parts
 */
export function buildGeneratorContextEntries(parts) {
  /** @type {Map<string, Record<string, unknown>>} */
  const byKey = new Map();

  /** @param {Record<string, unknown>} row @param {string} status */
  function add(row, status) {
    const id = String(row.id || row.event_id || "").trim();
    const title = displayTitle(row);
    const date = String(row.date || row.date_label || "").trim();
    const era = String(row.era || row.queue_era || "").trim();
    const key = String(
      row.normalized_key || row.normalizedKey || normalizedEventKey(title, date)
    );
    const dedupe = key || id;
    if (!dedupe) return;
    if (byKey.has(dedupe)) return;
    byKey.set(dedupe, {
      id: id || dedupe,
      title,
      date,
      era,
      status,
      normalizedKey: key,
    });
  }

  for (const row of parts.staticEvents || []) add(row, "static");
  for (const day of parts.committed || []) {
    const status =
      day.source === "fallback" ? "fallback" : "committed";
    if (Array.isArray(day.events) && day.events.length) {
      for (const ev of day.events) {
        add(
          {
            id: ev.id,
            title: ev.title || ev.event,
            event: ev.event,
            date: ev.date_label,
            date_label: ev.date_label,
            era: ev.queue_era || ev.era,
          },
          status
        );
      }
    } else {
      for (const id of day.eventIds || []) {
        add({ id, title: id }, status);
      }
    }
  }
  for (const row of parts.bank || []) {
    const source = String(row.source || "bank");
    add(
      {
        id: row.event_id || row.id,
        title: row.title,
        prompt: row.prompt,
        date: row.date_label || row.date,
        date_label: row.date_label || row.date,
        era: row.era,
        normalized_key: row.normalized_key,
      },
      source === "gold" ? "bank_gold" : "bank"
    );
  }
  for (const row of parts.unreviewed || []) {
    add(
      {
        id: row.id || row.event_id,
        title: row.event || row.title,
        event: row.event || row.title,
        prompt: row.prompt,
        date: row.date || row.date_label,
        era: row.era,
      },
      "unreviewed"
    );
  }
  for (const row of parts.rework || []) {
    add(
      {
        id: row.id || row.event_id,
        title: row.event || row.title,
        event: row.event || row.title,
        prompt: row.prompt,
        date: row.date || row.date_label,
        era: row.era,
      },
      "rework"
    );
  }
  for (const row of parts.declined || []) {
    add(
      {
        id: row.id,
        title: row.title,
        date: row.date || row.date_label,
        era: row.era,
        normalized_key: row.normalizedKey || row.normalized_key,
      },
      "declined"
    );
  }

  return [...byKey.values()].sort((a, b) =>
    String(a.title).localeCompare(String(b.title))
  );
}

/**
 * Format plain-text export for the generator.
 * @param {Array<Record<string, unknown>>} entries
 */
export function formatGeneratorContextText(entries) {
  const lines = [
    "# HistoTap generator no-repeat context",
    `# ${entries.length} events — do not repeat these`,
    "",
  ];
  for (const e of entries) {
    lines.push(
      `- [${e.status}] ${e.title} | ${e.date || "?"} | ${e.era || "?"} | key=${e.normalizedKey} | id=${e.id}`
    );
  }
  return lines.join("\n") + "\n";
}

/**
 * Load full generator context from D1 + static assets.
 * @param {{
 *   env: { DB: D1Database, ASSETS?: { fetch: typeof fetch } },
 *   request: Request,
 *   listEventBank: Function,
 *   listPromptQueueCards: Function,
 *   loadStaticEvents?: Function,
 * }} opts
 */
export async function loadGeneratorContext(opts) {
  const { env, request } = opts;
  await ensureGoldDeclinedSchema(env);
  const bank = await opts.listEventBank(env);
  const unreviewed = await opts.listPromptQueueCards(
    env,
    CARD_STATUS.unreviewed
  );
  const rework = await opts.listPromptQueueCards(env, CARD_STATUS.rework);
  const declined = await listDeclinedEvents(env);
  const committed = await listCommittedDays(env);
  let staticEvents = [];
  if (typeof opts.loadStaticEvents === "function") {
    staticEvents = await opts.loadStaticEvents(env, request);
  }
  const entries = buildGeneratorContextEntries({
    staticEvents,
    committed,
    bank,
    unreviewed,
    rework,
    declined,
  });
  return {
    generatedAt: new Date().toISOString(),
    count: entries.length,
    entries,
    text: formatGeneratorContextText(entries),
  };
}
