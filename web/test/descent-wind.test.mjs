import {test} from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {lakeWind} from '../examples/descent/lake-wind.js';
import {createLake,windWarp} from '../examples/descent/wake-surface.js';

test('wind gradients keep their strength without a lattice of quiet rows and columns',t=>{
  const map=lakeWind();
  t.after(()=>map.dispose());
  const {data,width:n}=map.image;
  for(let axis=0;axis<2;axis++){
    // The old smoothed value field produced lines of almost flat slopes
    // wherever a row or column of texels coincided with its grid knots.
    const energy=new Float64Array(n);
    for(let i=0;i<n*n;i++){
      const d=data[4*i+axis]-128;
      energy[axis?Math.floor(i/n):i%n]+=d*d/n;
    }
    const rms=Math.sqrt(energy.reduce((a,b)=>a+b)/n);
    ok(rms>29&&rms<34,'mean slope amplitude '+rms);
    ok(Math.max(...energy)/Math.min(...energy)<4,'striped wave energy');
  }
  equal(map.mipmaps.length,1+Math.log2(n));
  for(const [i,mip] of map.mipmaps.entries()){
    equal(mip.width,n>>i);
    equal(mip.data.length,4*mip.width*mip.width);
  }
  deepEqual([...map.mipmaps.at(-1).data.slice(0,2)],[128,128]);
});

test('changing regional wind phases keeps the biome field and revisiting reproduces the waves',t=>{
  const maps=[721,-37,721].map(seed=>lakeWind(seed));
  t.after(()=>maps.forEach(m=>m.dispose()));
  const [a,b,c]=maps.map(m=>m.image.data);
  deepEqual(a,c);
  let varied=0;
  for(let i=0;i<a.length;i+=4){
    equal(a[i+2],b[i+2]);
    equal(a[i+3],b[i+3]);
    if(Math.abs(a[i]-b[i])>4)varied++;
  }
  ok(varied>.8*(a.length/4));
});

// CPU reference in tile units before the per-band slope gain. Sample
// the actual signed mip at texel centres, including across wrap edges.
function windCorrelation({data,width:n},dx,dy){
  const {along:a,across:b,amplitude,second}=windWarp;
  const {along:c,across:d}=second;
  const bend=t=>{
    const v=2*Math.abs(2*(t-Math.floor(t))-1)-1;
    return v*(1.5-.5*v*v);
  };
  function sample(x,y){
    const u=n*(x+amplitude*bend(a*x+b*y+.147)+second.amplitude*bend(c*x+d*y+.287))-.5;
    const v=n*(y+amplitude*bend(a*y-b*x+.287)+second.amplitude*bend(c*y-d*x+.147))-.5;
    const i=Math.floor(u),j=Math.floor(v),fx=u-i,fy=v-j;
    const texel=(x,y,k)=>data[4*((x&(n-1))+n*(y&(n-1)))+k]-128;
    const row=(y,k)=>(1-fx)*texel(i,y,k)+fx*texel(i+1,y,k);
    return [0,1].map(k=>(1-fy)*row(j,k)+fy*row(j+1,k));
  }
  let aa=0,bb=0,ab=0;
  for(let i=0;i<8192;i++){
    // Cover several periods without locking to a row of texture knots.
    const x=11*((i*.7548776662)%1)-4,y=11*((i*.569840291)%1)-4;
    const s=sample(x,y),t=sample(x+dx,y+dy);
    for(let k=0;k<2;k++){
      aa+=s[k]*s[k];
      bb+=t[k]*t[k];
      ab+=s[k]*t[k];
    }
  }
  return ab/Math.sqrt(aa*bb);
}

test('moving wind charts stay locally coherent without repeating the slope tile at different mip levels',t=>{
  const map=lakeWind();
  t.after(()=>map.dispose());
  const {along,across,amplitude,second}=windWarp;
  // The maximum derivative is 6 on both cubic half-cycles. A bound
  // smaller than one keeps the chart invertible at every wind phase.
  ok(6*(amplitude*Math.hypot(along,across)+second.amplitude*Math.hypot(second.along,second.across))<1);
  for(const mip of map.mipmaps.slice(0,6)){
    ok(windCorrelation(mip,.05/mip.width,0)>.98,'sub-texel continuity');
    for(const [x,y] of [[1,0],[0,1],[1,1],[2,0],[0,2],[1,2],[-2,1],[3,0],[0,3],[1,6],[10,-6]]){
      const r=windCorrelation(mip,x,y);
      ok(Math.abs(r)<.35,`wind tile repeated at ${x},${y} in mip ${mip.width}: ${r}`);
    }
  }
});

test('the free surface breaks the old alignment of all three wind crests',()=>{
  const lake=createLake({sample:()=>({wave:0,slopeX:0,slopeZ:0})});
  // These offsets advanced the old plane waves by almost integer
  // numbers of cycles, producing near-identical heights and normals.
  for(const [dx,dz] of [[-27.6533,-1.5191],[3.854,17.4697],[-31.507,-18.988]]){
    let aa=0,bb=0,ab=0,ss=0,tt=0,st=0;
    for(let i=0;i<4096;i++){
      const x=140*((i*.7548776662)%1)-70,z=140*((i*.569840291)%1)-70;
      lake.time=i/60;
      const a=lake.sample(x,z),b=lake.sample(x+dx,z+dz);
      aa+=a.wave*a.wave;
      bb+=b.wave*b.wave;
      ab+=a.wave*b.wave;
      ss+=a.slopeX*a.slopeX+a.slopeZ*a.slopeZ;
      tt+=b.slopeX*b.slopeX+b.slopeZ*b.slopeZ;
      st+=a.slopeX*b.slopeX+a.slopeZ*b.slopeZ;
    }
    ok(Math.abs(ab/Math.sqrt(aa*bb))<.5,'same heights');
    ok(Math.abs(st/Math.sqrt(ss*tt))<.3,'same reflection angles');
  }
});

// Independent projection onto a longitudinal Fourier mode. Sample texel
// centres so the reported phase refers to the same location at each LOD.
function slopeMode({data,width:n},a,b){
  const k=Math.hypot(a,b);
  let re=0,im=0;
  for(let j=0,i=0;j<n;j++)for(let x=0;x<n;x++,i+=4){
    const phase=2*Math.PI*((x+.5)*a+(j+.5)*b)/n;
    const slope=(a*(data[i]-128)+b*(data[i+1]-128))/k;
    re+=slope*Math.cos(phase);
    im-=slope*Math.sin(phase);
  }
  return [re/(n*n),im/(n*n)];
}

test('long wind slopes retain phase through the zoom and short waves do not fold into the last mip',t=>{
  for(const seed of [0,721,-37]){
    const map=lakeWind(seed);
    t.after(()=>map.dispose());
    const [x,y]=slopeMode(map.image,3,2);
    for(const mip of map.mipmaps){
      if(mip.width<8){
        ok(mip.data.every((v,i)=>i%4>=2||v===128));
        continue;
      }
      const [u,v]=slopeMode(mip,3,2);
      ok(Math.abs(Math.atan2(x*v-y*u,x*u+y*v))<.035,'moving phase in mip '+mip.width);
      ok(Math.hypot(u,v)>.6*Math.hypot(x,y),'missing long wave in mip '+mip.width);
    }
    // Parseval: only the ten oblique pairs fit the 8x8 level. Anything
    // else, including Nyquist stripes, must fit in the rounding noise.
    const last=map.mipmaps.find(m=>m.width===8);
    let total=0,resolved=0;
    for(let i=0;i<last.data.length;i+=4)
      total+=((last.data[i]-128)**2+(last.data[i+1]-128)**2)/64;
    for(let a=-3;a<=3;a++)for(let b=-3;b<=3;b++){
      if(a*b!==0&&Math.max(Math.abs(a),Math.abs(b))===3)
        resolved+=Math.hypot(...slopeMode(last,a,b))**2;
    }
    ok(resolved>.994*total,'aliased energy for region '+seed);
  }
});
