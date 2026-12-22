import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';
import {member, randomOf} from './support/convex-certificate.mjs';

const near=(a,b,limit,label='')=>ok(Math.abs(a-b)<=limit,label+' '+a+' for '+b+' (±'+limit+')');
const made=async(t,document,options)=>{const world=await createWorld(document,options);t.after(()=>world.dispose());return world;};
const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), sphere=radius=>({kind:'sphere',radius});
const roll=angle=>[0,0,Math.sin(angle/2),Math.cos(angle/2)];
// A figure in the frame of its capsule: the middle of an actor 1.3 m high stands 0.67 m above its feet.
const figure=[{id:'head',shape:sphere(.14),position:[0,.72,0]},{id:'trunk',shape:half(.18,.3,.1),position:[0,.25,0]},
  {id:'left-arm',shape:{kind:'capsule',radius:.05,halfHeight:.25},position:[-.45,.45,0],rotation:roll(Math.PI/2)},{id:'right-arm',shape:{kind:'capsule',radius:.05,halfHeight:.25},position:[.45,.45,0],rotation:roll(Math.PI/2)}];
const documentOf=(actors,{bodies=[],nodes=[]}={})=>({format:'this.world/1',scene:{version:'2',nodes:[...actors.map(({id,position})=>({id,position,primitive:sphere(.35)})),...nodes]},
  simulation:{actors:actors.map(({position,...actor})=>actor),bodies}});
const STANDS=.02;

test('an actor is as tall as its document says: it stands on its feet, and a beam stops the one that is too tall',async t=>{
  // Three walkers in a row before a beam whose underside is 1.45 m up: 1.1 m, 1.3 m with the radius counted twice, 1.9 m.
  const heights={child:.2,adult:.3,giant:.6}, actors=Object.entries(heights).map(([id,halfHeight],i)=>({id,position:[-2,0,(i-1)*2],radius:.35,speed:2,...(id==='child'?{}:{halfHeight})}));
  const beam={id:'beam',position:[0,1.7,0],primitive:{kind:'box',width:.3,height:.5,depth:5.5}}, bodies=[{id:'beam',mode:'fixed',shape:half(.15,.25,2.75)}];
  const document=documentOf(actors,{nodes:[beam],bodies}), world=await made(t,document);
  for(const [id,halfHeight] of Object.entries(heights)){
    const pose=world.pose(id);
    near(pose.position[1],STANDS+halfHeight+.35,1e-6,id);
    // Its top and its foot, where a query finds them.
    const [x,y,z]=pose.position, down=world.sweepSphere({center:[x,4,z],radius:.1,direction:[0,-1,0],maxDistance:4,targets:['actors']});
    near(4-down.distance-.1,y+halfHeight+.35,1e-6,id);deepEqual([down.kind,down.id],['actor',id]);
  }
  const walk=()=>Object.keys(heights).map(id=>world.actor(id).intent([1,0],world.tick));
  for(let i=0;i<150;i++)world.step(walk());
  // Two seconds and a half at 2 m/s: five metres, unless the beam is in the way of the shoulders.
  near(world.pose('child').position[0],3,.02);near(world.pose('adult').position[0],3,.02);
  ok(world.pose('giant').position[0]<-.3,'the tall one stops at '+world.pose('giant').position[0]);
  // The same after a restore, from the bytes or from what can be read.
  for(const options of [{snapshot:world.checkpoint()},{visible:world.visible()}]){
    const other=await made(t,document,options);
    for(let i=0;i<20;i++)other.step(Object.keys(heights).map(id=>other.actor(id).intent([-1,0],other.tick)));
    for(const [id,halfHeight] of Object.entries(heights))near(other.pose(id).position[1],STANDS+halfHeight+.35,1e-4,id);
  }
  for(const halfHeight of [0,3,'tall'])await rejects(createWorld(documentOf([{id:'odd',position:[0,0,0],halfHeight}])),/Invalid actor odd/);
});

test('a limb is hit by name, where the document put it or where the query says that it is now',async t=>{
  const actors=[{id:'guard',position:[0,0,0],halfHeight:.3,radius:.3,limbs:figure},{id:'mute',position:[4,0,0]}], world=await made(t,documentOf(actors)), [x,y,z]=world.pose('guard').position;
  const look=(origin,direction,extra={})=>world.raycast({origin,direction,maxDistance:9,targets:['limbs'],...extra});
  // Straight at the head, the trunk and each arm: the distances of a sphere, of a box, of a lying capsule.
  for(const [limb,height,side,distance] of [['head',.72,0,3-.14],['trunk',.25,0,3-.1],['left-arm',.45,-.45,3-.05],['right-arm',.45,.45,3-.05]]){
    const hit=look([x+side,y+height,z+3],[0,0,-1]);
    deepEqual([hit.kind,hit.id,hit.limb,hit.tick],['limb','guard',limb,0]);
    near(hit.distance,distance,1e-9,limb);hit.normal.forEach((v,k)=>near(v,[0,0,1][k],1e-7));
    const ball=world.sweepSphere({center:[x+side,y+height,z+3],radius:.02,direction:[0,0,-1],maxDistance:9,targets:['limbs']});
    deepEqual([ball.limb,ball.kind],[limb,'limb']);near(ball.distance,distance-.02,1e-7,limb);
  }
  // Between the head and an arm there is nothing, though the box around the figure is there; the capsule is another thing.
  equal(look([x+.3,y+.72,z+3],[0,0,-1]),undefined);
  equal(world.raycast({origin:[x+.5,y+.45,z+3],direction:[0,0,-1],maxDistance:9,targets:['actors']}),undefined);
  equal(look([4,.5,3],[0,0,-1]),undefined,'an actor without limbs has none');
  equal(look([x,y+.72,z+3],[0,0,-1],{excludeActorIds:['guard']}),undefined);
  // The right arm raised, as an animation has it at this tick: the old place is free, and the new one is where trigonometry says.
  const angle=2.3, shoulder=[.2,.45,0], raised={position:[shoulder[0]+.25*Math.sin(angle),shoulder[1]-.25*Math.cos(angle),0],rotation:roll(angle)}, limbPoses={guard:{'right-arm':raised}};
  equal(look([x+.6,y+.45,z+3],[0,0,-1],{limbPoses}),undefined);
  const tip=raised.position.map((v,k)=>v+.25*[Math.sin(angle),-Math.cos(angle),0][k]), hit=look([x+tip[0],y+tip[1],z+3],[0,0,-1],{limbPoses});
  equal(hit.limb,'right-arm');near(hit.distance,3-.05,1e-9);
  equal(look([x,y+.72,z+3],[0,0,-1],{limbPoses}).limb,'head','what the query does not move stays');
  // A ray that starts inside is told where it leaves, as for any solid.
  const out=look([x,y+.72,z],[1,0,0]);
  deepEqual([out.limb,out.normal[0]<0],['head',true]);near(out.distance,.14,1e-9);
  // All of them, in the order they were declared; families stand in the one order whatever the order asked.
  const wide={center:[x,y+.4,z],halfExtents:[1,.6,.3]};
  deepEqual(world.overlapBox({...wide,targets:['limbs']}).hits,figure.map(({id})=>({kind:'limb',id:'guard',limb:id})));
  deepEqual(world.overlapBox({...wide,targets:['terrain','limbs','actors','bodies']}).hits.map(({kind})=>kind),['actor','limb','limb','limb','limb']);
  deepEqual(world.overlapBox(wide).hits,[]);
  deepEqual(world.sweepAll({shape:sphere(.02),center:[x-2,y+.45,z],direction:[1,0,0],maxDistance:4,targets:['limbs']}).hits.map(({limb})=>limb),['left-arm','trunk','right-arm']);
  // They follow the actor, and hold nothing: what stands in the way of an arm does not stop the walk.
  for(let i=0;i<30;i++)world.step([world.actor('guard').intent([1,0],world.tick)]);
  const moved=world.pose('guard').position;
  near(look([moved[0],moved[1]+.72,3],[0,0,-1]).distance,3-.14+(0-moved[2]),1e-6);
  ok(moved[0]>.8);
});

test('a ray ends on the surface of the limb it names, and where the backend sees a body of the same shape',async t=>{
  // The limbs of an actor, and beside it bodies of the same shapes, at the same turns: one is cast here, the other there.
  const random=randomOf(31), hull={kind:'convexHull',points:[[-.3,-.2,-.2],[.35,-.2,-.1],[0,-.25,.3],[.1,.4,0],[-.2,.1,.25]]}, shapes=[half(.3,.2,.1),hull,{kind:'cylinder',radius:.2,halfHeight:.3},{kind:'capsule',radius:.15,halfHeight:.3},sphere(.3)];
  const turns=shapes.map(()=>{const q=[random()-.5,random()-.5,random()-.5,random()-.5], n=Math.hypot(...q);return q.map(v=>v/n);});
  const nodes=shapes.map((_,i)=>({id:'twin-'+i,position:[i*2,3,0],quaternion:turns[i],primitive:sphere(.1)})), bodies=shapes.map((shape,i)=>({id:'twin-'+i,mode:'fixed',shape}));
  const world=await made(t,documentOf([{id:'rack',position:[0,0,10],limbs:shapes.map((shape,i)=>({id:'part-'+i,shape,position:[i*2,2,0],rotation:turns[i]}))}],{nodes,bodies}));
  const [x,y,z]=world.pose('rack').position;
  let hits=0;
  for(let i=0;i<400;i++){
    const k=i%5, angle=random()*6.3, rise=random()*2-1, from=[Math.cos(angle)*1.5,rise,Math.sin(angle)*1.5], aim=[0,1,2].map(()=>(random()-.5)*.5), direction=aim.map((v,j)=>v-from[j]);
    const body=world.raycast({origin:[k*2+from[0],3+from[1],from[2]],direction,maxDistance:4}), limb=world.raycast({origin:[x+k*2+from[0],y+2+from[1],z+from[2]],direction,maxDistance:4,targets:['limbs']});
    // On the very edge of a shape single precision may miss it.
    if(!body!==!limb){ok((body??limb).normal.reduce((sum,v,j)=>sum+v*direction[j]/Math.hypot(...direction),0)>-.1,'one of the two misses it');continue;}
    if(!body)continue;
    hits++;
    equal(limb.limb.slice(5),body.id.slice(5));
    // On the surface, by the closed form of each shape. The backend is there too, to its own precision: it looks for a
    // capsule and a cylinder step by step, and stops within a millimetre or two.
    const n=Number(body.id.slice(5)), local=limb.position.map((v,j)=>v-[x+n*2,y+2,z][j]);
    const off=member({shape:shapes[n],position:[0,0,0],rotation:turns[n]},local);ok(Math.abs(off)<5e-8,shapes[n].kind+' off the surface by '+off);
    near(limb.distance,body.distance,n===2||n===3?2e-3:2e-5);
  }
  ok(hits>150,hits+' hits');
});

test('limbs are judged with the document, and their poses with the query',async t=>{
  const actor=limbs=>documentOf([{id:'guard',position:[0,0,0],limbs}]), head=figure[0];
  for(const [limbs,message] of [[[head,head],/Invalid limb head of guard/],[[{...head,id:'Head'}],/Invalid limb Head/],[[{...head,shape:{kind:'compound',parts:[{shape:sphere(.1)}]}}],/Invalid limb head/],[[{...head,position:[0,0]}],/Invalid limb head/],
    [[{...head,rotation:[1,1,1,1]}],/Invalid limb head/],[[{...head,mass:2}],/Invalid limb/],[[{...head,shape:sphere(-1)}],/shape/],[Array.from({length:17},(_,i)=>({...head,id:'l'+i})),/limbs of guard exceeds/]]){
    let error;try{validateWorldDocument(actor(limbs));}catch(caught){error=caught;}
    ok(error&&message.test(error.message),error?.message);equal(error.place.id,'guard');
  }
  const world=await made(t,actor([head])), ray={origin:[0,1,3],direction:[0,0,-1],maxDistance:9,targets:['limbs']};
  for(const [limbPoses,message] of [[{nobody:{}},/told by actor/],[[],/told by actor/],[{guard:{tail:{}}},/limb poses of guard/],[{guard:{head:{position:[0,NaN,0]}}},/Invalid pose of limb head/],[{guard:{head:{rotation:[0,0,0,2]}}},/Invalid pose of limb head/],[{guard:{head:{scale:2}}},/limb pose/]])
    throws(()=>world.raycast({...ray,limbPoses}),message);
  throws(()=>world.raycast({...ray,targets:['actors'],limbPoses:{}}),/Limb poses need limbs/);
});
