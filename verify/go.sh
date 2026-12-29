#!/bin/bash
# regenerate, build the verification module, run it and show a summary. NG=1: no regeneration
cd "$(dirname "$0")/.."; [ -n "$NG" ] || { [ -n "$FLOW" ] && node tools/sh4/flow.mjs > /dev/null 2>&1; NOFLOW=1 build/regen.sh | grep -v unsupported; }
timeout ${TO:-1500} node verify/live.mjs > ${OUT:-/tmp/live.txt} 2>&1; grep -m1 vblanks ${OUT:-/tmp/live.txt}; cut -c1-${W:-220} ${OUT:-/tmp/live.txt} | grep -v "^vblanks" | head -${L:-100}
