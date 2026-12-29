#!/bin/bash
# rebuild only the native code (no regeneration) and try to boot
cd "$(dirname "$0")/.."; [ -n "$NB" ] || engine/build.sh; timeout ${TO:-120} node engine/node.mjs "$@" 2>&1 | cut -c1-170 | grep -v "w_8c\|js_fatal\|callAddr\|runMain\|Engine.run" | sed 's/(wasm.*//' | tail -${N:-30}
