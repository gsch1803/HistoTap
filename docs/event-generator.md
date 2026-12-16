# Taste-fit event / prompt generator

Token-efficient system for drafting **novel** HistoTap candidate events with prompts that match Garrett’s taste — without stuffing the full chat history or 20KB+ profile into every model call.

## What it loads

| Artifact | Path | Role |
| --- | --- | --- |
| Compact taste pack | [`data/generator/taste-pack.json`](../data/generator/taste-pack.json) | Distilled rubric, hard yes/no, **structured bans**, `bannedEvents`, prompt rules, era quotas |
| Seen-events index | [`data/generator/seen-events.json`](../data/generator/seen-events.json) | Ids / titles / aliases from checklist rounds + repo pools + feedback |
| Feedback log | [`data/generator/feedback-log.json`](../data/generator/feedback-log.json) | Append-only quick feedback (“too obscure”, etc.) |
| Output batches | `data/generator/out/` | JSON (+ optional markdown), plus the compact prompt files used for the call |

Shares `data/generator/` with the prompt CLI ([PR #26](https://github.com/gsch1803/HistoTap/pull/26) / `prompt-taste-pack.json`). Full profiles stay in the Project store; refresh the pack/index when those change — do not paste them into the model each time.

## Quick feedback → next generate

When Garrett says an event is **too obscure** (or similar), ingest it so the next run bans that title and reinforces the pack filter:

```bash
npm run generate:events:feedback -- --title "Battle of the Granicus" --tag obscure
# shorthand:
npm run generate:events:feedback -- "too obscure: Battle of the Granicus"
# batch JSON array / { "entries": [...] }:
npm run generate:events:feedback -- --from path/to/feedback.json

# immediately usable — no extra rebuild required
npm run generate:events -- --n 10 --md
```

What that updates:

1. `taste-pack.json` — ensures the matching **ban** rule is in `hardNo`, appends to `bannedEvents`
2. `seen-events.json` — novelty block so the same title/id cannot return
3. `feedback-log.json` — durable append-only record (also re-merged on `generate:events:seen`)

Useful tags: `obscure`, `discovery_theater`, `near_dupe`, `soft`, `too_modern`, `shock_satellite` (aliases like `too obscure` / `specialist` resolve automatically).

## Era quotas

When generating `N` candidates, counts use largest-remainder allocation:

| Era | Share |
| --- | ---: |
| Deep time | ~20% |
| Prehistory | ~20% |
| Ancient | ~20% |
| More recent | ~40% |

Example: `--n 10` → 2 / 2 / 2 / 4.

## How to run

```bash
# Refresh the seen index (checklists + repo event/prompt pools)
npm run generate:events:seen
# Or with an explicit checklists folder:
npm run generate:events:seen -- --docs-dir /path/to/taste-docs

# Emit compact prompt only (no API key needed)
npm run generate:events -- --n 10 --emit-prompt

# Live generation (needs OPENAI_API_KEY)
export OPENAI_API_KEY=…
npm run generate:events -- --n 10 --md

# After a manual/chat model response, filter + write a batch
npm run generate:events -- --apply response.json --n 10 --md
```

Outputs land under `data/generator/out/`:

- `<batchId>.json` — accepted candidates + rejection notes
- `<batchId>.md` — review markdown (with `--md`)
- `<batchId>.system.txt` / `.user.txt` / `.request.json` — the compact prompt actually used

### Candidate shape

```json
{
  "id": "gen_example",
  "era": "More recent",
  "title": "Short event title",
  "year": { "amount": 1455, "unit": "CE", "label": "1455 CE" },
  "yearRange": {
    "minAmount": 30,
    "maxAmount": 33,
    "unit": "CE",
    "label": "30–33 CE"
  },
  "prompt": "When…?",
  "theme": "tech",
  "why": "One-line structural significance"
}
```

`yearRange` is optional (post [#23](https://github.com/gsch1803/HistoTap/pull/23) scoring windows). Prompts must follow taste rules (no em dashes, efficient cue + significance). Mechanical lint rejects em dashes, `first invented`, `clearly`, and `centuries before…` unless you pass `--allow-lint`.

## Refresh taste pack

1. Update the durable profile / summary in the Project store (`event-taste-profile.md`, `taste-summary.md`) when votes change the rubric.
2. Edit [`data/generator/taste-pack.json`](../data/generator/taste-pack.json) to match — keep it **compact** (rules + exemplars, not batch vote dumps).
3. Bump `version` / `updatedAt` in the pack.
4. Re-run a generation with `--emit-prompt` and check `approxTokens` in the request JSON stays small (typically a few thousand tokens, not 100KB of history).

There is no auto-scrape of the full markdown into the pack on purpose: distillation is intentional.

## Refresh seen index

```bash
npm run generate:events:seen -- --docs-dir "$HISTOTAP_TASTE_DOCS"
```

Default docs resolution order:

1. `--docs-dir`
2. `$HISTOTAP_TASTE_DOCS`
3. Cloud Project store docs path (when present)
4. Repo `./docs`

The builder also ingests repo pools (`data/events.json`, production/approved pools, event/prompt candidate files) unless you pass `--no-repo`, and **re-merges** `feedback-log.json` + `taste-pack.bannedEvents` so a full rebuild does not wipe quick bans.

Commit updated `seen-events.json` / `taste-pack.json` / `feedback-log.json` when checklist rounds or feedback land so everyone shares the same novelty filter.

## Novelty filter

After generation (API or `--apply`), candidates are dropped if their id/title/aliases match the seen index (normalized), including light title containment for longer strings. Within-batch duplicates are removed. Era buckets are filled first; leftovers may backfill shortfalls up to `N`.

## Out of scope

Anecdote A/B rating (see [`anecdote-ab-rater.md`](./anecdote-ab-rater.md)). This tool only drafts event + prompt candidates.
