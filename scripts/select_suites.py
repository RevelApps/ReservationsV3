#!/usr/bin/env python3
"""Selects the CI suites that belong to this PR's build block.

Speed never comes at the cost of correctness: blocks touching capacity,
isolation, auth or import always get the heavy suites, and B26 runs
everything.
"""
import os, re, json

BASE = ["unit"]
PER_BLOCK = {
    "B01": [], "B02": ["unit"],
    "B03": ["migration"], "B04": ["integration", "tenant-isolation"],
    "B05": ["integration", "security"], "B06": ["integration", "security", "tenant-isolation"],
    "B07": ["integration", "security"], "B08": ["integration", "tenant-isolation"],
    "B09": ["integration"], "B10": ["integration"],
    "B11": ["integration"], "B12": ["integration", "concurrency"],
    "B13": ["integration", "concurrency"], "B14": ["integration", "contract"],
    "B15": ["integration", "contract", "concurrency", "security"],
    "B16": ["e2e-smoke"], "B17": ["e2e"],
    "B18": ["integration", "concurrency", "e2e"],
    "B19": ["integration", "concurrency"], "B20": ["integration", "e2e"],
    "B21": ["integration", "contract"],
    "B22": ["integration", "tenant-isolation", "e2e"],
    "B23": ["integration", "security"], "B24": ["integration", "security"],
    "B25": ["integration", "concurrency", "security", "tenant-isolation"],
    "B26": ["full-regression", "security", "performance", "e2e-all"],
}
title = os.environ.get("PR_TITLE", "")
m = re.match(r"^\[(B\d{2})\]", title)
block = m.group(1) if m else None
suites = BASE + PER_BLOCK.get(block, ["integration"]) if block else BASE
print("suites=" + json.dumps(sorted(set(suites))))
