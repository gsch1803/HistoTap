/**
 * Gold catalog parse/import classification + ingest near-duplicate signals.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parseGoldCatalog,
  classifyGoldAgainstExisting,
  ensureGoldBankImport,
  ensureGoldDeclinedSchema,
} from "../worker/goldImport.js";
import {
  scoreNearDuplicate,
  findNearDuplicate,
  TOKEN_OVERLAP_MIN,
  TOKEN_JACCARD_MIN,
  RECENT_YEAR_DELTA_MAX,
  DEEP_TIME_RATIO_MAX,
} from "../worker/nearDuplicate.js";
import {
  buildGeneratorContextEntries,
  formatGeneratorContextText,
} from "../worker/generatorContext.js";
import { recordDeclinedEvent, seedDeclinedFromScrapped } from "../worker/declinedEvents.js";
import { queueEraFromDateLabel, normalizedEventKey } from "../worker/eventNormalize.js";
import { CARD_STATUS } from "../worker/promptQueueCore.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const promptsMd = readFileSync(join(root, "data/gold/gold-prompts.md"), "utf8");
const anecdotesMd = readFileSync(
  join(root, "data/gold/gold-anecdotes.md"),
  "utf8"
);
const datesJson = JSON.parse(
  readFileSync(join(root, "data/gold/gold-dates.json"), "utf8")
);

function makeDb() {
  /** @type {Map<string, Record<string, unknown>>} */
  const bank = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const cards = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const declined = new Map();
  /** @type {Record<string, unknown> | null} */
  let goldMeta = null;
  /** @type {Map<string, Record<string, unknown>>} */
  const bootstrap = new Map();

  function exec(sql, args = []) {
    const n = String(sql).replace(/\s+/g, " ").trim();
    if (/^CREATE TABLE IF NOT EXISTS/i.test(n) || /^CREATE INDEX IF NOT EXISTS/i.test(n)) {
      return { meta: { changes: 0 } };
    }
    if (/^ALTER TABLE/i.test(n)) return { meta: { changes: 0 } };
    if (/FROM prompt_queue_bootstrap_meta WHERE key = /i.test(n)) {
      const row = bootstrap.get(String(args[0]));
      return { results: row ? [row] : [] };
    }
    if (/^INSERT INTO prompt_queue_bootstrap_meta/i.test(n)) {
      bootstrap.set(String(args[0]), {
        key: args[0],
        value: args[1],
        updated_at: args[2],
      });
      return { meta: { changes: 1 } };
    }
    if (/FROM gold_import_meta WHERE id = 1/i.test(n)) {
      return { results: goldMeta ? [goldMeta] : [] };
    }
    if (/^INSERT INTO gold_import_meta/i.test(n)) {
      goldMeta = {
        id: 1,
        imported_at: args[0],
        report_json: args[1],
        updated_at: args[2],
      };
      return { meta: { changes: 1 } };
    }
    if (/^INSERT INTO event_bank/i.test(n)) {
      const id = String(args[0]);
      if (bank.has(id)) return { meta: { changes: 0 } };
      bank.set(id, {
        event_id: id,
        batch_id: args[1],
        era: args[2],
        title: args[3],
        prompt: args[4],
        anecdote_pick: args[5],
        anecdote_text: args[6],
        date_label: args[7],
        payload_json: args[8],
        approved_at: args[9],
        updated_at: args[10],
        source: args[11],
        needs_difficulty: 1,
        normalized_key: args[12],
        traditional_anecdote: args[13],
        modern_significance: args[14],
        difficulty: "",
        difficulties_json: "[]",
      });
      return { meta: { changes: 1 } };
    }
    if (/FROM event_bank/i.test(n) && /SELECT/i.test(n)) {
      return { results: [...bank.values()] };
    }
    if (/FROM prompt_queue_cards WHERE status = \?/i.test(n)) {
      return {
        results: [...cards.values()].filter((c) => c.status === args[0]),
      };
    }
    if (/FROM prompt_queue_cards/i.test(n) && /SELECT/i.test(n)) {
      return { results: [...cards.values()] };
    }
    if (/^INSERT INTO declined_events/i.test(n)) {
      declined.set(String(args[0]), {
        id: args[0],
        title: args[1],
        date_label: args[2],
        era: args[3],
        normalized_key: args[4],
        feedback: args[5],
        payload_json: args[6],
        declined_at: args[7],
        updated_at: args[8],
      });
      return { meta: { changes: 1 } };
    }
    if (/FROM declined_events/i.test(n)) {
      return { results: [...declined.values()] };
    }
    throw new Error(`unhandled sql: ${n.slice(0, 140)}`);
  }

  return {
    bank,
    cards,
    declined,
    get goldMeta() {
      return goldMeta;
    },
    prepare(sql) {
      return {
        _sql: sql,
        _args: [],
        bind(...a) {
          this._args = a;
          return this;
        },
        run() {
          return Promise.resolve(exec(this._sql, this._args));
        },
        all() {
          return Promise.resolve(exec(this._sql, this._args));
        },
        async first() {
          const out = exec(this._sql, this._args);
          return out.results?.[0] || null;
        },
      };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

describe("gold catalog parse", () => {
  it("parses all gold prompts and joins anecdotes/dates", () => {
    const catalog = parseGoldCatalog(promptsMd, anecdotesMd, datesJson.dates);
    assert.ok(catalog.length >= 100, `expected ~106, got ${catalog.length}`);
    const jenner = catalog.find((e) => e.moldId === "n23_jenner_vaccination");
    assert.ok(jenner);
    assert.match(String(jenner.prompt), /Jenner/);
    assert.ok(String(jenner.traditional_anecdote).includes("Phipps"));
    assert.equal(jenner.anecdote_pick, "anecdote");
    assert.ok(jenner.date_label);
    assert.ok(jenner.needs_difficulty);
  });

  it("preselects traditional when both reveals exist", () => {
    const catalog = parseGoldCatalog(promptsMd, anecdotesMd, datesJson.dates);
    const temple = catalog.find((e) => e.moldId === "dual_second_temple_70");
    assert.ok(temple);
    assert.ok(temple.traditional_anecdote);
    assert.ok(temple.modern_significance);
    assert.equal(temple.anecdote_pick, "anecdote");
  });
});

describe("gold import against existing", () => {
  it("skips exact duplicates and flags near-matches", () => {
    const catalog = parseGoldCatalog(promptsMd, anecdotesMd, datesJson.dates);
    const one = catalog.find((e) => e.moldId === "n29_gutenberg");
    assert.ok(one);
    const dup = classifyGoldAgainstExisting(one, [
      {
        id: "gold_n29_gutenberg",
        title: one.title,
        date_label: one.date_label,
        normalized_key: one.normalized_key,
      },
    ]);
    assert.equal(dup.kind, "duplicate");

    const near = classifyGoldAgainstExisting(one, [
      {
        id: "other",
        title: "Gutenberg movable-type printing in Europe",
        date_label: "1455",
        prompt: one.prompt,
      },
    ]);
    assert.equal(near.kind, "near");
  });

  it("imports idempotently into empty bank", async () => {
    const db = makeDb();
    const env = { DB: db };
    await ensureGoldDeclinedSchema(env);
    const catalog = parseGoldCatalog(promptsMd, anecdotesMd, datesJson.dates);
    const first = await ensureGoldBankImport(env, undefined, {
      catalog,
      existingRows: [],
      force: true,
    });
    assert.equal(first.ran, true);
    assert.ok(first.report.imported > 50);
    const second = await ensureGoldBankImport(env, undefined, {
      catalog,
      existingRows: [],
      force: false,
    });
    assert.equal(second.ran, false);
    assert.equal(second.reason, "already_imported");
  });
});

describe("near-duplicate guard", () => {
  it("flags Cannae variants as near-duplicates", () => {
    const existing = {
      id: "battle_cannae",
      title: "Battle of Cannae",
      prompt: "When was the Battle of Cannae fought?",
      date: "216 BCE",
      status: "bank",
    };
    const candidate = {
      id: "hannibal_cannae",
      title: "Hannibal destroys Romans at Cannae",
      prompt: "When did Hannibal destroy the Romans at Cannae?",
      date: "216 BCE",
    };
    const score = scoreNearDuplicate(candidate, existing);
    assert.equal(score.isNear, true);
    assert.ok(score.sharedProperNouns.includes("cannae"));
  });

  it("allows Thermopylae vs Plataea", () => {
    const existing = {
      id: "thermopylae",
      title: "Battle of Thermopylae",
      prompt: "When was the Battle of Thermopylae fought?",
      date: "480 BCE",
      status: "bank",
    };
    const candidate = {
      id: "plataea",
      title: "Battle of Plataea",
      prompt: "When was the Battle of Plataea fought?",
      date: "479 BCE",
    };
    const hit = findNearDuplicate(candidate, [existing]);
    assert.equal(hit, null);
  });

  it("documents chosen thresholds", () => {
    assert.equal(TOKEN_OVERLAP_MIN, 0.45);
    assert.equal(TOKEN_JACCARD_MIN, 0.35);
    assert.equal(RECENT_YEAR_DELTA_MAX, 5);
    assert.equal(DEEP_TIME_RATIO_MAX, 1.5);
  });
});

describe("generator context + declined", () => {
  it("builds a no-repeat list covering all pools", () => {
    const entries = buildGeneratorContextEntries({
      staticEvents: [
        { id: "s1", title: "Static A", date: "1066", era: "more_recent" },
      ],
      committed: [
        {
          source: "bank",
          events: [
            {
              id: "c1",
              title: "Committed B",
              date_label: "1492",
              queue_era: "more_recent",
            },
          ],
        },
      ],
      bank: [
        {
          event_id: "g1",
          title: "Gold C",
          date_label: "1800",
          era: "more_recent",
          source: "gold",
        },
      ],
      unreviewed: [
        { id: "u1", event: "Unreviewed D", date: "1900", era: "more_recent" },
      ],
      rework: [
        { id: "r1", event: "Rework E", date: "1910", era: "more_recent" },
      ],
      declined: [
        {
          id: "d1",
          title: "Declined F",
          date: "1920",
          era: "more_recent",
          normalizedKey: normalizedEventKey("Declined F", "1920"),
        },
      ],
    });
    assert.equal(entries.length, 6);
    const text = formatGeneratorContextText(entries);
    assert.match(text, /no-repeat/);
    assert.match(text, /Declined F/);
    assert.match(text, /bank_gold/);
  });

  it("seeds declined_events from scrapped cards", async () => {
    const db = makeDb();
    db.cards.set("scrap1", {
      event_id: "scrap1",
      title: "Boring event",
      date_label: "1900",
      era: "more_recent",
      feedback: "uninteresting",
      payload_json: "{}",
      status: CARD_STATUS.scrapped,
      updated_at: "2026-12-29T00:00:00.000Z",
    });
    const env = { DB: db };
    const result = await seedDeclinedFromScrapped(env);
    assert.equal(result.seeded, 1);
    assert.ok(db.declined.has("scrap1"));
    await recordDeclinedEvent(env, {
      id: "scrap1",
      title: "Boring event",
      date_label: "1900",
      era: "more_recent",
      feedback: "still uninteresting",
    });
    assert.equal(db.declined.get("scrap1").feedback, "still uninteresting");
  });
});

describe("queue era inference", () => {
  it("maps mya / BCE / CE into queue buckets", () => {
    assert.equal(queueEraFromDateLabel("~444 million years ago").era, "deep_time");
    assert.equal(queueEraFromDateLabel("~10000 years ago").era, "prehistory");
    assert.equal(queueEraFromDateLabel("480 BCE").era, "ancient");
    assert.equal(queueEraFromDateLabel("1066").era, "more_recent");
  });
});
