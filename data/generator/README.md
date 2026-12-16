# Generator packs

Token-efficient artifacts for HistoTap generation CLIs. Prefer these over reloading checklist chat history.

| Artifact | Tool | Notes |
| --- | --- | --- |
| `prompt-taste-pack.json` | `npm run generate:prompt` | Event → player prompt (this pack) |
| `taste-pack.json` | `npm run generate:events` | Companion event generator (HDHG-18 / PR #25) |
| `seen-events.json` | event generator novelty index | From companion PR when merged |
| `out/` | generated batches | From companion event CLI |

## Prompt pack path (no freeform feedback CLI)

**Update taste profile docs → refresh prompt-taste-pack → generate.**

1. Edit Project-store `event-taste-profile.md` / `taste-summary.md` (and locked checklist exemplars).
2. Distill into `prompt-taste-pack.json` by hand (keep compact).
3. `npm run refresh:prompt-taste-pack -- --check` then `npm run refresh:prompt-taste-pack`
4. `npm run generate:prompt -- --event "…" --year …`

There is **no** `generate:prompt:feedback` (or similar) freeform inject path. The event generator’s `generate:events:feedback` is event-side only.

Docs: [docs/prompt-generator.md](../../docs/prompt-generator.md), [docs/event-generator.md](../../docs/event-generator.md) (when present).
