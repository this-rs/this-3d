import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {CAPABILITIES, INCARNATION_FORMAT, TICKET_FORMAT, createCast} from '@this-rs/3d/incarnation';
import {MODULE_API, createModuleHost} from '@this-rs/3d/modules';
import {createWorld} from '@this-rs/3d/world';

const ball={kind:'sphere',radius:.3};
// Alpha and beta see each other; spare stands behind a wall; the drone waits for its birth.
const source={format:'this.world/1',seed:11,scene:{version:'2',nodes:[
  {id:'alpha',position:[-3,0,0],primitive:ball},{id:'beta',position:[-1.5,0,0],primitive:ball},{id:'spare',position:[5,0,0],primitive:ball},
  {id:'wall',position:[2,1,0],primitive:{kind:'box',width:.4,height:2,depth:6}},
  {id:'drone',position:[0,2,-4],primitive:{kind:'box',width:.6,height:.6,depth:.6}}]},
  simulation:{actors:[{id:'alpha',speed:2},{id:'beta',speed:2},{id:'spare',speed:2}],bodies:[
    {id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.2,1,3]}},
    {id:'drone',mode:'dynamic',activation:'host',shape:{kind:'box',halfExtents:[.3,.3,.3]}}]}};
const fresh=async(t,options={})=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const scope={worldId:'yard',branch:'main'};
const wire=value=>JSON.parse(JSON.stringify(value));
const saved=(world,cast)=>({checkpoint:world.checkpoint(),journal:world.journal(),cast:cast.checkpoint()});

test('a character is a host identity bound to a body; a slow answer comes back on a ticket of plain data',async t=>{
  const world=await fresh(t),cast=createCast(world,scope);
  deepEqual(CAPABILITIES,['move','speak','push']);
  const mara=cast.bind({character:'mara',body:{actor:'alpha'},capabilities:['speak','move']});
  deepEqual(mara,{format:INCARNATION_FORMAT,world:'yard',branch:'main',character:'mara',incarnation:1,
    body:{kind:'actor',id:'alpha',generation:0},capabilities:['move','speak'],boundAt:0});
  deepEqual(cast.incarnation('mara'),mara);equal(cast.incarnation('nobody'),undefined);
  const turn=cast.begin('mara');
  deepEqual(turn.ticket,{format:TICKET_FORMAT,id:1,world:'yard',branch:'main',character:'mara',incarnation:1,
    body:{kind:'actor',id:'alpha',generation:0},observedAt:0,capabilities:['move','speak']});
  ok(Object.isFrozen(turn.ticket)&&Object.isFrozen(turn.ticket.body)&&Object.isFrozen(turn.ticket.capabilities));
  // What a controller holds is data: it survives a process boundary and gives no way to the world.
  deepEqual(wire(turn),{ticket:turn.ticket,observation:turn.observation,heard:[]});
  deepEqual(structuredClone(turn.observation),turn.observation);
  deepEqual([turn.observation.tick,turn.observation.self.id,turn.observation.visible.map(pose=>pose.id)],[0,'alpha',['beta','drone','wall'].filter(id=>turn.observation.visible.some(pose=>pose.id===id))]);
  ok(turn.observation.visible.some(pose=>pose.id==='beta')&&!turn.observation.visible.some(pose=>pose.id==='spare'),'the wall hides the spare body');
  // The world goes on for forty ticks while the answer is on its way.
  for(let tick=0;tick<40;tick++)deepEqual(cast.step().decisions,[]);
  equal(world.tick,40);
  const start=world.pose('alpha').position[2];
  const queued=cast.submit(wire(turn.ticket),{move:[0,1],ticks:30});
  deepEqual(queued,{ticket:1,character:'mara',incarnation:1,observedAt:0,validatedAt:40,status:'queued',kind:'move'});
  const first=cast.step();
  deepEqual(first.decisions,[{ticket:1,character:'mara',incarnation:1,observedAt:0,validatedAt:40,status:'committed',kind:'move'}]);
  deepEqual(first.receipt.commands,[{actor:'alpha',observedAt:40,move:[0,1]}]);
  const rest=[];
  for(let tick=0;tick<40;tick++)rest.push(...cast.step().decisions);
  deepEqual(rest,[{ticket:1,character:'mara',incarnation:1,observedAt:0,validatedAt:70,status:'stopped',kind:'move',reason:'completed'}]);
  ok(Math.abs(world.pose('alpha').position[2]-start-1)<.05,'thirty ticks at 2 m/s: '+(world.pose('alpha').position[2]-start));
  // A decision to do nothing is a decision: it uses the ticket and is committed with the tick.
  const idle=cast.begin('mara');
  deepEqual(cast.submit(idle.ticket,{}).status,'queued');
  deepEqual(cast.step().decisions.map(row=>[row.kind,row.status]),[['wait','committed']]);
  // The accepted commands are ordinary world commands: a cold world replays them with no cast.
  const cold=await fresh(t);
  for(const row of world.journal())deepEqual(cold.step(row.commands),row);
  deepEqual(cold.checkpoint(),world.checkpoint());
});

test('an answer is checked against the incarnation, the body, the tick and the capabilities; a refusal changes nothing',async t=>{
  let clock=0;
  const world=await fresh(t),cast=createCast(world,{...scope,maxAgeTicks:30,maxMillis:500,now:()=>clock});
  cast.bind({character:'mara',body:{actor:'alpha'},capabilities:['move']});
  cast.bind({character:'noor',body:{actor:'beta'},capabilities:['move','speak']});
  for(let tick=0;tick<5;tick++)cast.step();
  const before=saved(world,cast);
  const refused=(ticket,intent,reason,rest={})=>{
    const answer=cast.submit(ticket,intent);
    deepEqual([answer.status,answer.reason],['rejected',reason],JSON.stringify(answer));
    for(const [key,value] of Object.entries(rest))deepEqual(answer[key],value);
    deepEqual({checkpoint:world.checkpoint(),journal:world.journal()},{checkpoint:before.checkpoint,journal:before.journal},'the world is as it was after '+reason);
    return answer;
  };
  const go={move:[1,0],ticks:5};
  // Tickets that are not this cast's.
  refused(null,go,'invalid-ticket');refused({format:'this.ticket/2',id:1},go,'invalid-ticket');
  const other=createCast(world,{...scope,branch:'fork'});
  other.bind({character:'mara',body:{actor:'alpha'}});
  refused(other.begin('mara').ticket,go,'foreign-ticket');
  refused({...cast.begin('mara').ticket,world:'elsewhere'},go,'foreign-ticket');
  refused({...cast.begin('mara').ticket,id:999},go,'unknown-ticket');
  // A ticket is what the cast issued: more capabilities, another character, incarnation or body is a forgery.
  const issued=cast.begin('mara').ticket;
  for(const edit of [{capabilities:['move','speak']},{capabilities:[]},{character:'noor'},{incarnation:2},{body:{kind:'actor',id:'beta',generation:0}},
    {body:{kind:'actor',id:'alpha',generation:0,secret:1}},{observedAt:issued.observedAt+1},{admin:true}])
    refused({...issued,...edit},go,'forged-ticket');
  // The same ticket with its keys in another order, as another language's JSON would write it, is the same ticket.
  const sorted=value=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sorted(value[key])])):value;
  const reordered=sorted(cast.begin('noor').ticket);
  deepEqual(Object.keys(reordered).slice(0,3),['body','branch','capabilities']);
  equal(cast.submit(reordered,{}).status,'queued');
  deepEqual(cast.step().decisions.map(row=>[row.character,row.kind,row.status]),[['noor','wait','committed']]);
  before.checkpoint=world.checkpoint();before.journal=world.journal();
  // What the incarnation may do.
  refused(issued,{say:{to:'noor',text:'hello'}},'not-permitted',{kind:'say'});
  refused(issued,go,'already-used');
  refused(cast.begin('mara').ticket,{push:{force:[0,1,0]}},'not-permitted',{kind:'push'});
  for(const intent of [null,'north',{move:[2,0]},{move:[1,0],ticks:0},{move:[1,0],speed:3},{move:[1,0],say:{to:'noor',text:'hi'}},{jump:true}])
    refused(cast.begin('mara').ticket,intent,'invalid-intent');
  for(const say of [{to:'noor'},{to:'noor',text:''},{to:'noor',text:'x'.repeat(281)},{to:'noor',text:'hi',loud:true},{to:'noor.',text:'hi'},'hi'])
    refused(cast.begin('noor').ticket,{say},'invalid-intent',{kind:'say'});
  refused(cast.begin('noor').ticket,{say:{to:'noor',text:'to myself'}},'invalid-intent');
  refused(cast.begin('mara').ticket,{move:[1,0],target:'spare'},'target-not-observed',{kind:'move'});
  // A newer ticket for the same character replaces the older one.
  const older=cast.begin('mara').ticket,newer=cast.begin('mara').ticket;
  refused(older,go,'superseded');
  const earlier=cast.begin('noor').ticket;
  cast.begin('noor');
  refused(earlier,{},'superseded');
  refused(earlier,{say:{to:'mara',text:'late'}},'superseded');
  // Time: the wall clock of the decision, then its age in ticks.
  clock=501;
  refused(newer,go,'over-budget');
  clock=0;
  const aged=cast.begin('mara').ticket,agedToo=cast.begin('noor').ticket;
  const still=saved(world,cast);
  for(let tick=0;tick<31;tick++)cast.step();
  before.checkpoint=world.checkpoint();before.journal=world.journal();
  refused(aged,go,'expired',{observedAt:6,validatedAt:37});
  // Whatever the answer is, even to do nothing or to speak.
  refused(agedToo,{},'expired');
  refused(agedToo,{say:{to:'mara',text:'too late'}},'already-used');
  notDeepEqual(still.checkpoint,before.checkpoint);
  // The identity table did not move through any of this.
  deepEqual(cast.checkpoint().characters,before.cast.characters);
  // An accepted answer still goes through once the same ticket was not burnt by a refusal.
  equal(cast.submit(cast.begin('mara').ticket,go).status,'queued');
});

test('another body under the same identity is a new incarnation; a body that changed hands carries nothing over',async t=>{
  const world=await fresh(t),cast=createCast(world,scope);
  cast.bind({character:'mara',body:{actor:'alpha'},capabilities:['move']});
  throws(()=>cast.bind({character:'mara',body:{actor:'spare'}}),/mara already has a body: use rebind/);
  throws(()=>cast.bind({character:'noor',body:{actor:'alpha'}}),/alpha already carries mara/);
  throws(()=>cast.bind({character:'noor',body:{actor:'ghost'}}),/the world has no actor ghost/);
  throws(()=>cast.bind({character:'noor',body:{body:'wall'}}),/the world holds no dynamic body wall/);
  throws(()=>cast.bind({character:'noor',body:{actor:'beta',body:'drone'}}),/a body is \{actor: id\} or \{body: id\}/);
  throws(()=>cast.bind({character:'Noor',body:{actor:'beta'}}),/invalid character identity/);
  throws(()=>cast.bind({character:'noor',body:{actor:'beta'},capabilities:['fly']}),/capabilities are distinct entries/);
  throws(()=>cast.bind({character:'noor',body:{actor:'beta'},capabilities:['push']}),/only a dynamic body takes pushes/);
  throws(()=>cast.rebind('noor',{actor:'beta'}),/noor has no body to leave/);
  throws(()=>cast.begin('noor'),/noor has no body on yard\/main/);
  // A long walk is in progress, and another ticket is waiting, when the host gives mara another body.
  equal(cast.submit(cast.begin('mara').ticket,{move:[0,1],ticks:60}).status,'queued');
  for(let tick=0;tick<10;tick++)cast.step();
  const waiting=cast.begin('mara').ticket;
  const moved=cast.rebind('mara',{actor:'spare'});
  deepEqual([moved.incarnation,moved.body,moved.boundAt,moved.capabilities],[2,{kind:'actor',id:'spare',generation:0},10,['move']]);
  deepEqual(cast.submit(waiting,{move:[1,0]}),{ticket:2,character:'mara',incarnation:1,observedAt:10,validatedAt:10,status:'rejected',reason:'stale-incarnation'});
  const halt=cast.step();
  deepEqual(halt.decisions,[{ticket:1,character:'mara',incarnation:1,observedAt:0,validatedAt:10,status:'stopped',kind:'move',reason:'stale-incarnation'}]);
  const left=world.pose('alpha').position;
  for(let tick=0;tick<20;tick++)deepEqual(cast.step().decisions,[]);
  ok(Math.abs(world.pose('alpha').position[2]-left[2])<1e-3,'the body mara left stands still');
  // The new incarnation observes from its new body and acts through it.
  const next=cast.begin('mara');
  deepEqual([next.ticket.incarnation,next.ticket.body.id,next.observation.self.id],[2,'spare','spare']);
  equal(cast.submit(next.ticket,{move:[0,-1],ticks:5}).status,'queued');
  deepEqual(cast.step().receipt.commands.map(command=>command.actor),['spare']);
  // The body mara left is taken by someone else: a first incarnation, not mara's third.
  const intruder=cast.bind({character:'intruder',body:{actor:'alpha'}});
  deepEqual([intruder.incarnation,intruder.boundAt],[1,world.tick]);
  deepEqual(cast.incarnations().map(row=>[row.character,row.incarnation,row.body?.id]),[['intruder',1,'alpha'],['mara',2,'spare']]);
  // Released, a character keeps its identity and its count, and has no turn.
  deepEqual(cast.release('intruder').body,null);
  throws(()=>cast.begin('intruder'),/intruder has no body/);
  equal(cast.bind({character:'intruder',body:{actor:'alpha'}}).incarnation,2);

  // A dynamic body is an ID and the generation the world holds.
  throws(()=>cast.bind({character:'probe',body:{body:'drone'}}),/the world holds no dynamic body drone/,'not born yet');
  cast.step([],{spawns:[{body:'drone',atTick:world.tick}]});
  const born=world.tick;
  const probe=cast.bind({character:'probe',body:{body:'drone'},capabilities:['push']});
  deepEqual(probe.body,{kind:'body',id:'drone',generation:born});
  throws(()=>cast.rebind('probe',{body:'drone'},{capabilities:['move']}),/drone already carries probe/);
  const flight=cast.begin('probe');
  deepEqual([flight.observation.self.id,flight.observation.visible],['drone',[]]);
  equal(cast.submit(flight.ticket,{push:{force:[0,0,40],ticks:20}}).status,'queued');
  const pushed=cast.step();
  deepEqual(pushed.decisions.map(row=>[row.kind,row.status]),[['push','committed']]);
  deepEqual(pushed.receipt.wrenches.map(row=>[row.body,row.generation,row.force]),[['drone',born,[0,0,40]]]);
  for(let tick=0;tick<5;tick++)cast.step();
  ok(world.pose('drone').position[2]>-4,'the push moved the drone');
  // The host retires the body: the plan stops, a waiting ticket is refused, and no turn can begin.
  const late=cast.begin('probe').ticket;
  cast.step([],{despawns:[{body:'drone',atTick:world.tick,generation:born}]});
  const after=cast.step();
  deepEqual(after.decisions.map(row=>[row.kind,row.status,row.reason]),[['push','stopped','stale-body']]);
  deepEqual(after.receipt.wrenches??[],[]);
  deepEqual([cast.submit(late,{push:{force:[1,0,0]}}).reason,cast.submit(late,{push:{force:[1,0,0]}}).reason],['stale-body','already-used']);
  throws(()=>cast.begin('probe'),RangeError);
  // The same identity goes on in a body of another kind.
  cast.release('intruder');
  const walker=cast.rebind('probe',{actor:'alpha'},{capabilities:['move']});
  deepEqual([walker.incarnation,walker.body.kind,walker.capabilities],[2,'actor',['move']]);
});

test('speech reaches who the speaker could perceive, as an accepted event, and nobody else',async t=>{
  const world=await fresh(t),twin=await fresh(t),cast=createCast(world,scope);
  for(const [character,actor] of [['mara','alpha'],['noor','beta'],['zed','spare']])cast.bind({character,body:{actor},capabilities:['move','speak']});
  const turn=cast.begin('mara');
  deepEqual(cast.submit(turn.ticket,{say:{to:'noor',text:'The east gate is shut.'}}),{ticket:1,character:'mara',incarnation:1,observedAt:0,validatedAt:0,status:'queued',kind:'say'});
  const told=cast.step();
  twin.step();
  const said={kind:'said',seq:1,tick:1,from:{character:'mara',incarnation:1},to:{character:'noor',incarnation:1},text:'The east gate is shut.'};
  deepEqual([told.events,told.decisions.map(row=>[row.kind,row.status])],[[said],[['say','committed']]]);
  // Only the listener hears it, once, at its next turn.
  deepEqual([cast.begin('noor').heard,cast.begin('noor').heard,cast.begin('mara').heard,cast.begin('zed').heard],[[said],[],[],[]]);
  // Out of sight, unknown, or without a body: the speech is refused with its reason and nothing is delivered.
  deepEqual(cast.submit(cast.begin('mara').ticket,{say:{to:'zed',text:'Can you hear me?'}}).reason,'out-of-reach');
  deepEqual(cast.submit(cast.begin('mara').ticket,{say:{to:'ghost',text:'Anyone?'}}).reason,'unknown-listener');
  cast.release('noor');
  deepEqual(cast.submit(cast.begin('mara').ticket,{say:{to:'noor',text:'Still there?'}}).reason,'unknown-listener');
  cast.bind({character:'noor',body:{actor:'beta'},capabilities:['move','speak']});
  // Said to an incarnation that ended before the tick: not delivered.
  equal(cast.submit(cast.begin('mara').ticket,{say:{to:'noor',text:'Wait for me.'}}).status,'queued');
  cast.release('noor');
  const lost=cast.step();
  twin.step();
  deepEqual([lost.events,lost.decisions.map(row=>[row.kind,row.status,row.reason])],[[],[['say','rejected','stale-incarnation']]]);
  deepEqual(cast.events(),[said]);
  // Speech is not a world command: the world is bit for bit the one where nobody spoke.
  deepEqual(world.checkpoint(),twin.checkpoint());
  deepEqual(world.journal(),twin.journal());
});

test('the identity table survives a restart; tickets and plans do not',async t=>{
  const world=await fresh(t),cast=createCast(world,scope);
  cast.bind({character:'mara',body:{actor:'alpha'},capabilities:['move','speak']});
  cast.bind({character:'noor',body:{actor:'beta'},capabilities:['move','speak']});
  cast.rebind('mara',{actor:'spare'});cast.rebind('mara',{actor:'alpha'});
  equal(cast.submit(cast.begin('mara').ticket,{say:{to:'noor',text:'one'}}).status,'queued');
  for(let tick=0;tick<12;tick++)cast.step();
  const early=world.checkpoint(),earlyCast=cast.checkpoint();
  cast.step([],{spawns:[{body:'drone',atTick:world.tick}]});
  cast.bind({character:'probe',body:{body:'drone'},capabilities:['push']});
  const open=cast.begin('mara').ticket;
  equal(cast.submit(cast.begin('noor').ticket,{move:[0,1],ticks:60}).status,'queued');
  cast.step();
  const snapshot=world.checkpoint(),table=cast.checkpoint();
  deepEqual(wire(table),table);
  deepEqual(table,{format:INCARNATION_FORMAT,world:'yard',branch:'main',tick:14,sequence:1,tickets:3,characters:[
    {character:'mara',incarnation:3,body:{kind:'actor',id:'alpha',generation:0},capabilities:['move','speak'],boundAt:0},
    {character:'noor',incarnation:1,body:{kind:'actor',id:'beta',generation:0},capabilities:['move','speak'],boundAt:0},
    {character:'probe',incarnation:1,body:{kind:'body',id:'drone',generation:13},capabilities:['push'],boundAt:13}]});
  // A new process: the world from its snapshot, the cast from its table.
  const restored=await fresh(t,{snapshot}),again=createCast(restored,{...scope,checkpoint:wire(table)});
  deepEqual(again.incarnations(),cast.incarnations());
  deepEqual(again.missing,[]);
  // The same incarnation goes on; what was in flight is gone and says so.
  deepEqual(again.submit(open,{move:[1,0]}).reason,'unknown-ticket');
  deepEqual(again.step().decisions,[],'the walk that was in progress is not resumed');
  const turn=again.begin('mara');
  deepEqual([turn.ticket.id,turn.ticket.incarnation,turn.ticket.body],[4,3,{kind:'actor',id:'alpha',generation:0}]);
  equal(again.submit(turn.ticket,{say:{to:'noor',text:'two'}}).status,'queued');
  equal(again.step().events[0].seq,2,'the sequence of accepted speech goes on');
  // A table from another world, branch or tick is refused.
  throws(()=>createCast(restored,{...scope,branch:'fork',checkpoint:table}),/this checkpoint belongs to yard\/main, not to yard\/fork/);
  throws(()=>createCast(restored,{...scope,worldId:'other',checkpoint:table}),/belongs to yard\/main, not to other\/main/);
  throws(()=>createCast(restored,{...scope,checkpoint:table}),/the cast was saved at tick 14, the world is at 16/);
  throws(()=>createCast(restored,{...scope,checkpoint:{...table,format:'this.incarnation/2'}}),/invalid cast checkpoint/);
  // The same tick of a world where the drone was never born: the character is known, and unbound.
  const bare=await fresh(t);
  for(let tick=0;tick<14;tick++)bare.step();
  const partial=createCast(bare,{...scope,checkpoint:table});
  deepEqual([partial.missing,partial.incarnation('probe').body,partial.incarnation('probe').incarnation],[['probe'],null,1]);
  throws(()=>partial.begin('probe'),/probe has no body/);
  bare.step([],{spawns:[{body:'drone',atTick:bare.tick}]});
  deepEqual([partial.bind({character:'probe',body:{body:'drone'},capabilities:['push']}).incarnation,partial.missing],[2,[]]);
  // An earlier pair of saves restores the cast as it was then.
  deepEqual(createCast(await fresh(t,{snapshot:early}),{...scope,checkpoint:earlyCast}).incarnations().map(row=>[row.character,row.incarnation]),[['mara',3],['noor',1]]);
});

test('a ticketed character and a rule module share one world step',async t=>{
  const world=await fresh(t);
  const host=createModuleHost(world,{grants:{pacer:['pose','intent:beta']}});
  host.register({api:MODULE_API,id:'pacer',version:1,requires:['pose','intent:beta'],budget:{commands:1,stateBytes:64},
    tick:({state})=>({state:{steps:(state?.steps??0)+1},intents:[{actor:'beta',move:[0,-1]}]})});
  let reports;
  const cast=createCast(world,{...scope,step:(commands,options)=>{const out=host.step(commands,options);reports=out.modules;return out.receipt;}});
  cast.bind({character:'mara',body:{actor:'alpha'}});
  equal(cast.submit(cast.begin('mara').ticket,{move:[0,1],ticks:20}).status,'queued');
  const first=cast.step();
  deepEqual([first.receipt.commands.map(command=>command.actor),reports.map(row=>row.status),first.decisions[0].status],[['alpha','beta'],['ok'],'committed']);
  for(let tick=0;tick<30;tick++)cast.step();
  deepEqual([host.state('pacer').state,world.tick],[{steps:31},31]);
  ok(world.pose('alpha').position[2]>.5&&world.pose('beta').position[2]<-.8);
  // A step the world refuses leaves the plan, the module and the world as they were.
  equal(cast.submit(cast.begin('mara').ticket,{move:[1,0],ticks:3}).status,'queued');
  const before=[world.checkpoint(),host.state('pacer')];
  throws(()=>cast.step([],{spawns:[{body:'wall',atTick:world.tick}]}));
  deepEqual([world.checkpoint(),host.state('pacer')],before);
  deepEqual(cast.step().decisions.map(row=>row.status),['committed']);
  const cold=await fresh(t);
  for(const row of world.journal())deepEqual(cold.step(row.commands),row);
  deepEqual(cold.checkpoint(),world.checkpoint());
  for(const bad of [{branch:'main'},{worldId:'yard'},{...scope,maxAgeTicks:0},{...scope,step:'host'},{...scope,worldId:'a b'}])throws(()=>createCast(world,bad),TypeError);
  throws(()=>createCast({},scope),/expected a world/);
});
