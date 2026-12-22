import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws as assertThrows} from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createWorld} from '@this-rs/3d/world';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {firstNativeDifference} from './support/native-trace-comparison.mjs';
import {makePortableTrace} from './support/portable-world-trace.mjs';

const input=readFileSync(new URL('../examples/native-conformance/fixture.json',import.meta.url));
const fixture=JSON.parse(input);
const jointInput=readFileSync(new URL('../examples/native-conformance/spherical-joint.json',import.meta.url));
const jointFixture=JSON.parse(jointInput);
const ids=fixture.world.scene.nodes.map(n=>n.id);

async function webTrace(document=fixture){
  return makePortableTrace(createWorld,document,deepEqual);
}
function position(trace,id,tick){
  return trace.frames[tick-1].poses[ids.indexOf(id)]?.position??null;
}
const distance=(a,b)=>a.length===b.length&&a.every(Number.isFinite)&&b.every(Number.isFinite)
  ?Math.hypot(...a.map((v,i)=>v-b[i])):Infinity;
const near=(actual,expected,tol,label)=>{
  const error=distance(actual,expected);
  ok(error<=tol,`${label}: distance ${error} exceeds ${tol}; got ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`);
};

function assertScenario(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,120);
  // A body actually falls and settles at its own radius atop the floor.
  const yAt30=position(trace,'ball',30)[1];
  ok(yAt30>1.65&&yAt30<1.85,`expected free fall; y at tick 30 = ${yAt30}`);
  for(let tick=100;tick<=120;tick++)near(position(trace,'ball',tick),[0,.5,0],.01,`rest at tick ${tick}`);
  for(const [tick,expected] of [[30,[2,1.25,4]],[60,[2,2.25,4]],[75,[2.5,2.25,4]],[90,[3,2.25,4]],[120,[3,2.25,4]]]){
    near(position(trace,'lift',tick),expected,2e-5,`path at tick ${tick}`);
    near(position(trace,'landmark',tick),[-3,1,1],2e-5,`fixed pose at tick ${tick}`);
  }
  const removed=trace.frames.flatMap(frame=>frame.despawned);
  equal(removed.length,1);
  const event=removed[0];
  equal(event.id,'outlier');equal(event.reason,'below-world');
  ok(event.tick>=38&&event.tick<=40,`unexpected outlier removal tick ${event.tick}`);
  ok(position(trace,'outlier',event.tick-1)[1]>=-4);
  equal(position(trace,'outlier',event.tick),null);
  ok(event.position[1]<-4);
  equal(position(trace,'outlier',120),null);
}
function compare(native,web,sceneIds=ids,fixtureName='fixture.json',reference='native CLI',candidate='Node World'){
  const diff=firstNativeDifference(native,web,{fixture:fixtureName,sceneIds,reference,candidate});
  equal(diff,null,'ABI mismatch '+JSON.stringify(diff));
}

test('portable rigid fixture exercises the public web world',async()=>assertScenario(await webTrace()));

function nativeTrace(input){
  return JSON.parse(execFileSync(process.env.THIS_3D_NATIVE_RUNNER,[],{input,encoding:'utf8',timeout:10000}));
}
test('native CLI matches the public web world at each tick',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(input);
  assertScenario(native);
  compare(native,await webTrace());
});

// Quaternion q rotates [0,y,0], expressed without depending on the renderer.
function worldAnchor({position,rotation:[x,y,z,w]},localY){
  return [
    position[0]+2*(x*y-z*w)*localY,
    position[1]+(1-2*(x*x+z*z))*localY,
    position[2]+2*(y*z+x*w)*localY,
  ];
}
function assertJointSwing(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,120);
  for(const {tick,poses:[pivot,bob],despawned} of trace.frames){
    deepEqual(despawned,[]);
    near(pivot.position,[0,4,0],2e-5,`pivot at tick ${tick}`);
    const a=worldAnchor(pivot,-.4),b=worldAnchor(bob,1.1);
    near(b,a,2e-5,`world anchors at tick ${tick}`);
  }
  // With fixed pivot and no contact, the offset bob must swing in both
  // directions under gravity, not merely be pinned in place or fall.
  ok(trace.frames[29].poses[1].position[0]>.25);
  ok(trace.frames[89].poses[1].position[0]<-.25);
}

test('spherical joint holds a local-anchor pendulum in the public web world',async()=>{
  assertJointSwing(await webTrace(jointFixture));
});

test('native spherical joint matches the public web pendulum at each tick',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(jointInput);
  assertJointSwing(native);
  compare(native,await webTrace(jointFixture),['pivot','bob'],'spherical-joint.json');
});

const wallInput=readFileSync(new URL('../examples/native-conformance/thin-wall.json',import.meta.url));
const wallFixture=JSON.parse(wallInput);

function assertThinWall(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,8);
  for(const [i,{tick,poses:[slab,stopped,openLane],despawned}] of trace.frames.entries()){
    equal(tick,i+1);
    deepEqual(despawned,[]);
    deepEqual([slab.id,stopped.id,openLane.id],['slab','stopped','open-lane']);
    near(slab.position,[0,3,0],2e-5,'fixed slab');
    const withoutContact=-3+96*tick/60;
    near(openLane.position,[withoutContact,3,4],2e-5,'ballistic clear-lane control');
    if(tick===1)near(stopped.position,[withoutContact,3,0],2e-5,'before first intersection');
    else{
      // The contacting centre is nominally x = -(.02 + .12) = -.14 m.
      // Permit finite solver slop rather than requiring exact zero overlap.
      near(stopped.position,[-.14,3,0],.02,'sphere retained on entry side of slab');
      ok(openLane.position[0]>.02,'the clear-lane centre already passed the entire slab');
    }
  }
}

test('public web World stops a 96 m/s sphere at a 4 cm slab above the floor',async()=>{
  assertThinWall(await webTrace(wallFixture));
});

test('native collision response agrees with the clear-lane and thin-wall web controls',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(wallInput);
  assertThinWall(native);
  compare(native,await webTrace(wallFixture),['slab','stopped','open-lane'],'thin-wall.json');
});

const shotInput=readFileSync(new URL('../examples/native-conformance/fast-shot.json',import.meta.url));
const shotFixture=JSON.parse(shotInput), shotIds=shotFixture.world.scene.nodes.map(n=>n.id);

// Two 5 cm spheres at 400 and 25 m/s against a 2 cm dynamic plate of 180 kg:
// before fast bodies were swept, both passed through it (the plate, like every
// dynamic body, has Rapier's CCD flag, and two flagged bodies are never swept
// against each other).
function assertFastShot(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,12);
  for(const [i,{tick,poses:[plate,fastest,fast,openLane],despawned}] of trace.frames.entries()){
    equal(tick,i+1);
    deepEqual(despawned,[]);
    deepEqual([plate.id,fastest.id,fast.id,openLane.id],shotIds);
    near(openLane.position,[-3+400*tick/60,3,4],2e-4,`ballistic clear-lane control at tick ${tick}`);
    // The contacting centre is x = -(.01 + .05) = -.06 m; the plate takes
    // the momentum of two 0.5 g shots and barely moves.
    near(plate.position,[0,3,0],.001,`plate at tick ${tick}`);
    near(fastest.position,[-.06,3,-.5],.001,`400 m/s shot held at the near face at tick ${tick}`);
    if(tick<=7)near(fast.position,[-3+25*tick/60,3,.5],2e-5,`25 m/s shot in flight at tick ${tick}`);
    else near(fast.position,[-.06,3,.5],.001,`25 m/s shot held at the near face at tick ${tick}`);
  }
}

test('public web World holds 400 m/s and 25 m/s spheres at a 2 cm dynamic plate',async()=>{
  assertFastShot(await webTrace(shotFixture));
});

test('native fast shots against a dynamic plate match public web frame by frame',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(shotInput);
  assertFastShot(native);
  compare(native,await webTrace(shotFixture),shotIds,'fast-shot.json');
});

const pusherInput=readFileSync(new URL('../examples/native-conformance/kinematic-pusher.json',import.meta.url));
const pusherFixture=JSON.parse(pusherInput);
const pusherIds=pusherFixture.world.scene.nodes.map(n=>n.id);

function assertKinematicPush(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,80);
  for(const [i,{tick,poses:[pusher,pushed,clearLane],despawned}] of trace.frames.entries()){
    equal(tick,i+1);
    deepEqual(despawned,[]);
    deepEqual([pusher.id,pushed.id,clearLane.id],pusherIds);
    near(pusher.position,[-2+Math.min(tick,60)*.05,4,0],2e-5,`clamped kinematic path at tick ${tick}`);
    near(clearLane.position,[0,4,2],2e-5,`uncontacted control at tick ${tick}`);
    // Box half-width and sphere radius total .5 m: first possible
    // contact is the face at tick 30. After contact the frictionless
    // sphere follows the 3 m/s push. Its inertia keeps it moving when
    // the pusher's path ends; neither actor commands nor gravity act.
    const expected=Math.max(0,(tick-30)*.05);
    near(pushed.position,[expected,4,0],tick<=30?2e-5:.002,`sphere travel at tick ${tick}`);
  }
  const position=tick=>trace.frames[tick-1].poses[1].position[0];
  ok(Math.abs((position(80)-position(60))*3-3)<.01,'sphere retains expected speed after pusher stops');
}

test('kinematic pusher transfers motion only to the dynamic body in its path',async()=>{
  assertKinematicPush(await webTrace(pusherFixture));
});

test('native kinematic push and ballistic continuation match web frame by frame',
  {skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
    const native=nativeTrace(pusherInput),web=await webTrace(pusherFixture);
    assertKinematicPush(native);
    assertKinematicPush(web);
    compare(native,web,pusherIds,'kinematic-pusher.json');
  });

test('web checkpoint resumes the moving push and the later release without new inputs',async()=>{
  const world=await createWorld(pusherFixture.world);
  try{
    for(let i=0;i<45;i++)world.step();
    const resumed=await createWorld(pusherFixture.world,{snapshot:world.checkpoint()});
    try{
      for(let tick=46;tick<=80;tick++){
        deepEqual(resumed.step(),world.step(),`receipt at tick ${tick}`);
        for(const id of pusherIds)deepEqual(resumed.pose(id),world.pose(id),`pose of ${id} at tick ${tick}`);
      }
      deepEqual(resumed.checkpoint(),world.checkpoint());
    }finally{resumed.dispose();}
  }finally{world.dispose();}
});

const rotatedInput=readFileSync(new URL('../examples/native-conformance/rotated-box.json',import.meta.url));
const rotatedFixture=JSON.parse(rotatedInput);
const rotatedIds=rotatedFixture.world.scene.nodes.map(n=>n.id);

function rotatedVector([x,y,z,w],v){
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const q=[x,y,z], twice=cross(q,v).map(c=>2*c);
  const c=cross(q,twice);
  return v.map((value,i)=>value+w*twice[i]+c[i]);
}
function assertAuthoredRotation(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,40);
  // Independent rotation matrix applied to local +X: Rz(60) first, then Ry(45), then Rx(30).
  const a=Math.PI/6,b=Math.PI/4,c=Math.PI/3;
  const eulerExpected=[Math.cos(b)*Math.cos(c),
    Math.cos(a)*Math.sin(c)+Math.sin(a)*Math.sin(b)*Math.cos(c),
    Math.sin(a)*Math.sin(c)-Math.cos(a)*Math.sin(b)*Math.cos(c)];
  for(const [index,{tick,poses:[wall,control,stopped,clear,lift],despawned}] of trace.frames.entries()){
    equal(tick,index+1);
    deepEqual(despawned,[]);
    near(rotatedVector(wall.rotation,[1,0,0]),[0,1,0],2e-6,'+90° authored wall');
    near(rotatedVector(control.rotation,[1,0,0]),[1,0,0],2e-6,'unrotated physical control');
    near(rotatedVector(lift.rotation,[1,0,0]),eulerExpected,2e-6,'intrinsic XYZ orientation on path');
    near(lift.position,[-1+Math.min(tick,20)*.1,4,7],2e-5,'translation preserves the Euler orientation');
    const ballistic=-1.6+tick*.1;
    near(clear.position,[ballistic,4.52,3],2e-5,'control passes above the unrotated box');
    near(rotatedVector(clear.rotation,[1,0,0]),[0,0,-1],2e-6,'+90° authored dynamic spin pose without torque');
    if(tick<=13)near(stopped.position,[ballistic,4.52,0],2e-5,'unobstructed before the rotated face');
    else{
      // Rotation swaps the extents. At this height the sphere hits the
      // now-vertical face at nominal centre x = -.12 - .1 = -.22 m.
      near(stopped.position,[-.22,4.52,0],.01,'rotated box blocks at its actual face');
    }
  }
}

function withScaledWallQuaternion(scale){
  const fixture=structuredClone(rotatedFixture);
  const wall=fixture.world.scene.nodes.find(n=>n.id==='rotated-wall');
  wall.quaternion=wall.quaternion.map(value=>value*scale);
  return fixture;
}

test('accepted near-unit root quaternions produce the same fresh web trajectory and unit orientation',async()=>{
  const base=await webTrace(rotatedFixture);
  for(const scale of [.99991,1.00009]){
    const variant=withScaledWallQuaternion(scale), trace=await webTrace(variant);
    assertAuthoredRotation(trace);
    compare(trace,base,rotatedIds,'rotated-box.json scaled '+scale,'Node scaled','Node base');
    for(const {poses:[wall]} of trace.frames)ok(Math.abs(Math.hypot(...wall.rotation)-1)<2e-7);
    const world=await createWorld(variant.world);
    try{
      world.step();
      const checkpoint=world.checkpoint();
      await rejects(createWorld(rotatedFixture.world,{snapshot:checkpoint}),/does not match/);
      const restored=await createWorld(variant.world,{snapshot:checkpoint});
      try{
        deepEqual(restored.step(),world.step());
        deepEqual(restored.pose('stopped'),world.pose('stopped'));
      }finally{restored.dispose();}
    }finally{world.dispose();}
  }
});

test('rotated authored box obstructs above the open control and the kinematic path keeps its Euler pose',async()=>{
  assertAuthoredRotation(await webTrace(rotatedFixture));
});
test('native authored rotations and their collider response match public web each tick',
  {skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
    const native=nativeTrace(rotatedInput),web=await webTrace(rotatedFixture);
    assertAuthoredRotation(native);
    assertAuthoredRotation(web);
    compare(native,web,rotatedIds,'rotated-box.json');
    for(const scale of [.99991,1.00009]){
      const variant=withScaledWallQuaternion(scale);
      const scaledNative=nativeTrace(JSON.stringify(variant)), scaledWeb=await webTrace(variant);
      assertAuthoredRotation(scaledNative);
      compare(scaledNative,scaledWeb,rotatedIds,'rotated-box.json scaled '+scale);
      compare(scaledNative,native,rotatedIds,'rotated-box.json scaled '+scale,'native scaled','native base');
    }
  });

const revoluteInput=readFileSync(new URL('../examples/native-conformance/revolute-joint.json',import.meta.url));
const revoluteFixture=JSON.parse(revoluteInput);
const revoluteIds=revoluteFixture.world.scene.nodes.map(n=>n.id);

function assertRevolute(trace){
  equal(trace.frames.length,40);
  const localAnchor=[-.5,1,-.4];
  const anchor=p=>rotatedVector(p.rotation,localAnchor).map((value,i)=>value+p.position[i]);
  // Reference rigid-sphere pendulum about the world Z line. The projected
  // pivot inertia is m*(.5² + 1² + 2*.2²/5); the +Z COM offset does not
  // contribute to inertia about Z. Gravity torque/m = -g*(.5*cosθ+sinθ).
  // Integrate this independent 1D equation at 100× the World tick rate.
  const projectedInertia=.5**2+1+.4*.2**2, step=1/6000;
  let angle=0, rate=0;
  for(const {tick,poses:[pivot,link,sphericalPivot,spherical,free],despawned} of trace.frames){
    deepEqual(despawned,[]);
    near(anchor(link),pivot.position,1e-4,'joined hinge anchors');
    near(anchor(spherical),sphericalPivot.position,1e-4,'spherical control stays attached too');
    near(rotatedVector(pivot.rotation,[0,1,0]),[0,0,1],2e-6,'pivot local Y points along world Z');
    near(rotatedVector(link.rotation,[0,0,1]),[0,0,1],2e-6,'hinge locks the other two angular axes');
    near([link.position[2]],[.4],2e-6,'hinge keeps the axial offset');
    const t=tick/60;
    near(free.position,[6.5,4-.5*9.81*t*t,.4],.02,'unjointed sphere falls under gravity');
    near(free.rotation,[0,0,0,1],2e-6,'unjointed sphere acquires no spin');
    for(let i=0;i<100;i++){
      rate-=9.81*(.5*Math.cos(angle)+Math.sin(angle))/projectedInertia*step;
      angle+=rate*step;
    }
    const observed=2*Math.atan2(link.rotation[2],link.rotation[3]);
    near([observed],[angle],.005,'hinge follows independent planar dynamics');
  }
  const last=trace.frames.at(-1).poses;
  ok(last[1].position[0]<-.1,'joint must permit meaningful swing about the named axis');
  ok(Math.abs(last[3].position[2]-.4)>.4,'spherical control moves out of the hinged plane under the same load');
  ok(distance(rotatedVector(last[3].rotation,[0,0,1]),[0,0,1])>.4,'spherical control also rotates off axis');
}

test('revolute public World permits one-axis swing, unlike spherical and unjointed controls',async()=>{
  assertRevolute(await webTrace(revoluteFixture));
});

test('native revolute hinge and independent physical controls match public Web each tick',
  {skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
    const native=nativeTrace(revoluteInput),web=await webTrace(revoluteFixture);
    assertRevolute(native);
    assertRevolute(web);
    compare(native,web,revoluteIds,'revolute-joint.json');
  });

test('revolute Web checkpoint resumes the constrained pose and receipts exactly',async()=>{
  const world=await createWorld(revoluteFixture.world);
  try{
    for(let tick=0;tick<18;tick++)world.step();
    const restored=await createWorld(revoluteFixture.world,{snapshot:world.checkpoint()});
    try{
      for(let tick=18;tick<40;tick++){
        deepEqual(restored.step(),world.step());
        for(const id of revoluteIds)deepEqual(restored.pose(id),world.pose(id));
      }
      deepEqual(restored.checkpoint(),world.checkpoint());
    }finally{restored.dispose();}
  }finally{world.dispose();}
});

test('malformed or unsupported authored hinge fails Web preflight before physics allocation',async t=>{
  const create=t.mock.method(PhysicsWorld,'create',()=>{throw new Error('Physics allocation before hinge validation');});
  for(const patch of [{axisA:[0,0,0]},{axisA:[0,0,1]},{axisB:[0,0,-1]},{axisB:[0,0,.9]},
    {axisB:null},{axisB:undefined},{anchorB:[0,1,-.4]},{anchorB:[-.498,1,-.4]},
    {axisB:[.0004,0,Math.sqrt(1-.0004**2)]},{motor:true},{limits:[0,1]}]){
    const source=structuredClone(revoluteFixture.world);
    Object.assign(source.simulation.joints[0],patch);
    await rejects(createWorld(source),/Invalid (joint|revolute)|must initially align/);
  }
  const fixed=structuredClone(revoluteFixture.world);
  fixed.simulation.bodies[1].mode='fixed';
  await rejects(createWorld(fixed),/Invalid revolute joint endpoints/);
  equal(create.mock.callCount(),0);
});

test('well-inside authored hinge alignment tolerances work in Web and the available native runner',async()=>{
  const fixture=structuredClone(revoluteFixture);
  fixture.ticks=1;
  const hinge=fixture.world.simulation.joints[0];
  hinge.anchorB[0]+=.0002;
  hinge.axisB=[.00002,0,Math.sqrt(1-.00002**2)];
  const web=await webTrace(fixture);
  equal(web.frames[0].tick,1);
  if(process.env.THIS_3D_NATIVE_RUNNER)compare(nativeTrace(JSON.stringify(fixture)),web,revoluteIds,'revolute-joint.json near-limit');
});

const capsuleInput=readFileSync(new URL('../examples/native-conformance/oriented-capsule.json',import.meta.url));
const capsuleFixture=JSON.parse(capsuleInput);
const capsuleIds=capsuleFixture.world.scene.nodes.map(n=>n.id);

function assertOrientedCapsule(trace){
  equal(trace.frames.length,32);
  for(const [index,{tick,poses:[horizontal,vertical,sphere,stopped,verticalLane,sphereLane],despawned}] of trace.frames.entries()){
    equal(tick,index+1);
    deepEqual(despawned,[]);
    near(horizontal.position,[0,4,0],2e-6,'fixed horizontal capsule origin');
    near(vertical.position,[3,4,0],2e-6,'fixed vertical capsule origin');
    near(sphere.position,[6,4,0],2e-6,'fixed sphere control origin');
    near(rotatedVector(horizontal.rotation,[0,1,0]),[1,0,0],2e-6,'local capsule Y rotates onto world X');
    near(rotatedVector(vertical.rotation,[0,1,0]),[0,1,0],2e-6,'unrotated capsule axis');
    const ballistic=-1.2+tick*.1;
    // At x offset .45 m, the vertical capsule and same-radius sphere
    // are both laterally .45 m away from the probe line > .15+.1 m.
    near(verticalLane.position,[3.45,4,ballistic],2e-5,'vertical capsule lane stays ballistic');
    near(sphereLane.position,[6.45,4,ballistic],2e-5,'same-radius sphere lane stays ballistic');
    if(tick<=9)near(stopped.position,[.45,4,ballistic],2e-5,'ballistic until the capsule face');
    // By contrast the horizontal segment covers x=.45 within halfHeight=.6,
    // giving nominal first contact at z = -(.15+.1).
    else near(stopped.position,[.45,4,-.25],.006,'horizontal capsule side catches the sphere');
  }
  ok(trace.frames.at(-1).poses[4].position[2]>1.9);
  ok(trace.frames.at(-1).poses[5].position[2]>1.9);
}

test('oriented authored capsule catches across its axial span while same-radius controls pass',async()=>{
  assertOrientedCapsule(await webTrace(capsuleFixture));
});
test('native local-Y capsule geometry matches public Web, including both clear lanes',
  {skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
    const native=nativeTrace(capsuleInput),web=await webTrace(capsuleFixture);
    assertOrientedCapsule(native);
    assertOrientedCapsule(web);
    compare(native,web,capsuleIds,'oriented-capsule.json');
  });

const capsuleDropInput=readFileSync(new URL('../examples/native-conformance/capsule-drop.json',import.meta.url));
const capsuleDropFixture=JSON.parse(capsuleDropInput);
const capsuleDropIds=capsuleDropFixture.world.scene.nodes.map(n=>n.id);

function assertCapsuleDrop(trace){
  equal(trace.frames.length,100);
  for(const {tick,poses:[vertical,horizontal,ball],despawned} of trace.frames){
    deepEqual(despawned,[]);
    if(tick<=20){
      const seconds=tick/60, freeHeight=2-.5*9.81*seconds**2;
      for(const pose of [vertical,horizontal,ball])near([pose.position[1]],[freeHeight],.008,pose.id+' free fall');
    }
    if(tick>=80){
      const verticalAxis=rotatedVector(vertical.rotation,[0,1,0]);
      const horizontalAxis=rotatedVector(horizontal.rotation,[0,1,0]);
      near(verticalAxis,[0,1,0],.001,'upright capsule');
      near(horizontalAxis,[-1,0,0],.001,'flat capsule');
      // Support function along Y of segment ±h on the body's local Y axis,
      // dilated by a radius r ball. Floor's top is exactly world Y = 0.
      near([vertical.position[1]],[.18+.45*Math.abs(verticalAxis[1])],.002,'upright capsule floor height');
      near([horizontal.position[1]],[.18+.45*Math.abs(horizontalAxis[1])],.002,'flat capsule floor height');
      near([ball.position[1]],[.18],.002,'same-radius ball floor height');
      ok(vertical.position[1]-ball.position[1]>.44,'capsule is not treated as a sphere');
    }
  }
}

test('dynamic capsules settle to the analytic support elevation of a local segment dilated by a sphere',async()=>{
  assertCapsuleDrop(await webTrace(capsuleDropFixture));
});
test('native dynamic capsule drops match both oriented Web support elevations frame by frame',
  {skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
    const native=nativeTrace(capsuleDropInput),web=await webTrace(capsuleDropFixture);
    assertCapsuleDrop(native);
    assertCapsuleDrop(web);
    compare(native,web,capsuleDropIds,'capsule-drop.json');
  });

const compoundInput=readFileSync(new URL('../examples/native-conformance/compound-flank.json',import.meta.url));
const compoundFixture=JSON.parse(compoundInput);
const compoundIds=compoundFixture.world.scene.nodes.map(n=>n.id);

function assertCompoundFlank(trace){
  equal(trace.frames.length,40);
  for(const [index,frame] of trace.frames.entries()){
    equal(frame.tick,index+1);
    deepEqual(frame.despawned,[]);
    const [compound,stopped,secondary,gap,control,early,moving,wall]=frame.poses;
    near(compound.position,[0,3,0],2e-5,'fixed compound root is not its part centre');
    near(control.position,[0,3,5],2e-5,'unrotated part control root');
    near(wall.position,[0,3,-4],2e-5,'flat dynamic-compound stop');
    const ballistic=-2+6*frame.tick/60;
    near(gap.position,[ballistic,3,1.2],2e-5,'the gap between the box and capsule is open');
    if(frame.tick<=21)near(stopped.position,[ballistic,3,0],2e-5,'approach to rotated flank');
    // Independent geometry: root yaw maps local z=.35 to world x=.35.
    // The local yaw adds another quarter turn, leaving half thickness .08
    // along world x; without it the same half thickness would be .75.
    if(frame.tick>=24)near(stopped.position,[.35-.08-.12,3,0],.02,'rotated box face');
    if(frame.tick>=16){
      near(early.position,[.35-.75-.12,3,5],.02,'without local yaw the contact arrives earlier');
      near(secondary.position,[-.2-.2-.12,3,2],.02,'offset capsule also catches its probe');
      near(moving.position,[-.02-.3-.12,3,-4],.02,'moving compound front sphere retains its local translation');
    }
  }
}

test('public World retains both faces and the open gap of a rotated compound',async()=>{
  assertCompoundFlank(await webTrace(compoundFixture));
});

test('native colliders conform for a rotated fixed compound and a moving compound',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  for(const scale of [1,.99991,1.00009]){
    const source=structuredClone(compoundFixture);
    const local=source.world.simulation.bodies[0].shape.parts[0];
    local.rotation=local.rotation.map(v=>v*scale);
    const web=await webTrace(source), native=nativeTrace(JSON.stringify(source));
    assertCompoundFlank(web);
    assertCompoundFlank(native);
    compare(native,web,compoundIds,'compound-flank.json');
  }
});

const kinematicCompoundInput=readFileSync(new URL('../examples/native-conformance/kinematic-compound.json',import.meta.url));
const kinematicCompoundFixture=JSON.parse(kinematicCompoundInput);
const kinematicCompoundIds=kinematicCompoundFixture.world.scene.nodes.map(n=>n.id);

function assertKinematicCompound(trace){
  equal(trace.format,'this-3d.native-conformance/1');
  equal(trace.frames.length,80);
  for(const [i,{tick,poses:[pusher,boxLane,sphereLane,gap,outside],despawned}] of trace.frames.entries()){
    equal(tick,i+1);
    deepEqual(despawned,[]);
    const root=-2.05+.05*Math.min(tick,60);
    near(pusher.position,[root,4,0],2e-5,`compound path and clamp at tick ${tick}`);
    near(rotatedVector(pusher.rotation,[0,0,1]),[1,0,0],2e-5,'root yaw is constant');
    near(gap.position,[0,4,0],2e-5,'gap is open even when the root traverses it');
    near(outside.position,[0,4,3],2e-5,'unchanged outer control');
    // Root yaw sends local +Z forward. Box offset .2 + its final .15
    // half-thickness + probe radius .2 gives .55 m; the second lane
    // reaches the same .55 m via .15 offset + .2 sphere + .2 probe.
    // They first touch when the root reaches x=-.55 (tick 30).
    // From tick 60 on, both spheres must coast even though root x stops.
    const expected=Math.max(0,(tick-30)*.05);
    const tolerance=tick<=30?2e-5:.002;
    near(boxLane.position,[expected,4,-1],tolerance,`rotated box push at tick ${tick}`);
    near(sphereLane.position,[expected,4,1],tolerance,`offset sphere push at tick ${tick}`);
  }
  for(const lane of [1,2]){
    const x=tick=>trace.frames[tick-1].poses[lane].position[0];
    near([(x(80)-x(60))*3],[3],.01,'both spheres coast at 3 m/s');
  }
}

test('kinematic compound pushes both occupied lanes and leaves the gap untouched',async()=>{
  assertKinematicCompound(await webTrace(kinematicCompoundFixture));
});

test('native kinematic compound contact, clamp and coast match public Web without relaxed tolerances',
  {skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
    const native=nativeTrace(kinematicCompoundInput), web=await webTrace(kinematicCompoundFixture);
    assertKinematicCompound(native);
    assertKinematicCompound(web);
    compare(native,web,kinematicCompoundIds,'kinematic-compound.json');
  });

test('same-build Web checkpoint continues the kinematic compound path and post-stop coast',async()=>{
  const {world:source}=kinematicCompoundFixture;
  const direct=await createWorld(source);
  try{
    for(let i=0;i<45;i++)direct.step();
    const restored=await createWorld(source,{snapshot:direct.checkpoint()});
    try{
      for(let tick=46;tick<=80;tick++){
        deepEqual(restored.step(),direct.step(),`receipt at tick ${tick}`);
        for(const id of kinematicCompoundIds)deepEqual(restored.pose(id),direct.pose(id),`pose ${id} at tick ${tick}`);
      }
      deepEqual(restored.checkpoint(),direct.checkpoint());
    }finally{restored.dispose();}
  }finally{direct.dispose();}
});

const railInput=readFileSync(new URL('../examples/native-conformance/prismatic-joint.json',import.meta.url));
const railFixture=JSON.parse(railInput),railIds=railFixture.world.scene.nodes.map(n=>n.id);

function assertRail(trace){
  equal(trace.frames.length,60);
  for(const frame of trace.frames){
    const {tick,poses:[guidePlus,plus,guideMinus,minus,free]}=frame;
    deepEqual(frame.despawned,[]);
    near(guidePlus.position,[-2,7,0],2e-5,'fixed positive guide');
    near(guideMinus.position,[2,7,0],2e-5,'fixed negative guide');
    near(plus.position,[-2,8,Math.min(.7,2*tick/60)],2e-5,`positive rail at tick ${tick}`);
    near(minus.position,[2,8,Math.max(-.4,-2*tick/60)],2e-5,`negative rail at tick ${tick}`);
    near(rotatedVector(plus.rotation,[0,1,0]),[0,0,1],2e-5,'local +Y is world +Z');
    near(rotatedVector(plus.rotation,[1,0,0]),[1,0,0],2e-5,'no rotation about the slider axis');
    const t=tick/60;
    near(free.position,[5,8-4.905*t*t,2*t],.025,'free body falls under the same transverse force');
  }
  ok(trace.frames.at(-1).poses[4].position[1]<3.2);
}

test('the public prismatic rail locks rotation and transverse gravity, reaching both signed stops',async()=>{
  assertRail(await webTrace(railFixture));
});

test('native prismatic rail matches the public Web pose trace at unchanged tolerances',
  {skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
    const native=nativeTrace(railInput),web=await webTrace(railFixture);
    assertRail(native);
    compare(native,web,railIds,'prismatic-joint.json');
  });

test('prismatic World preflight rejects invalid endpoints, frames, axes and limits',async()=>{
  for(const change of [
    d=>d.simulation.joints[0].axis=[0,0,0],d=>d.simulation.joints[0].axis=[0,.9,0],
    d=>d.simulation.joints[0].axis=[0,1,NaN],d=>d.simulation.joints[0].axisA=[0,1,0],
    d=>d.simulation.joints[0].limits=[.01,.5],d=>d.simulation.joints[0].limits=[-.0001,.0001],
    d=>d.simulation.joints[0].limits=[-.4,101],d=>d.simulation.joints[0].limits=[.7,-.4],
    d=>d.simulation.joints[0].limits=[-.4,.7,1],d=>delete d.simulation.joints[0].limits,
    d=>d.scene.nodes[1].rotation=[89,0,0],d=>d.simulation.joints[0].anchorB=[0,0,.01],
    d=>d.simulation.bodies[0].mode='kinematic',
    d=>d.simulation.joints[0].motor={speed:1},
  ]){
    const source=structuredClone(railFixture.world);change(source);
    await rejects(createWorld(source),/Invalid (joint|prismatic)|Prismatic joint anchors/);
  }
});

test('same-build Web slider replay rejects stale wrench batches and locks transverse force and torque',async()=>{
  const direct=await createWorld(railFixture.world);
  try{
    for(let i=0;i<10;i++)direct.step();
    const snapshot=direct.checkpoint(),restored=await createWorld(railFixture.world,{snapshot});
    try{
      const loads={wrenches:[{body:'plus',atTick:9,force:[2,1,0],torque:[0,0,.3]}]};
      await rejects(Promise.resolve().then(()=>restored.step([],loads)),/stale/);
      deepEqual(restored.checkpoint(),snapshot);
      for(let tick=10;tick<60;tick++){
        loads.wrenches[0].atTick=tick;
        const receipt=direct.step([],loads);
        deepEqual(restored.step(receipt.commands,{wrenches:receipt.wrenches}),receipt);
        deepEqual(restored.pose('plus'),direct.pose('plus'));
        const {position,rotation}=restored.pose('plus');
        near(position,[-2,8,Math.min(.7,2*(tick+1)/60)],.002,'load does not change direction or limits');
        near(rotatedVector(rotation,[1,0,0]),[1,0,0],.002,'load does not create roll');
      }
      deepEqual(restored.checkpoint(),direct.checkpoint());
    }finally{restored.dispose();}
  }finally{direct.dispose();}
});

test('direct physics rejects misaligned or unbounded sliders without allocating a joint',async()=>{
  const physics=await PhysicsWorld.create({gravity:{x:0,y:0,z:0}});
  try{
    const shape={kind:'sphere',radius:.1};
    physics.addRigidBody('guide',{position:[0,3,0],fixed:true,shape});
    physics.addRigidBody('slide',{position:[0,4,0],shape});
    const before=physics.checkpoint();
    const bad=()=>physics.addPrismaticJoint('guide','slide',[0,0,0],[0,0,0],[1,0,0],[-1,1]);
    await rejects(Promise.resolve().then(bad),/anchors and body frames/);
    const reversed=()=>physics.addPrismaticJoint('slide','guide',[0,0,0],[0,1,0],[1,0,0],[-1,1]);
    await rejects(Promise.resolve().then(reversed),/endpoints/);
    const unlimited=()=>physics.addPrismaticJoint('guide','slide',[0,1,0],[0,0,0],[1,0,0],[-Infinity,1]);
    await rejects(Promise.resolve().then(unlimited),/limits/);
    deepEqual(physics.checkpoint(),before);
    const joint=physics.addPrismaticJoint('guide','slide',[0,1,0],[0,0,0],[.99991,0,0],[-.4,.7]);
    ok(joint.limitsEnabled());
    near([joint.limitsMin(),joint.limitsMax()],[-.4,.7],2e-7,'stored f32 stops');
  }finally{physics.dispose();}
});

const collisionInput=readFileSync(new URL('../examples/native-conformance/collision-groups.json',import.meta.url));
const collisionFixture=JSON.parse(collisionInput);
function assertCollisionGroups(trace){
  const at=(lane,tick)=>trace.frames[tick-1].poses.find(p=>p?.id===lane+'-ball').position;
  // No contact before x = -(.1 + .2). In all lanes v = +4 m/s.
  for(const [lane,z] of [['match',0],['one-way',4],['default',8],['explicit',12]]){
    near(at(lane,12),[-1.2,2,z],2e-5,lane+' pre-contact');
    if(lane==='one-way')near(at(lane,60),[2,2,z],2e-5,'ball with only one mask direction passing');
    else near(at(lane,60),[-.3,2,z],.005,lane+' contact stop');
  }
  for(const {poses} of trace.frames){
    // Compare relative trajectories exactly, not just matching final poses.
    equal(poses[5].position[0],poses[7].position[0]);
  }
}
test('mutual collision masks stop a ball; one-way mask overlap does not',async()=>{
  assertCollisionGroups(await webTrace(collisionFixture));
});
test('native collision masks match the public web world at each tick',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(collisionInput);
  assertCollisionGroups(native);
  compare(native,await webTrace(collisionFixture),collisionFixture.world.scene.nodes.map(n=>n.id),'collision-groups.json');
});
test('collision masks reject malformed values before construction; checkpoint preserves filtered pairs',async()=>{
  for(const groups of [null, 65535, [1], [1,2,3], [1,-1], [65536,1], [1,1.5], ['1',1]]){
    const fixture=structuredClone(collisionFixture);
    fixture.world.simulation.bodies[0].collisionGroups=groups;
    await rejects(createWorld(fixture.world),/collisionGroups/);
    if(process.env.THIS_3D_NATIVE_RUNNER){
      const error=spawnSync(process.env.THIS_3D_NATIVE_RUNNER,[],{
        input: JSON.stringify(fixture),encoding:'utf8',timeout:10000
      });
      equal(error.status,1,error.stderr);
      equal(error.stdout,'');
    }
  }
  const doc=collisionFixture.world;
  const original=await createWorld(doc);
  try{
    // A geometrical query still sees the wall that will not contact this ball.
    equal(original.raycast({origin:[-1,2,4],direction:[1,0,0],maxDistance:2}).id,'one-way-wall');
    for(let i=0;i<20;i++)original.step(); // Before impact in all lanes.
    const snapshot=original.checkpoint();
    const different=structuredClone(doc);
    different.simulation.bodies[2].collisionGroups=[32768,2];
    different.simulation.bodies[3].collisionGroups=[2,32768];
    await rejects(createWorld(different,{snapshot}),/does not match/);
    const replay=await createWorld(doc,{snapshot});
    try{
      for(let i=20;i<60;i++){
        deepEqual(replay.step(),original.step());
        for(const {id} of doc.scene.nodes)deepEqual(replay.pose(id),original.pose(id));
      }
    }finally{replay.dispose();}
  }finally{original.dispose();}
});


test('direct PhysicsWorld rejects invalid masks without consuming the body ID',async()=>{
  const physics=await PhysicsWorld.create();
  try{
    const spec={shape:{kind:'sphere',radius:.2},position:[0,2,0]};
    for(const groups of [Array(2), [1,NaN], {}, [1,Infinity]]){
      const error=()=>physics.addRigidBody('ball',{...spec,collisionGroups:groups});
      // This call is synchronous; world state remains usable after rejection.
      assertThrows(error,/collisionGroups/);
    }
    physics.addRigidBody('ball',{...spec,collisionGroups:[0,65535]});
  }finally{physics.dispose();}
});

const sensorsInput=readFileSync(new URL('../examples/native-conformance/sensors.json',import.meta.url));
const sensorsFixture=JSON.parse(sensorsInput);
function assertSensorScenario(trace){
  const flattened=trace.frames.flatMap(frame=>(frame.sensorEvents??[]).map(event=>({tick:frame.tick,...event})));
  const expected=[
    [1,'a-drop-zone','drop','enter'],[1,'z-drop-zone','drop','enter'],
    [3,'a-drop-zone','drop','exit'],[3,'z-drop-zone','drop','exit'],
    [24,'kin-zone','dual','enter'],[24,'probe','probe-ball','enter'],
    [37,'kin-zone','dual','exit'],[37,'probe','probe-ball','exit'],
  ].map(([tick,sensor,body,kind])=>({tick,sensor,body,kind}));
  // X travels from -2 to +2 at 4 m/s. Box + sphere reach .43 m from center;
  // the sideways capsule + compound sphere reach .15+sqrt(.28²-.05²)
  // = .4255 m. The adjacent commit samples straddle both analytic thresholds.
  deepEqual(flattened,expected);
  const x=id=>trace.frames.at(-1).poses.find(p=>p?.id===id).position[0];
  for(const id of ['probe-ball','filtered-ball','dual'])ok(Math.abs(x(id)-2)<2e-5);
  ok(Math.abs(x('solid-ball')+.43)<.005);
}
test('portable sensor fixture distinguishes traversable, filtered and solid controls',async()=>{
  assertSensorScenario(await webTrace(sensorsFixture));
});
test('native sampled sensors match Web pose transitions on every accepted tick',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(sensorsInput);
  assertSensorScenario(native);
  compare(native,await webTrace(sensorsFixture),sensorsFixture.world.scene.nodes.map(n=>n.id),'sensors.json');
});

test('the installed Web sensor scenario resumes from an occupied sampled checkpoint',async()=>{
  const doc=sensorsFixture.world,world=await createWorld(doc);
  let replay;
  try{
    for(let i=0;i<28;i++)world.step();
    replay=await createWorld(doc,{snapshot:world.checkpoint()});
    const receipts=[];
    for(let i=28;i<60;i++){
      const expected=world.step();
      deepEqual(replay.step(),expected);
      for(const {id} of doc.scene.nodes)deepEqual(replay.pose(id),world.pose(id));
      receipts.push(...(expected.sensorEvents??[]));
    }
    deepEqual(receipts.map(e=>e.kind),['exit','exit']);
  }finally{world.dispose();replay?.dispose();}
});

const rayInput=readFileSync(new URL('../examples/native-conformance/rays.json',import.meta.url));
const rayFixture=JSON.parse(rayInput);
const specsInOrder=rayFixture.rays.slice().sort((a,b)=>a.tick-b.tick||(a.id<b.id?-1:1));
function assertRayGeometry(rays){
  const expected=[
    ['before-lift',0,null],['blocked-range',0,null],['excluded-all',0,null],
    ['excluding-first',0,['z-tie',2.75,[-.25,3,-4],[-1,0,0]]],['filtered-rotated-gap',0,null],
    ['filtered-rotated-side',0,['compound',2.6,[-.4,4,2],[-1,0,0]]],['gap',0,null],
    ['inside',0,['compound',.4,[.4,4,2],[-1,0,0]]],
    ['mode-gap',0,null],['side',0,['compound',2.6,[-.4,4,2],[-1,0,0]]],
    ['tie',0,['a-tie',2.75,[-.25,3,-4],[-1,0,0]]],
    ['ball-part',3,['compound',2.75,[-.25,2,2],[-1,0,0]]],
    ['floor',3,null],['filtered-lift',4,['lift',.75,[3.75,3,9],[-1,0,0]]],['later',4,['lift',.75,[3.75,3,9],[-1,0,0]]],
  ];
  equal(rays.length,expected.length);
  for(const [i,[id,tick,hit]] of expected.entries()){
    const actual=rays[i];
    equal(actual.id,id);equal(actual.tick,tick);
    if(!hit){equal(actual.hit,null,id);continue;}
    const [body,distance,position,normal]=hit;
    equal(actual.hit.id,body,id);equal(actual.hit.tick,tick,id);
    ok(Math.abs(actual.hit.distance-distance)<2e-6,id);
    near(actual.hit.position,position,2e-6,id+' hit position');
    near(actual.hit.normal,normal,2e-6,id+' face normal');
  }
}
async function webRaySamples(){
  const world=await createWorld(rayFixture.world);
  try{
    const rays=[];
    for(const {id,tick,...query} of specsInOrder){
      while(world.tick<tick)world.step();
      const before=world.checkpoint();
      rays.push({id,tick,hit:world.raycast(query)??null});
      deepEqual(world.checkpoint(),before,'ray must not change committed world: '+id);
    }
    const restored=await createWorld(rayFixture.world,{snapshot:world.checkpoint()});
    try{
      for(const {id,tick,...query} of specsInOrder.filter(q=>q.tick===world.tick)){
        deepEqual({id,tick,hit:restored.raycast(query)??null},rays.find(row=>row.id===id));
      }
    }finally{restored.dispose();}
    return rays;
  }finally{world.dispose();}
}
test('World ray geometry checks rotated compound gap, lexical tie, sensor, floor and live motion',async()=>{
  assertRayGeometry(await webRaySamples());
});
test('native ray fixture matches Web committed collider geometry without mutating poses',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(rayInput);
  const {rays,...unqueried}=rayFixture;
  deepEqual(native.frames,nativeTrace(JSON.stringify(unqueried)).frames);
  assertRayGeometry(native.rays);
  const web=await webRaySamples();
  for(const [i,nativeSample] of native.rays.entries()){
    const webSample=web[i];
    equal(nativeSample.id,webSample.id);equal(nativeSample.tick,webSample.tick);
    if(!webSample.hit){equal(nativeSample.hit,null);continue;}
    equal(nativeSample.hit.id,webSample.hit.id);
    const label='cross-backend '+webSample.id;
    ok(Math.abs(nativeSample.hit.distance-webSample.hit.distance)<5e-6,label+' distance');
    near(nativeSample.hit.position,webSample.hit.position,5e-6,label+' position');
    near(nativeSample.hit.normal,webSample.hit.normal,2e-6,label+' normal');
  }
});

const badRayFilters=[
  {mode:'visual'}, {mode:null}, {excludeBodyIds:null}, {excludeBodyIds:['missing']},
  {excludeBodyIds:['a-tie','a-tie']}, {excludeBodyIds:Array(257).fill('a-tie')},
];
test('World refuses invalid ray filters without mutating checkpoint state',async()=>{
  const world=await createWorld(rayFixture.world);
  try{
    const before=world.checkpoint();
    const query={origin:[-3,3,-4],direction:[1,0,0],maxDistance:9};
    for(const filter of badRayFilters)assertThrows(()=>world.raycast({...query,...filter}));
    equal(world.raycast(query)?.id,'a-tie');
    deepEqual(world.checkpoint(),before);
  }finally{world.dispose();}
});
test('native ray fixture refuses invalid mode and exclusions',{skip:!process.env.THIS_3D_NATIVE_RUNNER},()=>{
  for(const filter of badRayFilters){
    const fixture={...rayFixture,rays:[{id:'bad',tick:0,origin:[-3,3,-4],direction:[1,0,0],maxDistance:9,...filter}]};
    const run=spawnSync(process.env.THIS_3D_NATIVE_RUNNER,[],{input:JSON.stringify(fixture),encoding:'utf8',timeout:10000});
    equal(run.status,1,JSON.stringify(filter));
    equal(run.stdout,'');
    ok(/native (ray|fixture)/i.test(run.stderr),run.stderr);
  }
});

const overlapInput=readFileSync(new URL('../examples/native-conformance/sphere-overlaps.json',import.meta.url));
const overlapFixture=JSON.parse(overlapInput);
function assertOverlapGeometry(samples){
  const fixed=(id,...parts)=>({id,mode:'fixed',parts});
  // The root rotates the local box offset +1 to world Y=4; the nested
  // second quarter-turn puts its long half extent back along X.
  const oracle={
    'before':[],gap:[],'both-parts':[fixed('compound',0,1)],'rotated-box':[fixed('compound',0)],
    'outside-box':[],'tangent-ball':[fixed('compound',1)],'inside-ball':[fixed('compound',1)],
    'outside-ball':[],'full-tie':[fixed('a-tie',0),fixed('z-tie',0)],limited:[fixed('a-tie',0)],
    excluded:[fixed('z-tie',0)],sensor:[],floor:[],'large-interior':[fixed('large',0)],
    later:[{id:'lift',mode:'kinematic',parts:[0]}],'mode-filter':[],
  };
  const expected=overlapFixture.overlapSpheres.slice()
    .sort((a,b)=>a.tick-b.tick||(a.id<b.id?-1:1))
    .map(({id,tick})=>({id,tick,hits:oracle[id],truncated:id==='limited'}));
  deepEqual(samples,expected);
}
async function webOverlapSamples(){
  const world=await createWorld(overlapFixture.world);
  try{
    const samples=[];
    for(const {id,tick,...query} of overlapFixture.overlapSpheres.slice().sort((a,b)=>a.tick-b.tick||(a.id<b.id?-1:1))){
      while(world.tick<tick)world.step();
      const checkpoint=world.checkpoint();
      samples.push({id,...world.overlapSphere(query)});
      deepEqual(world.checkpoint(),checkpoint);
    }
    const restored=await createWorld(overlapFixture.world,{snapshot:world.checkpoint()});
    try{
      const {id,tick,...query}=overlapFixture.overlapSpheres.find(q=>q.id==='later');
      deepEqual({id,...restored.overlapSphere(query)},samples.find(q=>q.id===id));
    }finally{restored.dispose();}
    return samples;
  }finally{world.dispose();}
}
test('World overlap geometry checks both compound parts, hole, boundary, large solid and committed motion',async()=>{
  assertOverlapGeometry(await webOverlapSamples());
});
test('native scheduled sphere overlaps match Web without mutating native frames',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(overlapInput);
  const {overlapSpheres,...unqueried}=overlapFixture;
  deepEqual(native.frames,nativeTrace(JSON.stringify(unqueried)).frames);
  assertOverlapGeometry(native.overlapSpheres);
  deepEqual(native.overlapSpheres,await webOverlapSamples());
});

const sweepInput=readFileSync(new URL('../examples/native-conformance/sphere-sweeps.json',import.meta.url));
const sweepFixture=JSON.parse(sweepInput);
const sweepSpecs=sweepFixture.sweepSpheres.slice().sort((a,b)=>a.tick-b.tick||(a.id<b.id?-1:1));
function assertSweepGeometry(samples){
  // Axial contacts follow expanded planes, off-axis ball uses a 3-4-5
  // triangle on the Minkowski ball (R=.35, z=.21, upstream x=-.28).
  const minusX=[-1,0,0],oracle={
    'true-overlap-wins':['omega',0,0,[-.5000005,5.25,-8],null],
    'near-gap-cast':['alpha',0,0,[-.5000005,5.25,-8],minusX],
    side:['compound',0,2.5,[-.5,4,2],minusX],
    'oblique-ball':['compound',1,1.72,[-.28,2,2.21],[-.8,0,.6]],
    'tangent-start':['compound',1,0,[.375,2,2],null],
    'inside-out':['compound',1,0,[.3,2,2],null],
    'bounded-inside':['large',0,0,[16,8,2],null],
    tie:['a-tie',0,2.625,[-.375,3,-4],minusX],
    excluded:['z-tie',0,2.625,[-.375,3,-4],minusX],
    later:['lift',0,.625,[3.625,3,9],minusX],
    thin:['slab',0,1.88,[-.12,3,5],minusX],
  };
  equal(samples.length,sweepSpecs.length);
  for(const [i,{id,tick,maxDistance}] of sweepSpecs.entries()){
    const s=samples[i],expected=oracle[id];
    equal(s.id,id);equal(s.tick,tick);
    if(!expected){equal(s.hit,null,id);continue;}
    const [target,part,distance,center,normal]=expected;
    equal(s.hit.id,target,id);equal(s.hit.part,part,id);equal(s.hit.tick,tick);
    equal(s.hit.mode,id==='later'?'kinematic':'fixed');
    equal(s.hit.initialOverlap,normal===null);
    ok(s.hit.distance<=maxDistance&&Math.abs(s.hit.distance-distance)<(id==='side'?5e-4:1e-5),id+' distance');
    near(s.hit.center,center,id==='side'?5e-4:1e-5,id+' center');
    if(normal)near(s.hit.normal,normal,id==='side'?1.5e-3:id==='near-gap-cast'?6e-4:2e-5,id+' normal');
    else equal(s.hit.normal,null);
  }
}
async function webSweepSamples(){
  const world=await createWorld(sweepFixture.world);
  try{
    const samples=[];
    for(const {id,tick,...query} of sweepSpecs){
      while(world.tick<tick)world.step();
      const checkpoint=world.checkpoint();
      samples.push({id,tick,hit:world.sweepSphere(query)??null});
      deepEqual(world.checkpoint(),checkpoint);
    }
    const restored=await createWorld(sweepFixture.world,{snapshot:world.checkpoint()});
    try{
      const {id,tick,...query}=sweepSpecs.find(q=>q.id==='later');
      deepEqual({id,tick,hit:restored.sweepSphere(query)},samples.find(q=>q.id===id));
    }finally{restored.dispose();}
    return samples;
  }finally{world.dispose();}
}
test('World sweep geometry checks analytic impacts and real initial overlap',async()=>{
  assertSweepGeometry(await webSweepSamples());
});
test('native scheduled sphere sweeps match Web committed geometry without changing native frames',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(sweepInput);
  const {sweepSpheres,...unqueried}=sweepFixture;
  deepEqual(native.frames,nativeTrace(JSON.stringify(unqueried)).frames);
  assertSweepGeometry(native.sweepSpheres);
  const web=await webSweepSamples();
  for(const [i,nativeSample] of native.sweepSpheres.entries()){
    const expected=web[i];
    equal(nativeSample.id,expected.id);equal(nativeSample.tick,expected.tick);
    if(!expected.hit){equal(nativeSample.hit,null);continue;}
    const {distance,center,normal,...keys}=nativeSample.hit;
    const {distance:d,center:c,normal:n,...other}=expected.hit;
    deepEqual(keys,other);
    ok(Math.abs(distance-d)<1e-5,nativeSample.id+' distance');
    near(center,c,1e-5,nativeSample.id+' center');
    if(n)near(normal,n,nativeSample.id==='side'?1.5e-3:nativeSample.id==='near-gap-cast'?6e-4:3e-5,nativeSample.id+' normal');
    else equal(normal,null);
  }
});

const cylinderInput=readFileSync(new URL('../examples/native-conformance/cylinder-colliders.json',import.meta.url));
const cylinderFixture=JSON.parse(cylinderInput);
function assertCylinder(rays,overlapSpheres){
  // Independent solid cylinder oracle: flat ends at Y±.75, radial
  // section x²+z²=.25 (so z=.3 gives |x|=.4); local rotation maps +Y to -X.
  const oracle={
    'axial-cap':['axis',2.25,[0,4.75,0],[0,1,0]],'compound-cap':['compound',2.25,[7.75,4,0],[1,0,0]],
    'radial-side':['axis',1.6,[-.4,4,.3],[-.8,0,.6]],after:['moving',2.25,[12,4.75,1],[0,1,0]],
  };
  equal(rays.length,cylinderFixture.rays.length);
  for(const s of rays){
    const row=oracle[s.id];
    if(!row){equal(s.hit,null,s.id);continue;}
    const [id,distance,position,normal]=row;
    equal(s.hit.id,id);equal(s.hit.tick,s.tick);
    ok(Math.abs(s.hit.distance-distance)<1e-4,s.id+' distance: '+s.hit.distance);
    near(s.hit.position,position,1e-4,s.id+' position');
    near(s.hit.normal,normal,s.id==='radial-side'?5e-3:2e-5,s.id+' normal');
  }
  const fixed=(id,parts)=>[{id,mode:'fixed',parts}];
  const overlaps={'cap-hit':fixed('axis',[0]),'radial-hit':fixed('axis',[0]),
    'compound-cylinder':fixed('compound',[1]),after:[{id:'moving',mode:'kinematic',parts:[0]}]};
  equal(overlapSpheres.length,cylinderFixture.overlapSpheres.length);
  for(const s of overlapSpheres){
    deepEqual(s.hits,overlaps[s.id]??[],s.id);
    equal(s.truncated,false);
  }
}
async function webCylinderSamples(){
    const rows={};
    for(const key of ['rays','overlapSpheres']){
      // Independently drive each schedule from accepted commits of a fresh world.
      const current=await createWorld(cylinderFixture.world);
      try{
        const list=cylinderFixture[key].slice().sort((a,b)=>a.tick-b.tick||(a.id<b.id?-1:1));
        rows[key]=[];
        for(const {id,tick,...query} of list){
          while(current.tick<tick)current.step();
          const before=current.checkpoint();
          rows[key].push(key==='rays'?{id,tick,hit:current.raycast(query)??null}:{id,...current.overlapSphere(query)});
          deepEqual(current.checkpoint(),before);
        }
        const {id,tick,...query}=list.at(-1),restored=await createWorld(cylinderFixture.world,{snapshot:current.checkpoint()});
        try{
          deepEqual(key==='rays'?{id,tick,hit:restored.raycast(query)??null}:{id,...restored.overlapSphere(query)},rows[key].at(-1));
        }finally{restored.dispose();}
      }finally{current.dispose();}
    }
    return rows;
}
test('explicit World cylinder colliders have flat caps, a round radial section, and committed local rotation',async()=>{
  const {rays,overlapSpheres}=await webCylinderSamples();
  assertCylinder(rays,overlapSpheres);
});
test('native cylinder ray and overlap observations match the bounded Web fixture',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(cylinderInput),web=await webCylinderSamples();
  assertCylinder(native.rays,native.overlapSpheres);
  deepEqual(native.overlapSpheres,web.overlapSpheres);
  for(const [i,s] of native.rays.entries()){
    const row=web.rays[i];
    equal(s.id,row.id);equal(s.tick,row.tick);equal(s.hit?.id,row.hit?.id);
    if(!s.hit){equal(row.hit,null);continue;}
    ok(Math.abs(s.hit.distance-row.hit.distance)<1e-4,s.id);
    near(s.hit.normal,row.hit.normal,2e-3,s.id+' normal');
  }
});

test('native and Web agree with the rotated capsule cap oracle without mutating frame state',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const input=readFileSync(new URL('../examples/native-conformance/sphere-capsule-caps.json',import.meta.url));
  const fixture=JSON.parse(input);
  const {sweepSpheres,...unqueried}=fixture;
  const native=nativeTrace(input);
  deepEqual(native.frames,nativeTrace(Buffer.from(JSON.stringify(unqueried))).frames);
  const world=await createWorld(fixture.world);
  try{
    const before=world.checkpoint();
    for(const sign of [-1,1]){
      const key=sign===1?'cap':'negative-cap';
      const {id,tick,...query}=sweepSpheres.find(q=>q.id===key);
      const n=native.sweepSpheres.find(q=>q.id===id).hit,w=world.sweepSphere(query);
      const center=[-sign*1.3*Math.SQRT1_2,5+sign*1.3*Math.SQRT1_2,-.4];
      const normal=[-sign*.6*Math.SQRT1_2,sign*.6*Math.SQRT1_2,-.8];
      for(const hit of [n,w]){
        equal(hit.id,'capsule');equal(hit.tick,tick);equal(hit.initialOverlap,false);
        ok(Math.abs(hit.distance-2.6)<5e-6);
        near(hit.center,center,5e-6,'center at impact');
        near(hit.normal,normal,5e-6,'capsule normal');
      }
    }
    const lookup=id=>native.sweepSpheres.find(q=>q.id===id).hit;
    equal(lookup('aabb-only'),null);
    equal(lookup('inside-signed').initialOverlap,true);
    equal(lookup('outside-signed').initialOverlap,false);
    ok(Math.abs(lookup('seam').distance-2.5)<5e-4);
    deepEqual(world.checkpoint(),before);
  }finally{world.dispose();}
});

test('of two capsules a hair from a tangent the nearer answers, at the distance of the geometry',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const base=JSON.parse(readFileSync(new URL('../examples/native-conformance/sphere-capsule-contenders.json',import.meta.url)));
  for(const kind of ['cap','side','tie']){
    const fixture=structuredClone(base);
    const [a,b]=fixture.world.scene.nodes;
    if(kind==='side'){a.position[2]=.0005;b.position=[.625,6.375,0];}
    if(kind==='tie') b.position=[...a.position];
    const native=nativeTrace(Buffer.from(JSON.stringify(fixture)));
    const {sweepSpheres,...unqueried}=fixture;
    deepEqual(native.frames,nativeTrace(Buffer.from(JSON.stringify(unqueried))).frames);
    const world=await createWorld(fixture.world);
    try{
      const before=world.checkpoint();
      const web=sweepSpheres.map(({id,tick,...query})=>world.sweepSphere(query));
      deepEqual(world.checkpoint(),before);
      for(const rows of [sweepSpheres.map(({id})=>native.sweepSpheres.find(row=>row.id===id).hit),web]){
        const [leader,alone,alternate]=rows;
        equal(leader.id,'a');equal(alone.id,'a');equal(alternate.id,'b');
        const exact=3+Math.fround(a.position[2])-Math.sqrt(.625**2-.375**2-Math.fround(a.position[0])**2);
        // Closing by 1.6 mm a metre, a nanometre of gap is half a micrometre of travel.
        ok(Math.abs(alone.distance-exact)<1e-6);
        equal(leader.distance,alone.distance);
        if(kind==='tie') equal(alone.distance,alternate.distance);
        else ok(leader.distance<alternate.distance && Math.abs(alternate.distance-3)<4e-5);
        near(leader.center,[0,6.375,-3+leader.distance],1e-12,'impact center');
        near(leader.normal,[.8,.6,-.0016],1e-4,'away from the cap');
      }
    }finally{world.dispose();}
  }
});

// Oriented box and capsule volumes: overlaps and sweeps, against one fixture of
// bodies placed so that every expected answer can be written by hand.
const volumeInput=readFileSync(new URL('../examples/native-conformance/volume-queries.json',import.meta.url));
const volumeFixture=JSON.parse(volumeInput);
const VOLUME_KINDS=[['overlapBoxes','overlapBox'],['overlapCapsules','overlapCapsule'],['sweepBoxes','sweepBox'],['sweepCapsules','sweepCapsule']];
const scheduled=specs=>specs.slice().sort((a,b)=>a.tick-b.tick||(a.id<b.id?-1:1));
// Declared bands. Flat: a face of the moving volume against a face of the target. Curved: a sphere, a
// capsule or an edge is involved, and the cast is iterative.
const FLAT={distance:2e-4,normal:1e-3}, CURVED={distance:2e-3,normal:5e-3};
function assertVolumeGeometry(samples,label){
  const r=Math.SQRT1_2, X=[1,0,0], T=[r,0,-r], every=['a-tie','ball','blade','compound','lift','pill','tilted','wall','z-tie'];
  // Overlaps: the bodies touched, in ID order, with the parts of each. Pairs named touch/clear straddle a surface by 1 mm.
  const overlaps={
    overlapBoxes:{'wall-touch':['wall'],'wall-clear':[],'tilted-aabb-only':[],'tilted-face-touch':['tilted'],'tilted-face-clear':[],
      'compound-both':[['compound',[0,1]]],'compound-top':[['compound',[1]]],'blade-touch':['blade'],'blade-clear':[],
      seam:['a-tie','z-tie'],'seam-excluded':['z-tie'],everything:every.map(id=>id==='compound'?[id,[0,1]]:id),
      'everything-capped':['a-tie','ball','blade'],'everything-kinematic':['lift'],'lift-before':[],'lift-after':['lift'],'lift-left':[],'gate-only':[]},
    overlapCapsules:{'wall-touch':['wall'],'wall-clear':[],'pill-touch':['pill'],'pill-clear':[],'ball-tip-touch':['ball'],'ball-tip-clear':[],
      'compound-top':[['compound',[1]]],'compound-top-clear':[],everything:every.map(id=>id==='compound'?[id,[0,1]]:id),
      'everything-fixed-less':['a-tie','ball','blade',['compound',[0,1]],'tilted']},
  };
  // Sweeps along -x from x = 3 unless said otherwise: [body, part, distance, normal, band]. The distance is the gap
  // between the two shapes along the travel, from their dimensions.
  const sweeps={
    sweepBoxes:{'wall-face':['wall',0,3-.5-.2,X,FLAT],'wall-turned':['wall',0,3-.5-.2*Math.SQRT2,X,FLAT],
      'tilted-face':['tilted',0,3-((.5+.1*Math.SQRT2)/r-.3),T,FLAT],'ball-flat':['ball',0,3-.5-.2,X,CURVED],'pill-flat':['pill',0,3-.3-.2,X,CURVED],
      'compound-box':['compound',0,3-.25-.1,X,FLAT],'compound-sphere':['compound',1,3-.25-.1,X,CURVED],'blade-long':['blade',0,30-.004-.2,X,FLAT],
      tie:['a-tie',0,2.3,X,FLAT],'tie-excluded':['z-tie',0,2.3,X,FLAT],initial:['wall',0,0,null,FLAT],
      'lift-after':['lift',0,2.3,X,FLAT],'through-the-gate':['wall',0,5-.5-.2,[-1,0,0],FLAT]},
    sweepCapsules:{'wall-upright':['wall',0,3-.5-.2,X,FLAT],'wall-lying':['wall',0,3-.5-.3-.2,X,CURVED],
      'tilted-face':['tilted',0,3-((.5+.1)/r-.3),T,FLAT],'ball-upright':['ball',0,3-.5-.2,X,CURVED],'pill-side':['pill',0,3-.3-.2,X,CURVED],
      'pill-crossed':['pill',0,3-.3-.2,X,CURVED],'compound-sphere':['compound',1,3-.25-.2,X,CURVED],'blade-long':['blade',0,30-.004-.2,X,FLAT],
      // A lying capsule touches both blocks of the seam along one line: either may be the nearer by a hair.
      tie:[['a-tie','z-tie'],0,2.3,X,CURVED],initial:['wall',0,0,null,FLAT],'lift-after':['lift',0,2.3,X,FLAT]},
  };
  const worst={flat:0,curved:0,flatAt:'',curvedAt:''};
  for(const [field] of VOLUME_KINDS){
    const specs=scheduled(volumeFixture[field]), got=samples[field];
    equal(got.length,specs.length,label+' '+field);
    for(const [i,spec] of specs.entries()){
      const sample=got[i], name=label+' '+field+' '+spec.id;
      equal(sample.id,spec.id,name);equal(sample.tick,spec.tick,name);
      if(field.startsWith('overlap')){
        const expected=overlaps[field][spec.id];
        ok(expected,name+': no expectation written');
        deepEqual(sample.hits.map(hit=>[hit.id,hit.parts]),expected.map(entry=>Array.isArray(entry)?entry:[entry,[0]]),name);
        equal(sample.truncated,spec.id==='everything-capped',name);
        for(const hit of sample.hits)equal(hit.mode,hit.id==='lift'?'kinematic':'fixed',name);
        continue;
      }
      const expected=sweeps[field][spec.id];
      if(!expected){equal(sample.hit,null,name+' misses');continue;}
      const [target,part,distance,normal,band]=expected, hit=sample.hit;
      ok(hit,name+' hits');
      ok(Array.isArray(target)?target.includes(hit.id):hit.id===target,name+' body '+hit.id);
      equal(hit.part,part,name);equal(hit.tick,spec.tick,name);equal(hit.mode,hit.id==='lift'?'kinematic':'fixed',name);
      equal(hit.initialOverlap,normal===null,name);
      const error=Math.abs(hit.distance-distance);
      ok(error<=band.distance&&hit.distance<=spec.maxDistance,name+' distance '+hit.distance+' for '+distance);
      const length=Math.hypot(...spec.direction);
      near(hit.center,spec.center.map((value,k)=>value+spec.direction[k]/length*hit.distance),1e-9,name+' centre is the start moved by the distance');
      if(normal)near(hit.normal,normal,band.normal,name+' normal');else equal(hit.normal,null,name);
      const kind=band===FLAT?'flat':'curved';
      if(error>worst[kind]){worst[kind]=error;worst[kind+'At']=field+' '+spec.id;}
    }
  }
  return worst;
}
async function webVolumeSamples(fixture=volumeFixture){
  const world=await createWorld(fixture.world);
  try{
    const samples={}, all=VOLUME_KINDS.flatMap(([field,method])=>scheduled(fixture[field]??[]).map(spec=>({field,method,spec})))
      .sort((a,b)=>a.spec.tick-b.spec.tick);
    for(const [field] of VOLUME_KINDS)samples[field]=[];
    const ask=(target,{method,spec:{id,tick,...query}})=>method.startsWith('overlap')
      ?{id,tick,...(({hits,truncated})=>({hits,truncated}))(target[method](query))}:{id,tick,hit:target[method](query)??null};
    let half;
    for(const entry of all){
      // Taken once the first batch is answered, to ask it again of a restored world.
      if(entry.spec.tick>0&&!half)half={snapshot:world.checkpoint(),asked:all.filter(other=>other.spec.tick===0)};
      while(world.tick<entry.spec.tick)world.step();
      const checkpoint=world.checkpoint();
      samples[entry.field].push(ask(world,entry));
      deepEqual(world.checkpoint(),checkpoint,'a volume query changes nothing');
    }
    // Before and after a checkpoint: restored worlds give the same answers, at tick 0 and at the last tick.
    const last=await createWorld(fixture.world,{snapshot:world.checkpoint()});
    try{
      for(const entry of all.filter(other=>other.spec.tick===world.tick))
        deepEqual(ask(last,entry),samples[entry.field].find(sample=>sample.id===entry.spec.id&&sample.tick===entry.spec.tick),'restored '+entry.spec.id);
    }finally{last.dispose();}
    if(half){
      const first=await createWorld(fixture.world,{snapshot:half.snapshot});
      try{
        for(const entry of half.asked)
          deepEqual(ask(first,entry),samples[entry.field].find(sample=>sample.id===entry.spec.id&&sample.tick===0),'restored '+entry.spec.id);
      }finally{first.dispose();}
    }
    return samples;
  }finally{world.dispose();}
}
// What two runners must agree on: the same bodies, parts and flags, and distances inside the declared band.
function volumeDifference(native,web){
  for(const [field] of VOLUME_KINDS){
    const a=native[field]??[], b=web[field]??[];
    if(a.length!==b.length)return field+': '+a.length+' samples for '+b.length;
    for(const [i,sample] of a.entries()){
      const other=b[i], name=field+' '+sample.id;
      if(sample.id!==other.id||sample.tick!==other.tick)return name+': not the same query';
      if(field.startsWith('overlap')){
        if(JSON.stringify([sample.hits,sample.truncated])!==JSON.stringify([other.hits,other.truncated]))return name+': '+JSON.stringify(sample.hits)+' for '+JSON.stringify(other.hits);
        continue;
      }
      if(!sample.hit||!other.hit){if(sample.hit||other.hit)return name+': one hits, the other misses';continue;}
      const {id,distance,center,normal,...flags}=sample.hit, {id:otherId,distance:d,center:c,normal:n,...otherFlags}=other.hit;
      const curved=sample.id==='tie'&&field==='sweepCapsules';
      if(JSON.stringify(flags)!==JSON.stringify(otherFlags)||(id!==otherId&&!curved))return name+': '+JSON.stringify({id,...flags})+' for '+JSON.stringify({id:otherId,...otherFlags});
      if(Math.abs(distance-d)>CURVED.distance)return name+': distance '+distance+' for '+d;
      if(!normal!==!n||(normal&&Math.hypot(...normal.map((value,k)=>value-n[k]))>CURVED.normal))return name+': normal '+normal+' for '+n;
    }
  }
  return null;
}
test('World box and capsule volumes: overlaps and sweeps at the distances written by hand, before and after a checkpoint',async()=>{
  const web=await webVolumeSamples(), worst=assertVolumeGeometry(web,'Web');
  console.log('Web volume sweeps: largest error '+(worst.flat*1e6).toFixed(2)+' µm on flat contacts ('+worst.flatAt+'), '+(worst.curved*1e6).toFixed(0)+' µm on curved ones ('+worst.curvedAt+')');
  equal(volumeDifference(web,web),null);
  // The comparison has teeth: a volume 1 % larger, or a filter left out, is a difference.
  const mutate=edit=>{const copy=structuredClone(volumeFixture);edit(copy);return copy;};
  const larger=await webVolumeSamples(mutate(fixture=>{for(const [field] of VOLUME_KINDS)for(const spec of fixture[field]){
    if(spec.halfExtents)spec.halfExtents=spec.halfExtents.map(value=>value*1.01);else spec.radius*=1.01;}}));
  ok(volumeDifference(larger,web)!==null,'a scaled volume goes unseen');
  const unfiltered=await webVolumeSamples(mutate(fixture=>{for(const [field] of VOLUME_KINDS)for(const spec of fixture[field])delete spec.mode;}));
  ok(/everything-kinematic/.test(volumeDifference(unfiltered,web)),volumeDifference(unfiltered,web));
  const unexcluded=await webVolumeSamples(mutate(fixture=>{for(const [field] of VOLUME_KINDS)for(const spec of fixture[field])delete spec.excludeBodyIds;}));
  ok(/seam-excluded/.test(volumeDifference(unexcluded,web)),volumeDifference(unexcluded,web));
});
test('native scheduled box and capsule volumes match the Web world inside the declared bands',{skip:!process.env.THIS_3D_NATIVE_RUNNER},async()=>{
  const native=nativeTrace(volumeInput), web=await webVolumeSamples();
  // Asking changes no native frame.
  const {overlapBoxes,overlapCapsules,sweepBoxes,sweepCapsules,...unqueried}=volumeFixture;
  deepEqual(native.frames,nativeTrace(JSON.stringify(unqueried)).frames);
  const worst=assertVolumeGeometry(native,'native');
  console.log('native volume sweeps: largest error '+(worst.flat*1e6).toFixed(2)+' µm on flat contacts ('+worst.flatAt+'), '+(worst.curved*1e6).toFixed(0)+' µm on curved ones ('+worst.curvedAt+')');
  equal(volumeDifference(native,web),null);
  let apart=0;
  for(const field of ['sweepBoxes','sweepCapsules'])for(const [i,sample] of native[field].entries())
    if(sample.hit)apart=Math.max(apart,Math.abs(sample.hit.distance-web[field][i].hit.distance));
  console.log('native and Web sweep distances differ by at most '+(apart*1e6).toFixed(2)+' µm');
  // The same teeth on the native side: its volumes scaled by 1 %, its mode filter or its exclusions removed.
  const mutated=edit=>{const copy=structuredClone(volumeFixture);edit(copy);return nativeTrace(JSON.stringify(copy));};
  const each=visit=>fixture=>{for(const [field] of VOLUME_KINDS)for(const spec of fixture[field])visit(spec);};
  ok(volumeDifference(mutated(each(spec=>{if(spec.halfExtents)spec.halfExtents=spec.halfExtents.map(value=>value*1.01);else spec.radius*=1.01;})),web)!==null,'a scaled native volume goes unseen');
  ok(/everything-kinematic/.test(volumeDifference(mutated(each(spec=>{delete spec.mode;})),web)));
  ok(/seam-excluded/.test(volumeDifference(mutated(each(spec=>{delete spec.excludeBodyIds;})),web)));
  // A malformed native query is refused, not answered.
  for(const edit of [fixture=>{fixture.overlapBoxes[0].radius=.2;},fixture=>{fixture.overlapCapsules[0].halfExtents=[.1,.1,.1];},
    fixture=>{fixture.sweepBoxes[0].maxHits=4;},fixture=>{fixture.overlapBoxes[0].direction=[1,0,0];},fixture=>{fixture.sweepBoxes[0].rotation=[0,0,0,2];},
    fixture=>{fixture.sweepCapsules[0].direction=[0,0,0];},fixture=>{fixture.overlapBoxes[0].halfExtents=[0,1,1];},fixture=>{fixture.overlapBoxes[1].id=fixture.overlapBoxes[0].id;},
    fixture=>{fixture.sweepBoxes[0].excludeBodyIds=['nobody'];},fixture=>{fixture.overlapCapsules[0].tick=31;}]){
    const copy=structuredClone(volumeFixture);edit(copy);
    const done=spawnSync(process.env.THIS_3D_NATIVE_RUNNER,[],{input:JSON.stringify(copy),encoding:'utf8',timeout:10000});
    ok(done.status!==0&&/Invalid or duplicate native (box|capsule) (overlap|sweep)/.test(done.stderr),String(edit)+' → '+done.stderr.slice(0,200));
  }
});
