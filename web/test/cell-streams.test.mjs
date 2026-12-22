// The ground that the world needs and the view of it, each with its own
// reach, over kilometres, in a frame that follows; and what a view that fails
// does to either.
import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createCellPublisher,createCellStreams} from '@this-rs/3d/cell-publication';
import {createWorld} from '@this-rs/3d/world';
import {decodeTile,tileIndex,tileMesh} from '@this-rs/3d/cell-tiles';
import {exportWorldJournal,replayWorldJournal} from '@this-rs/3d';
import {CELLS,SIZE,cellsOf,documentOf,groundOf} from '../support/country-fixture.mjs';
import {createDriver,createLibrary,journey,journeyDocument} from '../support/country-journey.mjs';

const library=createLibrary(), keyOf=cell=>cell.join(','), flush=()=>new Promise(resolve=>setImmediate(resolve));
const made=async(t,...given)=>{const world=await createWorld(...given);t.after(()=>world.dispose());return world;};
// The height of the ground at a place of the country, off the triangles that a view of the finest level draws.
function heightOf(x,z){
  const cell=[Math.round(x/SIZE),Math.round(z/SIZE)], {positions}=(heightOf.held??=new Map()).get(keyOf(cell))??heightOf.held.set(keyOf(cell),tileMesh(decodeTile(library(cell,0)),{skirt:0})).get(keyOf(cell));
  const u=((x-cell[0]*SIZE)/SIZE+.5)*CELLS, v=((z-cell[1]*SIZE)/SIZE+.5)*CELLS, i=Math.min(CELLS-1,Math.floor(u)), j=Math.min(CELLS-1,Math.floor(v)), [s,r]=[u-i,v-j], y=(i,j)=>positions[3*(i*(CELLS+1)+j)+1];
  return s+r<=1?y(i,j)+s*(y(i+1,j)-y(i,j))+r*(y(i,j+1)-y(i,j)):y(i+1,j+1)+(1-s)*(y(i,j+1)-y(i+1,j+1))+(1-r)*(y(i+1,j)-y(i+1,j+1));
}
// A stage that knows what is on it and where, and that anything out of order would break.
function stage(fault=()=>false){
  const on=new Map(), counts={stage:0,show:0,swap:0,hide:0,move:0}, call=(name,cell,visual)=>{counts[name]++;if(fault(name,cell,visual,counts[name]))throw new Error(name+' failed');};
  return {on,counts,
    stage(cell,visual){call('stage',cell,visual);if(on.get(keyOf(cell))?.visual===visual)throw new Error('staged on stage');},
    show(cell,visual,at){call('show',cell,visual);if(on.has(keyOf(cell)))throw new Error('shown twice');on.set(keyOf(cell),{visual,at});},
    swap(cell,visual,previous,at){call('swap',cell,visual);if(on.get(keyOf(cell))?.visual!==previous)throw new Error('swapped something else');on.set(keyOf(cell),{visual,at});},
    hide(cell,visual){call('hide',cell,visual);if(on.get(keyOf(cell))?.visual!==visual)throw new Error('hid something else');on.delete(keyOf(cell));},
    move(cell,visual,at){call('move',cell,visual);if(on.get(keyOf(cell))?.visual!==visual)throw new Error('moved something else');on.get(keyOf(cell)).at=at;}};
}

test('three kilometres at the speed of a train, over ground that is laid ahead in a frame that follows: to the last bit as over all of it at once',async t=>{
  const TICKS=6300, world=await made(t,journeyDocument(),{journalLimit:0}), track=[];
  let rays=0, farthest=0, frames=0;
  const run=await journey(world,{ticks:TICKS,library,each({tick,here,told:{receipt,ground},streams}){
    const poses=['rover','walker'].map(id=>world.pose(id).position), {origin}=world;
    if(receipt.origin&&track.length&&receipt.origin.some((v,k)=>v!==track.at(-1).origin[k]))frames++;
    farthest=Math.max(farthest,...poses[0].map(Math.abs));
    track.push({poses,origin,ground});
    ok(ground.added.length<=16&&ground.removed.length<=32);
    if(tick%20)return;
    // Where ground is published a ray meets it, at its height, and it is the cell that is there; elsewhere, nothing.
    const there=new Set(streams.published().ground.map(({cell})=>keyOf(cell)));
    for(const [dx,dz] of [[0,0],[31,3],[-40,17],[90,-60],[-150,20],[260,0]]){
      const x=here[0]+dx+.013, z=here[2]+dz+.007, cell=streams.cellOf([x,z]), hit=world.raycast({origin:[x-origin[0],60,z-origin[2]],direction:[0,-1,0],maxDistance:120,targets:['terrain','bodies'],excludeBodyIds:['rover']});
      equal(hit!==undefined,there.has(keyOf(cell)),'tick '+tick+' at '+[dx,dz]);rays++;
      if(hit){ok(Math.abs(60-hit.distance-heightOf(x,z))<2e-4,'tick '+tick+': '+(60-hit.distance)+' for '+heightOf(x,z));equal(hit.id,groundOf(cell,{}).body);}
    }
  }});
  const end=track.at(-1), whole=await made(t,journeyDocument(),{journalLimit:0}), where=end.poses[0].map((v,k)=>v+end.origin[k]);
  ok(where[0]>3000&&frames>=10&&farthest<256+1,JSON.stringify({where,frames,farthest}));
  // Everything on the way, laid by the thirty-two while they set out; the frame moves when it did.
  const cells=cellsOf([-3,-3],[Math.ceil(where[0]/SIZE)+3,3]), driver=createDriver(whole), tiles=cells.length;
  for(let tick=0;tick<TICKS;tick++){
    const {wrenches,commands}=driver.drive(), {origin,poses}=track[tick];
    whole.step(commands,{wrenches,...(origin.some((v,k)=>v!==whole.origin[k])?{origin}:{}),spawns:cells.splice(0,32).map(cell=>{const {position,...spawn}=groundOf(cell,decodeTile(library(cell,0)));return {...spawn,atTick:tick,position:position.map((v,k)=>v-origin[k])};})});
    deepEqual(['rover','walker'].map(id=>whole.pose(id).position),poses,'tick '+tick);
  }
  const {ground}=run.stats;
  ok(ground.peakResident<=60&&ground.failed===0&&rays>1500);
  equal(run.held.ground,ground.resident);run.streams.close();equal(run.held.ground,0);
  t.diagnostic(JSON.stringify({metres:Math.round(where[0]),tiles,frames,farthest:+farthest.toFixed(1),rays,peakResident:ground.peakResident,peakBytes:ground.bytes.ram.peakResident}));
});

test('whatever is seen, from however far, late or not at all, the world is the same world',async t=>{
  const TICKS=1300, wide={levels:[1,3,6],keepRadius:7,maxResident:225,maxLoading:24,maxReplacing:8,maxPublishing:12}, runs={};
  for(const [name,{view,viewLatency,fault}] of Object.entries({none:{},near:{view:{loadRadius:1,maxResident:9}},wide:{view:wide},slow:{view:wide,viewLatency:70},
    poor:{view:{...wide,maxBytes:{gpu:6e5}}},broken:{view:wide,fault:(call,cell,visual,n)=>(cell[0]+cell[1])%3===0&&call!=='hide'||call==='hide'&&n%4===0}})){
    const world=await made(t,journeyDocument(),{journalLimit:TICKS}), board=stage(fault);
    let worst=0, faults=0, most=0;
    const run=await journey(world,{ticks:TICKS,library,beyond:100,viewLatency,view:view&&{...view,...board},each({told,streams}){
      if(!view)return;
      const {origin}=world;
      faults+=streams.takeFaults().length;
      if(fault)return;
      // On stage: what the stream says, each at its place in the frame of now.
      deepEqual([...board.on.keys()].sort(),streams.published().view.map(({cell})=>keyOf(cell)).sort());
      for(const [key,{at}] of board.on)key.split(',').forEach((v,k)=>{worst=Math.max(worst,Math.abs(at[2*k]+origin[2*k]-v*SIZE));});
      most=Math.max(most,streams.stats().view.bytes.gpu?.resident??0);
    }});
    equal(worst,0);
    runs[name]={journal:JSON.stringify(world.journal()),checkpoint:JSON.stringify(world.checkpoint()),counts:board.counts,stats:run.stats.view,faults,most,frames:new Set(world.journal().map(({origin})=>String(origin))).size,world};
    // What was still on its way comes after the end, and is released then.
    run.streams.close();await flush();
    deepEqual([run.held,board.on.size>0&&!fault],[{ground:0,view:0},false],name);
  }
  for(const [name,run] of Object.entries(runs)){equal(run.journal,runs.none.journal,name);equal(run.checkpoint,runs.none.checkpoint,name);}
  ok(runs.none.frames>=5);
  // They did differ in what was seen.
  ok(runs.wide.counts.swap>60&&runs.wide.counts.move>800&&runs.slow.stats.published<runs.wide.stats.published&&runs.near.counts.swap===0,JSON.stringify([runs.wide,runs.slow].map(({counts,stats})=>({counts,stats}))));
  ok(runs.poor.most<=6e5&&runs.poor.most>5.4e5&&runs.wide.most>1e6,JSON.stringify([runs.poor.most,runs.wide.most]));
  ok(runs.broken.faults>150);
  const digest=createHash('sha256').update(runs.none.journal).digest('hex');
  t.diagnostic(JSON.stringify({digest:digest.slice(0,16),frames:runs.none.frames,...Object.fromEntries(['wide','slow','poor','broken'].map(name=>[name,{...runs[name].counts,faults:runs[name].faults,bytes:runs[name].stats.bytes.gpu.peakResident}]))}));
  // What was laid, taken up and recentred is in the journal: it is enough to go there again.
  const {report}=await replayWorldJournal(journeyDocument(),JSON.parse(JSON.stringify(exportWorldJournal(runs.wide.world))));
  deepEqual([report.firstReceiptDifference,report.finalMatches],[null,true]);
});

// A small country of flat cells, whose files come when the test says so.
const flatSpawn=(cell,height=0,name='')=>({body:'flat-'+cell.map(v=>v<0?'n'+-v:v).join('-')+name,like:'tile',position:[cell[0]*SIZE,0,cell[1]*SIZE],surface:{kind:'heights',cells:[1,1],size:[SIZE,SIZE],heights:[height,height,height,height]}});
function books(){const made=[];return {made,make(more){const row={released:0,...more};made.push(row);return {...row,dispose(){row.released++;}};},clean:()=>deepEqual(made.filter(({released})=>released!==1),[])};}
const settle=async(streams,world,ticks=6)=>{const out=[];for(let n=0;n<ticks;n++){streams.pump();await flush();await flush();out.push(streams.step(world));}return out;};
const under=(world,x,z)=>world.raycast({origin:[x-world.origin[0],50,z-world.origin[2]],direction:[0,-1,0],maxDistance:99})?.id;

test('a cell that nobody sees is taken out of the world as well; where the two are apart, the ground stays',async t=>{
  for(const [call,pattern] of [['stage',[false,false]],['show',[true,false]]]){
    const world=await made(t,documentOf()), ledger=books(), board=stage((name,cell)=>name===call&&keyOf(cell)==='1,0');
    const publisher=createCellPublisher({cellSize:SIZE,loadRadius:1,maxResident:9,maxLoading:9,view:board,prepare:async cell=>ledger.make({visual:{cell},spawn:flatSpawn(cell)})});
    publisher.focus([0,0]);publisher.pump();await flush();await flush();
    const seen=[];
    for(let n=0;n<4;n++){const {added,removed,failed}=publisher.step(world);seen.push({added:added.length,removed,failed,ground:under(world,SIZE,0)!==undefined,seen:board.on.has('1,0')});publisher.pump();await flush();}
    // Refused before the step, it never was there. Thrown at after it, it is there for one tick, and no more.
    deepEqual(seen.map(({ground})=>ground),[...pattern,false,false],call);deepEqual(seen.map(({seen})=>seen),[false,false,false,false]);
    deepEqual(seen.flatMap(({failed})=>failed),[{cell:[1,0],revision:0,reason:call+' failed'}]);
    deepEqual([seen[0].added,seen.flatMap(({removed})=>removed)],call==='stage'?[8,[]]:[9,[[1,0]]]);
    deepEqual(publisher.takeFaults().map(({tick,cell,call,reason})=>[tick,keyOf(cell),call,reason]),[[0,'1,0',call,call+' failed']]);
    equal(publisher.published().length,8);
    // It is not asked for again by itself; once its source has changed, it is, and it fails again.
    publisher.invalidate([1,0]);publisher.pump();await flush();await flush();
    equal(publisher.step(world).added.length,call==='stage'?0:1);
    publisher.close();ledger.clean();equal(board.on.size,0);
  }
  // Two streams: the ground is there all the same, and stays.
  const world=await made(t,documentOf()), ledger=books(), board=stage((name,cell)=>name==='show'&&keyOf(cell)==='1,0');
  const streams=createCellStreams({cellSize:SIZE,ground:{loadRadius:1,maxResident:9,maxLoading:9,prepare:async cell=>ledger.make({spawn:flatSpawn(cell)})},view:{...board,loadRadius:1,maxResident:9,maxLoading:9,maxPublishing:9,prepare:async cell=>ledger.make({visual:{cell}})}});
  streams.focus([0,0]);
  const told=await settle(streams,world);
  deepEqual(told.flatMap(({view})=>view.failed),[{cell:[1,0],revision:0,reason:'show failed'}]);deepEqual(told.flatMap(({ground})=>[...ground.failed,...ground.removed]),[]);
  equal(under(world,SIZE,0),'flat-1-0');deepEqual([streams.published().ground.length,streams.published().view.length,board.on.size],[9,8,8]);
  streams.close();ledger.clean();
});

test('a new version that cannot be shown leaves the old one, with the ground it stands for; new ground is laid over the old in one step',async t=>{
  let failing=false;
  const world=await made(t,documentOf([{id:'ball',mode:'dynamic',position:[3,1,3],shape:{kind:'sphere',radius:.5}}])), ledger=books(), board=stage(name=>name==='swap'&&failing), heights={};
  // The body keeps its name while the ground is the same, and has another when it is not.
  const publisher=createCellPublisher({cellSize:SIZE,loadRadius:0,maxResident:1,view:board,prepare:async(cell,{revision})=>{const height=heights[revision]??0;return ledger.make({visual:{cell,revision,height},spawn:flatSpawn(cell,height,height?'-r'+revision:'')});}});
  publisher.focus([0,0]);
  await settle({pump:()=>publisher.pump(),step:world=>publisher.step(world)},world,60);
  const height=()=>50-world.raycast({origin:[9,50,9],direction:[0,-1,0],maxDistance:99}).distance, ask=async()=>{publisher.invalidate([0,0]);publisher.pump();await flush();await flush();return publisher.step(world);};
  const y=world.pose('ball').position[1];
  // Another view of the same ground: the world is told nothing.
  const first=await ask();
  deepEqual([first.receipt.spawned,first.receipt.despawned,board.on.get('0,0').visual.revision],[undefined,[],1]);
  failing=true;
  const second=await ask();
  deepEqual([second.added,second.failed,board.on.get('0,0').visual.revision,publisher.published()],[[],[{cell:[0,0],revision:2,reason:'swap failed'}],1,[{cell:[0,0],revision:1,body:'flat-0-0'}]]);
  failing=false;
  // Other ground, half a metre up: laid over the old in the same step, and the ball, lifted, does not fall through.
  heights[3]=.25;
  const third=await ask();
  deepEqual([third.receipt.spawned.map(({id})=>id),third.receipt.despawned.map(({id})=>id)],[['flat-0-0-r3'],['flat-0-0']]);
  ok(Math.abs(height()-.25)<1e-6);
  for(let n=0;n<90;n++)publisher.step(world);
  ok(world.pose('ball').position[1]>y+.2);
  // The same when its view fails: the ground it stood for has gone, so it goes with it, one tick later.
  failing=true;heights[4]=.3;
  const fourth=await ask();
  deepEqual([fourth.receipt.spawned.map(({id})=>id),board.on.size],[['flat-0-0-r4'],0]);
  const fifth=publisher.step(world);
  deepEqual([fifth.receipt.despawned.map(({id})=>id),fifth.failed,publisher.published()],[['flat-0-0-r4'],[{cell:[0,0],revision:4,reason:'swap failed'}],[]]);
  publisher.close();ledger.clean();
});

test('what a view cannot take off, or cannot move, is not forgotten: nothing is released on stage',async t=>{
  const world=await made(t,documentOf()), ledger=books();
  let hides=0, moving=true;
  const board=stage((name,cell)=>name==='hide'&&keyOf(cell)==='-1,0'&&hides++<3||name==='move'&&!moving&&keyOf(cell)==='4,1');
  const streams=createCellStreams({cellSize:SIZE,recentre:{beyond:150},ground:{loadRadius:1,maxResident:20,maxLoading:20,prepare:async cell=>ledger.make({spawn:flatSpawn(cell)})},view:{...board,loadRadius:1,keepRadius:1,maxResident:9,maxLoading:9,maxPublishing:9,prepare:async cell=>ledger.make({visual:{cell,seen:true}})}});
  streams.focus([0,0]);await settle(streams,world,3);
  const row=ledger.made.find(({visual})=>visual&&keyOf(visual.cell)==='-1,0');
  // One cell east: the column behind is to leave, and one of it does not.
  streams.focus([SIZE,0]);
  streams.pump();await flush();
  const released=[];
  for(let n=0;n<4;n++){streams.step(world);released.push([row.released,board.on.has('-1,0')]);}
  deepEqual(released,[[0,true],[0,true],[0,true],[1,false]]);
  deepEqual(streams.takeFaults().map(({cell,call})=>[keyOf(cell),call]),[['-1,0','hide']],'told once');
  // Far enough for another frame: what cannot be moved is taken off, and its ground stays.
  await settle(streams,world,4);
  streams.focus([3*SIZE,0]);moving=false;
  const told=[];
  for(let n=0;n<8;n++){streams.pump();await flush();await flush();told.push(streams.step(world));}
  deepEqual(world.origin,[192,0,0]);
  streams.focus([5*SIZE+60,0]);
  for(let n=0;n<8;n++){streams.pump();await flush();await flush();told.push(streams.step(world));}
  deepEqual(world.origin,[380,0,0]);
  deepEqual(told.flatMap(({view})=>view.failed),[{cell:[4,1],revision:0,reason:'move failed'}].slice(0,told.flatMap(({view})=>view.failed).length));
  for(const [key,{at}] of board.on)equal(at[0]+world.origin[0],+key.split(',')[0]*SIZE);
  streams.close();ledger.clean();
});

test('one tick takes thirty-two births and thirty-two removals, those of the host among them; a world that refuses keeps both halves as they were',async t=>{
  const crate={id:'crate',position:[0,0,0],mode:'dynamic',activation:'host',shape:{kind:'box',halfExtents:[.2,.2,.2]}}, document=documentOf([crate]);
  document.scene.nodes.find(({id})=>id==='crate').primitive={kind:'box',width:.4,height:.4,depth:.4};
  const world=await made(t,document), ledger=books(), board=stage();
  const streams=createCellStreams({cellSize:SIZE,ground:{loadRadius:3,keepRadius:3,maxResident:49,maxLoading:49,maxPublishing:32,prepare:async cell=>ledger.make({spawn:flatSpawn(cell)})},view:{...board,loadRadius:1,maxResident:9,maxLoading:9,prepare:async cell=>ledger.make({visual:{cell}})}});
  const crates=n=>Array.from({length:20},(_,k)=>({body:'crate-'+n+'-'+k,like:'crate',atTick:world.tick,position:[k-10,2+n,0]}));
  streams.focus([0,0]);streams.pump();await flush();await flush();
  throws(()=>streams.step(world,[],{spawns:[{body:'crate-0',like:'nobody',atTick:0}]}));
  deepEqual([world.tick,board.on.size,streams.published()],[0,0,{ground:[],view:[]}]);
  const born=[], gone=[];
  for(let n=0;n<6;n++){const {receipt,ground}=streams.step(world,[],{spawns:n<2?crates(n):[]});born.push([receipt.spawned?.length??0,ground.added.length]);streams.pump();await flush();}
  deepEqual(born,[[32,12],[32,12],[16,16],[9,9],[0,0],[0,0]]);
  streams.focus([SIZE*40,0]);
  for(let n=0;n<8;n++){streams.pump();await flush();await flush();const {receipt,ground}=streams.step(world,[],{despawns:n<2?crates(n).map(({body,atTick})=>({body,atTick})):[]});gone.push([receipt.despawned.length,ground.removed.length]);ok(receipt.despawned.length<=32&&(receipt.spawned?.length??0)<=32);}
  equal(gone.reduce((sum,[,ground])=>sum+ground,0),49);equal(streams.published().ground.length,49);
  streams.close();ledger.clean();
});

test('ground for all who need it, told by the world; and where it is not yet',async t=>{
  const world=await made(t,documentOf([{id:'a',mode:'dynamic',position:[0,1,0],shape:{kind:'sphere',radius:.5}},{id:'b',mode:'dynamic',position:[900,1,0],shape:{kind:'sphere',radius:.5}}])), ledger=books();
  const streams=createCellStreams({cellSize:SIZE,recentre:{beyond:500},ground:{loadRadius:1,maxResident:24,maxLoading:24,prepare:async cell=>{if(keyOf(cell)==='15,1')throw new Error('no such file');return ledger.make({spawn:flatSpawn(cell)});}}});
  deepEqual(streams.follow(world,['b','a']),[[14,0],[0,0]]);
  equal(streams.missing().length,18);deepEqual(streams.missing().slice(0,2),[[0,0],[14,0]]);
  await settle(streams,world,2);
  deepEqual([world.origin,streams.missing()],[[900,0,0],[[15,1]]]);
  // In the new frame, the same places.
  deepEqual(streams.follow(world,['b','a']),[[14,0],[0,0]]);
  for(let n=0;n<60;n++)streams.step(world);
  for(const id of ['a','b'])ok(Math.abs(world.pose(id).position[1]-.5)<.02,id);
  throws(()=>streams.follow(world,['nobody']),/nobody is called nobody/);
  equal(streams.published().view,undefined);
  streams.close();ledger.clean();
});

test('options that mean nothing are refused, and what a loader brings is read',async t=>{
  const ground={loadRadius:0,maxResident:1,prepare(){}}, view={...stage(),loadRadius:0,maxResident:1,prepare(){}};
  createCellStreams({cellSize:1,ground,view}).close();
  for(const bad of [{},{ground:null},{ground:{}},{ground,view:null},{ground,view:{...view,show:undefined}},{ground,view:{...view,move:3}},{ground,view:{...view,prepare:undefined}},{ground,recentre:{}},{ground,recentre:{beyond:9000}},{ground,placeOf:4},{ground:{...ground,loadRadius:-1}}])
    throws(()=>createCellStreams({cellSize:1,...bad}),TypeError,JSON.stringify(bad));
  for(const [spawn,why] of [[{like:'tile',position:[0,1]},/invalid spawn/],[{like:'tile',mass:1},/spawn must be/],['tile',/spawn must be/],[{body:7},/invalid spawn/]]){
    let released=0;
    const world=await made(t,documentOf()), streams=createCellStreams({cellSize:SIZE,ground:{loadRadius:0,maxResident:1,prepare:()=>({spawn,dispose(){released++;}})}});
    streams.pump();await flush();await flush();
    const {ground}=streams.step(world);
    deepEqual([ground.added,released],[[],1]);ok(why.test(ground.failed[0].reason),ground.failed[0].reason);
    streams.close();
  }
  // Without a name of its own, ground is called after its cell, and lies at its centre.
  const world=await made(t,documentOf()), streams=createCellStreams({cellSize:SIZE,placeOf:([i,j])=>[i*SIZE,2,j*SIZE],ground:{loadRadius:0,maxResident:1,prepare:()=>({spawn:{like:'tile'},dispose(){}})}});
  streams.focus([-SIZE,2*SIZE]);
  await settle(streams,world,2);
  deepEqual(world.admitted().map(({id})=>id),['cell-n1-2']);equal(world.raycast({origin:[-SIZE,50,2*SIZE],direction:[0,-1,0],maxDistance:99}).distance,48);
  streams.close();
});
