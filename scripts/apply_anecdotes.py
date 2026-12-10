#!/usr/bin/env python3
"""Apply data/anecdotes.txt stories onto production-events.json (and linked events.json).

Match key: event prompt text (exact, then fuzzy / alias). Prints unmatched rows.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
ANECDOTES = DATA / "anecdotes.txt"
PROD = DATA / "production-events.json"
EVENTS = DATA / "events.json"

STOP = {
    "date",
    "the",
    "of",
    "a",
    "an",
    "and",
    "which",
    "that",
    "to",
    "in",
    "for",
    "when",
    "began",
    "first",
    "early",
    "made",
    "start",
}

# Anecdote prompt (norm substring / key words) → production event prompt fragment
ALIASES = [
    ("xanadu gun", "gunpowder weapons"),
    ("horse domestication", "domestication of horses"),
    ("botai", "domestication of horses"),
    ("sack of baghdad", "mongol conquests"),
    ("sea peoples", "late bronze age collapse"),
    ("ramesses iii", "late bronze age collapse"),
    ("earliest photosynthesis", "evolution of photosynthesis"),
]


def norm(s: str) -> str:
    s = (s or "").lower().strip()
    s = s.replace("\u2019", "'").replace("\u2018", "'")
    s = s.replace("\u2014", "-").replace("\u2013", "-")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def parse_anecdotes(path: Path) -> list[tuple[str, str]]:
    text = path.read_text(encoding="utf-8")
    entries: list[tuple[str, str]] = []
    prompt: str | None = None
    story_parts: list[str] = []

    def flush() -> None:
        nonlocal prompt, story_parts
        if prompt and story_parts:
            story = re.sub(r"\s+", " ", " ".join(story_parts)).strip()
            entries.append((prompt, story))
        prompt = None
        story_parts = []

    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            if prompt and story_parts and not line:
                flush()
            continue
        if line.startswith("Date "):
            if prompt and story_parts:
                flush()
            prompt = line
            story_parts = []
            continue
        if prompt is None:
            continue
        story_parts.append(line)

    flush()
    return entries


def find_event(events: list[dict], prompt: str) -> dict | None:
    key = norm(prompt)
    for e in events:
        if norm(e.get("event") or "") == key:
            return e
        if norm(e.get("productionTitle") or "") == key:
            return e

    for needle, target in ALIASES:
        if needle in key:
            for e in events:
                if target in norm(e.get("event") or ""):
                    return e

    # Soft containment (min length guard).
    if len(key) >= 24:
        for e in events:
            ev = norm(e.get("event") or "")
            if ev and (key in ev or ev in key):
                return e

    # Token Jaccard / overlap fuzzy.
    key_tok = set(key.split()) - STOP
    best = None
    best_score = 0.0
    for e in events:
        ev = set(norm(e.get("event") or "").split()) - STOP
        if not ev or not key_tok:
            continue
        inter = len(key_tok & ev)
        if not inter:
            continue
        score = inter / max(1, len(key_tok | ev))
        score2 = inter / max(1, min(len(key_tok), len(ev)))
        s = max(score, score2 * 0.9)
        if s > best_score:
            best_score = s
            best = e
    if best and best_score >= 0.42:
        return best
    return None


def load_anecdote_map(path: Path | None = None) -> dict[str, str]:
    """prompt-norm → story (also keyed by matched production event norms when applied)."""
    p = path or ANECDOTES
    return {norm(prompt): story for prompt, story in parse_anecdotes(p)}


def story_for_event(event_prompt: str, anecdotes: dict[str, str], events_for_alias: list[dict] | None = None) -> str | None:
    """Resolve a story for a production event prompt using exact/fuzzy/alias rules."""
    key = norm(event_prompt)
    if key in anecdotes:
        return anecdotes[key]
    # Build a fake list from anecdote prompts to reuse find_event in reverse is awkward;
    # instead scan anecdotes with find_event against a one-item list.
    fake_events = [{"event": event_prompt, "productionTitle": event_prompt}]
    # Prefer: for each anecdote prompt, if find_event([real], anecdote) == this event
    if events_for_alias is None:
        return None
    for ap, story in anecdotes.items():
        # reconstruct prompt text not available — anecdotes dict only has norms.
        pass
    return None


def apply_stories(prod: list[dict], entries: list[tuple[str, str]]) -> tuple[int, list[str], set[str]]:
    unmatched: list[str] = []
    matched = 0
    updated_ids: set[str] = set()
    for prompt, story in entries:
        hit = find_event(prod, prompt)
        if not hit:
            unmatched.append(prompt)
            continue
        hit["story"] = story
        matched += 1
        updated_ids.add(hit["id"])
    return matched, unmatched, updated_ids


def main() -> int:
    if not ANECDOTES.is_file():
        print(f"MISSING: {ANECDOTES}", file=sys.stderr)
        return 1

    entries = parse_anecdotes(ANECDOTES)
    prod = json.loads(PROD.read_text(encoding="utf-8"))
    events = json.loads(EVENTS.read_text(encoding="utf-8"))
    by_id = {e.get("id"): e for e in events if e.get("id")}

    matched, unmatched, updated_ids = apply_stories(prod, entries)

    for e in prod:
        if e["id"] not in updated_ids:
            continue
        eid = e.get("fromEventsId") or e.get("id")
        if eid and eid in by_id:
            by_id[eid]["story"] = e["story"]
        elif e["id"] in by_id:
            by_id[e["id"]]["story"] = e["story"]

    PROD.write_text(json.dumps(prod, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp = EVENTS.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(events, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(EVENTS)

    missing_story = [e.get("event") or e.get("id") for e in prod if e["id"] not in updated_ids]

    print(f"anecdotes entries: {len(entries)}")
    print(f"matched + applied: {matched}")
    print(f"unmatched anecdote rows: {len(unmatched)}")
    for p in unmatched:
        print(f"  UNMATCHED: {p}")
    print(f"production events without new anecdote: {len(missing_story)}")
    for p in missing_story:
        print(f"  NO_STORY_UPDATE: {p}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
