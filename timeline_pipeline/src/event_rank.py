"""Heuristic + calibrated ranking for timeline pipeline events.

Primary signal: Wikipedia Vital Articles tier (importance_prior).
Secondary: category priors, recorded-history span bonus.
Optional: overlay weights learned from thumb ratings.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

# Pipeline BP reference matches dates.py PRESENT=2000.
YBP_RECORDED_MAX = 5000.0  # ~3000 BCE
YBP_RECORDED_MIN = -50.0   # a bit past present

# Higher = more "HistoTap-interesting" a priori (events > random bios).
CATEGORY_WEIGHT: dict[str, float] = {
    "war": 1.15,
    "battle": 1.12,
    "revolution": 1.18,
    "empire": 1.10,
    "polity": 1.05,
    "history": 1.08,
    "treaty": 1.05,
    "legal": 1.02,
    "people": 0.95,  # still important when Vital L3; slightly down-weighted vs events
    "society": 0.90,
    "organization": 0.85,
    "culture": 0.88,
    "city": 0.80,
    "country": 0.82,
    "place": 0.75,
    "disease": 0.95,
    "technology": 0.92,
    "science": 0.90,
    "religion": 0.93,
    "philosophy": 0.88,
    "work": 0.70,
    "film": 0.55,
    "album": 0.50,
    "game": 0.50,
    "software": 0.55,
    "life": 0.85,
    "geologic": 0.80,
    "human_evolution": 0.95,
    "human_prehistory": 0.95,
}

DEFAULT_CATEGORY_WEIGHT = 0.85


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(__import__("json").loads(line))
    return rows


def in_recorded_span(ybp: float) -> bool:
    return YBP_RECORDED_MIN <= float(ybp) <= YBP_RECORDED_MAX


def base_score(event: dict, *, weights: dict[str, float] | None = None) -> dict[str, Any]:
    """Return score breakdown. Higher = more likely you'd like it (importance-correlated)."""
    w = weights or {}
    vital_level = event.get("vital_level")
    prior = event.get("importance_prior")
    if prior is None:
        prior = 5 if vital_level == 3 else 4 if vital_level == 4 else 2
    prior = float(prior)

    # Map 1–5 prior → 0–1, with extra bump for L3.
    vital_score = (prior - 1.0) / 4.0
    if vital_level == 3:
        vital_score = min(1.0, vital_score + 0.08)

    cat = str(event.get("category") or "history")
    cat_w = float(CATEGORY_WEIGHT.get(cat, DEFAULT_CATEGORY_WEIGHT))
    # Learned category multipliers (from thumbs), default 1.0
    cat_w *= float(w.get(f"category:{cat}", 1.0))

    ybp = float(event.get("ybp") or 0)
    span_bonus = 1.0
    if in_recorded_span(ybp):
        span_bonus = float(w.get("recorded_span", 1.12))
    else:
        span_bonus = float(w.get("outside_span", 0.75))

    # Soft preference: denser modern coverage is fine, but don't crush antiquity.
    era_w = 1.0
    if ybp > 3000:
        era_w = float(w.get("era:ancient_early", 1.0))
    elif ybp > 1500:
        era_w = float(w.get("era:ancient_late", 1.0))
    elif ybp > 500:
        era_w = float(w.get("era:postclassical", 1.0))
    elif ybp > 200:
        era_w = float(w.get("era:early_modern", 1.0))
    else:
        era_w = float(w.get("era:modern", 1.0))

    # Blend: Vital dominates (importance), category/span reshape.
    score = vital_score * 0.70 + (cat_w / 1.2) * 0.20 + (span_bonus / 1.2) * 0.10
    score *= era_w
    score = max(0.0, min(1.5, score))

    return {
        "score": round(float(score), 4),
        "vital_score": round(vital_score, 4),
        "category_weight": round(cat_w, 4),
        "span_bonus": round(span_bonus, 4),
        "era_weight": round(era_w, 4),
        "importance_prior": int(prior) if prior == int(prior) else prior,
        "vital_level": vital_level,
        "in_recorded_span": in_recorded_span(ybp),
    }


def rank_events(
    events: list[dict],
    *,
    weights: dict[str, float] | None = None,
    vital_only: bool = False,
    recorded_only: bool = False,
    min_score: float = 0.0,
) -> list[dict]:
    out: list[dict] = []
    for e in events:
        if vital_only and e.get("vital_level") is None:
            continue
        ybp = float(e.get("ybp") or 0)
        if recorded_only and not in_recorded_span(ybp):
            continue
        br = base_score(e, weights=weights)
        if br["score"] < min_score:
            continue
        row = dict(e)
        row.update(br)
        out.append(row)
    out.sort(key=lambda r: (-float(r["score"]), int(r.get("vital_level") or 9), str(r.get("name") or "")))
    for i, r in enumerate(out, start=1):
        r["rank"] = i
    return out


def learn_weights_from_ratings(ratings: dict[str, dict], events_by_key: dict[str, dict]) -> dict[str, float]:
    """Very light calibration: boost facets over-represented in likes vs dislikes."""
    from collections import Counter

    liked_cats: Counter = Counter()
    disliked_cats: Counter = Counter()
    liked_era: Counter = Counter()
    disliked_era: Counter = Counter()

    def era_bucket(ybp: float) -> str:
        if ybp > 3000:
            return "ancient_early"
        if ybp > 1500:
            return "ancient_late"
        if ybp > 500:
            return "postclassical"
        if ybp > 200:
            return "early_modern"
        return "modern"

    for key, rec in ratings.items():
        vote = rec.get("vote")
        ev = events_by_key.get(key)
        if not ev or vote not in (1, -1):
            continue
        cat = str(ev.get("category") or "history")
        era = era_bucket(float(ev.get("ybp") or 0))
        if vote == 1:
            liked_cats[cat] += 1
            liked_era[era] += 1
        else:
            disliked_cats[cat] += 1
            disliked_era[era] += 1

    weights: dict[str, float] = {}
    for cat in set(liked_cats) | set(disliked_cats):
        l, d = liked_cats[cat], disliked_cats[cat]
        if l + d < 3:
            continue
        # Map like-rate to multiplier in ~0.7–1.3
        rate = (l + 1) / (l + d + 2)
        weights[f"category:{cat}"] = round(0.7 + 0.6 * rate, 3)
    for era in set(liked_era) | set(disliked_era):
        l, d = liked_era[era], disliked_era[era]
        if l + d < 3:
            continue
        rate = (l + 1) / (l + d + 2)
        weights[f"era:{era}"] = round(0.75 + 0.5 * rate, 3)
    return weights
