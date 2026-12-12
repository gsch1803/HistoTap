"""ICS / Macrostrat geologic intervals → events."""

from __future__ import annotations

from .dates import short_name, ybp_from_ma
from .fetch_util import get_json

URL = "https://macrostrat.org/api/defs/intervals"
SOURCE = "Macrostrat ICS intervals"
SOURCE_URL = "https://macrostrat.org/api/defs/intervals"


def _is_ics_row(row: dict) -> bool:
    name = str(row.get("name") or "").lower()
    # Drop planetary (Mars) stages that appear in Macrostrat.
    if any(
        x in name
        for x in (
            "noachian",
            "hesperian",
            "amazonian",
            "pre-noachian",
            "phyllian",
            "theiikian",
            "siderikian",
        )
    ):
        return False
    scales = row.get("timescales") or []
    scale_names = " ".join(
        str(s.get("name") or "") for s in scales if isinstance(s, dict)
    ).lower()
    itype = str(row.get("int_type") or "").lower()
    if "international" in scale_names and itype in {
        "age",
        "epoch",
        "period",
        "era",
        "eon",
        "sub-age",
        "sub-epoch",
        "supereon",
        "superepoch",
    }:
        return True
    if "extinct" in name or "extinction" in name:
        return True
    return False


def fetch_events() -> tuple[list[dict], int]:
    print("macrostrat: fetching intervals…")
    data = get_json(URL, params={"format": "json"})
    rows = data.get("success", {}).get("data") or data.get("data") or []
    if not rows and isinstance(data, list):
        rows = data
    events = []
    dropped = 0
    for row in rows:
        if not _is_ics_row(row):
            continue
        name = short_name(row.get("name") or row.get("interval_name") or "")
        if not name:
            dropped += 1
            continue
        # Macrostrat ages are in Ma (b_age = older/bottom, t_age = younger/top)
        try:
            b = float(row.get("b_age") if row.get("b_age") is not None else row.get("age_bottom"))
            t = float(row.get("t_age") if row.get("t_age") is not None else row.get("age_top"))
        except (TypeError, ValueError):
            dropped += 1
            continue
        y_old = ybp_from_ma(b)
        y_young = ybp_from_ma(t)
        cat = "geologic"
        events.append(
            {
                "name": f"{name} begins",
                "ybp": y_old,
                "ybp_min": y_old,
                "ybp_max": y_old,
                "precision": "exact_year",
                "category": cat,
                "sources": [SOURCE],
                "source_urls": [SOURCE_URL],
            }
        )
        if abs(y_old - y_young) > 1e-9:
            events.append(
                {
                    "name": f"{name} ends",
                    "ybp": y_young,
                    "ybp_min": y_young,
                    "ybp_max": y_young,
                    "precision": "exact_year",
                    "category": cat,
                    "sources": [SOURCE],
                    "source_urls": [SOURCE_URL],
                }
            )
    print(f"macrostrat: {len(events)} events ({dropped} dropped)")
    return events, dropped