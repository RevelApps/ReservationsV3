#!/usr/bin/env bash
# Rebuilds the reference demo from the handed-over round-13 prototype (handover-001).
#
#   proto/guestit-reservations-round13.html   the prototype with FEAT-003 to FEAT-009 built in
#   site/                                     the Netlify site: sign-in page + the demo behind its gate
#
# Usage:  ./build.sh
#         BASE=/path/to/guestit-reservations-round13.html ./build.sh   (another copy of the handed-over prototype)
# Needs:  python3 (standard library only)
set -euo pipefail
cd "$(dirname "$0")"

BASE="${BASE:-../repository/prototype/guestit-reservations-round13.html}"
[ -f "$BASE" ] || { echo "Handed-over prototype not found: $BASE" >&2; exit 1; }

mkdir -p scratch
python3 patch_proto.py  "$BASE"             scratch/step1.html   # FEAT-003..006, demo fixes DEF-002..004
python3 patch_bx.py     scratch/step1.html  scratch/step2.html   # FEAT-007 v1.1 (src/experiences.*)
python3 patch_pos.py    scratch/step2.html  scratch/step3.html   # FEAT-008 (src/pos.*)
python3 patch_google.py scratch/step3.html  proto/guestit-reservations-round13.html   # FEAT-009 (src/google.*)
python3 build_netlify.py                                           # site/ (door/, vendor/guestit-login, src/poort.js)

echo
echo "sha256 of the results (compare with reference-demo/README.md):"
if command -v sha256sum >/dev/null; then sha256sum proto/guestit-reservations-round13.html site/*
else shasum -a 256 proto/guestit-reservations-round13.html site/*; fi
