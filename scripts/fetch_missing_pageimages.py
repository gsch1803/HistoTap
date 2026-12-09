"""Download Wikipedia page images only for events that lack a local media file."""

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


def wiki_title(url: str) -> str:
    path = urllib.parse.urlparse(url).path
    title = path.split("/wiki/", 1)[-1]
    return urllib.parse.unquote(title)


def urlopen_retry(req: urllib.request.Request, timeout: int = 60, tries: int = 5):
    delay = 3.0
    last = None
    for _ in range(tries):
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as ex:
            last = ex
            if ex.code != 429:
                raise
            time.sleep(delay)
            delay = min(45.0, delay * 1.8)
    raise last  # type: ignore[misc]


def fetch_pageimage(title: str) -> dict | None:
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
        "https://en.wikipedia.org/w/api.php?" + q,
        headers={"User-Agent": UA},
    )
    with urlopen_retry(req, timeout=60) as resp:
        data = json.load(resp)
    pages = data.get("query", {}).get("pages", {})
    for page in pages.values():
        thumb = page.get("thumbnail", {})
        return {
            "thumb": thumb.get("source"),
            "title": page.get("title"),
            "missing": "missing" in page,
        }
    return None


def main() -> None:
    events_path = ROOT / "data" / "events.json"
    events = json.loads(events_path.read_text(encoding="utf-8"))
    out_dir = ROOT / "media" / "events"
    out_dir.mkdir(parents=True, exist_ok=True)

    ok, fail, skip = [], [], []
    for e in events:
        dest = out_dir / f"{e['id']}.jpg"
        if e.get("image") and dest.exists():
            skip.append(e["id"])
            continue
        src_url = (e.get("source") or {}).get("url")
        if not src_url:
            fail.append((e["id"], "no source url"))
            continue
        title = wiki_title(src_url)
        try:
            time.sleep(2.0)
            info = fetch_pageimage(title)
            if not info or info.get("missing") or not info.get("thumb"):
                fail.append((e["id"], f"no pageimage for {title}"))
                continue
            img_req = urllib.request.Request(
                info["thumb"], headers={"User-Agent": UA}
            )
            with urlopen_retry(img_req, timeout=90) as resp:
                raw = resp.read()
            im = Image.open(BytesIO(raw)).convert("RGB")
            w, h = im.size
            if w > 900:
                im = im.resize(
                    (900, int(h * 900 / w)), Image.Resampling.LANCZOS
                )
            im.save(dest, "JPEG", quality=78, optimize=True)
            e["image"] = {
                "src": f"media/events/{e['id']}.jpg",
                "alt": e.get("event") or info.get("title") or e["id"],
                "credit": f"Wikipedia — {info.get('title') or title}",
            }
            ok.append(e["id"])
            print("OK", e["id"], dest.stat().st_size)
        except Exception as ex:  # noqa: BLE001
            fail.append((e["id"], str(ex)))
            print("FAIL", e["id"], ex)

    events_path.write_text(
        json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("---")
    print("ok", len(ok), "skip", len(skip), "fail", len(fail))
    for item in fail:
        print("FAIL", item)


if __name__ == "__main__":
    main()
