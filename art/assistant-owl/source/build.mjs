// Original pixel animation for the construction assistant. Run with Node 22+.
// Local x is relative to the owl's center. y=85 is the resting foot line.
import { deflateSync, crc32 } from 'node:zlib'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
const root = fileURLToPath(new URL('../', import.meta.url))
const N = 96
const palette = [
  '00000000', '261724', '54221a', '942f0b', 'c74708', 'e96208', 'ff8410', 'ffad27', 'ffcf59',
  'f6b467', 'ffda9e', 'fff0cc', 'fff7de', 'ffffff', 'b7640c', 'ee9210', 'ffbe09', 'ffda24', 'fff078', 'fff8ba',
  '0d1d33', '112e46', '1a455f', '266082', '4083a0', '93cee0', 'dbf7fa', 'ed724a', 'ff9c62', '91333a',
  '173c80','205ca4','3187cf','71c7ff','b9e9ff','22273c','48506a','777f95','a2b3c5','d6e4ee',
  '0c524d','03856b','14bb80','83f4a4','8b2436','dc3944','ff6061','ffa897','914520','c07738','e69b4d','f8c974',
  '34295a','5c4db2','9685f6','e0d5ff','ffbd96','8798b3','becee3','f0f5fc','f9fcff'
]
const [clear,ink,brown,rust,deep,flame,orange,tangerine,apricot,honey,biscuit,cream,vanilla,white,ochre,amber,gold,sun,lemon,shine,
  midnight,navy,petrol,blue,teal,sky,ice,coral,peach,mouth,indigo,denim,azure,cyan,frost,coal,iron,slate,silver,mist,
  forest,pine,jade,mint,wine,red,rose,salmon,walnut,wood,oak,sand,plum,violet,lilac,lavender,blush,hatEdge,hatShade,porcelain,snow] = palette.map((_,i)=>i)
let img, ox, oy, dir
const round = Math.round
function at(x,y,paint,side=1) {
  const saved = [ox,oy,dir]
  ox += x*dir; oy += y; dir *= side
  paint()
  ;[ox,oy,dir] = saved
}
function dot(c,x,y) {
  x = round(ox + dir*x); y = round(oy+y)
  if(x < 0 || x >= N || y < 0 || y >= N) throw Error('Out of bounds '+[x,y])
  img[y*N+x]=c
}
function box(c,x,y,w,h) {
  for(let j=0;j<h;j++) for(let i=0;i<w;i++) dot(c,x+i,y+j)
}
function line(c,x,y,u,v) {
  const l = Math.max(1,Math.abs(x-u),Math.abs(y-v))
  for(let i=0;i<=l;i++) dot(c,round(x+(u-x)*i/l),round(y+(v-y)*i/l))
}
function path(c,...p) {
  for(let i=2;i<p.length;i+=2) line(c,p[i-2],p[i-1],p[i],p[i+1])
}
function poly(c,...p) {
  const ys = p.filter((_,i)=>i%2)
  for(let y=Math.min(...ys);y<=Math.max(...ys);y++) {
    let cuts=[]
    for(let i=0;i<p.length;i+=2) {
      const j=(i+2)%p.length, a=p[i+1], b=p[j+1]
      if((a<=y && b>y)||(b<=y && a>y)) cuts.push(p[i]+(y-a)*(p[j]-p[i])/(b-a))
    }
    cuts.sort((a,b)=>a-b)
    for(let i=1;i<cuts.length;i+=2) {
      const a=Math.ceil(cuts[i-1]), b=Math.floor(cuts[i])
      if(a<=b) line(c,a,y,b,y)
    }
  }
  path(c,...p,p[0],p[1])
}
function disk(c,x,y,r) {
  for(let j=-r;j<=r;j++) {
    const w = Math.floor(Math.sqrt((r+.28)**2-j*j))
    line(c,x-w,y+j,x+w,y+j)
  }
}
// The sprite's stepped silhouettes and corner radii are defined one scanline at a time.
function bands(c,y,...spans) {
  for(const [a,b,h=1] of spans){box(c,a,y,b-a+1,h);y+=h}
}
function widths(c,y,...ww) { bands(c,y,...ww.map(w=>[-w,w])) }
function both(paint) { for(const side of [-1,1]) at(0,0,()=>paint(side),side) }
function rect(c,x,y,w,h,r=1) {
  box(c,x+r,y,w-2*r,h);box(c,x,y+r,w,h-2*r)
  if(r>1) box(c,x+1,y+1,w-2,h-2)
}
function spark(x,y,r=3,c=sun,edge=ochre) {
  at(x,y,()=>{
    for(let i=-r;i<=r;i++){
      const w=Math.abs(i)===0?r:Math.abs(i)===1?Math.floor(r/2):0
      line(edge,-w,i,w,i)
    }
    line(c,1-r,0,r-1,0);line(c,0,1-r,0,r-1);dot(white,0,0)
  })
}
function rays(x,y,s=1) {
  at(x,y,()=>{
    path(ochre,0,-2,1,-6,3,-6,2,-2,0,-2);line(sun,1,-3,2,-5)
    poly(ochre,4,-1,7,-4,9,-2,5,1);line(sun,5,-1,7,-3);line(sun,5,0,8,-2)
    poly(ochre,6,3,11,2,11,5,6,4);box(sun,7,3,4,1)
  },s)
}
function feet(o) {
  both(s=>{
    const [dx,dy] = (s===1?o.footR:o.footL) || [0,0]
    at(10+dx,dy,()=>{
      poly(ink,-4,79,3,78,6,81,6,83,5,84,1,84,0,85,-4,85,-5,84,-5,81)
      bands(rust,80,[-3,3],[-4,4],[-4,5],[-4,4],[-3,-1])
      line(ink,1,81,0,84)
      box(flame,2,81,3,2);line(tangerine,2,81,4,81);dot(orange,5,82)
      box(orange,-3,81,3,3);box(tangerine,-3,82,2,2);dot(apricot,-3,82);dot(flame,-4,83)
    })
  })
}
function body() {
  widths(ink,43,17,19,20,21,21,22,22,22,22,22,23,23,23,23,23,23,23,23,23,23,23,23,23,23,23,23,23,23,23,22,22,21,20,19,17,15,13,10,5)
  widths(rust,51,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,20,19,17,15,13,10,5)
  widths(deep,55,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,21,20,19,17,15,13,10,6)
  widths(flame,54,20,20,20,20,20,20,20,20,20,20,20,20,20,20,20,20,19,18,16,13,11,9,5)
  widths(orange,54,17,17,17,17,17,17,17,17,17,17,16,15,14,12,9,7,5,3)
  widths(rust,76,17,15,13,10,6)
  widths(deep,76,15,12,10,5)
  widths(flame,75,8,7,5,3)
  both(()=>{
    for(const y of [62,67]) {path(tangerine,0,y+2,3,y);path(apricot,0,y+1,3,y-1)}
    path(deep,3,72,5,74,7,72);path(flame,1,77,3,75,5,77)
    poly(midnight,4,58,14,55,21,50,23,60,23,72,21,74,16,76,8,77,6,77,5,75,5,74,4,73)
    poly(navy,6,59,14,57,20,53,21,71,19,73,13,75,7,75,6,73)
    poly(petrol,6,60,14,58,19,55,20,69,16,73,8,74,6,72)
    poly(blue,6,61,12,60,18,57,18,64,12,66,6,65)
    poly(gold,7,63,14,62,20,60,20,63,13,65,7,65)
    path(sun,7,63,13,62,18,61)
    poly(ice,7,65,14,64,20,62,20,64,14,66,7,67)
    path(white,7,65,14,64,18,63)
    poly(midnight,9,68,17,67,18,68,18,72,10,74,9,73)
    poly(navy,10,69,17,68,17,71,10,73)
    path(blue,10,69,16,68,17,68);path(petrol,10,70,16,69)
    dot(teal,11,70)
  })
}
function helmet() {
  widths(ink,13,4,5,10,12,13,15,16,17,17,18,18,19,19,20,21,22,22,22,22,22)
  both(()=>{
    bands(ink,33,[18,21],[20,21],[20,20])
    poly(hatEdge,0,15,4,15,5,16,9,16,12,18,15,20,17,23,18,28,0,26)
    poly(hatShade,0,16,8,16,12,18,15,21,17,25,17,27,11,25,3,24)
    poly(porcelain,4,16,8,16,12,18,15,21,16,24,16,25,9,24,5,24)
    path(snow,5,16,8,16,11,18)
  })
  poly(snow,-5,16,-9,17,-12,19,-15,22,-16,25,-10,24,-5,23)
  poly(white,-6,17,-9,17,-13,20,-14,22,-11,22,-7,19)
  path(white,-8,17,-11,19,-12,20,-10,20,-7,18)
  poly(hatEdge,-5,24,-5,17,-4,14,4,14,5,17,5,24)
  bands(hatShade,14,[-3,3,2],[-4,4,8])
  bands(porcelain,14,[-3,2,2],[-3,3,7])
  bands(snow,14,[-3,2],[-3,0,2],[-3,-2,6])
  bands(white,14,[-2,0],[-3,-1,2],[-3,-2,2],[-3,-3,2])
  path(white,-2,15,-2,17)
  widths(deep,30,8,13,16)
  widths(flame,31,7,12)
  widths(orange,32,4)
  both(()=>{
    path(deep,0,32,2,30)
    // Curved ridge and brim
    bands(hatEdge,24,[0,6],[0,12],[0,16],[0,18],[0,20],[0,21],[9,21],[14,21],[17,21],[19,20])
    bands(hatShade,25,[0,6],[0,12],[0,16],[0,18],[0,20],[13,21],[16,21],[19,20])
    bands(porcelain,25,[0,6],[0,12],[0,16],[0,18],[9,20],[15,20],[19,20])
    path(snow,0,25,6,25,7,26,11,26,12,27,15,27,16,28,17,28,18,29,19,29)
    bands(ink,29,[0,8],[9,13],[14,16],[17,18],[19,19])
  })
  path(white,-18,29,-15,27,-12,27,-11,26,-6,26,-5,25,2,25)
  line(white,-9,26,-5,26);line(white,-5,25,-2,25)
}
function eye(s,o) {
  const state = s===-1 && o.wink ? 'happy' : o.eyes
  let x=8+s*(o.look||0), y=46+(o.gaze||0)
  if(Math.abs(o.look)===2) x=9+s*o.look
  if(state==='closed' || state==='happy') {
    const h=state==='closed'?1:-1
    for(const j of [0,1]) at(9,46+j,()=>path(ink,-4,-h,-3,0,-2,h,2,h,3,0,4,-h))
    return
  }
  if(state==='low') {
    bands(ink,46,[x-3,x+3],[x-2,x+2,2],[x-1,x+1]);dot(cream,x-s,47)
    return
  }
  if(state==='wide') {disk(ink,x,y,2);dot(white,x-s,y-1);return}
  if(state==='sad') {
    path(ink,x-3,44,x-1,43,x+1,44,x+2,45)
    bands(ink,46,[x-2,x+2,3],[x-1,x+1]);dot(white,x-s,46);return
  }
  bands(ink,y-3,[x-1,x+1],[x-2,x+2,5],[x-1,x+1])
  line(brown,x-1,y+2,x+1,y+2)
  box(white,x-(s===1?1:0),y-2,2,2)
  dot(honey,x+s,y+1)
}
function beak(open=0) {
  const b=52+open
  poly(ink,-3,48,-2,47,2,47,3,48,3,50,1,b,0,b+1,-1,b,-3,50)
  if(open) {
    poly(mouth,-2,50,2,50,1,b-1,0,b,-1,b-1)
    line(coral,-1,b-1,1,b-1);dot(peach,0,b-1);dot(amber,0,b)
    line(ink,-2,50,2,50)
  }
  bands(rust,48,[-1,1],[-2,2],[-1,1])
  if(!open) bands(flame,49,[-2,2],[-1,1,2],[0,0])
  box(amber,-1,48,3,2);line(gold,-1,49,1,49);dot(lemon,-1,49);dot(tangerine,0,50)
}
function head(o) {
  widths(ink,27,13,16,18,19,20,20,21,21,22,22,22,22,23,23,23,23,23,23,23,23,23,23,23,23,23,22,21,20,18,16,13,9)
  widths(deep,28,14,16,18,18,19,20,20,21,21,21,21,21,21,22,22,22,22,22,22,22,22,22,22,21,20,19,17,15,12,9)
  widths(flame,29,11,16,17,18,19,19,20,20,20,21,21,21,21,21,21,21,21,21,21,21,21,20,19,18,16,14,11,8)
  widths(orange,30,12,15,16,17,18,18,19,19,19,19,20,20,20,20,20,20,20,20,20,20,20,19,18,17,15,13,11,8)
  box(orange,-6,56,13,5)
  both(s=>{
    path(deep,0,34,4,30);path(flame,0,35,5,30);path(flame,0,32,2,30)
    bands(flame,32,[6,12],[4,14],[3,15],[2,16],[1,17],[0,18,2],[0,19,4],[0,19,10],[0,18,2],[0,17,2],[0,16],[0,15],[0,13],[0,10])
    bands(honey,33,[6,12],[4,14],[3,15],[2,16],[1,17],[0,17],[0,18,3],[0,18,10],[0,17,2],[0,16,2],[0,15],[0,13],[0,10])
    bands(biscuit,34,[6,12],[4,14],[3,15],[2,16],[1,17],[0,17,12],[0,17,2],[0,16,2],[0,15],[0,13],[0,10])
    bands(cream,34,[7,11],[5,13],[4,14],[3,15],[2,16],[0,16,2],[0,17,10],[0,16,2],[0,15],[0,14],[0,13],[0,10])
    bands(vanilla,36,[7,12],[5,13],[4,14],[2,15],[1,16,3],[1,16,6],[1,15,2],[1,14],[1,12],[1,10])
    line(blush,11,52,14,52)
    // Rectangular wire frames
    bands(ink,41,[5,13],[4,14],[3,15,8],[4,14],[5,13])
    bands(cream,42,[6,12],[5,13],[4,14,6],[5,13],[6,12])
    box(vanilla,5,43,9,7);box(vanilla,4,45,2,4)
    box(ink,15,43,3,2);dot(ink,18,43);dot(ink,3,42);dot(ink,15,42)
    line(white,5,44,6,43);dot(white,7,43)
    eye(s,o)
  })
  line(ink,-2,44,2,44);dot(ink,2,45);dot(ink,-2,45)
  beak(o.beak);helmet()
}
function restWing() {
  poly(ink,21,51,23,52,27,57,28,60,29,62,29,67,27,70,25,72,23,72,21,70,20,65,20,56)
  poly(rust,22,53,26,58,28,62,28,66,25,71,23,71,21,66,21,56)
  poly(deep,22,54,26,59,27,63,27,67,24,70,22,68,21,64,21,56)
  poly(flame,22,54,25,58,27,62,27,66,26,65,24,68,22,66,21,61,21,56)
  poly(orange,22,55,25,59,26,63,24,62,23,65,21,61,21,56)
  path(tangerine,22,56,24,59,23,60)
}
function owl(o) {
  img=new Uint8Array(N*N); ox=48;oy=0;dir=o.flip?-1:1
  at(o.x||0,o.y||0,()=>{
    feet(o)
    at(o.bx||0,o.bob||0,()=>{
      body()
      both(s=>{
        const wing=s>0?o.right:o.left
        if(!wing) at(0,s*(o.sway||0),restWing)
        else if(wing!=='skip') wing()
      })
      at(o.hx||0,o.hy||0,()=>head(o))
      o.front?.()
    })
    o.fx?.()
  })
  return img
}
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
function chunk(type,data) {
  const b=Buffer.concat([Buffer.from(type),data])
  return Buffer.concat([u32(data.length),b,u32(crc32(b))])
}
const colors=palette.map(c=>Buffer.from(c.slice(0,6),'hex'))
function imageData(pixels,w,h) {
  const raw=Buffer.alloc((w+1)*h)
  for(let y=0;y<h;y++) raw.set(pixels.subarray(w*y,w*y+w),1+y*(w+1))
  return deflateSync(raw,{level:9})
}
function header(w,h) {
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,3,0,0,0])])),
    chunk('PLTE',Buffer.concat(colors)),chunk('tRNS',Buffer.of(0))])
}
const end=chunk('IEND',Buffer.alloc(0))
function png(pixels,w,h) {
  return Buffer.concat([header(w,h),chunk('IDAT',imageData(pixels,w,h)),end])
}
function apng(frames,durationsMs,loop) {
  const parts=[header(N,N),chunk('acTL',Buffer.concat([u32(frames.length),u32(loop?0:1)]))]
  let id=0
  frames.forEach((pixels,i)=>{
    // Source blend replaces the full previous frame, including transparent pixels.
    const delay=Buffer.alloc(6)
    delay.writeUInt16BE(durationsMs[i],0)
    delay.writeUInt16BE(1000,2)
    parts.push(chunk('fcTL',Buffer.concat([u32(id++),u32(N),u32(N),u32(0),u32(0),delay])))
    const data=imageData(pixels,N,N)
    parts.push(i?chunk('fdAT',Buffer.concat([u32(id++),data])):chunk('IDAT',data))
  })
  return Buffer.concat([...parts,end])
}
function tiles(images,cols,scale=1) {
  const w=cols*N*scale,h=Math.ceil(images.length/cols)*N*scale
  const pixels=new Uint8Array(w*h)
  images.forEach((p,i)=>{
    const x=i%cols*N*scale,y=Math.floor(i/cols)*N*scale
    for(let j=0;j<N*scale;j++) for(let k=0;k<N*scale;k++)
      pixels[(y+j)*w+x+k]=p[Math.floor(j/scale)*N+Math.floor(k/scale)]
  })
  return png(pixels,w,h)
}

// Wing joints are resolved before rasterizing, so moving feathers keep a clean edge.
function joint(x,y,angle) {
  let c=Math.cos(Math.PI*angle/180),s=Math.sin(Math.PI*angle/180)
  return (fn,color,...coords)=>{
    let p=[]
    for(let i=0;i<coords.length;i+=2) {
      p.push(x+round(c*coords[i]-s*coords[i+1]),y+round(s*coords[i]+c*coords[i+1]))
    }
    fn(color,...p)
  }
}
function fan(angle,span=0,point=false) {
  if(angle>=74)return restWing()
  const j=joint(21,58,angle), tip=18+span, mid=point?12:tip-1, lo=point?10:tip-4
  j(poly,ink,-1,-5,4,-7,tip-4,-7,tip-1,-6,tip,-4,tip-1,-2,tip-3,-1,mid,0,mid,2,mid-2,4,lo-1,4,lo,6,lo-2,8,6,8,2,7,-1,5)
  j(poly,rust,0,-4,4,-6,tip-4,-6,tip-2,-5,tip-1,-4,tip-3,-2,mid-4,-1,mid-1,1,mid-2,3,lo-3,3,lo-1,5,lo-2,7,5,7,0,5)
  j(poly,flame,0,-4,4,-6,tip-4,-6,tip-2,-5,tip-2,-3,tip-4,-2,mid-5,-2,mid-2,0,mid-1,1,mid-3,2,lo-4,2,lo-1,5,lo-4,6,4,5,0,3)
  j(poly,orange,0,-4,4,-6,tip-4,-6,tip-2,-5,tip-3,-3,mid-5,-2,mid-2,0,mid-4,1,6,1,lo-3,3,7,4,2,2)
  j(path,tangerine,4,-5,tip-4,-5,tip-3,-4);j(path,tangerine,5,-2,mid-5,-1)
  j(path,deep,3,3,6,5,lo-3,6)
}
function listenWing(lift) {
  at(0,lift,()=>{
    poly(ink,20,66,20,54,22,49,23,43,25,41,27,41,30,44,32,49,32,55,29,61,23,65)
    poly(rust,21,64,21,53,23,49,24,43,26,42,29,44,31,49,31,55,28,60)
    poly(flame,22,62,22,55,23,50,24,43,26,42,29,45,31,51,30,55,28,59)
    poly(orange,23,56,24,51,23,48,25,43,27,44,30,49,29,54,26,57,26,54)
    path(tangerine,25,46,26,44,28,47,29,50)
    path(deep,22,50,25,52,26,54);path(rust,21,51,23,52)
  })
}
function chinWing(x,y) {
  at(x,y,()=>{
    poly(ink,23,55,26,59,25,64,22,68,17,70,10,70,4,67,2,63,-1,60,0,57,2,56,2,54,4,53,9,53,14,56,19,57)
    poly(rust,23,57,25,60,24,64,21,67,16,69,9,68,6,66,3,62,0,59,1,57,5,57,3,55,5,54,9,54,14,57,20,58)
    poly(flame,23,57,24,61,22,64,17,67,11,67,7,65,4,62,1,60,1,58,6,58,4,55,8,54,14,57,18,59)
    poly(orange,23,58,21,62,16,64,11,64,7,62,1,59,2,58,8,59,4,55,9,55,14,58,19,59)
    path(tangerine,6,55,9,55,13,58);path(tangerine,3,59,8,60)
    path(deep,2,57,5,57,8,59);path(deep,3,62,7,63,10,65)
  })
}
// A closed grip has a bent elbow behind the tool and overlapping feathers in front.
function forearm(x,y) {
  poly(ink,20,53,24,54,27,58,x+4,y,x+4,y+4,x+1,y+7,23,70,20,67)
  poly(rust,21,55,23,55,26,59,x+3,y,x+3,y+4,x,y+6,23,68,21,66)
  poly(flame,22,56,25,58,x+2,y,x+2,y+3,x-1,y+5,23,65,21,61)
}
function grip(x,y) {
  at(x,y,()=>{
    poly(ink,-4,-3,-1,-6,3,-6,6,-3,6,2,3,5,0,6,-3,5,-4,3,-3,2,-5,0,-5,-2)
    poly(rust,-3,-3,0,-5,3,-5,5,-3,5,2,2,4,0,5,-3,4,-1,2,-4,0,-4,-2)
    poly(flame,-3,-3,0,-5,2,-5,5,-2,4,2,1,4,-2,3,0,2,-4,-1)
    poly(orange,-3,-3,0,-5,2,-5,4,-3,3,0,1,1,-3,-1)
    path(tangerine,-2,-3,1,-4,3,-3);path(deep,-3,-1,0,0);path(deep,-2,2,1,2)
  })
}
function readingWing(y) {
  at(0,y,()=>{
    poly(ink,22,52,26,56,29,62,29,67,26,71,22,73,17,73,15,71,16,69,14,68,14,65,19,61,21,58)
    poly(rust,23,55,26,58,28,62,28,67,25,70,22,72,17,72,16,71,18,69,15,67,15,65,20,61)
    poly(flame,23,55,26,59,28,64,27,67,24,69,20,71,17,71,19,69,16,67,15,65,20,61)
    poly(orange,23,56,26,59,27,64,25,67,22,68,17,67,15,65,21,61)
    path(tangerine,17,65,22,61,23,59);path(deep,16,68,19,69,22,69)
  })
}
function blueprint(y) {
  at(0,y,()=>{
    both(()=>{
      bands(midnight,57,[14,21],[11,22],[0,23,18],[0,22],[0,20],[0,16],[0,10])
      bands(indigo,58,[14,20],[11,21],[0,22,16],[0,21],[0,19],[0,16],[0,10])
      bands(denim,60,[0,10],[0,14,15],[0,13],[0,9])
      for(let k=0;k<=10;k+=5) line(azure,k,61,k,76)
      for(let k=63;k<79;k+=5) path(azure,0,k,7,k,14,k-1)
      path(frost,0,60,8,60,14,59)
      box(midnight,14,58,5,21);box(denim,15,58,5,20);box(azure,17,59,3,18)
      box(cyan,18,61,1,15)
      rect(midnight,14,54,10,8,2);rect(cyan,15,55,8,6,2)
      rect(indigo,16,56,6,4,1);path(frost,15,58,16,59,20,59,21,58,19,57,18,57)
      line(azure,16,62,16,77)
    })
    // Architectural drawing of a tower crane over stacked blocks.
    line(frost,-12,76,12,76);path(frost,6,75,6,66,9,66,9,75)
    path(frost,-3,66,8,62,12,66,-3,66);line(frost,8,62,8,66)
    path(frost,6,67,9,69,6,71,9,73,6,75)
    line(frost,-3,66,-3,68);line(frost,-4,68,-2,68)
    path(frost,-11,75,-11,72,-8,72,-8,69,-4,69,-4,72,0,72,0,75)
    line(frost,-8,72,-4,72);line(frost,-6,72,-6,76)
  })
  both(()=>readingWing(y))
}
function hammer(x,y,angle,hit) {
  forearm(x,y)
  const j=joint(x,y,angle)
  j(poly,ink,-2,7,-3,-17,3,-17,2,7)
  j(poly,ochre,-1,6,-2,-16,2,-16,1,6)
  j(poly,gold,-1,1,-2,-16,1,-16,0,1)
  j(path,lemon,-1,-14,-1,-6)
  j(poly,midnight,-2,6,-2,-3,2,-3,2,6)
  j(poly,blue,-1,6,-1,-3,0,-3,0,6)
  j(poly,ink,-9,-14,-7,-18,-3,-20,3,-20,5,-19,6,-20,9,-20,9,-13,6,-13,5,-14,3,-14,3,-12,-3,-12,-3,-15,-5,-16)
  j(poly,iron,-7,-16,-4,-19,2,-19,5,-18,8,-18,8,-14,5,-15,2,-15,2,-13,-2,-13,-2,-16,-4,-17)
  j(poly,silver,-6,-17,-3,-19,2,-19,2,-15,-2,-15,-2,-17)
  j(path,mist,-5,-18,-2,-19,2,-19)
  j(poly,silver,6,-19,8,-19,8,-15,6,-15);j(path,white,6,-19,8,-19)
  // Keep a continuous one-pixel rim around the head and handle at oblique angles.
  for(let i=0;i<img.length;i++) if([silver,iron,mist,white,gold,lemon,ochre,midnight,blue].includes(img[i]) && i%N>68) {
    for(const d of [-1,1,-N,N]) if(!img[i+d])img[i+d]=ink
  }
  grip(x,y)
  if(hit) {
    path(ochre,32,68,30,64,32,65,34,68);path(sun,32,67,31,65)
    line(amber,37,66,37,64);line(sun,38,66,38,64)
    path(ochre,41,68,43,64,45,64,43,67);line(sun,42,67,44,65)
  }
}
function timber() {
  rect(ink,28,76,18,9);box(walnut,29,77,16,7)
  box(oak,29,77,16,4);line(sand,29,77,44,77)
  path(wood,29,80,34,80,37,79,41,79);line(walnut,32,79,34,79)
  line(wood,36,82,43,82);dot(walnut,42,81)
  box(ink,36,71,3,6);rect(ink,34,69,7,4)
  line(silver,37,71,37,76);line(mist,35,70,39,70);line(slate,35,71,39,71)
}

function laptop(beat) {
  both(s=>at(0,s*beat,()=>{
    poly(ink,21,54,27,60,27,66,23,70,14,69,5,65,4,62,7,60,13,60,17,61)
    poly(rust,21,56,26,60,26,66,23,69,15,68,6,65,5,62,8,61,13,61,18,62)
    poly(flame,21,56,25,60,25,65,22,67,16,67,7,65,5,62,8,61,13,61,18,62)
    poly(orange,21,57,24,60,23,63,18,65,12,64,6,63,8,61,12,61,18,62)
    line(tangerine,8,62,12,62);path(deep,12,62,14,63,14,65)
    path(deep,9,62,10,63,10,65)
  }))
  rect(midnight,-21,64,43,19,2);rect(slate,-20,65,41,17)
  rect(iron,-19,66,39,16);rect(midnight,-24,80,49,5)
  line(silver,-19,65,19,65);line(slate,-18,66,-18,78)
  box(slate,-23,81,47,3);line(mist,-22,81,22,81);line(iron,-22,83,22,83)
  line(iron,-5,81,5,81);line(mint,18,82,19,82)
  both(()=>{path(sun,0,73,4,70);path(gold,0,74,4,71);path(amber,0,76,3,74)})
}
function clipboard(dx,dy,k) {
  rect(ink,-19,55,35,28,2);rect(walnut,-18,56,33,26)
  rect(oak,-17,56,31,25);rect(wood,-16,58,29,22)
  box(cream,-15,58,27,21);box(vanilla,-15,58,27,20)
  rect(ink,-8,54,13,6);rect(iron,-7,55,11,4)
  box(silver,-6,55,9,3);line(white,-5,55,2,55);line(iron,-3,56,-1,56)
  for(let n=0;n<3;n++){
    const y=61+n*6
    box(slate,-13,y,5,5);box(cream,-12,y+1,3,3)
    line(iron,-6,y+1,n===1?4:6,y+1);line(silver,-6,y+3,n===2?2:5,y+3)
    if(n<k) {path(pine,-13,y+2,-11,y+4,-8,y);path(jade,-13,y+1,-11,y+3,-8,y-1)}
  }
  at(0,0,()=>grip(19,68),-1)
  at(dx,dy,()=>{
    forearm(13,63)
    poly(ink,-2,77,0,71,17,54,21,58,4,75)
    poly(sand,0,75,1,71,4,74)
    poly(gold,1,71,17,55,20,58,4,74)
    line(lemon,2,71,17,56);line(amber,4,73,19,58)
    poly(ink,14,56,19,51,21,51,24,54,24,56,19,61)
    poly(rose,17,55,20,52,23,55,20,58)
    line(salmon,18,55,20,53);line(mist,16,56,19,59);line(silver,15,56,19,60)
    grip(14,64)
  })
}
function inspect(x,y) {
  const gx=x+14,gy=y+16
  forearm(gx,gy)
  at(x,y,()=>{
    poly(midnight,4,7,7,4,21,18,17,22)
    poly(blue,6,7,7,6,19,18,17,20)
    line(teal,8,7,18,17);line(silver,9,12,12,9)
    disk(midnight,0,0,12);disk(slate,0,0,11);disk(silver,0,-1,10)
    disk(midnight,0,0,9);disk(sky,0,0,8);disk(ice,0,-1,7)
    disk(ink,-1,0,5);disk(white,-2,-2,1);dot(sky,1,2)
    path(white,1,-7,4,-6,6,-4);line(white,6,-3,6,-2);dot(white,6,1)
    path(white,-9,-5,-7,-8,-5,-9)
  })
  grip(gx,gy)
}
function badge(x,y,kind,shineOn=false) {
  const [edge,c1,c2,c3]=({
    yes:[forest,pine,jade,mint],no:[wine,wine,red,salmon],
    help:[plum,violet,lilac,lavender],wait:[midnight,denim,azure,frost],
    warn:[brown,rust,amber,lemon]
  })[kind]
  at(x,y,()=>{
    if(kind==='warn') {
      poly(ink,-11,6,-2,-10,2,-10,11,6,11,9,-11,9)
      poly(c1,-10,6,-2,-9,2,-9,10,6,10,8,-10,8)
      poly(sun,-9,6,-1,-8,1,-8,9,6,9,7,-9,7)
      path(c3,-8,6,-1,-7,1,-7)
      rect(ink,-1,-3,3,6);rect(ink,-1,4,3,2,0)
      return
    }
    if(kind==='help') {
      poly(ink,-8,4,0,8,-9,13);poly(c1,-7,6,-2,8,-8,11)
    }
    disk(ink,0,0,11);disk(edge,0,0,10);disk(c1,0,0,9)
    disk(c2,0,-1,8);path(c3,-7,-4,-4,-7,-1,-8,2,-8)
    if(kind==='yes') {
      for(const h of [2,0]) poly(h?forest:white,-6,h,-4,h-2,-2,h,4,h-6,6,h-4,-2,h+5)
    } else if(kind==='no'){
      for(const h of [1,0]) both(()=>poly(h?wine:white,-5,h-3,-3,h-5,5,h+3,3,h+5))
    } else if(kind==='help') {
      for(const h of [1,0]) {
        const c=h?plum:white
        bands(c,h-6,[-2,2],[-3,3],[-4,4],[-4,4],[-1,4],[-1,3],[-1,2],[-1,1,2])
        box(c2,-1,h-4,3,2);box(c2,-4,h-2,5,1)
        box(c,-1,h+4,3,2)
      }
    }
    if(shineOn) spark(8,-8)
  })
}
function bulb(x,y,n) {
  at(x,y,()=>{
    if(n>0) {
      both(()=>{
        line(ochre,9,-8,12,-11);line(sun,10,-8,12,-10)
        line(ochre,10,0,13,0);line(sun,10,-1,13,-1)
        if(n>1) {line(ochre,9,7,11,9);line(sun,10,7,12,9)}
      })
      line(ochre,0,-10,0,-13);line(sun,1,-10,1,-13)
    }
    rect(ink,-4,4,9,10,2);box(slate,-3,8,7,4);line(silver,-2,10,3,10)
    disk(ink,0,0,8);disk(amber,0,0,7);disk(n?sun:gold,0,-1,6)
    box(amber,-3,5,7,3);box(sun,-2,4,5,4)
    path(ochre,-4,0,-1,3,-1,7);path(ochre,4,0,1,3,1,7)
    path(shine,-5,-1,-3,-4,0,-5,2,-5);dot(white,-4,-3)
  })
}
function sleepingZ(x,y,r) {
  at(x,y,()=>{
    for(const [c,w] of [[midnight,1],[frost,0]]) {
      for(let i=-w;i<=w;i++){
        line(c,-r-w,-r+i,r+w,-r+i);line(c,-r-w,r+i,r+w,r+i)
        line(c,r+i,-r,-r+i,r)
      }
    }
  })
}
function progressDots(phase) {
  for(let i=0;i<3;i++) {
    const p=(phase-i+8)%8,b=p===1?4:p===0||p===2?2:0
    disk(ink,-41+i*7,28-b,3);disk(b?sun:cream,-41+i*7,28-b,2)
    dot(white,-42+i*7,27-b)
  }
}

// Each cycle has eight samples. Durations are in ms and can vary to hold a pose.
const clips=[]
function action(name,loop,ms,key,makePose) {
  const frames=Array.from({length:8},(_,i)=>{
    try{return owl(makePose(i,(...values)=>values[i]))}
    catch(e){throw new Error(name+' '+i+': '+e.message,{cause:e})}
  })
  const durationsMs=typeof ms==='number'?Array(8).fill(ms):ms
  clips.push({name,loop,durationsMs,key,frames})
}
action('idle',true,[540,200,380,280,170,490,240,400],0,(i,f)=>({
  hy:f(0,0,-1,-1,-1,0,1,0),bob:f(0,-1,-1,-1,0,0,0,0),
  look:f(0,0,0,1,1,1,0,0),sway:f(0,0,0,0,0,1,0,-1)
}))
action('blink',false,[180,60,90,60,170,50,80,80],2,(i,f)=>({
  eyes:f(null,'low','closed','low',null,'closed','low',null),
  hy:f(0,0,1,1,0,1,0,0)
}))
action('wave',false,[110,100,130,150,120,150,110,150],3,(i,f)=>({
  left:()=>fan(f(78,12,-34,-67,-33,-64,-19,74)),
  hx:f(0,0,1,1,1,1,0,0),bob:f(0,0,-1,-1,-1,-1,0,0),
  eyes:i>1&&i<6?'happy':null,beak:f(0,1,2,3,1,2,0,0),
  fx:()=>{if(i===3||i===5)rays(-32,34,-1);if(i===2||i===4)spark(-39,34,3)}
}))
action('listen',true,[160,220,190,280,130,170,130,180],3,(i,f)=>({
  right:'skip',look:1,hx:f(1,2,2,2,2,2,1,1),hy:f(0,-1,-1,0,1,0,0,0),
  eyes:i===4?'low':null,
  front:()=>listenWing(f(1,0,-1,-1,0,-1,0,1)),
  fx:()=>{if(i===2||i===3||i===5)rays(33,i===3?36:38);else if(i===1||i===6)spark(37,37,2)}
}))
action('think',true,[240,240,240,320,200,220,160,180],2,(i,f)=>({
  right:'skip',hx:-1,hy:f(0,-1,-1,0,0,1,0,0),
  look:f(-1,-1,-1,-1,0,1,0,-1),gaze:-1,eyes:i===6?'closed':null,
  front:()=>chinWing(f(1,1,0,0,1,1,1,0),f(1,0,-1,0,1,2,1,1)),fx:()=>progressDots(i)
}))
action('speak',true,[100,100,140,80,110,90,120,120],2,(i,f)=>({
  beak:f(0,2,3,1,0,3,2,1),hy:f(0,-1,-1,0,1,0,0,0),
  right:()=>fan(f(76,64,42,36,48,33,50,66)),hx:f(0,0,0,1,1,1,0,0)
}))
action('nod',false,[120,100,90,160,90,110,120,170],3,(i,f)=>({
  eyes:f(null,null,'low','closed','low',null,'closed',null),
  hy:f(0,-2,0,3,1,-1,2,0),bob:f(0,0,1,1,0,0,1,0)
}))
action('shake',false,[90,80,160,90,120,110,140,160],2,(i,f)=>({
  hx:f(0,-2,-4,0,4,0,-3,0),hy:f(0,0,1,1,0,1,1,0),
  eyes:i>0&&i<7?'closed':null,sway:f(0,1,1,0,-1,0,1,0)
}))
for(const side of ['left','right']) action('point-'+side,true,[130,160,230,120,190,110,130,180],3,(i,f)=>({
  flip:side==='left',look:2,hx:f(1,1,2,2,1,1,2,1),hy:f(0,0,-1,0,0,0,0,0),
  right:()=>fan(f(-5,-7,-9,-9,-6,-8,-8,-5),f(2,3,5,5,2,4,5,3),true),
  fx:()=>{if(i===2||i===3||i===6)spark(41,i===3?38:40,i===3?4:3)}
}))
action('type',true,110,2,(i,f)=>({
  left:'skip',right:'skip',gaze:1,look:f(-1,-1,0,0,1,1,0,-1),hy:f(0,1,1,0,0,1,1,0),
  front:()=>laptop(f(-2,0,2,0,-2,0,2,0))
}))
action('write',true,[130,140,130,130,130,140,200,320],5,(i,f)=>({
  left:'skip',right:'skip',gaze:1,look:f(-1,-1,0,0,1,1,1,0),hy:f(0,1,0,1,0,1,0,-1),
  front:()=>clipboard(f(-3,-2,-1,1,2,3,4,2),f(-1,0,-2,0,-1,0,-2,-3),f(1,1,1,2,2,2,3,3))
}))
action('blueprint',true,[280,200,160,310,120,180,180,230],2,(i,f)=>({
  left:'skip',right:'skip',look:f(-1,-1,0,1,1,1,0,-1),gaze:f(1,1,1,1,0,0,1,1),
  hx:f(-1,-1,0,1,1,0,0,0),hy:f(0,1,1,0,0,-1,-1,0),eyes:i===4?'low':null,
  front:()=>blueprint(f(0,0,1,1,0,-1,-1,0))
}))
action('inspect',true,[140,150,220,130,160,160,200,150],2,(i,f)=>({
  right:'skip',look:f(-1,0,1,1,1,0,-1,-1),gaze:f(0,0,0,1,1,1,1,0),
  hx:f(-1,0,1,1,1,0,-1,-1),hy:f(-1,-1,-1,0,0,0,0,-1),
  front:()=>inspect(f(6,8,11,12,11,8,6,5),f(44,43,44,46,48,49,48,46))
}))
action('hammer',true,[150,130,180,80,60,100,90,150],1,(i,f)=>({
  right:'skip',look:1,gaze:i>=3?1:0,eyes:i===5?'closed':null,
  hx:f(0,0,-1,0,1,1,1,1),hy:f(0,-1,-1,0,1,2,1,0),
  front:()=>hammer(f(24,25,26,23,22,22,22,22),f(55,53,51,54,58,60,57,57),f(32,16,3,38,67,90,71,51),i===5),
  fx:()=>{timber();if(i===6){spark(31,68,2);spark(43,65,2)}}
}))
action('idea',false,[140,120,120,120,140,360,280,130],5,(i,f)=>({
  gaze:i>1&&i<5?-1:0,look:i>1&&i<5?1:0,eyes:f(null,'closed',null,null,'wide','happy','happy',null),
  beak:f(0,0,1,2,2,2,0,0),bob:f(0,0,-1,-2,-1,0,0,0),
  right:()=>fan(f(76,76,39,-18,-32,-34,-23,76),0,true),
  fx:()=>{if(i===1)spark(31,29,3);if(i>1&&i<7)bulb(32,f(0,0,29,24,22,24,25,0),f(0,0,0,1,2,1,2,0))}
}))
action('question',true,[200,180,240,240,160,130,220,220],3,(i,f)=>({
  hx:f(0,1,2,2,2,2,1,0),hy:f(0,-1,-1,0,0,0,1,0),look:1,gaze:-1,
  beak:f(0,0,1,1,0,0,0,0),eyes:i===5?'low':null,
  left:()=>fan(f(55,47,38,34,40,42,50,58)),right:()=>fan(f(56,46,36,32,36,41,48,56)),
  fx:()=>badge(33,f(26,25,24,23,23,24,25,26),'help')
}))
action('alert',true,[130,130,130,120,110,120,130,130],2,(i,f)=>({
  eyes:'wide',beak:f(1,2,3,2,1,2,3,1),hy:f(0,-1,-1,0,0,-1,-1,0),
  right:()=>fan(f(-6,-14,-22,-17,-7,-16,-23,-14),1,true),look:i<4?0:1,
  fx:()=>{badge(33,f(28,25,22,25,28,25,22,26),'warn');if(i===2||i===6)rays(-31,35,-1)}
}))
action('success',false,[110,100,120,130,380,220,130,120],4,(i,f)=>({
  wink:i===4||i===5,eyes:i===3?'happy':null,beak:f(0,0,1,2,1,0,0,0),
  right:()=>fan(f(75,38,-1,-19,-14,-12,16,74)),hy:f(0,1,-1,-2,0,0,0,0),
  fx:()=>{if(i>1&&i<7)badge(32,f(0,0,27,21,24,24,26,0),'yes',i===3||i===4);if(i===4)spark(-34,38,3)}
}))
action('error',false,[90,130,130,190,430,300,160,110],3,(i,f)=>({
  hx:f(0,-2,1,-1,0,0,0,0),hy:f(0,1,0,1,2,2,1,0),eyes:f(null,'closed','closed','sad','sad','sad','low',null),
  fx:()=>{if(i>0&&i<7)badge(f(0,33,31,34,32,32,32,0),f(0,28,23,24,25,25,26,0),'no')}
}))
action('celebrate',false,[100,80,110,150,160,110,90,180],3,(i,f)=>({
  y:f(0,0,-5,-10,-8,-3,0,0),hy:f(0,2,-1,0,0,0,2,0),
  footL:[0,f(0,0,1,2,1,0,0,0)],footR:[0,f(0,0,-1,-2,-1,0,0,0)],
  eyes:i>0&&i<7?'happy':null,beak:f(0,0,2,3,3,1,0,0),
  left:()=>fan(f(78,44,-5,-37,-48,-21,30,78),2),right:()=>fan(f(78,42,-4,-37,-48,-19,31,78),2),
  fx:()=>{if(i>1&&i<7)both(s=>{
    spark(25+i,f(0,0,39,33,24,17,13,0)+(s===1?3:0),i===3||i===4?4:2)
    spark(42-i,f(0,0,75,73,70,67,61,0)+(s===1?-5:0),i===4?4:2,s===1?mint:frost,s===1?pine:denim)
  })}
}))
action('wait',true,[180,180,180,200,190,180,180,200],3,(i,f)=>({
  hx:f(0,0,1,1,1,0,0,0),look:f(-1,0,1,1,1,0,-1,-1),hy:f(0,0,0,1,1,0,0,0),
  footR:[0,f(0,0,-2,0,0,0,-2,0)],eyes:i===5?'closed':null,
  fx:()=>{
    const a=i*Math.PI/4
    disk(midnight,33,26,11);disk(silver,33,26,10);disk(midnight,33,26,9);disk(cream,33,26,8)
    for(let j=0;j<4;j++)dot(ink,33+round(7*Math.sin(j*Math.PI/2)),26-round(7*Math.cos(j*Math.PI/2)))
    path(ink,29,23,33,26,33+round(6*Math.sin(a)),26-round(6*Math.cos(a)))
    disk(red,33,26,1)
  }
}))
action('sleep',true,[300,280,280,300,280,300,290,300],5,(i,f)=>({
  eyes:'closed',hy:f(3,3,2,2,2,3,3,4),bob:f(0,0,-1,-1,-1,0,0,0),
  fx:()=>{for(const n of [i,(i+4)%8])sleepingZ(26+n*2,36-4*n,2+Math.floor(n/3))}
}))
action('wake',false,[280,190,120,160,140,130,130,220],4,(i,f)=>({
  eyes:f('closed','closed','low','closed','happy','low',null,null),hy:f(3,2,1,0,-1,-1,0,0),
  beak:f(0,1,2,3,2,0,0,0),bob:f(0,0,0,-1,-1,0,0,0),
  left:()=>fan(f(78,70,34,-12,-42,-15,38,78)),right:()=>fan(f(78,70,34,-12,-42,-15,38,78)),
  fx:()=>{if(i===0||i===1)sleepingZ(34+i*3,24-i*6,3);if(i===4)both(()=>spark(34,28,3))}
}))
for(const side of ['left','right']) action('walk-'+side,true,120,2,(i,f)=>({
  flip:side==='left',look:1,hx:2,bob:f(0,-1,-2,-1,0,-1,-2,-1),
  footL:[f(0,2,4,2,0,-2,-4,-2),f(0,-1,-2,-1,0,0,0,0)],
  footR:[f(0,2,4,2,0,-2,-4,-2),f(0,0,0,0,0,-1,-2,-1)],
  left:()=>fan(f(76,76,76,76,76,53,44,57)),right:()=>fan(f(76,56,43,54,76,76,76,76)),
  sway:f(0,-1,-2,-1,0,1,2,1)
}))
for(const side of ['left','right']) action('fly-'+side,true,90,2,(i,f)=>({
  flip:side==='left',look:1,hx:2,y:f(-3,-2,-3,-5,-7,-8,-7,-5),
  footL:[1,-2],footR:[-2,-2],
  left:()=>fan(f(-42,-25,0,24,43,18,-8,-30),3),right:()=>fan(f(-42,-25,0,24,43,18,-8,-30),3),
  fx:()=>{const x=f(-40,-41,-42,-36,-35,-37,-38,-39)
    line(teal,x-3,75,x+5,75);line(sky,x,78,x+5,78)}
}))

const atlas=tiles(clips.flatMap(c=>c.frames),8)
const metadata={
  image:'atlas.png',width:N*8,height:N*clips.length,frameWidth:N,frameHeight:N,
  columns:8,rows:clips.length,anchor:{x:48,y:86},animations:{}
}
mkdirSync(join(root,'animated'),{recursive:true})
for(const [row,{name,loop,key,durationsMs,frames}] of clips.entries()) {
  const dir='frames/'+name
  mkdirSync(join(root,dir),{recursive:true})
  const files=frames.map((p,i)=>{
    const file=dir+'/'+String(i).padStart(2,'0')+'.png'
    writeFileSync(join(root,file),png(p,N,N))
    return file
  })
  const animated='animated/'+name+'.png'
  writeFileSync(join(root,animated),apng(frames,durationsMs,loop))
  metadata.animations[name]={row,loop,posterFrame:key,durationsMs,animated,files}
}
const manifest=JSON.stringify(metadata,null,2)
writeFileSync(join(root,'animations.json'),manifest+'\n')
writeFileSync(join(root,'atlas.png'),atlas)
writeFileSync(join(root,'poses.png'),tiles(clips.map(c=>c.frames[c.key]),7,2))

const viewer=readFileSync(join(root,'source/player.html'),'utf8')
  .replace('__MANIFEST__',manifest).replace('__ATLAS__',atlas.toString('base64'))
  .replace('__ICON__',png(clips[0].frames[0],N,N).toString('base64'))
writeFileSync(join(root,'preview.html'),viewer)
