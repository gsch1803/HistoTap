"""Paleobiology Database first-appearance dates (JSON API, no HTML scrape)."""

from __future__ import annotations

from .dates import short_name, ybp_from_ma
from .fetch_util import get_json

SOURCE = "Paleobiology Database"
SOURCE_URL = "https://paleobiodb.org/data1.2/"
API = "https://paleobiodb.org/data1.2/taxa/list.json"

# Major clades asked about directly (plus close relatives).
MAJOR_TAXA = [
    "Aves",
    "Tetrapoda",
    "Angiospermae",
    "Gymnospermae",
    "Mammalia",
    "Dinosauria",
    "Amphibia",
    "Insecta",
    "Primates",
    "Hominidae",
    "Homo",
    "Crocodylia",
    "Testudines",
    "Squamata",
    "Chondrichthyes",
    "Actinopterygii",
    "Sarcopterygii",
    "Trilobita",
    "Bryophyta",
    "Arthropoda",
    "Mollusca",
    "Cnidaria",
    "Echinodermata",
    "Chordata",
    "Vertebrata",
    "Plantae",
    "Animalia",
    "Fungi",
    "Bacteria",
    "Archaea",
    "Foraminifera",
    "Brachiopoda",
    "Bryozoa",
    "Porifera",
    "Annelida",
    "Nematoda",
    "Rodentia",
    "Carnivora",
    "Cetacea",
    "Chiroptera",
    "Marsupialia",
    "Monotremata",
    "Passeriformes",
    "Coleoptera",
    "Hymenoptera",
    "Lepidoptera",
    "Diptera",
]


def _records(params: dict) -> list[dict]:
    data = get_json(API, params=params, sleep_s=0.25)
    return list(data.get("records") or [])


def _event_from_record(row: dict) -> dict | None:
    name = short_name(row.get("nam") or row.get("taxon_name") or "")
    if not name:
        return None
    fea, fla = row.get("fea"), row.get("fla")
    if fea is None and fla is None:
        return None
    try:
        early = float(fea) if fea is not None else float(fla)
        late = float(fla) if fla is not None else float(fea)
    except (TypeError, ValueError):
        return None
    # PBDB ages are Ma; early (fea) is older.
    y_old = ybp_from_ma(early)
    y_young = ybp_from_ma(late)
    y_min, y_max = min(y_old, y_young), max(y_old, y_young)
    precision = "range" if abs(y_old - y_young) > 1e-9 else "exact_year"
    oid = row.get("oid") or row.get("taxon_no")
    url = f"https://paleobiodb.org/classic/basicTaxonInfo?taxon_no={oid}" if oid else SOURCE_URL
    return {
        "name": f"First appearance of {name}",
        "ybp": (y_min + y_max) / 2.0,
        "ybp_min": y_min,
        "ybp_max": y_max,
        "precision": precision,
        "category": "life",
        "sources": [SOURCE],
        "source_urls": [url],
    }


def fetch_events() -> tuple[list[dict], int]:
    print("paleodb: fetching first appearances…")
    rows: list[dict] = []
    # Batch major taxa (comma-separated names).
    chunk = 20
    for i in range(0, len(MAJOR_TAXA), chunk):
        batch = MAJOR_TAXA[i : i + chunk]
        rows.extend(_records({"name": ",".join(batch), "show": "app"}))
    # Phyla + classes under the three kingdoms that PBDB indexes well.
    for kingdom, rank in (
        ("Animalia", "phylum"),
        ("Plantae", "phylum"),
        ("Fungi", "phylum"),
        ("Animalia", "class"),
        ("Plantae", "class"),
    ):
        rows.extend(
            _records(
                {
                    "name": kingdom,
                    "rel": "all_children",
                    "rank": rank,
                    "show": "app",
                    "status": "accepted",
                }
            )
        )

    events: list[dict] = []
    dropped = 0
    seen = set()
    for row in rows:
        key = (row.get("oid") or row.get("nam"), row.get("fea"), row.get("fla"))
        if key in seen:
            continue
        seen.add(key)
        ev = _event_from_record(row)
        if ev is None:
            dropped += 1
            continue
        events.append(ev)
    print(f"paleodb: {len(events)} events ({dropped} dropped)")
    return events, dropped
