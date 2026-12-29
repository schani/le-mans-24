#!/bin/bash
# analyze -> signatures -> generate -> compile   (NOFLOW=1 keeps the cached analysis and signatures)
cd "$(dirname "$0")/.."; export ALL=${ALL-1}; if [ -z "$NOFLOW" ]; then node tools/sh4/analyze.mjs | head -2; node tools/sh4/flow.mjs >/dev/null 2>&1; fi; node tools/sh4/gen.mjs build/gen ${COV:-build/cov_all.bin} | cut -c1-120; verify/build.sh; grep -h "error:" build/obj/*.err | sed 's/.*error: //; s/fn_[0-9a-f]*/FN/g' | sort | uniq -c | sort -rn | head -30
! grep -q 'error:' build/obj/*.err
