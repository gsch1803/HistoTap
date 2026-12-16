# Event + prompt phone rater

Phone-friendly tool for rating **generated events and their prompts** from the taste-fit generator ([`docs/event-generator.md`](./event-generator.md)).

## Live URL

**Production (after merge to `main`):**  
https://histotap.gschueller10.workers.dev/event-rate.html

Served as a static asset by the existing Cloudflare Worker. Updates when this file ships on `main`.

Local: `python3 -m http.server 8080` then open `http://localhost:8080/event-rate.html`  
(API writes need the Worker + D1 + `ADMIN_SECRET`; local static-only mode still stores Bad ratings in localStorage.)

The page loads its module and batch JSON via **root-absolute / `import.meta.url` paths**, so Cloudflare’s `/event-rate.html` → `/event-rate` redirect cannot break asset resolution. Viewing the batch does **not** require a secret; the secret is prompted only when you tap **Good**.

## How to use

1. Unlock with **ADMIN_SECRET** (same secret as [`stats.html`](../stats.html)) when you tap **Good**, or via **Unlock secret**.
2. Read the event title, year, generated **prompt**, and optional why-line.
3. Tap **Good** (keep event + prompt → durable vetted row), **Bad event**, or **Bad prompt**.
4. Optional free-text feedback.
5. Advance with **Next**. Seed batch has **10** events.
6. Tap **Copy results** for local ratings, or open **[Vetted list](../vetted.html)** for the pipeline queue.

Progress for the current batch also stays in `localStorage` (`histotap:v1:event-prompt-ratings`).

## What Good does

**Good** upserts the event+prompt into D1 (`vetted_events`) with:

```text
status = "awaiting approved anecdote"
```

Gated by `ADMIN_SECRET` (query, `X-Admin-Secret` header, or JSON `secret`) so random visitors cannot write junk.

Leaving Good for **Bad event** / **Bad prompt** **deletes** that row (un-vet). Bad ratings are feedback only (localStorage + Copy results) — they are not stored as vetted pipeline rows.

## Rating schema (local export)

```json
{
  "eventId": "gen_example",
  "choice": "good | bad_event | bad_prompt",
  "note": "optional string or null",
  "ratedAt": "2026-12-16T19:00:00.000Z",
  "batchId": "event-prompt-rate-v1",
  "vetted": true
}
```

Seed batch: [`data/event-prompt-rate-batch.json`](../data/event-prompt-rate-batch.json).

## View / export the vetted list

Phone UI: https://histotap.gschueller10.workers.dev/vetted.html  
(unlock with `ADMIN_SECRET`; default filter is `awaiting approved anecdote`)

API (same secret):

```bash
# JSON list
curl -sS "https://histotap.gschueller10.workers.dev/api/vetted?secret=$ADMIN_SECRET&status=awaiting%20approved%20anecdote"

# Downloadable export for the anecdote pipeline
curl -sS "https://histotap.gschueller10.workers.dev/api/vetted/export.json?secret=$ADMIN_SECRET&status=awaiting%20approved%20anecdote" \
  -o data/generator/vetted-awaiting-anecdote.json

# Or:
HISTOTAP_ADMIN_SECRET="$ADMIN_SECRET" npm run fetch:vetted
```

### Pipeline pickup

1. Fetch `awaiting approved anecdote` via the export URL / `npm run fetch:vetted`.
2. Each item has `eventId`, `title`, `prompt`, era/year fields, and `status`.
3. Write / approve an anecdote for that event (e.g. anecdote A/B rater or author studio).
4. Later, update the row’s `status` in D1 when anecdotes are approved (manual SQL / follow-up tooling). Until then, the export is the queue of “needs anecdote” items.

## Generate a new rating batch

```bash
# With OPENAI_API_KEY:
npm run generate:events -- --n 10 --md --batch-id rate-seed-v2

# Without a key: emit the compact prompt, get model JSON, then apply:
npm run generate:events -- --n 10 --emit-prompt --batch-id rate-seed-v2
npm run generate:events -- --apply response.json --n 10 --md --batch-id rate-seed-v2

# Publish into the phone rater:
node scripts/prepare-event-prompt-rate-batch.mjs data/generator/out/rate-seed-v2.json \
  --batch-id event-prompt-rate-v2
```

Generator details: [`docs/event-generator.md`](./event-generator.md).

## Persistence

| Layer | What |
| --- | --- |
| `localStorage` | Per-phone rating progress + Bad feedback |
| D1 `vetted_events` | Good → durable pipeline rows (admin-gated) |
| Copy results | Markdown + JSON for chat paste |

Migration: [`migrations/0004_vetted_events.sql`](../migrations/0004_vetted_events.sql). Prefer applying with `wrangler d1 migrations apply histotap-results --remote`. The Worker also runs an idempotent `CREATE TABLE IF NOT EXISTS` / index bootstrap (once per isolate) before vetted list/export/save/delete, so a missing remote migration self-heals on the first authenticated `/api/vetted` call.

## Out of scope

Daily gameplay, schedule, and scoring are untouched. Anecdote A/B is separate: [`docs/anecdote-ab-rater.md`](./anecdote-ab-rater.md).
