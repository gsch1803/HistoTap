"""Cached HTTP downloads into ./raw/."""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "raw"
RAW.mkdir(parents=True, exist_ok=True)

SESSION = requests.Session()
SESSION.headers.update(
    {
        "User-Agent": "HistoTapTimelineBot/1.0 (research; local pipeline; contact: histotap)",
        "Accept": "*/*",
    }
)


def cache_path(key: str, suffix: str) -> Path:
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:16]
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in key)[:80]
    return RAW / f"{safe}_{digest}{suffix}"


def get_text(url: str, *, params: dict | None = None, sleep_s: float = 0.0) -> str:
    key = url if not params else f"{url}?{json.dumps(params, sort_keys=True)}"
    path = cache_path(key, ".txt")
    if path.exists():
        return path.read_text(encoding="utf-8")
    if sleep_s:
        time.sleep(sleep_s)
    r = SESSION.get(url, params=params, timeout=60)
    r.raise_for_status()
    path.write_text(r.text, encoding="utf-8")
    return r.text


def get_json(url: str, *, params: dict | None = None, sleep_s: float = 0.0):
    key = url if not params else f"{url}?{json.dumps(params, sort_keys=True)}"
    path = cache_path(key, ".json")
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    if sleep_s:
        time.sleep(sleep_s)
    r = SESSION.get(url, params=params, timeout=60)
    r.raise_for_status()
    data = r.json()
    path.write_text(json.dumps(data), encoding="utf-8")
    return data


def get_bytes(url: str, *, params: dict | None = None, suffix: str = ".bin", sleep_s: float = 0.0) -> Path:
    key = url if not params else f"{url}?{json.dumps(params, sort_keys=True)}"
    path = cache_path(key, suffix)
    if path.exists():
        return path
    if sleep_s:
        time.sleep(sleep_s)
    r = SESSION.get(url, params=params, timeout=120)
    r.raise_for_status()
    path.write_bytes(r.content)
    return path
