#!/usr/bin/env python3
"""Rate prompt difficulty: 1 easy · 2 medium · 3 hard · s skip · u undo · e save · q quit"""
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROMPTS_PATH = ROOT / "data" / "prompt-candidates.json"
EVENTS_PATH = ROOT / "data" / "event-candidates.json"
OUT = ROOT / "data" / "prompt-difficulty-ratings.json"

DIFF = {"1": "easy", "2": "medium", "3": "hard"}

prompts = json.loads(PROMPTS_PATH.read_text(encoding="utf-8"))["prompts"]
events = {e["id"]: e for e in json.loads(EVENTS_PATH.read_text(encoding="utf-8"))["events"]}
by_id = {p["id"]: p for p in prompts}

ratings = {}
if OUT.exists():
    try:
        ratings = json.loads(OUT.read_text(encoding="utf-8")).get("ratings") or {}
    except Exception:
        ratings = {}

unrated = [p["id"] for p in prompts if p["id"] not in ratings]
rated_ids = [p["id"] for p in prompts if p["id"] in ratings]
queue = unrated + rated_ids
i = 0
hist = []


def getch():
    if os.name == "nt":
        import msvcrt

        ch = msvcrt.getwch()
        if ch in ("\x00", "\xe0"):
            return {"H": "up", "P": "down", "M": "right", "K": "left"}.get(msvcrt.getwch(), "")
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
            return {"[A": "up", "[B": "down", "[C": "right", "[D": "left"}.get(rest, "")
        return ch
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)


def enrich(pid, difficulty):
    p = by_id[pid]
    ev = events.get(p.get("eventId")) or {}
    return {
        "promptId": pid,
        "eventId": p.get("eventId"),
        "difficulty": difficulty,
        "prompt": p.get("prompt"),
        "eventTitle": p.get("eventTitle") or ev.get("title"),
        "significance": p.get("significance") or ev.get("significance"),
        "answer": p.get("answer") or ev.get("when"),
        "era": p.get("era") or ev.get("era"),
        "type": p.get("type") or ev.get("type"),
        "region": p.get("region") or ev.get("region"),
        "geography": ev.get("geography"),
        "scale": ev.get("scale"),
        "domain": ev.get("domain"),
        "importance": p.get("importance", ev.get("importance")),
        "popularity": p.get("popularity", ev.get("popularity")),
        "phrasing": p.get("phrasing"),
        "traits": p.get("traits"),
        "actorKind": ev.get("actorKind"),
        "stakes": ev.get("stakes"),
        "when": ev.get("when"),
        "ratedAt": datetime.now(timezone.utc).isoformat(),
    }


def save():
    items = []
    counts = {"easy": 0, "medium": 0, "hard": 0}
    for pid, diff in ratings.items():
        if pid not in by_id:
            continue
        row = enrich(pid, diff)
        items.append(row)
        counts[diff] = counts.get(diff, 0) + 1
    payload = {
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "purpose": "Human difficulty labels for a future grader agent",
        "keyMap": {"1": "easy", "2": "medium", "3": "hard"},
        "ratings": ratings,
        "items": items,
        "counts": {
            **counts,
            "rated": len(items),
            "total": len(prompts),
        },
        "byDifficulty": {
            "easy": [x for x in items if x["difficulty"] == "easy"],
            "medium": [x for x in items if x["difficulty"] == "medium"],
            "hard": [x for x in items if x["difficulty"] == "hard"],
        },
    }
    OUT.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def show():
    os.system("cls" if os.name == "nt" else "clear")
    if i >= len(queue):
        save()
        print("Done.")
        print(f"Saved -> {OUT}")
        c = {"easy": 0, "medium": 0, "hard": 0}
        for v in ratings.values():
            c[v] = c.get(v, 0) + 1
        print(f"easy {c['easy']} | medium {c['medium']} | hard {c['hard']}")
        sys.exit(0)
    pid = queue[i]
    p = by_id[pid]
    mark = f" [{ratings[pid].upper()}]" if pid in ratings else ""
    print(f"DIFFICULTY {i+1}/{len(queue)} | rated {len(ratings)}/{len(prompts)}{mark}\n")
    print("=" * 72)
    print(p["prompt"])
    print("=" * 72)
    ans = p.get("answer") or {}
    print(f"event:  {p.get('eventTitle')}")
    print(f"when:   {ans.get('amount')} {ans.get('unit')}")
    print(
        f"meta:   {p.get('type')} | {p.get('era')} | {p.get('region')} | "
        f"imp {p.get('importance')}/5 | pop {p.get('popularity')}/5"
    )
    print("=" * 72)
    print("\n1 easy | 2 medium | 3 hard | s skip | u undo | e save | q quit\n")


show()
while True:
    k = getch()
    if k in ("q", "\x03", "\x1b"):
        save()
        print(f"\nSaved -> {OUT}")
        break
    if k == "e":
        save()
        print(f"\n(exported) {OUT}\n")
        continue
    if k in DIFF:
        ratings[queue[i]] = DIFF[k]
        hist.append(queue[i])
        save()
        i += 1
        show()
    elif k in ("s", "S", "right"):
        hist.append(queue[i])
        i += 1
        show()
    elif k in ("u", "U", "left", "\b"):
        if not hist:
            continue
        prev = hist.pop()
        ratings.pop(prev, None)
        save()
        i = queue.index(prev) if prev in queue else 0
        show()
