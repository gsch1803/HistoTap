#!/usr/bin/env python3
"""Thumb prompts: ↑/y like · ↓/n dislike · →/s skip · ←/u undo · e save · q quit
Updates data/prompt-ratings.json and a living data/prompt-taste-profile.json."""
import json
import os
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CAND = ROOT / "data" / "prompt-candidates.json"
OUT = ROOT / "data" / "prompt-ratings.json"
PROFILE = ROOT / "data" / "prompt-taste-profile.json"

data = json.loads(CAND.read_text(encoding="utf-8"))
prompts = data["prompts"]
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


def facet_rows(p):
    t = p.get("traits") or {}
    return [
        ("phrasing", p.get("phrasing")),
        ("type", p.get("type")),
        ("era", p.get("era")),
        ("region", p.get("region")),
        ("importance", p.get("importance")),
        ("popularity", p.get("popularity")),
        ("voice", t.get("voice")),
        ("nounDensity", t.get("nounDensity")),
        ("length", t.get("length")),
        ("stakeVerb", t.get("stakeVerb")),
        ("hook", t.get("hook")),
        ("lead", t.get("lead")),
    ]


def build_profile(liked, disliked):
    def tally(rows_list):
        out = defaultdict(Counter)
        for p in rows_list:
            for k, v in facet_rows(p):
                if v is None or v == "":
                    continue
                out[k][str(v)] += 1
        return {k: dict(v) for k, v in out.items()}

    like_t = tally(liked)
    dislike_t = tally(disliked)

    prefer, avoid = [], []
    for facet in ("phrasing", "voice", "hook", "nounDensity", "length", "type", "region", "era"):
        lc = Counter(like_t.get(facet, {}))
        dc = Counter(dislike_t.get(facet, {}))
        for val, n in lc.items():
            score = n - dc.get(val, 0)
            if score >= 2 and n >= 2:
                prefer.append(f"{facet}:{val}")
        for val, n in dc.items():
            score = n - lc.get(val, 0)
            if score >= 2 and n >= 2:
                avoid.append(f"{facet}:{val}")

    prefer_ph = [x.split(":", 1)[1] for x in prefer if x.startswith("phrasing:")]
    avoid_ph = [x.split(":", 1)[1] for x in avoid if x.startswith("phrasing:")]

    guidance = []
    if prefer_ph:
        guidance.append(f"Prefer phrasings: {', '.join(prefer_ph)}")
    if avoid_ph:
        guidance.append(f"Avoid phrasings: {', '.join(avoid_ph)}")
    for label, items in (("Prefer", prefer), ("Avoid", avoid)):
        other = [x for x in items if not x.startswith("phrasing:")]
        if other:
            guidance.append(f"{label}: {', '.join(other)}")
    if not guidance:
        guidance.append("Not enough signal yet—keep rating.")

    return {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "counts": {"likes": len(liked), "dislikes": len(disliked)},
        "likedFacets": like_t,
        "dislikedFacets": dislike_t,
        "prefer": prefer,
        "avoid": avoid,
        "preferPhrasings": prefer_ph,
        "avoidPhrasings": avoid_ph,
        "guidance": guidance,
        "likedPromptIds": [p["id"] for p in liked],
        "dislikedPromptIds": [p["id"] for p in disliked],
        "likedPromptExamples": [p["prompt"] for p in liked[:8]],
        "dislikedPromptExamples": [p["prompt"] for p in disliked[:8]],
    }


def save():
    liked = [by_id[k] for k, v in ratings.items() if v == 1 and k in by_id]
    disliked = [by_id[k] for k, v in ratings.items() if v == -1 and k in by_id]
    profile = build_profile(liked, disliked)
    OUT.write_text(
        json.dumps(
            {
                "exportedAt": datetime.now(timezone.utc).isoformat(),
                "ratings": ratings,
                "liked": liked,
                "disliked": disliked,
                "counts": {
                    "likes": len(liked),
                    "dislikes": len(disliked),
                    "rated": len(liked) + len(disliked),
                    "total": len(prompts),
                },
                "profile": profile,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    PROFILE.write_text(json.dumps(profile, indent=2) + "\n", encoding="utf-8")


def show():
    os.system("cls" if os.name == "nt" else "clear")
    if i >= len(queue):
        save()
        print("Done.")
        print(f"Saved -> {OUT}")
        print(f"Profile -> {PROFILE}")
        print(
            f"likes {sum(v==1 for v in ratings.values())} / dislikes {sum(v==-1 for v in ratings.values())}"
        )
        sys.exit(0)
    pid = queue[i]
    p = by_id[pid]
    mark = " [LIKED]" if ratings.get(pid) == 1 else " [DISLIKED]" if ratings.get(pid) == -1 else ""
    print(f"PROMPT {i+1}/{len(queue)} | rated {len(ratings)}/{len(prompts)}{mark}\n")
    print("=" * 72)
    print(p["prompt"])
    print("=" * 72)
    print(f"event:       {p.get('eventTitle')}")
    print(f"why:         {p.get('significance')}")
    print("-" * 72)
    t = p.get("traits") or {}
    print(f"phrasing:    {p.get('phrasing')}   voice: {t.get('voice')}   hook: {t.get('hook')}")
    print(
        f"nounDensity: {t.get('nounDensity')}   length: {t.get('length')}   stake: {t.get('stakeVerb')}"
    )
    print(
        f"type: {p.get('type')} | era: {p.get('era')} | region: {p.get('region')} | "
        f"imp {p.get('importance')}/5 | pop {p.get('popularity')}/5"
    )
    print("=" * 72)
    print("\nup/y like | down/n dislike | right/s skip | left/u undo | e save | q quit\n")


show()
while True:
    k = getch()
    if k in ("q", "\x03", "\x1b"):
        save()
        print(f"\nSaved -> {OUT}")
        print(f"Profile -> {PROFILE}")
        break
    if k == "e":
        save()
        print(f"\n(exported) {OUT}\n")
        continue
    if k in ("up", "y", "Y"):
        ratings[queue[i]] = 1
        hist.append(queue[i])
        save()
        i += 1
        show()
    elif k in ("down", "n", "N"):
        ratings[queue[i]] = -1
        hist.append(queue[i])
        save()
        i += 1
        show()
    elif k in ("right", "s", "S"):
        hist.append(queue[i])
        i += 1
        show()
    elif k in ("left", "u", "U", "\b"):
        if not hist:
            continue
        prev = hist.pop()
        ratings.pop(prev, None)
        save()
        i = queue.index(prev) if prev in queue else 0
        show()
