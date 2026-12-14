#!/usr/bin/env python3
"""Thumb-rate the top-N importance-ranked pipeline events as game-prompt candidates.

Pool: first 150 rows of timeline_pipeline/events_ranked.jsonl (run rank_events.py first).

Keys (same as anecdote rater):
  ↑ / y     thumb up (good prompt candidate)
  ↓ / n     thumb down (bad / skip for game)
  space / s soft skip
  ← / u     undo
  e         save
  q         quit (saves)

Writes:
  data/top-event-ratings.json
  data/top-event-taste-profile.json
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
RANKED = ROOT / "timeline_pipeline" / "events_ranked.jsonl"
OUT = ROOT / "data" / "top-event-ratings.json"
PROFILE = ROOT / "data" / "top-event-taste-profile.json"
PRESENT = 2000.0  # pipeline BP reference
DEFAULT_TOP = 150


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


def ybp_to_label(ybp: float) -> str:
    ybp = float(ybp)
    if ybp >= 1_000_000_000:
        return f"~{ybp / 1_000_000_000:.2f} Ga"
    if ybp >= 1_000_000:
        return f"~{ybp / 1_000_000:.2f} Ma"
    if ybp >= 10_000:
        return f"~{int(round(ybp)):,} ybp"
    if ybp >= PRESENT:
        bce = int(round(ybp - PRESENT + 1))
        return f"~{bce} BCE"
    year = int(round(PRESENT - ybp))
    if year <= 0:
        return "present"
    return f"{year} CE"


def era_bucket(ybp: float) -> str:
    ybp = float(ybp)
    if ybp > 12_000:
        return "prehistory"
    if ybp > 3000:
        return "ancient_early"
    if ybp > 1500:
        return "ancient_late"
    if ybp > 500:
        return "postclassical"
    if ybp > 200:
        return "early_modern"
    return "modern"


def make_prompt(name: str, category: str | None) -> str:
    """Draft HistoTap-style dating prompt from the ranked event name."""
    n = (name or "").strip()
    # Collapse wiki bold/cite noise sometimes present in deep-time names.
    n = re.sub(r"'{2,}", "", n)
    n = re.sub(r"\{\{.*?\}\}", "", n)
    n = re.sub(r"\s+", " ", n).strip(" .")
    if len(n) > 90:
        n = n[:87].rsplit(" ", 1)[0] + "…"
    cat = (category or "").casefold()
    if cat == "people":
        return f"Date the lifetime midpoint / era of {n}."
    if cat in ("war", "battle", "revolution"):
        return f"Date {n}."
    if cat in ("empire", "polity", "country"):
        return f"Date the height / founding era of {n}."
    return f"Date {n}."


def load_top(n: int = DEFAULT_TOP) -> list[dict]:
    if not RANKED.exists():
        raise FileNotFoundError(
            f"Missing {RANKED} — run: python timeline_pipeline/rank_events.py"
        )
    rows = []
    with RANKED.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            e = json.loads(line)
            name = (e.get("name") or e.get("wiki_title") or "").strip()
            if not name:
                continue
            key = str(
                e.get("wikidata_id")
                or e.get("wiki_title")
                or e.get("id")
                or name
            )
            rows.append(
                {
                    "id": key,
                    "rank": e.get("rank") or len(rows) + 1,
                    "name": name,
                    "prompt": make_prompt(name, e.get("category")),
                    "ybp": e.get("ybp"),
                    "when": ybp_to_label(float(e.get("ybp") or 0)),
                    "era": era_bucket(float(e.get("ybp") or 0)),
                    "category": e.get("category"),
                    "vital_level": e.get("vital_level"),
                    "importance_prior": e.get("importance_prior"),
                    "score": e.get("score"),
                    "sitelinks": e.get("sitelinks"),
                    "wiki_title": e.get("wiki_title"),
                    "wikidata_id": e.get("wikidata_id"),
                }
            )
            if len(rows) >= n:
                break
    return rows


def load_state() -> dict:
    if OUT.exists():
        try:
            return json.loads(OUT.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"version": 1, "ratings": {}, "history": []}


def facet_rows(item: dict) -> list[tuple[str, object]]:
    return [
        ("category", item.get("category")),
        ("era", item.get("era")),
        ("vital_level", item.get("vital_level")),
        (
            "importance_band",
            "high"
            if (item.get("score") or 0) >= 0.95
            else "mid"
            if (item.get("score") or 0) >= 0.8
            else "low",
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
    for facet in ("category", "era", "vital_level", "importance_band"):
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
        guidance.append("Not enough signal yet — keep rating top events.")

    return {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "counts": {"likes": len(liked), "dislikes": len(disliked)},
        "likedFacets": like_t,
        "dislikedFacets": dislike_t,
        "prefer": prefer,
        "avoid": avoid,
        "guidance": guidance,
        "likedExamples": [
            {"id": it["id"], "prompt": it["prompt"], "name": it["name"], "when": it["when"]}
            for it in liked[:20]
        ],
        "dislikedExamples": [
            {"id": it["id"], "prompt": it["prompt"], "name": it["name"], "when": it["when"]}
            for it in disliked[:20]
        ],
    }


def save(state: dict, items: list[dict]) -> None:
    ratings = state.setdefault("ratings", {})
    liked_n = sum(1 for r in ratings.values() if r.get("vote") == 1)
    disliked_n = sum(1 for r in ratings.values() if r.get("vote") == -1)
    profile = build_profile(items, ratings)
    state["exportedAt"] = datetime.now(timezone.utc).isoformat()
    state["pool"] = "top_ranked_events"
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
    print("Top-event prompt taste  ↑ good  ↓ bad  space skip  ← undo  e save  q quit")
    print(
        f"{idx + 1}/{total}  left {left}  liked {liked}  disliked {disliked}  "
        f"rated {liked + disliked}{mark}"
    )
    print()
    print("=" * 78)
    print(f"IMPORTANCE RANK  #{item.get('rank')}   score={item.get('score')}")
    print("=" * 78)
    print("EVENT")
    print("-" * 78)
    print(wrap(item["name"]))
    print()
    print("DRAFT PROMPT")
    print("-" * 78)
    print(wrap(item["prompt"]))
    print()
    print("=" * 78)
    print(
        f"when: {item.get('when')}   era: {item.get('era')}   "
        f"category: {item.get('category')}"
    )
    print(
        f"vital: L{item.get('vital_level')}   "
        f"sitelinks: {item.get('sitelinks')}   "
        f"id: {item['id']}"
    )
    print()


def main() -> int:
    top_n = DEFAULT_TOP
    if len(sys.argv) > 1:
        try:
            top_n = int(sys.argv[1])
        except ValueError:
            print("usage: python scripts/rate_top_events.py [N]", file=sys.stderr)
            return 1
    try:
        items = load_top(top_n)
    except FileNotFoundError as err:
        print(err, file=sys.stderr)
        return 1
    if not items:
        print("No ranked events found.", file=sys.stderr)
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
            print("Done — reached end of top-event queue.")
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
                "rank": item.get("rank"),
                "name": item["name"],
                "prompt": item["prompt"],
                "when": item.get("when"),
                "era": item.get("era"),
                "category": item.get("category"),
                "vital_level": item.get("vital_level"),
                "score": item.get("score"),
                "sitelinks": item.get("sitelinks"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["history"].append(item["id"])
            save(state, items)
            i += 1
            continue
        if k in ("down", "n", "N"):
            state["ratings"][item["id"]] = {
                "vote": -1,
                "rank": item.get("rank"),
                "name": item["name"],
                "prompt": item["prompt"],
                "when": item.get("when"),
                "era": item.get("era"),
                "category": item.get("category"),
                "vital_level": item.get("vital_level"),
                "score": item.get("score"),
                "sitelinks": item.get("sitelinks"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["history"].append(item["id"])
            save(state, items)
            i += 1
            continue


if __name__ == "__main__":
    raise SystemExit(main())
