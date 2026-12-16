# Prompt generator (event → prompt)

Token-efficient CLI that turns an event (title, year/range, optional notes) into a HistoTap player-facing date-guess prompt, following Garrett’s prompt taste.

Companion to the taste-fit **event** generator ([PR #25](https://github.com/gsch1803/HistoTap/pull/25) / `npm run generate:events`). Both tools share `data/generator/`:

| Pack | Role |
| --- | --- |
| `data/generator/prompt-taste-pack.json` | Prompt-only rules + locked exemplars + lint (this tool) |
| `data/generator/taste-pack.json` | Event rubric + era quotas + shared prompt rules (event tool) |

## Why a pack?

Checklist chat history and full taste docs are too large to reload on every generation. This CLI loads a **compact** prompt pack (hard bans, style rules, framing notes, locked exemplars, lint patterns, and a short system brief) distilled from:

- Project store `docs/event-taste-profile.md` (Question prompt taste)
- Project store `docs/taste-summary.md` (Prompt taste)
- Locked / liked exemplars from Prompt Taste checklists (chicken / Marconi / oldest photograph, plus molds)

## Run

```bash
# Local draft (no API key)
npm run generate:prompt -- --event "Jenner publishes the cowpox vaccine method" --year 1798 --notes "Edward Jenner; smallpox vaccine publication"

# With metadata (flags / frame / pack version)
npm run generate:prompt -- --event "Qin unifies China" --year -221 --notes "first Chinese empire; model for later dynasties" --meta

# Stdin JSON
echo '{"title":"Oldest surviving photograph","year":1826,"notes":"marking the birth of photography"}' \
  | npm run generate:prompt -- --stdin --meta

# Batch (JSON array or { "events": [...] })
npm run generate:prompt -- --batch path/to/events.json --meta

# Inspect the pack-derived LLM brief only (still no chat history)
npm run generate:prompt -- --event "..." --year 1796 --brief

# Optional OpenAI pass (OPENAI_API_KEY); uses the compact brief as the user message
npm run generate:prompt -- --event "..." --year 1798 --notes "..." --llm --meta
```

`package.json` scripts:

| Script | Command |
| --- | --- |
| `generate:prompt` | `node scripts/generate_prompt.mjs` |
| `refresh:prompt-taste-pack` | `node scripts/refresh_prompt_taste_pack.mjs` |

## Output

- Default: the prompt string (batch: one per line)
- `--meta`: JSON including `prompt`, `flags` (framing + lint fixes/warnings), `frame`, `generator` (`local` or `llm`), and pack version

Local mode drafts from title/notes + framing heuristics, then runs pack lint (strip em dashes, fix `first invented` / `about N` / weasel `clearly`, warn on date-comparisons and year leakage). LLM mode sends only the compact brief + event fields. Prefer `--llm` for final player copy.

## Refresh the pack

```bash
# Validate only
npm run refresh:prompt-taste-pack -- --check

# Bump updatedAt after hand-edits
npm run refresh:prompt-taste-pack

# Merge extra locked/mold exemplars from a JSON file
npm run refresh:prompt-taste-pack -- --from path/to/extra-exemplars.json
```

When Project store taste docs change:

1. Distill new hard bans / framing / locked wording into `data/generator/prompt-taste-pack.json` (keep the JSON small; target ≪ full checklist dumps).
2. Optionally mirror durable prompt-rule deltas into the companion `taste-pack.json` `promptRules` array.
3. Run `npm run refresh:prompt-taste-pack -- --check`.
4. Commit the pack. Do **not** vendor chat transcripts into the repo.

## Tests

```bash
node --test tests/promptGenerator.test.mjs
```

## Relation to the event generator

- **Event generator:** novel events (+ optional prompts) with era quotas and novelty against seen batches.
- **This tool:** given an already-chosen event, write / lint the player prompt.

Separate PRs are fine; packs sit side by side under `data/generator/`.
