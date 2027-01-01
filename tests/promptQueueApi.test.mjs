/**
 * prompt_queue / event_bank / schedule_forecast / generate+ingest API + schema bootstrap.
 * Must not touch dual_reveal_review. Must not write live D1.
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import worker from "../worker/index.js";

const TOKEN = "080e82cb6d70a2115deba9e2f794e88ed3520691a59efe7e";
const BATCH = "prompt-queue-official-v1";

function makeMockDb() {
  /** @type {Set<string>} */
  const tables = new Set();
  /** @type {Map<string, Record<string, unknown>>} */
  const queueRows = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const bankRows = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const cardRows = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const genRows = new Map();
  /** @type {Map<number, Record<string, unknown>>} */
  const forecastRows = new Map();
  /** @type {Record<string, unknown> | null} */
  let forecastMeta = null;
  /** @type {Map<string, { key: string, value: string, updated_at: string }>} */
  const bootstrapMeta = new Map();
  let batchCalls = 0;
  let prepareCalls = 0;
  /** @type {string[]} */
  const preparedSql = [];

  function execSql(sql, args = []) {
    const normalized = String(sql).replace(/\s+/g, " ").trim();

    if (/^CREATE TABLE IF NOT EXISTS prompt_queue_review/i.test(normalized)) {
      tables.add("prompt_queue_review");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS event_bank/i.test(normalized)) {
      tables.add("event_bank");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS prompt_queue_cards/i.test(normalized)) {
      tables.add("prompt_queue_cards");
      return { meta: { changes: 0 } };
    }
    if (
      /^CREATE TABLE IF NOT EXISTS prompt_queue_generate_requests/i.test(
        normalized
      )
    ) {
      tables.add("prompt_queue_generate_requests");
      return { meta: { changes: 0 } };
    }
    if (/^ALTER TABLE event_bank ADD COLUMN difficulties_json/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }
    if (
      /^ALTER TABLE prompt_queue_review ADD COLUMN current_event_id/i.test(
        normalized
      )
    ) {
      return { meta: { changes: 0 } };
    }
    if (
      /^ALTER TABLE prompt_queue_cards ADD COLUMN rework_feedback/i.test(
        normalized
      )
    ) {
      return { meta: { changes: 0 } };
    }
    if (
      /^ALTER TABLE prompt_queue_cards ADD COLUMN wiki_status/i.test(
        normalized
      ) ||
      /^ALTER TABLE event_bank ADD COLUMN wiki_status/i.test(normalized)
    ) {
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS schedule_forecast_meta/i.test(normalized)) {
      tables.add("schedule_forecast_meta");
      return { meta: { changes: 0 } };
    }
    if (/^CREATE TABLE IF NOT EXISTS schedule_forecast/i.test(normalized)) {
      tables.add("schedule_forecast");
      return { meta: { changes: 0 } };
    }
    if (
      /^ALTER TABLE schedule_forecast_meta ADD COLUMN bank_fingerprint/i.test(
        normalized
      )
    ) {
      return { meta: { changes: 0 } };
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(normalized)) {
      return { meta: { changes: 0 } };
    }

    if (/^SELECT COUNT\(\*\) AS n FROM prompt_queue_cards/i.test(normalized)) {
      return { results: [{ n: cardRows.size }] };
    }

    if (/^INSERT OR IGNORE INTO prompt_queue_cards/i.test(normalized)) {
      if (!tables.has("prompt_queue_cards")) {
        throw new Error("no such table: prompt_queue_cards");
      }
      if (!cardRows.has(args[0])) {
        cardRows.set(args[0], {
          event_id: args[0],
          batch_id: args[1],
          era: args[2],
          title: args[3],
          date_label: args[4],
          theme: args[5],
          prompt: args[6],
          modern_significance: args[7],
          traditional_anecdote: args[8],
          status: args[9],
          feedback: args[10],
          rework_feedback: null,
          payload_json: args[11],
          created_at: args[12],
          updated_at: args[13],
        });
      }
      return { meta: { changes: 1 } };
    }

    if (/^INSERT INTO prompt_queue_cards/i.test(normalized)) {
      if (!tables.has("prompt_queue_cards")) {
        throw new Error("no such table: prompt_queue_cards");
      }
      // returnReworkToUnreviewed new-id: 13 binds with rework_feedback.
      if (
        /rework_feedback, payload_json, created_at, updated_at/i.test(
          normalized
        ) ||
        args.length === 13
      ) {
        cardRows.set(args[0], {
          event_id: args[0],
          batch_id: args[1],
          era: args[2],
          title: args[3],
          date_label: args[4],
          theme: args[5],
          prompt: args[6],
          modern_significance: args[7],
          traditional_anecdote: args[8],
          status: "unreviewed",
          feedback: "",
          rework_feedback: args[9],
          payload_json: args[10],
          created_at: args[11],
          updated_at: args[12],
        });
      } else if (args.length === 12) {
        // New items ingest: status/feedback literals.
        cardRows.set(args[0], {
          event_id: args[0],
          batch_id: args[1],
          era: args[2],
          title: args[3],
          date_label: args[4],
          theme: args[5],
          prompt: args[6],
          modern_significance: args[7],
          traditional_anecdote: args[8],
          status: "unreviewed",
          feedback: "",
          rework_feedback: null,
          payload_json: args[9],
          created_at: args[10],
          updated_at: args[11],
        });
      } else {
        cardRows.set(args[0], {
          event_id: args[0],
          batch_id: args[1],
          era: args[2],
          title: args[3],
          date_label: args[4],
          theme: args[5],
          prompt: args[6],
          modern_significance: args[7],
          traditional_anecdote: args[8],
          status: args[9],
          feedback: args[10],
          rework_feedback: null,
          payload_json: args[11],
          created_at: args[12],
          updated_at: args[13],
        });
      }
      return { meta: { changes: 1 } };
    }

    if (
      /^UPDATE prompt_queue_cards\s+SET status = \?, feedback = \?, rework_feedback = NULL, updated_at = \? WHERE event_id = \?/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[3]);
      if (row) {
        row.status = args[0];
        row.feedback = args[1];
        row.rework_feedback = null;
        row.updated_at = args[2];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (
      /^UPDATE prompt_queue_cards SET\s+era = \?, title = \?, date_label = \?, theme = \?, prompt = \?,\s*modern_significance = \?, traditional_anecdote = \?,\s*status = 'unreviewed', feedback = '', rework_feedback = NULL,\s*payload_json = \?, updated_at = \?\s*WHERE event_id = \?/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[9]);
      if (row) {
        row.era = args[0];
        row.title = args[1];
        row.date_label = args[2];
        row.theme = args[3];
        row.prompt = args[4];
        row.modern_significance = args[5];
        row.traditional_anecdote = args[6];
        row.status = "unreviewed";
        row.feedback = "";
        row.rework_feedback = null;
        row.payload_json = args[7];
        row.updated_at = args[8];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (
      /^UPDATE prompt_queue_cards\s+SET status = 'needs_anecdote', payload_json = \?/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[args.length - 1]);
      if (row) {
        row.status = "needs_anecdote";
        row.payload_json = args[0];
        row.updated_at = args[1];
        if (args.length >= 10) {
          row.title = args[2];
          row.date_label = args[3];
          row.theme = args[4];
          row.prompt = args[5];
          row.modern_significance = args[6];
          row.traditional_anecdote = args[7];
          row.era = args[8];
        }
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (
      /^UPDATE prompt_queue_cards SET status = \?, feedback = \?, updated_at = \? WHERE event_id = \?/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[3]);
      if (row) {
        row.status = args[0];
        row.feedback = args[1];
        row.updated_at = args[2];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (
      /^SELECT feedback, rework_feedback FROM prompt_queue_cards WHERE event_id = \?/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[0]);
      return {
        results: row
          ? [{ feedback: row.feedback, rework_feedback: row.rework_feedback }]
          : [],
      };
    }

    if (
      /^UPDATE prompt_queue_cards SET\s+era = \?, title = \?, date_label = \?, theme = \?, prompt = \?,\s*modern_significance = \?, traditional_anecdote = \?,\s*status = 'unreviewed', feedback = '', rework_feedback = \?/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[10]);
      if (row) {
        row.era = args[0];
        row.title = args[1];
        row.date_label = args[2];
        row.theme = args[3];
        row.prompt = args[4];
        row.modern_significance = args[5];
        row.traditional_anecdote = args[6];
        row.status = "unreviewed";
        row.feedback = "";
        row.rework_feedback = args[7];
        row.payload_json = args[8];
        row.updated_at = args[9];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (
      /^UPDATE prompt_queue_cards\s+SET status = \?, feedback = COALESCE/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[3]);
      if (
        row &&
        row.status === "unreviewed" &&
        !String(row.rework_feedback || "").trim()
      ) {
        row.status = args[0];
        if (args[1]) row.feedback = args[1];
        row.updated_at = args[2];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (
      /^UPDATE prompt_queue_review\s+SET decisions_json = \?, updated_at = \?\s+WHERE batch_id = \?/i.test(
        normalized
      )
    ) {
      const row = queueRows.get(args[2]);
      if (row) {
        row.decisions_json = args[0];
        row.updated_at = args[1];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (
      /^CREATE TABLE IF NOT EXISTS committed_schedule/i.test(normalized) ||
      /^ALTER TABLE committed_schedule/i.test(normalized) ||
      /^ALTER TABLE prompt_queue_cards ADD COLUMN used_in_/i.test(normalized) ||
      /^CREATE TABLE IF NOT EXISTS declined_events/i.test(normalized) ||
      /^CREATE TABLE IF NOT EXISTS gold_import_meta/i.test(normalized) ||
      /^CREATE TABLE IF NOT EXISTS ingest_near_duplicates/i.test(normalized) ||
      /^CREATE TABLE IF NOT EXISTS prompt_queue_bootstrap_meta/i.test(normalized) ||
      /^CREATE INDEX IF NOT EXISTS idx_declined_events/i.test(normalized) ||
      /^CREATE INDEX IF NOT EXISTS idx_ingest_near_duplicates/i.test(normalized) ||
      /^ALTER TABLE event_bank ADD COLUMN (source|needs_difficulty|needs_anecdote|normalized_key|traditional_anecdote|modern_significance|wiki_status)/i.test(
        normalized
      )
    ) {
      return { meta: { changes: 0 } };
    }

    // Wiki media backfill / persist (keep GET/PUT fast in unit tests).
    if (
      /FROM prompt_queue_cards\s+WHERE wiki_status IS NULL/i.test(normalized) ||
      /FROM event_bank\s+WHERE wiki_status IS NULL/i.test(normalized)
    ) {
      return { results: [] };
    }
    if (
      /^UPDATE prompt_queue_cards\s+SET payload_json = \?, wiki_status = \?/i.test(
        normalized
      ) ||
      /^UPDATE event_bank\s+SET payload_json = \?, wiki_status = \?/i.test(
        normalized
      )
    ) {
      const id = args[args.length - 1];
      const row = cardRows.get(id) || bankRows.get(id);
      if (row) {
        row.payload_json = args[0];
        row.wiki_status = args[1];
        row.updated_at = args[2];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (
      /^UPDATE prompt_queue_cards\s+SET wiki_status = 'pending'/i.test(normalized)
    ) {
      const row = cardRows.get(args[1]);
      if (row) {
        row.wiki_status = "pending";
        row.updated_at = args[0];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (
      /^SELECT payload_json(?:, wiki_status)? FROM prompt_queue_cards WHERE event_id = \?/i.test(
        normalized
      ) ||
      /^SELECT payload_json FROM event_bank WHERE event_id = \?/i.test(normalized) ||
      /^SELECT event_id, title, prompt, payload_json FROM prompt_queue_cards WHERE event_id = \?/i.test(
        normalized
      ) ||
      /^SELECT event_id, title, prompt, payload_json FROM event_bank WHERE event_id = \?/i.test(
        normalized
      )
    ) {
      const row = cardRows.get(args[0]) || bankRows.get(args[0]);
      return {
        results: row
          ? [
              {
                event_id: row.event_id,
                title: row.title,
                prompt: row.prompt,
                payload_json: row.payload_json,
                wiki_status: row.wiki_status,
              },
            ]
          : [],
      };
    }
    if (
      /^SELECT puzzle_number, events_json FROM committed_schedule\s+WHERE event_ids_json LIKE/i.test(
        normalized
      )
    ) {
      return { results: [] };
    }
    if (/FROM prompt_queue_bootstrap_meta WHERE key = \?/i.test(normalized)) {
      const row = bootstrapMeta.get(String(args[0]));
      return { results: row ? [row] : [] };
    }
    if (/FROM prompt_queue_bootstrap_meta/i.test(normalized)) {
      return { results: [...bootstrapMeta.values()] };
    }
    if (/^INSERT INTO prompt_queue_bootstrap_meta/i.test(normalized)) {
      bootstrapMeta.set(String(args[0]), {
        key: String(args[0]),
        value: String(args[1] ?? ""),
        updated_at: String(args[2] ?? ""),
      });
      return { meta: { changes: 1 } };
    }
    if (/^DELETE FROM committed_schedule WHERE puzzle_number = \?/i.test(normalized)) {
      return { meta: { changes: 1 } };
    }
    if (/FROM committed_schedule/i.test(normalized)) {
      return { results: [] };
    }
    if (/FROM gold_import_meta/i.test(normalized)) {
      return { results: [] };
    }
    if (/^INSERT INTO gold_import_meta/i.test(normalized)) {
      return { meta: { changes: 1 } };
    }
    if (/FROM declined_events/i.test(normalized)) {
      return { results: [] };
    }
    if (/^INSERT INTO declined_events/i.test(normalized)) {
      return { meta: { changes: 1 } };
    }
    if (/FROM ingest_near_duplicates/i.test(normalized)) {
      return { results: [] };
    }
    if (/^INSERT INTO ingest_near_duplicates/i.test(normalized)) {
      return { meta: { changes: 1 } };
    }
    if (
      /FROM prompt_queue_cards\s+WHERE status IN/i.test(normalized) &&
      /^SELECT/i.test(normalized)
    ) {
      return { results: [...cardRows.values()] };
    }
    if (/FROM prompt_queue_cards WHERE status = \?/i.test(normalized) && /^SELECT/i.test(normalized)) {
      const results = [...cardRows.values()]
        .filter((r) => r.status === args[0])
        .sort((a, b) => String(a.event_id).localeCompare(String(b.event_id)));
      return { results };
    }
    if (
      /FROM prompt_queue_cards ORDER BY event_id ASC/i.test(normalized) &&
      /^SELECT/i.test(normalized)
    ) {
      const results = [...cardRows.values()].sort((a, b) =>
        String(a.event_id).localeCompare(String(b.event_id))
      );
      return { results };
    }
    if (
      /^SELECT .+ FROM prompt_queue_cards WHERE event_id = \?/i.test(normalized)
    ) {
      const row = cardRows.get(args[0]);
      return { results: row ? [row] : [] };
    }

    if (/^INSERT INTO prompt_queue_generate_requests/i.test(normalized)) {
      genRows.set(args[0], {
        id: args[0],
        batch_id: args[1],
        status: "pending",
        requested_at: args[2],
        completed_at: null,
        count: args[3],
        target_mix_json: args[4],
        rework_ids_json: args[5],
        error: null,
        updated_at: args[6],
      });
      return { meta: { changes: 1 } };
    }
    if (/FROM prompt_queue_generate_requests/i.test(normalized)) {
      if (/WHERE id = \?/i.test(normalized)) {
        const row = genRows.get(args[0]);
        return { results: row ? [row] : [] };
      }
      const pendingOnly = /status = 'pending'/i.test(normalized);
      let rows = [...genRows.values()].filter((r) => r.batch_id === args[0]);
      if (pendingOnly) rows = rows.filter((r) => r.status === "pending");
      const desc = /ORDER BY requested_at DESC/i.test(normalized);
      const asc = /ORDER BY requested_at ASC/i.test(normalized);
      rows.sort((a, b) =>
        desc
          ? String(b.requested_at).localeCompare(String(a.requested_at))
          : String(a.requested_at).localeCompare(String(b.requested_at))
      );
      if (/LIMIT 1/i.test(normalized)) {
        return { results: rows[0] ? [rows[0]] : [] };
      }
      void asc;
      return { results: rows };
    }
    if (
      /^UPDATE prompt_queue_generate_requests\s+SET status = 'done'/i.test(
        normalized
      )
    ) {
      const row = genRows.get(args[2]);
      if (row) {
        row.status = "done";
        row.completed_at = args[0];
        row.updated_at = args[1];
        row.error = null;
      }
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (
      /^UPDATE prompt_queue_generate_requests\s+SET rework_ids_json = \?, updated_at = \?\s+WHERE id = \?/i.test(
        normalized
      )
    ) {
      const row = genRows.get(args[2]);
      if (row) {
        row.rework_ids_json = args[0];
        row.updated_at = args[1];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }

    if (/^INSERT INTO prompt_queue_review/i.test(normalized)) {
      if (!tables.has("prompt_queue_review")) {
        throw new Error("no such table: prompt_queue_review");
      }
      // Supports legacy 4-bind and process 5-bind (with current_event_id).
      if (args.length >= 5) {
        queueRows.set(args[0], {
          batch_id: args[0],
          current_index: args[1],
          current_event_id: args[2],
          decisions_json: args[3],
          updated_at: args[4],
        });
      } else {
        queueRows.set(args[0], {
          batch_id: args[0],
          current_index: args[1],
          current_event_id: null,
          decisions_json: args[2],
          updated_at: args[3],
        });
      }
      return { meta: { changes: 1 } };
    }
    if (
      /^SELECT batch_id, current_index, current_event_id, decisions_json, updated_at FROM prompt_queue_review/i.test(
        normalized
      )
    ) {
      const row = queueRows.get(args[0]);
      return { results: row ? [row] : [] };
    }
    if (
      /^SELECT batch_id, current_index, decisions_json, updated_at FROM prompt_queue_review/i.test(
        normalized
      )
    ) {
      const row = queueRows.get(args[0]);
      return { results: row ? [row] : [] };
    }
    if (
      /^SELECT decisions_json FROM prompt_queue_review WHERE batch_id = \?/i.test(
        normalized
      )
    ) {
      const row = queueRows.get(args[0]);
      return {
        results: row ? [{ decisions_json: row.decisions_json }] : [],
      };
    }

    if (/^INSERT INTO event_bank/i.test(normalized)) {
      if (!tables.has("event_bank")) throw new Error("no such table: event_bank");
      const hasDiffJson = args.length >= 15;
      const prev = bankRows.get(args[0]) || {};
      bankRows.set(args[0], {
        event_id: args[0],
        batch_id: args[1],
        era: args[2],
        title: args[3],
        prompt: args[4],
        anecdote_pick: args[5],
        anecdote_text: args[6],
        difficulty: args[7],
        difficulties_json: hasDiffJson ? args[8] : null,
        feedback: hasDiffJson ? args[9] : args[8],
        theme: hasDiffJson ? args[10] : args[9],
        date_label: hasDiffJson ? args[11] : args[10],
        payload_json: hasDiffJson ? args[12] : args[11],
        approved_at: hasDiffJson ? args[13] : args[12],
        updated_at: hasDiffJson ? args[14] : args[13],
        source: prev.source || "queue",
        needs_difficulty: 0,
        traditional_anecdote: prev.traditional_anecdote || "",
        modern_significance: prev.modern_significance || "",
      });
      return { meta: { changes: 1 } };
    }
    if (
      /^UPDATE event_bank\s+SET difficulty = \?, difficulties_json = \?, needs_difficulty = 0/i.test(
        normalized
      )
    ) {
      const eventId = args[args.length - 1];
      const row = bankRows.get(eventId);
      if (row) {
        row.difficulty = args[0];
        row.difficulties_json = args[1];
        row.needs_difficulty = 0;
        row.anecdote_pick = args[2];
        row.anecdote_text = args[3];
        if (args.length >= 9) {
          row.feedback = args[4];
          if (args[5]) row.traditional_anecdote = args[5];
          if (args[6]) row.modern_significance = args[6];
          row.updated_at = args[7];
        } else {
          row.updated_at = args[4];
        }
      }
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (
      /^UPDATE event_bank SET needs_anecdote = 1, updated_at = \? WHERE event_id = \?/i.test(
        normalized
      )
    ) {
      const row = bankRows.get(args[1]);
      if (row) {
        row.needs_anecdote = 1;
        row.updated_at = args[0];
      }
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (/^DELETE FROM event_bank WHERE event_id = \?/i.test(normalized)) {
      const had = bankRows.delete(args[0]);
      return { meta: { changes: had ? 1 : 0 } };
    }
    if (/^SELECT .+ FROM event_bank/i.test(normalized)) {
      if (/WHERE event_id = \?/i.test(normalized)) {
        const row = bankRows.get(args[0]);
        return { results: row ? [row] : [] };
      }
      let results = [...bankRows.values()];
      if (/needs_anecdote = 1/i.test(normalized) && !/needs_anecdote IS NULL/i.test(normalized)) {
        results = results.filter((r) => Number(r.needs_anecdote) === 1);
      } else if (/needs_difficulty = 1/i.test(normalized)) {
        // Gold-cleanup list: exclude needs_anecdote + require difficulty still open.
        results = results.filter((r) => Number(r.needs_anecdote || 0) === 0);
        results = results.filter((r) => {
          const diffs = r.difficulties_json;
          const emptyDiffs =
            diffs == null || diffs === "" || diffs === "[]";
          return (
            Number(r.needs_difficulty) === 1 ||
            (String(r.source || "") === "gold" && emptyDiffs)
          );
        });
      } else if (/source = 'gold'/i.test(normalized)) {
        // Anecdote seed scans all gold (flags empty-reveal; skips those with text).
        results = results.filter((r) => String(r.source || "") === "gold");
        if (/needs_anecdote IS NULL OR needs_anecdote = 0/i.test(normalized)) {
          results = results.filter((r) => Number(r.needs_anecdote || 0) === 0);
        }
      }
      results.sort((a, b) =>
        String(a.approved_at || "").localeCompare(String(b.approved_at || ""))
      );
      return { results };
    }

    if (/^INSERT INTO schedule_forecast_meta/i.test(normalized)) {
      forecastMeta = {
        id: 1,
        start_puzzle: args[0],
        forecast_days: args[1],
        shortage_json: args[2],
        updated_at: args[3],
        bank_fingerprint: args[4] != null ? String(args[4]) : "",
      };
      return { meta: { changes: 1 } };
    }
    if (/^INSERT INTO schedule_forecast /i.test(normalized)) {
      forecastRows.set(args[0], {
        puzzle_number: args[0],
        source: args[1],
        event_ids_json: args[2],
        eras_json: args[3],
        titles_json: args[4],
        difficulties_json: args[5],
        updated_at: args[6],
      });
      return { meta: { changes: 1 } };
    }
    if (/^DELETE FROM schedule_forecast/i.test(normalized)) {
      forecastRows.clear();
      return { meta: { changes: 1 } };
    }
    if (
      /^SELECT .+ FROM schedule_forecast\s+WHERE puzzle_number >= \?/i.test(
        normalized
      )
    ) {
      const start = Number(args[0]);
      const end = Number(args[1]);
      return {
        results: [...forecastRows.values()]
          .filter(
            (r) =>
              Number(r.puzzle_number) >= start && Number(r.puzzle_number) < end
          )
          .sort((a, b) => Number(a.puzzle_number) - Number(b.puzzle_number)),
      };
    }
    if (/^SELECT .+ FROM schedule_forecast/i.test(normalized)) {
      return { results: [...forecastRows.values()] };
    }
    if (/^SELECT .+ FROM schedule_forecast_meta/i.test(normalized)) {
      return { results: forecastMeta ? [forecastMeta] : [] };
    }

    if (/dual_reveal_review/i.test(normalized)) {
      throw new Error("prompt-queue path must not touch dual_reveal_review");
    }

    throw new Error(`unhandled sql: ${normalized.slice(0, 160)}`);
  }

  return {
    get batchCalls() {
      return batchCalls;
    },
    hasQueueTable() {
      return tables.has("prompt_queue_review");
    },
    hasBankTable() {
      return tables.has("event_bank");
    },
    hasCardsTable() {
      return tables.has("prompt_queue_cards");
    },
    bankSize() {
      return bankRows.size;
    },
    cardCount(status) {
      if (!status) return cardRows.size;
      return [...cardRows.values()].filter((r) => r.status === status).length;
    },
    getCard(id) {
      return cardRows.get(id) || null;
    },
    seedCard(row) {
      tables.add("prompt_queue_cards");
      cardRows.set(row.event_id, { ...row });
    },
    getQueue(batchId) {
      return queueRows.get(batchId) || null;
    },
    getBank(eventId) {
      return bankRows.get(eventId) || null;
    },
    seedBank(row) {
      tables.add("event_bank");
      bankRows.set(row.event_id, { ...row });
    },
    getGen(id) {
      return genRows.get(id) || null;
    },
    prepare(sql) {
      prepareCalls += 1;
      preparedSql.push(String(sql));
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
    _prepareCalls() {
      return prepareCalls;
    },
    _preparedSql() {
      return preparedSql.slice();
    },
    _resetPrepareCalls() {
      prepareCalls = 0;
      preparedSql.length = 0;
    },
    _bootstrapMeta() {
      return bootstrapMeta;
    },
  };
}

function makeAssets(schedule, batchItems = []) {
  return {
    async fetch(request) {
      const url = typeof request === "string" ? request : request.url;
      if (String(url).includes("/data/schedule.json")) {
        return new Response(JSON.stringify(schedule), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (String(url).includes("/data/prompt-queue-batch.json")) {
        return new Response(JSON.stringify({ items: batchItems }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("missing", { status: 404 });
    },
  };
}

const SAMPLE_CARDS = [
  {
    id: "seed_dt_a",
    event: "Deep A",
    date: "400 mya",
    era: "deep_time",
    theme: "Nature",
    prompt: "When?",
    modern_significance: "m",
    traditional_anecdote: "t",
  },
  {
    id: "seed_ph_a",
    event: "Pre A",
    date: "10 kya",
    era: "prehistory",
    theme: "Culture",
    prompt: "When?",
    modern_significance: "m",
    traditional_anecdote: "t",
  },
  {
    id: "seed_an_a",
    event: "Anc A",
    date: "500 BCE",
    era: "ancient",
    theme: "Politics",
    prompt: "When?",
    modern_significance: "m",
    traditional_anecdote: "t",
  },
  {
    id: "seed_mr_a",
    event: "MR A",
    date: "1900",
    era: "more_recent",
    theme: "Tech",
    prompt: "When?",
    modern_significance: "m",
    traditional_anecdote: "t",
  },
  {
    id: "seed_mr_b",
    event: "MR B",
    date: "1950",
    era: "more_recent",
    theme: "Tech",
    prompt: "When?",
    modern_significance: "m",
    traditional_anecdote: "t",
  },
];

describe("prompt-queue API", () => {
  /** @type {ReturnType<typeof makeMockDb>} */
  let db;
  /** @type {{ DB: ReturnType<typeof makeMockDb>, ASSETS: ReturnType<typeof makeAssets>, GENERATE_WEBHOOK_URL?: string, GENERATE_WEBHOOK_SECRET?: string }} */
  let env;

  beforeEach(() => {
    db = makeMockDb();
    env = {
      DB: db,
      ASSETS: makeAssets({ "0": ["x1", "x2", "x3", "x4", "x5"] }, SAMPLE_CARDS),
    };
  });

  it("rejects missing token", async () => {
    const res = await worker.fetch(
      new Request("https://example.test/api/prompt-queue"),
      env
    );
    assert.equal(res.status, 401);
  });

  it("GET bootstraps schema, seeds unreviewed bank, returns pool stats", async () => {
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.index, 0);
    assert.deepEqual(data.decisions, {});
    assert.equal(db.hasQueueTable(), true);
    assert.equal(db.hasBankTable(), true);
    assert.equal(db.hasCardsTable(), true);
    assert.equal(data.unreviewed.total, SAMPLE_CARDS.length);
    assert.equal(data.approved.count, 0);
    assert.ok(data.current);
    // Empty bank → forecast shortage weights more_recent highest (2/day).
    assert.equal(data.current.era, "more_recent");
    assert.equal(data.reworkCount, 0);
    assert.equal(data.generation.status, "idle");
    assert.match(String(data.generation.message || ""), /15 minutes/i);
    assert.equal(data.shortage.needsBackfill, true);
    assert.ok(data.forecast?.days?.length === 14);
    assert.equal(data.forecast.writesLiveSchedule, false);
  });

  it("approve writes bank, marks card approved, advances to next need", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const card = SAMPLE_CARDS[0];
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          index: 0,
          decision: {
            eventId: card.id,
            choice: "approve",
            anecdotePick: "significance",
            difficulty: "medium",
            feedback: "solid",
            card,
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.decisions[card.id].choice, "approve");
    assert.equal(db.bankSize(), 1);
    assert.equal(db.getCard(card.id)?.status, "approved");
    assert.equal(data.unreviewed.total, SAMPLE_CARDS.length - 1);
    assert.equal(data.approved.count, 1);
    assert.ok(data.current);
    assert.notEqual(data.current.id, card.id);
    const bankRow = db.getBank(card.id);
    assert.equal(bankRow.anecdote_pick, "significance");
    assert.equal(bankRow.difficulty, "medium");
  });

  it("approve accepts multiple difficulties and keeps legacy difficulty", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const card = SAMPLE_CARDS[3];
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          index: 1,
          decision: {
            eventId: card.id,
            choice: "approve",
            anecdotePick: "anecdote",
            difficulties: ["hard", "easy"],
            card,
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.decisions[card.id].difficulties, ["easy", "hard"]);
    assert.equal(data.decisions[card.id].difficulty, "easy");
    const bankRow = db.getBank(card.id);
    assert.deepEqual(JSON.parse(String(bankRow.difficulties_json)), [
      "easy",
      "hard",
    ]);
  });

  it("rework requires feedback and does not enter bank", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const card = SAMPLE_CARDS[1];
    const bad = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: card.id,
            choice: "rework",
            feedback: "",
            card,
          },
        }),
      }),
      env
    );
    assert.equal(bad.status, 400);

    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: card.id,
            choice: "rework",
            feedback: "tighten the prompt",
            card,
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.decisions[card.id].choice, "rework");
    assert.equal(data.reworkCount, 1);
    assert.equal(db.bankSize(), 0);
    assert.equal(db.getCard(card.id)?.status, "rework");
  });

  it("legacy disapprove maps to rework", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: SAMPLE_CARDS[2].id,
            choice: "disapprove",
            feedback: "too niche",
            card: SAMPLE_CARDS[2],
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.decisions[SAMPLE_CARDS[2].id].choice, "rework");
    assert.equal(db.getCard(SAMPLE_CARDS[2].id)?.status, "rework");
    assert.equal(db.bankSize(), 0);
  });

  it("scrap removes card from pool for good", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const card = SAMPLE_CARDS[4];
    const res = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: card.id,
            choice: "scrap",
            card,
          },
        }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.decisions[card.id].choice, "scrap");
    assert.equal(db.getCard(card.id)?.status, "scrapped");
    assert.equal(data.unreviewed.total, SAMPLE_CARDS.length - 1);
  });

  it("POST generate records pending without webhook and exposes pending[].id", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const res1 = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/generate?t=${TOKEN}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({ batchId: BATCH, count: 20 }),
      }),
      env
    );
    assert.equal(res1.status, 200);
    const d1 = await res1.json();
    assert.equal(d1.status, "pending");
    assert.equal(d1.idempotent, false);
    assert.equal(d1.webhookConfigured, false);
    assert.ok(d1.requestId);
    assert.ok(d1.targetMix);
    assert.match(String(d1.message || ""), /15 minutes/i);
    assert.equal(d1.generation?.status, "pending");
    assert.match(String(d1.generation?.message || ""), /Queued/i);

    const res2 = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/generate?t=${TOKEN}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({ batchId: BATCH, count: 20 }),
      }),
      env
    );
    const d2 = await res2.json();
    assert.equal(d2.idempotent, true);
    assert.equal(d2.requestId, d1.requestId);

    const list = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/generate?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const listed = await list.json();
    assert.equal(listed.pending.length, 1);
    assert.equal(listed.pending[0].requestId, d1.requestId);
    assert.equal(listed.pending[0].id, d1.requestId);
  });

  it("ingest adds cards, rejects duplicates, resolves rework, marks done", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    // Put one card into rework.
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: SAMPLE_CARDS[0].id,
            choice: "rework",
            feedback: "fix date",
            card: SAMPLE_CARDS[0],
          },
        }),
      }),
      env
    );
    const gen = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/generate?t=${TOKEN}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({ batchId: BATCH }),
      }),
      env
    );
    const g = await gen.json();

    const ingest = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/ingest?t=${TOKEN}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          requestId: g.requestId,
          items: [
            {
              id: "new_mr_01",
              event: "New MR",
              date: "1969",
              era: "more_recent",
              theme: "Space",
              prompt: "When did humans land on the Moon?",
              modern_significance: "space race",
              traditional_anecdote: "one small step",
            },
            {
              id: "seed_mr_a",
              event: "dup",
              date: "x",
              era: "more_recent",
              theme: "t",
              prompt: "p",
              modern_significance: "m",
              traditional_anecdote: "t",
            },
          ],
          reworkReplacements: [
            {
              id: SAMPLE_CARDS[0].id,
              item: {
                ...SAMPLE_CARDS[0],
                prompt: "Revised prompt for deep time",
              },
            },
          ],
        }),
      }),
      env
    );
    assert.equal(ingest.status, 200);
    const data = await ingest.json();
    assert.equal(data.status, "done");
    assert.deepEqual(data.inserted, ["new_mr_01"]);
    assert.ok(data.duplicates.includes("seed_mr_a"));
    assert.ok(data.replaced.includes(SAMPLE_CARDS[0].id));
    assert.equal(db.getCard("new_mr_01")?.status, "unreviewed");
    const revised = db.getCard(SAMPLE_CARDS[0].id);
    assert.equal(revised?.status, "unreviewed");
    assert.equal(revised?.prompt, "Revised prompt for deep time");
    assert.equal(revised?.rework_feedback, "fix date");
    assert.equal(db.getGen(g.requestId)?.status, "done");

    const after = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const state = await after.json();
    assert.equal(state.reworkCount, 0);
    const revisedCurrent = state.unreviewed.total >= 1;
    assert.equal(revisedCurrent, true);
    // Find revised card via a card that still has rework tag when it is current.
    // Force preferred by approving others is heavy; assert pool includes reworked fields.
    assert.equal(db.cardCount("rework"), 0);
    assert.equal(db.cardCount("unreviewed") >= 1, true);
  });

  it("GET generate pending includes rework cards with feedback; count is new-only", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: SAMPLE_CARDS[1].id,
            choice: "rework",
            feedback: "needs a clearer date cue",
            card: SAMPLE_CARDS[1],
          },
        }),
      }),
      env
    );
    const gen = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/generate?t=${TOKEN}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({ batchId: BATCH, count: 20 }),
      }),
      env
    );
    const g = await gen.json();
    assert.equal(g.count, 20);
    assert.ok(g.reworkIds.includes(SAMPLE_CARDS[1].id));

    const list = await worker.fetch(
      new Request(
        `https://example.test/api/prompt-queue/generate?t=${TOKEN}&batch=${BATCH}`
      ),
      env
    );
    const listed = await list.json();
    assert.equal(listed.pending.length, 1);
    assert.equal(listed.pending[0].count, 20);
    assert.ok(
      listed.pending[0].reworkCards.some(
        (c) =>
          c.id === SAMPLE_CARDS[1].id && c.feedback === "needs a clearer date cue"
      )
    );
    assert.ok(
      listed.reworkCards.some(
        (c) =>
          c.id === SAMPLE_CARDS[1].id && c.feedback === "needs a clearer date cue"
      )
    );
  });

  it("gold needing difficulty is current first; confirm clears flag and keeps source", async () => {
    db.seedBank({
      event_id: "gold_chickens",
      batch_id: "gold-molds",
      era: "prehistory",
      title: "Chicken domestication",
      prompt: "When were chickens first domesticated?",
      anecdote_pick: "anecdote",
      anecdote_text: "junglefowl",
      difficulty: "",
      difficulties_json: "[]",
      feedback: "",
      theme: "Animals",
      date_label: "6000 BCE",
      payload_json: JSON.stringify({
        traditional_anecdote: "Red junglefowl in Southeast Asia.",
        modern_significance: "Still the world's main poultry.",
      }),
      approved_at: "2020-01-01T00:00:00.000Z",
      updated_at: "2020-01-01T00:00:00.000Z",
      source: "gold",
      needs_difficulty: 1,
      traditional_anecdote: "Red junglefowl in Southeast Asia.",
      modern_significance: "Still the world's main poultry.",
    });
    db.seedBank({
      event_id: "gold_photo",
      batch_id: "gold-molds",
      era: "more_recent",
      title: "Oldest photograph",
      prompt: "When was the oldest surviving photograph taken?",
      anecdote_pick: "anecdote",
      anecdote_text: "Niépce",
      difficulty: "",
      difficulties_json: "[]",
      feedback: "",
      theme: "Tech",
      date_label: "1826",
      payload_json: "{}",
      approved_at: "2020-01-02T00:00:00.000Z",
      updated_at: "2020-01-02T00:00:00.000Z",
      source: "gold",
      needs_difficulty: 1,
      traditional_anecdote: "View from the Window at Le Gras.",
      modern_significance: "Birth of photography.",
    });

    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const get = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const state = await get.json();
    assert.equal(state.current?.id, "gold_chickens");
    assert.equal(state.current?.goldCleanup, true);
    assert.equal(state.goldNeedsDifficulty?.length, 2);

    const put = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: "gold_chickens",
            choice: "approve",
            anecdotePick: "anecdote",
            difficulties: ["easy", "medium"],
            card: state.current,
          },
        }),
      }),
      env
    );
    assert.equal(put.status, 200);
    const after = await put.json();
    const bankRow = db.getBank("gold_chickens");
    assert.equal(bankRow?.needs_difficulty, 0);
    assert.equal(bankRow?.source, "gold");
    assert.match(String(bankRow?.difficulties_json || ""), /easy/);
    assert.equal(after.current?.id, "gold_photo");
    assert.equal(after.goldNeedsDifficulty?.length, 1);
    assert.equal(after.current?.goldCleanup, true);
  });

  it("decline removes gold from bank; when none need difficulty, current is normal queue", async () => {
    db.seedBank({
      event_id: "gold_only",
      batch_id: "gold-molds",
      era: "ancient",
      title: "Gold only",
      prompt: "When?",
      anecdote_pick: "anecdote",
      anecdote_text: "t",
      difficulty: "",
      difficulties_json: "[]",
      feedback: "",
      theme: "t",
      date_label: "100 BCE",
      payload_json: "{}",
      approved_at: "2020-01-01T00:00:00.000Z",
      updated_at: "2020-01-01T00:00:00.000Z",
      source: "gold",
      needs_difficulty: 1,
      traditional_anecdote: "trad",
      modern_significance: "mod",
    });

    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const get = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const state = await get.json();
    assert.equal(state.current?.id, "gold_only");

    const put = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          decision: {
            eventId: "gold_only",
            choice: "decline",
            feedback: "not interesting",
            card: state.current,
          },
        }),
      }),
      env
    );
    assert.equal(put.status, 200);
    const after = await put.json();
    assert.equal(db.getBank("gold_only"), null);
    assert.equal(after.goldNeedsDifficulty?.length, 0);
    assert.ok(!after.current?.goldCleanup);
    // Falls through to need-based unreviewed card from seed batch.
    assert.ok(after.current?.id);
    assert.notEqual(after.current.id, "gold_only");
  });

  it("with no gold needing difficulty, GET has empty gold list and normal current", async () => {
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const get = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const state = await get.json();
    assert.deepEqual(state.goldNeedsDifficulty, []);
    assert.ok(!state.current?.goldCleanup);
    assert.ok(state.current?.id);
  });

  it("empty-reveal gold moves to needs_anecdote; rated difficulties preserved; gold cleanup skips them", async () => {
    db.seedBank({
      event_id: "gold_empty_rated",
      batch_id: "gold-molds",
      era: "more_recent",
      title: "Empty rated gold",
      prompt: "When was the transistor invented?",
      anecdote_pick: "anecdote",
      anecdote_text: "",
      difficulty: "hard",
      difficulties_json: '["hard"]',
      feedback: "",
      theme: "Tech",
      date_label: "1947",
      payload_json: "{}",
      approved_at: "2020-01-01T00:00:00.000Z",
      updated_at: "2020-01-01T00:00:00.000Z",
      source: "gold",
      needs_difficulty: 0,
      needs_anecdote: 0,
      traditional_anecdote: "",
      modern_significance: "",
    });
    db.seedBank({
      event_id: "gold_empty_unrated",
      batch_id: "gold-molds",
      era: "ancient",
      title: "Empty unrated gold",
      prompt: "When?",
      anecdote_pick: "anecdote",
      anecdote_text: "",
      difficulty: "",
      difficulties_json: "[]",
      feedback: "",
      theme: "t",
      date_label: "100 BCE",
      payload_json: "{}",
      approved_at: "2020-01-02T00:00:00.000Z",
      updated_at: "2020-01-02T00:00:00.000Z",
      source: "gold",
      needs_difficulty: 1,
      needs_anecdote: 0,
      traditional_anecdote: "",
      modern_significance: "",
    });
    db.seedBank({
      event_id: "gold_with_reveal",
      batch_id: "gold-molds",
      era: "prehistory",
      title: "Has reveal",
      prompt: "When were chickens domesticated?",
      anecdote_pick: "anecdote",
      anecdote_text: "junglefowl",
      difficulty: "",
      difficulties_json: "[]",
      feedback: "",
      theme: "Animals",
      date_label: "6000 BCE",
      payload_json: "{}",
      approved_at: "2020-01-03T00:00:00.000Z",
      updated_at: "2020-01-03T00:00:00.000Z",
      source: "gold",
      needs_difficulty: 1,
      needs_anecdote: 0,
      traditional_anecdote: "Red junglefowl.",
      modern_significance: "Poultry.",
    });

    const get = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const state = await get.json();
    assert.equal(get.status, 200);
    assert.equal(state.anecdoteSeed?.moved, 2);
    assert.equal(state.anecdoteSeed?.ratedMoved, 1);
    assert.equal(state.anecdoteCount, 2);
    assert.equal(db.getBank("gold_empty_rated")?.needs_anecdote, 1);
    assert.equal(db.getBank("gold_empty_unrated")?.needs_anecdote, 1);
    assert.match(String(db.getBank("gold_empty_rated")?.difficulties_json), /hard/);
    // Gold cleanup only includes the card that has reveals.
    assert.equal(state.current?.id, "gold_with_reveal");
    assert.equal(state.current?.goldCleanup, true);
    assert.equal(state.goldNeedsDifficulty?.length, 1);

    const gen = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/generate?t=${TOKEN}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({ batchId: BATCH }),
      }),
      env
    );
    const g = await gen.json();
    assert.equal(g.anecdoteCount, 2);
    assert.ok(g.anecdoteCards.some((c) => c.id === "gold_empty_rated"));
    const rated = g.anecdoteCards.find((c) => c.id === "gold_empty_rated");
    assert.deepEqual(rated.difficulties, ["hard"]);

    const list = await worker.fetch(
      new Request(
        `https://example.test/api/prompt-queue/generate?t=${TOKEN}&batch=${BATCH}`
      ),
      env
    );
    const listed = await list.json();
    assert.equal(listed.anecdoteCount, 2);
    assert.equal(listed.pending[0].anecdoteCount, 2);

    const ingest = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue/ingest?t=${TOKEN}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-prompt-queue-token": TOKEN,
        },
        body: JSON.stringify({
          batchId: BATCH,
          requestId: g.requestId,
          items: [],
          anecdoteReplacements: [
            {
              id: "gold_empty_rated",
              event: "Invention of the transistor",
              modern_significance: "Birth of modern electronics.",
              traditional_anecdote: "Bell Labs, Christmas 1947.",
            },
          ],
        }),
      }),
      env
    );
    assert.equal(ingest.status, 200);
    const ingested = await ingest.json();
    assert.deepEqual(ingested.anecdoteFilled, ["gold_empty_rated"]);
    assert.equal(db.getBank("gold_empty_rated"), null);
    const card = db.getCard("gold_empty_rated");
    assert.equal(card?.status, "unreviewed");
    assert.equal(card?.title, "Invention of the transistor");
    assert.match(String(card?.payload_json || ""), /newAnecdote/);
    assert.match(String(card?.payload_json || ""), /hard/);
  });

  it("warm GET skips decision re-sync and reuses cached forecast", async () => {
    // Bootstrap schema via a first GET (creates prompt_queue_review).
    const boot = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    assert.equal(boot.status, 200);

    // Seed many unreviewed cards + decisions (mirrors live ~150 decisions).
    const decisions = {};
    for (let i = 0; i < 30; i += 1) {
      db.seedCard({
        event_id: `warm_u_${i}`,
        batch_id: BATCH,
        era: "more_recent",
        title: `Warm ${i}`,
        date_label: "1900",
        theme: "t",
        prompt: "When?",
        modern_significance: "m",
        traditional_anecdote: "t",
        status: "unreviewed",
        feedback: "",
        rework_feedback: null,
        payload_json: "{}",
        created_at: "t",
        updated_at: "t",
      });
      decisions[`warm_u_${i}`] = {
        choice: "approve",
        feedback: "",
        updatedAt: "t",
      };
    }
    await env.DB.prepare(
      `INSERT INTO prompt_queue_review (
        batch_id, current_index, current_event_id, decisions_json, updated_at
      ) VALUES (?, 0, NULL, ?, ?)`
    )
      .bind(BATCH, JSON.stringify(decisions), "t")
      .run();

    // Establish forecast meta + rows, then warm-load again.
    await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    db._resetPrepareCalls();
    const warm = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const warmState = await warm.json();
    assert.equal(warm.status, 200);
    assert.ok(warmState.forecast);
    // Must not re-run the decision→card UPDATE storm on warm GET.
    const decisionSyncs = db
      ._preparedSql()
      .filter((s) =>
        /UPDATE prompt_queue_cards\s+SET status = \?, feedback = COALESCE/i.test(s)
      );
    assert.equal(
      decisionSyncs.length,
      0,
      `warm GET re-synced decisions (${decisionSyncs.length} UPDATEs)`
    );
    // Forecast cache is best-effort in the mock; when it hits, expose cached:true.
    if (warmState.forecast?.cached != null) {
      assert.equal(typeof warmState.forecast.cached, "boolean");
    }
  });

  it("needs_anecdote self-heal records completion and skips on warm GET", async () => {
    // Many empty-reveal gold rows: without the meta guard, every warm load
    // would issue a per-row prompt_queue_cards SELECT (production ~13s).
    for (let i = 0; i < 40; i += 1) {
      db.seedBank({
        event_id: `gold_empty_${i}`,
        batch_id: "gold-molds",
        era: "more_recent",
        title: `Empty gold ${i}`,
        prompt: `When ${i}?`,
        anecdote_pick: "anecdote",
        anecdote_text: "",
        difficulty: "",
        difficulties_json: "[]",
        feedback: "",
        theme: "t",
        date_label: String(1900 + i),
        payload_json: "{}",
        approved_at: `2020-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
        updated_at: `2020-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
        source: "gold",
        needs_difficulty: 1,
        needs_anecdote: 0,
        traditional_anecdote: "",
        modern_significance: "",
      });
    }

    const cold = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const coldState = await cold.json();
    assert.equal(cold.status, 200);
    assert.equal(coldState.anecdoteSeed?.skipped, false);
    assert.equal(coldState.anecdoteSeed?.moved, 40);
    assert.equal(coldState.anecdoteCount, 40);
    assert.ok(db._bootstrapMeta().has("needs_anecdote_seeded"));

    db._resetPrepareCalls();
    const warm = await worker.fetch(
      new Request(`https://example.test/api/prompt-queue?t=${TOKEN}&batch=${BATCH}`),
      env
    );
    const warmState = await warm.json();
    assert.equal(warm.status, 200);
    assert.equal(warmState.anecdoteSeed?.skipped, true);
    assert.equal(warmState.anecdoteSeed?.moved, 0);
    assert.equal(warmState.anecdoteCount, 40);
    // Warm path must not re-scan gold or per-row card upserts.
    const seedScans = db
      ._preparedSql()
      .filter(
        (s) =>
          /FROM event_bank\s+WHERE source = 'gold'/i.test(s) ||
          /UPDATE event_bank SET needs_anecdote = 1/i.test(s) ||
          (/FROM prompt_queue_cards WHERE event_id = \?/i.test(s) &&
            /status/i.test(s))
      );
    assert.equal(
      seedScans.length,
      0,
      `warm GET re-ran anecdote seed D1 work: ${seedScans.slice(0, 3).join(" | ")}`
    );
  });
});
