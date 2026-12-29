#!/bin/bash
# Build the unpacker for 7z archives -> web/data/lzma.wasm
cd "$(dirname "$0")/../.."; set -e; LD=$(ls ~/.rustup/toolchains/stable-*/lib/rustlib/*/bin/rust-lld); mkdir -p build/unpack
clang --target=wasm32 -O3 -std=c++20 -fno-exceptions -fno-rtti -mbulk-memory -nostdlib -Wall -Wno-parentheses -c engine/unpack/lzma.cpp -o build/unpack/lzma.o; "$LD" -flavor wasm --no-entry --strip-all -z stack-size=65536 --max-memory=4294967296 build/unpack/lzma.o -o web/data/lzma.wasm; ls -l web/data/lzma.wasm
