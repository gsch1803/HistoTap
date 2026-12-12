"""TimeTree of Life divergence times for a hand-listed set of clade pairs."""

from __future__ import annotations

import json
import re
import time

from .dates import short_name, ybp_from_ma
from .fetch_util import SESSION, cache_path

SOURCE = "TimeTree of Life"
SOURCE_URL = "https://www.timetree.org/"

# Hand-listed major clade pairs (~60). Queried only if a working endpoint exists.
PAIRS: list[tuple[str, str, str]] = [
    ("Homo", "Pan", "humans/chimps"),
    ("Homo", "Gorilla", "humans/gorillas"),
    ("Homo", "Pongo", "humans/orangutans"),
    ("Homo", "Hylobates", "humans/gibbons"),
    ("Pan", "Gorilla", "chimps/gorillas"),
    ("Pan", "Pongo", "chimps/orangutans"),
    ("Primates", "Rodentia", "primates/rodents"),
    ("Primates", "Carnivora", "primates/carnivorans"),
    ("Primates", "Artiodactyla", "primates/even-toed ungulates"),
    ("Cetacea", "Hippopotamus", "whales/hippos"),
    ("Balaena", "Bos", "baleen whales/cattle"),
    ("Canis", "Felis", "dogs/cats"),
    ("Canis", "Ursus", "dogs/bears"),
    ("Equus", "Rhinoceros", "horses/rhinos"),
    ("Elephantidae", "Sirenia", "elephants/sirenians"),
    ("Mammalia", "Aves", "mammals/birds"),
    ("Mammalia", "Crocodylia", "mammals/crocodilians"),
    ("Mammalia", "Testudines", "mammals/turtles"),
    ("Mammalia", "Lepidosauria", "mammals/lizards+snakes"),
    ("Aves", "Crocodylia", "birds/crocodilians"),
    ("Aves", "Testudines", "birds/turtles"),
    ("Passeriformes", "Galliformes", "songbirds/fowl"),
    ("Falconiformes", "Passeriformes", "falcons/songbirds"),
    ("Squamata", "Testudines", "lizards/turtles"),
    ("Amphibia", "Amniota", "amphibians/amniotes"),
    ("Anura", "Caudata", "frogs/salamanders"),
    ("Actinopterygii", "Sarcopterygii", "ray-finned/lobe-finned fish"),
    ("Chondrichthyes", "Osteichthyes", "cartilaginous/bony fish"),
    ("Teleostei", "Chondrostei", "teleosts/sturgeons"),
    ("Dipnoi", "Tetrapoda", "lungfish/tetrapods"),
    ("Petromyzontiformes", "Gnathostomata", "lampreys/jawed vertebrates"),
    ("Vertebrata", "Tunicata", "vertebrates/tunicates"),
    ("Chordata", "Echinodermata", "chordates/echinoderms"),
    ("Deuterostomia", "Protostomia", "deuterostomes/protostomes"),
    ("Arthropoda", "Nematoda", "arthropods/nematodes"),
    ("Insecta", "Arachnida", "insects/arachnids"),
    ("Coleoptera", "Diptera", "beetles/flies"),
    ("Hymenoptera", "Lepidoptera", "bees/butterflies"),
    ("Crustacea", "Hexapoda", "crustaceans/hexapods"),
    ("Mollusca", "Annelida", "mollusks/annelids"),
    ("Gastropoda", "Bivalvia", "snails/clams"),
    ("Cnidaria", "Bilateria", "cnidarians/bilaterians"),
    ("Porifera", "Eumetazoa", "sponges/eumetazoans"),
    ("Fungi", "Metazoa", "fungi/animals"),
    ("Plantae", "Animalia", "plants/animals"),
    ("Embryophyta", "Chlorophyta", "land plants/green algae"),
    ("Angiospermae", "Gymnospermae", "flowering/gymnosperms"),
    ("Monocots", "Eudicots", "monocots/eudicots"),
    ("Poaceae", "Orchidaceae", "grasses/orchids"),
    ("Fabaceae", "Rosaceae", "legumes/roses"),
    ("Bryophyta", "Tracheophyta", "mosses/vascular plants"),
    ("Marsupialia", "Placentalia", "marsupials/placentals"),
    ("Monotremata", "Theria", "monotremes/therians"),
    ("Rodentia", "Lagomorpha", "rodents/rabbits"),
    ("Chiroptera", "Perissodactyla", "bats/odd-toed ungulates"),
    ("Bacteria", "Archaea", "bacteria/archaea"),
    ("Eukarya", "Archaea", "eukaryotes/archaea"),
    ("Opisthokonta", "Amoebozoa", "opisthokonts/amoebozoa"),
    ("Alveolata", "Stramenopiles", "alveolates/stramenopiles"),
    ("Hominidae", "Cercopithecidae", "apes/old-world monkeys"),
]


def _extract_ma(payload) -> float | None:
    if payload is None:
        return None
    if isinstance(payload, (int, float)):
        return float(payload)
    if isinstance(payload, str):
        m = re.search(r"(\d+(?:\.\d+)?)", payload)
        return float(m.group(1)) if m else None
    if isinstance(payload, dict):
        for k in (
            "median_time",
            "mean_time",
            "avg_time",
            "time",
            "age",
            "ma",
            "MYA",
            "divergence_time",
            "estimated_time",
        ):
            if k in payload:
                v = _extract_ma(payload[k])
                if v is not None:
                    return v
        for v in payload.values():
            if isinstance(v, (dict, list)):
                got = _extract_ma(v)
                if got is not None:
                    return got
    if isinstance(payload, list):
        for item in payload:
            got = _extract_ma(item)
            if got is not None:
                return got
    return None


ENDPOINTS = [
    ("https://www.timetree.org/ajax/divergence", lambda a, b: {"taxon_a": a, "taxon_b": b}),
    ("https://www.timetree.org/ajax/get_divergence", lambda a, b: {"a": a, "b": b}),
    ("https://www.timetree.org/services/query/divergence", lambda a, b: {"taxon_a": a, "taxon_b": b}),
]


def _probe_access() -> tuple[bool, str]:
    """Return (ok, note). Downloads listed on site 404; ajax needs a working route."""
    # Listed biodiversity files currently 404 without login — not used.
    r = SESSION.get(
        "https://www.timetree.org/downloads/biodiversity/TT6_Mammals.nwk",
        timeout=30,
    )
    if r.status_code == 200 and len(r.content) > 1000:
        return True, "nwk"
    # Probe one ajax shape
    time.sleep(1.0)
    r2 = SESSION.get(
        "https://www.timetree.org/ajax/divergence",
        params={"taxon_a": "Homo", "taxon_b": "Pan"},
        timeout=30,
    )
    if r2.status_code in (403, 429):
        return False, f"TimeTree blocked/rate-limited (HTTP {r2.status_code}); stopping."
    if r2.status_code == 200:
        try:
            data = r2.json()
            if _extract_ma(data) is not None:
                return True, "ajax"
        except Exception:
            pass
    return (
        False,
        "TimeTree: no bulk/pairwise API available (download links 404; ajax divergence "
        f"HTTP {r2.status_code}); skipped without workaround.",
    )


def _query_pair(a: str, b: str) -> tuple[float | None, str | None, int]:
    last_status = 0
    for url, param_fn in ENDPOINTS:
        params = param_fn(a, b)
        key = f"{url}|{a}|{b}"
        path = cache_path(key, ".json")
        try:
            if path.exists():
                text = path.read_text(encoding="utf-8")
                status = 200
            else:
                time.sleep(1.0)
                r = SESSION.get(url, params=params, timeout=30)
                status = r.status_code
                last_status = status
                if status in (403, 429, 503):
                    return None, url, status
                if status >= 400:
                    continue
                path.write_text(r.text, encoding="utf-8")
                text = r.text
            try:
                data = json.loads(text)
            except json.JSONDecodeError:
                m = re.search(r"(?i)(\d+(?:\.\d+)?)\s*(?:Ma|MYA|million)", text)
                if m:
                    return float(m.group(1)), url, status
                continue
            ma = _extract_ma(data)
            if ma is not None:
                return ma, url, status
        except Exception:
            continue
    return None, None, last_status


def fetch_events() -> tuple[list[dict], int, str | None]:
    print("timetree: checking access…")
    ok, mode = _probe_access()
    if not ok:
        print(f"timetree: {mode}")
        return [], 0, mode

    print(f"timetree: querying {len(PAIRS)} clade pairs via {mode} (1 req/sec)…")
    events: list[dict] = []
    dropped = 0
    blocked_msg = None
    for i, (a, b, label) in enumerate(PAIRS):
        ma, url, status = _query_pair(a, b)
        if status in (403, 429, 503):
            blocked_msg = f"TimeTree blocked/rate-limited (HTTP {status}) after {i} pairs; stopping."
            print(f"timetree: {blocked_msg}")
            break
        if ma is None:
            dropped += 1
            continue
        y = ybp_from_ma(ma)
        events.append(
            {
                "name": short_name(f"{label} split"),
                "ybp": y,
                "ybp_min": y,
                "ybp_max": y,
                "precision": "approximate",
                "category": "life",
                "sources": [SOURCE],
                "source_urls": [url or SOURCE_URL],
            }
        )
    print(f"timetree: {len(events)} events ({dropped} dropped)")
    return events, dropped, blocked_msg
