#!/bin/bash
# Build the differential-test module: generated code + interpreter -> build/verify.wasm
cd "$(dirname "$0")/.."; set -e
LD=$(ls ~/.rustup/toolchains/stable-*/lib/rustlib/*/bin/rust-lld); G=build/gen; O=build/obj; mkdir -p $O
CF="--target=wasm32 -O1 -std=c++20 -ffp-contract=off -fwrapv -fno-strict-aliasing -fno-exceptions -fno-rtti -fno-builtin -mbulk-memory -msimd128 -nostdlib -DCHECKED -Wno-everything -ferror-limit=200 -DFUEL $CFX"
if [ -n "$TRACE" ]; then mkdir -p build/gent build/objt; O=build/objt; WOUT=build/trace.wasm; for f in $G/part*.cpp; do sed -E 's/^(\w+ (fn)_([0-9a-f]{8})\(.*\) \{)$/\1 trc(0x\3);/; s/#include "all.h"/#include "..\/gen\/all.h"\nextern "C" void trc(u32 a);/' $f > build/gent/$(basename $f); done; sed -E 's/^(\w+ fn_([0-9a-f]{8})\([^)]*\) \{)/\1 trc(0x\2);/; s/#include "..\/build\/gen\/all.h"/#include "..\/gen\/all.h"\nextern "C" void trc(u32 a);/' verify/manual.cpp > build/gent/manual.cpp; sed -E 's/^(\w+ fn_([0-9a-f]{8})\([^)]*\) \{)/\1 trc(0x\2);/; s/#include "..\/build\/gen\/all.h"/#include "..\/gen\/all.h"\nextern "C" void trc(u32 a);/' engine/platform.cpp > build/gent/platform.cpp; P=build/gent; fi
rm -f $O/*.o; ls ${P:-$G}/part*.cpp $G/table.cpp build/arm/driver.cpp verify/interp.cpp ${P:-verify}/manual.cpp | nice xargs -P 6 -I{} sh -c 'clang '"$CF"' -c {} -o '"$O"'/$(basename {} .cpp).o 2> '"$O"'/$(basename {} .cpp).err || echo FAIL {}'
clang $CF -DLIVE -c ${P:-engine}/platform.cpp -o $O/platform.o; clang $CF -DLIVE -c engine/sound.cpp -o $O/sound.o
$LD -flavor wasm --no-entry --export-all --export=__stack_pointer --import-memory --initial-memory=268435456 --max-memory=268435456 -z stack-size=4194304  --allow-undefined -o ${WOUT:-build/verify.wasm} $O/*.o
