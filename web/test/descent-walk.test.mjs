import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createWalker,advanceWalker,walkSpeed,runSpeed,resetMotion} from '../examples/descent/walk.js';
import {createSwimmerPhysics} from '../src/swimmer-physics.js';
import {elevation,eyeHeight,grid} from '../examples/descent/site.js';
import {buildRings} from '../presentation/planet-rings.js';
import {createFooting} from '../examples/descent/footing.js';

const start=(yaw=0)=>({x:0,z:0,yaw});
const flat=()=>1;
const near=(actual,expected)=>ok(Math.abs(actual-expected)<1e-9,actual+' vs '+expected);

test('movement is relative to the camera heading and normalized along diagonals',()=>{
  const move=createWalker(flat),p=start(Math.PI/2);
  move(p,{forward:1},.1);
  near(p.x,-walkSpeed*.1);
  near(p.z,0);
  move(p,{right:1},.1);
  near(p.z,-walkSpeed*.1);
  const diagonal=start();
  move(diagonal,{forward:1,right:1,run:true},.1);
  near(diagonal.x,-diagonal.z);
  near(Math.hypot(diagonal.x,diagonal.z),runSpeed*.1);
});

test('the same one-second walk covers the same distance at 10, 30 and 144 frames per second',()=>{
  const move=createWalker(flat);
  for(const fps of [10,30,144]){
    const p=start();
    for(let i=0;i<fps;i++)move(p,{forward:.6},1/fps);
    near(p.z,-walkSpeed*.6);
    near(p.x,0);
  }
  const p=start();
  equal(move(p,{},1),false);
  equal(move(p,{forward:1},0),false);
  deepEqual(p,start());
  move(p,{run:true,forward:1},12);
  near(p.z,-runSpeed*.1);
});

test('a tree across a grid cell boundary blocks a sprint and permits backing out',()=>{
  const move=createWalker(flat,[{x:0,z:-4.23,radius:.055}]);
  const p=start(),intent={forward:1,run:true};
  for(let i=0;i<20;i++)move(p,intent,.1);
  near(p.z,-4.23+.055+.25);
  equal(move(p,intent,.1),false);
  ok(move(p,{forward:-1},.1));
  near(p.z,-4.23+.055+.25+walkSpeed*.1);
});

test('a glancing hit slides around a trunk and does not penetrate a second one',()=>{
  const trees=[{x:-.18,z:-.8,radius:.15},{x:.46,z:-1.6,radius:.1}];
  const move=createWalker(flat,trees),p=start();
  for(let i=0;i<24;i++){
    move(p,{forward:1,run:true},.025);
    for(const o of trees)ok(Math.hypot(p.x-o.x,p.z-o.z)>=o.radius+.25-1e-9);
  }
  ok(p.z < -1.6);
});

test('short substeps block a narrow trench and both sides of steep terrain',()=>{
  for(const sign of [-1,1]) {
    const move=createWalker((x,z)=>2+(z<-.16 && z>-.30 ? .8*sign : 0));
    const p=start();
    move(p,{forward:1,run:true},.1);
    ok(p.z<-.07 && p.z>=-.16);
  }
});

test('the shoreline allows lateral steps, turning away and a safe stop outside the chart',()=>{
  const height=(x,z)=>.4*z+.01,move=createWalker(height),p=start();
  for(let i=0;i<10;i++)move(p,{forward:1,right:1},.1);
  ok(p.x>1 && p.z<0 && height(p.x,p.z)>=-.07);
  move(p,{forward:-1},.1);
  ok(p.z>-.055);
  const out=start();
  createWalker((x,z)=>z<-.02 ? -Infinity : 1)(out,{forward:1},.1);
  deepEqual(out,start());
});

test('the actual shore permits a long walk to the lake, then stops at shallow water',()=>{
  const move=createWalker(elevation),p=start();
  for(let i=0;i<180;i++){
    move(p,{forward:1,run:true},.1);
    ok(elevation(p.x,p.z)>=-.07);
  }
  ok(p.z<-30 && elevation(p.x,p.z)<.1);
});

test('the swimmer crosses the real shore from z=-44, floats beyond the ring seam and walks back out',()=>{
  // Keep the original cells and folded seam at z=-48. No finer or farther
  // rings intersect this leg of the route.
  const bands={...grid,minStep:grid.minStep*2**5,levels:2};
  const ground=createFooting(bands,buildRings({...bands,height:elevation}));
  const lod={level:0,blend:1},height=(x,z)=>ground(x,z,lod);
  const p={...start(),z:-44},move=createWalker(height,[],{swim:true});
  const route=()=>height(p.x,p.z);
  const swimmer=createSwimmerPhysics();
  let state=swimmer.update({floor:route(),elapsed:0}),frame=0;
  ok(state.base>.29&&state.base<.32&&!state.wet);
  for(const direction of [1,-1]) {
    let waded=false,transition=false;
    while(direction===1?p.z> -64:p.z< -44) {
      ok(++frame<1500);
      const before=p.z;
      ok(move(p,{forward:direction,run:true},1/60));
      ok((before-p.z)*direction>0);
      near(p.x,0);
      const next=swimmer.update({floor:route(),elapsed:frame/60});
      ok(Math.abs(state.base-next.base)<.04,'No jump at the shore or terrain seam');
      ok(next.base+eyeHeight>.24);
      if(next.wet&&next.swim===0) {
        waded=true;
        near(next.base,route());
      }
      if(next.swim>0&&next.swim<1)transition=true;
      state=next;
    }
    ok(waded&&transition);
    if(direction===1)ok(state.swimming&&state.swim===1&&state.depth>6.7);
    else {
      ok(!state.wet&&!state.swimming&&state.swim===0&&state.depth===0);
      near(state.base,route());
      ok(state.base>0);
    }
  }
});

test('buoyancy tracks the surface over a submerged cliff while banks and chart limits still block movement',()=>{
  const waterPose=(floor,elapsed)=>createSwimmerPhysics().update({floor,elapsed});
  for(const elapsed of [0,.5,1.5,2.4]) {
    const nearShore=waterPose(-2,elapsed),abyss=waterPose(-150,elapsed);
    equal(abyss.depth,150);
    equal(abyss.swim,1);
    near(abyss.base,nearShore.base);
    ok(abyss.base+eyeHeight>.25&&abyss.base+eyeHeight<.31);
  }
  // Time alone cannot change static hydrostatic balance.
  near(waterPose(-2,.5).base,waterPose(-2,1.5).base);
  for(const barrier of [2,-Infinity]) {
    const height=(x,z)=>z< -1?barrier:z< -.4?-150:-2;
    const p=start(),move=createWalker(height,[],{swim:true});
    for(let i=0;i<20;i++)move(p,{forward:1},.1);
    ok(p.z>=-1&&p.z<-.9);
    equal(height(p.x,p.z),-150);
    equal(move(p,{forward:1},.1),false);
    ok(move(p,{forward:-1},.1));
  }
});

test('the outer fifth of the stick increases speed continuously on land and in water',()=>{
  for(const [floor,slow,fast] of [[0,walkSpeed,runSpeed],[-.65,(walkSpeed+1.18)/2,(runSpeed+1.9)/2],[-2,1.18,1.9]]){
    const move=createWalker(()=>floor,[],{swim:true});
    for(const run of [false,.001,.25,.5,.75,true]){
      const p=start();
      move(p,{forward:1,run},.1);
      near(-10*p.z,slow+(fast-slow)*run);
    }
  }
});

test('swim speeds remain independent of frame rate in deep water',()=>{
  const move=createWalker(()=>-12,[],{swim:true});
  for(const fps of [10,30,60,144])for(const run of [false,true]) {
    const p=start();
    for(let frame=0;frame<fps;frame++)move(p,{forward:1,run},1/fps);
    near(-p.z,run?1.9:1.18);
  }
});

const inertial={swim:true,inertia:true},sprint={forward:1,run:true};
test('a passive swimmer drifts without turning, spending effort or advancing the stroke cycle',()=>{
  const move=createWalker(()=>-12,[],inertial);
  const hydro={support:0,waterFraction:.9,dragArea:.13,currentX:.48,currentZ:.016};
  for(const fps of [20,60,120]){
    const p={...start(),heading:1.2,elapsed:0,distance:0,hydro};
    for(let i=0;i<fps*3;i++)advanceWalker(move,p,{},1/fps);
    ok(p.x>1.3&&p.x<1.4&&p.z>.04);
    ok(Math.abs(p.vx-.48)<.0001);
    equal(p.moving,false);
    equal(p.heading,1.2);
    equal(p.distance,0);
    equal(p.pace,0);
    equal(p.exertion,undefined);
    const z=p.z;
    for(let i=0;i<fps*3;i++)advanceWalker(move,p,{forward:1},1/fps);
    near(p.heading,0);
    ok(p.pace>1&&p.pace<1.18);
    near(p.distance,z-p.z+.016*3);
  }
});

test('a weak current moves a floating body but cannot slide braced feet',()=>{
  const move=createWalker(()=>-.35,[],inertial);
  const p={...start(),hydro:{support:1,waterFraction:.2,currentX:1,currentZ:-1}};
  equal(move(p,{},.1),false);
  near(p.x,0);
  near(p.z,0);
  const drift=createWalker(()=>-12,[],inertial);
  p.hydro={support:0,waterFraction:1,currentX:.012};
  for(let i=0;i<60;i++)drift(p,{},1/60);
  ok(p.x>.008&&p.x<.012);
});

test('a swimming stroke builds momentum, coasts to rest and remains stable across refresh rates',()=>{
  const move=createWalker(()=>-6,[],inertial);
  let baseline;
  for(const fps of [10,30,60,90,120,144,240]){
    const p=start();
    move(p,sprint,1/fps);
    ok(-p.vz>0&&-p.vz<.4);
    for(let i=1;i<fps*3;i++)move(p,sprint,1/fps);
    ok(-p.vz>1.89&&-p.vz<1.91&&p.coasting);
    const release=p.z;
    for(let i=0;i<fps*1.35;i++){
      const before=p.vz;
      move(p,{},1/fps);
      ok(p.vz>=before&&p.vz<=0);
    }
    ok(!p.coasting&&p.vz===0);
    ok(release-p.z>.3&&release-p.z<.55);
    equal(move(p,{},.1),false);
    if(baseline) {
      ok(Math.abs(baseline.release-release)<.004);
      ok(Math.abs(baseline.stop-p.z)<.004);
    }else baseline={release,stop:p.z};
  }
});

test('turning redirects the next stroke without rotating existing momentum and resets carry no slip',()=>{
  const move=createWalker(()=>-6,[],inertial),p=start();
  for(let i=0;i<60;i++)move(p,sprint,1/60);
  p.yaw=Math.PI/2;
  move(p,sprint,1/60);
  ok(p.vx<0&&p.vz< -1.5);
  for(let i=0;i<60;i++)move(p,sprint,1/60);
  ok(p.vx< -1.5&&p.vz>-.5);
  p.hydro={support:0,waterFraction:.9,propulsion:40,dragArea:.17};
  resetMotion(p);
  equal(p.hydro,undefined);
  equal(move(p,{},.1),false);
  ok(!p.coasting&&p.vx===0&&p.vz===0);
});

test('submerged area resists movement while signed stroke force and foot loading change pace',()=>{
  function speed(depth,hydro){
    const move=createWalker(()=>-depth,[],inertial),p={...start(),hydro};
    for(let i=0;i<120;i++)move(p,sprint,1/60);
    return -p.vz;
  }
  const load={dragArea:.1,support:0,waterFraction:.9,propulsion:0};
  const cruise=speed(2,load);
  ok(speed(2,{...load,dragArea:.25})<cruise);
  ok(speed(2,{...load,propulsion:50})>cruise);
  ok(speed(2,{...load,propulsion:-50})<cruise);
  ok(speed(1,{...load,support:.85})<speed(1,load));
  ok(speed(.05)>speed(.35)&&speed(.35)>speed(.85)&&speed(.85)<cruise);
  ok(speed(.4,{...load,waterFraction:1})<speed(.4,{...load,waterFraction:0}));
});

test('an inertial impact clears blocked momentum, preserves tangential slip and cannot tunnel',()=>{
  for(const floor of [(x,z)=>z< -1.5?-Infinity:-4,()=>-4]){
    const move=createWalker(floor,[{x:0,z:-2,radius:.1}],inertial),p=start();
    for(let i=0;i<14;i++)move(p,sprint,.1);
    ok(-p.z<=1.65+1e-10);
    ok(!p.coasting&&p.vz===0);
    equal(move(p,{},.1),false);
    ok(move(p,{forward:-1},.1));
  }
  const trees=[{x:-.23,z:-1.6,radius:.1}];
  const move=createWalker(()=>-4,trees,inertial),p=start();
  for(let i=0;i<20;i++){
    move(p,sprint,.1);
    ok(Math.hypot(p.x+.23,p.z+1.6)>=.35-1e-9);
  }
  ok(p.z< -1.6&&p.x>.12);
});
