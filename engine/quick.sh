#!/bin/bash
# full rebuild (signatures may change with platform.cpp) and a boot attempt
cd "$(dirname "$0")/.."; node tools/sh4/flow.mjs >/dev/null 2>&1; ALL=1 node tools/sh4/gen.mjs build/gen build/cov_all.bin > /dev/null; engine/build.sh; timeout 120 node engine/node.mjs "$@" 2>&1 | cut -c1-170 | grep -v "w_8c\|js_fatal\|callAddr\|runMain\|Engine.run" | sed 's/(wasm.*//' | tail -${N:-30}
