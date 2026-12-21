import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

// Two fixed blocks side by side (a seam along x = 0, tops at y = 1), a crate on
// the ground, two actors and the ground the world comes with.
const box=(width,height,depth)=>({kind:'box',width,height,depth});
const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const yard={format:'this.world/1',scene:{version:'2',nodes:[
  {id:'a',position:[-1,.5,0],primitive:box(2,1,2)},{id:'b',position:[1,.5,0],primitive:box(2,1,2)},
  {id:'crate',position:[4,.25,3],primitive:box(.5,.5,.5)},
  {id:'guard',position:[5,0,0],primitive:{kind:'sphere',radius:.35}},{id:'walker',position:[5,0,2],primitive:{kind:'sphere',radius:.35}}]},
  simulation:{actors:[{id:'guard',speed:2},{id:'walker',speed:2}],
    bodies:[{id:'a',mode:'fixed',shape:half(1,.5,1)},{id:'b',mode:'fixed',shape:half(1,.5,1)},{id:'crate',mode:'dynamic',shape:half(.25,.25,.25)}]}};
const fresh=async(t,document=yard,ticks=1)=>{
  const world=await createWorld(document);t.after(()=>world.dispose());
  for(let i=0;i<ticks;i++)world.step([]);
  return world;
};
const ALL=['bodies','actors','terrain'], UP=[0,1,0], DOWN=[0,-1,0];
// An actor is a capsule of half height 0.2 and its own radius, upright, centred on its pose.
const ACTOR_HALF=.2, ACTOR_RADIUS=.35;
const close=(got,want,tolerance,label)=>ok(Math.abs(got-want)<=tolerance,label+': '+got+' for '+want+' (±'+tolerance+')');
const close3=(got,want,tolerance,label)=>want.forEach((value,i)=>close(got[i],value,tolerance,label+'['+i+']'));
const QUERIES=['raycast','overlapSphere','sweepSphere','overlapBox','overlapCapsule','sweepBox','sweepCapsule'];
// One valid query of each kind, to which the families are added.
const sample={
  raycast:{origin:[8,3,8],direction:DOWN,maxDistance:10},
  overlapSphere:{center:[2.5,.5,1],radius:6},
  sweepSphere:{center:[8,3,8],radius:.25,direction:DOWN,maxDistance:10},
  overlapBox:{center:[2.5,.5,1],halfExtents:[6,1,6]},
  overlapCapsule:{center:[2.5,.5,1],radius:5,halfHeight:1},
  sweepBox:{center:[8,3,8],halfExtents:[.3,.1,.3],direction:DOWN,maxDistance:10},
  sweepCapsule:{center:[8,3,8],radius:.2,halfHeight:.2,direction:DOWN,maxDistance:10},
};

test('bodies, actors and the ground are told apart, at the distances their shapes give',async t=>{
  const world=await fresh(t), tick=world.tick, guard=world.pose('guard').position;
  const top=guard[1]+ACTOR_HALF+ACTOR_RADIUS;
  // Rays.
  const ground=world.raycast({origin:[8,3,8],direction:DOWN,maxDistance:10,targets:ALL});
  deepEqual([ground.kind,ground.id,ground.tick],['terrain','ground',tick]);
  close(ground.distance,3,1e-5,'ray to the ground');close3(ground.position,[8,0,8],1e-5,'point on the ground');close3(ground.normal,UP,1e-6,'ground normal');
  const head=world.raycast({origin:[5,3,0],direction:DOWN,maxDistance:10,targets:ALL});
  deepEqual([head.kind,head.id],['actor','guard']);
  close(head.distance,3-top,1e-5,'ray to the top of the actor');close3(head.normal,UP,1e-5,'normal on top of the capsule');
  deepEqual(Object.keys(head).sort(),['distance','id','kind','normal','position','tick']);
  const flank=world.raycast({origin:[8,guard[1],0],direction:[-1,0,0],maxDistance:10,targets:ALL});
  deepEqual([flank.kind,flank.id],['actor','guard']);
  close(flank.distance,3-ACTOR_RADIUS,1e-5,'ray to the side of the actor');close3(flank.normal,[1,0,0],1e-5,'normal on its side');
  const lid=world.raycast({origin:[4,3,3],direction:DOWN,maxDistance:10,targets:ALL});
  deepEqual([lid.kind,lid.id],['body','crate']);close(lid.distance,2.5,1e-3,'ray to the crate');
  // Behind the actor on the same ray stands block b, 7 m away; it answers once the actor is not asked for.
  const through={origin:[9,.5,0],direction:[-1,0,0],maxDistance:20};
  deepEqual([world.raycast({...through,targets:ALL}).id,world.raycast({...through,targets:['bodies','terrain']}).id],['guard','b']);
  close(world.raycast({...through,targets:['bodies']}).distance,7,1e-5,'the block behind');
  equal(world.raycast({...through,targets:['terrain']}),undefined);

  // Sweeps: the centre travels until the shapes touch.
  const drop=world.sweepSphere({center:[8,3,8],radius:.25,direction:DOWN,maxDistance:10,targets:ALL});
  deepEqual([drop.kind,drop.id,drop.initialOverlap],['terrain','ground',false]);
  close(drop.distance,2.75,5e-5,'sphere to the ground');close3(drop.center,[8,.25,8],5e-5,'sphere centre on arrival');close3(drop.normal,UP,1e-4,'ground normal');
  deepEqual(Object.keys(drop).sort(),['center','distance','id','initialOverlap','kind','normal','tick']);
  const slab=world.sweepBox({center:[8,3,8],halfExtents:[.3,.1,.3],direction:DOWN,maxDistance:10,targets:['terrain']});
  close(slab.distance,2.9,5e-5,'box to the ground');close3(slab.normal,UP,1e-4,'ground normal under the box');
  const onHead=world.sweepSphere({center:[5,3,0],radius:.25,direction:DOWN,maxDistance:10,targets:ALL});
  deepEqual([onHead.kind,onHead.id],['actor','guard']);
  close(onHead.distance,3-top-.25,2e-3,'sphere onto the actor: a curved pair, inside the 2 mm band');
  const shoulder=world.sweepCapsule({center:[8,guard[1],0],radius:.2,halfHeight:.2,direction:[-1,0,0],maxDistance:10,targets:['actors']});
  deepEqual([shoulder.kind,shoulder.id],['actor','guard']);
  close(shoulder.distance,3-ACTOR_RADIUS-.2,2e-3,'capsule against capsule, side by side');close3(shoulder.normal,[1,0,0],5e-3,'normal between two upright capsules');
  const onCrate=world.sweepBox({center:[4,3,3],halfExtents:[.1,.1,.1],direction:DOWN,maxDistance:10,targets:ALL});
  deepEqual([onCrate.kind,onCrate.id,onCrate.mode,onCrate.part],['body','crate','dynamic',0]);
  close(onCrate.distance,2.4,1e-3,'box onto the crate');
  // Starting inside one of them: no travel, no normal, and the family is still named.
  deepEqual(world.sweepSphere({center:[5,guard[1],0],radius:.1,direction:UP,maxDistance:1,targets:ALL}),
    {kind:'actor',id:'guard',tick,distance:0,center:[5,guard[1],0],initialOverlap:true,normal:null});
  deepEqual(world.sweepBox({center:[8,.05,8],halfExtents:[.1,.1,.1],direction:UP,maxDistance:1,targets:ALL}),
    {kind:'terrain',id:'ground',tick,distance:0,center:[8,.05,8],initialOverlap:true,normal:null});

  // Overlaps: bodies by ID with their parts, then actors by ID, then the ground.
  deepEqual(world.overlapSphere({center:[5,.6,1],radius:1.2,targets:ALL}),
    {tick,hits:[{kind:'actor',id:'guard'},{kind:'actor',id:'walker'},{kind:'terrain',id:'ground'}],truncated:false});
  deepEqual(world.overlapBox({center:[0,1,0],halfExtents:[.2,.2,.2],targets:ALL}),
    {tick,hits:[{kind:'body',id:'a',mode:'fixed',parts:[0]},{kind:'body',id:'b',mode:'fixed',parts:[0]}],truncated:false});
  deepEqual(world.overlapCapsule({center:[4,.9,3],radius:.2,halfHeight:.3,targets:ALL}).hits,[{kind:'body',id:'crate',mode:'dynamic',parts:[0]}]);
  // The actor's capsule ends where its shape says: 1 mm above its top is clear, 1 mm into it is not.
  const above=radius=>world.overlapSphere({center:[5,top+.3,0],radius,targets:['actors']}).hits.length;
  deepEqual([above(.299),above(.301)],[0,1]);
  const beside=radius=>world.overlapSphere({center:[5+ACTOR_RADIUS+.3,guard[1],0],radius,targets:['actors']}).hits.length;
  deepEqual([beside(.299),beside(.301)],[0,1]);
  // The ground is a surface 24 m across: a volume well under it, or beyond its edge, does not touch it.
  equal(world.overlapSphere({center:[8,-2,8],radius:.5,targets:['terrain']}).hits.length,0);
  equal(world.overlapSphere({center:[13,0,0],radius:.5,targets:['terrain']}).hits.length,0);
  equal(world.overlapSphere({center:[11.8,0,0],radius:.5,targets:['terrain']}).hits.length,1);
});

test('each family answers only when it is asked for; without targets the result is the earlier one',async t=>{
  const world=await fresh(t);
  const wanted={bodies:['body:a','body:b','body:crate'],actors:['actor:guard','actor:walker'],terrain:['terrain:ground']};
  const subsets=[['bodies'],['actors'],['terrain'],['bodies','actors'],['bodies','terrain'],['actors','terrain'],ALL];
  for(const kind of ['overlapSphere','overlapBox','overlapCapsule'])for(const targets of subsets){
    const hits=world[kind]({...sample[kind],targets}).hits.map(hit=>hit.kind+':'+hit.id);
    deepEqual(hits,ALL.filter(family=>targets.includes(family)).flatMap(family=>wanted[family]),kind+' '+targets);
    // The order in which families are named changes nothing.
    deepEqual(world[kind]({...sample[kind],targets:[...targets].reverse()}),world[kind]({...sample[kind],targets}));
  }
  // The same ray or sweep, family by family: straight down onto the guard's head, then onto the ground under it.
  for(const kind of ['raycast','sweepSphere','sweepBox','sweepCapsule']){
    const at=targets=>{
      const query={...sample[kind],targets};
      query[kind==='raycast'?'origin':'center']=[5,3,0];
      return world[kind](query);
    };
    deepEqual([at(ALL).kind,at(['actors']).kind,at(['terrain']).kind,at(['bodies','terrain']).kind,at(['bodies'])],['actor','actor','terrain','terrain',undefined],kind);
    ok(at(['terrain']).distance>at(['actors']).distance+.5,kind+': the ground is farther than the head');
    deepEqual(at(['terrain','actors','bodies']),at(ALL),kind);
  }
  // Asking for bodies by name is asking as before, plus the name of the family.
  const strip=value=>value===undefined?value:Array.isArray(value?.hits)?{...value,hits:value.hits.map(({kind,...hit})=>hit)}:(({kind,...hit})=>hit)(value);
  const placed={raycast:{origin:[0,3,.2]},sweepSphere:{center:[0,3,.2]},sweepBox:{center:[0,3,.2]},sweepCapsule:{center:[0,3,.2]}};
  for(const kind of QUERIES){
    const query={...sample[kind],...placed[kind]}, legacy=world[kind](query), named=world[kind]({...query,targets:['bodies']});
    ok(legacy!==undefined,kind);
    deepEqual(strip(named),legacy,kind);
    ok(!('kind' in legacy)&&(legacy.hits??[legacy]).every(hit=>!('kind' in hit)),kind+': no family in the earlier result');
    ok((named.hits??[named]).every(hit=>hit.kind==='body'),kind);
  }
  // And without targets, neither an actor nor the ground is ever found.
  equal(world.raycast({origin:[5,3,0],direction:DOWN,maxDistance:10}),undefined);
  equal(world.sweepSphere({center:[8,3,8],radius:.25,direction:DOWN,maxDistance:10}),undefined);
  deepEqual(world.overlapSphere({center:[5,.6,1],radius:1.2}).hits,[]);
});

test('filters and order are stable: authored order, mode, exclusions and the hit limit',async t=>{
  const world=await fresh(t);
  // The same world written in the opposite order gives the same answers.
  const mirrored=structuredClone(yard);
  mirrored.scene.nodes.reverse();mirrored.simulation.bodies.reverse();mirrored.simulation.actors.reverse();
  const other=await fresh(t,mirrored);
  for(const kind of QUERIES)deepEqual(other[kind]({...sample[kind],targets:ALL}),world[kind]({...sample[kind],targets:ALL}),kind);
  const wide={...sample.overlapSphere,targets:ALL}, ids=result=>result.hits.map(hit=>hit.id);
  deepEqual(ids(world.overlapSphere(wide)),['a','b','crate','guard','walker','ground']);
  // `mode` and `excludeBodyIds` narrow the bodies and nothing else.
  deepEqual(ids(world.overlapSphere({...wide,mode:'dynamic'})),['crate','guard','walker','ground']);
  deepEqual(ids(world.overlapSphere({...wide,mode:'kinematic'})),['guard','walker','ground']);
  deepEqual(ids(world.overlapSphere({...wide,excludeBodyIds:['a','crate']})),['b','guard','walker','ground']);
  deepEqual(ids(world.overlapSphere({...wide,excludeActorIds:['guard']})),['a','b','crate','walker','ground']);
  deepEqual(ids(world.overlapSphere({...wide,excludeActorIds:['walker','guard'],mode:'fixed'})),['a','b','ground']);
  // On the seam two blocks are equally near: the first by ID answers, the other once the first is excluded.
  const seam={origin:[0,3,.2],direction:DOWN,maxDistance:10,targets:ALL};
  deepEqual([world.raycast(seam).id,world.raycast({...seam,excludeBodyIds:['a']}).id],['a','b']);
  equal(world.raycast({...seam,excludeBodyIds:['a']}).distance,world.raycast(seam).distance);
  // An excluded actor lets the ray through to what is behind it.
  const through={origin:[9,.5,0],direction:[-1,0,0],maxDistance:20,targets:ALL};
  deepEqual([world.raycast(through).id,world.raycast({...through,excludeActorIds:['guard']}).id],['guard','b']);
  // The hit limit cuts the one list, in its one order.
  for(const [maxHits,expected] of [[1,['a']],[3,['a','b','crate']],[4,['a','b','crate','guard']],[5,['a','b','crate','guard','walker']]])
    deepEqual([ids(world.overlapSphere({...wide,maxHits})),world.overlapSphere({...wide,maxHits}).truncated],[expected,true],'limit '+maxHits);
  deepEqual([ids(world.overlapBox({...sample.overlapBox,targets:ALL,maxHits:6})).length,world.overlapBox({...sample.overlapBox,targets:ALL,maxHits:6}).truncated],[6,false]);
});

test('support on a seam: a volume set down astride two blocks meets a flat top, not an edge',async t=>{
  const world=await fresh(t), tick=world.tick, worst={sphere:0,box:0,capsule:0};
  for(const z of [-.9,-.3,0,.4,.9]){
    const ray=world.raycast({origin:[0,3,z],direction:DOWN,maxDistance:10,targets:ALL});
    deepEqual([ray.id,ray.distance,ray.normal],['a',2,UP],'ray on the seam at z = '+z);
    const ball=world.sweepSphere({center:[0,3,z],radius:.25,direction:DOWN,maxDistance:10,targets:ALL});
    // A curved volume touches the seam at one point, on the edge of both blocks: an iterative cast, so either
    // block may be the nearer by a fraction of a millimetre. The distance and the normal are the flat top's.
    ok(['a','b'].includes(ball.id));close(ball.distance,1.75,3e-4,'sphere on the seam at z = '+z);close3(ball.normal,UP,2e-3,'sphere normal on the seam');
    worst.sphere=Math.max(worst.sphere,Math.abs(ball.distance-1.75));
    const foot=world.sweepBox({center:[0,3,z],halfExtents:[.3,.1,.05],direction:DOWN,maxDistance:10,targets:ALL});
    // A box lies flat on both tops: the two distances agree to a micrometre and the first block by ID answers.
    equal(foot.id,'a');close(foot.distance,1.9,1e-6,'box astride the seam at z = '+z);close3(foot.normal,UP,1e-5,'box normal astride the seam');
    worst.box=Math.max(worst.box,Math.abs(foot.distance-1.9));
    const leg=world.sweepCapsule({center:[0,3,z],radius:.1,halfHeight:.2,direction:DOWN,maxDistance:10,targets:ALL});
    ok(['a','b'].includes(leg.id));close(leg.distance,1.7,5e-5,'capsule on the seam at z = '+z);close3(leg.normal,UP,2e-3,'capsule normal on the seam');
    worst.capsule=Math.max(worst.capsule,Math.abs(leg.distance-1.7));
  }
  console.log('largest error on the seam: sphere '+(worst.sphere*1e6).toFixed(1)+' µm, box '+(worst.box*1e6).toFixed(2)+' µm, capsule '+(worst.capsule*1e6).toFixed(1)+' µm');
  // A box turned 30° about the vertical, astride the seam: still the flat top, at the same height.
  const turned=world.sweepBox({center:[0,3,0],halfExtents:[.3,.1,.2],rotation:[0,Math.sin(Math.PI/12),0,Math.cos(Math.PI/12)],direction:DOWN,maxDistance:10,targets:ALL});
  close(turned.distance,1.9,1e-5,'turned box astride the seam');close3(turned.normal,UP,1e-5,'its normal');
  // Astride, it overlaps both blocks; a hair to one side, one.
  const over=x=>world.overlapBox({center:[x,1.05,0],halfExtents:[.1,.1,.1],targets:ALL}).hits.map(hit=>hit.id);
  deepEqual([over(0),over(.101),over(-.101)],[['a','b'],['b'],['a']]);
  // Set down already touching: no travel, no normal, and the first block by ID.
  deepEqual(world.sweepBox({center:[0,1.05,0],halfExtents:[.1,.1,.1],direction:DOWN,maxDistance:1,targets:ALL}),
    {kind:'body',id:'a',mode:'fixed',part:0,tick,distance:0,center:[0,1.05,0],initialOverlap:true,normal:null});
  // The seam is no gap: a thin ray grazing down along it from any side finds the top, and one inside the blocks finds nothing new.
  equal(world.raycast({origin:[1e-7,3,0],direction:DOWN,maxDistance:10,targets:ALL}).id,'b');
  equal(world.raycast({origin:[-1e-7,3,0],direction:DOWN,maxDistance:10,targets:ALL}).id,'a');

  // And a real plank dropped astride the seam comes to rest level on it.
  const planked=structuredClone(yard);
  planked.scene.nodes.push({id:'plank',position:[0,1.5,.5],primitive:box(.6,.2,.6)});
  planked.simulation.bodies.push({id:'plank',mode:'dynamic',shape:half(.3,.1,.3)});
  const settled=await fresh(t,planked,180), plank=settled.pose('plank');
  close(plank.position[1],1.1,2e-4,'the plank rests on both tops');close(plank.position[0],0,1e-3,'it has not slid off the seam');
  ok(Math.hypot(plank.rotation[0],plank.rotation[1],plank.rotation[2])<1e-4,'and it lies level: '+plank.rotation);
  deepEqual(settled.overlapBox({center:plank.position,rotation:plank.rotation,halfExtents:[.3,.102,.3],excludeBodyIds:['plank'],targets:['bodies']}).hits.map(hit=>hit.id),['a','b']);
});

test('a turned convex hull is met where its faces are, by a ray, a sphere and a box',async t=>{
  // A unit cube given as a hull of its eight corners, turned 45° about the vertical: seen from +x it shows an edge,
  // and its faces have normals (±√½, 0, ±√½).
  const corners=[-.5,.5].flatMap(x=>[-.5,.5].flatMap(y=>[-.5,.5].map(z=>[x,y,z])));
  const turn=[0,Math.sin(Math.PI/8),0,Math.cos(Math.PI/8)], r=Math.SQRT1_2;
  const scene=shape=>({format:'this.world/1',scene:{version:'2',nodes:[{id:'hull',position:[0,2,0],quaternion:turn,primitive:{kind:'sphere',radius:.2}}]},
    simulation:{gravity:[0,0,0],bodies:[{id:'hull',mode:'fixed',shape}]}});
  const hull=await fresh(t,scene({kind:'convexHull',points:corners})), cuboid=await fresh(t,scene(half(.5,.5,.5)));
  // Seen from above the cube is a diamond with a corner at x = tip. A shape moving along -x at offset z meets a
  // face when its support point lands on that face, and the vertical edge at the corner otherwise.
  const tip=.5*Math.SQRT2, R=.1;
  for(const z of [.05,.2,.35,-.2]){
    const side=Math.sign(z), face=[r,0,side*r], line={direction:[-1,0,0],maxDistance:10,targets:ALL};
    const ray=hull.raycast({origin:[3,2,z],...line});
    equal(ray.kind,'body');close(ray.distance,3-(.5/r-Math.abs(z)),1e-5,'ray at z = '+z);close3(ray.normal,face,1e-5,'ray normal');
    // A disc of radius R: on the face if the touching point stays on the near side of the corner.
    const onFace=Math.abs(z)-R*r>=0;
    const discX=onFace?(.5+R)/r-Math.abs(z):tip+Math.sqrt(R*R-z*z), discNormal=onFace?face:[Math.sqrt(R*R-z*z)/R,0,z/R];
    const ball=hull.sweepSphere({center:[3,2,z],radius:R,...line});
    // On a face the normal is the face's to 0.001; on the edge it is within 0.01 (0.6°) of the radial direction.
    close(ball.distance,3-discX,1e-4,'sphere at z = '+z);close3(ball.normal,discNormal,onFace?1e-3:1e-2,'sphere normal');
    const pill=hull.sweepCapsule({center:[3,2,z],radius:R,halfHeight:.2,...line});
    close(pill.distance,3-discX,1e-4,'upright capsule at z = '+z);
    // A square of half side R: its corner on the face, or its flat side on the edge.
    const cornerOnFace=Math.abs(z)>=R;
    const squareX=cornerOnFace?(.5+R*Math.SQRT2)/r-Math.abs(z):tip+R;
    const block=hull.sweepBox({center:[3,2,z],halfExtents:[R,R,R],...line});
    close(block.distance,3-squareX,1e-4,'box at z = '+z);
    if(!cornerOnFace)close3(block.normal,[1,0,0],1e-3,'box normal, flat side on the edge');
    // The same cube authored as a box, by another path through the engine, agrees.
    close(cuboid.raycast({origin:[3,2,z],...line}).distance,ray.distance,1e-5,'hull and box, ray');
    close(cuboid.sweepSphere({center:[3,2,z],radius:R,...line}).distance,ball.distance,1e-4,'hull and box, sphere');
    close(cuboid.sweepBox({center:[3,2,z],halfExtents:[R,R,R],...line}).distance,block.distance,1e-4,'hull and box, box');
    close(cuboid.sweepCapsule({center:[3,2,z],radius:R,halfHeight:.2,...line}).distance,pill.distance,1e-4,'hull and box, capsule');
  }
  // Inside its bounding box but outside the turned cube: nothing is there.
  for(const world of [hull,cuboid]){
    equal(world.raycast({origin:[.6,5,.6],direction:DOWN,maxDistance:10,targets:['bodies']}),undefined);
    // …and the ray goes on to the ground under it.
    deepEqual([world.raycast({origin:[.6,5,.6],direction:DOWN,maxDistance:10,targets:ALL}).kind,world.raycast({origin:[.6,5,.6],direction:DOWN,maxDistance:10,targets:ALL}).distance],['terrain',5]);
    equal(world.raycast({origin:[.3,5,.3],direction:DOWN,maxDistance:10,targets:ALL}).distance,2.5);
    deepEqual(world.overlapBox({center:[.62,2,.62],halfExtents:[.08,.08,.08],targets:ALL}).hits,[]);
    equal(world.overlapBox({center:[.42,2,.42],halfExtents:[.08,.08,.08],targets:ALL}).hits.length,1);
    // A sphere beside the edge that points at +x: it touches at 0.7071 + radius, not at the bounding box.
    deepEqual([world.overlapSphere({center:[tip+.101,2,0],radius:.1,targets:ALL}).hits.length,world.overlapSphere({center:[tip+.099,2,0],radius:.1,targets:ALL}).hits.length],[0,1]);
  }
});

test('queries with families read and change nothing, and a restored world gives the same answers',async t=>{
  const world=await fresh(t,yard,30), before=world.checkpoint(), journal=world.journal();
  const ask=target=>QUERIES.map(kind=>target[kind]({...sample[kind],targets:ALL}));
  const answers=ask(world);
  for(let i=0;i<50;i++)ask(world);
  deepEqual(world.checkpoint(),before);deepEqual(world.journal(),journal);equal(world.tick,30);
  const restored=await createWorld(yard,{snapshot:before});t.after(()=>restored.dispose());
  deepEqual(ask(restored),answers);
  // Both step on to the same state, asked or not.
  const quiet=await fresh(t,yard,30);
  for(let i=0;i<30;i++){world.step([world.actor('walker').intent([1,0],world.tick)]);ask(world);quiet.step([quiet.actor('walker').intent([1,0],quiet.tick)]);restored.step([restored.actor('walker').intent([1,0],restored.tick)]);}
  deepEqual(world.checkpoint(),quiet.checkpoint());deepEqual(restored.checkpoint(),quiet.checkpoint());
  deepEqual(ask(restored),ask(world));
  // The actor is found where it has walked to.
  const walker=world.pose('walker').position;
  ok(walker[0]>5.9);
  equal(world.raycast({origin:[walker[0],3,walker[2]],direction:DOWN,maxDistance:10,targets:['actors']}).id,'walker');
  equal(world.raycast({origin:[5,3,2],direction:DOWN,maxDistance:10,targets:['actors']}),undefined);
});

test('families out of contract are refused before anything is read',async t=>{
  const world=await fresh(t), before=world.checkpoint();
  for(const kind of QUERIES){
    const query=sample[kind];
    for(const targets of [[],['bodies','bodies'],['props'],['bodies','actors','terrain','bodies'],'bodies',null,[undefined]])
      throws(()=>world[kind]({...query,targets}),TypeError,kind+' targets '+JSON.stringify(targets));
    throws(()=>world[kind]({...query,excludeActorIds:['guard']}),/actor exclusions need explicit targets/,kind);
    throws(()=>world[kind]({...query,targets:ALL,excludeActorIds:['nobody']}),/Invalid or duplicate collider query actor exclusion/,kind);
    throws(()=>world[kind]({...query,targets:ALL,excludeActorIds:['guard','guard']}),/Invalid or duplicate collider query actor exclusion/,kind);
    throws(()=>world[kind]({...query,targets:ALL,excludeActorIds:['crate']}),/actor exclusion/,kind+': a body is not an actor');
    throws(()=>world[kind]({...query,targets:ALL,excludeBodyIds:['guard']}),/collider query exclusion/,kind+': an actor is not a body');
    throws(()=>world[kind]({...query,targets:ALL,families:ALL}),TypeError,kind+' unknown field');
    // Bounds are checked as before, with or without families.
    const bad=kind==='raycast'?{origin:[NaN,3,8]}:{center:[NaN,3,8]};
    throws(()=>world[kind]({...query,...bad,targets:ALL}),TypeError,kind+' NaN');
  }
  throws(()=>world.overlapBox({...sample.overlapBox,halfExtents:[0,1,1],targets:ALL}),TypeError);
  throws(()=>world.sweepCapsule({...sample.sweepCapsule,radius:-1,targets:ALL}),TypeError);
  throws(()=>world.overlapSphere({...sample.overlapSphere,targets:ALL,maxHits:257}),TypeError);
  throws(()=>world.overlapSphere({...sample.overlapSphere,targets:ALL,excludeActorIds:Array.from({length:129},(_,i)=>'x'+i)}),TypeError);
  deepEqual(world.checkpoint(),before);
});
