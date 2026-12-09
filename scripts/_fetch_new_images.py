#!/usr/bin/env python3
"""Fetch Wikipedia pageimages for events that have wiki sources but no local image."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
UA = "HistoTapDev/1.0 (local educational static game; wikipedia pageimage fetch)"


def urlopen_retry(req, timeout=60, tries=6):
    delay = 2.0
    last = None
    for _ in range(tries):
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as ex:
            last = ex
            if ex.code not in (429, 503):
                raise
            time.sleep(delay)
            delay = min(40.0, delay * 1.7)
        except Exception as ex:  # noqa: BLE001
            last = ex
            time.sleep(delay)
            delay = min(40.0, delay * 1.7)
    raise last  # type: ignore[misc]


def wiki_title(url: str) -> str:
    path = urllib.parse.urlparse(url).path
    title = path.split("/wiki/", 1)[-1]
    return urllib.parse.unquote(title)


def fetch_pageimage(title: str) -> dict | None:
    q = urllib.parse.urlencode(
        {
            "action": "query",
            "titles": title.replace("_", " "),
            "prop": "pageimages|info",
            "inprop": "url",
            "format": "json",
            "pithumbsize": 900,
            "pilicense": "any",
            "redirects": 1,
        }
    )
    req = urllib.request.Request(
        "https://en.wikipedia.org/w/api.php?" + q,
        headers={"User-Agent": UA},
    )
    with urlopen_retry(req) as resp:
        data = json.load(resp)
    pages = data.get("query", {}).get("pages", {})
    for page in pages.values():
        if "missing" in page:
            return None
        thumb = page.get("thumbnail", {})
        if not thumb.get("source"):
            return None
        return {
            "thumb": thumb["source"],
            "title": page.get("title") or title,
            "fullurl": page.get("fullurl"),
        }
    return None


def main():
    path = ROOT / "data" / "events.json"
    events = json.loads(path.read_text(encoding="utf-8"))
    out_dir = ROOT / "media" / "events"
    out_dir.mkdir(parents=True, exist_ok=True)

    targets = [
        e
        for e in events
        if e.get("fromCandidate")
        and (e.get("source") or {}).get("url", "").find("/wiki/") >= 0
        and not ((e.get("image") or {}).get("src") and (ROOT / (e.get("image") or {}).get("src", "")).exists())
    ]
    print("targets", len(targets), flush=True)
    ok, fail = [], []
    for i, e in enumerate(targets, 1):
        eid = e["id"]
        title = wiki_title(e["source"]["url"])
        dest = out_dir / f"{eid}.jpg"
        try:
            # Wikipedia rate-limits aggressively; back off hard between calls
            time.sleep(5.0 if i == 1 else 8.0)
            info = fetch_pageimage(title)
            if not info:
                fail.append((eid, title))
                print(f"[{i}/{len(targets)}] NOIMG", eid, title)
                continue
            if info.get("fullurl"):
                e["source"]["url"] = info["fullurl"]
                e["source"]["title"] = f"{info['title']} — Wikipedia"
            img_req = urllib.request.Request(info["thumb"], headers={"User-Agent": UA})
            with urlopen_retry(img_req, timeout=90) as resp:
                raw = resp.read()
            im = Image.open(BytesIO(raw)).convert("RGB")
            w, h = im.size
            if w > 900:
                im = im.resize((900, int(h * 900 / w)), Image.Resampling.LANCZOS)
            im.save(dest, "JPEG", quality=78, optimize=True)
            e["image"] = {
                "src": f"media/events/{eid}.jpg",
                "alt": e.get("event") or info["title"],
                "credit": f"Wikipedia — {info['title']}",
            }
            ok.append(eid)
            print(f"[{i}/{len(targets)}] OK", eid, dest.stat().st_size, flush=True)
            # Checkpoint image/source only onto the latest file (don't clobber stories)
            if i % 5 == 0:
                latest = json.loads(path.read_text(encoding="utf-8"))
                by = {x["id"]: x for x in latest}
                for te in events:
                    if te["id"] in by and te.get("image"):
                        by[te["id"]]["image"] = te["image"]
                        if te.get("source"):
                            by[te["id"]]["source"] = te["source"]
                path.write_text(
                    json.dumps(latest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
                )
        except Exception as ex:  # noqa: BLE001
            fail.append((eid, str(ex)))
            print(f"[{i}/{len(targets)}] FAIL", eid, ex)

    latest = json.loads(path.read_text(encoding="utf-8"))
    by = {x["id"]: x for x in latest}
    for te in events:
        if te["id"] in by and te.get("image"):
            by[te["id"]]["image"] = te["image"]
            if te.get("source"):
                by[te["id"]]["source"] = te["source"]
    path.write_text(json.dumps(latest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("--- ok", len(ok), "fail", len(fail), flush=True)
    for item in fail:
        print("FAIL", item, flush=True)


if __name__ == "__main__":
    main()
