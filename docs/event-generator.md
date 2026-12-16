# Taste-fit event / prompt generator

Token-efficient system for drafting **novel** HistoTap candidate events with prompts that match Garrett’s taste — without stuffing the full chat history or profile dump into every model call.

**Simple loop:** edit taste profile docs → distill/sync the compact pack → `generate:events` reads the pack (+ seen index).

## What it loads

| Artifact | Path | Role |
| --- | --- | --- |
| Compact taste pack | [`data/generator/taste-pack.json`](../data/generator/taste-pack.json) | Distilled rubric, hard yes/no, structured bans (incl. obscure), prompt rules, era quotas |
| Seen-events index | [`data/generator/seen-events.json`](../data/generator/seen-events.json) | Ids / titles / aliases from checklist rounds + repo pools |
| Output batches | `data/generator/out/` | JSON (+ optional markdown), plus the compact prompt files used for the call |

Shares `data/generator/` with the prompt CLI ([PR #26](https://github.com/gsch1803/HistoTap/pull/26) / `prompt-taste-pack.json`). Durable prose lives in the Project store (`event-taste-profile.md`, `taste-summary.md`).

## Profile → pack → generate

```bash
# 1) Edit Project store docs (event-taste-profile.md / taste-summary.md)
# 2) Distill rule changes into data/generator/taste-pack.json
#    (hand-edit, or merge a small deltas JSON)
npm run refresh:taste-pack -- --from path/to/deltas.json   # optional
npm run refresh:taste-pack -- --check
# 3) Refresh novelty index when checklist batches land
npm run generate:events:seen
# 4) Generate (reads the pack + seen index)
npm run generate:events -- --n 10 --md
# no API key:
npm run generate:events -- --n 10 --emit-prompt
```

Example: if a batch feels **too obscure**, add that to the profile’s hard-no / pack `hardNo` or `bans` (id `obscure`), run `refresh:taste-pack -- --check`, then generate again — no separate feedback inject CLI.

`refresh:taste-pack` validates era quotas, obscure ban presence, locked exemplars (no em dashes), and size. Use `--docs-dir` / `$HISTOTAP_TASTE_DOCS` so it can report which profile files it sees.

## Era quotas

When generating `N` candidates, counts use largest-remainder allocation:

| Era | Share |
| --- | ---: |
| Deep time | ~20% |
| Prehistory | ~20% |
| Ancient | ~20% |
| More recent | ~40% |

Example: `--n 10` → 2 / 2 / 2 / 4.

## Generate options

```bash
npm run generate:events -- --n 10 --md
npm run generate:events -- --n 10 --emit-prompt
npm run generate:events -- --apply response.json --n 10 --md
```

Outputs under `data/generator/out/`:

- `<batchId>.json` — accepted candidates + rejection notes
- `<batchId>.md` — review markdown (with `--md`)
- `<batchId>.system.txt` / `.user.txt` / `.request.json` — compact prompt used (~3k tokens for n=10)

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

`yearRange` is optional (post [#23](https://github.com/gsch1803/HistoTap/pull/23) scoring windows). Mechanical prompt lint rejects em dashes, `first invented`, `clearly`, and `centuries before…` unless `--allow-lint`.

## Refresh seen index

```bash
npm run generate:events:seen -- --docs-dir "$HISTOTAP_TASTE_DOCS"
```

Default docs resolution: `--docs-dir` → `$HISTOTAP_TASTE_DOCS` → Project store docs (when present) → repo `./docs`. Also ingests repo pools unless `--no-repo`.

## Novelty filter

After generation (API or `--apply`), candidates are dropped if their id/title/aliases match the seen index (normalized), including light title containment for longer strings. Within-batch duplicates are removed. Era buckets fill first.

## Phone rating UI

Rate a committed generator batch on a phone: [`event-prompt-rater.md`](./event-prompt-rater.md) (`/event-rate.html`). **Good** upserts into D1 as `awaiting approved anecdote` (see `/vetted.html` and `npm run fetch:vetted`).

```bash
npm run generate:events -- --n 10 --md --batch-id rate-seed-v2
node scripts/prepare-event-prompt-rate-batch.mjs data/generator/out/rate-seed-v2.json
```

## Out of scope

Anecdote A/B rating (see [`anecdote-ab-rater.md`](./anecdote-ab-rater.md)). This tool only drafts event + prompt candidates.
