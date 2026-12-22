import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';
import {trianglesOf, readSurface} from '../src/surfaces.js';
import {randomOf} from './support/convex-certificate.mjs';

const near=(a,b,limit,label='')=>ok(Math.abs(a-b)<=limit,label+' '+a+' for '+b+' (±'+limit+')');
const made=async(t,document,options)=>{const world=await createWorld(document,options);t.after(()=>world.dispose());return world;};
const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), sphere=radius=>({kind:'sphere',radius});
const turned=([x,y,z,w],[a,b,c])=>{const t=[2*(y*c-z*b),2*(z*a-x*c),2*(x*b-y*a)];return [a+w*t[0]+y*t[2]-z*t[1],b+w*t[1]+z*t[0]-x*t[2],c+w*t[2]+x*t[1]-y*t[0]];};
const yaw=angle=>[0,Math.sin(angle/2),0,Math.cos(angle/2)];
// Heights over a grid from a function of x and z, and a sheet of the same triangles.
const grid=(id,cells,size,height)=>({id,kind:'heights',cells,size,heights:Array.from({length:(cells[0]+1)*(cells[1]+1)},(_,k)=>{const i=Math.floor(k/(cells[1]+1)), j=k%(cells[1]+1);return height((i/cells[0]-.5)*size[0],(j/cells[1]-.5)*size[1]);})});
const sheet=(id,surface)=>{const {vertices,triangles}=trianglesOf(readSurface(surface));return {id,kind:'mesh',vertices:[...vertices],triangles:[...triangles]};};
const documentOf=(surfaces,rows,{nodes=[],...simulation}={})=>({format:'this.world/1',scene:{version:'2',nodes:[{id:'mark',primitive:sphere(.1)},...Object.entries(rows).map(([id,{position=[0,0,0],rotation}])=>({id,position,...(rotation?{quaternion:rotation}:{}),primitive:sphere(.1)})),...nodes]},
  simulation:{...simulation,surfaces,bodies:Object.entries(rows).map(([id,{position,rotation,mode='dynamic',shape,...body}])=>({id,mode,shape,...body}))}});
const on=(surface,position,rotation)=>({mode:'fixed',shape:{kind:'surface',surface},position,...(rotation?{rotation}:{})});

test('a surface is declared once and shared: every query finds each body that has it, by name, where its triangles are',async t=>{
  // One plane, tilted, as heights and as a sheet; two bodies of the first, turned and set apart, one of the second.
  const slope=(x,z)=>.3*x-.2*z, ramp=grid('ramp',[5,3],[4,6],slope), surfaces=[ramp,sheet('sheet',ramp)];
  const rows={east:on('ramp',[6,3,0],yaw(.7)),south:on('sheet',[0,4,8],yaw(-1.9)),west:on('ramp',[-6,2,0])}, world=await made(t,documentOf(surfaces,rows));
  const random=randomOf(3), n=1/Math.hypot(.3,1,.2);
  let checked=0;
  for(let i=0;i<300;i++){
    const id=Object.keys(rows)[i%3], {position,rotation=[0,0,0,1]}=rows[id], [x,z]=[(random()-.5)*2.4,(random()-.5)*4.4];
    // Above the plane at (x, z) of the surface, where the closed form is: a ray, a sphere and a box, straight down.
    const foot=turned(rotation,[x,slope(x,z),z]).map((v,k)=>v+position[k]), from=[foot[0],foot[1]+3,foot[2]], down={direction:[0,-1,0],maxDistance:5};
    const ray=world.raycast({origin:from,...down}), ball=world.sweepSphere({center:from,radius:.25,...down}), box=world.sweepBox({center:from,halfExtents:[.2,.1,.3],rotation,...down});
    deepEqual([ray.id,ball.id,box.id,ball.part],[id,id,id,0]);
    near(ray.distance,3,2e-5,'ray');near(ball.distance,3-.25/n,1e-6,'ball');near(box.distance,3-(.1+.3*.2+.2*.3),1e-6,'box');
    const normal=turned(rotation,[-.3*n,n,.2*n]);
    for(const hit of [ray,ball])hit.normal.forEach((v,k)=>near(v,normal[k],1e-5));
    // A hair above it, and a hair into it.
    const lifted=gap=>foot.map((v,k)=>v+normal[k]*(.3+gap));
    deepEqual([1e-6,-1e-6].map(gap=>world.overlapSphere({center:lifted(gap),radius:.3}).hits.map(hit=>[hit.id,hit.mode,hit.parts])),[[],[[id,'fixed',[0]]]]);
    checked++;
  }
  equal(checked,300);
  // It is a body among bodies: families, modes and exclusions say so.
  const down={center:[6,9,0],radius:.2,direction:[0,-1,0],maxDistance:9};
  equal(world.sweepSphere({...down,targets:['bodies']}).kind,'body');
  equal(world.sweepSphere({...down,targets:['terrain']}).id,'ground');
  equal(world.sweepSphere({...down,excludeBodyIds:['east']}),undefined);
  equal(world.sweepSphere({...down,mode:'dynamic'}),undefined);
  // It is a sheet: below it there is nothing.
  equal(world.overlapSphere({center:[-6,1,0],radius:.3}).hits.length,0);
});

test('a grid of heights is cut into the very triangles that hold bodies up',async t=>{
  // Rough ground, where the two ways to cut a cell are far apart. The backend's own ray, against the triangles told here.
  const random=randomOf(9), rough=grid('rough',[7,5],[7,10],()=>random()*1.6), {vertices,triangles}=trianglesOf(readSurface(rough));
  const world=await made(t,documentOf([rough],{land:on('rough',[0,3,0])}));
  const corner=k=>[vertices[3*k],vertices[3*k+1],vertices[3*k+2]];
  for(let f=0;f<triangles.length;f+=3){
    const [a,b,c]=[0,1,2].map(k=>corner(triangles[f+k])), mix=(u,v)=>a.map((_,k)=>a[k]*(1-u-v)+b[k]*u+c[k]*v);
    for(const [u,v] of [[1/3,1/3],[.1,.1],[.8,.1],[.1,.8]]){
      const [x,y,z]=mix(u,v), hit=world.raycast({origin:[x,8,z],direction:[0,-1,0],maxDistance:8});
      near(8-hit.distance,3+y,1e-5,'triangle '+f/3);
    }
  }
  equal(triangles.length,3*2*35);
});

test('it holds bodies and actors up, on the side its triangles face, and says so in contacts and pairs',async t=>{
  const flat=grid('flat',[4,4],[8,8],()=>0), rows={deck:on('flat',[0,3,0]),ball:{position:[1,4,1],shape:sphere(.25)},crate:{position:[-1,3.6,1],shape:half(.3,.3,.3),canSleep:false},riser:{position:[-2.5,1.5,-2],shape:sphere(.2),velocity:[0,9,0]}};
  const nodes=[{id:'walker',position:[0,3,-2],primitive:sphere(.35)}], world=await made(t,documentOf([flat],rows,{nodes,actors:[{id:'walker',speed:2}]}),{contacts:true});
  let highest=0;
  for(let i=0;i<150;i++){
    const receipt=world.step([world.actor('walker').intent([.5,0],world.tick)]);
    if(i>2)equal(receipt.events[0].grounded,true);
    highest=Math.max(highest,world.pose('riser').position[1]);
  }
  near(world.pose('ball').position[1],3.25,2e-3);near(world.pose('crate').position[1],3.3,2e-3);
  // Walking at half its speed for 2.5 s, two centimetres above the deck: its feet, then a capsule of 0.2 and its radius.
  near(world.pose('walker').position[0],2.5,.02);near(world.pose('walker').position[1],3+.02+.2+.35,1e-4);
  // From below a body goes through, 1.5 m under it at 9 m/s, and lands on top.
  ok(highest>4.5);near(world.pose('riser').position[1],3.2,2e-3);
  const pairs=world.touching({margin:.005}).pairs.map(({a,b})=>a.id+' '+b.id);
  deepEqual(pairs,['ball deck','crate deck','deck riser','walker deck'].map(row=>row==='walker deck'?'deck walker':row));
  const [row]=world.contacts({of:'crate'}).contacts;
  deepEqual([row.a.id,row.b.id,row.b.part],['crate','deck',0]);
  near(row.impulse[1],-world.rigidBodyKinematics('crate').mass*9.81/60,1e-4,'the deck carries the crate');
});

test('a block crosses the inner edges of a flat surface without a bump, and the run is the same after a restore, a replay or a state told in text',async t=>{
  const flat=grid('flat',[16,16],[16,16],()=>0);
  for(const deck of [flat,sheet('tiles',flat)]){
    const rows={deck:{...on(deck.id,[0,2,0],yaw(.3)),friction:0},puck:{position:[-6,2.151,-.3],shape:half(.3,.15,.3),friction:0,velocity:[6,0,.5]},floor:on(deck.id,[0,1,0])};
    const document=documentOf([deck],rows), world=await made(t,document);
    let bump=0;
    for(let i=0;i<100;i++){world.step();if(i>10)bump=Math.max(bump,Math.abs(world.pose('puck').position[1]-2.15));}
    // Six metres a second for a hundred steps, less nothing: the edges of ten cells crossed, and their diagonals.
    near(world.pose('puck').position[0],-6+6*100/60,1e-3,deck.kind);
    ok(bump<1.5e-3,'it moved up or down by '+bump);
    const restored=await made(t,document,{snapshot:world.checkpoint()}), told=await made(t,document,{visible:JSON.parse(JSON.stringify(world.visible()))}), again=await made(t,document);
    for(const {commands} of world.journal())again.step(commands);
    deepEqual(again.checkpoint(),world.checkpoint());
    const down={center:[0,5,0],radius:.2,direction:[0,-1,0],maxDistance:9};
    for(const other of [restored,told,again]){equal(other.sweepSphere(down).id,'deck');deepEqual(other.sweepSphere(down),world.sweepSphere(down));}
    for(let i=0;i<30;i++){world.step();restored.step();}
    deepEqual(restored.visible(),world.visible());
  }
});

test('a surface that is not one is refused where it is declared, and a body may not ask of it what it cannot do',async t=>{
  const flat=grid('flat',[2,2],[4,4],()=>0), quad=sheet('quad',flat), body=on('flat',[0,1,0]);
  const refused=async(document,path,id,message)=>{
    let error;
    try{validateWorldDocument(document);}catch(caught){error=caught;}
    ok(error,'accepted: '+path);
    deepEqual([error.place.path,error.place.id],[path,id],error.message);ok(message.test(error.message),error.message);
    await rejects(createWorld(document),message);
  };
  const declared=(change,message)=>{const surface=structuredClone(flat);Object.assign(surface,change);return refused(documentOf([surface],{}),'simulation.surfaces[0]',surface.id,message);};
  await declared({kind:'cloud'},/expected kind mesh or heights/);await declared({cells:[2,3]},/heights within/);await declared({cells:[0,2]},/whole numbers/);await declared({size:[4]},/size/);
  await declared({heights:Array(9).fill(NaN)},/heights within/);await declared({friction:1},/expected id, kind, heights/);await declared({id:'Not One'},/identifier/);
  const sheets=(change,message)=>refused(documentOf([{...quad,...change}],{}),'simulation.surfaces[0]','quad',message);
  await sheets({triangles:[0,1,99]},/numbers of their vertices/);await sheets({triangles:[0,1]},/numbers of their vertices/);await sheets({vertices:[0,0,0]},/x, y, z/);await sheets({triangles:[0,1,1]},/no area/);
  await sheets({vertices:[0,0,0,1,0,0,2,0,0],triangles:[0,1,2]},/no area/);
  await refused(documentOf([flat,flat],{}),'simulation.surfaces[1]','flat',/identifier of its own/);
  const asked=(change,message,surfaces=[flat])=>refused(documentOf(surfaces,{deck:{...body,...change}}),'simulation.bodies[0]','deck',message);
  await asked({},/Unknown surface flat/,[quad]);await asked({mode:'dynamic'},/fixed solid body/);await asked({mode:'kinematic'},/fixed solid body/);await asked({sensor:true},/fixed solid body/);
  await asked({shape:{kind:'surface',surface:'flat',scale:2}},/surface shape/);
  const jointed=documentOf([flat],{deck:body,bob:{position:[0,2,0],shape:sphere(.1)}},{joints:[{a:'deck',b:'bob',anchorA:[0,1,0],anchorB:[0,0,0]}]});
  await refused(jointed,'simulation.joints[0]',undefined,/does not support joints/);
  throws(()=>validateWorldDocument(documentOf(Array.from({length:65},(_,i)=>({...flat,id:'s'+i})),{})),/surfaces exceeds limit/);
});
