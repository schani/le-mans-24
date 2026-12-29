#!/bin/bash
# all.sh <steps> <name>...: drives each configuration with the engine and compares it with the original
cd "$(dirname "$0")/.."; n=$1; shift; mkdir -p verify/pads build/cross
for c in "$@"; do export EXTRA="100-103 buttons=512;160-170 buttons=1024;200-203 buttons=512;300-303 buttons=512;400-403 buttons=512;500-540 buttons=2;600-603 buttons=4;650-653 buttons=2;700-703 buttons=1;800-803 buttons=16;850-853 buttons=32;900-903 buttons=64;950-953 buttons=128;1000-1003 buttons=512;1200-1290 lt=255,rt=0;1500-1530 x=0"
  [ -n "$KEEPPADS" -a -f verify/pads/$c.txt ] || nice node verify/drive.mjs verify/ini/$c.ini $n verify/pads/$c.txt > build/cross/$c.drive.txt 2>&1; tail -2 build/cross/$c.drive.txt; l=$(tail -1 verify/pads/$c.txt | sed 's/^[0-9]*-\([0-9]*\) .*/\1/'); l=$((l - 1)); s=2; for k in 500 1000 2000 3000 4000 6000 8000; do [ $k -lt $l ] && s=$s,$k; done
  PAD=@verify/pads/$c.txt NAME=$c SHOW=40 nice node verify/cross.mjs verify/ini/$c.ini $s,$l > /dev/null 2>&1; echo "$c: $(tail -1 build/cross/$c.txt)"; done
