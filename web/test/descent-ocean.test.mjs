import {test} from 'node:test';
import {ok,equal,deepEqual,throws} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {createLake} from '../examples/descent/wake-surface.js';
import {openOcean,oceanSpectrum} from '../src/ocean.js';
import {oceanGeometry} from '../examples/descent/ocean-surface.js';
import {groundRenderer} from '../examples/descent/software-ground.js';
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
