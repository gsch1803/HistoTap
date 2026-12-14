#!/usr/bin/env python3
"""Thumb-rate pipeline events to calibrate the importance/like ranker.

Shows name, year, category, Vital tier. Keys match other raters:
  ↑ / y   like (positive signal)
  ↓ / n   dislike
  space   soft skip
  ← / u   undo
  e       save
  q       quit

Default pool: top scored Vital events in recorded-history span (stratified).
Writes: data/pipeline-event-ratings.json
        timeline_pipeline/event_rank_weights.json  (learned facet weights)
"""

from __future__ import annotations

import json
import os
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
sys.path.insert(0, str(ROOT))

from src.dates import PRESENT  # noqa: E402
from src.event_rank import (  # noqa: E402
    learn_weights_from_ratings,
    load_jsonl,
    load_or_fetch_sitelinks,
    load_vital_index,
    rank_events,
)

EVENTS = ROOT / "events.jsonl"
OUT = REPO / "data" / "pipeline-event-ratings.json"
WEIGHTS = ROOT / "event_rank_weights.json"


def getch() -> str:
    if os.name == "nt":
        import msvcrt

        ch = msvcrt.getwch()
        if ch in ("\x00", "\xe0"):
            return {"H": "up", "P": "down", "M": "right", "K": "left"}.get(
                msvcrt.getwch(), ""
            )
        return ch
    import termios
    import tty

    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    try:
        tty.setraw(fd)
        ch = sys.stdin.read(1)
        if ch == "\x1b":
            rest = sys.stdin.read(2)
            return {"[A": "up", "[B": "down", "[C": "right", "[D": "left"}.get(
                rest, ""
            )
        return ch
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)


def clear() -> None:
    os.system("cls" if os.name == "nt" else "clear")


def ybp_to_label(ybp: float) -> str:
    ybp = float(ybp)
    if ybp >= PRESENT:
        bce = int(round(ybp - PRESENT + 1))
        return f"~{bce} BCE"
    year = int(round(PRESENT - ybp))
    if year <= 0:
        return "present"
    return f"{year} CE"


def event_key(e: dict) -> str:
    return str(e.get("wikidata_id") or e.get("wiki_title") or e.get("id") or e.get("name"))


def build_pool(events: list[dict], n: int = 120) -> list[dict]:
    """Stratified sample from full importance ranking for calibration."""
    vital_index = load_vital_index(ROOT / "vital_articles.jsonl")
    sitelinks = None
    cache = ROOT / "sitelink_counts.json"
    if cache.exists():
        sitelinks = json.loads(cache.read_text(encoding="utf-8"))
    ranked = rank_events(events, vital_index=vital_index, sitelinks=sitelinks)
    if len(ranked) <= n:
        return ranked
    head = ranked[: n // 2]
    mid_start = max(0, len(ranked) // 3)
    mid = ranked[mid_start : mid_start + n // 4]
    rest = ranked[n // 2 :]
    random.seed(14)
    tail = random.sample(rest, k=min(n - len(head) - len(mid), len(rest)))
    pool = head + mid + tail
    seen = set()
    out = []
    for e in pool:
        k = event_key(e)
        if k in seen:
            continue
        seen.add(k)
        out.append(e)
    return out[:n]


def load_state() -> dict:
    if OUT.exists():
        try:
            return json.loads(OUT.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"version": 1, "ratings": {}, "history": []}


def save(state: dict, by_key: dict[str, dict]) -> None:
    ratings = state.get("ratings") or {}
    liked = sum(1 for r in ratings.values() if r.get("vote") == 1)
    disliked = sum(1 for r in ratings.values() if r.get("vote") == -1)
    weights = learn_weights_from_ratings(ratings, by_key)
    state["exportedAt"] = datetime.now(timezone.utc).isoformat()
    state["counts"] = {
        "likes": liked,
        "dislikes": disliked,
        "rated": liked + disliked,
    }
    state["learnedWeights"] = weights
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(state, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    WEIGHTS.write_text(json.dumps(weights, indent=2) + "\n", encoding="utf-8")


def show(item: dict, state: dict, i: int, total: int) -> None:
    clear()
    ratings = state.get("ratings") or {}
    liked = sum(1 for r in ratings.values() if r.get("vote") == 1)
    disliked = sum(1 for r in ratings.values() if r.get("vote") == -1)
    print("Pipeline event taste  ↑ like  ↓ dislike  space skip  ← undo  e save  q quit")
    print(f"{i + 1}/{total}  liked {liked}  disliked {disliked}")
    print()
    print("=" * 72)
    print(item.get("name") or "?")
    print("=" * 72)
    print(f"when:     {ybp_to_label(float(item.get('ybp') or 0))}   (ybp={item.get('ybp')})")
    print(f"category: {item.get('category')}")
    print(
        f"vital:    L{item.get('vital_level')}   importance_prior={item.get('importance_prior')}   "
        f"heuristic_score={item.get('score')}"
    )
    if item.get("wiki_title"):
        print(f"wiki:     {item.get('wiki_title')}")
    print()


def main() -> int:
    if not EVENTS.exists():
        print(f"missing {EVENTS} — run merge_vital_into_events.py first", file=sys.stderr)
        return 1
    events = load_jsonl(EVENTS)
    pool = build_pool(events, n=120)
    by_key = {event_key(e): e for e in pool}
    state = load_state()
    state.setdefault("ratings", {})
    state.setdefault("history", [])

    unrated = [e for e in pool if event_key(e) not in state["ratings"]]
    rated = [e for e in pool if event_key(e) in state["ratings"]]
    queue = unrated + rated
    i = 0

    while True:
        if i >= len(queue):
            save(state, by_key)
            clear()
            print("Done.")
            print(f"Saved → {OUT}")
            print(f"Weights → {WEIGHTS}")
            return 0
        item = queue[i]
        key = event_key(item)
        show(item, state, i, len(queue))
        k = getch()
        if k in ("q", "\x03"):
            save(state, by_key)
            print(f"\nSaved → {OUT}")
            return 0
        if k == "e":
            save(state, by_key)
            print(f"\n(saved) {OUT}", flush=True)
            getch()
            continue
        if k in ("left", "u", "U", "\b"):
            if not state["history"]:
                continue
            last = state["history"].pop()
            state["ratings"].pop(last, None)
            save(state, by_key)
            for j, e in enumerate(queue):
                if event_key(e) == last:
                    i = j
                    break
            continue
        if k in (" ", "right", "s", "S"):
            state["history"].append(key)
            i += 1
            continue
        if k in ("up", "y", "Y", "\r"):
            state["ratings"][key] = {
                "vote": 1,
                "name": item.get("name"),
                "category": item.get("category"),
                "ybp": item.get("ybp"),
                "vital_level": item.get("vital_level"),
                "importance_prior": item.get("importance_prior"),
                "wiki_title": item.get("wiki_title"),
                "wikidata_id": item.get("wikidata_id"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["history"].append(key)
            save(state, by_key)
            i += 1
            continue
        if k in ("down", "n", "N"):
            state["ratings"][key] = {
                "vote": -1,
                "name": item.get("name"),
                "category": item.get("category"),
                "ybp": item.get("ybp"),
                "vital_level": item.get("vital_level"),
                "importance_prior": item.get("importance_prior"),
                "wiki_title": item.get("wiki_title"),
                "wikidata_id": item.get("wikidata_id"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["history"].append(key)
            save(state, by_key)
            i += 1
            continue


if __name__ == "__main__":
    raise SystemExit(main())
