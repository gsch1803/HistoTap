#!/usr/bin/env python3
"""Compile data/error-anecdote-approved.txt → src/errorAnecdotes.js for the reveal quip."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data" / "error-anecdote-approved.txt"
OUT = ROOT / "src" / "errorAnecdotes.js"


def main() -> None:
    items = []
    for line in SRC.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.lower().startswith("years"):
            continue
        if "|" not in line:
            continue
        years_s, remark = [p.strip() for p in line.split("|", 1)]
        if not years_s.isdigit():
            continue
        years = int(years_s)
        remark = remark.strip()
        if not remark:
            continue
        # Normalize to the "about as long as …" form the quip formatter expects.
        if not re.match(r"^(about as long as|longer than)\b", remark, re.I):
            remark = f"about as long as {remark}"
            remark = remark.replace("about as long as about as long as ", "about as long as ")
        items.append({"years": years, "line": remark})

    items.sort(key=lambda x: x["years"])
    # De-dupe identical year+line
    seen = set()
    uniq = []
    for it in items:
        key = (it["years"], it["line"])
        if key in seen:
            continue
        seen.add(key)
        uniq.append(it)

    body = (
        "/** Auto-generated from data/error-anecdote-approved.txt — do not edit. */\n"
        f"export const ERROR_ANECDOTES = {json.dumps(uniq, indent=2, ensure_ascii=False)};\n"
        f"export const ERROR_ANECDOTE_COUNT = {len(uniq)};\n"
    )
    OUT.write_text(body, encoding="utf-8", newline="\n")
    print(f"Wrote {OUT} ({len(uniq)} anecdotes)")


if __name__ == "__main__":
    main()
