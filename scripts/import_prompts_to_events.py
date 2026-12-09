#!/usr/bin/env python3
"""Merge LLM prompt-candidates into data/events.json (draft pool for play)."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROMPTS = ROOT / "data" / "prompt-candidates.json"
DIFF = ROOT / "data" / "prompt-difficulty-ratings.json"
EVENTS = ROOT / "data" / "events.json"

EMOJI = {
    "natural_history": "🌍",
    "politics": "⚖️",
    "religion": "✝️",
    "science_tech": "🔬",
    "war": "⚔️",
    "disaster": "🌋",
    "exploration": "🧭",
    "economy": "💱",
    "culture": "📜",
}


def provisional_difficulty(p):
    pop = int(p.get("popularity") or 3)
    if pop >= 5:
        return "easy"
    if pop >= 4:
        return "medium"
    return "hard"


def main():
    prompts = json.loads(PROMPTS.read_text(encoding="utf-8"))["prompts"]
    diff_map = {}
    if DIFF.exists():
        diff_map = json.loads(DIFF.read_text(encoding="utf-8")).get("ratings") or {}

    existing = json.loads(EVENTS.read_text(encoding="utf-8"))
    if not isinstance(existing, list):
        existing = existing.get("events") or []
    by_id = {e["id"]: e for e in existing}

    added = updated = 0
    for p in prompts:
        eid = p["eventId"].replace("cand-", "evt-")
        difficulty = diff_map.get(p["id"]) or provisional_difficulty(p)
        story = (p.get("significance") or "").strip()
        if story and not story.endswith("."):
            story += "."
        # Pad short stories lightly for schema taste
        if len(story.split()) < 20:
            story = f"{story} Players place this turning point on the timeline without year numerals in the prompt."

        event = {
            "id": eid,
            "event": p["prompt"],
            "answer": p["answer"],
            "era": p["era"],
            "difficulty": difficulty,
            "type": p["type"],
            "region": p["region"],
            "importance": p.get("importance", 5),
            "popularity": p.get("popularity", 3),
            "phrasing": p.get("phrasing") or "founding",
            "emoji": EMOJI.get(p["type"], "📜"),
            "story": story,
            "source": {
                "title": f"{p.get('eventTitle') or eid} (draft)",
                "url": "https://en.wikipedia.org/",
            },
            "status": "draft",
            "promptTraits": p.get("traits"),
            "fromCandidate": p.get("eventId"),
        }
        if eid in by_id:
            by_id[eid].update(event)
            updated += 1
        else:
            by_id[eid] = event
            added += 1

    out = list(by_id.values())
    EVENTS.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"events.json now {len(out)} (added {added}, updated {updated})")


if __name__ == "__main__":
    main()
