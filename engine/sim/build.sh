#!/bin/bash
# Build the new simulation -> build/sim.wasm, or where OUT= says (web/data/sim.wasm for the game). SRC="a.cpp b.cpp": other sources than all in this folder, to test a part with a stand-in for the rest.
cd "$(dirname "$0")/../.."; set -e; LD=$(ls ~/.rustup/toolchains/stable-*/lib/rustlib/*/bin/rust-lld); O=build/simobj; mkdir -p $O; rm -f $O/*.o; S=engine/sim; node $S/fields.mjs
# strict arithmetic: the same bits everywhere. A fixed 16 MB, so that views into the memory stay valid
for f in ${SRC:-$S/*.cpp}; do clang --target=wasm32 -O3 -flto -std=c++20 -fno-fast-math -ffp-contract=off -msimd128 -fno-exceptions -fno-rtti -fno-threadsafe-statics -fno-builtin-sin -fno-builtin-cos -fno-builtin-exp -mbulk-memory -nostdlib -Wall -Wextra -Wno-parentheses -Wno-unused-function -Wno-unused-parameter -I$S ${FLAGS} -c $f -o $O/$(basename $f .cpp).o & done; for j in $(jobs -p); do wait $j; done
"$LD" -flavor wasm --lto-O3 --no-entry --export-if-defined=__wasm_call_ctors --strip-all -z stack-size=262144 --initial-memory=16777216 --max-memory=16777216 $O/*.o -o ${OUT:-build/sim.wasm}; ls -l ${OUT:-build/sim.wasm}
