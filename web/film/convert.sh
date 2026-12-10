#!/bin/zsh
# PNG frames from scene.py to the two WebP sets in public/film, plus the manifest the player reads.
# usage: ./convert.sh <png dir>
set -e
OUT=${0:A:h}/../public/film; mkdir -p $OUT/wide $OUT/small
for f in $1/*.png; do b=${f:t:r}
  [[ -f $OUT/wide/$b.webp && $OUT/wide/$b.webp -nt $f ]] || { cwebp -quiet -q ${Q:-40} -m 6 -sharp_yuv $f -o $OUT/wide/$b.webp; cwebp -quiet -q 50 -m 6 -resize 1200 750 $f -o $OUT/small/$b.webp; }
done
node -e '
const fs=require("fs"),d=process.argv[1],n=120,set=(dir,w,h)=>{const bytes=Array.from({length:n},(_,i)=>{const f=`${d}/${dir}/${String(i).padStart(3,"0")}.webp`;return fs.existsSync(f)?fs.statSync(f).size:0});return{dir,ext:"webp",w,h,orient:"landscape",bytes,total:bytes.reduce((a,b)=>a+b)}}
const m={count:n,pad:3,stations:[0,48,74,119],sets:{wide:set("wide",1920,1200),small:set("small",1200,750)}};fs.writeFileSync(`${d}/manifest.json`,JSON.stringify(m));for(const s of Object.values(m.sets))console.log(s.dir,(s.total/1e6).toFixed(2)+" MB",s.bytes.filter(Boolean).length+" frames")' $OUT
