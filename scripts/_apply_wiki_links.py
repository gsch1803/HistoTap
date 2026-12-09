import json
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Reuse map from fix_new_event_wiki.py without running main
text = (ROOT / "scripts" / "fix_new_event_wiki.py").read_text(encoding="utf-8")
start = text.index("WIKI = {")
end = text.index("}", start) + 1
ns = {}
exec(text[start:end], ns)
WIKI = ns["WIKI"]

path = ROOT / "data" / "events.json"
events = json.loads(path.read_text(encoding="utf-8"))
n = 0
for e in events:
    if e["id"] not in WIKI:
        continue
    title = WIKI[e["id"]]
    pretty = title.replace("_", " ")
    e["source"] = {
        "title": f"{pretty} — Wikipedia",
        "url": f"https://en.wikipedia.org/wiki/{urllib.parse.quote(title)}",
    }
    n += 1
path.write_text(json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("linked", n)
