#!/usr/bin/env python3
"""Scrape Wikipedia Vital Articles → importance priors (no pageviews).

Writes:
  timeline_pipeline/vital_articles.jsonl
  timeline_pipeline/vital_articles.csv

Does not touch HistoTap game data.
"""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from src.vital_articles import scrape_vital_articles, summarize  # noqa: E402


def write_outputs(rows: list[dict], out_dir: Path) -> tuple[Path, Path]:
    jsonl = out_dir / "vital_articles.jsonl"
    csv_path = out_dir / "vital_articles.csv"
    fields = ["title", "vital_level", "importance_prior", "source_pages"]
    with jsonl.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for r in rows:
            w.writerow(
                {
                    "title": r["title"],
                    "vital_level": r["vital_level"],
                    "importance_prior": r["importance_prior"],
                    "source_pages": "|".join(r.get("source_pages") or []),
                }
            )
    return jsonl, csv_path


def main() -> int:
    rows, per_page = scrape_vital_articles()
    jsonl, csv_path = write_outputs(rows, ROOT)
    stats = summarize(rows)
    print(f"wrote: {jsonl.name} ({stats['total']}), {csv_path.name}")
    print("by_vital_level:", stats["by_vital_level"])
    print("by_importance_prior:", stats["by_importance_prior"])
    print("per_page:", per_page)
    # Smoke-check a few famous history titles.
    want = {"World War II", "French Revolution", "American Civil War"}
    have = {r["title"] for r in rows}
    hits = sorted(want & have)
    print("smoke hits:", hits or "(none — check parse)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
