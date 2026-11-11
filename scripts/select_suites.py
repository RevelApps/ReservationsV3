#!/usr/bin/env python3
"""Selects the CI suites that belong to this PR's build block.

Speed never comes at the cost of correctness: blocks touching capacity,
isolation, sign-in, files, integrations or import always get the heavy suites,
and block B26 runs everything. Suite names match the npm scripts defined in
block B01 (`npm run test:<suite>`).
"""
import os, re, json

BASE = ["unit"]
PER_BLOCK = {
    # Phase 1
    "B01": [], "B02": [],
    "B03": ["migration", "integration"],
    "B04": ["integration", "tenant-isolation", "security"],
    "B05": ["integration", "security"],
    "B06": ["integration", "security", "tenant-isolation"],
    "B07": ["integration", "security", "migration"],
    "B16": ["e2e"],
    # Phase 2
    "B08": ["integration", "tenant-isolation"],
    "B09": ["integration"], "B10": ["integration"], "B11": ["integration"],
    "B12": ["integration", "concurrency"],
    "B13": ["integration", "concurrency", "security"],
    "B14": ["integration", "contract"],
    "B15": ["integration", "contract", "concurrency", "security"],
    # Phase 3
    "B17": ["e2e", "contract"],
    "B18": ["integration", "concurrency", "e2e"],
    "B22": ["integration", "tenant-isolation", "e2e"],
    "B37": ["contract", "security", "e2e"],
    "B29": ["integration", "e2e"],
    "B27": ["integration", "security", "e2e"],
    "B28": ["integration", "security", "tenant-isolation", "e2e"],
    # Phase 4
    "B19": ["integration", "concurrency"],
    "B20": ["integration", "e2e"],
    "B21": ["integration", "contract"],
    "B30": ["integration", "security", "tenant-isolation", "e2e"],
    "B31": ["integration", "e2e"],
    "B32": ["integration", "concurrency", "e2e"],
    "B33": ["integration", "e2e"],
    # Phase 5
    "B34": ["integration", "security", "tenant-isolation"],
    "B35": ["integration", "security", "tenant-isolation", "concurrency"],
    "B36": ["integration", "security"],
    "B23": ["integration", "security"],
    "B24": ["integration", "security"],
    "B25": ["integration", "concurrency", "security", "tenant-isolation"],
    # Phase 6
    "B26": ["integration", "contract", "concurrency", "security",
            "tenant-isolation", "migration", "e2e", "performance"],
}

title = os.environ.get("PR_TITLE", "")
m = re.match(r"^\[(B\d{2})\]", title)
block = m.group(1) if m else None
suites = BASE + PER_BLOCK.get(block, ["integration"]) if block else BASE
print("suites=" + json.dumps(sorted(set(suites))))
