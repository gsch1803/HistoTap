"""Dedupe + sort + write events.jsonl / events.csv."""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path


def _norm_name(name: str) -> str:
    s = name.lower().strip()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    # Light stemming of begin/end noise for geologic pair near-dupes still kept separate
    return s


def _near(a: float, b: float) -> bool:
    if a <= 0 or b <= 0:
        return abs(a - b) <= 1000
    recent = max(a, b) < 50_000
    if recent:
        return abs(a - b) <= 1000
    return abs(a - b) <= 0.05 * max(a, b)


def dedupe(events: list[dict]) -> list[dict]:
    # Greedy merge: sort by ybp desc (older first), merge into clusters
    items = sorted(events, key=lambda e: (-float(e["ybp"]), e["name"]))
    clusters: list[dict] = []
    for e in items:
        merged = False
        nn = _norm_name(e["name"])
        for c in clusters:
            if _norm_name(c["name"]) == nn and _near(float(c["ybp"]), float(e["ybp"])):
                c["ybp_min"] = min(float(c["ybp_min"]), float(e["ybp_min"]))
                c["ybp_max"] = max(float(c["ybp_max"]), float(e["ybp_max"]))
                # Keep midpoint of widened range as best estimate if both approximate
                c["ybp"] = (float(c["ybp_min"]) + float(c["ybp_max"])) / 2.0
                if e["precision"] == "range" or c["precision"] == "range":
                    c["precision"] = "range"
                elif e["precision"] == "approximate" or c["precision"] == "approximate":
                    c["precision"] = "approximate"
                for s in e.get("sources") or []:
                    if s not in c["sources"]:
                        c["sources"].append(s)
                for u in e.get("source_urls") or []:
                    if u not in c["source_urls"]:
                        c["source_urls"].append(u)
                # Prefer shorter name
                if len(e["name"]) < len(c["name"]):
                    c["name"] = e["name"]
                merged = True
                break
        if not merged:
            clusters.append(
                {
                    "name": e["name"],
                    "ybp": float(e["ybp"]),
                    "ybp_min": float(e["ybp_min"]),
                    "ybp_max": float(e["ybp_max"]),
                    "precision": e["precision"],
                    "category": e["category"],
                    "sources": list(e.get("sources") or []),
                    "source_urls": list(e.get("source_urls") or []),
                }
            )
    # Oldest → newest: larger ybp first
    clusters.sort(key=lambda e: (-float(e["ybp"]), e["name"]))
    out = []
    for i, e in enumerate(clusters, start=1):
        out.append(
            {
                "id": i,
                "name": e["name"],
                "ybp": float(e["ybp"]),
                "ybp_min": float(e["ybp_min"]),
                "ybp_max": float(e["ybp_max"]),
                "precision": e["precision"],
                "category": e["category"],
                "sources": e["sources"],
                "source_urls": e["source_urls"],
            }
        )
    return out


def write_outputs(events: list[dict], out_dir: Path) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    jsonl = out_dir / "events.jsonl"
    csv_path = out_dir / "events.csv"
    with jsonl.open("w", encoding="utf-8") as f:
        for e in events:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    fields = [
        "id",
        "name",
        "ybp",
        "ybp_min",
        "ybp_max",
        "precision",
        "category",
        "sources",
        "source_urls",
    ]
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for e in events:
            row = dict(e)
            row["sources"] = "|".join(e["sources"])
            row["source_urls"] = "|".join(e["source_urls"])
            w.writerow(row)
    return jsonl, csv_path


def summarize(events: list[dict]) -> str:
    from collections import Counter

    by_src = Counter()
    by_cat = Counter()
    for e in events:
        by_cat[e["category"]] += 1
        for s in e["sources"]:
            by_src[s] += 1
    oldest = events[0] if events else None
    newest = events[-1] if events else None
    lines = [
        f"total={len(events)}",
        "per_source=" + ", ".join(f"{k}:{v}" for k, v in sorted(by_src.items())),
        "per_category=" + ", ".join(f"{k}:{v}" for k, v in sorted(by_cat.items())),
    ]
    if oldest and newest:
        lines.append(
            f"oldest=({oldest['id']}) {oldest['name']} @ {oldest['ybp']:.4g} ybp; "
            f"newest=({newest['id']}) {newest['name']} @ {newest['ybp']:.4g} ybp"
        )
    return " | ".join(lines)
