// The frame of a world put elsewhere while it runs: what is far from the zero
// of the document is simulated as well as what is near it, and nothing in the
// world notices. Terrain here is a function of the place, laid in tiles.
import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';
import {SceneMotion, exportWorldJournal, replayWorldJournal} from '@this-rs/3d';
import {resolveNodePoses} from '@this-rs/3d/entities';
import {followPath, planPath} from '@this-rs/3d/navigation';
import {buildNavmesh, findPath, validateRoute} from '@this-rs/3d/navmesh';
import {createSessionHost, createViewClient, documentDigest} from '@this-rs/3d/session';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), sphere=radius=>({kind:'sphere',radius});
const drawn=shape=>shape.kind==='box'?{kind:'box',width:2*shape.halfExtents[0],height:2*shape.halfExtents[1],depth:2*shape.halfExtents[2]}:shape.kind==='sphere'||shape.kind==='capsule'?shape:{kind:'sphere',radius:.1};
const documentOf=(rows,{simulation={},actors=[]}={})=>({format:'this.world/1',scene:{version:'2',nodes:[
  ...Object.entries(rows).map(([id,{position=[0,0,0],shape}])=>({id,position,primitive:drawn(shape)})),...actors.map(({id,position})=>({id,position,primitive:sphere(.35)}))]},
  simulation:{...simulation,actors:actors.map(({position,...actor})=>actor),bodies:Object.entries(rows).map(([id,{position,...body}])=>({id,mode:'fixed',...body}))}});
const made=async(t,document,options)=>{const world=await createWorld(document,options);t.after(()=>world.dispose());return world;};
const plus=(a,b)=>a.map((v,k)=>v+b[k]), near=(a,b,limit,label='')=>ok(a.every((v,k)=>Math.abs(v-b[k])<=limit),label+' '+a+' for '+b+' (±'+limit+')');

// A country of hills, in tiles of 32 m that know the first cells of their neighbours, and what a host gives birth to in it.
const SIZE=32, CELLS=16, flat={id:'flat',kind:'heights',cells:[1,1],size:[SIZE,SIZE],heights:[0,0,0,0]};
const models={tile:{activation:'streamed',shape:{kind:'surface',surface:'flat'}},rock:{activation:'streamed',shape:{kind:'convexHull',points:[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1],[0,1.5,0]]}},
  crate:{mode:'dynamic',activation:'host',shape:box(.4,.4,.4)},ball:{mode:'dynamic',activation:'host',shape:sphere(.3)}};
const country=(more={},options={})=>documentOf({...models,...more},{...options,simulation:{surfaces:[flat],belowWorld:-100,...options.simulation}});
const hills=(x,z)=>4+2*Math.sin(x/11)*Math.cos(z/13);
/** The tile [i, j] of the world, told from a frame that stands at `origin`. */
const name=(i,j)=>'tile'+[i,j].map(v=>(v<0?'-w':'-e')+Math.abs(v)).join('');
const tileAt=(i,j,origin,atTick,height=hills)=>({body:name(i,j),like:'tile',atTick,position:[i*SIZE-origin[0],-origin[1],j*SIZE-origin[2]],surface:{kind:'heights',cells:[CELLS,CELLS],size:[SIZE,SIZE],apron:1,
  heights:Array.from({length:(CELLS+3)**2},(_,n)=>height(i*SIZE+((Math.floor(n/(CELLS+3))-1)/CELLS-.5)*SIZE,j*SIZE+((n%(CELLS+3)-1)/CELLS-.5)*SIZE))}});
const around=(at,origin,atTick,height,reach=1)=>{
  const [ci,cj]=[at[0]+origin[0],at[2]+origin[2]].map(v=>Math.round(v/SIZE)), out=[];
  for(let i=ci-reach;i<=ci+reach;i++)for(let j=cj-reach;j<=cj+reach;j++)out.push(tileAt(i,j,origin,atTick,height));
  return out;
};

test('what happens does not depend on where the frame is: the same state and the same hours, metres and thousands of kilometres away',async t=>{
  // A runner on nine tiles far from the ground of the document, crates and balls in front of it, two seconds in.
  const document=country({},{actors:[{id:'runner',speed:9,jumpSpeed:5,position:[320,hills(320,0)+.1,0]}]}), first=await made(t,document,{contacts:true});
  const start=[0,0,0], run=tick=>({actor:'runner',observedAt:tick,move:[.9,.3*Math.sin(tick/20)],...(tick%50===49?{jump:true}:{})});
  first.step([],{spawns:around([336,0,0],start,0,hills,2)});
  first.step([run(1)],{spawns:[...Array.from({length:6},(_,k)=>({body:'crate-'+k,like:'crate',atTick:1,position:[326+k*1.5,hills(326+k*1.5,k-2)+.6+k*.3,k-2]})),
    ...Array.from({length:4},(_,k)=>({body:'ball-'+k,like:'ball',atTick:1,position:[324+k*2,8+k,2-k]})),{body:'rock-0',like:'rock',atTick:1,position:[334,hills(334,1),1],rotation:[0,.6,0,.8]}]});
  while(first.tick<120)first.step([run(first.tick)]);
  const told=first.visible();
  // The same picture, hung elsewhere: only its origin, and where what is fixed stands from there, are other numbers.
  const elsewhere=origin=>({...structuredClone(told),...(origin.some(Boolean)?{origin}:{}),born:told.born.map(row=>({...row,...(row.at?{at:plus(row.at,origin)}:{})}))});
  const bare=receipt=>({...receipt,origin:undefined,spawns:undefined});
  const places=[[0,0,0],[-1024,0,8192],[65_536,-3,-7],[9_999_360,250,-9_999_360]], worlds=[];
  for(const place of places)worlds.push(await made(t,document,{visible:elsewhere(place),contacts:true}));
  deepEqual(worlds.map(world=>world.origin),places);
  let numbers=0;
  const same=(a,b,label)=>{deepEqual(a,b,label);numbers+=(JSON.stringify(a)??'').split(/[0-9]+(?:\.[0-9e+-]+)?/).length-1;};
  for(let n=0;n<240;n++){
    const tick=worlds[0].tick, from=worlds[0].origin;
    // Every second and a half the frame follows the runner, by the same number of metres everywhere.
    const by=n%90===89?worlds[0].pose('runner').position.map((v,k)=>k===1?0:Math.round(v/8)*8):null;
    const receipts=worlds.map((world,w)=>world.step([run(tick)],{...(by?{origin:plus(world.origin,by)}:{}),...(n===100?{spawns:[{body:'late',like:'ball',atTick:tick,position:[4,12,1]}]}:{}),...(n===150?{despawns:[{body:'rock-0',atTick:tick}]}:{})}));
    for(const [w,world] of worlds.entries()){
      if(!w)continue;
      same(bare(receipts[w]),bare(receipts[0]),'receipt '+tick+' at '+places[w]);
      if(n%30===29||by){
        const at=worlds[0].pose('runner').position, ray={origin:[at[0]+1,at[1]+6,at[2]],direction:[.2,-1,.1],maxDistance:40,targets:['bodies','actors','terrain']};
        for(const read of [w=>w.raycast(ray),w=>w.sweepSphere({center:ray.origin,radius:.4,direction:[0,-1,0],maxDistance:30}),w=>w.overlapBox({center:at,halfExtents:[6,3,6],targets:['bodies','actors']}),w=>w.touching(),w=>w.contacts(),w=>({...w.actor('runner').observe(),origin:undefined})])
          same(read(world),read(worlds[0]),'read at '+tick);
        ok(world.raycast(ray).distance>1);
        const [a,b]=[world,worlds[0]].map(world=>{const {origin,born,...rest}=world.visible();return {...rest,born:born.map(({at,...row})=>row)};});
        same(a,b,'state at '+tick);
      }
    }
    ok(from.every(Number.isInteger));
  }
  t.diagnostic(numbers+' numbers equal in '+(places.length-1)+' worlds beside the first, over 240 ticks with 2 recentrings');
});

test('a runner crosses three kilometres of tiles: its feet are on the hills to the last metre, as they are at the first',async t=>{
  // Along one row of tiles, those ahead laid as those behind are taken up; the frame follows every 128 m.
  const document=country({},{actors:[{id:'runner',speed:12,position:[320,hills(320,0)+.1,0]}]}), world=await made(t,document,{journalLimit:0});
  const stand=.02+.2+.35, wanted=x=>{const i=Math.round(x/SIZE);return [i-1,i,i+1];};
  const laid=new Set();
  let worst=[0,0], airborne=0, recentred=0, most=0;
  while(true){
    const tick=world.tick, origin=world.origin, at=plus(world.pose('runner').position,origin), need=wanted(at[0]);
    if(at[0]>3320)break;
    ok(tick<20_000);
    const to=Math.abs(at[0]-origin[0])>128?[Math.round(at[0]/64)*64,0,0]:undefined;
    const spawns=need.filter(i=>!laid.has(i)).map(i=>tileAt(i,0,to??origin,tick)), despawns=[...laid].filter(i=>!need.includes(i)).map(i=>({body:name(i,0),atTick:tick}));
    need.forEach(i=>laid.add(i));for(const i of [...laid])if(!need.includes(i))laid.delete(i);
    const {events:[event]}=world.step(tick?[{actor:'runner',observedAt:tick,move:[1,0]}]:[],{spawns,despawns,...(to?{origin:to}:{})});
    if(to)recentred++;
    // It lands first.
    if(tick<30)continue;
    airborne+=!event.grounded;
    const [x,y,z]=plus(event.position,world.origin);
    most=Math.max(most,Math.abs(event.position[0]));
    // The nearest point of the ground to the centre of the lower sphere: the tiles are flat between their corners, so it is their own height that is compared.
    const hit=world.raycast({origin:[event.position[0],event.position[1]+5,event.position[2]],direction:[0,-1,0],maxDistance:20,targets:['bodies']});
    ok(hit,'ground under '+[x,y,z]+' at '+tick+' '+JSON.stringify(event));
    const ground=event.position[1]+5-hit.distance, gap=y-world.origin[1]-ground-stand;
    // How far a capsule stands over the ground straight below it depends on its slope alone: at most that of these hills.
    ok(gap>-1e-4&&gap<.35*(Math.hypot(1,2/11*1.02)-1)+2e-3,'at '+x+': '+gap);
    const cell=SIZE/CELLS, i=Math.floor(x/cell+8), u=x/cell+8-i, told=hills((i-8)*cell,0)*(1-u)+hills((i-7)*cell,0)*u;
    if(Math.abs(z)<1e-3){const half=x<1820?0:1;worst[half]=Math.max(worst[half],Math.abs(ground+world.origin[1]-told));}
  }
  equal(airborne,0);
  ok(most<=129,'never more than '+most+' m from the origin of its world');
  ok(worst[0]<2e-5&&worst[1]<2e-5,'ground read '+worst+' m from the hills, before and after half way');
  t.diagnostic(world.tick+' ticks, '+recentred+' recentrings; ground within '+worst.map(v=>(v*1e6).toFixed(1)).join(' then ')+' µm of the hills');
});

test('a recentring moves nothing: what sleeps sleeps, what hangs hangs, what rides rides, and no zone sees anyone come or go',async t=>{
  // A stack asleep, a pendulum, a door with a motor, a lift with a rider and a crate on it, a zone with a body in it.
  const rows={floor:{position:[0,-.5,0],shape:box(30,.5,30)},low:{mode:'dynamic',position:[-4,.5,0],shape:box(.5,.5,.5)},high:{mode:'dynamic',position:[-4,1.5,0],shape:box(.5,.5,.5)},
    hook:{position:[0,6,-6],shape:box(.1,.1,.1)},bob:{mode:'dynamic',position:[2,6,-6],shape:sphere(.3)},post:{position:[8,1,8],shape:box(.1,1,.1)},door:{mode:'dynamic',position:[9.1,1,8],shape:box(.9,.9,.05)},
    lift:{mode:'kinematic',position:[6,.1,0],shape:box(2,.1,2)},load:{mode:'dynamic',position:[7,.71,0],shape:box(.5,.5,.5)},zone:{sensor:true,position:[-10,1,-10],shape:sphere(2)},guest:{mode:'dynamic',position:[-10,.4,-10],shape:sphere(.4)}};
  const document=documentOf(rows,{actors:[{id:'rider',speed:2,position:[5.5,.2,0]}],simulation:{
    paths:[{id:'lift',keys:[{tick:0,position:[6,.1,0]},{tick:300,position:[6,.1,0]},{tick:900,position:[1,4,5.5]}]}],
    joints:[{kind:'spherical',a:'hook',b:'bob',anchorA:[0,0,0],anchorB:[-2,0,0]},{kind:'revolute',a:'post',b:'door',anchorA:[0,0,0],anchorB:[-1.1,0,0],axisA:[0,1,0],axisB:[0,1,0],options:{motor:{velocity:.4,damping:20,maxForce:40}}}]}});
  const [still,moved]=[await made(t,document,{contacts:true}),await made(t,document,{contacts:true})];
  for(let n=0;n<600;n++)for(const world of [still,moved])world.step();
  const bodies=Object.keys(rows).filter(id=>rows[id].mode==='dynamic');
  const asleep=world=>{const saved=world.checkpoint();return saved.physics.bytes.length;};
  equal(asleep(still),asleep(moved));
  const at=(world,id)=>plus(world.pose(id).position,world.origin);
  for(const origin of [[64,0,-32],[-128,16,96],[-128,16,97],[0,0,0]]){
    // The two runs part by themselves, by rounding; what counts is how far they part in this one step.
    const everyone=[...bodies,'rider','lift','floor'], parted=()=>everyone.map(id=>at(moved,id).map((v,k)=>v-at(still,id)[k])), before=parted();
    const [a,b]=[still.step(),moved.step([],{origin})];
    deepEqual(b.origin,origin);
    deepEqual([b.sensorEvents,b.despawned,b.events.map(({position,...event})=>event)],[undefined,[],a.events.map(({position,...event})=>event)]);
    deepEqual(b.motors.length,1);near([b.motors[0].torque],[a.motors[0].torque],1e-3,'motor');
    parted().forEach((apart,i)=>near(apart,before[i],6e-5,everyone[i]+' at '+origin));
    // What was at rest is, to the bit of its speed; and what it stood on still bears it.
    const speeds=world=>Object.fromEntries(world.visible().bodies.map(({id,velocity,spin})=>[id,[velocity,spin]]));
    for(const id of ['low','high'])deepEqual(speeds(moved)[id],[[0,0,0],[0,0,0]]);
    const weight=world=>world.contacts({of:'load'}).contacts.reduce((sum,{a,impulse})=>sum+(a.id==='load'?-1:1)*(impulse?.[1]??0),0);
    near([weight(moved)],[weight(still)],2e-4,'what the lift bears');
    near([moved.jointState(1).angle],[still.jointState(1).angle],1e-3,'door');
    for(let n=0;n<40;n++){
      const [c,d]=[still.step(),moved.step()];
      deepEqual([d.sensorEvents,d.events[0].grounded,d.events[0].blocked],[c.sensorEvents,true,false]);
      near(plus(d.events[0].position,moved.origin),c.events[0].position,1e-4,'rider');
    }
    for(const id of bodies)near(at(moved,id),at(still,id),3e-3,id+' a while after '+origin);
  }
});

test('asleep means asleep: the backend is not woken by the frame, and wakes what loses its support as before',async()=>{
  const physics=await PhysicsWorld.create();
  for(const [id,x,y] of [['a',0,.5],['b',0,1.5],['c',3,.5]])physics.addRigidBody(id,{position:[x,y,0],shape:box(.5,.5,.5)});
  physics.addRigidBody('roller',{position:[-4,.3,0],shape:sphere(.3),velocity:[.5,0,0],canSleep:false});
  for(let n=0;n<900;n++)physics.step();
  const asleep=()=>['a','b','c','roller'].filter(id=>physics.props.get(id)?.body.isSleeping()), poses=()=>['b','c'].map(id=>plus(physics.getRigidPose(id).position,physics.origin));
  deepEqual(asleep(),['a','b','c']);
  const before=poses();
  equal(physics.rebase([512,-8,-256]),true);
  deepEqual([asleep(),physics.queriesStale],[['a','b','c'],false]);
  for(let n=0;n<120;n++)physics.step();
  deepEqual(asleep(),['a','b','c']);
  poses().forEach((pose,i)=>near(pose,before[i],3.1e-5,'asleep '+i));
  physics.removeProp('a');
  for(let n=0;n<30;n++)physics.step();
  deepEqual(asleep(),['c']);
  ok(poses()[0][1]<1.2,'what lost its support falls');
  equal(physics.rebase([512,-8,-256]),false,'the same place is no move');
  physics.dispose();
});

test('what stands on something still is not thrown when the frame goes aside, up or down, and its contacts are told from where the frame is',async()=>{
  // On a floor, one on the other, sliding slowly, and held by friction on a slope: none of them sleeps.
  const tilt=[0,0,Math.sin(.15),Math.cos(.15)], ids=['low','high','slow','held'];
  const run=async(origin,at)=>{
    const physics=await PhysicsWorld.create({belowWorld:-1000}), where=()=>ids.map(id=>plus(physics.getRigidPose(id).position,physics.origin)), seen=[];
    physics.addRigidBody('floor',{position:[0,1.5,0],shape:box(30,.5,30),fixed:true});
    physics.addRigidBody('slope',{position:[12,3,0],rotation:tilt,shape:box(6,.2,4),fixed:true,friction:1});
    for(const [id,x,y,more] of [['low',-4,2.5],['high',-4,3.5],['slow',-8,2.5,{friction:.05,velocity:[.02,0,0]}]])physics.addRigidBody(id,{position:[x,y,0],shape:box(.5,.5,.5),canSleep:false,...more});
    physics.addRigidBody('held',{position:[12,3.62,0],rotation:tilt,shape:box(.4,.4,.4),friction:1,canSleep:false});
    physics.keepContacts();
    for(let n=0;n<at+60;n++){
      if(n===at&&origin){
        const told=()=>structuredClone(physics.contacts()).map(({a,b,impulse,points})=>({a,b,impulse,points})), before=told();
        physics.rebase(origin);
        const after=told();
        ok(before.length>=4);
        deepEqual(after,before.map(row=>({...row,points:row.points.map(point=>({...point,position:point.position.map((v,k)=>v-origin[k])}))})));
      }
      physics.step();
      if(n>=at)seen.push(where());
    }
    physics.dispose();
    return seen;
  };
  const still=await run(null,120);
  for(const origin of [[1,0,0],[64,0,-32],[-128,16,96],[1024,-7,-512]])
    (await run(origin,120)).forEach((there,n)=>there.forEach((at,i)=>near(at,still[n][i],1e-4,ids[i]+' '+(n+1)+' ticks after '+origin)));
});

test('what does not move is where it was, to the bit, when the frame comes back: so is every ray at it',async t=>{
  // Places that single precision rounds, told by the document, by a birth, by a path, and by the triangles of the ground.
  const wave=(x,z)=>.7*Math.sin(x*1.3)+.4*Math.cos(z*1.7), side=9, vertices=[], triangles=[];
  for(let i=0;i<side;i++)for(let j=0;j<side;j++)vertices.push(i*2.1-8.3,wave(i,j),j*2.3-9.1);
  for(let i=0;i<side-1;i++)for(let j=0;j<side-1;j++){const a=i*side+j, b=a+side;triangles.push(a,a+1,b,a+1,b+1,b);}
  const rows={...models,sill:{position:[12.345,3.21,-7.89],shape:box(.31,.17,.43)},cloth:{position:[-30.1,2.2,17.7],shape:{kind:'surface',surface:'cloth'}},lift:{mode:'kinematic',position:[3.3,5.1,20.7],shape:box(1,.1,1)}};
  const document=documentOf(rows,{simulation:{surfaces:[flat,{id:'cloth',kind:'mesh',vertices:vertices.map(v=>v*.9),triangles}],terrain:{vertices,triangles},belowWorld:-1000,
    paths:[{id:'lift',keys:[{tick:0,position:[3.3,5.1,20.7]},{tick:90,position:[4.7,6.3,18.9]}]}]}});
  document.scene.nodes.find(({id})=>id==='cloth').quaternion=[0,Math.sin(.4),0,Math.cos(.4)];
  const [home,gone]=[await made(t,document),await made(t,document)];
  const spawns=[{body:'stone',like:'rock',atTick:0,position:[-3.7,.1,33.3],rotation:[0,.28,0,.96]},{...tileAt(2,1,[0,0,0],0),position:[64.1,-.3,32.7]}];
  for(const world of [home,gone])world.step([],{spawns});
  let seed=9;const random=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
  const aims=[[0,0,0],[-30,2,18],[-3.7,.5,33.3],[64,4,33],[3.3,5.1,20.7]];
  const rays=Array.from({length:400},(_,n)=>{const origin=[random()*100-35,20,random()*60-15], aim=aims[n%5];
    return {origin,direction:aim.map((v,k)=>v+(random()-.5)*(n%5===0?16:n%5===3?20:1)-origin[k]),maxDistance:120,targets:['bodies','terrain']};});
  const read=world=>[...Object.keys(rows),'stone','tile-e2-e1'].map(id=>world.pose(id)??null).concat(rays.map(ray=>world.raycast(ray)??null));
  const first=read(home);
  const met=Object.fromEntries(['ground','cloth','stone','tile-e2-e1','lift'].map(id=>[id,first.filter(hit=>hit?.kind&&hit.id===id).length]));
  ok(Object.values(met).every(Boolean),'the rays meet everything: '+JSON.stringify(met));
  for(const origin of [[1_000_003,-20,-999_999],[77,0,5],[-9_999_999,500,9_999_999],[0,0,0]]){
    home.step();gone.step([],{origin});
    // Away, the same ground is met by the same rays, as near as the numbers of that place can say; the far ones are not asked.
    if(Math.max(...origin.map(Math.abs))<1000)for(const ray of rays){
      const [a,b]=[home.raycast(ray),gone.raycast({...ray,origin:ray.origin.map((v,k)=>v-origin[k])})];
      equal(b?.id,a?.id);if(a)near([b.distance],[a.distance],3e-4);
    }
    deepEqual(gone.visible().bodies.find(({id})=>id==='stone').rotation,home.visible().bodies.find(({id})=>id==='stone').rotation);
  }
  deepEqual(read(gone),read(home));
  deepEqual(gone.visible(),home.visible());
  // And what is born away stands, back home, where its numbers said.
  gone.step([],{origin:[333,1,-222],spawns:[{body:'late',like:'rock',atTick:gone.tick,position:[-333+1.1,-1+2.2,222+3.3]}]});
  home.step([],{spawns:[{body:'late',like:'rock',atTick:home.tick,position:[1.1,2.2,3.3]}]});
  near(gone.pose('late').position,[1.1-333,2.2-1,3.3+222],2e-5);
  gone.step([],{origin:[0,0,0]});home.step();
  near(gone.pose('late').position,home.pose('late').position,1e-9);
});

test('a run is the same from a checkpoint or from its journal, before and after its frame went elsewhere; from a visible state too',async t=>{
  const document=country({},{actors:[{id:'runner',speed:7,position:[320,hills(320,0)+.1,0]}]});
  const options=world=>{
    const {tick,origin}=world;
    if(tick===0)return {spawns:around([336,0,0],[0,0,0],0,hills,2)};
    if(tick===1)return {spawns:[{body:'crate-1',like:'crate',atTick:1,position:[323,hills(323,0)+.7,0]},{body:'ball-1',like:'ball',atTick:1,position:[326,9,1]}]};
    if(tick===60)return {origin:[320,0,0],spawns:[{body:'rock-1',like:'rock',atTick:60,position:[14,hills(334,2),2]}]};
    if(tick===100)return {origin:[328,2,-8],despawns:[{body:'rock-1',atTick:100}]};
    if(tick===140)return {origin:[0,0,0]};
    return origin[0]&&tick%7===0?{origin}:{};
  };
  const drive=(world,until,receipts=[])=>{while(world.tick<until)receipts.push(world.step([{actor:'runner',observedAt:world.tick,move:[.8,.2]}],options(world)));return receipts;};
  const whole=await made(t,document), all=drive(whole,180);
  deepEqual(all.filter(({origin},i)=>origin&&origin.join()!==all[i-1]?.origin?.join()).map(({tick,origin})=>[tick,origin]),[[61,[320,0,0]],[101,[328,2,-8]],[141,[0,0,0]]]);
  ok(all.every(({tick,origin})=>(tick>60&&tick<142)===(origin!==undefined)||tick<=60||tick>=142));
  const half=await made(t,document);drive(half,120);
  for(const at of [59,60,61,100,120,141]){
    const world=await made(t,document);drive(world,at);
    const again=await made(t,document,{snapshot:world.checkpoint()});
    deepEqual(again.origin,world.origin);
    deepEqual(drive(again,180),all.slice(at));
    deepEqual(again.visible(),whole.visible());
    // Two worlds built from what anyone can read are the same, and stand where the first one did.
    const [a,b]=[await made(t,document,{visible:world.visible()}),await made(t,document,{visible:JSON.parse(JSON.stringify(world.visible()))})];
    deepEqual(a.visible(),world.visible());
    deepEqual(drive(a,180),drive(b,180));
    near(plus(a.pose('runner').position,a.origin),plus(whole.pose('runner').position,whole.origin),.05);
  }
  const {report}=await replayWorldJournal(document,JSON.parse(JSON.stringify(exportWorldJournal(whole))));
  deepEqual([report.firstReceiptDifference,report.finalMatches],[null,true]);
});

test('slow things keep their pace anywhere, once the frame is near them: a centimetre a second, sixty-four kilometres out',async t=>{
  // Ten seconds of a mote that nothing holds, from `at` metres off the origin of its frame; moved on by `by` metres each second.
  const glide=async(origin,at,by=0)=>{
    const physics=await PhysicsWorld.create({gravity:{x:0,y:0,z:0}}), x=()=>physics.getRigidPose('mote').position[0]+physics.origin[0];
    physics.rebase(origin);
    physics.addRigidBody('mote',{position:[at,1,5],shape:sphere(.1),velocity:[.01,0,0],canSleep:false});
    const from=x();
    for(let n=0;n<600;n++){
      if(by&&n%60===59)physics.rebase(plus(physics.origin,[by*(n%120===59?1:-1),0,0]));
      physics.step();
    }
    const gone=x()-from;
    physics.dispose();
    return gone/.1;
  };
  const paces={near:await glide([64_000,0,-64_000],5),home:await glide([0,0,0],5),followed:await glide([64_000,0,-64_000],5,4),far:await glide([63_005,0,0],1000)};
  t.diagnostic(JSON.stringify(paces));
  equal(paces.near,paces.home);
  near([paces.near,paces.followed],[1,1],5e-3);
  // The same mote a kilometre from the zero of its frame is already half as fast again: what a frame is for.
  ok(paces.far>1.4);
});

test('a frame may go up and down as well: a body has left the world by its own height, and where the document says',async t=>{
  const deep=(x,z)=>-60+hills(x,z), document=country({},{simulation:{belowWorld:-90}}), world=await made(t,document);
  world.step([],{origin:[640,-60,0],spawns:[tileAt(20,0,[640,-60,0],0,deep),{body:'low',like:'crate',atTick:0,position:[2,hills(642,0)+1,0]},{body:'off',like:'ball',atTick:0,position:[30,0,0]},{body:'deep',like:'rock',atTick:0,position:[60,-60,0]}]});
  let gone;
  for(let n=0;n<400&&!gone;n++)[gone]=world.step([],n===50?{origin:[640,40,0]}:{}).despawned;
  // Thirty metres down from the frame, ninety from the document; what stands still lower does not fall, and stays.
  deepEqual([gone.id,gone.reason],['off','below-world']);
  near(plus(world.pose('deep').position,world.origin),[700,-120,0],1e-3);
  ok(gone.position[1]+40<-90&&gone.position[1]+40>-91);
  near([world.pose('low').position[1]+40],[-60+hills(642,0)+.4],.08);
  equal(world.raycast({origin:[2,0,0],direction:[0,-1,0],maxDistance:200}).id,'low');
  // Where something was last seen is told from the frame of today, as everything is.
  const document2=documentOf({ball:{mode:'dynamic',position:[50,0,0],shape:sphere(.3)}}), other=await made(t,document2);
  while(!other.removal('ball'))other.step();
  const last=other.removal('ball').position;
  other.step([],{origin:[10,-3,7]});
  deepEqual(other.removal('ball').position,[last[0]-10,last[1]+3,last[2]-7]);
  deepEqual((await made(t,document2,{snapshot:other.checkpoint()})).removal('ball'),other.removal('ball'));
  // A document says how low its world goes; by itself, four metres.
  for(const belowWorld of [1,-1e7,NaN,'-4'])await rejects(createWorld(documentOf({ball:{shape:sphere(.3)}},{simulation:{belowWorld}})),/belowWorld/);
});

test('an origin that is none is refused, with all that came with it',async t=>{
  const world=await made(t,country({},{actors:[{id:'runner',position:[320,9,0]}]}));
  world.step([],{origin:[16,0,-16]});
  const saved=world.checkpoint(), journal=world.journal();
  for(const origin of [[.5,0,0],[0,0],[0,0,1e7+1],[NaN,0,0],['0',0,0],7,null,{x:0,y:0,z:0},[0,0,0,0]])
    throws(()=>world.step([],{origin,spawns:[{body:'ball-1',like:'ball',atTick:1,position:[1,1,1]}]}),/origin of a world/);
  // What is born at the place of the document, from a frame that has left it: refused before anything runs.
  throws(()=>world.step([],{origin:[2000,0,0],spawns:[{body:'crate',atTick:1}]}),/more than 1000 m from the origin/);
  throws(()=>world.step([],{origin:[2000,0,0],spawns:[{body:'ball-1',like:'ball',atTick:1,position:[1001,1,1]}]}),/more than 1000 m from the origin/);
  throws(()=>world.step([],{origin:[2000,0,0],spawns:[{...tileAt(0,0,[0,0,0],1),position:[32_769,0,0]}]}),/more than 32768 m from the origin/);
  deepEqual(world.checkpoint(),saved);deepEqual(world.journal(),journal);deepEqual(world.origin,[16,0,-16]);
  const forged=edit=>{const visible=world.visible();edit(visible);return createWorld(country({},{actors:[{id:'runner',position:[320,9,0]}]}),{visible}).then(other=>other.dispose());};
  await rejects(forged(visible=>{visible.origin=[.5,0,0];}),/visible state/);
  await forged(visible=>{visible.origin=[32,0,0];});
  // The caller keeps its array, the world its own.
  const origin=[8,0,8];world.step([],{origin});origin[0]=9;
  deepEqual(world.origin,[8,0,8]);
  world.origin[0]=9;deepEqual(world.origin,[8,0,8]);
});

test('whoever reads the world with its document goes on: routes, grids, the scene, a viewer on the network',async t=>{
  // A yard with walls, a door that stays open, and a plate on a wall that nothing simulates.
  const rows={floor:{position:[0,-.25,0],shape:box(12,.25,12)},west:{position:[-3,1,-3],shape:box(.2,1,6)},east:{position:[3,1,3],shape:box(.2,1,6)},crate:{mode:'dynamic',position:[6,.5,-6],shape:box(.5,.5,.5)}};
  const document=documentOf(rows,{actors:[{id:'walker',speed:3,position:[-8,0,-8]}]});
  document.scene.nodes.push({id:'plate',parent:'west',position:[.3,.5,0],primitive:sphere(.1)},{id:'sun',position:[5,9,5],primitive:sphere(.5)});
  const agent={radius:.35,halfHeight:.2}, maxStep=.2, start=[-8,0,-8], goal=[8,0,8];
  const [home,gone]=[await made(t,document),await made(t,document)], origins=[[16,0,-8],[-32,2,5],[7,-1,7],[0,0,0]];
  const mesh=buildNavmesh(document,{agent,maxStep}), route=findPath(mesh,{start,goal});
  equal(route.status,'found');
  const grid={grid:{origin:[-10,-10],cell:.5,width:41,depth:41},agent,maxStep,start:[4,4],startHeight:0,goal:[36,36],excludeBodyIds:['crate']};
  home.step();gone.step([],{origin:origins[0]});
  deepEqual(buildNavmesh(document,{agent,maxStep,world:gone}).cells.length,mesh.cells.length);
  const [a,b]=[home,gone].map(world=>planPath(world,grid));
  equal(a.status,'found');deepEqual(b.path.map(({position:[x,,z]})=>[x,z]),a.path.map(({position:[x,,z]})=>[x,z]));
  equal(validateRoute(gone,mesh,route,{excludeBodyIds:['crate']}).valid,true);
  // Everything that is drawn is told from one place, simulated or not.
  const drawnAt=world=>new Map(resolveNodePoses(document,world).nodes.map(({id,position})=>[id,position]));
  for(const [id,position] of drawnAt(gone))near(plus(position,gone.origin),drawnAt(home).get(id),2e-6,id);
  // A viewer, and a picture drawn between two ticks: nobody jumps when the frame does.
  const digest=await documentDigest(document), host=createSessionHost(gone,{actors:['walker'],run:'r',document:digest,areas:{cell:8,reach:2},entities:['walker','crate']}), inbox=[];
  const viewer=createViewClient({document:digest,send:bytes=>link.receive(bytes)}), link=host.connect('v',{actor:'walker',view:true,send:bytes=>inbox.push(bytes)});
  const motion=new SceneMotion({pose:id=>{const [x,y,z]=gone.pose(id).position;return {x,y,z,yaw:0};}});
  let state, arrived=false, last;
  for(let n=0;n<1200&&!arrived;n++){
    const {status,move,state:next}=followPath(gone,route.path,{actor:'walker',radius:.35,speed:3},state);
    state=next;arrived=status==='arrived';
    const origin=n%40===39?origins[Math.floor(n/40)%4]:undefined, before=gone.origin;
    viewer.tick(n);
    const tick=gone.tick;
    gone.step([{actor:'walker',observedAt:tick,move}],origin?{origin}:{});
    if(origin)motion.shift(origin.map((v,k)=>v-before[k]));
    motion.capture(['walker'],tick);
    const between=plus([...motion.sample(.5)].slice(0,3),gone.origin), at=plus(gone.pose('walker').position,gone.origin);
    if(last)near(between,plus(last,at).map(v=>v/2),1e-5,'drawn half way at '+tick);
    last=at;
  }
  equal(arrived,true);
  near([last[0],last[2]],[8,8],.15);
  let seen;
  for(let n=0;n<8;n++){
    viewer.tick(2000+n);host.step(n%2?{origin:origins[n%4]}:{});
    for(const bytes of inbox.splice(0))viewer.receive(bytes,2000+n);
    const now=viewer.entity('walker')?.position;
    if(seen&&now)near(now,seen,2e-3,'seen from outside');
    seen=now??seen;
    if(now)near(now,plus(gone.pose('walker').position,gone.origin),6e-4);
  }
  ok(seen,'the viewer sees the walker');
});
