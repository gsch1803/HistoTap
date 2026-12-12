"""Wikipedia timelines via MediaWiki API (no HTML scrape of full pages into chat)."""

from __future__ import annotations

import re
from html.parser import HTMLParser

from .dates import parse_date_token, short_name
from .fetch_util import get_json

API = "https://en.wikipedia.org/w/api.php"

PAGES = [
    (
        "Timeline of the evolutionary history of life",
        "life",
        "Wikipedia: Timeline of the evolutionary history of life",
    ),
    (
        "Timeline of human evolution",
        "human_evolution",
        "Wikipedia: Timeline of human evolution",
    ),
    (
        "Timeline of human prehistory",
        "human_prehistory",
        "Wikipedia: Timeline of human prehistory",
    ),
]


class _TableTextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows: list[list[str]] = []
        self._row: list[str] = []
        self._cell: list[str] = []
        self._in_td = False
        self._in_tr = False

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self._in_tr = True
            self._row = []
        elif tag in ("td", "th") and self._in_tr:
            self._in_td = True
            self._cell = []

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self._in_td:
            self._in_td = False
            self._row.append(re.sub(r"\s+", " ", "".join(self._cell)).strip())
        elif tag == "tr" and self._in_tr:
            self._in_tr = False
            if any(self._row):
                self.rows.append(self._row)

    def handle_data(self, data):
        if self._in_td:
            self._cell.append(data)


def _fetch_parse(title: str, prop: str) -> str:
    data = get_json(
        API,
        params={
            "action": "parse",
            "page": title,
            "prop": prop,
            "format": "json",
            "redirects": 1,
        },
        sleep_s=0.3,
    )
    parsed = data.get("parse") or {}
    if prop == "text":
        text = parsed.get("text", {})
        return text.get("*") or ""
    if prop == "wikitext":
        wt = parsed.get("wikitext", {})
        return wt.get("*") or ""
    return ""


def _events_from_html_tables(html: str, category: str, source: str, url: str) -> tuple[list[dict], int]:
    parser = _TableTextExtractor()
    try:
        parser.feed(html)
    except Exception:
        return [], 0
    events = []
    dropped = 0
    for row in parser.rows:
        if len(row) < 2:
            continue
        # Heuristic: first cell date-ish, rest name
        date_cell = row[0]
        name_cell = " — ".join(c for c in row[1:] if c)[:200]
        if re.search(r"(?i)^date|^time|^year|^period|^age", date_cell):
            continue
        parsed = parse_date_token(date_cell)
        if not parsed:
            # Sometimes date is in second column
            parsed = parse_date_token(row[1] if len(row) > 1 else "")
            name_cell = row[0] if parsed else name_cell
        if not parsed:
            dropped += 1
            continue
        name = short_name(name_cell or date_cell)
        if not name or len(name) < 2:
            dropped += 1
            continue
        events.append(
            {
                "name": name,
                "ybp": parsed["ybp"],
                "ybp_min": parsed["ybp_min"],
                "ybp_max": parsed["ybp_max"],
                "precision": parsed["precision"],
                "category": category,
                "sources": [source],
                "source_urls": [url],
            }
        )
    return events, dropped


def _events_from_wikitext(wt: str, category: str, source: str, url: str) -> tuple[list[dict], int]:
    """Pull list / timeline lines with leading dates."""
    events = []
    dropped = 0
    # Match lines like: * {{circa|66}} Ma — Foo   or  * 10,000 years ago: Bar
    line_re = re.compile(
        r"(?im)^\*+\s*(.+?)\s*(?:—|-|:|–)\s*(.+)$"
    )
    for m in line_re.finditer(wt):
        left, right = m.group(1), m.group(2)
        left_clean = left
        # Expand common date templates to unit-bearing phrases
        left_clean = re.sub(
            r"(?i)\{\{\s*(?:Ma|Mya)\s*\|\s*([^}|]+)\s*(?:\|[^}]*)?\}\}",
            r"\1 Ma",
            left_clean,
        )
        left_clean = re.sub(
            r"(?i)\{\{\s*(?:ka|kya)\s*\|\s*([^}|]+)\s*(?:\|[^}]*)?\}\}",
            r"\1 ka",
            left_clean,
        )
        left_clean = re.sub(
            r"(?i)\{\{\s*(?:ya|years ago|BP)\s*\|\s*([^}|]+)\s*(?:\|[^}]*)?\}\}",
            r"\1 years ago",
            left_clean,
        )
        left_clean = re.sub(
            r"(?i)\{\{\s*(?:BCE?|bc)\s*\|\s*([^}|]+)\s*(?:\|[^}]*)?\}\}",
            r"\1 BCE",
            left_clean,
        )
        left_clean = re.sub(r"\{\{[^}]+\}\}", " ", left_clean)
        right_clean = re.sub(r"\[\[[^|\]]*\|([^\]]+)\]\]", r"\1", right)
        right_clean = re.sub(r"\[\[([^\]]+)\]\]", r"\1", right_clean)
        parsed = parse_date_token(left_clean)
        if not parsed:
            parsed = parse_date_token(left)
        if not parsed:
            dropped += 1
            continue
        name = short_name(right_clean)
        if not name:
            dropped += 1
            continue
        events.append(
            {
                "name": name,
                "ybp": parsed["ybp"],
                "ybp_min": parsed["ybp_min"],
                "ybp_max": parsed["ybp_max"],
                "precision": parsed["precision"],
                "category": category,
                "sources": [source],
                "source_urls": [url],
            }
        )
    return events, dropped


def fetch_events() -> tuple[list[dict], int]:
    all_events: list[dict] = []
    dropped_total = 0
    for title, category, source in PAGES:
        print(f"wikipedia: {title}…")
        url = f"https://en.wikipedia.org/wiki/{title.replace(' ', '_')}"
        html = _fetch_parse(title, "text")
        wt = _fetch_parse(title, "wikitext")
        e1, d1 = _events_from_html_tables(html, category, source, url)
        e2, d2 = _events_from_wikitext(wt, category, source, url)
        # Prefer union by (name, ybp rounded)
        seen = set()
        merged = []
        for e in e1 + e2:
            key = (e["name"].lower(), round(e["ybp"], 3))
            if key in seen:
                continue
            seen.add(key)
            merged.append(e)
        print(f"wikipedia: {title}: {len(merged)} events")
        all_events.extend(merged)
        dropped_total += d1 + d2
    print(f"wikipedia: {len(all_events)} events total ({dropped_total} dropped lines)")
    return all_events, dropped_total
