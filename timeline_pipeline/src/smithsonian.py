"""Optional Smithsonian Human Origins timeline — skip if not easily parseable."""

from __future__ import annotations

from .fetch_util import SESSION, cache_path

SOURCE = "Smithsonian Human Origins"
CANDIDATE_URLS = [
    "https://humanorigins.si.edu/evidence/human-evolution-timeline-interactive",
    "https://humanorigins.si.edu/evidence/human-fossils/species",
]


def fetch_events() -> tuple[list[dict], int, str]:
    print("smithsonian: probing for parseable timeline…")
    for url in CANDIDATE_URLS:
        path = cache_path(url, ".html")
        try:
            if not path.exists():
                r = SESSION.get(url, timeout=30)
                if r.status_code >= 400:
                    continue
                path.write_text(r.text, encoding="utf-8")
            text = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        # Interactive SI timeline is JS-driven; static HTML lacks a dated table.
        if "human-evolution-timeline" in url and "application/json" not in text[:2000].lower():
            # No embedded JSON timeline blob we can reliably parse without a browser.
            if "timeline" in text.lower() and "years ago" not in text.lower()[:5000]:
                continue
        # Species pages are prose cards, not a single dated table — skip.
    msg = "Smithsonian Human Origins timeline not easily parseable (JS interactive); skipped."
    print(f"smithsonian: {msg}")
    return [], 0, msg
