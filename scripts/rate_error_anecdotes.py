#!/usr/bin/env python3
"""Thumb-rate quirky error-distance anecdotes for the reveal/results flavor line.

Generates ~200 comparison lines spanning ~1 year → ~age of Earth, then:
  ↑ / y   keep
  ↓ / n   reject
  → / s   skip
  ← / u   undo
  e       save
  q       quit (saves)

Output: data/error-anecdote-ratings.json
"""
from __future__ import annotations

import json
import math
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "error-anecdote-ratings.json"
CANDIDATES = ROOT / "data" / "error-anecdote-candidates.json"

# Seed bank: (years, line). Expanded + interpolated to ~200 across log scale.
SEED: list[tuple[float, str]] = [
    (1, "about as long as it takes Earth to circle the Sun once"),
    (2, "about as long as a typical modern presidential term half-cycle… give or take"),
    (3, "about as long as a standard U.S. undergraduate degree"),
    (4, "about as long as World War I lasted"),
    (5, "about as long as a full Olympic cycle from Games to Games"),
    (6, "about as long as the American Civil War"),
    (8, "about as long as the U.S. fought in Vietnam after major escalation"),
    (10, "about as long as a decade — one tick on a human résumé"),
    (12, "longer than the golden age of the silent film era"),
    (15, "about as long as the Napoleonic Wars dragged on"),
    (20, "about as long as the interwar pause between World Wars"),
    (25, "about as long as Queen Elizabeth II’s early reign before the 1970s vibe shift"),
    (27, "about as long as Alexander’s entire adult career of conquest"),
    (30, "about as long as the Thirty Years’ War scarred Central Europe"),
    (35, "about as long as from the first moon landing to the fall of the Berlin Wall"),
    (43, "about as long as Queen Elizabeth I’s reign"),
    (50, "about as long as from the end of WWII to the early internet boom"),
    (64, "longer than it took Europeans to discover—and wipe out—the dodo"),
    (70, "about as long as a long human life, cradle to grave"),
    (80, "about as long as from the Wright brothers to the moon landing"),
    (100, "about as long as a short century of nation-state drama"),
    (120, "about as long as from Napoleon’s exile to the Cuban Missile Crisis"),
    (150, "about as long as from the Declaration of Independence to the atomic bomb"),
    (200, "about as long as from Bach’s death to the birth of rock and roll"),
    (250, "about as long as from the Scientific Revolution’s early bloom to Darwin"),
    (300, "longer than Prussia’s great-power lifespan after 1701, give or take a mood"),
    (350, "about as long as from Columbus’s first voyage to the French Revolution"),
    (400, "about as long as from Gutenberg’s press to the steam locomotive"),
    (450, "about as long as from Columbus’s first voyage to the eve of the American Revolution"),
    (500, "about as long as half a millennium of empire reshuffling"),
    (600, "about as long as from the First Crusade to the Reformation"),
    (700, "about as long as from Magna Carta to the Industrial Revolution"),
    (800, "about as long as from Charlemagne’s heirs quarreling to Columbus sailing"),
    (1000, "about as long as from the crowning of Charlemagne to the fall of Constantinople"),
    (1200, "about as long as from Muhammad’s lifetime to the Enlightenment"),
    (1500, "about as long as from the later Roman Empire to the smartphone"),
    (2000, "roughly the span from Augustus to the steam engine"),
    (2500, "about as long as from the Persian Wars to the present"),
    (3000, "about as long as from the New Kingdom of Egypt to today"),
    (4000, "about as long as from the pyramids’ heyday to your phone’s lock screen"),
    (5000, "about as long as from the first cities of Sumer to today"),
    (6000, "about as long as from early farming villages to skyscrapers"),
    (8000, "about as long as from the spread of agriculture in the Fertile Crescent to now"),
    (10_000, "about as long as from the end of the last Ice Age’s deep freeze to now"),
    (12_000, "about as long as the whole of the Holocene so far"),
    (15_000, "on the order of time since the earliest durable pottery traditions"),
    (20_000, "about as long as since the Last Glacial Maximum’s cold peak"),
    (30_000, "on the order of how long some European cave-art traditions persisted"),
    (40_000, "about as long as since modern humans’ major expansion into Europe"),
    (50_000, "on the order of how long modern humans have been painting caves"),
    (70_000, "about as long as since the Toba eruption’s debated climate punch"),
    (100_000, "about as long as a glacial–interglacial heartbeat"),
    (150_000, "on the scale of time since early Homo sapiens fossils in Africa"),
    (200_000, "about as long as Homo sapiens has existed"),
    (300_000, "about as long as since the earliest known Homo sapiens fossils"),
    (500_000, "about as long as since fire use became a widespread human habit"),
    (800_000, "on the scale of Mid-Pleistocene climate cycling"),
    (1_000_000, "about as long as a million trips around the Sun"),
    (1_500_000, "about as long as since early Acheulean hand-axe cultures"),
    (2_000_000, "about as long as the genus Homo has been walking around"),
    (2_500_000, "about as long as since stone tools become common in the record"),
    (3_000_000, "about as long as since Australopithecus made headlines in textbook chapters"),
    (4_000_000, "on the order of time since early bipedal hominins left footprints in myth and mud"),
    (5_000_000, "about as long as since the human and chimp lineages split, give or take"),
    (7_000_000, "on the scale of the earliest proposed hominin fossils"),
    (10_000_000, "about as long as a lingering Miocene afternoon for apes"),
    (15_000_000, "about as long as since great-ape lineages were diversifying"),
    (20_000_000, "about as long as since early Miocene forests hosted ape experiments"),
    (25_000_000, "about as long as since the Oligocene–Miocene transition reshaped climates"),
    (34_000_000, "about as long as since Antarctica iced over in a serious way"),
    (40_000_000, "on the scale of mid-Cenozoic mammal takeovers"),
    (50_000_000, "about as long as since early horses were fox-sized forest browsers"),
    (56_000_000, "about as long as since the Paleocene–Eocene Thermal Maximum’s fever"),
    (66_000_000, "about as long as since the asteroid that ended the non-avian dinosaurs"),
    (80_000_000, "about as long as a late-Cretaceous dinosaur dynasty"),
    (100_000_000, "about as long as since flowering plants began their takeover"),
    (150_000_000, "about as long as since birds first figured out being dinosaurs with manners"),
    (200_000_000, "about as long as since the dawn of the dinosaurs’ long shift"),
    (250_000_000, "about as long as since the end-Permian wipe nearly cleared the board"),
    (300_000_000, "on the scale of time since coal forests dominated the Carboniferous"),
    (360_000_000, "about as long as since tetrapods first flopped onto land"),
    (400_000_000, "about as long as since early forests and jaws remade ecosystems"),
    (450_000_000, "about as long as since Ordovician seas hosted armored oddities"),
    (500_000_000, "on the scale of time since the Cambrian explosion of animal life"),
    (540_000_000, "about as long as since complex animals become obvious in stone"),
    (600_000_000, "about as long as since Ediacaran enigmas quilted the seafloor"),
    (700_000_000, "on the order of Cryogenian iceball-Earth experiments"),
    (800_000_000, "about as long as a long Proterozoic quiet stretch with occasional drama"),
    (1_000_000_000, "about as long as a billion years — a full planetary era"),
    (1_200_000_000, "on the scale of early eukaryotic cell experiments"),
    (1_500_000_000, "about as long as since complex cells started looking less weird"),
    (2_000_000_000, "about as long as since oxygen began permanently bullying the atmosphere"),
    (2_500_000_000, "about as long as since the Great Oxidation Event’s long hangover"),
    (3_000_000_000, "about as long as since photosynthesis was already an old trick"),
    (3_500_000_000, "about as long as since the oldest widely accepted traces of life"),
    (4_000_000_000, "on the scale of the Hadean–Archean transition’s cooling world"),
    (4_500_000_000, "getting uncomfortably close to the age of the Earth itself"),
]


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


def fmt_years(y: float) -> str:
    y = float(y)
    if y >= 1_000_000_000:
        v = y / 1_000_000_000
        return f"{v:.2f}".rstrip("0").rstrip(".") + " billion years"
    if y >= 1_000_000:
        v = y / 1_000_000
        return f"{v:.2f}".rstrip("0").rstrip(".") + " million years"
    if y >= 1000:
        return f"{int(round(y)):,} years"
    if abs(y - round(y)) < 1e-9:
        return f"{int(round(y))} years"
    return f"{y:.1f} years"


def clear() -> None:
    os.system("cls" if os.name == "nt" else "clear")


def build_candidates(n: int = 200) -> list[dict]:
    """Blend seed lines with log-spaced fillers so coverage is dense across scales."""
    items: list[dict] = []
    seen_years: set[int] = set()

    def add(years: float, line: str, source: str) -> None:
        yi = int(round(years))
        if yi < 1 or yi in seen_years:
            return
        seen_years.add(yi)
        items.append(
            {
                "id": f"err-{yi}",
                "years": yi,
                "line": line.strip(),
                "source": source,
            }
        )

    for years, line in SEED:
        add(years, line, "seed")

    # Log-spaced targets from 1 → 4.5e9; fill gaps with templated lines.
    lo, hi = math.log10(1), math.log10(4_500_000_000)
    templates = [
        "about as long as a {label} stretch of deep time",
        "on the order of {label} of planetary history",
        "roughly {label} — a useful error-yardstick",
        "longer than {label} of recorded-or-geologic drama",
        "a gap of about {label}, depending how you squint",
    ]
    i = 0
    while len(items) < n and i < n * 4:
        t = lo + (hi - lo) * (i / max(n - 1, 1))
        years = 10**t
        # Snap to friendly magnitudes
        if years < 20:
            years = max(1, round(years))
        elif years < 200:
            years = round(years / 5) * 5
        elif years < 2000:
            years = round(years / 25) * 25
        elif years < 20_000:
            years = round(years / 100) * 100
        elif years < 200_000:
            years = round(years / 1000) * 1000
        elif years < 2_000_000:
            years = round(years / 10_000) * 10_000
        elif years < 20_000_000:
            years = round(years / 100_000) * 100_000
        elif years < 200_000_000:
            years = round(years / 1_000_000) * 1_000_000
        else:
            years = round(years / 10_000_000) * 10_000_000
        label = fmt_years(years)
        line = templates[i % len(templates)].format(label=label)
        add(years, line, "generated")
        i += 1

    items.sort(key=lambda x: x["years"])
    # Trim / pad to exactly n preferring seeds + evenly spaced picks
    if len(items) > n:
        # keep all seeds, fill rest with even sample of generated
        seeds = [x for x in items if x["source"] == "seed"]
        gens = [x for x in items if x["source"] != "seed"]
        need = max(0, n - len(seeds))
        if need and gens:
            step = len(gens) / need
            pick = [gens[min(len(gens) - 1, int(j * step))] for j in range(need)]
            items = seeds + pick
        else:
            items = items[:n]
        items.sort(key=lambda x: x["years"])
        # re-id uniqueness
        for x in items:
            x["id"] = f"err-{x['years']}"
    return items[:n]


def load_state() -> dict:
    if OUT.exists():
        return json.loads(OUT.read_text(encoding="utf-8"))
    return {
        "version": 1,
        "ratings": {},
        "accepted": [],
        "history": [],
    }


def save(state: dict) -> None:
    state["exportedAt"] = datetime.now(timezone.utc).isoformat()
    liked = sum(1 for r in state["ratings"].values() if r.get("vote") == 1)
    disliked = sum(1 for r in state["ratings"].values() if r.get("vote") == -1)
    state["counts"] = {
        "rated": len(state["ratings"]),
        "liked": liked,
        "disliked": disliked,
        "candidates": len(state.get("candidates") or []),
    }
    OUT.write_text(json.dumps(state, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def show(item: dict, state: dict, left: int) -> None:
    clear()
    liked = sum(1 for r in state["ratings"].values() if r.get("vote") == 1)
    disliked = sum(1 for r in state["ratings"].values() if r.get("vote") == -1)
    print("Error-anecdote rating  ↑ keep  ↓ reject  → skip  ← undo  e save  q quit")
    print(f"liked {liked}  disliked {disliked}  rated {len(state['ratings'])}  left {left}")
    print()
    print(f"YEARS:  {item['years']:,}   ({fmt_years(item['years'])})")
    print()
    print(item["line"])
    print()
    print(f"[{item.get('source')}]  id={item['id']}")


def main() -> None:
    if CANDIDATES.exists():
        candidates = json.loads(CANDIDATES.read_text(encoding="utf-8"))
    else:
        candidates = build_candidates(200)
        CANDIDATES.write_text(
            json.dumps(candidates, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        print(f"Wrote {CANDIDATES} ({len(candidates)} candidates)")

    state = load_state()
    state["candidates"] = candidates
    state.setdefault("ratings", {})
    state.setdefault("accepted", [])
    state.setdefault("history", [])

    while True:
        remaining = [c for c in candidates if c["id"] not in state["ratings"]]
        if not remaining:
            save(state)
            clear()
            print("Done — all candidates rated.")
            print(f"Saved → {OUT}")
            print(f"liked {state['counts']['liked']} / disliked {state['counts']['disliked']}")
            return

        item = remaining[0]
        show(item, state, len(remaining))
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
        if k in ("left", "u", "U"):
            if not state["history"]:
                continue
            last_id = state["history"].pop()
            state["ratings"].pop(last_id, None)
            state["accepted"] = [a for a in state["accepted"] if a.get("id") != last_id]
            continue
        if k in ("right", "s", "S"):
            state["ratings"][item["id"]] = {
                "vote": 0,
                "years": item["years"],
                "line": item["line"],
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["history"].append(item["id"])
            continue
        if k in ("up", "y", "Y", "\r"):
            rec = {
                "id": item["id"],
                "vote": 1,
                "years": item["years"],
                "line": item["line"],
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["ratings"][item["id"]] = rec
            state["accepted"] = [a for a in state["accepted"] if a.get("id") != item["id"]]
            state["accepted"].append(rec)
            state["history"].append(item["id"])
            continue
        if k in ("down", "n", "N"):
            state["ratings"][item["id"]] = {
                "vote": -1,
                "years": item["years"],
                "line": item["line"],
                "ratedAt": datetime.now(timezone.utc).isoformat(),
            }
            state["accepted"] = [a for a in state["accepted"] if a.get("id") != item["id"]]
            state["history"].append(item["id"])
            continue


if __name__ == "__main__":
    main()
