#!/bin/bash
# Build the simulated motors -> web/data/motor.wasm. The simulator is used as its author wrote it: sections 1 to 6 of firing-order.cpp; only the output rate is that of the game.
cd "$(dirname "$0")/../.."; set -e; LD=$(ls ~/.rustup/toolchains/stable-*/lib/rustlib/*/bin/rust-lld); O=build/motor; mkdir -p $O; S=engine/motor
sed -n '/^\/\/  1\. CONSTANTS/,/^\/\/  7\. AUTO-DRIVER/p' $S/firing-order.cpp | sed 's/RATE = 48000;/RATE = 44100;/' > $O/firing-order.inc; grep -q 'RATE = 44100' $O/firing-order.inc
make() { clang --target=wasm32 -O3 -std=c++20 -ffast-math -msimd128 -fno-exceptions -fno-rtti -fno-threadsafe-statics -mbulk-memory -nostdlib -Wall -Wno-parentheses -Wno-unused-function -Wno-bitwise-op-parentheses -I$1 -I$O -c $S/motor.cpp -o $O/motor.o; "$LD" -flavor wasm --no-entry --export=__wasm_call_ctors --strip-all -z stack-size=262144 --max-memory=268435456 $O/motor.o -o $2; }
# first with an empty table of loudness levels, to measure them; then with that table
mkdir -p $O/empty; [ "$1" = quick ] || { make $S $O/bare.wasm; node $S/levels.mjs $O/bare.wasm > $O/levels.h; mv $O/levels.h $S/levels.h; }
make $S web/data/motor.wasm; ls -l web/data/motor.wasm
