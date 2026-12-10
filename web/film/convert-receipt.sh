#!/bin/zsh
# PNG frames from receipt.py to WebP with alpha in public/receipt, the still, and the manifest the player reads.
# usage: ./convert-receipt.sh <png dir>
set -e
OUT=${0:A:h}/../public/receipt; mkdir -p $OUT/wide
for f in $1/*.png; do cwebp -quiet -q ${Q:-42} -alpha_q 70 -m 6 -sharp_yuv $f -o $OUT/wide/${f:t:r}.webp; done
cwebp -quiet -q 82 -m 6 $1/103.png -o $OUT/still.webp
node -e '
const fs=require("fs"),d=process.argv[1],bytes=fs.readdirSync(d+"/wide").filter(f=>f.endsWith(".webp")).sort().map(f=>fs.statSync(`${d}/wide/${f}`).size),total=bytes.reduce((a,b)=>a+b)
fs.writeFileSync(d+"/manifest.json",JSON.stringify({count:bytes.length,pad:3,stations:[103],sets:{wide:{dir:"wide",ext:"webp",w:1224,h:1462,orient:"landscape",bytes,total}}}));console.log(bytes.length+" frames",(total/1e6).toFixed(2)+" MB")' $OUT
