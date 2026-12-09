import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
events = {e["id"]: e for e in json.loads((ROOT / "data" / "events.json").read_text(encoding="utf-8"))}
path = ROOT / "data" / "prompt-candidates.json"
data = json.loads(path.read_text(encoding="utf-8"))
n = 0
for p in data["prompts"]:
    eid = p["eventId"].replace("cand-", "evt-")
    if eid in events and p.get("type") != events[eid]["type"]:
        p["type"] = events[eid]["type"]
        n += 1
path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("synced prompt types", n)
