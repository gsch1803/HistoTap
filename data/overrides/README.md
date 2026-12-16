# Content overrides

Drop refined copy / images here without rewriting the whole pool.

## Quick path (recommended)

1. Open **[Author studio](../../author.html)** (`http://localhost:8080/author.html`).
2. Pick a puzzle # (future dates welcome), edit prompts, anecdotes, and image paths.
3. **Save browser draft** while iterating (localStorage).
4. **Playtest** with `?dev=1&puzzle=N&author=1`.
5. When happy, **Export `overrides.json`** and replace `data/overrides.json`.
6. Put custom image files under `media/events/` (or `media/events/custom/`) and point `image.src` at them.

## File shape

`data/overrides.json` is a map of event id → partial event fields:

```json
{
  "rome-founding": {
    "event": "Your refined prompt…",
    "story": "Your refined anecdote…",
    "image": {
      "src": "media/events/rome-founding.jpg",
      "alt": "…",
      "credit": "…"
    }
  }
}
```

### Anecdote A/B (optional)

To test 2+ anecdotes for the same event without rewriting the pool pipeline, add:

```json
{
  "rome-founding": {
    "anecdoteExperiment": "rome-founding-ab-v1",
    "anecdotes": [
      { "id": "control", "text": "First anecdote…" },
      { "id": "alt", "text": "Alternate anecdote…" }
    ]
  }
}
```

Players get a sticky variant (hash of player id + experiment key; also saved on the play guess so refresh mid-reveal does not flip). Analytics store `anecdoteVariantId` / `anecdoteExperiment` with dwell. No A/B UI in play. If `anecdotes` is omitted, legacy `story` is treated as variant `default`.

Only listed fields replace the base event. Schedule edits belong in `data/schedule.json` (the studio can export a schedule patch too).
