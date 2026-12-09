#!/usr/bin/env python3
"""Export accepted production prompts for human fact-checking."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data" / "production-pool-ratings.json"
OUT_MD = ROOT / "data" / "production-pool-factcheck.md"
OUT_CSV = ROOT / "data" / "production-pool-factcheck.csv"


def main() -> None:
    data = json.loads(SRC.read_text(encoding="utf-8"))
    accepted = list(data.get("accepted") or [])
    # Stable order: difficulty then title
    order = {"easy": 0, "medium": 1, "hard": 2}
    accepted.sort(
        key=lambda a: (
            order.get(str(a.get("difficulty") or "").lower(), 9),
            str(a.get("title") or "").lower(),
        )
    )

    lines = [
        "# Production pool fact-check",
        "",
        f"Accepted prompts: **{len(accepted)}**",
        "",
        "Review each row: event title, player-facing prompt, and claimed correct date.",
        "",
        "| # | Diff | Event | Prompt | Correct date |",
        "|---|------|-------|--------|--------------|",
    ]
    csv_rows = ["n,difficulty,event,prompt,correct_date,id"]

    def esc_md(s: str) -> str:
        return (
            (s or "")
            .replace("|", "\\|")
            .replace("\n", " ")
            .replace("\r", "")
            .strip()
        )

    def esc_csv(s: str) -> str:
        s = (s or "").replace('"', '""')
        return f'"{s}"'

    for i, a in enumerate(accepted, 1):
        title = str(a.get("title") or "")
        prompt = str(a.get("prompt") or "")
        answer = str(a.get("answer") or "")
        diff = str(a.get("difficulty") or "")
        rid = str(a.get("id") or "")
        lines.append(
            f"| {i} | {esc_md(diff)} | {esc_md(title)} | {esc_md(prompt)} | {esc_md(answer)} |"
        )
        csv_rows.append(
            ",".join(
                [
                    str(i),
                    esc_csv(diff),
                    esc_csv(title),
                    esc_csv(prompt),
                    esc_csv(answer),
                    esc_csv(rid),
                ]
            )
        )

    OUT_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")
    OUT_CSV.write_text("\n".join(csv_rows) + "\n", encoding="utf-8")
    print(f"Wrote {OUT_MD} ({len(accepted)} rows)")
    print(f"Wrote {OUT_CSV}")


if __name__ == "__main__":
    main()
