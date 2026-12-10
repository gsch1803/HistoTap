#!/usr/bin/env python3
"""Compile NewProductionPoolPrompts.txt into playable events.json entries.

Matches each revised Event|Prompt|Clarification row to the accepted production
pool (difficulty, answer metadata) and reuses wiki/image/story from events.json
when a title/id match exists. Writes:
  data/production-events.json
  data/production-pool-ratings.json  (prompt/hint updated in accepted)
and optionally merges into data/events.json under stable ids prod-<slug>.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TXT = DATA / "NewProductionPoolPrompts.txt"
RATINGS = DATA / "production-pool-ratings.json"
EVENTS = DATA / "events.json"
OUT_EVENTS = DATA / "production-events.json"
REPORT = DATA / "production-events-compile-report.json"
ANECDOTES = DATA / "anecdotes.txt"

# Local helper for reveal stories (data/anecdotes.txt).
sys.path.insert(0, str(Path(__file__).resolve().parent))
from apply_anecdotes import apply_stories, parse_anecdotes  # noqa: E402

WIKI_FALLBACK = {
    "title": "Wikipedia",
    "url": "https://en.wikipedia.org/wiki/Main_Page",
}


def norm(s: str) -> str:
    s = (s or "").lower().strip()
    s = s.replace("\u2019", "'").replace("\u2018", "'").replace("\u2014", "-")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def slugify(title: str) -> str:
    s = norm(title).replace(" ", "-")
    s = re.sub(r"-+", "-", s).strip("-")
    return s[:72] or "event"


def parse_txt(path: Path) -> list[dict]:
    """Parse Event|Prompt|Clarification[|Date] rows; prefer the revised list section."""
    text = path.read_text(encoding="utf-8")
    marker = "Here's the revised list"
    if marker in text:
        text = text[text.find(marker) :]
    by_title: dict[str, dict] = {}
    order: list[str] = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.lower().startswith("format"):
            continue
        if line.startswith("Please ") or line.startswith("If you send"):
            continue
        if line.startswith("Duplicates:") or line.startswith("Possible date"):
            continue
        if line.startswith("Missing specifics") or line.startswith("Some things"):
            continue
        if "|" not in line:
            continue
        parts = [p.strip() for p in line.split("|")]
        if len(parts) < 2:
            continue
        title = parts[0]
        if not title or title.startswith("Here's") or title.startswith("Please"):
            continue
        row = {
            "title": title,
            "prompt": parts[1],
            "hint": parts[2] if len(parts) > 2 else "",
            "date": parts[3] if len(parts) > 3 else "",
        }
        key = norm(row["title"])
        if key not in by_title:
            order.append(key)
        by_title[key] = row
    return [by_title[k] for k in order]


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def parse_answer_string(ans: str):
    """Best-effort parse of rating 'answer' labels into events.json shape.

    Ranges like ``1200–1150 BCE`` become minAmount/maxAmount (inclusive).
    Any guess in that window scores as exact.
    """
    if not ans:
        return {"amount": 0, "unit": "CE", "label": ""}
    s = str(ans).strip()
    # Normalize common dash mojibake / variants to an en dash in labels.
    s = (
        s.replace("\u00e2\u0080\u0093", "\u2013")
        .replace("\u2014", "\u2013")
        .replace(" - ", "\u2013")
        .replace("~-", "~\u2013")
    )
    s = re.sub(r"(?<=\d)\s*-\s*(?=\d)", "\u2013", s)
    label = s

    def num(x: str) -> float:
        return float(x.replace(",", ""))

    # Range: 1200–1150 BCE / 66-65 mya / 2.5–2.3 billion years ago
    m = re.search(
        r"~?\s*([\d.,]+)\s*[–\-]\s*([\d.,]+)\s*"
        r"(BCE|CE|BC|AD|bya|mya|kya|ya|"
        r"billion\s+years?\s+ago|million\s+years?\s+ago|thousand\s+years?\s+ago|"
        r"years?\s+ago)?",
        s,
        re.I,
    )
    if m:
        a, b = num(m.group(1)), num(m.group(2))
        unit_raw = (m.group(3) or "CE").strip().lower()
        if unit_raw in ("bc", "bce"):
            unit = "BCE"
        elif unit_raw in ("ad", "ce") or unit_raw == "":
            unit = "CE"
        elif "billion" in unit_raw:
            unit = "bya"
        elif "million" in unit_raw:
            unit = "mya"
        elif "thousand" in unit_raw:
            unit = "kya"
        elif unit_raw in ("bya", "mya", "kya", "ya"):
            unit = unit_raw
        elif "year" in unit_raw:
            unit = "ya"
        else:
            unit = "CE"
        lo, hi = (a, b) if a <= b else (b, a)
        mid = (lo + hi) / 2
        amount = int(mid) if unit in ("CE", "BCE") and mid == int(mid) else mid
        return {
            "amount": amount,
            "unit": unit,
            "minAmount": lo if unit not in ("CE", "BCE") else int(lo),
            "maxAmount": hi if unit not in ("CE", "BCE") else int(hi),
            "label": label,
            "range": {
                "from": {"amount": lo if unit not in ("CE", "BCE") else int(lo), "unit": unit},
                "to": {"amount": hi if unit not in ("CE", "BCE") else int(hi), "unit": unit},
            },
        }

    # ~34 million years ago / 66 million years ago
    m = re.search(
        r"~?\s*([\d.,]+)\s*(billion|million|thousand)?\s*years?\s*ago",
        s,
        re.I,
    )
    if m:
        n = num(m.group(1))
        scale = (m.group(2) or "").lower()
        if scale.startswith("billion"):
            return {"amount": n, "unit": "bya", "label": label}
        if scale.startswith("million"):
            return {"amount": n, "unit": "mya", "label": label}
        if scale.startswith("thousand"):
            return {"amount": n, "unit": "kya", "label": label}
        return {"amount": n, "unit": "ya", "label": label}
    # 1994 CE / 323 BCE
    m = re.search(r"~?\s*([\d.,]+)\s*(BCE|CE|BC|AD)\b", s, re.I)
    if m:
        year = int(float(m.group(1).replace(",", "")))
        era = m.group(2).upper()
        if era in ("BC", "BCE"):
            return {"amount": year, "unit": "BCE", "label": label}
        return {"amount": year, "unit": "CE", "label": label}
    # 66 mya style
    m = re.search(r"([\d.]+)\s*(bya|mya|kya|ya)\b", s, re.I)
    if m:
        return {
            "amount": float(m.group(1)),
            "unit": m.group(2).lower(),
            "label": label,
        }
    return {"amount": 0, "unit": "CE", "label": label}


def when_from_candidate(raw: dict | None, answer_label: str):
    if raw:
        when = raw.get("when") or raw.get("answer")
        if isinstance(when, dict) and (
            when.get("amount") is not None or when.get("year") is not None
        ):
            out = dict(when)
            if "unit" not in out and out.get("era"):
                out["unit"] = out["era"]
            if "amount" not in out and out.get("year") is not None:
                out["amount"] = out["year"]
            out.setdefault("label", answer_label)
            return out
    return parse_answer_string(answer_label)


def index_events(events: list[dict]) -> dict[str, dict]:
    idx = {}
    for e in events:
        for key in (e.get("id"), e.get("event"), e.get("image", {}).get("alt")):
            n = norm(str(key or ""))
            if n and n not in idx:
                idx[n] = e
        # also index significant tokens from id
        eid = str(e.get("id") or "")
        if eid:
            idx[norm(eid)] = e
    return idx


def find_event_media(title: str, event_id: str | None, events_idx: dict, events: list[dict]):
    """Return best matching events.json row for media reuse."""
    candidates = []
    for key in (title, event_id or "", (event_id or "").replace("cand-", "").replace("cand2-", "")):
        n = norm(key)
        if n and n in events_idx:
            return events_idx[n]
        # id-like
        slug = slugify(key)
        if slug in events_idx:
            return events_idx[slug]
    # substring / token overlap on id
    title_n = norm(title)
    title_tokens = set(title_n.split())
    best = None
    best_score = 0
    for e in events:
        eid = norm(e.get("id") or "")
        et = norm(e.get("event") or "")
        score = 0
        if title_n and title_n in et:
            score += 5
        if eid and (eid in title_n or title_n in eid):
            score += 4
        etoks = set(eid.replace("-", " ").split()) | set(et.split())
        overlap = len(title_tokens & etoks)
        if overlap >= 2:
            score += overlap
        if score > best_score:
            best_score = score
            best = e
    if best_score >= 4:
        return best
    return None


def load_candidate_map() -> dict[str, dict]:
    out = {}
    files = [DATA / "event-candidates.json"] + sorted(
        DATA.glob("event-candidates-batch*.json")
    )
    files += [DATA / "prompt-candidates.json"] + sorted(
        DATA.glob("prompt-candidates-batch*.json")
    )
    for path in files:
        if not path.exists():
            continue
        data = load_json(path)
        for e in data.get("events") or []:
            out[e["id"]] = {**e, "_kind": "event", "_file": path.name}
        for p in data.get("prompts") or []:
            out[p["id"]] = {**p, "_kind": "prompt", "_file": path.name}
            eid = p.get("eventId") or p.get("fromCandidate")
            if eid and eid not in out:
                out[eid] = {
                    "id": eid,
                    "title": p.get("eventTitle"),
                    "when": p.get("answer"),
                    "significance": p.get("significance"),
                    "era": p.get("era"),
                    "type": p.get("type"),
                    "region": p.get("region"),
                    "importance": p.get("importance"),
                    "popularity": p.get("popularity"),
                    "_kind": "prompt-event",
                    "_file": path.name,
                }
    return out


def wiki_guess(title: str) -> dict:
    page = title.split("/")[0].strip()
    page = re.sub(r"\s*\(.*\)\s*", " ", page).strip()
    page = page.replace(" ", "_")
    return {
        "title": f"{title} — Wikipedia",
        "url": f"https://en.wikipedia.org/wiki/{page}",
    }


def main() -> int:
    if not TXT.exists():
        print(f"Missing {TXT}", file=sys.stderr)
        return 1

    rows = parse_txt(TXT)
    ratings = load_json(RATINGS) if RATINGS.exists() else {"accepted": [], "ratings": {}}
    accepted = list(ratings.get("accepted") or [])
    acc_by_title = {norm(a.get("title") or ""): a for a in accepted}
    events_all = load_json(EVENTS) if EVENTS.exists() else []
    # Never reuse prior prod-* stubs as media sources (re-entrant compiles).
    events = [
        e for e in events_all if not str(e.get("id") or "").startswith("prod-")
    ]
    events_idx = index_events(events)
    cands = load_candidate_map()

    compiled = []
    report = {
        "inputRows": len(rows),
        "matchedAccepted": 0,
        "matchedEventsMedia": 0,
        "unmatchedAccepted": [],
        "unmatchedMedia": [],
        "duplicateTitles": [],
    }
    seen_titles = set()

    for row in rows:
        title = row["title"]
        nt = norm(title)
        if nt in seen_titles:
            report["duplicateTitles"].append(title)
            continue
        seen_titles.add(nt)

        acc = acc_by_title.get(nt)
        if not acc:
            # fuzzy: startswith / contained
            for k, v in acc_by_title.items():
                if k in nt or nt in k:
                    acc = v
                    break
        if acc:
            report["matchedAccepted"] += 1
        else:
            report["unmatchedAccepted"].append(title)

        event_id = (acc or {}).get("eventId") or (acc or {}).get("fromCandidate")
        cand = cands.get(event_id or "") if event_id else None
        if cand is None and event_id:
            # try prompt id
            cand = cands.get((acc or {}).get("id") or "")

        media_src = find_event_media(title, event_id, events_idx, events)
        if media_src:
            report["matchedEventsMedia"] += 1
        else:
            report["unmatchedMedia"].append(title)

        answer_label = (
            row.get("date")
            or (acc or {}).get("answer")
            or ((cand or {}).get("when") or {}).get("label", "")
        )
        if isinstance(answer_label, dict):
            answer = when_from_candidate({"when": answer_label}, "")
        else:
            label_s = str(answer_label or "")
            # Prefer explicit range parse from the label when present.
            if re.search(r"\d\s*[–\-]\s*\d", label_s):
                answer = parse_answer_string(label_s)
            else:
                answer = when_from_candidate(cand, label_s)
                # Keep human label text when candidate when lacked one.
                if label_s and not answer.get("label"):
                    answer["label"] = label_s

        difficulty = (acc or {}).get("difficulty") or "medium"
        era = (acc or {}).get("era") or (cand or {}).get("era") or "recent"
        typ = (acc or {}).get("type") or (cand or {}).get("type") or "politics"
        region = (acc or {}).get("region") or (cand or {}).get("region") or "Global"

        pid = f"prod-{slugify(title)}"
        source = None
        image = None
        story = ""
        if media_src:
            source = media_src.get("source")
            image = media_src.get("image")
            story = media_src.get("story") or ""
            # keep production id but note link
        if not source:
            source = wiki_guess(title)
        if image:
            image = {
                **image,
                "alt": row["prompt"],
            }
        else:
            # placeholder path — game tolerates missing images via reveal UI
            image = {
                "src": f"media/events/{slugify(title)}.jpg",
                "alt": row["prompt"],
                "credit": source.get("title") or "Wikipedia",
            }

        item = {
            "id": pid,
            "event": row["prompt"],
            "hint": row["hint"],
            "answer": {
                k: v
                for k, v in answer.items()
                if k
                in (
                    "amount",
                    "unit",
                    "year",
                    "era",
                    "label",
                    "minAmount",
                    "maxAmount",
                    "range",
                )
                and v is not None
            },
            "era": era,
            "difficulty": difficulty,
            "type": typ,
            "region": region,
            "emoji": (media_src or {}).get("emoji") or "📜",
            "story": story
            or (acc or {}).get("significance")
            or (cand or {}).get("significance")
            or "",
            "source": source,
            "status": "verified",
            "image": image,
            "importance": (acc or {}).get("importance")
            or (cand or {}).get("importance")
            or 3,
            "popularity": (acc or {}).get("popularity")
            or (cand or {}).get("popularity")
            or 3,
            "phrasing": (acc or {}).get("phrasing")
            or (cand or {}).get("phrasing")
            or "revised",
            "productionTitle": title,
            "fromCandidate": event_id,
            "fromAcceptedId": (acc or {}).get("id"),
            "fromEventsId": (media_src or {}).get("id"),
            "pool": "production",
        }
        # Normalize answer unit field
        ans = item["answer"]
        if "unit" not in ans and ans.get("era"):
            ans["unit"] = ans["era"]
        if "amount" not in ans and ans.get("year") is not None:
            ans["amount"] = ans["year"]
        compiled.append(item)

        # Update accepted pool wording in place
        if acc:
            acc["prompt"] = row["prompt"]
            acc["hint"] = row["hint"]
            acc["revisedFrom"] = "NewProductionPoolPrompts.txt"

    # Also update ratings dict entries
    for a in accepted:
        nt = norm(a.get("title") or "")
        # find compiled by title
        for item in compiled:
            if norm(item.get("productionTitle") or "") == nt:
                a["prompt"] = item["event"]
                a["hint"] = item.get("hint") or ""
                rid = a.get("id")
                if rid and rid in (ratings.get("ratings") or {}):
                    ratings["ratings"][rid]["prompt"] = item["event"]
                    ratings["ratings"][rid]["hint"] = item.get("hint") or ""
                break

    # Overlay reveal anecdotes from data/anecdotes.txt (matched by prompt text).
    if ANECDOTES.is_file():
        anecdote_entries = parse_anecdotes(ANECDOTES)
        matched_a, unmatched_a, _ids = apply_stories(compiled, anecdote_entries)
        report["anecdotesMatched"] = matched_a
        report["anecdotesUnmatched"] = unmatched_a
        print(
            f"Anecdotes: applied {matched_a}/{len(anecdote_entries)} "
            f"(unmatched {len(unmatched_a)}) from {ANECDOTES.name}"
        )
        for p in unmatched_a:
            print(f"  UNMATCHED anecdote: {p}")
    else:
        report["anecdotesMatched"] = 0
        report["anecdotesUnmatched"] = []
        print(f"No {ANECDOTES.name} — keeping stories from events.json / significance")

    OUT_EVENTS.write_text(
        json.dumps(compiled, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    ratings["accepted"] = accepted
    ratings["promptRevision"] = "NewProductionPoolPrompts.txt"
    RATINGS.write_text(
        json.dumps(ratings, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    REPORT.write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    # Merge into events.json: replace prior prod-* and append new
    keep = [e for e in events if not str(e.get("id") or "").startswith("prod-")]
    merged = keep + compiled
    EVENTS.write_text(
        json.dumps(merged, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    print(f"Compiled {len(compiled)} production events -> {OUT_EVENTS}")
    print(f"Merged into {EVENTS} (total {len(merged)})")
    print(
        f"Accepted matched {report['matchedAccepted']}/{report['inputRows']}; "
        f"media matched {report['matchedEventsMedia']}"
    )
    if report["unmatchedAccepted"]:
        print(f"Unmatched to accepted pool: {len(report['unmatchedAccepted'])}")
    if report["unmatchedMedia"]:
        print(f"No events.json media reuse: {len(report['unmatchedMedia'])}")
    print(f"Report -> {REPORT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
