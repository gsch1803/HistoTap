#!/usr/bin/env python3
"""↑/y like · ↓/n dislike · →/s skip · ←/u undo · e save · q quit"""
import json, os, sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CAND = ROOT / "data" / "event-candidates.json"
OUT = ROOT / "data" / "event-candidate-ratings.json"

data = json.loads(CAND.read_text(encoding="utf-8"))
events = data["events"]
by_id = {e["id"]: e for e in events}

ratings = {}
if OUT.exists():
    try:
        ratings = json.loads(OUT.read_text(encoding="utf-8")).get("ratings") or {}
    except Exception:
        ratings = {}

unrated = [e["id"] for e in events if e["id"] not in ratings]
rated_ids = [e["id"] for e in events if e["id"] in ratings]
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
    import termios, tty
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


def save():
    liked = [by_id[k] for k, v in ratings.items() if v == 1 and k in by_id]
    disliked = [by_id[k] for k, v in ratings.items() if v == -1 and k in by_id]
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
                    "total": len(events),
                },
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )


def show():
    os.system("cls" if os.name == "nt" else "clear")
    if i >= len(queue):
        save()
        print("Done.")
        print(f"Saved → {OUT}")
        print(f"likes {sum(v==1 for v in ratings.values())} · dislikes {sum(v==-1 for v in ratings.values())}")
        sys.exit(0)
    eid = queue[i]
    e = by_id[eid]
    mark = " [LIKED]" if ratings.get(eid) == 1 else " [DISLIKED]" if ratings.get(eid) == -1 else ""
    print(f"EVENT {i+1}/{len(queue)} · rated {len(ratings)}/{len(events)}{mark}\n")
    print("=" * 72)
    print(e["title"])
    print("-" * 72)
    print(f"WHY IT MATTERS: {e.get('significance','')}")
    print("-" * 72)
    when = (e.get("when") or {}).get("label", "")
    print(f"when:        {when}")
    print(f"era:         {e.get('era','')}")
    print(f"type:        {e.get('type','')}")
    print(f"region:      {e.get('region','')}  ({e.get('geography','')})")
    print(f"scale:       {e.get('scale','')}")
    print(f"domain:      {', '.join(e.get('domain') or [])}")
    print(f"importance:  {e.get('importance','')}/5")
    print(f"popularity:  {e.get('popularity','')}/5")
    print(f"actorKind:   {e.get('actorKind','')}")
    print(f"stakes:      {e.get('stakes','')}")
    print("=" * 72)
    print("\n↑/y like · ↓/n dislike · →/s skip · ←/u undo · e save · q quit\n")


show()
while True:
    k = getch()
    if k in ("q", "\x03", "\x1b"):
        save()
        print(f"\nSaved → {OUT}")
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
