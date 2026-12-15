#!/usr/bin/env python3
"""Repo-root shim → timeline_pipeline/rank_events.py"""
from __future__ import annotations

import runpy
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "timeline_pipeline" / "rank_events.py"
sys.argv[0] = str(SCRIPT)
runpy.run_path(str(SCRIPT), run_name="__main__")
