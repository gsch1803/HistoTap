"""Fetch pageimages for events whose primary wiki page lacks a thumbnail."""

from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

from PIL import Image

UA = "HistoTapDev/1.0 (local educational static game; wikipedia pageimage fetch)"
ROOT = Path(__file__).resolve().parents[1]

OVERRIDES = {
    "cambrian-explosion": "Burgess_Shale",
    "homo-sapiens-appear": "Human",
    "arthropods-on-land": "Pneumodesmus",
}


def fetch_pageimage(title: str):
    q = urllib.parse.urlencode(
        {
            "action": "query",
            "titles": title,
            "prop": "pageimages",
            "format": "json",
            "pithumbsize": 900,
            "pilicense": "any",
        }
    )
    req = urllib.request.Request(
        "https://en.wikipedia.org/w/api.php?" + q, headers={"User-Agent": UA}
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.load(resp)
    for page in data.get("query", {}).get("pages", {}).values():
        thumb = page.get("thumbnail", {})
        return thumb.get("source"), page.get("title")
    return None, None


def main() -> None:
    events_path = ROOT / "data" / "events.json"
    events = json.loads(events_path.read_text(encoding="utf-8"))
    out_dir = ROOT / "media" / "events"
    for e in events:
        eid = e["id"]
        if eid not in OVERRIDES:
            continue
        title = OVERRIDES[eid]
        time.sleep(1.5)
        src, t = fetch_pageimage(title)
        print(eid, title, bool(src))
        if not src:
            continue
        req = urllib.request.Request(src, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=90) as resp:
            raw = resp.read()
        im = Image.open(BytesIO(raw)).convert("RGB")
        w, h = im.size
        if w > 900:
            im = im.resize((900, int(h * 900 / w)), Image.Resampling.LANCZOS)
        dest = out_dir / f"{eid}.jpg"
        im.save(dest, "JPEG", quality=78, optimize=True)
        e["image"] = {
            "src": f"media/events/{eid}.jpg",
            "alt": e.get("event") or eid,
            "credit": f"Wikipedia — {t or title}",
        }
    events_path.write_text(
        json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
