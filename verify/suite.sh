#!/bin/bash
# suite.sh <ini> <frames> [pad script]: full comparison of one race, native engine against original. First finds the words that hold rubbish in the original itself
# (by running it three times with different rubbish on its stack), then compares everything else. Results: build/suite/<name>.txt
cd "$(dirname "$0")/.."; n=$(basename $1 .ini); o=build/suite/$n; export INI=$1 FRAMES=$2 EVERY=${EVERY:-20}
export PAD="${3:-700-900 rt=255;900-930 rt=255,x=90;930-1400 rt=255;1400-1500 lt=200;1500-2000 rt=255,x=170;2000-9999 rt=200,x=128;2600-2700 rt=255,x=40;3500-3600 rt=0,lt=255}"
for s in 1 2 3; do [ -n "$KEEP" -a -f $o.junk$s ] || SCRAM=$s JUNK=$o.junk$s nice node verify/parity.mjs > $o.scram$s.txt 2>&1 & done; wait
node -e 'const fs=require("fs"),f=process.argv.slice(2).map(x=>fs.readFileSync(x));for(let i=0;i<f[0].length;i++)f[0][i]|=f[1][i]|f[2][i];fs.writeFileSync(process.argv[1],f[0])' $o.junk $o.junk1 $o.junk2 $o.junk3
JUNK=$o.junk PROG=1000 SHOW=60 nice node verify/parity.mjs > $o.txt 2>&1; echo "$n: $(grep '^compared\|OUT OF\|DIFFER\|STOPPED' $o.txt | tr '\n' ' ')"
