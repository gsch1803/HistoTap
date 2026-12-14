"""Importance ranking for the full timeline pipeline events.jsonl.

HistoTap wants **datable world-historical events**, not celebrity bios.
Vital tier + sitelinks alone over-rank people (Jesus, Jackson, Mozart…).

Signals:
  - Eventness (category / instance-of): wars, revolutions, empires ≫ people ≫ entertainers
  - Vital Articles tier when present (still useful within event-like rows)
  - Sitelinks only as a light tie-breaker, and mostly for non-people
  - Deep-time milestone heuristics for untitled geologic/life rows

No preference for 3000 BCE–present; rank the whole file by event importance.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

from .fetch_util import get_json

WD_API = "https://www.wikidata.org/w/api.php"

# Famous deep-time / natural-history milestones (regex → importance 0–1).
# Order: first match wins.
MILESTONE_PATTERNS: list[tuple[float, re.Pattern[str]]] = [
    (1.00, re.compile(r"(?i)\bearth forms\b|accretion disc.*sun|origin of the moon|moon originated")),
    (0.98, re.compile(r"(?i)late heavy bombardment")),
    (0.97, re.compile(r"(?i)great oxidation|oxygen.*atmosphere|photosynthesis")),
    (0.96, re.compile(r"(?i)\bLUCA\b|last universal common ancestor")),
    (0.96, re.compile(r"(?i)cambrian explosion")),
    (0.95, re.compile(r"(?i)end[- ]?permian|permian.?triassic|great dying")),
    (0.95, re.compile(r"(?i)cretaceous.?paleogene|k[-–]?pg|chicxulub|asteroid.*dinosaur|non[- ]avian dinosaur")),
    (0.93, re.compile(r"(?i)\bhomo sapiens\b|anatomically modern human")),
    (0.92, re.compile(r"(?i)out of africa|modern humans? (expand|leave|disperse)")),
    (0.92, re.compile(r"(?i)\bagriculture\b|neolithic revolution|domestication of")),
    (0.90, re.compile(r"(?i)eukaryot|multicellular|cambrian|ediacaran")),
    (0.88, re.compile(r"(?i)\bdinosaur|tetrapod|flowering plant|angiosperm")),
    (0.86, re.compile(r"(?i)\bfire\b|stone tool|acheulean|bipedal|australopithecus|\blucy\b")),
    (0.84, re.compile(r"(?i)ice age|glacial|holocene|younger dryas")),
    (0.80, re.compile(r"(?i)mass extinction|extinction event")),
]

INTERVAL_BOOKEND_RE = re.compile(r"(?i)\b(begins|ends)\b")
WIKI_TIMELINE_RE = re.compile(r"(?i)wikipedia:\s*timeline")


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    with path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def load_vital_index(path: Path) -> dict[str, dict]:
    """title.casefold() → {vital_level, importance_prior}."""
    out: dict[str, dict] = {}
    if not path.exists():
        return out
    for row in load_jsonl(path):
        title = (row.get("title") or "").strip()
        if not title:
            continue
        key = title.casefold()
        prev = out.get(key)
        level = int(row.get("vital_level") or 99)
        if prev is None or level < int(prev["vital_level"]):
            out[key] = {
                "vital_level": level,
                "importance_prior": int(row.get("importance_prior") or (5 if level == 3 else 4)),
                "title": title,
            }
    return out


def _norm_tokens(text: str) -> set[str]:
    s = re.sub(r"[^a-z0-9]+", " ", (text or "").casefold())
    stop = {"the", "of", "a", "an", "and", "or", "to", "in", "on", "for", "from"}
    return {t for t in s.split() if len(t) > 2 and t not in stop}


def match_vital(event: dict, vital_index: dict[str, dict]) -> dict | None:
    """Resolve Vital membership via wiki_title, then careful name overlap."""
    if event.get("vital_level") is not None:
        return {
            "vital_level": int(event["vital_level"]),
            "importance_prior": int(
                event.get("importance_prior")
                or (5 if event["vital_level"] == 3 else 4)
            ),
            "match": "field",
        }
    title = (event.get("wiki_title") or "").strip()
    if title and title.casefold() in vital_index:
        hit = vital_index[title.casefold()]
        return {**hit, "match": "wiki_title"}

    # Deep-time rows: require strong token overlap with a Vital title (avoid 'Trial' false hits).
    name_toks = _norm_tokens(event.get("name") or "")
    if len(name_toks) < 2:
        return None
    best = None
    best_score = 0.0
    for key, hit in vital_index.items():
        vt = _norm_tokens(hit.get("title") or key)
        if len(vt) < 2:
            continue
        # Prefer containment of the full vital title tokens in the event name.
        if vt <= name_toks:
            overlap = 1.0
        else:
            inter = len(name_toks & vt)
            if inter == 0:
                continue
            overlap = inter / len(vt)
            if overlap < 0.85:
                continue
        if overlap > best_score:
            best_score = overlap
            best = {**hit, "match": "name_overlap"}
    return best


def milestone_score(name: str) -> float:
    for score, pat in MILESTONE_PATTERNS:
        if pat.search(name or ""):
            return score
    return 0.0


def source_prior(event: dict) -> float:
    sources = " | ".join(event.get("sources") or [])
    name = event.get("name") or ""
    if INTERVAL_BOOKEND_RE.search(name) and "Macrostrat" in sources:
        return 0.12
    if "Macrostrat" in sources:
        return 0.20
    if WIKI_TIMELINE_RE.search(sources):
        return 0.45
    if "PaleoDB" in sources or "Paleobiology" in sources:
        return 0.35
    return 0.30


def fetch_sitelink_counts(titles: list[str], *, batch_size: int = 40) -> dict[str, int]:
    """enwiki title → Wikidata sitelink count."""
    out: dict[str, int] = {}
    titles = [t for t in titles if t]
    for i in range(0, len(titles), batch_size):
        batch = titles[i : i + batch_size]
        if i and i % 200 == 0:
            print(f"rank: sitelinks {i}/{len(titles)}")
        try:
            data = get_json(
                WD_API,
                params={
                    "action": "wbgetentities",
                    "sites": "enwiki",
                    "titles": "|".join(batch),
                    "props": "sitelinks",
                    "format": "json",
                },
                sleep_s=0.7,
            )
        except Exception as err:
            print(f"rank: sitelink batch failed @ {i}: {err}")
            continue
        entities = data.get("entities") or {}
        for ent in entities.values():
            if not isinstance(ent, dict) or "missing" in ent:
                continue
            sl = ent.get("sitelinks") or {}
            en = (sl.get("enwiki") or {}).get("title")
            if en:
                n = len(sl)
                out[en] = n
                out[en.replace("_", " ")] = n
    return out


def load_or_fetch_sitelinks(
    events: list[dict],
    cache_path: Path,
    *,
    refresh: bool = False,
) -> dict[str, int]:
    if cache_path.exists() and not refresh:
        return json.loads(cache_path.read_text(encoding="utf-8"))
    titles = sorted(
        {
            e["wiki_title"]
            for e in events
            if isinstance(e.get("wiki_title"), str) and e["wiki_title"].strip()
        }
    )
    print(f"rank: fetching sitelinks for {len(titles)} titles…")
    counts = fetch_sitelink_counts(titles)
    cache_path.write_text(json.dumps(counts, indent=2) + "\n", encoding="utf-8")
    print(f"rank: cached {len(counts)} sitelink counts → {cache_path.name}")
    return counts


def _sitelink_component(count: int | None, max_links: int) -> float:
    if not count or max_links <= 0:
        return 0.0
    # log scale so Wikipedia giants don't crush everything
    return math.log1p(count) / math.log1p(max_links)


# How "event-like" a category is for HistoTap dating prompts (0–1).
EVENTNESS_BY_CATEGORY: dict[str, float] = {
    "war": 1.00,
    "battle": 1.00,
    "revolution": 1.00,
    "history": 0.98,
    "empire": 0.95,
    "polity": 0.92,
    "treaty": 0.92,
    "legal": 0.88,
    "disease": 0.90,  # pandemics / plagues as events
    "occurrence": 0.90,
    "event": 0.95,
    "culture": 0.70,  # archaeological cultures / eras
    "human_prehistory": 0.85,
    "human_evolution": 0.80,
    "life": 0.75,  # deep-time milestones can be great
    "geologic": 0.55,  # many bookends are weak; milestones still help via deep_comp
    "society": 0.55,  # concepts (nationalism) — weaker than dated events
    "organization": 0.45,
    "country": 0.50,
    "city": 0.40,
    "place": 0.35,
    "region": 0.40,
    "religion": 0.50,
    "philosophy": 0.35,
    "science": 0.45,
    "technology": 0.55,
    "field": 0.30,
    "art_movement": 0.45,
    "art_genre": 0.35,
    "people": 0.22,  # bios are not HistoTap's target
    "work": 0.15,
    "film": 0.08,
    "album": 0.05,
    "game": 0.05,
    "software": 0.10,
    "activity": 0.25,
    "entity": 0.30,
}

# Wikidata instance-of QIDs that are entertainment / arts celebs (extra demotion).
ENTERTAINER_QIDS = {
    "Q33999",  # actor
    "Q10800557",  # film actor
    "Q177220",  # singer
    "Q753110",  # songwriter
    "Q639669",  # musician
    "Q36834",  # composer
    "Q483501",  # artist
    "Q1028181",  # painter
    "Q33231",  # photographer
    "Q947873",  # television presenter
    "Q2405480",  # voice actor
    "Q11481802",  # film director? keep mild — actually Q2526255 film director
    "Q2526255",  # film director
    "Q28389",  # screenwriter
    "Q158852",  # conductor
    "Q486748",  # pianist
    "Q1775415",  # rapper
    "Q488205",  # singer-songwriter? 
}

# Political/military leaders still "people" but less demoted than celebs.
# Do NOT include Q5 (human) — that would mark every person as a leader.
LEADER_HINT_QIDS = {
    "Q82955",  # politician
    "Q116",  # monarch
    "Q2304859",  # sovereign
    "Q372436",  # statesperson
    "Q189290",  # military officer
    "Q47064",  # military personnel
    "Q1402561",  # military leader
    "Q30461",  # president
    "Q484876",  # chief executive officer? skip
    "Q1097498",  # ruler
}


# Encyclopedic topic pages that aren't crisp datable events.
WEAK_TOPIC_TITLES = {
    "hygiene",
    "human history",
    "ancient history",
    "information age",
    "early modern period",
    "agriculture",  # concept; Neolithic Revolution is the event
    "nationalism",
    "globalization",
    "hunting",
}


def eventness(event: dict) -> tuple[float, str]:
    """Return (0–1 eventness, reason tag)."""
    cat = str(event.get("category") or "")
    base = EVENTNESS_BY_CATEGORY.get(cat, 0.40)
    qids = set(event.get("instance_of") or [])
    reason = f"cat:{cat or 'unknown'}"
    title = (event.get("wiki_title") or event.get("name") or "").strip().casefold()

    if cat == "people" or "Q5" in qids:
        base = min(base, EVENTNESS_BY_CATEGORY["people"])
        reason = "people"
        if qids & ENTERTAINER_QIDS:
            base = min(base, 0.08)
            reason = "entertainer"
        elif qids & LEADER_HINT_QIDS and not (qids & ENTERTAINER_QIDS):
            # Slightly less harsh for rulers/generals/politicians — still below events.
            base = max(base, 0.28)
            reason = "leader_person"

    # Conceptual society topics without a clear dated event → keep mid-low.
    if cat == "society" and not event.get("wiki_title"):
        base = min(base, 0.45)

    if title in WEAK_TOPIC_TITLES or title.startswith("history of "):
        base = min(base, 0.40)
        reason = "weak_topic"

    return base, reason


def importance_score(
    event: dict,
    *,
    vital_index: dict[str, dict],
    sitelinks: dict[str, int] | None = None,
    max_sitelinks: int = 1,
    weights: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Event-first importance for HistoTap (not raw Wikipedia fame)."""
    w = weights or {}
    vital_hit = match_vital(event, vital_index)
    vital_level = vital_hit["vital_level"] if vital_hit else None
    prior = vital_hit["importance_prior"] if vital_hit else None

    if vital_level == 3:
        vital_comp = 1.00
    elif vital_level == 4:
        vital_comp = 0.72
    else:
        vital_comp = 0.0

    title = event.get("wiki_title")
    sl_count = None
    if sitelinks and title:
        sl_count = sitelinks.get(title) or sitelinks.get(str(title).replace("_", " "))
    fame_comp = _sitelink_component(sl_count, max_sitelinks)

    ms = milestone_score(str(event.get("name") or ""))
    src = source_prior(event)
    deep_comp = max(ms, src * 0.5)
    if ms > 0:
        deep_comp = 0.55 * ms + 0.45 * max(src, 0.3)

    ev_ness, ev_reason = eventness(event)
    cat = str(event.get("category") or "")
    cat_mult = float(w.get(f"category:{cat}", 1.0))

    # Core: eventness dominates. Vital helps events; fame is a weak tie-breaker
    # and is gated by eventness so celebs can't ride sitelinks to the top.
    if vital_comp > 0:
        score = (
            0.42 * ev_ness
            + 0.38 * vital_comp * (0.35 + 0.65 * ev_ness)
            + 0.12 * fame_comp * ev_ness
            + 0.08 * deep_comp
        )
    else:
        score = (
            0.50 * ev_ness
            + 0.35 * deep_comp
            + 0.15 * fame_comp * ev_ness
        )

    # Hard ceiling bands so people/celebs can't outrank major events even if L3.
    if ev_reason == "entertainer":
        score = min(score, 0.35)
    elif ev_reason in ("people", "leader_person"):
        score = min(score, 0.62)

    score *= cat_mult
    score = max(0.0, min(1.25, score))

    return {
        "score": round(float(score), 4),
        "vital_level": vital_level,
        "importance_prior": prior,
        "vital_match": vital_hit.get("match") if vital_hit else None,
        "vital_component": round(vital_comp, 4),
        "fame_component": round(fame_comp, 4),
        "deep_component": round(deep_comp, 4),
        "eventness": round(ev_ness, 4),
        "eventness_reason": ev_reason,
        "milestone_score": round(ms, 4),
        "sitelinks": int(sl_count) if sl_count is not None else None,
    }


def rank_events(
    events: list[dict],
    *,
    vital_index: dict[str, dict] | None = None,
    sitelinks: dict[str, int] | None = None,
    weights: dict[str, float] | None = None,
    min_score: float = 0.0,
) -> list[dict]:
    vital_index = vital_index or {}
    max_sl = max(sitelinks.values()) if sitelinks else 1
    out: list[dict] = []
    for e in events:
        br = importance_score(
            e,
            vital_index=vital_index,
            sitelinks=sitelinks,
            max_sitelinks=max_sl,
            weights=weights,
        )
        if br["score"] < min_score:
            continue
        row = dict(e)
        row.update(br)
        out.append(row)
    out.sort(
        key=lambda r: (
            -float(r["score"]),
            -(r.get("sitelinks") or 0),
            int(r.get("vital_level") or 99),
            str(r.get("name") or ""),
        )
    )
    for i, r in enumerate(out, start=1):
        r["rank"] = i
    return out


def learn_weights_from_ratings(ratings: dict[str, dict], events_by_key: dict[str, dict]) -> dict[str, float]:
    from collections import Counter

    liked_cats: Counter = Counter()
    disliked_cats: Counter = Counter()
    for key, rec in ratings.items():
        vote = rec.get("vote")
        ev = events_by_key.get(key) or rec
        if vote not in (1, -1):
            continue
        cat = str(ev.get("category") or "history")
        if vote == 1:
            liked_cats[cat] += 1
        else:
            disliked_cats[cat] += 1
    weights: dict[str, float] = {}
    for cat in set(liked_cats) | set(disliked_cats):
        l, d = liked_cats[cat], disliked_cats[cat]
        if l + d < 3:
            continue
        rate = (l + 1) / (l + d + 2)
        weights[f"category:{cat}"] = round(0.7 + 0.6 * rate, 3)
    return weights
