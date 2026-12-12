"""Normalize dated strings to years before present (BP = before year 2000)."""

from __future__ import annotations

import math
import re
from typing import Any

PRESENT = 2000.0  # BP reference year per pipeline spec


def ybp_from_ce(year: float) -> float:
    return PRESENT - float(year)


def ybp_from_bce(year: float) -> float:
    # No year 0: 1 BCE is 1 year before 1 CE → PRESENT + year - 0 vs CE.
    # Years from 1 BCE to 2000 CE ≈ PRESENT + year - 1? 
    # Distance 1 BCE → 1 CE = 1 year; 1 CE → 2000 CE = 1999 years; total 2000.
    # So ybp(1 BCE) = 2000 = PRESENT + 1 BCE - 1? PRESENT + year - 1 for year=1 → 2000.
    return PRESENT + float(year) - 1.0


def ybp_from_ma(ma: float) -> float:
    return float(ma) * 1_000_000.0


def ybp_from_ka(ka: float) -> float:
    return float(ka) * 1_000.0


_NUM = r"(\d+(?:\.\d+)?)"
_RANGE_SEP = r"(?:\s*(?:–|-|—|to|~)\s*)"


def _num(s: str) -> float | None:
    try:
        return float(s.replace(",", ""))
    except (TypeError, ValueError):
        return None


def parse_date_token(text: str) -> dict[str, Any] | None:
    """
    Parse a short date phrase into ybp / ybp_min / ybp_max / precision.
    Returns None if unparseable.
    """
    if not text or not str(text).strip():
        return None
    raw = str(text).strip()
    # Strip wiki refs / footnotes
    s = re.sub(r"\[.*?\]", "", raw)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("\xa0", " ").strip()
    s = re.sub(r"\s+", " ", s)

    # Pure Ma/Mya from Macrostrat-style numbers already converted elsewhere.
    # Patterns (order matters):
    #  ~4.5 Ga / 66 Ma / 12 ka / 3000 BCE / 1776 CE / 50,000 years ago / 12,000 BP

    # Billion years
    m = re.search(rf"(?i)~?\s*{_NUM}\s*(?:±\s*{_NUM}\s*)?(?:Ga|Gya|bya|billion years?)", s)
    if m:
        mid = _num(m.group(1))
        if mid is None:
            return None
        y = mid * 1e9
        if m.group(2):
            err = _num(m.group(2)) or 0
            e = err * 1e9
            return _pack(y, y - e, y + e, "range")
        return _approx_or_exact(s, y)

    # Million years
    m = re.search(
        rf"(?i)(?:~|c\.|ca\.|about|approx\.?)?\s*{_NUM}\s*(?:±\s*{_NUM}\s*)?(?:–|-|—)?\s*(?:{_NUM}\s*)?(?:Ma|Mya|mya|million years?)",
        s,
    )
    if m and "ka" not in s.lower():
        a = _num(m.group(1))
        if a is None:
            return None
        if m.group(3):
            b = _num(m.group(3))
            if b is None:
                return None
            ya, yb = ybp_from_ma(a), ybp_from_ma(b)
            return _pack((ya + yb) / 2, min(ya, yb), max(ya, yb), "range")
        y = ybp_from_ma(a)
        if m.group(2):
            err = (_num(m.group(2)) or 0) * 1e6
            return _pack(y, y - err, y + err, "range")
        return _approx_or_exact(s, y)

    # Range of Ma like "100–66 Ma"
    m = re.search(rf"(?i){_NUM}\s*(?:–|-|—)\s*{_NUM}\s*(?:Ma|Mya|mya)", s)
    if m:
        a, b = _num(m.group(1)), _num(m.group(2))
        if a is None or b is None:
            return None
        ya, yb = ybp_from_ma(a), ybp_from_ma(b)
        return _pack((ya + yb) / 2, min(ya, yb), max(ya, yb), "range")

    # Thousand years / ka / kya
    m = re.search(
        rf"(?i)(?:~|c\.|ca\.|about)?\s*{_NUM}\s*(?:±\s*{_NUM}\s*)?(?:–|-|—)?\s*(?:{_NUM}\s*)?(?:ka|kya|kyr|thousand years?)",
        s,
    )
    if m:
        a = _num(m.group(1))
        if a is None:
            return None
        if m.group(3):
            b = _num(m.group(3))
            if b is None:
                return None
            ya, yb = ybp_from_ka(a), ybp_from_ka(b)
            return _pack((ya + yb) / 2, min(ya, yb), max(ya, yb), "range")
        y = ybp_from_ka(a)
        if m.group(2):
            err = (_num(m.group(2)) or 0) * 1e3
            return _pack(y, y - err, y + err, "range")
        return _approx_or_exact(s, y)

    m = re.search(rf"(?i){_NUM}\s*(?:–|-|—)\s*{_NUM}\s*(?:ka|kya|kyr)", s)
    if m:
        a, b = _num(m.group(1)), _num(m.group(2))
        if a is None or b is None:
            return None
        ya, yb = ybp_from_ka(a), ybp_from_ka(b)
        return _pack((ya + yb) / 2, min(ya, yb), max(ya, yb), "range")

    # years ago / BP / YBP
    m = re.search(
        rf"(?i)(?:~|c\.|ca\.|about)?\s*{_NUM}\s*(?:–|-|—)\s*{_NUM}\s*(?:years?\s+ago|ya\b|BP\b|YBP\b)",
        s,
    )
    if m:
        a, b = _num(m.group(1)), _num(m.group(2))
        if a is None or b is None:
            return None
        return _pack((a + b) / 2, min(a, b), max(a, b), "range")

    m = re.search(rf"(?i)(?:~|c\.|ca\.|about)?\s*{_NUM}\s*(?:years?\s+ago|ya\b|BP\b|YBP\b)", s)
    if m:
        y = _num(m.group(1))
        if y is None:
            return None
        return _approx_or_exact(s, y)

    # BCE / BC
    m = re.search(
        rf"(?i)(?:~|c\.|ca\.|about)?\s*{_NUM}\s*(?:–|-|—)\s*{_NUM}\s*(?:BCE|BC)\b",
        s,
    )
    if m:
        a, b = _num(m.group(1)), _num(m.group(2))
        if a is None or b is None:
            return None
        ya, yb = ybp_from_bce(a), ybp_from_bce(b)
        return _pack((ya + yb) / 2, min(ya, yb), max(ya, yb), "range")

    m = re.search(rf"(?i)(?:~|c\.|ca\.|about)?\s*{_NUM}\s*(?:BCE|BC)\b", s)
    if m:
        a = _num(m.group(1))
        if a is None:
            return None
        return _approx_or_exact(s, ybp_from_bce(a))

    # CE / AD / plain year
    m = re.search(
        rf"(?i)(?:~|c\.|ca\.|about)?\s*{_NUM}\s*(?:–|-|—)\s*{_NUM}\s*(?:CE|AD)\b",
        s,
    )
    if m:
        a, b = _num(m.group(1)), _num(m.group(2))
        if a is None or b is None:
            return None
        ya, yb = ybp_from_ce(a), ybp_from_ce(b)
        return _pack((ya + yb) / 2, min(ya, yb), max(ya, yb), "range")

    m = re.search(rf"(?i)(?:~|c\.|ca\.|about)?\s*{_NUM}\s*(?:CE|AD)\b", s)
    if m:
        a = _num(m.group(1))
        if a is None:
            return None
        return _approx_or_exact(s, ybp_from_ce(a))

    # Bare year 1000–PRESENT as CE if no unit (recent timelines)
    m = re.fullmatch(rf"(?i)~?\s*{_NUM}", s)
    if m:
        a = _num(m.group(1))
        if a is None:
            return None
        if 1 <= a <= PRESENT:
            return _pack(ybp_from_ce(a), ybp_from_ce(a), ybp_from_ce(a), "exact_year")
        # Large bare numbers treated as years ago
        if a > PRESENT:
            return _approx_or_exact(s, a)

    return None


def _approx_or_exact(s: str, y: float) -> dict[str, Any]:
    prec = "approximate" if re.search(r"(?i)~|c\.|ca\.|about|approx", s) else "exact_year"
    return _pack(y, y, y, prec)


def _pack(y: float, lo: float, hi: float, precision: str) -> dict[str, Any]:
    if not math.isfinite(y):
        return None  # type: ignore
    lo = min(lo, hi, y) if math.isfinite(lo) else y
    hi = max(lo, hi, y) if math.isfinite(hi) else y
    return {
        "ybp": float(y),
        "ybp_min": float(min(lo, hi)),
        "ybp_max": float(max(lo, hi)),
        "precision": precision,
    }


def short_name(text: str, max_len: int = 80) -> str:
    s = re.sub(r"\[.*?\]", "", str(text or ""))
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("\xa0", " ")
    s = re.sub(r"\s+", " ", s).strip(" -–—:\t")
    # Prefer the first clause / sentence as the short label.
    s = re.split(r"(?<=\w)([.;] |\s+—\s+|\s+–\s+)", s, maxsplit=1)[0].strip()
    # Drop leading "According to…" boilerplate when a clearer noun phrase follows
    s = re.sub(r"(?i)^according to[^,]+,\s*", "", s).strip()
    if len(s) > max_len:
        cut = s[:max_len].rsplit(" ", 1)[0]
        s = (cut or s[:max_len]).rstrip(" ,;:") + "…"
    return s
