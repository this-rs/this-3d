// The static world as a host lays it: tiles, hulls, compounds, any number of
// them in time, under names and with surfaces that the document never heard of.
import test from 'node:test';
import {deepEqual, equal, notEqual, ok, rejects, throws} from 'node:assert/strict';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';
import {exportWorldJournal, replayWorldJournal} from '@this-rs/3d';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), sphere=radius=>({kind:'sphere',radius}), drawn=shape=>shape.kind==='box'?{kind:'box',width:2*shape.halfExtents[0],height:2*shape.halfExtents[1],depth:2*shape.halfExtents[2]}:shape.kind==='sphere'?shape:{kind:'sphere',radius:.1};
const documentOf=(rows,{simulation={},actors=[]}={})=>({format:'this.world/1',scene:{version:'2',nodes:[...Object.entries(rows).map(([id,{position=[0,0,0],shape}])=>({id,position,primitive:drawn(shape)})),...actors.map(({id,position})=>({id,position,primitive:sphere(.35)}))]},
  simulation:{belowWorld:-200,...simulation,actors:actors.map(({position,...actor})=>actor),bodies:Object.entries(rows).map(([id,{position,...body}])=>({id,mode:'fixed',...body}))}});
const made=async(t,document,options)=>{const world=await createWorld(document,options);t.after(()=>world.dispose());return world;};
const near=(a,b,limit,label='')=>ok(Math.abs(a-b)<=limit,label+' '+a+' for '+b+' (±'+limit+')');
const SIZE=8, CELLS=8, flat={id:'flat',kind:'heights',cells:[1,1],size:[SIZE,SIZE],heights:[0,0,0,0]};
const grid=(height,more={})=>({kind:'heights',cells:[CELLS,CELLS],size:[SIZE,SIZE],heights:Array.from({length:(CELLS+1)**2},(_,n)=>height((Math.floor(n/(CELLS+1))/CELLS-.5)*SIZE,(n%(CELLS+1)/CELLS-.5)*SIZE)),...more});
const mesh=height=>{const {heights}=grid(height), vertices=[], triangles=[];
  for(let i=0;i<=CELLS;i++)for(let j=0;j<=CELLS;j++)vertices.push((i/CELLS-.5)*SIZE,heights[i*(CELLS+1)+j],(j/CELLS-.5)*SIZE);
  for(let i=0;i<CELLS;i++)for(let j=0;j<CELLS;j++){const a=i*(CELLS+1)+j, b=a+CELLS+1;triangles.push(a,a+1,b,a+1,b+1,b);}
  return {kind:'mesh',vertices,triangles};};
const streamed=shape=>({activation:'streamed',shape}), tile={...streamed({kind:'surface',surface:'flat'}),friction:.8};
const shapes={ball:sphere(.5),block:box(1,.5,1),pill:{kind:'capsule',radius:.3,halfHeight:.4},drum:{kind:'cylinder',radius:1,halfHeight:.3},gem:{kind:'convexHull',points:[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1],[0,1.2,0]]},
  stairs:{kind:'compound',parts:[0,1,2,3].map(i=>({shape:box(1,.1,.2),position:[0,.1+.2*i,.4*i]}))},tile:{kind:'surface',surface:'flat'}};
const down=(world,x,z,more={})=>world.raycast({origin:[x,20,z],direction:[0,-1,0],maxDistance:60,...more});

test('any solid that does not move may be laid and taken up again: it is met where it was laid, turned as it was, and leaves nothing',async t=>{
  const rows=Object.fromEntries(Object.entries(shapes).map(([id,shape])=>[id,{...streamed(shape),position:[0,-50,0]}]));
  rows.pill.shape={...shapes.pill};
  const document=documentOf(rows,{simulation:{surfaces:[flat]}});
  document.scene.nodes.find(({id})=>id==='pill').primitive={kind:'capsule',radius:.3,halfHeight:.4};
  const world=await made(t,document), tops={ball:.5,block:.5,pill:.7,drum:.3,gem:1.2,stairs:.2,tile:0};
  const names=Object.keys(shapes);
  world.step([],{spawns:names.map((like,k)=>({body:like+'-1',like,atTick:0,position:[30+k*10,2,5]}))});
  deepEqual(world.admitted().map(({like})=>like).sort(),[...names].sort());
  for(const [k,like] of names.entries()){const hit=down(world,30+k*10,5);deepEqual([hit.id,hit.normal[1]>.99||like==='gem'],[like+'-1',true]);near(20-hit.distance,2+tops[like],1e-5,like);}
  // On its side: a tile as a wall, stairs that go down, a pill lying.
  const lying=[0,0,Math.SQRT1_2,Math.SQRT1_2];
  world.step([],{despawns:names.map(like=>({body:like+'-1',atTick:1})),spawns:names.map((like,k)=>({body:like+'-2',like,atTick:1,position:[30+k*10,2,5],rotation:lying}))});
  equal(down(world,30+2*10,5).id,'pill-2');near(20-down(world,50,5).distance,2.3,1e-5,'a pill on its side');
  const wall=world.raycast({origin:[92,2,5.5],direction:[-1,0,0],maxDistance:5});
  deepEqual([wall.id,wall.normal.map(v=>Math.round(v)+0)],['tile-2',[1,0,0]]);
  const removals=world.step([],{despawns:names.map(like=>({body:like+'-2',atTick:2}))}).despawned;
  equal(removals.length,names.length);
  equal(names.every((_,k)=>down(world,30+k*10,5)===undefined),true);
  const saved=world.checkpoint();
  deepEqual([world.admitted(),saved.spawned],[[],undefined]);
});

test('a tile brings its own ground: heights or triangles, typed or not, and the receipt alone lays it again',async t=>{
  const bump=(x,z)=>1+.5*Math.cos(x)*Math.cos(z), document=documentOf({tile,ball:{mode:'dynamic',position:[0,3,0],shape:sphere(.4)}},{simulation:{surfaces:[flat]},actors:[{id:'walker',speed:3,position:[-3,1.8,0]}]});
  const world=await made(t,document), typed=grid(bump);
  typed.heights=Float32Array.from(typed.heights);
  const command={body:'a',like:'tile',atTick:0,position:[0,0,0],surface:typed};
  const receipt=world.step([],{spawns:[command,{body:'b',like:'tile',atTick:0,position:[SIZE,0,0],surface:mesh((x,z)=>bump(x+SIZE,z))}]});
  // What the caller does to its arrays afterwards is its own business.
  typed.heights.fill(9);command.surface.cells[0]=1;
  deepEqual(JSON.parse(JSON.stringify(receipt)),receipt);
  deepEqual(receipt.spawned.map(row=>Object.keys(row)),[['id','tick','like','position'],['id','tick','like','position']]);
  equal(Array.isArray(receipt.spawns[0].surface.heights),true);
  for(const [x,z] of [[0,0],[1,2],[-3,3],[SIZE-1,-2],[SIZE+3,1]]){const hit=down(world,x,z,{excludeBodyIds:['ball']});near(20-hit.distance,bump(x,z),1e-5,'at '+[x,z]);equal(hit.id,x<SIZE/2?'a':'b');}
  receipt.spawns[0].surface.heights.fill(-5);
  for(let n=0;n<200;n++)world.step([{actor:'walker',observedAt:world.tick,move:[.99,.1]}]);
  ok(world.pose('walker').position[0]>5&&world.pose('ball').position[1]>.8,'they stand on what was brought');
  const {report}=await replayWorldJournal(document,JSON.parse(JSON.stringify(exportWorldJournal(world))));
  deepEqual([report.firstReceiptDifference,report.finalMatches],[null,true]);
  // A checkpoint and a visible state carry it as well: they are all there is of that ground.
  const ask=world=>[...Array(40)].map((_,k)=>down(world,-3.7+k*.38,2.1)??null), {contacts,...options}={};
  for(const start of [{snapshot:world.checkpoint()},{visible:JSON.parse(JSON.stringify(world.visible()))}]){
    const again=await made(t,document,{...options,...start});
    deepEqual(ask(again),ask(world));deepEqual(again.visible(),world.visible());
  }
});

test('ground that changes is laid over the old in one tick: nobody on it falls, and those who stood on what is gone do',async t=>{
  // Away from the flat ground that a world without terrain has around its zero.
  const document=documentOf({tile,crate:{mode:'dynamic',position:[98,1.5,0],shape:box(.5,.5,.5)}},{simulation:{surfaces:[flat]},actors:[{id:'walker',speed:3,position:[101,1,0]}]}), world=await made(t,document);
  const level=(n,height)=>({body:'ground-'+n,like:'tile',atTick:world.tick,position:[100,0,0],surface:grid(height)});
  world.step([],{spawns:[level(0,()=>1)]});
  for(let n=0;n<120;n++)world.step();
  const before=['crate','walker'].map(id=>world.pose(id).position[1]);
  for(let n=1;n<=40;n++)world.step([],{despawns:[{body:'ground-'+(n-1),atTick:world.tick}],spawns:[level(n,(x,z)=>z>2?1+n*.05:1)]});
  ['crate','walker'].forEach((id,k)=>near(world.pose(id).position[1],before[k],1e-4,id));
  near(20-down(world,100,3.5).distance,3,1e-5,'the new ground');
  // A hole under the crate.
  world.step([],{despawns:[{body:'ground-40',atTick:world.tick}],spawns:[level(41,x=>x<-.5?-3:1)]});
  for(let n=0;n<120;n++)world.step();
  near(world.pose('crate').position[1],-2.5,.02,'the crate at the bottom');near(world.pose('walker').position[1],before[1],1e-4);
});

test('one the document names may be laid with a surface for that life only',async t=>{
  const document=documentOf({stage:{...tile,position:[3,1,-2]}},{simulation:{surfaces:[flat]}}), world=await made(t,document), read=()=>{const hit=down(world,3,-2);return hit?20-hit.distance:null;};
  equal(read(),null);
  world.step([],{spawns:[{body:'stage',atTick:0}]});near(read(),1,1e-6);
  world.step([],{despawns:[{body:'stage',atTick:1,generation:1}]});equal(read(),null);
  world.step([],{spawns:[{body:'stage',atTick:2,surface:grid(()=>2.5)}]});near(read(),3.5,1e-6);
  const saved=world.checkpoint(), again=await made(t,document,{snapshot:saved});
  near(20-down(again,3,-2).distance,3.5,1e-6);
  for(const each of [world,again]){each.step([],{despawns:[{body:'stage',atTick:3}]});each.step([],{spawns:[{body:'stage',atTick:4}]});near(20-down(each,3,-2).distance,1,1e-6);}
  deepEqual(world.checkpoint().spawned,[{id:'stage',tick:5}]);
  equal(saved.spawned[0].surface.heights.length,(CELLS+1)**2);
});

test('there is no end to such a map, only to how much of it is there at once',async t=>{
  const flight={kind:'compound',parts:[0,1,2,3,4].map(i=>({shape:box(1,.1,.2),position:[0,.1+.2*i,.4*i]}))};
  const document=documentOf({tile,stairs:streamed(shapes.stairs),flight:streamed(flight),pebble:{mode:'dynamic',activation:'host',shape:sphere(.2)}},{simulation:{surfaces:[flat],gravity:[0,0,0]}}), world=await made(t,document,{journalLimit:8});
  const place=(i,j)=>[i*SIZE,0,j*SIZE], sizes=[];
  let next=0;
  // Three thousand tiles go by, ninety-six at a time.
  while(next<3000){
    const tick=world.tick, old=world.admitted().filter(({generation})=>tick-generation>=2);
    const spawns=Array.from({length:32},(_,k)=>({body:'t-'+(next+k),like:'tile',atTick:tick,position:place((next+k)%100,Math.floor((next+k)/100)),surface:grid((x,z)=>.1*((next+k)%7)+.01*x)}));
    world.step([],{spawns,despawns:old.slice(0,32).map(({id})=>({body:id,atTick:tick}))});
    next+=32;
    if(next%960===0)sizes.push(JSON.stringify({...world.checkpoint(),physics:0}).length+world.checkpoint().physics.bytes.length);
  }
  equal(world.admitted().length,96);
  ok(Math.max(...sizes)<1.05*Math.min(...sizes),'a state that does not grow: '+sizes);
  // At once: a thousand and twenty-four pieces that stand still, on top of two hundred and fifty-six bodies that move.
  const full=await made(t,document,{journalLimit:0});
  const wave=(n,like,count=32)=>Array.from({length:count},(_,k)=>({body:like+'-'+n+'-'+k,like,atTick:full.tick,position:like==='pebble'?[k,40+n,0]:place(n,k)}));
  for(let n=0;n<8;n++)full.step([],{spawns:wave(n,'pebble')});
  throws(()=>full.step([],{spawns:wave(9,'pebble',1)}),/body budget/);
  for(let n=0;n<32;n++)full.step([],{spawns:wave(n,'tile')});
  throws(()=>full.step([],{spawns:wave(32,'tile',1)}),/body budget/);
  equal(full.admitted().length,1280);
  const state=full.checkpoint();
  equal((await made(t,document,{snapshot:state})).admitted().length,1280);
  equal((await made(t,document,{visible:full.visible()})).admitted().length,1280);
  // Parts count too: four to a flight of stairs, four thousand and ninety-six in all.
  const parts=await made(t,document,{journalLimit:0});
  const flights=(n,like)=>({spawns:Array.from({length:32},(_,k)=>({body:'s-'+n+'-'+k,like,atTick:n,position:place(n,k)}))});
  for(let n=0;n<31;n++)parts.step([],flights(n,'stairs'));
  throws(()=>parts.step([],flights(31,'flight')),/body budget/,'one more step each is too many');
  parts.step([],flights(31,'stairs'));
  equal(parts.admitted().length,1024);
  // One leaves in the same tick: there is room for another.
  full.step([],{despawns:[{body:'tile-0-0',atTick:full.tick}],spawns:wave(32,'tile',1)});
  equal(full.admitted().length,1280);
});

test('a surface that is none is refused with its batch, and a state that lies about one is not believed',async t=>{
  const document=documentOf({tile,gem:streamed(shapes.gem),crate:{mode:'dynamic',activation:'host',shape:box(.5,.5,.5)}},{simulation:{surfaces:[flat]}}), world=await made(t,document);
  world.step([],{spawns:[{body:'ground',like:'tile',atTick:0,position:[0,0,0],surface:grid(()=>1)},{body:'gem-1',like:'gem',atTick:0,position:[20,0,0]}]});
  const saved=world.checkpoint(), journal=world.journal(), good=grid(()=>0);
  for(const surface of [{...good,heights:good.heights.slice(1)},{...good,heights:good.heights.map((v,k)=>k===7?NaN:v)},{...good,cells:[8.5,8]},{...good,cells:[300,8]},{...good,size:[0,8]},{...good,apron:1},{...good,apron:-1},{...good,apron:9},{...good,extra:1},
    {kind:'mesh',vertices:[0,0,0,1,0,0,2,0,0],triangles:[0,1,2]},{kind:'mesh',vertices:[0,0,0,1,0,0,0,0,1],triangles:[0,1,3]},{kind:'cloth'},null,7])
    throws(()=>world.step([],{spawns:[{body:'fine',like:'crate',atTick:1,position:[0,5,0]},{body:'bad',like:'tile',atTick:1,surface}]}),TypeError,JSON.stringify(surface)?.slice(0,80));
  throws(()=>world.step([],{spawns:[{body:'bad',like:'crate',atTick:1,surface:good}]}),/is not a surface/);
  deepEqual(world.checkpoint(),saved);deepEqual(world.journal(),journal);equal(world.pose('fine'),undefined);
  const forged=edit=>{const copy=structuredClone(saved);edit(copy.spawned.find(({id})=>id==='ground'),copy);return createWorld(document,{snapshot:copy}).then(other=>other.dispose());};
  await forged(()=>{});
  for(const edit of [row=>{row.like='crate';delete row.surface;},row=>{row.surface.heights.pop();},row=>{row.at=[1,2];},row=>{row.at=[0,0,1e9];},row=>{row.surface={kind:'cloth'};},
    (row,{spawned})=>{spawned.find(({id})=>id==='gem-1').surface=row.surface;}])await rejects(forged(edit),TypeError);
  // What a document may say of one: the rules of a fixed body, and no more than it can keep.
  const allowed=documentOf({tile:{...tile,restitution:.2,collisionGroups:[2,3]},gem:streamed(shapes.gem)},{simulation:{surfaces:[flat]}});
  validateWorldDocument(allowed);
  for(const [why,edit] of Object.entries({'one that moves':d=>{d.mode='dynamic';},'one that feels':d=>{d.sensor=true;},'one with a speed':d=>{d.velocity=[1,0,0];},'one that changes size':d=>{d.resizeBox=true;},'a joint':(d,all)=>{all.simulation.joints=[{a:'tile',b:'gem',anchorA:[0,0,0],anchorB:[0,0,0]}];},
    'a scaled node':(d,all)=>{all.scene.nodes[0].scale=2;},'many in one':(d,all)=>{all.scene.nodes[0].instances=[{position:[0,0,0]}];}})){
    const altered=structuredClone(allowed);edit(altered.simulation.bodies[0],altered);
    throws(()=>validateWorldDocument(altered),Error,why);
  }
});

test('who stands where in the queries does not change with what comes and goes',async t=>{
  // The same nine tiles, laid in two orders, some of them twice: the same answers.
  const document=documentOf({tile},{simulation:{surfaces:[flat]},actors:[{id:'eye',position:[0,6,0],sight:20}]}), wave=(x,z)=>.6*Math.sin(x*.7)+.4*Math.cos(z*.9);
  const lay=(world,order)=>{for(const n of order){const [i,j]=[n%3-1,Math.floor(n/3)-1];world.step([],{spawns:[{body:'t'+n,like:'tile',atTick:world.tick,position:[i*SIZE,0,j*SIZE],surface:grid((x,z)=>wave(x+i*SIZE,z+j*SIZE),{})}]});}};
  const [a,b]=[await made(t,document),await made(t,document)];
  lay(a,[0,1,2,3,4,5,6,7,8]);
  lay(b,[8,3,5,1,0,7]);b.step([],{despawns:['t3','t0'].map(body=>({body,atTick:b.tick}))});lay(b,[4,0,2,6,3]);
  let seed=21;const random=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
  const said=({tick,...answer}={})=>answer;
  for(let k=0;k<200;k++){
    const center=[random()*20-10,random()*3,random()*20-10], way={direction:[random()-.5,-random(),random()-.5],maxDistance:4+random()*8};
    deepEqual(said(b.raycast({origin:center,...way})),said(a.raycast({origin:center,...way})));
    deepEqual(said(b.sweepSphere({center,radius:.3,...way})),said(a.sweepSphere({center,radius:.3,...way})));
    deepEqual(said(b.overlapSphere({center,radius:1.5})),said(a.overlapSphere({center,radius:1.5})));
  }
  notEqual(a.overlapSphere({center:[SIZE/2,0,SIZE/2],radius:1}).hits.length,1);
});

test('whatever comes and goes far away, whoever walks here walks as if nothing did',async t=>{
  // Eighty tiles, a kilometre off. After a birth or a removal the backend once in eight ticks had no tree of what is
  // there, and an actor no ground for one tick: it sank by three millimetres, and a jump asked for then was refused.
  const document=documentOf({tile,floor:{...tile,activation:undefined,position:[0,0,0],shape:{kind:'surface',surface:'hills'}}},{simulation:{surfaces:[flat,{id:'hills',...grid((x,z)=>.3*Math.sin(x)+.2*Math.cos(z*1.3))}]},actors:[{id:'walker',speed:2,jumpSpeed:3,position:[0,.8,0]}]});
  delete document.simulation.bodies[1].activation;
  const calm=await made(t,document), busy=await made(t,document), far=(n,world)=>({body:'far-'+n,like:'tile',atTick:world.tick,position:[1000+n%10*SIZE,0,Math.floor(n/10)*SIZE]});
  let seed=7, next=80, refused=0;
  const random=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;}, there=Array.from({length:80},(_,n)=>n);
  for(let n=0;n<80;n+=32){for(const world of [calm,busy])world.step([],{spawns:there.slice(n,n+32).map(k=>far(k,world))});}
  for(let n=0;n<600;n++){
    const angle=n/25, command=world=>[{actor:'walker',observedAt:world.tick,move:[Math.cos(angle)*.9,Math.sin(angle)*.9],...(n%45===30?{jump:true}:{})}];
    // One, two or three at a time, now and then, and some come back.
    const gone=random()<.4?Array.from({length:1+Math.floor(random()*3)},()=>there.splice(Math.floor(random()*there.length),1)[0]):[], more=random()<.4&&there.length<100?Array.from({length:1+Math.floor(random()*3)},()=>next++):[];
    there.push(...more);
    const here=calm.step(command(calm)), told=busy.step(command(busy),{despawns:gone.map(k=>({body:'far-'+k,atTick:busy.tick})),spawns:more.map(k=>far(k,busy))});
    deepEqual(told.events,here.events,'tick '+here.tick);
    refused+=here.events[0].jump==='unsupported';
  }
  equal(refused,0);
});
