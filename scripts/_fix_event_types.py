"""Retag misclassified imported events to accurate TYPES."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
path = ROOT / "data" / "events.json"
events = json.loads(path.read_text(encoding="utf-8"))

# id -> correct type
FIX = {
    # inventions / tech
    "evt-wheel": "science_tech",
    "evt-bronze-metallurgy": "science_tech",
    "evt-iron-smelting": "science_tech",
    "evt-phoenician-alphabet": "science_tech",
    "evt-writing": "science_tech",
    "evt-norman-conquest": "war",
    "evt-ww1": "war",
    "evt-black-death": "disaster",
    "evt-justinian-plague": "disaster",
    "evt-protestant-reformation": "religion",
    "evt-printing-press": "science_tech",
    "evt-paper-china": "science_tech",
    "evt-zero-numeral": "science_tech",
    "evt-printing-press": "science_tech",
    "evt-steam-engine": "science_tech",
    "evt-electric-power": "science_tech",
    "evt-telegraph-global": "science_tech",
    "evt-powered-flight": "science_tech",
    "evt-internet": "science_tech",
    "evt-gunpowder-warfare": "war",
    "evt-sputnik": "science_tech",
    "evt-green-revolution": "science_tech",
    "evt-germ-theory": "science_tech",
    "evt-darwin-evolution": "science_tech",
    "evt-penicillin": "science_tech",
    "evt-dna-structure": "science_tech",
    "evt-scientific-revolution": "science_tech",
    "evt-control-of-fire": "science_tech",
    # economy / exchange
    "evt-agriculture": "economy",
    "evt-silk-roads": "economy",
    "evt-atlantic-slave-trade": "economy",
    "evt-voc-joint-stock": "economy",
    "evt-columbian-exchange": "economy",
    "evt-industrial-revolution": "economy",
    # war / conquest
    "evt-alexander": "war",
    "evt-norman-conquest": "war",
    "evt-fall-constantinople": "war",
    "evt-ww1": "war",
    "evt-mongol-empire": "war",
    # religion
    "evt-constantine-christian-empire": "religion",
    "evt-axial-confucius": "religion",
    "evt-protestant-reformation": "religion",
    # exploration
    "evt-moon-landing": "exploration",
    "evt-out-of-africa": "exploration",
    "evt-homo-erectus-dispersal": "exploration",
    # disaster
    "evt-black-death": "disaster",
    "evt-justinian-plague": "disaster",
    "evt-end-permian": "disaster",
    # culture / ideas
    "evt-enlightenment": "culture",
    # natural history domestication
    "evt-dog-domestication": "natural_history",
    "evt-horse-domestication": "natural_history",
}

changed = []
for e in events:
    nid = e["id"]
    if nid in FIX and e.get("type") != FIX[nid]:
        changed.append((nid, e.get("type"), FIX[nid]))
        e["type"] = FIX[nid]

path.write_text(json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("retagged", len(changed))
for row in changed:
    print(f"  {row[0]}: {row[1]} -> {row[2]}")
