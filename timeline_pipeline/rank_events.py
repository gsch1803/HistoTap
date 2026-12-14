#!/usr/bin/env python3
"""Rank ALL timeline pipeline events by importance (not era).

Signals (event-first for HistoTap — not celebrity fame):
  1. Eventness (wars/revolutions/empires ≫ people ≫ entertainers)
  2. Vital Articles tier when known (helps within event-like rows)
  3. Sitelinks only as a light, event-gated tie-breaker
  4. Deep-time milestone heuristics + source prior for untitled rows

  python rank_events.py
  python rank_events.py --top 500
  python rank_events.py --refresh-sitelinks
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from src.event_rank import (  # noqa: E402
    load_jsonl,
    load_or_fetch_sitelinks,
    load_vital_index,
    rank_events,
)

DEFAULT_IN = ROOT / "events.jsonl"
VITAL = ROOT / "vital_articles.jsonl"
SITELINKS_CACHE = ROOT / "sitelink_counts.json"
DEFAULT_OUT_JSONL = ROOT / "events_ranked.jsonl"
DEFAULT_OUT_CSV = ROOT / "events_ranked.csv"
RATINGS = ROOT.parent / "data" / "pipeline-event-ratings.json"
WEIGHTS = ROOT / "event_rank_weights.json"


def load_weights() -> dict:
    weights: dict = {}
    if WEIGHTS.exists():
        weights.update(json.loads(WEIGHTS.read_text(encoding="utf-8")))
    if RATINGS.exists():
        try:
            from src.event_rank import learn_weights_from_ratings

            state = json.loads(RATINGS.read_text(encoding="utf-8"))
            ratings = state.get("ratings") or {}
            by_key = {k: v for k, v in ratings.items() if isinstance(v, dict)}
            weights.update(learn_weights_from_ratings(ratings, by_key))
        except Exception as err:
            print(f"note: could not load learned weights ({err})")
    return weights


def write_outputs(rows: list[dict], jsonl: Path, csv_path: Path) -> None:
    fields = [
        "rank",
        "score",
        "id",
        "name",
        "ybp",
        "category",
        "eventness",
        "eventness_reason",
        "vital_level",
        "importance_prior",
        "sitelinks",
        "vital_component",
        "fame_component",
        "deep_component",
        "milestone_score",
        "vital_match",
        "wiki_title",
        "wikidata_id",
        "precision",
        "sources",
    ]
    with jsonl.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            row = {k: r.get(k) for k in fields}
            row["sources"] = "|".join(r.get("sources") or [])
            w.writerow(row)


def main() -> int:
    ap = argparse.ArgumentParser(description="Rank pipeline events by importance")
    ap.add_argument("--input", type=Path, default=DEFAULT_IN)
    ap.add_argument("--out-jsonl", type=Path, default=DEFAULT_OUT_JSONL)
    ap.add_argument("--out-csv", type=Path, default=DEFAULT_OUT_CSV)
    ap.add_argument("--top", type=int, default=0, help="Keep top N in output files (0 = all)")
    ap.add_argument(
        "--print-top",
        type=int,
        default=100,
        help="How many ranked rows to print to the console (0 = print all written)",
    )
    ap.add_argument("--min-score", type=float, default=0.0)
    ap.add_argument(
        "--refresh-sitelinks",
        action="store_true",
        help="Re-fetch Wikidata sitelink counts",
    )
    ap.add_argument(
        "--no-sitelinks",
        action="store_true",
        help="Skip fame signal (Vital + deep heuristics only)",
    )
    args = ap.parse_args()

    if not args.input.exists():
        print(f"missing {args.input}", file=sys.stderr)
        return 1

    events = load_jsonl(args.input)
    vital_index = load_vital_index(VITAL)
    print(f"loaded events={len(events)}, vital index={len(vital_index)}")

    sitelinks = None
    if not args.no_sitelinks:
        sitelinks = load_or_fetch_sitelinks(
            events, SITELINKS_CACHE, refresh=args.refresh_sitelinks
        )

    weights = load_weights()
    ranked = rank_events(
        events,
        vital_index=vital_index,
        sitelinks=sitelinks,
        weights=weights or None,
        min_score=args.min_score,
    )
    if args.top and args.top > 0:
        ranked = ranked[: args.top]
        for i, r in enumerate(ranked, start=1):
            r["rank"] = i

    write_outputs(ranked, args.out_jsonl, args.out_csv)

    with_vital = sum(1 for r in ranked if r.get("vital_level") is not None)
    with_sl = sum(1 for r in ranked if r.get("sitelinks"))
    print(f"wrote {args.out_jsonl.name} ({len(ranked)}), {args.out_csv.name}")
    print(f"with vital_level={with_vital}, with sitelinks={with_sl}")
    print("categories:", Counter(r.get("category") for r in ranked).most_common(8))
    n_print = len(ranked) if args.print_top == 0 else min(args.print_top, len(ranked))
    print(f"top {n_print} (by importance):")
    width = max(3, len(str(n_print)))
    for r in ranked[:n_print]:
        vl = r.get("vital_level")
        sl = r.get("sitelinks")
        print(
            f"  #{r['rank']:>{width}}  {r['score']:.3f}  "
            f"ev={r.get('eventness', 0):.2f}  "
            f"L{vl if vl is not None else '-'}  "
            f"sl={str(sl) if sl is not None else '-':>4}  "
            f"{str(r.get('category') or ''):<16}  "
            f"{(r.get('name') or '')[:62]}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
