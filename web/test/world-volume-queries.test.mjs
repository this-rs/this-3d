import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const ball=radius=>({kind:'sphere',radius});
const b=(id,mode,shape)=>({id,mode,shape});
const n=(id,position,extra)=>({id,position,primitive:{kind:'box'},...extra});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const hit=(id,mode,...parts)=>({id,mode,parts});
const scene=(nodes,simulation)=>({format:'this.world/1',scene:{version:'2',nodes},simulation});
const axisAngle=([x,y,z],angle)=>{const s=Math.sin(angle/2),l=Math.hypot(x,y,z);return [x*s/l,y*s/l,z*s/l,Math.cos(angle/2)];};
const dot=(a,c)=>a.reduce((sum,v,i)=>sum+v*c[i],0);
// Independent double-precision geometry: no Rapier call below this line.
const inverseRotate=([x,y,z,w],v)=>{
  const q=[-x,-y,-z], t=[2*(q[1]*v[2]-q[2]*v[1]),2*(q[2]*v[0]-q[0]*v[2]),2*(q[0]*v[1]-q[1]*v[0])];
  return [v[0]+w*t[0]+q[1]*t[2]-q[2]*t[1],v[1]+w*t[1]+q[2]*t[0]-q[0]*t[2],v[2]+w*t[2]+q[0]*t[1]-q[1]*t[0]];
};
const boxSphereGap=({center,halfExtents,rotation},point,radius)=>{
  const local=inverseRotate(rotation,point.map((v,i)=>v-center[i]));
  return Math.hypot(...local.map((v,i)=>Math.max(Math.abs(v)-halfExtents[i],0)))-radius;
};
const capsuleSphereGap=({center,radius:r,halfHeight,rotation},point,radius)=>{
  const local=inverseRotate(rotation,point.map((v,i)=>v-center[i]));
  local[1]-=Math.max(-halfHeight,Math.min(halfHeight,local[1]));
  return Math.hypot(...local)-r-radius;
};
// Support distance of the moving volume along a unit world direction.
const boxSupport=({halfExtents,rotation},direction)=>
  inverseRotate(rotation,direction).reduce((sum,v,i)=>sum+Math.abs(v)*halfExtents[i],0);
const capsuleSupport=({radius,halfHeight,rotation},direction)=>
  Math.abs(inverseRotate(rotation,direction)[1])*halfHeight+radius;
const near=(actual,expected,tolerance)=>Math.abs(actual-expected)<=tolerance;
const sameHit=(actual,expected,tolerance=1e-6)=>actual!==undefined&&actual.id===expected.id&&actual.part===(expected.part??0)&&
  near(actual.distance,expected.distance,tolerance)&&actual.normal.every((v,i)=>near(v,expected.normal[i],1e-6));

test('box and capsule sweeps reach analytic wall distances with world-space normals',async t=>{
  const eighth=Math.PI/4;
  // A thin fixed wall facing -X at x=2.5, a 45° plate ahead on +Z, and a
  // large box that uses the internal triangle shell.
  const source=scene([n('wall',[3,5,0]),n('plate',[0,5,6],{quaternion:axisAngle([0,1,0],eighth)}),n('solid',[20,5,0])],{
    gravity:[0,0,0],bodies:[b('wall','fixed',box(.5,1,1)),b('plate','fixed',box(2,1,.1)),b('solid','fixed',box(4,4,4))]});
  const world=await fresh(t,source);
  const sweep=(kind,volume,center,direction)=>world[kind==='box'?'sweepBox':'sweepCapsule']({...volume,center,direction,maxDistance:12});
  const cases=[
    ['aligned box',box(.2,.3,.4),[0,0,0,1]],
    ['box yawed 45°',box(.2,.2,.2),axisAngle([0,1,0],eighth)],
    ['box rolled 30°',box(.2,.35,.1),axisAngle([0,0,1],Math.PI/6)],
    ['box on a skew axis',box(.15,.25,.3),axisAngle([1,2,-1],1.1)],
    ['upright capsule',{kind:'capsule',radius:.2,halfHeight:.5},[0,0,0,1]],
    ['capsule lying along the sweep',{kind:'capsule',radius:.2,halfHeight:.5},axisAngle([0,0,1],Math.PI/2)],
    ['capsule pitched 40°',{kind:'capsule',radius:.15,halfHeight:.4},axisAngle([0,0,1],2*Math.PI/9)],
  ];
  const invSqrt2=Math.SQRT1_2;
  for(const [label,{kind,...dimensions},rotation] of cases){
    const volume={...dimensions,rotation}, support=kind==='box'?boxSupport:capsuleSupport;
    // The wall face is the plane x=2.5 and the solid face is x=16.
    deepEqual(sameHit(sweep(kind,volume,[0,5,0],[1,0,0]),{id:'wall',distance:2.5-support(volume,[1,0,0]),normal:[-1,0,0]}),true,label+' against the wall');
    deepEqual(sameHit(sweep(kind,volume,[10,5,0],[3,0,0]),{id:'solid',distance:6-support(volume,[1,0,0]),normal:[-1,0,0]}),true,label+' against the solid authored cuboid');
    // The plate's near face has outward normal (-1,0,-1)/√2 and lies .1 m
    // in front of the plate centre plane.
    const facing=[invSqrt2,0,invSqrt2], planeOffset=6*invSqrt2-.1;
    const expected={id:'plate',distance:(planeOffset-support(volume,facing))/invSqrt2,normal:[-invSqrt2,0,-invSqrt2]};
    const actual=sweep(kind,volume,[0,5,0],[0,0,1]);
    deepEqual(sameHit(actual,expected),true,label+' against the rotated plate');
    ok(near(dot(actual.normal,actual.normal),1,1e-9)&&actual.normal[2]<0,'unit normal faces against the sweep');
    deepEqual(actual.center,[0,5,actual.distance]);
    // Controlled defects: a 5% half-height/extent scale error or a flipped
    // normal must be rejected by the same comparison.
    const scaled=kind==='box'?{...volume,halfExtents:volume.halfExtents.map(v=>v*1.05)}:{...volume,radius:volume.radius*1.05,halfHeight:volume.halfHeight*1.05};
    equal(sameHit(actual,{...expected,distance:(planeOffset-support(scaled,facing))/invSqrt2}),false,label+' scale mutant');
    equal(sameHit(actual,{...expected,normal:expected.normal.map(v=>-v)}),false,label+' sign mutant');
  }
  // Complete containment in the large authored cuboid is a hit, not a hollow shell.
  deepEqual(world.overlapBox({center:[20,5,0],halfExtents:[.1,.1,.1],rotation:axisAngle([1,1,0],.5)}).hits,[hit('solid','fixed',0)]);
  deepEqual(world.overlapCapsule({center:[20,5,0],radius:.1,halfHeight:.2}).hits,[hit('solid','fixed',0)]);
  equal(world.sweepBox({center:[20,5,0],halfExtents:[.1,.1,.1],direction:[1,0,0],maxDistance:1}).initialOverlap,true);
  equal(world.sweepBox({center:[0,5,0],halfExtents:[.2,.2,.2],direction:[1,0,0],maxDistance:2.2}),undefined,'bound shorter than the gap');
  equal(world.sweepBox({center:[0,9,0],halfExtents:[.2,.2,.2],direction:[1,0,0],maxDistance:12}),undefined,'passes above every body');
  deepEqual(world.sweepCapsule({center:[2.4,5,0],radius:.2,halfHeight:.3,direction:[-1,0,0],maxDistance:1}),
    {id:'wall',mode:'fixed',part:0,tick:0,distance:0,center:[2.4,5,0],initialOverlap:true,normal:null},'starting overlap blocks even when leaving');
});

test('thin blades are neither skipped by a long sweep nor matched by their bounding boxes',async t=>{
  const source=scene([n('blade',[4,6,0],{quaternion:axisAngle([0,0,1],Math.PI/4)}),n('far',[9,6,0])],{
    gravity:[0,0,0],bodies:[b('blade','fixed',box(1.5,.004,.6)),b('far','fixed',box(.2,.2,.2))]});
  const world=await fresh(t,source);
  // The blade passes through (4,6,0) along (1,1,0)/√2. Its AABB spans about
  // ±1.06 m in X and Y, but its physical half-thickness is 4 mm.
  const probe={halfExtents:[.1,.1,.1]};
  const aabb={center:[4,6,0],halfExtents:[1.06,1.06,.6]};
  ok(Math.abs(aabb.center[0]+.7-4)<aabb.halfExtents[0]&&Math.abs(aabb.center[1]-.7-6)<aabb.halfExtents[1],'probe centre lies inside the blade AABB');
  deepEqual(world.overlapBox({...probe,center:[4.7,5.3,0]}).hits,[],'inside the AABB, .99 m from the blade');
  deepEqual(world.overlapBox({...probe,center:[4.7,6.7,0]}).hits,[hit('blade','fixed',0)],'on the blade');
  // Rotating the probe 45° changes its reach along the blade normal from
  // .1·√2 to .1: a centre .12 m off the blade touches only when unrotated.
  const off=.12*Math.SQRT1_2;
  deepEqual(world.overlapBox({...probe,center:[4+off,6-off,0]}).hits,[hit('blade','fixed',0)]);
  deepEqual(world.overlapBox({...probe,center:[4+off,6-off,0],rotation:axisAngle([0,0,1],Math.PI/4)}).hits,[],'query rotation is honoured');
  // Sweep across the blade over 8 m: the 8 mm sheet must stop the box.
  const crossing=world.sweepBox({...probe,center:[4.5,3,0],direction:[0,1,0],maxDistance:8});
  equal(crossing.id,'blade');
  // The blade's lower face is y=x+2-.004·√2. The box's upper-left edge
  // (x=4.4, .1 above the centre) meets it first.
  ok(near(crossing.distance,3.3-.004*Math.SQRT2,1e-6),`blade distance ${crossing.distance}`);
  ok(crossing.normal.every((v,i)=>near(v,[Math.SQRT1_2,-Math.SQRT1_2,0][i],1e-3)));
  deepEqual(world.sweepBox({...probe,center:[4.5,3,0],direction:[0,1,0],maxDistance:8,excludeBodyIds:['blade']}),undefined);
  equal(world.sweepBox({...probe,center:[0,6,0],direction:[1,0,0],maxDistance:12,excludeBodyIds:['blade']}).id,'far','filter exposes the body behind');
  equal(world.sweepBox({...probe,center:[0,6,0],direction:[1,0,0],maxDistance:12}).id,'blade','omitting the filter changes the witness');
});

test('oriented overlaps agree with an independent closed-form oracle on 60 sphere targets',async t=>{
  let state=0x2f6e2b1;
  const random=()=>(state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32;
  const targets=Array.from({length:60},(_,i)=>({id:'t'+String(i).padStart(2,'0'),position:[random()*6-3,5+random()*4,random()*6-3],radius:.08+random()*.3}));
  const source=scene(targets.map(({id,position})=>n(id,position)),{gravity:[0,0,0],bodies:targets.map(({id,radius})=>b(id,'fixed',ball(radius)))});
  const world=await fresh(t,source);
  let positives=0, negatives=0, skipped=0, mutantDisagreements=0;
  for(let i=0;i<200;i++){
    const rotation=axisAngle([random()-.5,random()-.5,random()-.5+1e-3],random()*Math.PI*2);
    const center=[random()*4-2,6+random()*2,random()*4-2];
    const capsule=i%2===1;
    const query=capsule?{center,rotation,radius:.1+random()*.4,halfHeight:.1+random()*1.2}
      :{center,rotation,halfExtents:[.1+random()*1.2,.05+random()*.6,.1+random()*.9]};
    const gap=capsule?capsuleSphereGap:boxSphereGap;
    const actual=new Set(world[capsule?'overlapCapsule':'overlapBox']({...query,maxHits:256}).hits.map(row=>row.id));
    for(const target of targets){
      const distance=gap(query,target.position,target.radius);
      // Poses are kept in single precision: a band of a micrometre is left undecided.
      if(Math.abs(distance)<1e-6){skipped++;continue;}
      equal(actual.has(target.id),distance<0,`${capsule?'capsule':'box'} ${i} vs ${target.id}: signed gap ${distance}`);
      distance<0?positives++:negatives++;
      // Controlled defect: the same oracle with a 5% larger volume.
      const mutant=capsule?{...query,radius:query.radius*1.05,halfHeight:query.halfHeight*1.05}
        :{...query,halfExtents:query.halfExtents.map(v=>v*1.05)};
      if(actual.has(target.id)!==(gap(mutant,target.position,target.radius)<0))mutantDisagreements++;
    }
  }
  ok(positives>200&&negatives>10000&&skipped<10,`coverage ${positives}/${negatives}/${skipped}`);
  ok(mutantDisagreements>20,`a 5% scale mutant must be rejected: ${mutantDisagreements} disagreements`);
});

test('a sweep ends a micrometre at most from where geometry says, on curved targets as on flat ones',async t=>{
  const source=scene([n('ball',[0,8,0]),n('block',[0,8,20])],{gravity:[0,0,0],bodies:[b('ball','fixed',ball(.2)),b('block','fixed',box(.3,.3,.3))]});
  const world=await fresh(t,source);
  let curved=0, flat=0, normal=0;
  for(let i=0;i<=40;i++){
    const offset=-.25+i*.0125, reach=Math.sqrt(.09-offset*offset);
    // Upright capsule (r=.1) whose axis passes the ball (r=.2) at `offset`:
    // segment-to-point distance gives the exact travel.
    const hit=world.sweepCapsule({center:[-3,8.1,offset],radius:.1,halfHeight:.2,direction:[1,0,0],maxDistance:5});
    curved=Math.max(curved,Math.abs(hit.distance-(3-reach)));
    normal=Math.max(normal,Math.hypot(hit.normal[0]+reach/.3,hit.normal[1],hit.normal[2]-offset/.3));
    flat=Math.max(flat,Math.abs(world.sweepCapsule({center:[-3,8,20+offset/2],radius:.1,halfHeight:.2,direction:[1,0,0],maxDistance:5}).distance-2.6));
    if(Math.abs(offset)<=.1)flat=Math.max(flat,Math.abs(world.sweepBox({center:[-3,8,offset],halfExtents:[.1,.1,.1],direction:[1,0,0],maxDistance:5}).distance-2.7));
  }
  ok(curved<1e-6,`capsule against sphere error ${curved} m`);
  ok(normal<5e-6,`capsule against sphere normal error ${normal}`);
  ok(flat<1e-6,`flat contact error ${flat} m`);
  t.diagnostic('largest errors: '+JSON.stringify({curved,flat,normal}));
});

test('ordering, caps and filters match the sphere overlap contract',async t=>{
  const definitions=[['zeta','fixed'],['delta','dynamic'],['alpha','kinematic']];
  for(const rows of [definitions,[...definitions].reverse()]){
    const source=scene(rows.map(([id])=>n(id,[0,3,0])),{gravity:[0,0,0],bodies:rows.map(([id,mode])=>b(id,mode,ball(.1)))});
    const world=await fresh(t,source);
    for(const [method,query] of [['overlapBox',{center:[0,3,0],halfExtents:[.5,.5,.5]}],['overlapCapsule',{center:[0,3,0],radius:.3,halfHeight:.4}]]){
      deepEqual(world[method](query),{tick:0,hits:[hit('alpha','kinematic',0),hit('delta','dynamic',0),hit('zeta','fixed',0)],truncated:false});
      deepEqual(world[method]({...query,maxHits:2}),{tick:0,hits:[hit('alpha','kinematic',0),hit('delta','dynamic',0)],truncated:true});
      deepEqual(world[method]({...query,maxHits:1,mode:'dynamic'}),{tick:0,hits:[hit('delta','dynamic',0)],truncated:false});
      deepEqual(world[method]({...query,mode:'dynamic',excludeBodyIds:['delta','alpha']}).hits,[]);
      const returned=world[method](query);
      returned.hits[0].parts[0]=99;
      equal(world[method](query).hits[0].parts[0],0);
    }
  }
});

test('compound parts, moving bodies, despawns and restored worlds are read without mutation',async t=>{
  const quarter=Math.SQRT1_2;
  const source=scene([n('lift',[2,8,0],{quaternion:[0,0,quarter,quarter]}),n('drop',[14,-4.1,0]),n('actor',[0,0,0])],{
    actors:[{id:'actor'}],
    bodies:[b('lift','kinematic',{kind:'compound',parts:[
      {shape:ball(.2),position:[0,0,-1]},
      {shape:box(5,.3,.2),position:[1,0,0],rotation:[0,0,quarter,quarter]},
    ]}),b('drop','dynamic',ball(.1))],
    paths:[{id:'lift',keys:[{tick:0,position:[2,8,0]},{tick:2,position:[14,8,0]}]}],
  });
  const world=await fresh(t,source), reference=await fresh(t,source);
  const probe={halfExtents:[.05,.05,.05],rotation:axisAngle([0,1,0],.4)};
  for(let tick=0;tick<=3;tick++){
    const snapshot=world.checkpoint(), journal=world.journal(), x=2+Math.min(tick,2)*6;
    const results=[
      world.overlapBox({...probe,center:[x,9,0]}),
      world.overlapCapsule({center:[x,8,-1],radius:.05,halfHeight:.05}),
      world.sweepBox({...probe,center:[x+3,12,0],direction:[0,-1,0],maxDistance:6}),
      world.sweepCapsule({center:[x,8,-3],radius:.1,halfHeight:.2,direction:[0,0,1],maxDistance:4}),
      world.overlapBox({center:[14,-4.1,0],halfExtents:[.3,.3,.3]}),
      world.overlapBox({center:[0,.5,0],halfExtents:[1,1,1]}),
    ];
    deepEqual(results[0],{tick,hits:[hit('lift','kinematic',1)],truncated:false});
    deepEqual(results[1],{tick,hits:[hit('lift','kinematic',0)],truncated:false});
    equal(results[2].part,1);
    ok(near(results[2].distance,3-.3-boxSupport(probe,[0,1,0]),1e-6)&&near(results[2].normal[1],1,1e-6));
    equal(results[3].part,0);
    ok(near(results[3].distance,2-.2-.1,1e-6)&&near(results[3].normal[2],-1,1e-6),'a curved pair');
    deepEqual(results[4].hits,tick===0?[hit('drop','dynamic',0)]:[],'despawned bodies leave the query');
    deepEqual(results[5].hits,[],'actor capsule and implicit floor are outside the trusted body query');
    const restored=await fresh(t,source,{snapshot});
    deepEqual([
      restored.overlapBox({...probe,center:[x,9,0]}),
      restored.sweepBox({...probe,center:[x+3,12,0],direction:[0,-1,0],maxDistance:6}),
    ],[results[0],results[2]],'same answers after a cold restore');
    deepEqual(world.checkpoint(),snapshot);
    deepEqual(world.journal(),journal);
    deepEqual(world.step(),reference.step(),'queried and unqueried worlds produce the same receipt');
    deepEqual(world.checkpoint(),reference.checkpoint());
  }
});

test('invalid volumes, rotations and budgets are refused before traversal',async t=>{
  const world=await fresh(t,scene([n('actor',[0,0,0]),n('fixed',[3,3,0])],{
    actors:[{id:'actor'}],bodies:[b('fixed','fixed',ball(.1))],
  }));
  const snapshot=world.checkpoint();
  const boxQuery={center:[0,0,0],halfExtents:[1,1,1]}, capsuleQuery={center:[0,0,0],radius:.5,halfHeight:.5};
  const shared=query=>[undefined,[],{...query,center:[0,,0]},{...query,center:[0,0,Infinity]},{...query,center:[0,0,10001]},
    {...query,rotation:[0,0,0,0]},{...query,rotation:[0,0,0,1.01]},{...query,rotation:[0,0,NaN,1]},{...query,rotation:[0,0,1]},
    {...query,mode:'visual'},{...query,excludeBodyIds:['actor']},{...query,excludeBodyIds:['fixed','fixed']},
    {...query,excludeBodyIds:null},{...query,layer:0}];
  const boxOnly=[{...boxQuery,halfExtents:[1,0,1]},{...boxQuery,halfExtents:[1,1]},{...boxQuery,halfExtents:[1,NaN,1]},
    {...boxQuery,halfExtents:[1,1,10001]},{...boxQuery,radius:1}];
  const capsuleOnly=[{...capsuleQuery,radius:0},{...capsuleQuery,halfHeight:0},{...capsuleQuery,halfHeight:Infinity},
    {...capsuleQuery,radius:10001},{...capsuleQuery,halfExtents:[1,1,1]}];
  const caps=query=>[{...query,maxHits:0},{...query,maxHits:257},{...query,maxHits:1.5}];
  const travel={direction:[1,0,0],maxDistance:1};
  const sweeps=query=>[{...query,...travel,direction:[0,0,0]},{...query,...travel,direction:[1,0]},{...query,...travel,maxDistance:0},
    {...query,...travel,maxDistance:10001},{...query,...travel,maxHits:1},{...query,direction:[1,0,0]}];
  for(const invalid of [...shared(boxQuery),...boxOnly,...caps(boxQuery)])throws(()=>world.overlapBox(invalid),TypeError);
  for(const invalid of [...shared(capsuleQuery),...capsuleOnly,...caps(capsuleQuery)])throws(()=>world.overlapCapsule(invalid),TypeError);
  for(const invalid of [...shared({...boxQuery,...travel}).slice(2),...boxOnly.map(q=>({...q,...travel})),...sweeps(boxQuery)])
    throws(()=>world.sweepBox(invalid),TypeError);
  for(const invalid of [...shared({...capsuleQuery,...travel}).slice(2),...capsuleOnly.map(q=>({...q,...travel})),...sweeps(capsuleQuery)])
    throws(()=>world.sweepCapsule(invalid),TypeError);
  deepEqual(world.checkpoint(),snapshot);
  const actor=world.actor('actor');
  for(const method of ['overlapBox','overlapCapsule','sweepBox','sweepCapsule'])ok(!Object.hasOwn(actor,method));
  // A nearly-unit quaternion inside the declared 1e-6 band is normalised.
  deepEqual(world.overlapBox({...boxQuery,center:[3,3,0],rotation:[0,0,0,1+5e-7]}).hits,[hit('fixed','fixed',0)]);
  world.dispose();
  throws(()=>world.overlapBox(boxQuery),/disposed/);
  throws(()=>world.sweepCapsule({...capsuleQuery,...travel}),/disposed/);
});

test('bounding-sphere pruning keeps near hits and far misses exact near the edge of the scene position range',async t=>{
  // Scene positions end at ±1,000 m: 5 cm of overlap and 10 cm of gap there.
  const far=990;
  const source=scene([n('slab',[far,2,-far]),n('pill',[far-3,2,-far]),n('near',[0,2,0]),n('hull',[6,2,0])],{gravity:[0,0,0],bodies:[
    b('slab','fixed',box(.5,.5,.5)),b('pill','fixed',{kind:'capsule',radius:.2,halfHeight:.6}),b('near','fixed',ball(.4)),
    b('hull','fixed',{kind:'convexHull',points:[[-.5,-.5,-.5],[.5,-.5,-.5],[0,.5,0],[0,-.5,.5]]})]});
  const world=await fresh(t,source);
  const ids=result=>result.hits.map(row=>row.id);
  deepEqual(ids(world.overlapSphere({center:[far+.75,2,-far],radius:.3})),['slab']);
  deepEqual(ids(world.overlapSphere({center:[far+.9,2,-far],radius:.3})),[]);
  deepEqual(ids(world.overlapBox({center:[far,2.75,-far],halfExtents:[.3,.3,.3]})),['slab']);
  deepEqual(ids(world.overlapCapsule({center:[far-3,3.15,-far],radius:.2,halfHeight:.2})),['pill']);
  deepEqual(ids(world.overlapCapsule({center:[far-3,3.3,-far],radius:.2,halfHeight:.2})),[]);
  deepEqual(ids(world.overlapBox({center:[far-1.5,2,-far],halfExtents:[2,3,2]})),['pill','slab'],'a large query still reaches both');
  equal(world.raycast({origin:[far-10,2,-far],direction:[1,0,0],maxDistance:20}).id,'pill');
  equal(world.raycast({origin:[far-10,2,-far],direction:[1,0,0],maxDistance:6}),undefined,'range ends before the capsule');
  equal(world.raycast({origin:[far-10,3.2,-far],direction:[1,0,0],maxDistance:20}),undefined,'passes above both');
  const sweep=world.sweepSphere({center:[far-10,2,-far],radius:.25,direction:[1,0,0],maxDistance:20});
  ok(sweep.id==='pill'&&Math.abs(sweep.distance-(7-.2-.25))<.02);
  equal(world.sweepBox({center:[far-1.5,2,-far-10],halfExtents:[.3,.3,.3],direction:[0,0,1],maxDistance:30}),undefined,'threads the gap between capsule and slab');
  equal(world.sweepBox({center:[far-.9,2,-far-10],halfExtents:[.3,.3,.3],direction:[0,0,1],maxDistance:30}),undefined,'10 cm clear of the slab');
  equal(world.sweepBox({center:[far-.7,2,-far-10],halfExtents:[.3,.3,.3],direction:[0,0,1],maxDistance:30}).id,'slab');
  // Shapes without a cheap bound (convex hull) are never pruned.
  deepEqual(ids(world.overlapSphere({center:[6,2,0],radius:.1})),['hull']);
  equal(world.sweepCapsule({center:[6,6,0],radius:.1,halfHeight:.2,direction:[0,-1,0],maxDistance:9}).id,'hull');
  equal(world.raycast({origin:[6,9,0],direction:[0,-1,0],maxDistance:9}).id,'hull');
  // A query that reaches from the origin to the far bodies in one sweep.
  // Kilometre-long sweeps: one meets the hull on its way, one passes over everything,
  // one runs the whole diagonal and ends on the far slab.
  equal(world.sweepSphere({center:[0,2,6],radius:.3,direction:[far,0,-far-6],maxDistance:9999}).id,'hull');
  equal(world.sweepSphere({center:[0,8,6],radius:.3,direction:[far,0,-far-6],maxDistance:9999}),undefined);
  const diagonal=world.sweepSphere({center:[0,2.2,-1.5],radius:.3,direction:[far,0,-far+1.5],maxDistance:9999});
  ok(diagonal.id==='slab'&&Math.abs(diagonal.distance-Math.hypot(far,far-1.5))<1.5,'reached the far slab after '+diagonal.distance+' m');
  equal(world.sweepSphere({center:[2,2,0],radius:.3,direction:[-1,0,0],maxDistance:5}).id,'near');
});
