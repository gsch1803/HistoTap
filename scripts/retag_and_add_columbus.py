"""Retag difficulties toward household-name easies; add Columbus 1492."""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVENTS = ROOT / "data" / "events.json"

DIFF = {
    "chicxulub-impact": "hard",
    "lucy-afarensis": "hard",
    "toba-eruption": "hard",
    "chauvet-cave": "medium",
    "lascaux-cave": "easy",
    "gobekli-tepe": "hard",
    "catalhoyuk": "medium",
    "narmer-palette": "hard",
    "great-pyramid-giza": "easy",
    "stonehenge-sarsen": "medium",
    "hammurabi-code": "medium",
    "trojan-war-traditional": "hard",
    "rome-founding": "easy",
    "buddha-parinirvana": "hard",
    "caesar-assassination": "medium",
    "pompeii-eruption": "easy",
    "edict-of-milan": "hard",
    "fall-western-rome": "medium",
    "justinian-plague": "hard",
    "battle-tours": "medium",
    "battle-hastings": "easy",
    "magna-carta": "medium",
    "fall-constantinople": "hard",
    "apollo-11": "easy",
    "berlin-wall-fall": "easy",
    "columbus-1492": "easy",
}

COLUMBUS = {
    "id": "columbus-1492",
    "event": "Christopher Columbus makes landfall in the Bahamas on behalf of the Spanish crown",
    "answer": {"amount": 1492, "unit": "CE"},
    "era": "recent",
    "difficulty": "easy",
    "type": "exploration",
    "region": "North America",
    "emoji": "⛵",
    "story": (
        "On 12 October 1492, Columbus's fleet reached an island in the Bahamas "
        "that he called San Salvador. The landing opened sustained contact between "
        "Europe and the Americas and became one of the most taught dates in world "
        "history classrooms."
    ),
    "source": {
        "title": "Voyages of Christopher Columbus — Wikipedia",
        "url": "https://en.wikipedia.org/wiki/Voyages_of_Christopher_Columbus",
    },
    "status": "draft",
    "image": {
        "src": "media/events/columbus-1492.jpg",
        "alt": "Christopher Columbus makes landfall in the Bahamas on behalf of the Spanish crown",
        "credit": "Wikipedia — Voyages of Christopher Columbus",
    },
}


def main() -> None:
    events = json.loads(EVENTS.read_text(encoding="utf-8"))
    for e in events:
        if e["id"] in DIFF:
            e["difficulty"] = DIFF[e["id"]]
    if not any(e["id"] == "columbus-1492" for e in events):
        events.append(COLUMBUS)
    EVENTS.write_text(
        json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("events", len(events))
    c = Counter((e["era"], e["difficulty"]) for e in events)
    for k in sorted(c):
        print(k, c[k])


if __name__ == "__main__":
    main()
