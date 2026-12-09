#!/usr/bin/env python3
"""Recompress backgroundArt/*.jpeg for faster mobile loads (in place)."""
from __future__ import annotations

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "backgroundArt"
MAX_EDGE = 1400
QUALITY = 72


def main() -> None:
    files = sorted(ART.glob("*.jpeg")) + sorted(ART.glob("*.jpg"))
    before = 0
    after = 0
    for path in files:
        before += path.stat().st_size
        img = Image.open(path)
        img = img.convert("RGB")
        w, h = img.size
        scale = min(1.0, MAX_EDGE / max(w, h))
        if scale < 1.0:
            img = img.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
        tmp = path.with_suffix(".tmp.jpeg")
        img.save(tmp, format="JPEG", quality=QUALITY, optimize=True, progressive=True)
        tmp.replace(path)
        after += path.stat().st_size
        print(f"{path.name}: {before and path.stat().st_size}")
    print(f"Total {before/1e6:.2f} MB -> {after/1e6:.2f} MB")


if __name__ == "__main__":
    main()
