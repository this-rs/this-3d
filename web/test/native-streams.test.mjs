// The same streams in a native host: tiles read from the same files, laid
// before whoever moves, in a frame that follows, and cells for a view to show.
//   THIS_3D_NATIVE_RUNNER=<binary> node --test test/native-streams.test.mjs
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {mkdtemp,rm,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWorld} from '@this-rs/3d/world';
import {SIZE,nameOf} from '../support/country-fixture.mjs';
import {createLibrary,journey,journeyDocument} from '../support/country-journey.mjs';
import {seeded} from '../support/random.mjs';
import {frameOf,nativeTrace} from './support/native-world-trace.mjs';

const RUNNER=process.env.THIS_3D_NATIVE_RUNNER, skip=RUNNER?false:'needs THIS_3D_NATIVE_RUNNER';
// A journey in the World, and all that a native host needs to make it: the files that were read, and what was asked.
async function made(t,{ticks,ground,view,latency=12,viewLatency=latency,beyond=100,changes=[],library=createLibrary()}){
  const document=journeyDocument(), world=await createWorld(document,{journalLimit:0}), frames=[], wrenches=[], intents=[];
  t.after(()=>world.dispose());
  const run=await journey(world,{ticks,library,ground,view:view&&{...view,show(){},swap(){},hide(){}},latency,viewLatency,beyond,changes,each({tick,told,commands,wrenches:pushed}){
    frames.push({...frameOf(world,document,told.receipt),streamed:{ground:told.ground,...(told.view?{view:told.view}:{})}});
    for(const {observedAt,...command} of commands)intents.push({...command,tick});
    wrenches.push(...pushed);
  }});
  run.streams.close();
  const cells=await mkdtemp(join(tmpdir(),'cells-'));
  t.after(()=>rm(cells,{recursive:true,force:true}));
  await Promise.all([...library.held].map(([name,bytes])=>writeFile(join(cells,name),bytes)));
  return {frames,cells,stats:run.stats,fixture:{format:'this-3d.native-conformance/1',ticks,world:document,intents,wrenches,
    streams:{cellSize:SIZE,like:'tile',follow:['rover','walker'],recentre:{beyond},latency,viewLatency,ground,...(view?{view}:{}),changes}}};
}
// Frame by frame: what is different between two whole runs would take more memory to tell than there is.
const same=(told,wanted,label='')=>{told.forEach((frame,i)=>deepEqual(frame,wanted[i],label+'tick '+(i+1)));equal(told.length,wanted.length);};
const GROUND={loadRadius:2,keepRadius:3,maxResident:60,maxLoading:10,maxPublishing:16};
const count=(frames,of)=>frames.reduce((sum,{streamed})=>sum+of(streamed),0);

test('a journey over ground read from files, in a frame that follows, is the same journey in a native host, to the last bit',{skip},async t=>{
  const view={levels:[1,3,5],keepRadius:6,maxResident:169,maxLoading:24,maxReplacing:6,maxPublishing:10,maxBytes:{gpu:7e5}};
  // The ground under the ball is another while it is there, and so is some that it comes back to never.
  const {frames,cells,fixture,stats}=await made(t,{ticks:1500,ground:GROUND,view,viewLatency:30,changes:[{atTick:200,cell:[1,0]},{atTick:201,cell:[2,0]},{atTick:202,cell:[2,0]},{atTick:600,cell:[5,1]},{atTick:601,cell:[-40,3]}]});
  const native=nativeTrace(RUNNER,fixture,{cells});
  same(native.frames,frames);
  const seen={frames:new Set(frames.map(({origin})=>String(origin))).size,laid:count(frames,({ground})=>ground.added.length),taken:count(frames,({ground})=>ground.removed.length),relaid:count(frames,({ground})=>ground.added.filter(({revision})=>revision>0).length),
    shown:count(frames,({view})=>view.added.length),levels:[0,1,2].map(level=>count(frames,({view})=>view.added.filter(row=>row.level===level).length))};
  ok(seen.frames>6&&seen.laid>90&&seen.taken>30&&seen.relaid>=2&&seen.shown>300&&seen.levels.every(n=>n>40),JSON.stringify(seen));
  t.diagnostic(JSON.stringify({...seen,gpu:stats.view.bytes.gpu}));
  // Files that are there at once, and a frame that follows every half cell: ground is laid in the very tick in which it moves.
  const quick=await made(t,{ticks:240,ground:GROUND,latency:0,beyond:SIZE/2});
  same(nativeTrace(RUNNER,quick.fixture,{cells:quick.cells}).frames,quick.frames,'at once, ');
  ok(quick.frames.filter(({origin,streamed},i)=>i&&streamed.ground.added.length&&String(origin)!==String(quick.frames[i-1].origin)).length>=1,'laid while the frame moves');
});

test('files that are late, missing or damaged do the same in both',{skip},async t=>{
  // Too late for the ball: it runs out of ground, and falls out of the world.
  const late=await made(t,{ticks:480,ground:{...GROUND,loadRadius:1,keepRadius:1,maxResident:20,maxLoading:3},latency:170});
  same(nativeTrace(RUNNER,late.fixture,{cells:late.cells}).frames,late.frames,'late, ');
  ok(Math.min(...late.frames.map(({poses})=>poses.find(pose=>pose?.id==='rover')?.position[1]??-100))<-50,'it fell');
  const {frames,cells,fixture}=await made(t,{ticks:240,ground:GROUND,view:{loadRadius:1,maxResident:9}}), clean=nativeTrace(RUNNER,fixture,{cells}).frames;
  same(clean,frames);
  await unlink(join(cells,nameOf([3,0],0)));await writeFile(join(cells,nameOf([-1,2],0)),'no tile, whatever its name says, and long enough to have a header');
  const told=nativeTrace(RUNNER,fixture,{cells}).frames.flatMap(({tick,streamed:{ground,view}})=>[...ground.failed,...view.failed].map(row=>({tick,...row})));
  deepEqual(told.filter(({cell})=>cell[0]===-1).map(({reason})=>reason),['cell tile: this is no tile'],'the view does not reach that far');
  ok(told.some(({cell,reason})=>cell[0]===3&&/^cell file 3_0_0\.t3d: /.test(reason)),JSON.stringify(told));
  // What the runner cannot do is refused by name, before it starts.
  const refused=(edit,options={cells})=>{const copy=structuredClone(fixture);edit(copy);let said;throws(()=>nativeTrace(RUNNER,copy,options),error=>{said=String(error.stderr);return true;});return said;};
  ok(/--cells/.test(refused(()=>{},{})));
  for(const [why,edit] of Object.entries({'an unknown key':f=>{f.streams.speed=1;},'a model that is none':f=>{f.streams.like='rover';},'nobody to follow':f=>{f.streams.follow=[];},'one that is not there':f=>{f.streams.follow=['nobody'];},'a frame that never moves':f=>{f.streams.recentre.beyond=0;},
    'too few places':f=>{f.streams.ground.maxResident=24;},'no reach':f=>{delete f.streams.ground.loadRadius;},'two reaches':f=>{f.streams.ground.levels=[1,2];},'levels that shrink':f=>{f.streams.view={levels:[2,1],maxResident:9};},'cells of no size':f=>{f.streams.cellSize=0;}}))
    ok(/Invalid native|unknown field/.test(refused(edit)),why);
});

// Both residencies on a walk drawn at random, with budgets that are short, over cells that weigh the same or do not:
// who is asked for, who comes and who leaves.
const uneven=()=>createLibrary(([i,j])=>({cells:[8,16,32][Math.abs(i*7+j*13)%3]}));
test('two residencies, two languages, one plan: the same cells come and go on walks drawn at random',{skip},async t=>{
  let moves=0, published=0;
  for(let seed=1;seed<=6;seed++){
    const random=seeded(seed), pick=(...list)=>list[Math.floor(random()*list.length)];
    const profile=()=>{const levels=pick([0,2],[1,3],[1,2,4],[0,1,2,3]), load=levels.at(-1);return {levels,keepRadius:load+pick(0,1,2),maxResident:(2*load+1)**2+pick(0,3,40),maxLoading:pick(2,5,12),maxReplacing:pick(1,3),maxPublishing:pick(2,6,20),...(random()<.6?{maxBytes:{gpu:pick(1.2e5,2.5e5,5e5)}}:{})};};
    const radius=pick(1,2), run=await made(t,{ticks:700,ground:{loadRadius:radius,keepRadius:radius+pick(0,1),maxResident:2*(2*radius+1)**2+pick(0,9),maxLoading:pick(4,9),maxPublishing:pick(3,16),...(random()<.5?{maxBytes:{ram:pick(4e5,8e5)}}:{})},view:profile(),
      ...(seed%2?{}:{library:uneven()}),latency:pick(0,3,15),viewLatency:pick(0,9,40),beyond:pick(60,150),changes:Array.from({length:6},()=>({atTick:Math.floor(random()*700),cell:[Math.floor(random()*8)-1,Math.floor(random()*4)-2]}))});
    const native=nativeTrace(RUNNER,run.fixture,{cells:run.cells});
    native.frames.forEach((frame,i)=>deepEqual(frame.streamed,run.frames[i].streamed,'walk '+seed+', tick '+(i+1)));
    same(native.frames,run.frames,'walk '+seed+', ');
    moves+=count(run.frames,({ground,view})=>ground.removed.length+view.removed.length);published+=count(run.frames,({ground,view})=>ground.added.length+view.added.length);
  }
  ok(moves>250&&published>900,JSON.stringify({moves,published}));
  t.diagnostic(JSON.stringify({published,moves}));
});
