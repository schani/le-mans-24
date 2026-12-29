#!/bin/bash
# quick rebuild after changing engine/platform.cpp
cd "$(dirname "$0")/.."; ALL=1 node tools/sh4/gen.mjs build/gen build/cov_all.bin > /dev/null; engine/build.sh
