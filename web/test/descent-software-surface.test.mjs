import {test} from 'node:test';
import {ok,equal,deepEqual,notDeepEqual} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {worldFrame} from '../examples/descent/world.js';
import {weatherField,cloudDetail,opticalDensity} from '../examples/descent/weather.js';
import {projectSurface} from '../examples/descent/software-surface.js';
import {softwareRenderer} from '../examples/descent/software-renderer.js';
import {orbitHeight} from '../examples/descent/site.js';

const view={width:64,height:44,focal:85,basis:worldFrame().basis,time:0,floor:13200};

test('packed weather and optical fields keep their deterministic CPU/GPU reference bytes',()=>{
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  equal(digest(weatherField().image.data),'377d220dc16fb71bc25803239ec4b55750f5cc3f5643c23260f6dd56a07ecae0');
  equal(digest(opticalDensity()),'1b9e5467a493083da5c58f71b245d496b8dcb32a9c6408e020239d1e4f6d2b57');
});

test('packed optical slopes point outwards on all axes, including across the three wraps',()=>{
  const {width:n,data}=cloudDetail().image,red=opticalDensity();
  equal(data.length,4*red.length);
  for(let i=0;i<red.length;i++)equal(data[4*i],red[i]);
  for(const [axis,s] of [1,n,n*n].entries()){
    for(let i=0;i<red.length;i++){
      const u=Math.floor(i/s)%n;
      const left=i+((u+n-2)%n-u)*s,right=i+((u+2)%n-u)*s;
      equal(data[4*i+1+axis],Math.max(0,Math.min(255,128+red[left]-red[right])));
    }
  }
});

test('the optical volume keeps fine contrast without parallel planes of concentrated gradients',()=>{
  const data=opticalDensity(),n=Math.round(Math.cbrt(data.length));
  for(const stride of [1,n,n*n]){
    // Include the wrapped edge. A discontinuity there also draws a grid.
    const energy=new Float64Array(n);
    for(let i=0;i<data.length;i++){
      const u=Math.floor(i/stride)%n;
      const j=i+(u===n-1?1-n:1)*stride;
      energy[u]+=(data[j]-data[i])**2;
    }
    const average=energy.reduce((a,b)=>a+b)/n;
    const variation=Math.sqrt(energy.reduce((a,b)=>a+(1-b/average)**2,0)/n);
    ok(Math.sqrt(average)/n>9,'Lost optical texture');
    ok(variation<.16,'Directional energy concentrated on grid planes: '+variation);
  }
});

test('the atmospheric limb ends in empty space, with continuous rays across tiles',()=>{
  const quadrants=[0,1,2,3].map(id=>projectSurface({...view,floor:orbitHeight},id));
  for(const [id,{depths,rays}] of quadrants.entries()){
    ok(Math.abs(depths[0]-orbitHeight)<5000);
    equal(depths.at(-1),-1);
    equal(Math.sign(rays[0]),id&1?1:-1);
    equal(Math.sign(rays[2]),id&2?1:-1);
    for(let i=0;i<rays.length;i+=3)ok(Math.abs(Math.hypot(rays[i],rays[i+1],rays[i+2])-1)<1e-6);
  }
  equal(quadrants[0].rays[0],-quadrants[1].rays[0]);
  equal(quadrants[0].rays[2],-quadrants[2].rays[2]);
});

test('perspective terrain covers every pixel of the lake, mountains, date line and poles',()=>{
  for(const [lat,lon] of [[0,0],[-49,-20.5],[30,180],[90,0],[-90,0]]){
    const basis=worldFrame(lat,lon).basis;
    for(const floor of [5200,12500,74000])for(let id=0;id<4;id++){
      const {depths,rgb}=projectSurface({...view,floor,basis},id);
      ok(depths.every(d=>Number.isFinite(d)&&d>0));
      ok(rgb.every(n=>n>0));
    }
  }
});

test('weather, orbit, cloud traversal and return are independent of frame and buffer reuse',()=>{
  const render=softwareRenderer();
  const first=render(view,2);
  const bytes=new Uint8Array(first.slice(0));
  const later=render({...view,time:225},2,first);
  equal(later,first);
  notDeepEqual(new Uint8Array(later),bytes);
  const valley={...view,floor:1750};
  const calm=new Uint8Array(render(valley,2));
  deepEqual(new Uint8Array(render({...valley,time:225},2)),calm);
  const away=render({...view,width:40,height:32,basis:worldFrame(-41,138).basis},2,later);
  equal(away.byteLength,40*32*4);
  const back=new Uint8Array(render(view,2,away));
  deepEqual(back,bytes);
  ok(back.every((n,i)=>i%4!==3||n===255));
});

test('subpixel orbital motion does not reclassify entire pixels at snow and coast boundaries',()=>{
  const width=244,height=156,focal=306,reference=743;
  for(const lat of [0,30,74]){
    const [a,b,c]=[-.025,0,.025].map(lon=>projectSurface({
      width,height,focal,reference,floor:orbitHeight,basis:worldFrame(lat,lon).basis,
    },1));
    let total=0,visible=0,peak=0;
    for(let i=0;i<width*height;i++){
      if(a.depths[i]<0)continue;
      const j=i*3+1;
      const delta=a.rgb[j]+c.rgb[j]-2*b.rgb[j];
      peak=Math.max(peak,Math.abs(delta));
      total+=delta*delta;
      visible++;
    }
    ok(visible>7500);
    ok(peak<=20&&Math.sqrt(total/visible)<1.1,'High contrast flash at '+lat+'°');
  }
});

test('the filtered polar caps close at both poles and the date line',async()=>{
  const {planetarySampler,bakePlanet}=await import('../examples/descent/software-planet.js');
  const sample=planetarySampler(bakePlanet(64));
  function coverage(lat,lon,m){
    const out=[0,0];
    sample(...worldFrame(lat,lon).basis.slice(3,6),m,out);
    return out;
  }
  for(const m of [1,800000,5000000])for(const lat of [-90,-45,25,90]){
    const [a,b]=coverage(lat,180,m);
    const [c,d]=coverage(lat,Math.abs(lat)===90?9:-180,m);
    ok(Math.abs(a-c)+Math.abs(b-d)<1e-10);
    ok(a>=b&&b>=0&&a<1.00001);
  }
});
