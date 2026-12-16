# Generator packs

Token-efficient artifacts for HistoTap generation CLIs. Prefer these over reloading checklist chat history.

| Artifact | Tool | Notes |
| --- | --- | --- |
| `taste-pack.json` | `npm run generate:events` | Event rubric, era quotas, hard yes/no, structured bans |
| `seen-events.json` | event novelty index | Checklist rounds + repo pools |
| `prompt-taste-pack.json` | `npm run generate:prompt` | Event → player prompt (PR #26 companion) |
| `out/` | generated batches | From the event CLI |

## Simple workflow

```bash
# Edit Project store event-taste-profile.md / taste-summary.md
# Distill into taste-pack.json, then:
npm run refresh:taste-pack -- --check
npm run generate:events:seen
npm run generate:events -- --n 10 --md
```

Prompt pack (when #26 is present):

```bash
npm run refresh:prompt-taste-pack -- --check
```

Docs: [docs/event-generator.md](../../docs/event-generator.md), [docs/prompt-generator.md](../../docs/prompt-generator.md) (when present).
