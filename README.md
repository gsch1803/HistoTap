# HistoTap

A MapTap-style **daily history date-guessing game**. Each day every player gets the same five historical events, places each guess on a timeline, scores 0–100 accuracy per round (weighted by difficulty: Easy 1× / Medium 2× / Hard 3×), reads a short sourced story, and finishes with a total out of **1000** plus a shareable result.

Static site only — vanilla HTML/CSS/JS (ES modules). No framework, bundler, build step, or npm runtime dependencies. Drop the folder on Netlify Drop or GitHub Pages.

## Run locally

ES modules require a static server (opening `index.html` as a `file://` URL will fail to fetch JSON).

```bash
# from this folder
python -m http.server 8080
# or: npx --yes serve -l 8080
```

Then open `http://localhost:8080`.

### Dev query params

| Param | Effect |
| --- | --- |
| `?puzzle=N` | Play puzzle number N; `presentYear` becomes the year of that puzzle’s calendar date |
| `?dev=1` | Allow `status: "draft"` events (needed while seed data is still draft) |
| `?author=1` | Also apply **browser author drafts** from the studio (localStorage) |
| `?reset=1` | Clear player keys, deal a **new random lineup**, set `?random=1&seed=…` (does **not** wipe author drafts) |
| `?random=1&seed=N` | Play a seeded random five-round deal (eras + difficulty pattern) |
| `?mockstats=1` | Use a fake bell-shaped score distribution for the results chart |

Fresh random run: `http://localhost:8080/?dev=1&mockstats=1&reset=1`  
Fixed day example: `http://localhost:8080/?dev=1&puzzle=1&mockstats=1&reset=1`

### Anecdote A/B phone rater

Rate contrasting reveal anecdotes on a phone (Prefer A / Prefer B / Both bad / Good as-is), with localStorage progress and **Copy results** for pasting into Cursor.

- **Live:** https://histotap.gschueller10.workers.dev/anecdote-rate.html
- **Local:** `http://localhost:8080/anecdote-rate.html`
- **Doc:** [`docs/anecdote-ab-rater.md`](./docs/anecdote-ab-rater.md)
- **Seed pairs:** [`data/anecdote-ab-pairs.json`](./data/anecdote-ab-pairs.json)

### Event + prompt phone rater

Rate taste-fit **generated events and prompts** on a phone (Good / Bad event / Bad prompt + optional note). **Good** writes a durable D1 vetted row (`awaiting approved anecdote`, gated by `ADMIN_SECRET`). **Save feedback** syncs all ratings + notes; **Generate new examples** runs the generator on the Worker (needs `OPENAI_API_KEY`). Vetted events never reappear.

- **Live:** https://histotap.gschueller10.workers.dev/event-rate.html
- **Vetted list:** https://histotap.gschueller10.workers.dev/vetted.html
- **Local:** `http://localhost:8080/event-rate.html`
- **Doc:** [`docs/event-prompt-rater.md`](./docs/event-prompt-rater.md)
- **Seed batch:** [`data/event-prompt-rate-batch.json`](./data/event-prompt-rate-batch.json)
- **Regen batch:** `npm run generate:events -- --n 10 --md` then `node scripts/prepare-event-prompt-rate-batch.mjs data/generator/out/<batch>.json`
- **Pipeline pickup:** `HISTOTAP_ADMIN_SECRET=… npm run fetch:vetted`
- **Feedback export:** `HISTOTAP_ADMIN_SECRET=… npm run fetch:feedback` → `data/rater-feedback.json`
- **Distill taste:** `npm run distill:feedback`

### Dual-reveal phone review (server-persisted)

Review the fixed **candidate-batch-dual-reveal-100** deck (93 cards) on a phone: event / prompt / significance / anecdote Yes·No + notes, preferred reveal pick, Copy/Download text export. Progress auto-saves to D1 after each vote, note, pick, or page change (token in the URL — no admin secret typing).

- **Page:** `/dual-reveal-rate.html?t=<review-token>` (token is unguessable; use the full link from the PR / deploy notes)
- **Batch:** [`data/candidate-batch-dual-reveal-100.json`](./data/candidate-batch-dual-reveal-100.json)
- **API:** `GET|PUT|DELETE /api/dual-reveal-review`, `GET /api/dual-reveal-review/export.txt`

### Official prompt queue (full game-selection process)

Phone review that feeds the game bank. Card view: event, prompt, both anecdotes, anecdote pick, multi-select difficulty, feedback, then **Approve**, **Rework**, or **Decline (uninteresting)**. After each decision the next card is chosen from the unreviewed pool by era need vs the daily mix (2 more recent / 1 deep time / 1 prehistory / 1 ancient), with stable fall-through when an era’s pool is empty. Gold molds import into the approved bank with **needs difficulty** (excluded from day assembly until set); gold cards that already have reveal text and still need a difficulty appear **first** in the main review flow (with a temporary “Gold cleanup: N left” line). Gold cards with **no reveal text** are flagged `needs_anecdote` (leave day assembly; difficulties are preserved) and ride the generate/ingest **anecdote line** — the page shows “Awaiting anecdotes: N” near Generate until that line is empty. Decline writes a permanent `declined_events` row (rework stays as-is).

Top of page: **unfiltered bank** (unreviewed left, by era) and **approved backlog** (complete dual-quota days covered out of the 14-day forecast + approved count). A small rework count is shown; **Generate 20 more** records a D1 generation request and pings an outside agent webhook (no LLM in the Worker).

- **Page:** `/prompt-queue.html?t=<queue-token>`
- **Batch seed:** [`data/prompt-queue-batch.json`](./data/prompt-queue-batch.json) (93 cards → unfiltered bank on first load; additive D1 only)
- **API:** `GET|PUT /api/prompt-queue`, `GET /api/prompt-queue/forecast`, `GET|POST /api/prompt-queue/generate`, `POST /api/prompt-queue/ingest`, `GET /api/prompt-queue/generator-context` (`.txt` variant), `PUT /api/prompt-queue/gold`, `POST /api/prompt-queue/near-duplicates/release`
- **Gold molds:** [`data/gold/gold-prompts.md`](./data/gold/gold-prompts.md), [`data/gold/gold-anecdotes.md`](./data/gold/gold-anecdotes.md), [`data/gold/gold-dates.json`](./data/gold/gold-dates.json) — imported into `event_bank` on first Worker load (`source: gold`, needs difficulty)

#### Generate / ingest contract (outside agent)

Auth: same queue token as the page — `?t=<token>` and/or header `x-prompt-queue-token`.

**Worker secrets (set on the Cloudflare Worker):**

| Secret | Required | Purpose |
|--------|----------|---------|
| `GENERATE_WEBHOOK_URL` | optional | Outbound POST target when a generation request is created. Leave unset for the ~15‑minute poller path |
| `GENERATE_WEBHOOK_SECRET` | optional | If set, Worker signs the webhook body |

**`POST /api/prompt-queue/generate`** — idempotent while a request is `pending`. Always records `{ id, status: pending, requested_at, count: 20, targetMix, reworkIds }` in D1. If `GENERATE_WEBHOOK_URL` is set, POSTs JSON to that URL; if unset (the normal poller setup), the request stays `pending` until the outside agent picks it up from GET.

`count` / `targetMix` are **new cards only**. Every card currently marked for rework is also included (`reworkCards` with Garrett’s feedback) and must be revised in the same run — rework does **not** count toward the 20. Cards on the **needs_anecdote** line are included as `anecdoteCards` (id, title/event, date, era, theme, prompt, preselected `difficulties`) and also do **not** count toward the 20.

```json
{
  "requestId": "<uuid>",
  "batchId": "prompt-queue-official-v1",
  "count": 20,
  "targetMix": { "deep_time": 5, "prehistory": 5, "ancient": 5, "more_recent": 5 },
  "reworkIds": ["…"],
  "reworkCount": 2,
  "reworkCards": [{ "id", "event", "date", "era", "theme", "prompt", "modern_significance", "traditional_anecdote", "feedback" }],
  "anecdoteIds": ["…"],
  "anecdoteCount": 2,
  "anecdoteCards": [{ "id", "event", "title", "date", "era", "theme", "prompt", "difficulties": ["easy"] }],
  "ingestUrl": "https://…/api/prompt-queue/ingest?t=…",
  "pendingUrl": "https://…/api/prompt-queue/generate?t=…",
  "generatorContextUrl": "https://…/api/prompt-queue/generator-context?t=…",
  "generatorContextTxtUrl": "https://…/api/prompt-queue/generator-context.txt?t=…",
  "generatorContext": { "generatedAt": "<ISO>", "count": 0, "entries": [{ "id", "title", "date", "era", "status", "normalizedKey" }] },
  "requestedAt": "<ISO>",
  "eras": ["deep_time", "prehistory", "ancient", "more_recent"],
  "note": "Generate exactly `count` NEW cards matching targetMix (rework and anecdoteCards do not count toward count). Also revise EVERY reworkCards entry using its feedback. For EVERY anecdoteCards entry, write modern_significance + traditional_anecdote (optional cleaned short event title); keep the same id and POST as anecdoteReplacements. POST new cards as items, revisions as reworkReplacements, and anecdote fills as anecdoteReplacements to ingestUrl."
}
```

Signing (when `GENERATE_WEBHOOK_SECRET` is set): header `X-Signature-256: sha256=<hex>` where `<hex>` is HMAC-SHA256 of the **raw request body** with that secret. If `GENERATE_WEBHOOK_URL` is unset, the request stays `pending` and the phone UI shows a queued/poller message (generation starts within about 15 minutes).

**`GET /api/prompt-queue/generator-context`** (and **`.txt`**) — the generator’s **no-repeat** source. Lists every event across the live static schedule, committed/fallback days, approved bank (including gold), unreviewed pool, rework items, and declined events. Each entry has `title`, `date`, `era`, `status`, and `normalizedKey`. Also embedded on generate webhook + pending GET as `generatorContext`.

**`GET /api/prompt-queue/generate`** — lists pending requests with `id` (and `requestId` alias), `targetMix`, `reworkIds`, full `reworkCards` (including `feedback`), `anecdoteCards` / `anecdoteIds` / `anecdoteCount`, and `generatorContext`. Top-level `reworkCards` and `anecdoteCards` mirror the live pools. The outside poller reads `/pending/0/id`.

**`POST /api/prompt-queue/ingest`** — body:

```json
{
  "batchId": "prompt-queue-official-v1",
  "requestId": "<uuid from generate>",
  "items": [
    {
      "id": "unique_id",
      "event": "Title",
      "date": "…",
      "era": "more_recent",
      "theme": "…",
      "prompt": "…",
      "modern_significance": "…",
      "traditional_anecdote": "…"
    }
  ],
  "reworkReplacements": [
    { "id": "<old rework id>", "item": { "id": "<same or new>", "event": "…", "date": "…", "era": "…", "theme": "…", "prompt": "…", "modern_significance": "…", "traditional_anecdote": "…" } }
  ],
  "anecdoteReplacements": [
    { "id": "<same gold id>", "event": "Optional cleaned short title", "modern_significance": "…", "traditional_anecdote": "…" }
  ]
}
```

New `items` are inserted as `unreviewed` (duplicate ids rejected). Before insert, each card is checked against `generatorContext` plus other cards in the same batch for near-duplicates (normalized title-token overlap after stripping stopwords/generics like *first* / *battle* / *invention*, shared proper nouns, and date proximity). Near-duplicates are **not** queued; they return in `nearDuplicates` and appear on `/prompt-queue.html` as **Held as possible duplicates** with a one-tap **Let through**. A reworked or anecdote card may match its own original id (near-dup skips that self id). Pass `allowNearDuplicateIds` to force-accept. Each `reworkReplacements` entry returns that card to the **unfiltered review queue** (`unreviewed`) alongside the new cards, keeps the earlier feedback for a visible **Reworked** tag on the phone UI, and removes it from the rework list. Same id updates in place; a new id inserts the revision and scraps the old rework row. Each `anecdoteReplacements` entry keeps the original id, writes both reveals (and optional cleaned `event` title), leaves the approved bank, and returns to the unfiltered queue with a **New anecdote** tag and any previously set difficulties preselected. Marks the generate request `done`.

### Author studio (refine future games)

Open **`/author.html`** while the static server is running:

`http://localhost:8080/author.html`

- Pick any puzzle # (future dates included) and edit **prompts**, **anecdotes**, **image paths**, and which event sits in each round.
- **Save browser draft** as often as you like (survives `?reset=1`).
- **Playtest** jumps to `/?dev=1&puzzle=N&author=1&reset=1`.
- When happy, **Export `overrides.json`** → replace `data/overrides.json`. Put custom images under `media/events/` and point `image.src` at them.
- Optional **schedule patch** export merges new/future puzzle slots into `data/schedule.json`.

Committed overrides always apply in play. Browser drafts apply only with `?author=1` (or Playtest).

## Draft vs verified

All seed events ship as `"status": "draft"` until fact-checked. **Only `verified` items may appear in production scheduling.**

- Without `?dev=1`, if today’s scheduled items are still drafts (or missing), the site shows a friendly **“No puzzle today”** message.
- With `?dev=1`, drafts are playable so you can test the UX while editing copy and dates.

Mark an item `"verified"` in `data/events.json` only after checking the date, story, and source URL.

## Validate & test

```bash
node scripts/validate.mjs --allow-draft   # while seeds are draft
node scripts/validate.mjs                 # production: rejects scheduled drafts
node --test
```

The validator checks unique ids, required fields, units/eras/difficulties/types, that each answer falls in its labeled era (half-open boundaries, reference year 2026), schedule completeness (one item per era, difficulty order easy/easy/medium/hard/hard), and warns on blacklisted emojis and story/source issues.

## Generate taste-fit event candidates

Token-efficient generator: compact taste pack + seen-events novelty index (not the full chat/profile dump). Era mix ~20% deep time / 20% prehistory / 20% ancient / 40% more recent.

```bash
# Edit taste profile docs → distill into data/generator/taste-pack.json →
npm run refresh:taste-pack -- --check
npm run generate:events:seen
npm run generate:events -- --n 10 --md
# no API key: npm run generate:events -- --n 10 --emit-prompt
```

Details: [`docs/event-generator.md`](./docs/event-generator.md). Packs live under [`data/generator/`](./data/generator/).

## Add events & schedule puzzles

1. Append an object to `data/events.json` using the schema below.
2. Keep **stable never-changing `id`s**.
3. Assign exactly one era; membership uses half-open calendar intervals (see below).
4. Put five ids (already in play order) under the puzzle number in `data/schedule.json`.
5. Difficulty order **must** be: easy, easy, medium, hard, hard — one item per era.
6. Run `node scripts/validate.mjs` (add `--allow-draft` while drafting).

### Event schema

```json
{
  "id": "rome-founding",
  "event": "Traditional founding of the city of Rome",
  "answer": { "amount": 753, "unit": "BCE" },
  "era": "ancient_late",
  "difficulty": "easy",
  "type": "politics",
  "region": "Europe",
  "emoji": "📜",
  "image": {
    "src": "media/events/rome-founding.jpg",
    "alt": "Capitoline Wolf sculpture",
    "credit": "Wikimedia Commons"
  },
  "story": "40–60 word anecdote with one concrete detail",
  "source": { "title": "…", "url": "https://…" },
  "status": "draft"
}
```

**Year ranges (optional):** when the historical date is an inclusive window (e.g. crucifixion ≈ 30–33 CE), keep a point `amount`/`unit` for backward compatibility and add `minAmount`/`maxAmount` (same unit) and/or `range: { from, to }`. Any guess inside the window scores **100**; outside, distance is to the **nearest edge**, then the normal score falloff applies. Analytics / histogram still record a single `answerYearsAgo` — the **midpoint** of the window (snapped like a point answer).

```json
"answer": {
  "amount": 30,
  "unit": "CE",
  "minAmount": 30,
  "maxAmount": 33,
  "label": "30–33AD",
  "range": {
    "from": { "amount": 30, "unit": "CE" },
    "to": { "amount": 33, "unit": "CE" }
  }
}
```

Optional `image` is shown only on the **reveal** screen (`loading="lazy"`). Seed images are the Wikipedia **page image** for each event’s source article (refresh with `python scripts/fetch_wiki_pageimages.py`). Keep files under `media/events/` as compressed JPEGs. Without `image`, the emoji fallback is used. Do **not** embed image bytes in `events.json`.

`unit` is one of `CE` | `BCE` | `kya` | `mya` | `bya`. There is **no year 0**: 1 BCE is followed by 1 CE.

### Eras (half-open)

Evaluated on absolute calendar position with fixed reference year **2026** for validation:

| Era | Interval |
| --- | --- |
| `prehistory` | older than 12,000 BCE |
| `ancient_early` | [12,000 BCE, 2,000 BCE) |
| `ancient_late` | [2,000 BCE, 1 CE) |
| `postclassical_early` | [1 CE, 1000 CE) |
| `recent` | [1000 CE, today] |

## Deploy

1. Set `GAME_URL` in `src/config.js` to your real public URL (it is a placeholder today: `https://example.com/histotap`).
2. Mark scheduled events `verified` when ready; remove reliance on `?dev=1`.
3. Upload the whole folder:
   - **Netlify Drop**: drag the folder onto [https://app.netlify.com/drop](https://app.netlify.com/drop)
   - **GitHub Pages**: push the folder contents and enable Pages from the branch root (or `/docs`)

Relative paths only — no absolute site root required.

## Config already decided

- `GAME_NAME` = `"HistoTap"`
- `GAME_URL` = placeholder — swap at deploy
- `EPOCH_DATE` = 2026-12-10 (puzzle #0; next day is #1)
- Tutorial play-state id = `-1` (not a daily puzzle number)
- localStorage keys: `histotap:v1:…`

## Scoring (v2)

Absolute error in years (not relative to the timeline span). Piecewise by scale:

**Modern / calendar (back to ~4000 BCE):** linear exact→100 to 10y→90 (so 5y→95), then log through 100y→70 to 1000y→10.

**Deeper eras** use the same shape with different anchors in `SCORE_SCALES` (`mid`, `deep_kya`, `deep_mya`). Deep time example: 1 my off → 99, 100 my off → 10. Those deeper curves are provisional and meant to be tuned.

## Results backend (guess logging)

Live play POSTs each lock-in to `/api/results` (same Worker as the static site). Rows land in D1 (`histotap-results`). Author UI: [`stats.html`](./stats.html).

### One-time Cloudflare setup

1. **Create D1**  
   Dashboard → Workers & Pages → D1 → Create database named `histotap-results`  
   (or `wrangler d1 create histotap-results` while logged in).
2. **Paste the database UUID** into `wrangler.jsonc` → `d1_databases[0].database_id` (replace `REPLACE_WITH_D1_UUID`), commit, push `main`.
3. **Apply migrations** (if Git deploy does not auto-migrate):  
   `wrangler d1 migrations apply histotap-results --remote`
4. **Set admin secret**  
   Worker `histotap` → Settings → Variables → Encrypt `ADMIN_SECRET` to a long random string.
   For **Generate new examples** on the phone rater, also encrypt `OPENAI_API_KEY` (optional `OPENAI_MODEL`, default `gpt-4o-mini`).
   For **Generate new examples** on the phone rater, also encrypt `OPENAI_API_KEY` (optional `OPENAI_MODEL`, default `gpt-4o-mini`).
5. Open `https://histotap.gschueller10.workers.dev/stats.html` and unlock with that secret.

API sketch:

- `POST /api/results` — `{ playerId, puzzleNumber, itemId, guessYearsAgo, answerYearsAgo, score, anecdoteVariantId?, anecdoteExperiment?, anecdoteDwellMs?, wikipediaClicked?, … }` (A/B + engagement upsert onto the same guess row; not shown in play UI)
- Anecdote A/B (optional on events): `anecdotes: [{ id, text }]`, `anecdoteExperiment?`. Assignment is sticky per `playerId` + experiment key (also stored on the local guess). Legacy `story` alone becomes variant `default`.
- `GET /api/distribution?puzzle=N` — histogram for completed daily runs
- `GET /api/admin/summary?secret=…&puzzle=N`
- `GET /api/admin/guesses?secret=…`
- `GET /api/admin/export.csv?secret=…`
- `POST /api/vetted` — admin-gated upsert of a Good-rated event+prompt (`status` defaults to `awaiting approved anecdote`)
- `DELETE /api/vetted?secret=…&eventId=…` — un-vet when leaving Good
- `GET /api/vetted?secret=…&status=awaiting%20approved%20anecdote` — list vetted rows
- `GET /api/vetted/export.json?secret=…&status=…` — downloadable pipeline export

`?nostats=1` disables network stats; `?mockstats=1` fakes the results histogram.

## Architecture notes

| Module | Role |
| --- | --- |
| `src/scoring.js`, `src/range.js` | Pure, DOM-free (runnable in Node) |
| `src/storage.js` | **Only** module that touches `localStorage` |
| `src/stats.js` | Provider interface + noop / mock |
| `src/anecdoteVariants.js` | Sticky anecdote A/B assignment (silent) |
| `src/revealEngagement.js` | Silent reveal dwell + wiki click |
| `src/ui/*` | Screens and slider |

Do not add accounts, ads, analytics, archives, hard mode, or leaderboards in v1.
