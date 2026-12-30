import {test} from 'node:test';
import {ok,equal,deepEqual,throws} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {createLake} from '../examples/descent/wake-surface.js';
import {openOcean,oceanSpectrum} from '../src/ocean.js';
import {oceanGrid} from '../examples/descent/ocean-grid.js';
import {createOcean,oceanGeometry} from '../examples/descent/ocean-surface.js';
import {groundRenderer} from '../examples/descent/software-ground.js';
import {createSoftwareBiome} from '../examples/descent/software-biome.js';
import {lunarSky} from '../src/lunar-sky.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createSwimmer} from '../examples/descent/swimmer.js';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createRunoff} from '../examples/descent/runoff.js';

test('a large fetch is required, even above deep water',()=>{
  equal(openOcean(worldFrame()),false);
  equal(openOcean({height:(x,z)=>Math.hypot(x,z)<1300?-300:-2}),false);
  equal(openOcean({height:()=>-18}),false);
  equal(openOcean(worldFrame(-50,-45)),true);
  equal(openOcean(worldFrame(-50,-75)),true);
  throws(()=>oceanSpectrum('lake'),RangeError);
});

for(const mode of ['calm','swell','storm']){
  test(mode+' has the intended significant wave height, dispersion and zero mean',()=>{
    const s=oceanSpectrum(mode),n=18000;
    let sum=0,power=0,caps=0;
    for(let i=0;i<n;i++){
      const {wave,compression}=s.sample(0,0,i*.27);
      sum+=wave;
      power+=wave*wave;
      if(compression>.094)caps++;
    }
    ok(Math.abs(sum/n)<s.height*.002);
    ok(Math.abs(4*Math.sqrt(power/n)/s.height-1)<.01);
    ok(Math.abs(s.params[2]**2-9.81*s.params[1])<1e-12);
    if(mode==='storm')ok(caps/n>.10&&caps/n<.34);
    if(mode==='calm')equal(caps,0);
    const unresolved=s.sample(1,2,3,undefined,500);
    equal(unresolved.wave,0);
    equal(unresolved.slopeX,0);
    equal(unresolved.slopeZ,0);
  });

  test(mode+' heave, gradients and orbital velocities superpose on the local wake',()=>{
    const field=oceanSpectrum(mode),eps=.00001;
    const wake={wave:.017,slopeX:.031,slopeZ:-.012,vertical:-.04,currentX:.06,currentZ:.12};
    const surface=createLake({sample:()=>({...wake})},field);
    for(let t=0;t<45;t+=.67){
      const x=Math.sin(t)*3,z=-t*1.1;
      const at=(x,z,t)=>field.sample(x,z,t).wave;
      const s=field.sample(x,z,t);
      ok(Math.abs((at(x+eps,z,t)-at(x-eps,z,t))/(2*eps)-s.slopeX)<1e-7);
      ok(Math.abs((at(x,z+eps,t)-at(x,z-eps,t))/(2*eps)-s.slopeZ)<1e-7);
      ok(Math.abs((at(x,z,t+eps)-at(x,z,t-eps))/(2*eps)-s.vertical)<1e-7);
      surface.time=t;
      const local=surface.sample(x,z);
      for(const key of Object.keys(wake))ok(Math.abs(local[key]-wake[key]-s[key])<1e-10);
      equal(local.wave,surface.height(x,z));
    }
  });
}

test('the displacement mesh faces up and closes every ring with a 16-bit index',()=>{
  const geometry=oceanGeometry(),p=geometry.attributes.position.array,index=geometry.index.array;
  ok(index instanceof Uint16Array);
  let area=0;
  for(let i=0;i<index.length;i+=3){
    const a=3*index[i],b=3*index[i+1],c=3*index[i+2];
    const y=(p[b+2]-p[a+2])*(p[c]-p[a])-(p[b]-p[a])*(p[c+2]-p[a+2]);
    ok(y>0);
    area+=.5*y;
  }
  ok(area>Math.PI*2000**2&&area<Math.PI*2100**2);
  geometry.dispose();
});

test('adaptive ocean rings meet edge to edge and resolve the dominant train at one kilometre',()=>{
  for(const half of [false,true]){
    const {points,triangles}=oceanGrid(half),vertices=points.length/3;
    ok(vertices<(half?145**2:65536));
    ok(triangles.length/3<=(half?18000:65000));
    const counts=new Map();
    for(let i=0;i<triangles.length;i++){
      const a=triangles[i],b=triangles[i%3===2?i-2:i+1];
      // The software wedge culls only beyond this guard distance.
      if(half&&a){
        const distance=Math.hypot(points[3*a]-points[3*b],points[3*a+2]-points[3*b+2]);
        ok(distance<=2*points[3*a+1]);
      }
      const edge=Math.min(a,b)*vertices+Math.max(a,b);
      counts.set(edge,(counts.get(edge)??0)+1);
    }
    const radius=i=>Math.hypot(points[3*i],points[3*i+2]);
    for(const [edge,count] of counts){
      if(count===2)continue;
      const a=Math.floor(edge/vertices),b=edge%vertices;
      equal(count,1);
      ok((radius(a)>2000&&radius(b)>2000)||(half&&!points[3*a]&&!points[3*b]));
    }
    let nearest=0;
    for(let i=1;i<vertices;i++){
      if(Math.abs(radius(i)-1000)<Math.abs(radius(nearest)-1000))nearest=i;
    }
    const span=points[3*nearest+1],field=oceanSpectrum('storm');
    let full=0,filtered=0;
    for(let i=0;i<400;i++){
      full+=field.sample(0,1000,i*.47).wave**2;
      filtered+=field.sample(0,1000,i*.47,undefined,span).wave**2;
    }
    ok(Math.sqrt(filtered/full)>(half?.4:.6));
  }
});

test('Canvas lights opposing ocean faces and masks reflections beneath whitecaps',()=>{
  const {water}=createSoftwareBiome(worldFrame(-50,-45),{sun:[.8,.6,0]});
  function face(nx,nz,compression){
    const out=[];
    water(0,0,180,0,-1,0,.8,4,out,1.68,nx,nz,compression);
    return out;
  }
  ok(face(.2,0,0)[1]>face(-.2,0,0)[1]+10);
  const flat=face(0,0,0),crest=face(0,0,.24);
  ok(crest[0]>flat[0]+35&&crest[4]<flat[4]);
  ok(face(0,-.2,.12)[0]>face(0,.2,.12)[0]+5);
});

test('a passive swimmer rides the long swell while a dive moves relative to the water',t=>{
  const groundAt=()=>-1600;
  const wake=createSurfaceWake({size:48,span:6,groundAt});
  const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
  const lake=createLake(wake,oceanSpectrum('storm'));
  const runoff=createRunoff({groundAt,surfaceAt:lake.height,onImpact:wake.impact});
  const simulate=createSwimmer({groundAt,avatar,wake,lake,runoff,upload:()=>{},close:()=>false,viewportHeight:()=>720});
  t.after(()=>{avatar.dispose();runoff.dispose();});
  // This group goes from a four-metre trough to a four-metre crest.
  let low=Infinity,high=-Infinity,lens;
  for(let i=0;i<60*10;i++){
    const elapsed=28+i/60,dive=i<360?0:1;
    const state=simulate({elapsed,wetsuit:true,dive});
    const level=lake.height(0,0);
    lens=state.base+1.7-level;
    if(!dive){
      low=Math.min(low,level);high=Math.max(high,level);
      ok(Math.abs(lens)<.8);
    }
  }
  ok(high-low>8);
  ok(lens<-.5);
});

test('the Canvas ocean responds to its own clock and to cloud extinction of lunar glitter',()=>{
  const sky=lunarSky(1,3+1/6,worldFrame(-50,-45).basis);
  const ground={lat:-50,lon:-45,x:0,z:0,y:.38,pitch:-.19,yaw:0};
  let cover=1;
  const render=groundRenderer({setTime(){},trace(...args){args.at(-1).set([0,0,0,cover]);}});
  const shot=(sea,waveTime)=>new Uint8ClampedArray(render({width:60,height:48,focal:85,time:0,ground,sky,sea,waveTime},3));
  const clear=shot('calm',1);
  cover=0;
  const overcast=shot('calm',1);
  ok(clear.some((v,i)=>i%4===0&&v>overcast[i]+40));
  cover=1;
  const storm=shot('storm',1);
  ok(storm.some((v,i)=>Math.abs(v-clear[i])>50));
  ok(shot('storm',2).some((v,i)=>Math.abs(v-storm[i])>50));
  deepEqual(shot('calm',1),clear);
});

test('spray stays with breaking seas, out of the mirror and below the high-altitude cutoff',()=>{
  for(const mode of ['calm','swell','storm']){
    const uniforms={oceanParams:{value:{w:oceanSpectrum(mode).params[3]}},
      seconds:{value:0},mirrorEye:{value:false},clearance:{value:5}};
    const surface=createOcean(uniforms,'','');
    surface.select(false);
    const points=surface.mesh.children.find(o=>o.isPoints);
    equal(!!points,mode==='storm');
    let disposed=0;
    if(points){
      ok(points.geometry.attributes.position.count<=16384);
      equal(points.material.uniforms.sprayTime,uniforms.seconds);
      ok(points.visible);
      for(const source of [points.geometry,points.material])source.addEventListener('dispose',()=>disposed++);
      surface.select(true);
      ok(!points.visible);
      uniforms.mirrorEye.value=true;
      surface.select(false);
      ok(!surface.mesh.visible);
      uniforms.mirrorEye.value=false;
      uniforms.clearance.value=101;
      surface.select(false);
      ok(surface.mesh.visible&&!points.visible);
    }
    surface.dispose();
    equal(disposed,points?2:0);
  }
});

test('overhead storm has coherent near neighbours without distant rows of identical facets',()=>{
  // Survey ~670 m in both axes. Scan translations beyond 2/3 of the
  // dominant wavelength and compare reflected directions as well as height.
  const ocean=oceanSpectrum('storm'),n=168,h=new Float64Array(n*n),x=h.slice(),z=h.slice();
  function correlation(a,b){
    let xx=0,yy=0,xy=0,aa=0,ab=0,bb=0;
    for(let j=16;j<124;j+=3)for(let i=40;i<128;i+=3){
      const u=j*n+i,v=u+a+b*n;
      xx+=x[u]**2+z[u]**2;yy+=x[v]**2+z[v]**2;xy+=x[u]*x[v]+z[u]*z[v];
      aa+=h[u]**2;bb+=h[v]**2;ab+=h[u]*h[v];
    }
    return [xy/Math.sqrt(xx*yy),ab/Math.sqrt(aa*bb)];
  }
  for(const time of [6,33]){
    for(let j=0;j<h.length;j++){
      const p=ocean.sample(4*(j%n)-337,4*Math.floor(j/n)-306,time);
      h[j]=p.wave;x[j]=p.slopeX;z[j]=p.slopeZ;
    }
    ok(correlation(1,0)[1]>.9&&correlation(0,1)[1]>.9);
    for(let a=-40;a<=40;a+=2)for(let b=0;b<=40;b+=2){
      if(Math.hypot(a,b)<21)continue;
      const [slope,height]=correlation(a,b);
      ok(slope<.45&&height<.6);
    }
  }
});
