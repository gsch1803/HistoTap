#!/usr/bin/env node
/**
 * Event → HistoTap player prompt, using the compact prompt-taste pack.
 *
 * Usage:
 *   npm run generate:prompt -- --event "Jenner publishes smallpox vaccine" --year 1798
 *   npm run generate:prompt -- --event "..." --year 1796 --notes "..." --meta
 *   echo '{"title":"...","year":1796}' | npm run generate:prompt -- --stdin
 *   npm run generate:prompt -- --batch events.json --meta
 *
 * Optional LLM (OPENAI_API_KEY):
 *   npm run generate:prompt -- --event "..." --year 1798 --llm
 */

import { readFileSync } from "node:fs";
import { stdin as stdinStream } from "node:process";
import {
  DEFAULT_PACK_PATH,
  buildGenerationBrief,
  generatePromptForEvent,
  loadPromptTastePack,
  normalizeEventInput,
} from "./lib/promptTaste.mjs";

function printHelp() {
  console.log(`HistoTap prompt generator

Generate a player-facing date-guess prompt from an event, using
data/generator/prompt-taste-pack.json (not chat history).

Single event:
  node scripts/generate_prompt.mjs --event "TITLE" [--year YEAR] [--year-end Y] [--notes "..."]
  node scripts/generate_prompt.mjs --stdin   # JSON object on stdin
  node scripts/generate_prompt.mjs --batch path/to/events.json

Flags:
  --event <text>       Event title (required unless --stdin/--batch)
  --year <n|text>      Answer year / range start (metadata; usually omitted from prompt)
  --year-end <n|text>  Range end
  --year-range <text>  Freeform when label (e.g. "~15 kya")
  --notes <text>       Significance / clarifying notes
  --type <text>        Optional event type hint (science_tech, war, ...)
  --frame <text>       Force framing (invention, domestication, extinction, ...)
  --stdin              Read one JSON event (or {events:[...]}) from stdin
  --batch <file>       JSON array of events, or {events:[...]}
  --meta               Include flags / frame / pack metadata in JSON output
  --brief              Print the pack-derived generation brief only (no prompt draft)
  --llm                Call OpenAI with the compact brief (needs OPENAI_API_KEY)
  --pack <path>        Alternate taste pack path
  --help               Show this help

Output:
  Default: prompt string only (batch: one prompt per line)
  --meta: JSON with { prompt, flags, frame, ... }
`);
}

function parseArgs(argv) {
  const out = {
    event: null,
    year: null,
    yearEnd: null,
    yearRange: null,
    notes: null,
    type: null,
    frame: null,
    stdin: false,
    batch: null,
    meta: false,
    brief: false,
    llm: false,
    pack: DEFAULT_PACK_PATH,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v == null || v.startsWith("--")) {
        throw new Error(`Missing value after ${a}`);
      }
      return v;
    };
    switch (a) {
      case "--event":
        out.event = next();
        break;
      case "--year":
        out.year = next();
        break;
      case "--year-end":
      case "--yearEnd":
        out.yearEnd = next();
        break;
      case "--year-range":
      case "--yearRange":
        out.yearRange = next();
        break;
      case "--notes":
        out.notes = next();
        break;
      case "--type":
        out.type = next();
        break;
      case "--frame":
        out.frame = next();
        break;
      case "--stdin":
        out.stdin = true;
        break;
      case "--batch":
        out.batch = next();
        break;
      case "--meta":
        out.meta = true;
        break;
      case "--brief":
        out.brief = true;
        break;
      case "--llm":
        out.llm = true;
        break;
      case "--pack":
        out.pack = next();
        break;
      case "--help":
      case "-h":
        out.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${a}`);
    }
  }
  return out;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of stdinStream) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function asEventList(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && Array.isArray(parsed.events)) return parsed.events;
  if (parsed && (parsed.title || parsed.event || parsed.name)) return [parsed];
  throw new Error("Expected a JSON event object, array, or { events: [...] }");
}

async function openAiLlmFn(brief) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("--llm requires OPENAI_API_KEY");
  }
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const body = {
    model,
    temperature: 0.4,
    messages: [
      {
        role: "system",
        content:
          "You write HistoTap player prompts. Follow the brief exactly. Reply with ONLY the prompt string.",
      },
      { role: "user", content: brief },
    ],
  };
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OpenAI error ${res.status}: ${text.slice(0, 400)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenAI returned empty content");
  return String(content).trim().replace(/^["']|["']$/g, "");
}

function printResult(result, { meta, brief }) {
  if (brief) {
    console.log(result.brief || "(no brief; local generator)");
    return;
  }
  if (meta) {
    const { brief: _b, ...rest } = result;
    console.log(JSON.stringify(rest, null, 2));
  } else {
    console.log(result.prompt);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const pack = loadPromptTastePack(args.pack);
  const llmFn = args.llm ? openAiLlmFn : undefined;

  /** @type {object[]} */
  let events;
  if (args.batch) {
    events = asEventList(JSON.parse(readFileSync(args.batch, "utf8")));
  } else if (args.stdin) {
    const raw = await readStdin();
    if (!raw.trim()) throw new Error("stdin was empty");
    events = asEventList(JSON.parse(raw));
  } else if (args.event) {
    events = [
      {
        title: args.event,
        year: args.year,
        yearEnd: args.yearEnd,
        yearRange: args.yearRange,
        notes: args.notes,
        type: args.type,
        frame: args.frame,
      },
    ];
  } else {
    printHelp();
    process.exitCode = 1;
    return;
  }

  if (args.brief && !args.llm) {
    // Brief-only: print pack-derived instruction(s)
    const briefs = events.map((e) =>
      buildGenerationBrief(pack, normalizeEventInput(e))
    );
    if (events.length === 1) {
      console.log(briefs[0]);
    } else {
      console.log(
        JSON.stringify(
          events.map((e, i) => ({
            event: normalizeEventInput(e).title,
            brief: briefs[i],
          })),
          null,
          2
        )
      );
    }
    return;
  }

  const results = [];
  for (const e of events) {
    const result = await generatePromptForEvent(e, {
      pack,
      llm: Boolean(args.llm),
      llmFn,
    });
    results.push(result);
  }

  if (results.length === 1) {
    printResult(results[0], args);
  } else if (args.meta) {
    console.log(
      JSON.stringify(
        {
          pack: { id: pack.id, version: pack.version },
          results: results.map(({ brief: _b, ...r }) => r),
        },
        null,
        2
      )
    );
  } else {
    for (const r of results) console.log(r.prompt);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
