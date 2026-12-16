import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  DEFAULT_PACK_PATH,
  buildGenerationBrief,
  draftPromptLocally,
  generatePromptForEvent,
  lintPrompt,
  loadPromptTastePack,
  normalizeEventInput,
} from "../scripts/lib/promptTaste.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("prompt-taste-pack", () => {
  it("loads and stays compact", () => {
    const pack = loadPromptTastePack(DEFAULT_PACK_PATH);
    assert.equal(pack.id, "prompt-taste-pack");
    assert.ok(pack.lockedExemplars.length >= 3);
    assert.ok(pack.compactSystemBrief.includes("em dash") || pack.compactSystemBrief.includes("em dashes"));
    assert.ok(JSON.stringify(pack).length < 20_000);
  });
});

describe("normalizeEventInput", () => {
  it("accepts title/year/notes", () => {
    const e = normalizeEventInput({
      title: "Jenner vaccine publication",
      year: 1798,
      notes: "Edward Jenner; smallpox",
    });
    assert.equal(e.title, "Jenner vaccine publication");
    assert.equal(e.year, 1798);
  });

  it("accepts event + answer.year", () => {
    const e = normalizeEventInput({
      event: "Sputnik 1",
      answer: { year: 1957 },
    });
    assert.equal(e.title, "Sputnik 1");
    assert.equal(e.year, 1957);
  });
});

describe("lintPrompt", () => {
  it("strips em dashes and first invented", () => {
    const pack = loadPromptTastePack();
    const { prompt, flags } = lintPrompt(
      "When was paper first invented — in China clearly about 100 times?",
      pack
    );
    assert.ok(!/[—–]/.test(prompt));
    assert.ok(!/first invented/i.test(prompt));
    assert.ok(!/clearly/i.test(prompt));
    assert.ok(flags.includes("fixed:em_dash"));
    assert.ok(flags.includes("fixed:first_invented"));
    assert.ok(flags.includes("fixed:weasel_clearly"));
    assert.ok(flags.includes("fixed:about_quantity"));
  });

  it("warns on date-compare wording", () => {
    const pack = loadPromptTastePack();
    const { flags } = lintPrompt(
      "When was Korean metal type used, centuries before Gutenberg?",
      pack
    );
    assert.ok(flags.includes("warn:date_compare"));
  });
});

describe("draftPromptLocally", () => {
  it("builds domestication framing with notes", () => {
    const pack = loadPromptTastePack();
    const { prompt, flags } = draftPromptLocally(
      {
        title: "chickens",
        notes: "from wild red junglefowl in Southeast Asia",
      },
      pack
    );
    assert.match(prompt, /^When were /);
    assert.match(prompt, /first domesticated/);
    assert.match(prompt, /junglefowl/);
    assert.ok(flags.some((f) => f.startsWith("frame:")));
  });

  it("builds a clarify+significance ask for short titles", () => {
    const pack = loadPromptTastePack();
    const { prompt } = draftPromptLocally(
      {
        title: "Qin unify China",
        notes: "first Chinese empire, setting the model for later dynasties",
      },
      pack
    );
    assert.match(prompt, /^When /);
    assert.match(prompt, /\?$/);
    assert.ok(!/[—–]/.test(prompt));
  });
});

describe("buildGenerationBrief", () => {
  it("includes north-star bans and event fields without dumping history", () => {
    const pack = loadPromptTastePack();
    const brief = buildGenerationBrief(pack, {
      title: "Marconi practical wireless",
      year: 1895,
      notes: "Guglielmo Marconi; first radio communication signals",
    });
    assert.match(brief, /em dash/i);
    assert.match(brief, /Marconi practical wireless/);
    assert.ok(!brief.includes("taste-checklist-prompts-v5"));
    assert.ok(brief.length < 6000);
  });
});

describe("generatePromptForEvent", () => {
  it("returns prompt + flags metadata", async () => {
    const result = await generatePromptForEvent({
      title: "oldest surviving photograph",
      year: 1826,
      notes: "marking the birth of photography",
    });
    assert.equal(typeof result.prompt, "string");
    assert.ok(result.prompt.endsWith("?"));
    assert.ok(Array.isArray(result.flags));
    assert.equal(result.pack.id, "prompt-taste-pack");
  });
});

describe("CLI", () => {
  it("generate:prompt prints a prompt string", () => {
    const r = spawnSync(
      process.execPath,
      [
        join(root, "scripts/generate_prompt.mjs"),
        "--event",
        "wheel invented",
        "--frame",
        "invention",
      ],
      { encoding: "utf8" }
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout.trim(), /^When /);
    assert.match(r.stdout.trim(), /\?$/);
  });

  it("generate:prompt --meta returns JSON flags", () => {
    const r = spawnSync(
      process.execPath,
      [
        join(root, "scripts/generate_prompt.mjs"),
        "--event",
        "chickens",
        "--notes",
        "from wild red junglefowl in Southeast Asia",
        "--frame",
        "domestication",
        "--meta",
      ],
      { encoding: "utf8" }
    );
    assert.equal(r.status, 0, r.stderr);
    const json = JSON.parse(r.stdout);
    assert.ok(json.prompt.includes("domesticated"));
    assert.ok(Array.isArray(json.flags));
  });

  it("refresh --check passes", () => {
    const r = spawnSync(
      process.execPath,
      [join(root, "scripts/refresh_prompt_taste_pack.mjs"), "--check"],
      { encoding: "utf8" }
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^OK /);
  });
});
