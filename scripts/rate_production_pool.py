#!/usr/bin/env python3
"""Build a production prompt pool with ↑/↓ thumbs + difficulty labels.

Target: 150 accepted prompts at ~40% easy / 20% medium / 40% hard.

Sources (auto-discovered):
  data/prompt-candidates.json
  data/prompt-candidates-batch*.json
  data/event-candidates.json
  data/event-candidates-batch*.json

Deduping:
  Never re-shows the same id, eventId/fromCandidate, title, or prompt text
  you already ↑ / ↓ / skipped — even when the same topic appears once as an
  event-* row and again as a prompt-* row.

Keys:
  ↑ / y   like → then 1 easy · 2 medium · 3 hard
  ↓ / n   dislike
  → / s   skip (blocked forever unless you undo / edit the JSON)
  ← / u   undo last decision
  e       save
  q       quit (saves)

When the unseen pool is empty:
  python scripts/generate_production_batch.py
  python scripts/rate_production_pool.py
"""
from __future__ import annotations

import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = DATA / "production-pool-ratings.json"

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


def norm_text(s: str) -> str:
    s = (s or "").strip().lower()
    s = s.replace("–", "-").replace("—", "-")
    return re.sub(r"\s+", " ", s)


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
        era = ans.get("era")
        if year is not None:
            suffix = " BCE" if str(era).upper() in ("BCE", "BC") else ""
            if str(era).upper() in ("CE", "AD"):
                suffix = ""
            return f"{year}{suffix}".strip()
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
    """Merge candidate lists; prefer prompts; dedupe by id / event / title."""
    items: list[dict] = []
    seen_ids: set[str] = set()
    seen_events: set[str] = set()
    seen_titles: set[str] = set()

    def add(row: dict):
        rid = row["id"]
        if rid in seen_ids:
            return
        eid = row.get("eventId") or row.get("fromCandidate")
        title_n = norm_text(row.get("title") or "")
        if eid and eid in seen_events:
            return
        if title_n and title_n in seen_titles:
            return
        seen_ids.add(rid)
        if eid:
            seen_events.add(eid)
        if title_n:
            seen_titles.add(title_n)
        items.append(row)

    prompt_files = [DATA / "prompt-candidates.json"] + sorted(
        DATA.glob("prompt-candidates-batch*.json")
    )
    for path in prompt_files:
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

    event_files = [DATA / "event-candidates.json"] + sorted(
        DATA.glob("event-candidates-batch*.json")
    )
    for path in event_files:
        data = load_json(path)
        if not data:
            continue
        for e in data.get("events") or []:
            eid = e.get("id")
            if not eid:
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


def blocked_from_state(state: dict) -> dict[str, set[str]]:
    """Ids / eventIds / titles / prompts already decided — never show again."""
    ids: set[str] = set()
    eids: set[str] = set()
    titles: set[str] = set()
    prompts: set[str] = set()
    for key, v in (state.get("ratings") or {}).items():
        ids.add(key)
        if key.startswith("event-"):
            eids.add(key[len("event-") :])
        for field in ("eventId", "fromCandidate"):
            if v.get(field):
                eids.add(str(v[field]))
        if v.get("title"):
            titles.add(norm_text(v["title"]))
        if v.get("prompt"):
            prompts.add(norm_text(v["prompt"]))
    return {"ids": ids, "eids": eids, "titles": titles, "prompts": prompts}


def is_blocked(item: dict, blocked: dict[str, set[str]]) -> bool:
    if item["id"] in blocked["ids"]:
        return True
    eid = item.get("eventId") or item.get("fromCandidate")
    if eid and str(eid) in blocked["eids"]:
        return True
    title_n = norm_text(item.get("title") or "")
    if title_n and title_n in blocked["titles"]:
        return True
    prompt_n = norm_text(item.get("prompt") or "")
    if prompt_n and prompt_n in blocked["prompts"]:
        return True
    return False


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
    have = accepted_counts(state)
    want = targets_for_goal()
    return {d: max(0.0, want[d] - have.get(d, 0)) for d in want}


def remaining_items(pool: list[dict], state: dict) -> list[dict]:
    blocked = blocked_from_state(state)
    return [it for it in pool if not is_blocked(it, blocked)]


def pick_next(pool: list[dict], state: dict) -> dict | None:
    remaining = remaining_items(pool, state)
    if not remaining:
        return None

    need = deficit(state)

    def score(it: dict) -> tuple:
        prop = it.get("proposedDifficulty") or "medium"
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


def print_exhausted(accepted: int) -> None:
    print("Unseen candidates are exhausted (no more new titles).")
    print(f"Accepted so far: {accepted}/{GOAL}. Saved → {OUT}")
    print()
    print("Generate a fresh batch, then resume rating:")
    print()
    print("  python scripts/generate_production_batch.py")
    print("  python scripts/rate_production_pool.py")
    print()


def rating_stub(item: dict, vote: int, **extra) -> dict:
    return {
        "vote": vote,
        "difficulty": extra.get("difficulty"),
        "proposedDifficulty": item.get("proposedDifficulty"),
        "ratedAt": datetime.now(timezone.utc).isoformat(),
        "title": item.get("title"),
        "prompt": item.get("prompt"),
        "eventId": item.get("eventId") or item.get("fromCandidate"),
        "fromCandidate": item.get("fromCandidate"),
        "kind": item.get("kind"),
        "sourceFile": item.get("sourceFile"),
        **{k: v for k, v in extra.items() if k != "difficulty" or v is not None},
    }


def main() -> None:
    pool = load_pool()
    if not pool:
        print("No candidate lists found under data/.", file=sys.stderr)
        sys.exit(1)

    state = load_state()
    state.setdefault("ratings", {})
    state.setdefault("accepted", [])
    state.setdefault("history", [])

    rated_ids = set(state["ratings"].keys())
    state["accepted"] = [a for a in state["accepted"] if a.get("id") in rated_ids]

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
            print_exhausted(sum(counts.values()))
            return

        left = len(remaining_items(pool, state))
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
            entry = rating_stub(
                item,
                1,
                difficulty=diff,
                era=item.get("era"),
                type=item.get("type"),
                region=item.get("region"),
                answer=item.get("answer"),
                significance=item.get("significance"),
                importance=item.get("importance"),
                popularity=item.get("popularity"),
            )
            state["ratings"][item["id"]] = entry
            state["accepted"].append({"id": item["id"], **entry})
            state["history"].append(item["id"])
            save(state)
            continue
        if k in ("down", "n", "N"):
            state["ratings"][item["id"]] = rating_stub(item, -1, difficulty=None)
            state["history"].append(item["id"])
            save(state)
            continue
        if k in ("right", "s", "S"):
            stub = rating_stub(item, 0, difficulty=None)
            stub["skipped"] = True
            state["ratings"][item["id"]] = stub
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
