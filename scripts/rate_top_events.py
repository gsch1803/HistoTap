#!/usr/bin/env python3
"""Thumb-rate prompts currently on the approved / daily production list.

Pool: data/approvedEvents.json (skips tutorial-*). Enriched with era/type/region
from data/events.json when available.

Keys:
  ↑ / y     thumb up (good prompt)
  ↓ / n     thumb down (bad prompt)
  space / s soft skip
  ← / u     undo
  e         save
  q         quit (saves)

Writes:
  data/approved-prompt-ratings.json
  data/approved-prompt-taste-profile.json
"""

from __future__ import annotations

import json
import os
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APPROVED = ROOT / "data" / "approvedEvents.json"
EVENTS = ROOT / "data" / "events.json"
OUT = ROOT / "data" / "approved-prompt-ratings.json"
PROFILE = ROOT / "data" / "approved-prompt-taste-profile.json"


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


def format_date(date: dict | None) -> str:
    if not isinstance(date, dict):
        return "?"
    label = date.get("label")
    if label:
        return str(label)
    amount = date.get("amount")
    unit = date.get("unit") or date.get("era") or ""
    if amount is None:
        return "?"
    return f"{amount}{unit}"


def load_items() -> list[dict]:
    approved = json.loads(APPROVED.read_text(encoding="utf-8"))
    rows = approved.get("events") if isinstance(approved, dict) else approved
    by_id: dict[str, dict] = {}
    if EVENTS.exists():
        for e in json.loads(EVENTS.read_text(encoding="utf-8")):
            if e.get("id"):
                by_id[e["id"]] = e

    items = []
    for row in rows or []:
        eid = row.get("id")
        if not eid or str(eid).startswith("tutorial-"):
            continue
        prompt = (row.get("prompt") or "").strip()
        title = (row.get("event") or "").strip()
        if not prompt:
            continue
        live = by_id.get(eid) or {}
        items.append(
            {
                "id": eid,
                "title": title or eid,
                "prompt": prompt,
                "date": format_date(row.get("date")),
                "timelineResolutionYears": row.get("timelineResolutionYears"),
                "era": live.get("era"),
                "type": live.get("type"),
                "region": live.get("region"),
                "difficulty": live.get("difficulty"),
                "importance": live.get("importance"),
                "popularity": live.get("popularity"),
                "phrasing": live.get("phrasing"),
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
    return [
        ("era", item.get("era")),
        ("type", item.get("type")),
        ("region", item.get("region")),
        ("difficulty", item.get("difficulty")),
        ("importance", item.get("importance")),
        ("popularity", item.get("popularity")),
        ("phrasing", item.get("phrasing")),
        (
            "prompt_len",
            "short"
            if len((item.get("prompt") or "").split()) < 12
            else "medium"
            if len((item.get("prompt") or "").split()) < 20
            else "long",
        ),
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
    for facet in ("era", "type", "region", "phrasing", "prompt_len", "difficulty"):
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
        guidance.append("Not enough signal yet — keep rating approved prompts.")

    return {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "counts": {"likes": len(liked), "dislikes": len(disliked)},
        "likedFacets": like_t,
        "dislikedFacets": dislike_t,
        "prefer": prefer,
        "avoid": avoid,
        "guidance": guidance,
        "likedExamples": [
            {"id": it["id"], "title": it["title"], "prompt": it["prompt"], "date": it["date"]}
            for it in liked[:20]
        ],
        "dislikedExamples": [
            {"id": it["id"], "title": it["title"], "prompt": it["prompt"], "date": it["date"]}
            for it in disliked[:20]
        ],
    }


def save(state: dict, items: list[dict]) -> None:
    ratings = state.setdefault("ratings", {})
    liked_n = sum(1 for r in ratings.values() if r.get("vote") == 1)
    disliked_n = sum(1 for r in ratings.values() if r.get("vote") == -1)
    profile = build_profile(items, ratings)
    state["exportedAt"] = datetime.now(timezone.utc).isoformat()
    state["pool"] = "approvedEvents"
    state["poolSize"] = len(items)
    state["counts"] = {
        "likes": liked_n,
        "dislikes": disliked_n,
        "rated": liked_n + disliked_n,
        "total": len(items),
    }
    state["profile"] = profile
    OUT.parent.mkdir(parents=True, exist_ok=True)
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
        mark = {1: " [LIKED]", -1: " [DISLIKED]"}.get(prior.get("vote"), "")
    print("Approved-prompt taste  ↑ good  ↓ bad  space skip  ← undo  e save  q quit")
    print(
        f"{idx + 1}/{total}  left {left}  liked {liked}  disliked {disliked}  "
        f"rated {liked + disliked}{mark}"
    )
    print()
    print("=" * 78)
    print("EVENT")
    print("-" * 78)
    print(wrap(item["title"]))
    print(f"answer: {item.get('date')}   snap: {item.get('timelineResolutionYears')} yr")
    print()
    print("=" * 78)
    print("PROMPT")
    print("-" * 78)
    print(wrap(item["prompt"]))
    print("=" * 78)
    meta = " · ".join(
        x
        for x in (
            item.get("era"),
            item.get("type"),
            item.get("region"),
            f"imp {item['importance']}/5" if item.get("importance") is not None else None,
            f"pop {item['popularity']}/5" if item.get("popularity") is not None else None,
        )
        if x
    )
    if meta:
        print(meta)
    print(f"id: {item['id']}")
    print()


def main() -> int:
    if not APPROVED.exists():
        print(f"Missing {APPROVED}", file=sys.stderr)
        return 1
    items = load_items()
    if not items:
        print("No approved prompts found.", file=sys.stderr)
        return 1

    state = load_state()
    state.setdefault("ratings", {})
    state.setdefault("history", [])

    unrated = [it for it in items if it["id"] not in state["ratings"]]
    rated = [it for it in items if it["id"] in state["ratings"]]
    queue = unrated + rated
    i = 0

    while True:
        if i >= len(queue):
            save(state, items)
            clear()
            print("Done — reached end of approved prompt queue.")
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
            for j, it in enumerate(queue):
                if it["id"] == last_id:
                    i = j
                    break
            continue
        if k in (" ", "right", "s", "S"):
            state["history"].append(item["id"])
            i += 1
            continue
        if k in ("up", "y", "Y", "\r"):
            state["ratings"][item["id"]] = {
                "vote": 1,
                "title": item["title"],
                "prompt": item["prompt"],
                "date": item.get("date"),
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
                "title": item["title"],
                "prompt": item["prompt"],
                "date": item.get("date"),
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
