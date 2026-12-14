#!/usr/bin/env python3
"""Thumb-rate event anecdotes to build a taste profile for future writing.

Shows the event prompt above the anecdote/story. Keys:
  ↑ / y     thumb up (good — positive signal)
  ↓ / n     thumb down (bad — negative signal)
  space / s skip
  ← / u     undo
  e         save
  q         quit (saves)

Reads live daily sources:
  data/approvedEvents.json  (which events are in the production/daily pool)
  data/events.json          (story text the game actually shows)

Writes: data/anecdote-ratings.json
        data/anecdote-taste-profile.json
"""
from __future__ import annotations

import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVENTS = ROOT / "data" / "events.json"
APPROVED = ROOT / "data" / "approvedEvents.json"
OUT = ROOT / "data" / "anecdote-ratings.json"
PROFILE = ROOT / "data" / "anecdote-taste-profile.json"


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


def wrap(text: str, width: int = 78) -> str:
    words = (text or "").split()
    if not words:
        return ""
    lines: list[str] = []
    cur: list[str] = []
    n = 0
    for w in words:
        add = len(w) + (1 if cur else 0)
        if cur and n + add > width:
            lines.append(" ".join(cur))
            cur = [w]
            n = len(w)
        else:
            cur.append(w)
            n += add
    if cur:
        lines.append(" ".join(cur))
    return "\n".join(lines)


def story_length_band(story: str) -> str:
    n = len((story or "").split())
    if n < 40:
        return "short"
    if n < 80:
        return "medium"
    if n < 120:
        return "long"
    return "very_long"


def story_traits(story: str) -> dict:
    s = story or ""
    lower = s.casefold()
    sentences = [x for x in re.split(r"[.!?]+", s) if x.strip()]
    return {
        "length": story_length_band(s),
        "sentenceCount": str(min(6, max(1, len(sentences)))),
        "hasNumber": "yes" if re.search(r"\d", s) else "no",
        "hasQuote": "yes" if '"' in s or "\u201c" in s or "'" in s and re.search(r"['\u2018\u2019].{3,}['\u2018\u2019]", s) else "no",
        "hasNamedPerson": "yes"
        if re.search(r"\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\b", s)
        else "no",
        "opensWithConcrete": "yes"
        if re.match(
            r"(?i)^(in |on |at |when |after |before |during |about |the |a |an |\d)",
            s.strip(),
        )
        else "no",
        "mentionsDeath": "yes" if re.search(r"(?i)\b(died|death|killed|executed)\b", lower) else "no",
        "mentionsDiscovery": "yes"
        if re.search(r"(?i)\b(found|discover|excavated|unearthed|noticed)\b", lower)
        else "no",
        "humorCue": "yes"
        if re.search(r"(?i)\b(reportedly|even |still |only |famous|ironically)\b", lower)
        else "no",
    }


def load_items() -> list[dict]:
    """Approved daily/production pool × live events.json stories (what the game shows)."""
    events_raw = json.loads(EVENTS.read_text(encoding="utf-8"))
    by_id = {e["id"]: e for e in events_raw if e.get("id")}
    approved = json.loads(APPROVED.read_text(encoding="utf-8"))
    approved_rows = approved.get("events") if isinstance(approved, dict) else approved
    items = []
    seen: set[str] = set()
    for row in approved_rows or []:
        eid = row.get("id")
        if not eid or eid in seen:
            continue
        # Skip tutorial stub — not a normal daily card.
        if str(eid).startswith("tutorial-"):
            continue
        e = by_id.get(eid)
        if not e:
            continue
        story = (e.get("story") or "").strip()
        # Prefer the playable prompt text from approvedEvents when present.
        event = (row.get("prompt") or e.get("event") or row.get("event") or "").strip()
        if not story or not event:
            continue
        seen.add(eid)
        items.append(
            {
                "id": eid,
                "event": event,
                "story": story,
                "title": row.get("event") or e.get("productionTitle") or eid,
                "era": e.get("era"),
                "type": e.get("type"),
                "region": e.get("region"),
                "difficulty": e.get("difficulty"),
                "importance": e.get("importance"),
                "popularity": e.get("popularity"),
                "phrasing": e.get("phrasing"),
                "traits": story_traits(story),
            }
        )
    return items


def load_state() -> dict:
    if OUT.exists():
        try:
            return json.loads(OUT.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"version": 1, "ratings": {}, "history": []}


def facet_rows(item: dict) -> list[tuple[str, object]]:
    t = item.get("traits") or {}
    return [
        ("era", item.get("era")),
        ("type", item.get("type")),
        ("region", item.get("region")),
        ("difficulty", item.get("difficulty")),
        ("importance", item.get("importance")),
        ("popularity", item.get("popularity")),
        ("phrasing", item.get("phrasing")),
        ("length", t.get("length")),
        ("sentenceCount", t.get("sentenceCount")),
        ("hasNumber", t.get("hasNumber")),
        ("hasQuote", t.get("hasQuote")),
        ("opensWithConcrete", t.get("opensWithConcrete")),
        ("humorCue", t.get("humorCue")),
        ("mentionsDiscovery", t.get("mentionsDiscovery")),
        ("mentionsDeath", t.get("mentionsDeath")),
    ]


def build_profile(items: list[dict], ratings: dict) -> dict:
    by_id = {it["id"]: it for it in items}
    liked = [by_id[k] for k, v in ratings.items() if v.get("vote") == 1 and k in by_id]
    disliked = [by_id[k] for k, v in ratings.items() if v.get("vote") == -1 and k in by_id]

    def tally(rows: list[dict]) -> dict:
        out: dict[str, Counter] = defaultdict(Counter)
        for it in rows:
            for k, v in facet_rows(it):
                if v is None or v == "":
                    continue
                out[k][str(v)] += 1
        return {k: dict(c) for k, c in out.items()}

    like_t = tally(liked)
    dislike_t = tally(disliked)
    prefer, avoid = [], []
    for facet in (
        "length",
        "hasNumber",
        "hasQuote",
        "opensWithConcrete",
        "humorCue",
        "type",
        "era",
        "region",
        "sentenceCount",
    ):
        lc = Counter(like_t.get(facet, {}))
        dc = Counter(dislike_t.get(facet, {}))
        for val, n in lc.items():
            if n - dc.get(val, 0) >= 2 and n >= 2:
                prefer.append(f"{facet}:{val}")
        for val, n in dc.items():
            if n - lc.get(val, 0) >= 2 and n >= 2:
                avoid.append(f"{facet}:{val}")

    guidance = []
    if prefer:
        guidance.append("Prefer: " + ", ".join(prefer))
    if avoid:
        guidance.append("Avoid: " + ", ".join(avoid))
    if not guidance:
        guidance.append("Not enough signal yet — keep rating anecdotes.")

    return {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "counts": {"likes": len(liked), "dislikes": len(disliked)},
        "likedFacets": like_t,
        "dislikedFacets": dislike_t,
        "prefer": prefer,
        "avoid": avoid,
        "guidance": guidance,
        "likedExamples": [
            {"id": it["id"], "event": it["event"], "story": it["story"]} for it in liked[:12]
        ],
        "dislikedExamples": [
            {"id": it["id"], "event": it["event"], "story": it["story"]} for it in disliked[:12]
        ],
    }


def save(state: dict, items: list[dict]) -> None:
    ratings = state.setdefault("ratings", {})
    liked_n = sum(1 for r in ratings.values() if r.get("vote") == 1)
    disliked_n = sum(1 for r in ratings.values() if r.get("vote") == -1)
    profile = build_profile(items, ratings)
    state["exportedAt"] = datetime.now(timezone.utc).isoformat()
    state["counts"] = {
        "likes": liked_n,
        "dislikes": disliked_n,
        "rated": liked_n + disliked_n,
        "skipped": sum(1 for r in ratings.values() if r.get("vote") == 0),
        "total": len(items),
    }
    state["profile"] = profile
    OUT.write_text(json.dumps(state, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    PROFILE.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def show(item: dict, state: dict, idx: int, total: int, left: int) -> None:
    clear()
    ratings = state.get("ratings") or {}
    liked = sum(1 for r in ratings.values() if r.get("vote") == 1)
    disliked = sum(1 for r in ratings.values() if r.get("vote") == -1)
    prior = ratings.get(item["id"])
    mark = ""
    if prior:
        mark = {1: " [LIKED]", -1: " [DISLIKED]", 0: " [SKIPPED]"}.get(prior.get("vote"), "")
    print("Anecdote taste  ↑ good  ↓ bad  space skip  ← undo  e save  q quit")
    print(
        f"{idx + 1}/{total}  left {left}  liked {liked}  disliked {disliked}  "
        f"rated {liked + disliked}{mark}"
    )
    print()
    print("=" * 78)
    print("EVENT")
    print("-" * 78)
    print(wrap(item["event"]))
    if item.get("title"):
        print(f"\n({item['title']})")
    meta = " · ".join(
        x
        for x in (
            item.get("era"),
            item.get("type"),
            item.get("region"),
            f"imp {item['importance']}/5" if item.get("importance") is not None else None,
        )
        if x
    )
    if meta:
        print(meta)
    print()
    print("=" * 78)
    print("ANECDOTE")
    print("-" * 78)
    print(wrap(item["story"]))
    print("=" * 78)
    t = item.get("traits") or {}
    print(
        f"[{t.get('length')}, {t.get('sentenceCount')} sent, "
        f"numbers={t.get('hasNumber')}, quote={t.get('hasQuote')}]  id={item['id']}"
    )
    print()


def main() -> int:
    if not EVENTS.exists():
        print(f"Missing {EVENTS}", file=sys.stderr)
        return 1
    if not APPROVED.exists():
        print(f"Missing {APPROVED}", file=sys.stderr)
        return 1
    items = load_items()
    if not items:
        print("No approved daily events with stories found.", file=sys.stderr)
        return 1

    state = load_state()
    state.setdefault("ratings", {})
    state.setdefault("history", [])
    by_id = {it["id"]: it for it in items}

    unrated = [it for it in items if it["id"] not in state["ratings"]]
    rated = [it for it in items if it["id"] in state["ratings"]]
    queue = unrated + rated
    i = 0

    while True:
        if i >= len(queue):
            save(state, items)
            clear()
            print("Done — reached end of queue.")
            print(f"Saved → {OUT}")
            print(f"Profile → {PROFILE}")
            c = state.get("counts") or {}
            print(f"liked {c.get('likes', 0)} / disliked {c.get('dislikes', 0)}")
            return 0

        item = queue[i]
        left = sum(1 for it in queue[i:] if it["id"] not in state["ratings"])
        show(item, state, i, len(queue), left)
        k = getch()

        if k in ("q", "\x03"):
            save(state, items)
            print(f"\nSaved → {OUT}")
            print(f"Profile → {PROFILE}")
            return 0
        if k == "e":
            save(state, items)
            print(f"\n(saved) {OUT}", flush=True)
            getch()
            continue
        if k in ("left", "u", "U", "\b"):
            if not state["history"]:
                continue
            last_id = state["history"].pop()
            state["ratings"].pop(last_id, None)
            save(state, items)
            # Jump back to that item if present.
            for j, it in enumerate(queue):
                if it["id"] == last_id:
                    i = j
                    break
            continue
        if k in (" ", "right", "s", "S"):
            # Soft skip: advance without burning the item (still unrated next run).
            state["history"].append(item["id"])
            i += 1
            continue
        if k in ("up", "y", "Y", "\r"):
            state["ratings"][item["id"]] = {
                "vote": 1,
                "event": item["event"],
                "story": item["story"],
                "title": item.get("title"),
                "traits": item.get("traits"),
                "era": item.get("era"),
                "type": item.get("type"),
                "region": item.get("region"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["history"].append(item["id"])
            save(state, items)
            i += 1
            continue
        if k in ("down", "n", "N"):
            state["ratings"][item["id"]] = {
                "vote": -1,
                "event": item["event"],
                "story": item["story"],
                "title": item.get("title"),
                "traits": item.get("traits"),
                "era": item.get("era"),
                "type": item.get("type"),
                "region": item.get("region"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["history"].append(item["id"])
            save(state, items)
            i += 1
            continue


if __name__ == "__main__":
    raise SystemExit(main())
