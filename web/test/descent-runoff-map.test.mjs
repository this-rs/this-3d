import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {createRunoffMap} from '../examples/descent/runoff-map.js';

test('runoff sampling in metres agrees with the upload, including a staged descent and a seek',()=>{
  let reads=0;
  const bed=(x,z)=>{reads++;return 10+x*.02+z*.01;};
  const map=createRunoffMap(bed,()=>({rain:22,temperature:10}));
  const {flowMap:{value:tex},flowTime:{value:clock}}=map.uniforms;
  map.update(12,.6,500,0);
  equal(reads,0);
  equal(clock.w,-1);
  for(let i=0;i<12;i++)map.update(12,.6,100,0);
  const {basin}=map;
  equal(reads,4096);
  const k=32*64+32;
  ok(basin.wet);
  equal(map.depthAt(.5,-17.5),basin.depth[k]);
  equal(map.depthAt(50,0),0);
  equal(map.depthAt(50,0,.0004),.0004);
  const data=tex.image.data;
  const snap=data.slice();
  deepEqual(data.subarray(0,data.length/2),data.subarray(data.length/2));
  equal(data[4*k],Math.round(28*Math.log2(1+1000*basin.depth[k])));
  ok(data[4*k+1]<128);
  const version=tex.version;
  map.update(13,.6,2,1);
  equal(tex.version,version);
  map.update(14,.6,2,2);
  equal(clock.w,0);
  map.update(15,.6,2,3);
  equal(clock.w,.5);
  map.update(12,.6,2,0);
  deepEqual(data,snap);
  ok(Math.abs(basin.ledger().residual)<1e-10);
  map.dispose();
});

test('the walking strip concentrates runoff in downhill grooves and pools in hollows',()=>{
  const groove=(x,z)=>-.014*Math.exp(-((x-.25)**2)/.024);
  const map=createRunoffMap((x,z)=>5+.06*z+groove(x,z),()=>({rain:22,temperature:10}),groove);
  map.update(12,.6,2,0);
  const {image}=map.uniforms.flowMap.value;
  equal(image.width,128);
  equal(image.height,448);
  const {data,width}=image;
  // Gain fields have a unit mean within a metre cell. The 8-bit
  // logarithmic encoding permits half a code of rounding at each tap.
  for(let z=160;z<192;z+=8)for(let x=48;x<80;x+=8){
    for(let c=0;c<=1;c++){
      let total=0;
      for(let j=0;j<8;j++)for(let i=0;i<8;i++){
        const at=4*((64+z+j)*width+x+i);
        total+=2**(data[at+c]/42)-1;
      }
      ok(Math.abs(total/64-1)<.017);
    }
  }
  const {basin}=map;
  ok(basin.velocityZ[32*64+32]<0);
  ok(map.depthAt(.25,-17.5)>3*map.depthAt(.75,-17.5));
  // With no discharge the same depression fills before its rim.
  basin.velocityX.fill(0);
  basin.velocityZ.fill(0);
  basin.depth.fill(.002);
  ok(map.depthAt(.25,-17.5)>2*map.depthAt(.75,-17.5));
  equal(map.depthAt(8,0),.002);
  basin.depth.fill(.0001);
  equal(map.depthAt(.25,-17.5),.0001);
  basin.depth.fill(0);
  equal(map.depthAt(.25,-17.5),0);
  map.dispose();
});

test('the survey is static, leaves the water ledger intact and survives seeks',()=>{
  let probes=0;
  const relief=(x,z)=>{probes++;return .01*Math.cos(5*x+z);};
  const height=(x,z)=>3+.04*z+.01*Math.cos(5*x+z);
  const rain=t=>({rain:t<0?0:24,temperature:11});
  const plain=createRunoffMap(height,rain),fine=createRunoffMap(height,rain,relief);
  const update=t=>{
    for(const map of [plain,fine])map.update(t,.7,1,1);
    deepEqual(fine.basin.ledger(),plain.basin.ledger());
  };
  update(-10);
  equal(probes,0);
  update(300);
  const count=probes;
  ok(count>0);
  const texture=fine.uniforms.flowMap.value;
  const snapshot=texture.image.data.slice();
  update(302);
  update(-10);
  equal(fine.depthAt(.5,-17.5),0);
  update(300);
  deepEqual(texture.image.data,snapshot);
  equal(probes,count);
  for(const map of [plain,fine])map.dispose();
});
