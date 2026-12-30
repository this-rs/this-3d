import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {Matrix3} from 'three';
import {createOceanCurrents,readOceanCurrents,localCurrent,windRotation} from '../src/ocean-currents.js';
import {observerFrame} from '../src/lunar-sky.js';
import {atmosphere} from '../examples/descent/weather.js';
import {globalHeight} from '../examples/descent/world.js';
import {createSeaFlow,gameWeatherEpoch} from '../examples/descent/sea-flow.js';

const close=(a,b,tolerance=1e-7)=>ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);
const compare=(a,b,tolerance)=>a.forEach((value,i)=>close(value,b[i],tolerance));
const normal=basis=>basis.slice(3,6);
const axis=(a,b,c)=>(x,y,z)=>[b*z-c*y,c*x-a*z,a*y-b*x];
const deep=()=>-500;
const centre=(flow,i,j)=>observerFrame(90-180*(j+.5)/flow.height,360*(i+.5)/flow.width-180);

test('the three rotations reconstruct the actual cloud transport in planet coordinates',()=>{
  const air=atmosphere();
  for(const time of [0,1234.5,-3600,1e8]){
    const frame=observerFrame(-63,179.5);
    air.update(time,new Matrix3().fromArray(frame));
    const wind=axis(...windRotation(air.windAt));
    for(const n of [normal(frame),normal(observerFrame(16,-177)),[0,0,-1]])
      compare(wind(...n),air.windAt(...n),1e-12);
  }
  deepEqual(localCurrent(observerFrame(),[3,56,-7]),{east:3,south:-7});
});

test('a baked chart recovers the same circulation at each wind and landing site',()=>{
  const solved=createOceanCurrents({height:deep,width:16});
  const restored=readOceanCurrents(solved.width,solved.responses.slice());
  throws(()=>readOceanCurrents(16,solved.responses.subarray(4)),RangeError);
  const frame=observerFrame(-50,179.75);
  for(const [x,y,z] of [[5,2,-14],[-4,13,1]]){
    for(const field of [solved,restored])field.update(0,axis(x,y,z));
    deepEqual(restored.localAt(frame),solved.localAt(frame));
    deepEqual(restored.localResponse(frame)([x,y,z]),solved.localResponse(frame)([x,y,z]));
  }
});

test('zonal wind on a water planet matches the rotating slab and conserves volume',()=>{
  const flow=createOceanCurrents({height:deep,width:32});
  ok(flow.residual<1.01e-8);
  flow.update(0,axis(0,0,-14));
  // The return pressure cancels meridional transport. The zonal
  // component has zero divergence and survives unchanged.
  for(let j=1;j<flow.height-1;j++){
    const frame=centre(flow,5,j),sin=-frame[5],cos=Math.sqrt(1-sin*sin);
    const acceleration=1.225*.0013*14*14*cos/(1025*30);
    const r=1/(6*3600),f=2*7.292115e-5*sin;
    const velocity=flow.localAt(frame);
    close(velocity.east,acceleration*r/(r*r+f*f));
    close(velocity.south,0);
  }
  flow.update(1,axis(14,0,0));
  const north=flow.localAt(observerFrame(30)),south=flow.localAt(observerFrame(-30));
  ok(north.east<0&&south.east>0&&north.south>0);
  close(north.east,-south.east);
  close(north.south,south.south);
});

test('seam, poles and local frames have one continuous tangent velocity',()=>{
  const flow=createOceanCurrents({height:deep,width:32});
  flow.update(0,axis(7,-3,-14));
  for(const lat of [-90,-63,0,40,90]){
    const at=lon=>flow.velocityAt(...normal(observerFrame(lat,lon)));
    compare(at(180-1e-6),at(-180+1e-6));
    if(Math.abs(lat)===90)compare(at(0),at(130),1e-12);
    const frame=observerFrame(lat,-67),[x,y,z]=normal(frame);
    const out=new Float64Array(3);
    equal(flow.velocityAt(3*x,3*y,3*z,out),out);
    close(out[0]*x+out[1]*y+out[2]*z,0,1e-12);
    deepEqual(flow.localAt(new Matrix3().fromArray(frame)),flow.localAt(frame));
  }
});

test('land closes a sea, stops cross-shore velocity and separates wet components',()=>{
  // The dry longitude bands are one cell wide, including a bank at
  // the wrap seam. An isolated wet cell has no open face to move water.
  const width=32,height=width/2;
  const bed=(x,y,z)=>{
    const i=Math.floor(width*(.5+Math.atan2(x,y)/(2*Math.PI)));
    const j=Math.floor(height*(.5+Math.asin(z)/Math.PI));
    return i===0||i===16||(i>=5&&i<=7&&j>=5&&j<=7&&(i!==6||j!==6)) ? 12 : -80;
  };
  const flow=createOceanCurrents({height:bed,width});
  flow.update(0,axis(0,0,-14));
  ok(flow.residual<1.01e-8);
  for(const i of [1,15,17,31])close(flow.localAt(centre(flow,i,8)).east,0);
  for(const [i,j] of [[0,7],[16,8],[6,6]]){
    const frame=centre(flow,i,j);
    compare(flow.velocityAt(...normal(frame)),[0,0,0]);
    equal(flow.data[4*(j*width+i)+3],i===6?1:0);
  }
  ok(Math.abs(flow.localAt(centre(flow,23,8)).east)>.01);
  const dry=createOceanCurrents({height:()=>0,width:16});
  dry.update(0,axis(3,0,-14));
  ok(dry.data.every(v=>v===0));
  equal(dry.residual,0);
});

test('coastal integration preserves a passage around an island and closes a ridge on a face',()=>{
  const width=32,step=2*Math.PI/width;
  const island=(x,y,z)=>Math.hypot(Math.atan2(x,y)-.5*step,Math.asin(z)-.5*step)<.25*step ? 1 : -100;
  const frame=observerFrame(-180/width,180/width);
  const point=createOceanCurrents({height:island,width});
  const passage=createOceanCurrents({height:island,width,sampleCoasts:true});
  close(point.localResponse(frame)([0,0,-14]).east,0);
  ok(passage.localResponse(frame)([0,0,-14]).east>.1);
  // Both adjacent cells contain water at all four quarter centres.
  // The face separating them is dry and must carry no normal current.
  const ridge=(x,y)=>Math.abs(Math.atan2(x,y))<.1*step ? 1 : -100;
  const split=createOceanCurrents({height:ridge,width,sampleCoasts:true});
  for(const lon of [-180/width,180/width]){
    const side=observerFrame(0,lon);
    close(split.localResponse(side)([0,0,-14]).east,0);
  }
  ok(split.residual<1.01e-8);
});

test('the real planetary mask separates the home valley from both deep-water sites',()=>{
  const home=observerFrame();
  ok(globalHeight(...normal(home))>0);
  deepEqual(createSeaFlow(home).sample(0),{currentX:0,currentZ:0,offsetX:0,offsetZ:0});
  // A game can still put a free water surface here. Its own wind drives
  // its current without changing the planetary mask beneath it.
  const pond=createSeaFlow(home,0,2).sample(0);
  ok(Math.hypot(pond.currentX,pond.currentZ)>.002);
  for(const [lat,lon] of [[-50,-45],[-50,-75]]){
    const frame=observerFrame(lat,lon);
    ok(globalHeight(...normal(frame),'orbit')<-1000);
    for(const epoch of [gameWeatherEpoch,41200]){
      const {currentX,currentZ}=createSeaFlow(frame,epoch).sample(0);
      const speed=Math.hypot(currentX,currentZ);
      ok(speed>.002&&speed<1,`${lat}, ${lon} at ${epoch} s: ${speed} m/s`);
    }
  }
});

test('static GPU layers, site response and the global field agree through jumps and reversals',()=>{
  let heights=0;
  const flow=createOceanCurrents({height(x,y,z){heights++;return globalHeight(x,y,z,'orbit');}});
  const {width,height,data,responses}=flow,n=data.length;
  equal(n,4*width*height);
  equal(responses.length,3*n);
  ok(flow.residual<1.01e-8);
  const saved=responses.slice(),air=atmosphere(),basis=new Matrix3();
  const sites=[observerFrame(),observerFrame(-18,112),observerFrame(38,-41)];
  const projections=sites.map(site=>flow.localResponse(site));
  function seek(t){
    air.update(t,basis);
    const w=windRotation(air.windAt);
    ok(flow.update(t,air.windAt));
    equal(flow.update(t,air.windAt),false);
    for(let i=0;i<sites.length;i++){
      const expected=flow.localAt(sites[i]),actual=projections[i](w);
      close(actual.east,expected.east);
      close(actual.south,expected.south);
    }
    for(let k=0;k<n;k+=4){
      for(let j=0;j<3;j++)
        close(data[k+j],w[0]*responses[k+j]+w[1]*responses[k+n+j]+w[2]*responses[k+2*n+j]);
      for(let j=0;j<3;j++)equal(data[k+3],responses[k+j*n+3]);
    }
  }
  seek(25);
  const original=data.slice();
  ok(original.some((v,i)=>i%4!==3&&Math.abs(v)>.01));
  seek(25.01);
  ok(data.some((v,i)=>v!==original[i]));
  ok(data.every((v,i)=>Math.abs(v-original[i])<1e-4));
  seek(1e8);seek(-6543);seek(25);
  deepEqual(data,original);
  deepEqual(responses,saved);
  equal(heights,width*height);
});

test('site responses are linear in the integrated wind and need no global update',()=>{
  const flow=createOceanCurrents({height:deep,width:24});
  const project=flow.localResponse(new Matrix3().fromArray(observerFrame(42,-3)));
  const a=project([3,5,-12]),b=project([-5,2,-14]);
  const travel=project([3*20-5*10,5*20+2*10,-12*20-14*10]);
  close(travel.east,a.east*20+b.east*10,1e-12);
  close(travel.south,a.south*20+b.south*10,1e-12);
  ok(Math.hypot(travel.east,travel.south)>.1);
  ok(flow.data.every((v,i)=>i%4===3||v===0));
});

test('invalid charts, winds and directions do not corrupt an existing solution',()=>{
  for(const width of [0,7,9,258,Infinity])throws(()=>createOceanCurrents({height:deep,width}),RangeError);
  throws(()=>createOceanCurrents({height:()=>NaN}),RangeError);
  const flow=createOceanCurrents({height:deep,width:16});
  flow.update(0,axis(0,0,-14));
  const original=flow.data.slice();
  throws(()=>flow.velocityAt(0,0,0),RangeError);
  throws(()=>flow.update(NaN,axis(0,0,0)),RangeError);
  throws(()=>flow.update(1,axis(Infinity,0,0)),RangeError);
  deepEqual(flow.data,original);
});

test('transport matches the cloud wind at pause, rate changes and after a seek',async()=>{
  const {meanWindAxis,windAxisAt}=await import('../examples/descent/weather.js');
  const {softwareTransport,seaWindDirection}=await import('../examples/descent/sea-flow.js');
  const basis=observerFrame(-50,-75),up=normal(basis);
  const local=createSeaFlow(basis),raster=softwareTransport();
  const drive=(t,weather)=>{
    local.setWeather(t,weather);
    raster.set(t,weather);
    const point=local.sample(t);
    const {east,south}=localCurrent(basis,raster.at(...up,[]));
    compare([point.offsetX,point.offsetZ],[east,south],2e-5);
    return point;
  };
  const last=drive(60,300);
  const frozen=drive(100,300);
  close(frozen.offsetX-last.offsetX,40*last.currentX);
  close(frozen.offsetZ-last.offsetZ,40*last.currentZ);
  drive(101,360);
  deepEqual(drive(60,300),last);
  for(const t of [0,360,41200,604800]){
    compare(meanWindAxis(t-.01,t+.01),windAxisAt(t),5e-9);
  }
  const game=createSeaFlow(basis,gameWeatherEpoch);
  const bearing=seaWindDirection(-50,-75)*Math.PI/180;
  compare(game.axis,[-Math.cos(bearing),-Math.sin(bearing)]);
  const t=12542,delta=.01,at=game.sample(t);
  const left=game.sample(t-delta),right=game.sample(t+delta);
  close((right.offsetX-left.offsetX)/(2*delta),at.currentX);
  close((right.offsetZ-left.offsetZ)/(2*delta),at.currentZ);
  deepEqual(game.sample(t),at);
});
