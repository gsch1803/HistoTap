#!/usr/bin/env python3
"""Collect dated events → events.jsonl / events.csv (raw data only)."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from src import macrostrat, paleodb, smithsonian, timetree, wikipedia
from src.merge import dedupe, summarize, write_outputs


def main() -> int:
    notes: list[str] = []
    all_events: list[dict] = []
    dropped = 0

    ev, d = macrostrat.fetch_events()
    all_events.extend(ev)
    dropped += d

    ev, d = paleodb.fetch_events()
    all_events.extend(ev)
    dropped += d

    ev, d, blocked = timetree.fetch_events()
    all_events.extend(ev)
    dropped += d
    if blocked:
        notes.append(blocked)

    ev, d = wikipedia.fetch_events()
    all_events.extend(ev)
    dropped += d

    ev, d, msg = smithsonian.fetch_events()
    all_events.extend(ev)
    dropped += d
    notes.append(msg)

    print(f"merge: {len(all_events)} raw events, {dropped} unparseable dropped")
    merged = dedupe(all_events)
    jsonl, csv_path = write_outputs(merged, ROOT)
    print(f"wrote: {jsonl.name} ({sum(1 for _ in jsonl.open())} lines), {csv_path.name}")
    print("SUMMARY:", summarize(merged))
    for n in notes:
        print("NOTE:", n)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
