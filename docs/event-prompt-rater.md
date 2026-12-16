# Event + prompt phone rater

Phone-friendly tool for rating **generated events and their prompts** from the taste-fit generator ([`docs/event-generator.md`](./event-generator.md)).

## Live URL

**Production (after merge to `main`):**  
https://histotap.gschueller10.workers.dev/event-rate.html

Served as a static asset by the existing Cloudflare Worker. Updates when this file ships on `main`.

Local: `python3 -m http.server 8080` then open `http://localhost:8080/event-rate.html`  
(API writes need the Worker + D1 + `ADMIN_SECRET`; Generate new examples also needs `OPENAI_API_KEY`.)

The page loads its module and batch JSON via **root-absolute / `import.meta.url` paths**, so Cloudflare’s `/event-rate.html` → `/event-rate` redirect cannot break asset resolution. Viewing the batch does **not** require a secret; the secret is prompted for **Good**, **Save feedback**, and **Generate new examples**.

## How to use

1. Unlock with **ADMIN_SECRET** (same secret as [`stats.html`](../stats.html)) when prompted, or via **Unlock secret**.
2. Read the event title, year, generated **prompt**, and optional why-line.
3. Tap **Good** (keep event + prompt → durable vetted row), **Bad event**, or **Bad prompt**.
4. Optional free-text feedback.
5. Advance with **Next**. Seed / generated batches have **10** events.
6. On the review screen:
   - **Save feedback** — syncs every rating + note to D1 (`rater_feedback`) so you never need Copy/paste.
   - **Generate new examples** — runs the same taste-fit generator on the Worker (uses updated taste pack + distilled feedback; skips anything already in `vetted_events`).
   - **Copy results** still works for a local markdown/JSON dump.

Progress for the current batch also stays in `localStorage`. Live generated batches stay in `sessionStorage` until you generate again or clear the tab.

## What Good does

**Good** upserts the event+prompt into D1 (`vetted_events`) with:

```text
status = "awaiting approved anecdote"
```

Gated by `ADMIN_SECRET` (query, `X-Admin-Secret` header, or JSON `secret`).

Leaving Good for **Bad event** / **Bad prompt** **deletes** that row (un-vet).

**Never repeat vetted:** generate + boot filter drop any event whose stable `eventId` or normalized title already exists in `vetted_events`.

## Save feedback (server)

`POST /api/feedback` upserts all choices (`good | bad_event | bad_prompt`) + notes.

```bash
# Export
curl -sS "https://histotap.gschueller10.workers.dev/api/feedback/export.json?secret=$ADMIN_SECRET" \
  -o data/rater-feedback.json

# Or:
HISTOTAP_ADMIN_SECRET="$ADMIN_SECRET" npm run fetch:feedback
```

### Distill into taste profile / pack

```bash
npm run distill:feedback
```

Writes distilled **rules** (not raw note dumps) into:

- [`data/event-taste-profile.md`](../data/event-taste-profile.md) — durable prose
- [`data/generator/taste-pack.json`](../data/generator/taste-pack.json) — what `generate:events` and `/api/rater/generate` read

Bad event notes → avoid / hard-no style rules. Bad prompt notes → prompt guidance. Good items → positive exemplars + locked prompt molds.

Round-1 phone ratings are seeded in [`data/rater-feedback.json`](../data/rater-feedback.json) (coal deposits wording, no spore-fossil proxies, drop filler significance tails, Faraday “first”, Good exemplars). Push them to D1 with:

```bash
HISTOTAP_ADMIN_SECRET="$ADMIN_SECRET" npm run seed:feedback
```

Live **Generate new examples** also applies the same distillation from D1 feedback at request time (even before you run `distill:feedback` locally).

Current phone seed batch: [`data/event-prompt-rate-batch.json`](../data/event-prompt-rate-batch.json) (`event-prompt-rate-v2`) — 10 fresh candidates after round-1, excluding the four Good/vetted ids.

## Generate new examples (Worker)

`POST /api/rater/generate` requires:

| Binding / secret | Purpose |
| --- | --- |
| `ADMIN_SECRET` | Auth (already used for stats / vetted) |
| `OPENAI_API_KEY` | Live taste-fit LLM call (set in Cloudflare Worker secrets) |
| `OPENAI_MODEL` | Optional; default `gpt-4o-mini` |
| `DB` / `ASSETS` | Already configured |

If `OPENAI_API_KEY` is missing, the API returns `openai_key_unset` with setup instructions — the offline CLI (`npm run generate:events -- --emit-prompt` / `--apply`) still works for committed batches.

## View / export the vetted list

Phone UI: https://histotap.gschueller10.workers.dev/vetted.html  

```bash
HISTOTAP_ADMIN_SECRET="$ADMIN_SECRET" npm run fetch:vetted
```

## Generate a committed rating batch (CLI)

```bash
npm run generate:events -- --n 10 --md --batch-id rate-seed-v2
node scripts/prepare-event-prompt-rate-batch.mjs data/generator/out/rate-seed-v2.json \
  --batch-id event-prompt-rate-v2
```

## Persistence

| Layer | What |
| --- | --- |
| `localStorage` | Per-phone rating progress |
| `sessionStorage` | Live generated batch (until tab clear) |
| D1 `vetted_events` | Good → durable pipeline rows |
| D1 `rater_feedback` | All ratings + notes via Save feedback |
| Copy results | Optional markdown + JSON paste |

Migrations: [`0004_vetted_events.sql`](../migrations/0004_vetted_events.sql), [`0005_rater_feedback.sql`](../migrations/0005_rater_feedback.sql). The Worker also `CREATE TABLE IF NOT EXISTS` both schemas on first authenticated use.

## Out of scope

Daily gameplay, schedule, and scoring are untouched. Anecdote A/B is separate: [`docs/anecdote-ab-rater.md`](./anecdote-ab-rater.md).
