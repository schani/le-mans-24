#!/bin/bash
# Build the picture enlarger -> web/data/enlarge.wasm (with fused multiply-add, for browsers that know "relaxed SIMD") and enlarge-plain.wasm
cd "$(dirname "$0")/../.."; set -e; LD=$(ls ~/.rustup/toolchains/stable-*/lib/rustlib/*/bin/rust-lld); mkdir -p build/enlarge
for v in "enlarge -mrelaxed-simd -DRELAXED" "enlarge-plain"; do set -- $v; n=$1; shift; clang --target=wasm32 -O3 -std=c++20 -ffast-math -fno-exceptions -fno-rtti -mbulk-memory -msimd128 "$@" -nostdlib -Wall -c engine/enlarge/enlarge.cpp -o build/enlarge/$n.o; "$LD" -flavor wasm --no-entry --strip-all -z stack-size=262144 build/enlarge/$n.o -o web/data/$n.wasm; ls -l web/data/$n.wasm; done
