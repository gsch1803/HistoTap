# Anecdote A/B phone rater

Phone-friendly tool for rating contrasting reveal anecdotes (sticky story vs wiki/skim).

## Live URL

**Production (after merge to `main`):**  
https://histotap.gschueller10.workers.dev/anecdote-rate.html

Served as a static asset by the existing Cloudflare Worker. Updates when this file ships on `main`.

Local: `python3 -m http.server 8080` then open `http://localhost:8080/anecdote-rate.html`.

## How to use

1. Read anecdote **A** and **B** for the event.
2. Tap **Prefer A** or **Prefer B**.
3. Optionally tap **Good as-is** — means the preferred draft is keepable without rewrite. Disabled until you prefer.
4. Or tap **Both bad** if neither works.
5. Optional one-line note; empty is fine.
6. Advance with **Next**. Progress is **5–6 pairs** per batch (v1 seeds six: Gutenberg, Haber, Jenner, Pasteur, Berlin, Venice).
7. Tap **Copy results** and paste into Cursor chat.

Progress persists in `localStorage` (`histotap:v1:anecdote-ab-ratings`) so a phone refresh does not wipe mid-session votes.

## Rating schema

Each saved rating:

```json
{
  "eventId": "gutenberg_poverty_irony",
  "choice": "A | B | both_bad | good_as_is",
  "preferredSide": "A | B | null",
  "note": "optional string or null",
  "ratedAt": "2026-12-16T19:00:00.000Z",
  "batchId": "anecdote-ab-v1"
}
```

- `choice: "A"` / `"B"` — preferred that draft (may still want a rewrite).
- `choice: "good_as_is"` — preferred draft is good enough to keep; `preferredSide` is required.
- `choice: "both_bad"` — neither draft; `preferredSide` is null.

Seed pairs: [`data/anecdote-ab-pairs.json`](../data/anecdote-ab-pairs.json).

## v1 persistence

localStorage + copy-export only. No Worker/D1 POST yet (kept out of the daily-play results path).

## Taste notes for this batch

Stronger sides lean on known liked beats / directions (Gutenberg poverty-irony lab draft, Jenner plainspoken cowpox, Venice quarantine episode, Haber scarcity→synthetic + tangible stats, Pasteur human vaccine episode, Berlin mistaken-announcement night). Weaker sides are encyclopedia/skim or trivia-only variants. Gutenberg poverty-irony is a **liked beat reference**, not a gold wording exemplar.
