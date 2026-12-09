#!/usr/bin/env python3
"""Build a production prompt pool with ↑/↓ thumbs + difficulty labels.

Target: 150 accepted prompts at ~40% easy / 20% medium / 40% hard.

Sources (in order, until exhausted):
  1. data/prompt-candidates.json
  2. data/prompt-candidates-batch2.json
  3. data/event-candidates.json  (no prompt sentence yet → title + significance)
  4. data/event-candidates-batch2.json

Keys:
  ↑ / y   like → then 1 easy · 2 medium · 3 hard
  ↓ / n   dislike (skip for production)
  → / s   skip for now (can show again later only if you clear storage)
  ← / u   undo last decision
  e       save
  q       quit (saves)

Already-rated ids in data/production-pool-ratings.json are never re-shown.
When accepted difficulties skew hard, the next card prefers proposed-easy items.
"""
from __future__ import annotations

import json
import os
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "production-pool-ratings.json"

GOAL = 150
TARGET_FRAC = {"easy": 0.40, "medium": 0.20, "hard": 0.40}
DIFF_KEYS = {"1": "easy", "2": "medium", "3": "hard"}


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


def load_json(path: Path):
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def format_answer(ans) -> str:
    if ans is None:
        return ""
    if isinstance(ans, str):
        return ans
    if isinstance(ans, dict):
        if ans.get("label"):
            return str(ans["label"])
        amount = ans.get("amount")
        unit = ans.get("unit") or ""
        year = ans.get("year")
        if year is not None:
            return str(year)
        if amount is not None:
            return f"{amount} {unit}".strip()
    return str(ans)


def normalize_diff(raw) -> str | None:
    if raw is None:
        return None
    s = str(raw).strip().lower()
    if s in ("easy", "medium", "hard"):
        return s
    if s in DIFF_KEYS:
        return DIFF_KEYS[s]
    return None


def guess_diff(item: dict) -> str:
    """Heuristic proposed difficulty when lists omit a label."""
    pop = item.get("popularity")
    imp = item.get("importance")
    try:
        pop_i = int(pop) if pop is not None else 3
    except (TypeError, ValueError):
        pop_i = 3
    try:
        imp_i = int(imp) if imp is not None else 3
    except (TypeError, ValueError):
        imp_i = 3
    if pop_i >= 4 and imp_i >= 3:
        return "easy"
    if pop_i <= 2:
        return "hard"
    return "medium"


def load_pool() -> list[dict]:
    """Merge generated lists; first occurrence of an id / event wins."""
    items: list[dict] = []
    seen_ids: set[str] = set()
    seen_events: set[str] = set()

    def add(row: dict):
        rid = row["id"]
        if rid in seen_ids:
            return
        eid = row.get("eventId") or row.get("fromCandidate")
        if eid and eid in seen_events:
            return
        seen_ids.add(rid)
        if eid:
            seen_events.add(eid)
        items.append(row)

    for path in (
        ROOT / "data" / "prompt-candidates.json",
        ROOT / "data" / "prompt-candidates-batch2.json",
    ):
        data = load_json(path)
        if not data:
            continue
        for p in data.get("prompts") or []:
            proposed = normalize_diff(p.get("difficulty")) or guess_diff(p)
            add(
                {
                    "id": p["id"],
                    "kind": "prompt",
                    "sourceFile": path.name,
                    "eventId": p.get("eventId") or p.get("fromCandidate"),
                    "fromCandidate": p.get("fromCandidate"),
                    "title": p.get("eventTitle") or "",
                    "prompt": p.get("prompt") or "",
                    "significance": p.get("significance") or "",
                    "answer": format_answer(p.get("answer")),
                    "era": p.get("era") or "",
                    "type": p.get("type") or "",
                    "region": p.get("region") or "",
                    "importance": p.get("importance"),
                    "popularity": p.get("popularity"),
                    "phrasing": p.get("phrasing"),
                    "proposedDifficulty": proposed,
                    "raw": p,
                }
            )

    for path in (
        ROOT / "data" / "event-candidates.json",
        ROOT / "data" / "event-candidates-batch2.json",
    ):
        data = load_json(path)
        if not data:
            continue
        for e in data.get("events") or []:
            eid = e.get("id")
            if not eid or eid in seen_events:
                continue
            proposed = (
                normalize_diff(e.get("proposedDifficulty"))
                or normalize_diff(e.get("difficulty"))
                or guess_diff(e)
            )
            title = e.get("title") or ""
            sig = e.get("significance") or ""
            prompt = f"{title}. {sig}".strip() if sig else title
            add(
                {
                    "id": f"event-{eid}",
                    "kind": "event",
                    "sourceFile": path.name,
                    "eventId": eid,
                    "fromCandidate": eid,
                    "title": title,
                    "prompt": prompt,
                    "significance": sig,
                    "answer": format_answer(e.get("when")),
                    "era": e.get("era") or "",
                    "type": e.get("type") or "",
                    "region": e.get("region") or "",
                    "importance": e.get("importance"),
                    "popularity": e.get("popularity"),
                    "phrasing": e.get("phrasing"),
                    "proposedDifficulty": proposed,
                    "raw": e,
                }
            )

    return items


def load_state() -> dict:
    if OUT.exists():
        try:
            return json.loads(OUT.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "version": 1,
        "goal": GOAL,
        "targetFrac": TARGET_FRAC,
        "ratings": {},
        "accepted": [],
        "history": [],
    }


def accepted_counts(state: dict) -> Counter:
    c: Counter = Counter()
    for row in state.get("accepted") or []:
        d = normalize_diff(row.get("difficulty"))
        if d:
            c[d] += 1
    return c


def targets_for_goal() -> dict[str, int]:
    return {
        "easy": int(round(GOAL * TARGET_FRAC["easy"])),
        "medium": int(round(GOAL * TARGET_FRAC["medium"])),
        "hard": int(round(GOAL * TARGET_FRAC["hard"])),
    }


def deficit(state: dict) -> dict[str, float]:
    """How many more of each difficulty we still want (can be 0)."""
    have = accepted_counts(state)
    want = targets_for_goal()
    return {d: max(0.0, want[d] - have.get(d, 0)) for d in want}


def pick_next(pool: list[dict], state: dict) -> dict | None:
    rated = set((state.get("ratings") or {}).keys())
    remaining = [it for it in pool if it["id"] not in rated]
    if not remaining:
        return None

    need = deficit(state)
    # Soft priority: items whose proposedDifficulty is most under-filled.
    # If hard-dominated, easy/medium proposed items float to the front.
    def score(it: dict) -> tuple:
        prop = it.get("proposedDifficulty") or "medium"
        # Higher deficit first; slight preference for matching proposed tag.
        return (-need.get(prop, 0.0), prop != "easy", it["id"])

    remaining.sort(key=score)
    return remaining[0]


def save(state: dict) -> None:
    counts = accepted_counts(state)
    state["exportedAt"] = datetime.now(timezone.utc).isoformat()
    state["goal"] = GOAL
    state["targetFrac"] = TARGET_FRAC
    state["counts"] = {
        "accepted": sum(counts.values()),
        "disliked": sum(
            1 for v in (state.get("ratings") or {}).values() if v.get("vote") == -1
        ),
        "rated": len(state.get("ratings") or {}),
        "easy": counts.get("easy", 0),
        "medium": counts.get("medium", 0),
        "hard": counts.get("hard", 0),
        "targets": targets_for_goal(),
        "deficits": deficit(state),
    }
    OUT.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")


def clear():
    os.system("cls" if os.name == "nt" else "clear")


def show(item: dict, state: dict, pool_left: int) -> None:
    clear()
    counts = accepted_counts(state)
    want = targets_for_goal()
    need = deficit(state)
    n_acc = sum(counts.values())
    print(f"PRODUCTION POOL  ·  accepted {n_acc}/{GOAL}")
    print(
        f"  easy {counts.get('easy', 0)}/{want['easy']}  "
        f"medium {counts.get('medium', 0)}/{want['medium']}  "
        f"hard {counts.get('hard', 0)}/{want['hard']}"
    )
    print(
        f"  still need → easy {need['easy']:.0f} · "
        f"medium {need['medium']:.0f} · hard {need['hard']:.0f}"
    )
    print(f"  unrated left in lists: {pool_left}")
    print("=" * 72)
    print(item.get("title") or "(untitled)")
    print("-" * 72)
    print(item.get("prompt") or "")
    print("-" * 72)
    if item.get("significance") and item["significance"] not in (item.get("prompt") or ""):
        print(f"why:   {item['significance']}")
    print(f"when:  {item.get('answer') or '?'}")
    print(
        f"era:   {item.get('era')}  ·  type: {item.get('type')}  ·  "
        f"region: {item.get('region')}"
    )
    print(
        f"imp/pop: {item.get('importance')}/{item.get('popularity')}  ·  "
        f"proposed: {item.get('proposedDifficulty')}  ·  "
        f"from: {item.get('sourceFile')} ({item.get('kind')})"
    )
    print("=" * 72)
    print("↑/y keep  ·  ↓/n reject  ·  →/s skip  ·  ←/u undo  ·  e save  ·  q quit")
    print("After keep: 1 easy · 2 medium · 3 hard  (Esc cancel keep)")


def ask_difficulty() -> str | None:
    print("\nDifficulty?  1 easy · 2 medium · 3 hard  (Esc cancel)", flush=True)
    while True:
        k = getch()
        if k in ("\x1b", "q", "\x03"):
            return None
        if k in DIFF_KEYS:
            return DIFF_KEYS[k]
        if k in ("e", "E") and False:
            pass


def main() -> None:
    pool = load_pool()
    if not pool:
        print("No candidate lists found under data/.", file=sys.stderr)
        sys.exit(1)

    state = load_state()
    state.setdefault("ratings", {})
    state.setdefault("accepted", [])
    state.setdefault("history", [])

    # Drop accepted rows that lost their rating entry
    rated_ids = set(state["ratings"].keys())
    state["accepted"] = [
        a for a in state["accepted"] if a.get("id") in rated_ids
    ]

    while True:
        counts = accepted_counts(state)
        if sum(counts.values()) >= GOAL:
            save(state)
            clear()
            print(f"Done — reached {GOAL} accepted prompts.")
            print(f"Saved → {OUT}")
            print(
                f"easy {counts.get('easy', 0)} · "
                f"medium {counts.get('medium', 0)} · "
                f"hard {counts.get('hard', 0)}"
            )
            return

        item = pick_next(pool, state)
        if item is None:
            save(state)
            clear()
            print("Candidate lists exhausted before hitting the goal.")
            print(f"Accepted {sum(counts.values())}/{GOAL}. Saved → {OUT}")
            print("Generate more candidates, then re-run this script.")
            return

        left = sum(1 for it in pool if it["id"] not in state["ratings"])
        show(item, state, left)
        k = getch()

        if k in ("q", "\x03"):
            save(state)
            print(f"\nSaved → {OUT}")
            return
        if k == "e":
            save(state)
            print(f"\n(saved) {OUT}", flush=True)
            getch()
            continue
        if k in ("up", "y", "Y"):
            diff = ask_difficulty()
            if diff is None:
                continue
            entry = {
                "vote": 1,
                "difficulty": diff,
                "proposedDifficulty": item.get("proposedDifficulty"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
                "title": item.get("title"),
                "prompt": item.get("prompt"),
                "eventId": item.get("eventId"),
                "kind": item.get("kind"),
                "sourceFile": item.get("sourceFile"),
                "era": item.get("era"),
                "type": item.get("type"),
                "region": item.get("region"),
                "answer": item.get("answer"),
                "significance": item.get("significance"),
                "importance": item.get("importance"),
                "popularity": item.get("popularity"),
            }
            state["ratings"][item["id"]] = entry
            state["accepted"].append({"id": item["id"], **entry})
            state["history"].append(item["id"])
            save(state)
            continue
        if k in ("down", "n", "N"):
            state["ratings"][item["id"]] = {
                "vote": -1,
                "difficulty": None,
                "proposedDifficulty": item.get("proposedDifficulty"),
                "ratedAt": datetime.now(timezone.utc).isoformat(),
                "title": item.get("title"),
                "prompt": item.get("prompt"),
            }
            state["history"].append(item["id"])
            save(state)
            continue
        if k in ("right", "s", "S"):
            # Record skip so it does not repeat this run / future runs.
            state["ratings"][item["id"]] = {
                "vote": 0,
                "difficulty": None,
                "skipped": True,
                "ratedAt": datetime.now(timezone.utc).isoformat(),
                "title": item.get("title"),
            }
            state["history"].append(item["id"])
            save(state)
            continue
        if k in ("left", "u", "U", "\b"):
            if not state["history"]:
                continue
            prev = state["history"].pop()
            state["ratings"].pop(prev, None)
            state["accepted"] = [a for a in state["accepted"] if a.get("id") != prev]
            save(state)
            continue


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nInterrupted.", file=sys.stderr)
        sys.exit(130)
