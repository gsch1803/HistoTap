#!/usr/bin/env python3
"""Rank timeline pipeline events by likely-like / importance.

Reads events.jsonl (Vital-enriched merge). Writes ranked outputs.

  python rank_events.py
  python rank_events.py --vital-only --recorded-only --top 600

Optional: apply learned weights from data/pipeline-event-ratings.json
after you thumb-rate a sample with rate_pipeline_events.py.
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

from src.event_rank import load_jsonl, rank_events  # noqa: E402

DEFAULT_IN = ROOT / "events.jsonl"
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
            # Build key → event from ratings payloads or ranked file later
            by_key = {}
            for k, rec in ratings.items():
                if isinstance(rec, dict) and rec.get("name"):
                    by_key[k] = rec
            learned = learn_weights_from_ratings(ratings, by_key)
            weights.update(learned)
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
        "vital_level",
        "importance_prior",
        "in_recorded_span",
        "wiki_title",
        "wikidata_id",
        "vital_score",
        "category_weight",
        "span_bonus",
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
    ap = argparse.ArgumentParser(description="Rank pipeline events by importance/like prior")
    ap.add_argument("--input", type=Path, default=DEFAULT_IN)
    ap.add_argument("--out-jsonl", type=Path, default=DEFAULT_OUT_JSONL)
    ap.add_argument("--out-csv", type=Path, default=DEFAULT_OUT_CSV)
    ap.add_argument("--vital-only", action="store_true", help="Only Vital-tagged rows")
    ap.add_argument(
        "--recorded-only",
        action="store_true",
        help="Only ~3000 BCE–present span",
    )
    ap.add_argument("--top", type=int, default=0, help="Keep top N (0 = all)")
    ap.add_argument("--min-score", type=float, default=0.0)
    args = ap.parse_args()

    if not args.input.exists():
        print(f"missing {args.input}", file=sys.stderr)
        return 1

    events = load_jsonl(args.input)
    weights = load_weights()
    if weights:
        print(f"using weights ({len(weights)} keys):", dict(list(weights.items())[:8]))

    ranked = rank_events(
        events,
        weights=weights or None,
        vital_only=args.vital_only,
        recorded_only=args.recorded_only,
        min_score=args.min_score,
    )
    if args.top and args.top > 0:
        ranked = ranked[: args.top]
        for i, r in enumerate(ranked, start=1):
            r["rank"] = i

    write_outputs(ranked, args.out_jsonl, args.out_csv)

    cats = Counter(r.get("category") for r in ranked)
    levels = Counter(r.get("vital_level") for r in ranked)
    print(f"wrote {args.out_jsonl.name} ({len(ranked)}), {args.out_csv.name}")
    print("vital_level:", dict(levels))
    print("top categories:", cats.most_common(8))
    print("top 15:")
    for r in ranked[:15]:
        print(
            f"  #{r['rank']:>3}  {r['score']:.3f}  L{r.get('vital_level') or '-'}  "
            f"{r.get('category'):<12}  {r['name'][:60]}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
