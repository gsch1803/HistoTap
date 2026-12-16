# Generator packs

Token-efficient artifacts for HistoTap generation CLIs. Prefer these over reloading checklist chat history.

| Artifact | Tool | Notes |
| --- | --- | --- |
| `taste-pack.json` | `npm run generate:events` | Event rubric, era quotas, structured **bans**, `bannedEvents` |
| `seen-events.json` | event novelty index | Checklist rounds + pools + feedback bans |
| `feedback-log.json` | `npm run generate:events:feedback` | Append-only quick feedback (e.g. “too obscure”) |
| `prompt-taste-pack.json` | `npm run generate:prompt` | Event → player prompt (PR #26 companion) |
| `out/` | generated batches | From the event CLI |

## Quick feedback → next generate (one path)

```bash
# Ban an event / pattern (updates taste-pack + seen index)
npm run generate:events:feedback -- --title "Battle of the Granicus" --tag obscure
# or: npm run generate:events:feedback -- "too obscure: Battle of the Granicus"

# Next run loads the updated pack/index automatically
npm run generate:events -- --n 10 --md
```

## Refresh

```bash
npm run generate:events:seen          # rebuild seen index (keeps feedback bans)
npm run refresh:prompt-taste-pack -- --check   # when prompt pack from PR #26 is present
```

Docs: [docs/event-generator.md](../../docs/event-generator.md), [docs/prompt-generator.md](../../docs/prompt-generator.md) (when present).
