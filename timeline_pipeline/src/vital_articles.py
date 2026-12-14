"""Scrape Wikipedia Vital Articles lists for importance priors.

Uses MediaWiki action=parse&prop=wikitext (cached). No pageviews.
"""

from __future__ import annotations

import re
from collections import Counter

from .fetch_util import get_json

API = "https://en.wikipedia.org/w/api.php"

# History-relevant Vital Articles pages. Level number = Wikipedia vital tier.
PAGES: list[tuple[str, int]] = [
    ("Wikipedia:Vital articles/Level 3", 3),
    ("Wikipedia:Vital articles/Level 4/History", 4),
    ("Wikipedia:Vital articles/Level 4/People", 4),
    ("Wikipedia:Vital articles/Level 4/Society and social sciences", 4),
]

# Level 3 uses flat sibling ==sections== (not nested). Keep inclusive ranges
# from each start heading until (but not including) the stop heading.
L3_SECTION_RANGES: list[tuple[str, str]] = [
    ("people", "history"),
    ("history", "geography"),
    ("society and social sciences", "science"),
]

WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)(?:\|[^\]]+)?\]\]")
SECTION_RE = re.compile(r"^={2,}\s*([^=]+?)\s*={2,}\s*$", re.MULTILINE)
SKIP_PREFIXES = (
    "file:",
    "image:",
    "category:",
    "wikipedia:",
    "template:",
    "help:",
    "portal:",
    "draft:",
    "module:",
    "media:",
    "special:",
)


def _fetch_wikitext(title: str) -> str:
    data = get_json(
        API,
        params={
            "action": "parse",
            "page": title,
            "prop": "wikitext",
            "format": "json",
            "redirects": 1,
        },
        sleep_s=1.0,
    )
    parsed = data.get("parse") or {}
    return (parsed.get("wikitext") or {}).get("*") or ""


def _normalize_title(raw: str) -> str | None:
    title = (raw or "").strip().replace("_", " ")
    if not title:
        return None
    lower = title.lower()
    if any(lower.startswith(p) for p in SKIP_PREFIXES):
        return None
    # Drop section-only / empty pipe leftovers.
    if title.startswith(":"):
        title = title[1:].strip()
    return title or None


def _extract_links(wikitext: str) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for m in WIKILINK_RE.finditer(wikitext or ""):
        title = _normalize_title(m.group(1))
        if not title:
            continue
        key = title.casefold()
        if key in seen:
            continue
        seen.add(key)
        out.append(title)
    return out


def _heading_key(raw: str) -> str:
    heading = (raw or "").strip().casefold()
    return re.sub(r"\s*\[.*?\]\s*$", "", heading).strip()


def _slice_l3_sections(wikitext: str) -> str:
    """Keep People / History / Society ranges from the Level 3 hub."""
    matches = list(SECTION_RE.finditer(wikitext or ""))
    if not matches:
        return wikitext or ""
    heads = [_heading_key(m.group(1)) for m in matches]
    index = {h: i for i, h in enumerate(heads)}
    keep_chunks: list[str] = []
    for start_name, stop_name in L3_SECTION_RANGES:
        if start_name not in index or stop_name not in index:
            continue
        i0 = index[start_name]
        i1 = index[stop_name]
        if i1 <= i0:
            continue
        start = matches[i0].start()
        end = matches[i1].start()
        keep_chunks.append(wikitext[start:end])
    return "\n".join(keep_chunks) if keep_chunks else wikitext or ""


def importance_prior(vital_level: int | None) -> int:
    """Map vital tier → 1–5 importance prior (no pageviews)."""
    if vital_level == 3:
        return 5
    if vital_level == 4:
        return 4
    return 3


def scrape_vital_articles(
    pages: list[tuple[str, int]] | None = None,
) -> tuple[list[dict], dict[str, int]]:
    """Return merged rows + per-page link counts.

    Each row: title, vital_level, importance_prior, source_pages (list).
    If a title appears on multiple pages, keep the best (lowest) vital_level.
    """
    pages = pages or PAGES
    best: dict[str, dict] = {}
    per_page: dict[str, int] = {}

    for page_title, level in pages:
        print(f"vital: fetching {page_title} (L{level})…")
        wt = _fetch_wikitext(page_title)
        if level == 3 and page_title.endswith("Level 3"):
            wt = _slice_l3_sections(wt)
        links = _extract_links(wt)
        per_page[page_title] = len(links)
        print(f"vital: {page_title} → {len(links)} article links")

        for title in links:
            key = title.casefold()
            row = best.get(key)
            if row is None:
                best[key] = {
                    "title": title,
                    "vital_level": level,
                    "importance_prior": importance_prior(level),
                    "source_pages": [page_title],
                }
                continue
            if page_title not in row["source_pages"]:
                row["source_pages"].append(page_title)
            if level < int(row["vital_level"]):
                row["vital_level"] = level
                row["importance_prior"] = importance_prior(level)
                row["title"] = title  # prefer casing from better tier page

    rows = sorted(
        best.values(),
        key=lambda r: (int(r["vital_level"]), str(r["title"]).casefold()),
    )
    return rows, per_page


def summarize(rows: list[dict]) -> dict:
    by_level = Counter(int(r["vital_level"]) for r in rows)
    by_prior = Counter(int(r["importance_prior"]) for r in rows)
    return {
        "total": len(rows),
        "by_vital_level": dict(sorted(by_level.items())),
        "by_importance_prior": dict(sorted(by_prior.items())),
    }
