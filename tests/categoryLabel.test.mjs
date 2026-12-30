/**
 * Round-header category: always exactly one of the nine fixed categories.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import worker from "../worker/index.js";
import {
  bankRowToPlayableEvent,
  gameEraForAnswer,
  parseDateLabelToAnswer,
} from "../worker/committedSchedule.js";
import { parseGoldCatalog } from "../worker/goldImport.js";
import { TYPES } from "../src/config.js";
import {
  TYPE_LABELS,
  categoryKeyForItem,
  categoryLabelForItem,
  primaryTypeKey,
  themeSegments,
  withFixedCategory,
} from "../src/categoryLabel.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const readJson = (path) => JSON.parse(read(path));

const staticEvents = (() => {
  const data = readJson("data/events.json");
  return Array.isArray(data) ? data : data.events;
})();

function queueCard(extra = {}) {
  return {
    id: "q1",
    title: "",
    event: "When did something happen?",
    answer: { amount: 1500, unit: "CE" },
    era: "recent",
    queue_era: "more_recent",
    difficulty: "easy",
    pool: "event_bank",
    ...extra,
  };
}

describe("fixed category set", () => {
  it("matches TYPES and covers every static schedule day", () => {
    assert.deepEqual(Object.keys(TYPE_LABELS), [...TYPES]);
    const byId = new Map(staticEvents.map((e) => [e.id, e]));
    for (const ids of Object.values(readJson("data/schedule.json"))) {
      for (const id of ids) {
        const item = byId.get(id);
        assert.equal(categoryKeyForItem(item), item.type, id);
      }
    }
  });

  it("leaves every static event's category unchanged", () => {
    for (const item of staticEvents) {
      assert.equal(categoryKeyForItem(item), item.type, item.id);
    }
  });
});

describe("theme strings", () => {
  it("splits on common separators", () => {
    assert.deepEqual(
      themeSegments("War / trade, art & law and faith · myth; music | sport"),
      ["war", "trade", "art", "law", "faith", "myth", "music", "sport"]
    );
  });

  it("maps known keys and labels", () => {
    assert.equal(primaryTypeKey("natural_history"), "natural_history");
    assert.equal(primaryTypeKey("Science & tech"), "science_tech");
    assert.equal(primaryTypeKey("Science and tech"), "science_tech");
  });

  it("collapses queue themes in either spelling", () => {
    const cases = {
      "Natural history / disasters / extinctions": "natural_history",
      natural_history_disasters_extinctions: "natural_history",
      "Wars / power / borders": "war",
      wars_power_borders: "war",
      "Science / medicine": "science_tech",
      tech_materials_energy: "science_tech",
      "Religion / law / philosophy": "religion",
      "Exploration / exchange / trade": "exploration",
      "Social change": "politics",
      everyday_firsts_infrastructure: "culture",
    };
    for (const [theme, key] of Object.entries(cases)) {
      assert.equal(primaryTypeKey(theme), key, theme);
    }
  });

  it("takes the first recognized category from a joined label", () => {
    for (const sep of [", ", " & ", " and ", " · ", "/", " + ", "; ", " | "]) {
      assert.equal(primaryTypeKey(`Trade${sep}War`), "economy", sep);
    }
    assert.equal(primaryTypeKey("Misc, Politics"), "politics");
    assert.equal(primaryTypeKey(["Religion", "War"]), "religion");
  });
});

describe("categoryKeyForItem", () => {
  it("uses the card's text inside a broad theme", () => {
    assert.equal(
      categoryKeyForItem(
        queueCard({
          type: "Wars / power / borders",
          event: "When did the Russian Revolution begin, toppling the tsar?",
        })
      ),
      "politics"
    );
    assert.equal(
      categoryKeyForItem(
        queueCard({
          type: "Religion / law / philosophy",
          event: "When was the Code of Ur-Nammu issued, the oldest law code?",
        })
      ),
      "politics"
    );
  });

  it("puts deep-time cards in natural history", () => {
    assert.equal(
      categoryKeyForItem(
        queueCard({
          type: "Ancient / deep-time / human prehistory foundations",
          event: "When did mitochondria become partners inside cells?",
          answer: { amount: 1.8, unit: "bya" },
          queue_era: "deep_time",
        })
      ),
      "natural_history"
    );
  });

  it("infers a category for gold cards with the placeholder type", () => {
    assert.equal(
      categoryKeyForItem(
        queueCard({
          id: "gold_x",
          type: "culture",
          event: "When did the American Civil War begin, marked by fire on Fort Sumter?",
        })
      ),
      "war"
    );
    assert.equal(
      categoryKeyForItem(
        queueCard({ type: "culture", event: "When did the American Civil War begin?" })
      ),
      "culture"
    );
  });

  it("never displays raw or unknown theme text", () => {
    const labels = new Set(Object.values(TYPE_LABELS));
    for (const type of [
      "",
      null,
      undefined,
      42,
      {},
      "constructor",
      "toString",
      "short theme tag",
      "Weird & wacky",
      ["a", "b"],
    ]) {
      assert.ok(labels.has(categoryLabelForItem(queueCard({ type }))), String(type));
    }
    assert.ok(labels.has(categoryLabelForItem(null)));
  });

  it("maps every queued and gold card, and serving is stable", () => {
    const queued = readJson("data/prompt-queue-batch.json").items.map((c) => ({
      id: c.id,
      title: c.event,
      event: c.prompt,
      type: c.theme,
      queue_era: c.era,
      date: c.date,
    }));
    const gold = parseGoldCatalog(
      read("data/gold/gold-prompts.md"),
      read("data/gold/gold-anecdotes.md"),
      readJson("data/gold/gold-dates.json").dates
    ).map((g) => ({
      id: g.id,
      title: g.title,
      event: g.prompt,
      type: "culture",
      queue_era: g.era,
      date: g.date_label,
    }));
    assert.ok(queued.length > 0 && gold.length > 0);
    for (const { date, ...card } of [...queued, ...gold]) {
      const answer = parseDateLabelToAnswer(date);
      const item = { ...card, answer, era: answer ? gameEraForAnswer(answer) : "" };
      const served = withFixedCategory(item);
      assert.ok(TYPES.includes(served.type), card.id);
      assert.equal(item.type, card.type);
      assert.equal(categoryKeyForItem(served), served.type, card.id);
    }
  });

  it("drops a separate theme field from the served copy", () => {
    const item = queueCard({ theme: "Trade, War" });
    const served = withFixedCategory(item);
    assert.equal(served.type, "economy");
    assert.equal("theme" in served, false);
    assert.equal(item.theme, "Trade, War");
  });
});

describe("GET /api/puzzle", () => {
  it("serves one fixed category for days committed with raw themes", async () => {
    const themes = [
      ["Wars / power / borders", "easy", "1944", "When did the Battle of the Bulge begin?"],
      ["Social change", "easy", "1920", "When was the Nineteenth Amendment ratified?"],
      ["Ancient / deep-time / human prehistory foundations", "medium", "~2560 BCE", "When was the Great Pyramid of Giza completed for the pharaoh Khufu?"],
      ["natural_history_disasters_extinctions", "hard", "~444 million years ago", "When did the extinction happen?"],
      ["Trade & exploration", "hard", "1500", "When did merchants arrive?"],
    ];
    const events = themes.map(([theme, difficulty, date, prompt], i) =>
      bankRowToPlayableEvent(
        {
          event_id: `c${i}`,
          era: "more_recent",
          title: `Card ${i}`,
          prompt,
          theme,
          date_label: date,
          anecdote_text: "Story",
        },
        difficulty
      )
    );
    const stored = JSON.stringify(events);
    const row = {
      puzzle_number: 20,
      event_ids_json: JSON.stringify(events.map((e) => e.id)),
      events_json: stored,
      source: "bank",
      unreviewed_ids_json: "[]",
      meta_json: "{}",
      committed_at: "2026-12-29T03:32:11.022Z",
      updated_at: "2026-12-29T03:32:11.022Z",
    };
    const writes = [];
    const DB = {
      prepare(sql) {
        const stmt = {
          bind: () => stmt,
          first: async () => (/FROM committed_schedule/.test(sql) ? row : null),
          all: async () => ({ results: [] }),
          run: async () => {
            if (/(INSERT|UPDATE|DELETE)[\s\S]*committed_schedule/i.test(sql)) writes.push(sql);
            return { meta: { changes: 0 } };
          },
        };
        return stmt;
      },
      batch: async (stmts) => Promise.all(stmts.map((s) => s.run())),
    };
    const ASSETS = { fetch: async () => Response.json({}) };

    const res = await worker.fetch(
      new Request("https://example.test/api/puzzle?n=20"),
      { DB, ASSETS },
      { waitUntil() {} }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(
      body.items.map((i) => i.type),
      ["war", "politics", "politics", "natural_history", "economy"]
    );
    assert.deepEqual(writes, []);
  });
});
