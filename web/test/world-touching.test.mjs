import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createWorldInspector} from '@this-rs/3d/world-inspect';
import {field} from '../support/world-tools-fixture.mjs';

const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), sphere=radius=>({kind:'sphere',radius}), capsule=(radius,halfHeight)=>({kind:'capsule',radius,halfHeight});
const primitive=shape=>shape.kind==='sphere'?shape:{kind:'sphere',radius:.1};
const made=async(t,document,options)=>{const world=await createWorld(document,options);t.after(()=>world.dispose());return world;};
const document=(rows,{simulation={},nodes=[]}={})=>({format:'this.world/1',scene:{version:'2',nodes:[...Object.entries(rows).map(([id,{position,quaternion,shape}])=>({id,position,...(quaternion?{quaternion}:{}),primitive:primitive(shape)})),...nodes]},
  simulation:{...simulation,bodies:Object.entries(rows).map(([id,{position,quaternion,mode='dynamic',...body}])=>({id,mode,...body}))}});
const randomOf=seed=>()=>{seed=Math.imul(seed^seed>>>15,seed|1);seed^=seed+Math.imul(seed^seed>>>7,seed|61);return ((seed^seed>>>14)>>>0)/4294967296;};

// --- Distances in closed form, in double precision, from the documents alone.
const minus=(a,b)=>a.map((v,i)=>v-b[i]), dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], clamp=(v,low,high)=>Math.min(high,Math.max(low,v));
const turned=([x,y,z,w],[a,b,c])=>{const t=[2*(y*c-z*b),2*(z*a-x*c),2*(x*b-y*a)];return [a+w*t[0]+y*t[2]-z*t[1],b+w*t[1]+z*t[0]-x*t[2],c+w*t[2]+x*t[1]-y*t[0]];};
const ends=({position,quaternion=[0,0,0,1],shape})=>{const up=turned(quaternion,[0,shape.halfHeight??0,0]);return [minus(position,up),position.map((v,i)=>v+up[i])];};
// Between two segments (Ericson, Real-Time Collision Detection, 5.1.9).
function segments([p1,q1],[p2,q2]){
  const d1=minus(q1,p1), d2=minus(q2,p2), r=minus(p1,p2), a=dot(d1,d1), e=dot(d2,d2), f=dot(d2,r);
  let s=0, t=0;
  if(a<1e-18&&e<1e-18)return Math.hypot(...r);
  if(a<1e-18)t=clamp(f/e,0,1);
  else{
    const c=dot(d1,r);
    if(e<1e-18)s=clamp(-c/a,0,1);
    else{
      const b=dot(d1,d2), denominator=a*e-b*b;
      s=denominator>1e-14?clamp((b*f-c*e)/denominator,0,1):0;
      t=(b*s+f)/e;
      if(t<0){t=0;s=clamp(-c/a,0,1);}else if(t>1){t=1;s=clamp((b-c)/a,0,1);}
    }
  }
  return Math.hypot(...p1.map((v,i)=>v+d1[i]*s-p2[i]-d2[i]*t));
}
// From a point to a solid box, negative inside.
const toBox=(point,{position,quaternion=[0,0,0,1],shape:{halfExtents:h}})=>{
  const local=turned([-quaternion[0],-quaternion[1],-quaternion[2],quaternion[3]],minus(point,position)), out=local.map((v,i)=>Math.abs(v)-h[i]);
  return Math.max(...out)<=0?Math.max(...out):Math.hypot(...out.map(v=>Math.max(v,0)));
};

test('every pair nearer than the margin is told once, with its distance: against closed forms',async t=>{
  const random=randomOf(3), pick=(low,high)=>low+(high-low)*random();
  const turn=()=>{const q=[pick(-1,1),pick(-1,1),pick(-1,1),pick(-1,1)], n=Math.hypot(...q);return q.map(v=>v/n);};
  let told=0, near=0, worst=0;
  for(let run=0;run<6;run++){
    // Spheres and capsules at random, dense enough to touch; and boxes, for which only a sphere's distance is a closed form.
    const rows={};
    for(let i=0;i<120;i++)rows['b'+String(i).padStart(3,'0')]={position:[pick(-3,3),pick(1,5),pick(-3,3)],quaternion:turn(),mode:i%11===0?'kinematic':'dynamic',
      shape:i%6===0?half(pick(.1,.4),pick(.1,.4),pick(.1,.4)):i%2?sphere(pick(.05,.4)):capsule(pick(.05,.2),pick(.05,.4))};
    for(let i=0;i<8;i++)rows['wall'+i]={position:[pick(-3,3),pick(1,5),pick(-3,3)],quaternion:turn(),mode:'fixed',shape:sphere(pick(.2,.5))};
    const world=await made(t,document(rows)), ids=Object.keys(rows).sort();
    for(const margin of [0,.002,.1]){
      const {tick,margin:said,pairs}=world.touching({margin}), found=new Map(pairs.map(({a,b,distance})=>[a.id+' '+b.id,distance]));
      deepEqual([tick,said,found.size],[0,margin,pairs.length]);
      deepEqual(pairs.map(({a,b})=>a.id<b.id),pairs.map(()=>true));
      for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++){
        const [a,b]=[rows[ids[i]],rows[ids[j]]], key=ids[i]+' '+ids[j];
        if(a.mode==='fixed'&&b.mode==='fixed'){equal(found.has(key),false,'two fixed bodies are never a pair');continue;}
        const boxes=(a.shape.kind==='box')+(b.shape.kind==='box');
        if(boxes===2)continue;
        const [box,other]=a.shape.kind==='box'?[a,b]:[b,a];
        if(boxes&&other.shape.kind!=='sphere')continue;
        const exact=boxes?toBox(other.position,box)-other.shape.radius:segments(ends(a),ends(b))-a.shape.radius-b.shape.radius;
        // Within a hundredth of a millimetre of the margin, single precision may fall on either side.
        if(Math.abs(exact-margin)<1e-5)continue;
        equal(found.has(key),exact<margin,key+' at '+exact+' for a margin of '+margin);
        if(exact>=margin)continue;
        told++;if(exact>0)near++;
        // Deep inside one another the backend tells a way out, not the distance between axes.
        if(exact>-.02)worst=Math.max(worst,Math.abs(found.get(key)-exact));
      }
    }
  }
  ok(told>500&&near>40,told+' pairs, '+near+' of them apart');
  ok(worst<1e-5,'a distance is off by '+worst);
});

test('the ground, actors, meshes, hulls and parts all count; sensors do not',async t=>{
  const ramp={vertices:[-20,0,-20,20,0,-20,-20,0,0,20,0,0,-20,10,20,20,10,20],triangles:[0,2,1,1,2,3,2,4,3,3,4,5]};
  const corners=[[-.5,-.5,-.5],[.5,-.5,-.5],[-.5,-.5,.5],[.5,-.5,.5],[0,.5,0]], up=Math.atan2(10,20);
  const rows={
    // On the flat part, on the slope (its lowest point is a hair above it), and in the air.
    flat:{position:[0,.2,-5],shape:sphere(.2)},slope:{position:[0,5+.201*Math.cos(up),10-.201*Math.sin(up)],shape:sphere(.2)},high:{position:[0,3,-5],shape:sphere(.2)},
    // A wide box is a mesh for the engine and a solid here: what is deep inside it touches it, too.
    slab:{position:[8,1,-8],shape:half(5,1,5),mode:'fixed'},inside:{position:[8,1,-8],shape:sphere(.1)},above:{position:[8,2.301,-8],shape:capsule(.1,.2)},
    rock:{position:[-8,1.5,-8],shape:{kind:'convexHull',points:corners},mode:'fixed'},stone:{position:[-8,2.101,-8],shape:sphere(.1)},
    drum:{position:[-12,.3,-8],shape:{kind:'cylinder',radius:.3,halfHeight:.3}},
    pair:{position:[-12,1,-12],shape:{kind:'compound',parts:[{shape:sphere(.2),position:[-1,0,0]},{shape:half(.2,.2,.2),position:[1,0,0]}]}},
    mate:{position:[-10.599,1,-12],shape:half(.2,.2,.2)},
    zone:{position:[0,.5,-5],shape:half(1,1,1),mode:'fixed',sensor:true}};
  const nodes=[{id:'walker',position:[-3,0,-3],primitive:sphere(.35)},{id:'peer',position:[-3.51,0,-3],primitive:sphere(.35)}];
  const world=await made(t,document(rows,{nodes,simulation:{actors:[{id:'walker',radius:.25},{id:'peer',radius:.25}],terrain:ramp}}));
  const {pairs}=world.touching();
  const name=({kind,id})=>kind==='body'?id:kind+':'+id;
  deepEqual(pairs.map(({a,b})=>name(a)+' '+name(b)),['above slab','drum terrain:ground','flat terrain:ground','inside slab','mate pair','rock stone','slope terrain:ground',
    'actor:peer actor:walker','actor:peer terrain:ground','actor:walker terrain:ground']);
  const distance=(a,b)=>pairs.find(pair=>pair.a.id===a&&pair.b.id===b).distance;
  for(const [a,b,exact] of [['above','slab',.001],['slope','ground',.001],['flat','ground',0],['drum','ground',0],['mate','pair',.001],['rock','stone',.001]])
    ok(Math.abs(distance(a,b)-exact)<2e-5,a+' '+b+': '+distance(a,b)+' for '+exact);
  ok(distance('inside','slab')<-1);
  // An actor floats two centimetres above its ground: that is where its margin starts.
  ok(Math.abs(distance('walker','ground')-.02)<1e-4);
  for(const query of [{margin:-1},{margin:.2},{margin:'0'}])throws(()=>world.touching(query),RangeError);
  throws(()=>world.touching({radius:1}),TypeError);
  // A body that left, and one that came, are out and in at once.
  const pile=document({low:{position:[0,.2,0],shape:half(.2,.2,.2)},top:{position:[0,.6,0],shape:half(.2,.2,.2)}});
  pile.scene.nodes.push({id:'late',position:[3,.2,0],primitive:{kind:'box',width:.4,height:.4,depth:.4}});
  pile.simulation.bodies.push({id:'late',mode:'dynamic',shape:half(.2,.2,.2),activation:'host'});
  const moving=await made(t,pile), names=()=>moving.touching().pairs.map(({a,b})=>a.id+' '+b.id);
  deepEqual(names(),['low top','low ground']);
  moving.step([],{despawns:[{body:'top',atTick:0}],spawns:[{body:'late',atTick:0}]});
  deepEqual(names(),['late ground','low ground']);
});

test('the inspector tells the same pairs through the one sweep as through one query per body, and much faster',async t=>{
  const random=randomOf(11), rows={};
  for(let i=0;i<60;i++)rows['b'+String(i).padStart(2,'0')]={position:[random()*3-1.5,.3+random()*5,random()*3-1.5],shape:i%3===0?sphere(.25):i%3===1?half(.2,.25,.2):capsule(.15,.15)};
  const source=document(rows), world=await made(t,source);
  // The same world seen through a view that offers no sweep: the inspector then asks once per body.
  const view={get tick(){return world.tick;},pose:world.pose,overlapSphere:world.overlapSphere,overlapBox:world.overlapBox,overlapCapsule:world.overlapCapsule};
  const swept=createWorldInspector(world,source), asked=createWorldInspector(view,source);
  let pairs=0;
  for(let tick=0;tick<240;tick++){
    world.step();
    const one=swept.capture({contacts:true}).contacts, other=asked.capture({contacts:true}).contacts;
    // A box grown by the margin reaches a little further at its corners than the margin itself: a pair told by one
    // route only is one whose distance is within that of the margin.
    const within=new Set(world.touching({margin:.002*Math.sqrt(3)+1e-5}).pairs.map(({a,b})=>a.id+' '+b.id));
    for(const pair of other.pairs)ok(within.has(pair.join(' ')),pair.join(' ')+' at tick '+world.tick);
    const seen=new Set(other.pairs.map(pair=>pair.join(' ')));
    for(const pair of one.pairs)ok(seen.has(pair.join(' ')),pair.join(' ')+' at tick '+world.tick);
    pairs+=one.pairs.length;
  }
  ok(pairs>6000,pairs+' pairs');
  // 256 resting boxes: the thirteen steps' worth it used to cost.
  const wide=field(256), ground=await made(t,wide);
  ground.step();
  const wideView={get tick(){return ground.tick;},pose:ground.pose,overlapSphere:ground.overlapSphere,overlapBox:ground.overlapBox,overlapCapsule:ground.overlapCapsule};
  const cost=target=>{
    const inspector=createWorldInspector(target,wide), times=[];
    for(let i=0;i<21;i++){
      // Bounds are kept for a tick: a new one each time, as in a run.
      ground.step();
      const start=performance.now(), capture=inspector.capture({contacts:true});
      times.push(performance.now()-start);
      equal(capture.contacts.grounded.length,256);
    }
    return times.sort((a,b)=>a-b)[10];
  };
  const [sweep,queries]=[cost(ground),cost(wideView)];
  ok(sweep<queries/4,sweep.toFixed(2)+' ms for '+queries.toFixed(2)+' ms');
});
