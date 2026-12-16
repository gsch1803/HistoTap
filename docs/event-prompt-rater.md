# Event + prompt phone rater

Phone-friendly tool for rating **generated events and their prompts** from the taste-fit generator ([`docs/event-generator.md`](./event-generator.md)).

## Live URL

**Production (after merge to `main`):**  
https://histotap.gschueller10.workers.dev/event-rate.html

Served as a static asset by the existing Cloudflare Worker. Updates when this file ships on `main`.

Local: `python3 -m http.server 8080` then open `http://localhost:8080/event-rate.html`.

## How to use

1. Read the event title, year, generated **prompt**, and optional why-line.
2. Tap **Good** (keep event + prompt), **Bad event**, or **Bad prompt**.
3. Optional free-text feedback (one line is enough).
4. Advance with **Next**. Seed batch has **10** events.
5. Tap **Copy results** and paste into Cursor chat.

Progress persists in `localStorage` (`histotap:v1:event-prompt-ratings`) so a phone refresh does not wipe mid-session votes.

## Rating schema

```json
{
  "eventId": "gen_example",
  "choice": "good | bad_event | bad_prompt",
  "note": "optional string or null",
  "ratedAt": "2026-12-16T19:00:00.000Z",
  "batchId": "event-prompt-rate-v1"
}
```

- `good` — event and prompt are both keepable.
- `bad_event` — wrong/weak event (prompt may be fine).
- `bad_prompt` — event idea is fine; rewrite the prompt.

Seed batch: [`data/event-prompt-rate-batch.json`](../data/event-prompt-rate-batch.json).

## Generate a new batch

Batches are produced by the existing generator (not hand-written). Simplest path: run the generator offline/with an API key, then copy accepted candidates into the rater JSON.

```bash
# With OPENAI_API_KEY:
npm run generate:events -- --n 10 --md --batch-id rate-seed-v2

# Without a key: emit the compact prompt, get model JSON, then apply:
npm run generate:events -- --n 10 --emit-prompt --batch-id rate-seed-v2
# …save model response as response.json…
npm run generate:events -- --apply response.json --n 10 --md --batch-id rate-seed-v2

# Publish into the phone rater:
node scripts/prepare-event-prompt-rate-batch.mjs data/generator/out/rate-seed-v2.json \
  --batch-id event-prompt-rate-v2
```

That overwrites [`data/event-prompt-rate-batch.json`](../data/event-prompt-rate-batch.json). Bump `batchId` so phones start a fresh rating session (old ratings stay in localStorage under the previous id until cleared).

Generator details: [`docs/event-generator.md`](./event-generator.md).

## v1 persistence

localStorage + copy-export only. No Worker/D1 POST (kept out of the daily-play results path).

## Out of scope

Daily gameplay, schedule, and scoring are untouched. Anecdote A/B is separate: [`docs/anecdote-ab-rater.md`](./anecdote-ab-rater.md).
