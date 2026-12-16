# Generator packs

Token-efficient artifacts for HistoTap generation CLIs. Prefer these over reloading checklist chat history.

| Artifact | Tool | Notes |
| --- | --- | --- |
| `prompt-taste-pack.json` | `npm run generate:prompt` | Event → player prompt (this pack) |
| `taste-pack.json` | `npm run generate:events` | Companion event generator (HDHG-18 / PR #25) |
| `seen-events.json` | event generator novelty index | From companion PR when merged |
| `out/` | generated batches | From companion event CLI |

Prompt pack refresh:

```bash
npm run refresh:prompt-taste-pack -- --check
npm run refresh:prompt-taste-pack
```

Docs: [docs/prompt-generator.md](../../docs/prompt-generator.md), [docs/event-generator.md](../../docs/event-generator.md) (when present).
