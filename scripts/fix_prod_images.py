#!/usr/bin/env python3
"""Point production events at existing media when possible; fetch the rest from Wikipedia."""
from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
UA = "HistoTapDev/1.0 (local educational static game; wikipedia pageimage fetch)"
MEDIA = ROOT / "media" / "events"

# Hand aliases when slug overlap is weak but we already have a good local file.
ALIASES = {
    "prod-columbus-reaches-the-caribbean": "columbus-1492",
    "prod-crucifixion-of-jesus": "evt-jesus-christianity",
    "prod-darwin-publishes-on-the-origin-of-species": "evt-darwin-evolution",
    "prod-fleming-notices-penicillin": "evt-penicillin",
    "prod-julius-caesar-is-assassinated": "caesar-assassination",
    "prod-storming-of-the-bastille": "evt-french-revolution",
    "prod-bolsheviks-seize-power-in-russia": "evt-russian-revolution",
    "prod-constantine-and-christian-roman-power": "evt-constantine-christian-empire",
    "prod-black-death-pandemic": "evt-black-death",
    "prod-black-death-reaches-europe": "evt-black-death",
    "prod-vesuvius-buries-pompeii": "pompeii-eruption",
    "prod-traditional-founding-of-rome": "rome-founding",
    "prod-tiktaalik-bridges-fish-and-tetrapods": "tiktaalik-tetrapods",
    "prod-genghis-khan-proclaimed": "evt-mongol-empire",
    "prod-mongol-empire-expansions": "evt-mongol-empire",
    "prod-luther-posts-the-ninety-five-theses": None,  # fetch
    "prod-wright-brothers-first-flight": "wright-first-flight",
    "prod-apollo-11-moon-landing": "apollo-11",
}

# Better Wikipedia titles when the stored source URL is a non-article slug.
WIKI_TITLES = {
    "prod-columbus-reaches-the-caribbean": "Voyages of Christopher Columbus",
    "prod-crucifixion-of-jesus": "Crucifixion of Jesus",
    "prod-d-day-normandy-landings": "Normandy landings",
    "prod-darwin-publishes-on-the-origin-of-species": "On the Origin of Species",
    "prod-einstein-publishes-special-relativity": "Annus Mirabilis papers",
    "prod-fleming-notices-penicillin": "Discovery of penicillin",
    "prod-galileo-turns-a-telescope-on-the-sky": "Galileo Galilei",
    "prod-john-f-kennedy-assassinated": "Assassination of John F. Kennedy",
    "prod-julius-caesar-is-assassinated": "Assassination of Julius Caesar",
    "prod-korean-war-begins": "Korean War",
    "prod-louisiana-purchase": "Louisiana Purchase",
    "prod-napoleon-crowns-himself-emperor": "Coronation of Napoleon",
    "prod-nixon-resigns-after-watergate": "Resignation of Richard Nixon",
    "prod-nuclear-weapons-usher-in-the-atomic-age": "Atomic bombings of Hiroshima and Nagasaki",
    "prod-smallpox-declared-eradicated": "Smallpox",
    "prod-storming-of-the-bastille": "Storming of the Bastille",
    "prod-us-civil-rights-act-passes": "Civil Rights Act of 1964",
    "prod-apartheid-ends-in-south-africa": "Negotiations to end apartheid in South Africa",
    "prod-bell-demonstrates-the-telephone": "Invention of the telephone",
    "prod-black-death-pandemic": "Black Death",
    "prod-black-death-reaches-europe": "Black Death",
    "prod-bolsheviks-seize-power-in-russia": "October Revolution",
    "prod-constantine-and-christian-roman-power": "Constantine the Great and Christianity",
    "prod-genghis-khan-proclaimed": "Genghis Khan",
    "prod-haitian-revolution": "Haitian Revolution",
    "prod-jenner-pioneers-vaccination": "Edward Jenner",
    "prod-luther-posts-the-ninety-five-theses": "Ninety-five Theses",
    "prod-mayflower-pilgrims-land-in-new-england": "Plymouth Colony",
    "prod-mongol-empire-expansions": "Mongol Empire",
    "prod-vesuvius-buries-pompeii": "Eruption of Mount Vesuvius in 79 AD",
    "prod-amniotic-egg-evolves": "Amniote",
    "prod-jericho-s-early-fortifications": "Jericho",
    "prod-parthenon-is-completed": "Parthenon",
    "prod-tiktaalik-bridges-fish-and-tetrapods": "Tiktaalik",
    "prod-traditional-founding-of-rome": "Founding of Rome",
}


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


def tokens(s: str) -> set[str]:
    stop = {
        "the",
        "of",
        "and",
        "a",
        "an",
        "in",
        "on",
        "for",
        "to",
        "is",
        "are",
        "as",
        "by",
        "from",
        "with",
        "evt",
        "prod",
        "entry",
        "1st",
        "2nd",
    }
    parts = re.split(r"[^a-z0-9]+", s.lower())
    return {p for p in parts if len(p) > 2 and p not in stop}


def best_local_stem(pid: str, title: str, from_events_id: str | None, stems: list[str]) -> str | None:
    alias = ALIASES.get(pid)
    if alias and (MEDIA / f"{alias}.jpg").exists():
        return alias
    if from_events_id and (MEDIA / f"{from_events_id}.jpg").exists():
        return from_events_id

    want = tokens(pid) | tokens(title) | tokens(from_events_id or "")
    if not want:
        return None
    best = None
    best_score = 0.0
    for stem in stems:
        have = tokens(stem)
        if not have:
            continue
        inter = len(want & have)
        if inter < 1:
            continue
        score = inter + 0.25 * inter / max(len(have), 1)
        # Prefer evt-* mirrors and longer overlaps.
        if stem.startswith("evt-"):
            score += 0.15
        if score > best_score:
            best_score = score
            best = stem
    # Require a meaningful overlap (at least 2 shared tokens, or 1 strong unique hit).
    if best_score >= 2.0 or (best_score >= 1.2 and best and len(tokens(best)) <= 3):
        return best
    return None


def wiki_title_from_url(url: str) -> str | None:
    if not url or "/wiki/" not in url:
        return None
    path = urllib.parse.urlparse(url).path
    title = path.split("/wiki/", 1)[-1]
    return urllib.parse.unquote(title).replace("_", " ")


def wiki_search_title(query: str) -> str | None:
    q = urllib.parse.urlencode(
        {
            "action": "query",
            "list": "search",
            "srsearch": query,
            "srlimit": 1,
            "format": "json",
        }
    )
    req = urllib.request.Request(
        "https://en.wikipedia.org/w/api.php?" + q,
        headers={"User-Agent": UA},
    )
    with urlopen_retry(req) as resp:
        data = json.load(resp)
    hits = data.get("query", {}).get("search") or []
    if not hits:
        return None
    return hits[0].get("title")


def fetch_pageimage(title: str) -> dict | None:
    q = urllib.parse.urlencode(
        {
            "action": "query",
            "titles": title,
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
        thumb = page.get("thumbnail") or {}
        if not thumb.get("source"):
            return None
        return {
            "thumb": thumb["source"],
            "title": page.get("title") or title,
            "fullurl": page.get("fullurl"),
        }
    return None


def download_jpg(url: str, dest: Path) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urlopen_retry(req, timeout=90) as resp:
        raw = resp.read()
    im = Image.open(BytesIO(raw)).convert("RGB")
    w, h = im.size
    if w > 900:
        im = im.resize((900, int(h * 900 / w)), Image.Resampling.LANCZOS)
    dest.parent.mkdir(parents=True, exist_ok=True)
    im.save(dest, "JPEG", quality=78, optimize=True)


def main() -> None:
    prod_path = ROOT / "data" / "production-events.json"
    events_path = ROOT / "data" / "events.json"
    pe = json.loads(prod_path.read_text(encoding="utf-8"))
    events = json.loads(events_path.read_text(encoding="utf-8"))
    by_eid = {e["id"]: e for e in events}

    stems = sorted({p.stem for p in MEDIA.glob("*.jpg")} | {p.stem for p in MEDIA.glob("*.jpeg")})
    remapped = fetched = failed = already = 0
    fail_rows = []

    for p in pe:
        pid = p["id"]
        src = ((p.get("image") or {}).get("src")) or ""
        if src and (ROOT / src).exists():
            already += 1
            continue

        title = p.get("productionTitle") or p.get("event") or pid
        fid = p.get("fromEventsId")
        stem = best_local_stem(pid, title, fid, stems)
        if stem:
            path = f"media/events/{stem}.jpg"
            if not (ROOT / path).exists():
                path = f"media/events/{stem}.jpeg"
            p["image"] = {
                "src": path,
                "alt": p.get("event") or title,
                "credit": ((p.get("image") or {}).get("credit"))
                or ((p.get("source") or {}).get("title"))
                or "Wikipedia",
            }
            remapped += 1
            print("REMAP", pid, "->", path)
            continue

        # Fetch from Wikipedia.
        candidates = []
        if pid in WIKI_TITLES:
            candidates.append(WIKI_TITLES[pid])
        u = wiki_title_from_url((p.get("source") or {}).get("url") or "")
        if u:
            candidates.append(u)
        candidates.append(title)

        info = None
        used = None
        for cand in candidates:
            try:
                time.sleep(1.2)
                info = fetch_pageimage(cand)
                if info:
                    used = cand
                    break
                # search fallback once per candidate family
                time.sleep(1.0)
                found = wiki_search_title(cand)
                if found and found not in candidates:
                    time.sleep(1.2)
                    info = fetch_pageimage(found)
                    if info:
                        used = found
                        break
            except Exception as ex:  # noqa: BLE001
                print("ERR", pid, cand, ex)
                info = None

        if not info:
            failed += 1
            fail_rows.append(pid)
            print("FAIL", pid)
            continue

        dest = MEDIA / f"{pid}.jpg"
        try:
            time.sleep(0.8)
            download_jpg(info["thumb"], dest)
        except Exception as ex:  # noqa: BLE001
            failed += 1
            fail_rows.append(pid)
            print("FAILDL", pid, ex)
            continue

        p["image"] = {
            "src": f"media/events/{pid}.jpg",
            "alt": p.get("event") or title,
            "credit": f"Wikipedia — {info['title']}",
        }
        if info.get("fullurl"):
            p["source"] = {
                **(p.get("source") or {}),
                "url": info["fullurl"],
                "title": f"{info['title']} — Wikipedia",
            }
        # Mirror onto linked events.json row when present and missing.
        if fid and fid in by_eid:
            row = by_eid[fid]
            if not ((row.get("image") or {}).get("src") and (ROOT / (row.get("image") or {}).get("src", "")).exists()):
                mirror = MEDIA / f"{fid}.jpg"
                if not mirror.exists():
                    mirror.write_bytes(dest.read_bytes())
                row["image"] = {
                    "src": f"media/events/{fid}.jpg",
                    "alt": row.get("event") or info["title"],
                    "credit": f"Wikipedia — {info['title']}",
                }
                if info.get("fullurl"):
                    row["source"] = {
                        **(row.get("source") or {}),
                        "url": info["fullurl"],
                        "title": f"{info['title']} — Wikipedia",
                    }
        fetched += 1
        print("FETCH", pid, "via", used, dest.stat().st_size)

    # Keep events.json in sync for production pool entries too.
    by_pid = {e["id"]: e for e in events}
    for p in pe:
        if p["id"] in by_pid:
            by_pid[p["id"]]["image"] = p.get("image")
            if p.get("source"):
                by_pid[p["id"]]["source"] = p["source"]
        else:
            # production rows may already be appended in events.json
            pass

    # Also update any events.json production clones by id.
    for e in events:
        if str(e.get("id") or "").startswith("prod-"):
            match = next((p for p in pe if p["id"] == e["id"]), None)
            if match and match.get("image"):
                e["image"] = match["image"]
                if match.get("source"):
                    e["source"] = match["source"]

    prod_path.write_text(
        json.dumps(pe, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    events_path.write_text(
        json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    missing = [
        p["id"]
        for p in pe
        if not ((p.get("image") or {}).get("src") and (ROOT / (p.get("image") or {}).get("src", "")).exists())
    ]
    print("---")
    print(
        "already",
        already,
        "remapped",
        remapped,
        "fetched",
        fetched,
        "failed",
        failed,
        "still_missing",
        len(missing),
    )
    for m in missing:
        print("MISSING", m)


if __name__ == "__main__":
    main()
