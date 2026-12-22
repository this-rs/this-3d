// The NPC recipe: two characters in one story, one of whom meets an obstacle;
// the base is closed and reopened, the world restored, the body changed under
// the same identity. The same functions run in CI on a binding double and,
// from `examples/npc-story/run.mjs`, on a real Obrain base, with a rule or
// with a turn of the real harness answering. They assert as they go and
// return what they measured.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createCast} from '@this-rs/3d/incarnation';
import {createMemoryHost, createNarrativeHost, createStory} from '@this-rs/3d/narrative';
import {createWorld} from '@this-rs/3d/world';
import {SHUT, byRule, ferry, landing, play} from '../../support/story-fixture.mjs';

export const SCOPE={world:'landing',campaign:'dusk-run'};
const wire=value=>JSON.parse(JSON.stringify(value));
const total=(report,field)=>Object.values(report).reduce((sum,row)=>sum+(row[field]??0),0);
const gateDistance=row=>Math.abs(4-row.data.observation.self.position[0]);

/** A world, a cast, the memory spaces and the narrative host over them; from saved state when given. */
export async function openStage({store,branch='main',saved,characters=['mara','noor'],options={}}){
  const world=await createWorld(landing,saved?.snapshot?{snapshot:saved.snapshot}:{});
  const cast=createCast(world,{worldId:SCOPE.world,branch,...(saved?.tables?{checkpoint:saved.tables.cast}:{})});
  const memory=createMemoryHost({...SCOPE,branch,store,characters,...(saved?.tables?.memory?{checkpoint:saved.tables.memory}:{})});
  const host=createNarrativeHost({cast,story:createStory(ferry),memory,chapter:'dusk',...options});
  return {world,cast,memory,host};
}

/** Act one: from the first tick until Mara has been stopped at the gate and has noted it. Then the host saves. */
export async function actOne({store,answer=byRule}){
  const stage=await openStage({store});
  stage.cast.bind({character:'mara',body:{actor:'keeper'},capabilities:['move','speak']});
  stage.cast.bind({character:'noor',body:{actor:'porter'},capabilities:['move','speak']});
  const log=[];
  while(!log.some(row=>row.reply.notes?.length)&&stage.world.tick<400)await play(stage.host,stage.world,['mara','noor'],5,{answer,log,every:5});
  const noted=log.find(row=>row.reply.notes?.length);
  ok(noted&&noted.character==='mara'&&noted.decision.status==='queued','Mara noted what stopped her');
  equal(log.some(row=>row.reply.intent.say),false,'she has not spoken yet');
  ok(log.every(row=>row.decision.status==='queued'),'every answer of the act was accepted');
  // Three more ticks, then a turn each that nobody has answered yet: their records are still in the outbox,
  // and Mara's ticket is still open, when the host saves.
  for(let tick=0;tick<3;tick++)stage.host.step();
  await stage.host.turn('noor');
  const ticket=wire((await stage.host.turn('mara')).ticket);
  const saved={snapshot:stage.world.checkpoint(),tables:wire(stage.host.checkpoint()),ticket};
  const pending=Object.values(saved.tables.memory.memories).reduce((sum,row)=>sum+row.pending.length,0);
  ok(pending>0,'the host saved with records still to publish');
  // The store commits after the host has saved; then the process ends.
  const flushed=await stage.host.flush();
  equal(total(flushed,'published'),pending);
  // What Noor holds at that point: nothing about the gate, and she never stood near it.
  const noor=await stage.memory.open('noor').recall({through:stage.world.tick,limit:32});
  ok(!JSON.stringify(noor).includes('shut')&&noor.dialogue.length===0&&noor.memory.length===0);
  ok(Math.min(...noor.attested.filter(row=>row.kind==='percept').map(gateDistance))>5,'Noor never stood within five metres of the gate');
  const facts={tick:stage.world.tick,notedAt:noted.tick,source:noted.reply.notes[0].source,note:noted.reply.notes[0].text,pendingAtSave:pending,
    turns:log.length,metrics:stage.host.metrics(),checkpoint:stage.world.checkpoint(),journal:stage.world.journal()};
  stage.world.dispose();
  return {saved,facts,log};
}

/**
 * Act two, as a new process would run it: the base reopened, the world
 * restored, Mara given another body. `count` reads the number of records in
 * the base, when the store can tell.
 */
export async function actTwo({store,saved,facts,answer=byRule,count}){
  const stage=await openStage({store,saved});
  deepEqual([stage.world.tick,stage.cast.missing,stage.memory.open('mara').status()],[facts.tick,[],'resumed']);
  // Duplicate write: the saved outbox is published again. The store already had every record of it.
  const before=count?await count():undefined;
  const resumed=await stage.host.flush();
  deepEqual([total(resumed,'published'),total(resumed,'kept'),total(resumed,'resumed')],[0,facts.pendingAtSave,facts.pendingAtSave]);
  if(count)equal(await count(),before,'nothing was written twice');
  // A ticket from before the restart, then one of the incarnation that ends here.
  equal(stage.cast.submit(saved.ticket,{move:[1,0]}).reason,'unknown-ticket');
  const old=stage.cast.begin('mara').ticket;
  const moved=stage.cast.rebind('mara',{actor:'relief'});
  deepEqual([moved.incarnation,moved.body],[2,{kind:'actor',id:'relief',generation:0}]);
  equal(stage.cast.submit(old,{move:[1,0]}).reason,'stale-incarnation');
  // The body she left is taken by someone the host provisioned no memory for: he inherits nothing, and has none.
  equal(stage.cast.bind({character:'zed',body:{actor:'keeper'},capabilities:['move']}).incarnation,1);
  const zed=await stage.host.turn('zed');
  deepEqual([zed.ticket.body.id,zed.memory.status,zed.memory.attested,zed.memory.memory],['keeper','absent',[],[]]);
  equal(stage.host.decide(zed.ticket,{intent:{}}).status,'queued');
  // In her new body Mara is handed her note, with the event it cites, written by her first incarnation.
  const first=await stage.host.turn('mara');
  const note=first.memory.memory.find(row=>row.data.source===facts.source);
  ok(note,'her note is in her context');
  deepEqual([first.ticket.incarnation,first.ticket.body.id,note.incarnation,note.data.text,note.source.class,note.source.kind,note.source.id],
    [2,'relief',1,facts.note,'attested','decision',facts.source]);
  deepEqual(first.memory.attested.filter(row=>row.kind==='body').map(row=>[row.incarnation,row.data.body.id]),[[2,'relief']]);
  const cited=await stage.memory.open('mara').source(facts.source);
  deepEqual([cited.class,cited.kind,cited.incarnation,cited.data.status,cited.data.reason,cited.data.intent],['attested','decision',1,'stopped','blocked',{move:[1,0],ticks:60}]);
  // Nobody else is: Noor cannot resolve that source, and her context holds nothing about the gate.
  equal(await stage.memory.open('noor').source(facts.source),undefined);
  const other=await stage.host.turn('noor');
  ok(!JSON.stringify(other.memory).includes('shut')&&other.heard.length===0);
  // Their first answers after the restart.
  const hers=await answer('mara',first,(reply,ticket=first.ticket)=>stage.host.decide(ticket,reply));
  ok(hers.decision.status==='queued'&&hers.reply.intent.move?.[0]!==1,'she does not set off east again: '+JSON.stringify(hers.reply.intent));
  await byRule('noor',other,reply=>stage.host.decide(other.ticket,reply));
  // She goes on from there: never east, and tells Noor once she is in sight.
  const log=[{tick:stage.world.tick,character:'mara',context:first,reply:hers.reply,decision:hers.decision}];
  let east=-Infinity;
  for(let chunk=0;chunk<36;chunk++){
    await play(stage.host,stage.world,['mara','noor'],10,{answer,log,every:10});
    east=Math.max(east,stage.world.pose('relief').position[0]);
  }
  ok(east<-3.5,'the relief body never went toward the gate: '+east);
  const said=log.filter(row=>row.reply.intent.say);
  deepEqual(said.map(row=>[row.character,row.reply.intent.say,row.decision.status]),[['mara',{to:'noor',text:SHUT},'queued']]);
  ok(log.every(row=>row.decision.status==='queued'),'every answer of the act was accepted');
  // Noor now has it as something she was told, and as her own guess: never as something that happened to her.
  const noor=await stage.memory.open('noor').recall({through:stage.world.tick,limit:32});
  deepEqual(noor.dialogue.map(row=>[row.kind,row.data.from,row.data.text]),[['heard','mara',SHUT]]);
  deepEqual([noor.hypothesis.map(row=>row.data.text),noor.memory],[['Mara says the east gate is shut. I have not seen it.'],[]]);
  ok(Math.min(...noor.attested.filter(row=>row.kind==='percept').map(gateDistance))>5);
  // The cold world replays every receipt of both acts with no cast, no memory, no model and no renderer.
  const cold=await createWorld(landing);
  // (The journal of a restored world starts at its snapshot.)
  for(const row of [...facts.journal,...stage.world.journal()])deepEqual(cold.step(row.commands),row);
  deepEqual(cold.checkpoint(),stage.world.checkpoint());
  cold.dispose();
  const evidence={tick:stage.world.tick,resumed:{published:total(resumed,'published'),kept:total(resumed,'kept')},eastmost:east,saidAt:said[0].tick,
    turns:log.length,metrics:stage.host.metrics(),records:count?await count():undefined,checkpoint:stage.world.checkpoint(),log};
  stage.world.dispose();
  return evidence;
}

/** The negative controls: on the same saved world and the same base, what must not carry over does not. */
export async function controls({store,saved,facts,count}){
  const before=count?await count():undefined;
  // A new branch. The identity table of `main` is refused; started afresh, Mara's memory is empty: she walks into the gate again.
  const probe=await createWorld(landing,{snapshot:saved.snapshot});
  throws(()=>createCast(probe,{worldId:SCOPE.world,branch:'retry',checkpoint:saved.tables.cast}),/this checkpoint belongs to landing\/main, not to landing\/retry/);
  probe.dispose();
  throws(()=>createMemoryHost({...SCOPE,branch:'retry',store,characters:['mara','noor'],checkpoint:saved.tables.memory}),/this memory checkpoint belongs to landing\/dusk-run\/main/);
  const fork=await openStage({store,branch:'retry',saved:{snapshot:saved.snapshot}});
  fork.cast.bind({character:'mara',body:{actor:'relief'},capabilities:['move','speak']});
  fork.cast.bind({character:'noor',body:{actor:'porter'},capabilities:['move','speak']});
  const blank=await fork.host.turn('mara');
  deepEqual([blank.memory.memory,blank.memory.dialogue,blank.memory.hypothesis,blank.memory.attested.map(row=>row.kind)],[[],[],[],['percept','body']]);
  equal(await fork.memory.open('mara').source(facts.source),undefined,'the source of another branch does not resolve');
  fork.host.decide(blank.ticket,{intent:{}});
  const again=[];
  while(!again.some(row=>row.reply.notes?.length)&&fork.world.tick<facts.tick+600)await play(fork.host,fork.world,['mara'],5,{log:again,every:5});
  const renoted=again.find(row=>row.reply.notes?.length);
  ok(renoted&&fork.world.pose('relief').position[0]>3,'on the new branch she had to find out again: '+fork.world.pose('relief').position[0]);
  ok(renoted.reply.notes[0].source.startsWith('this.memory/1/landing/dusk-run/retry/mara/2')===false&&
    renoted.reply.notes[0].source.startsWith('this.memory/1/landing/dusk-run/retry/mara/1/'),'her new note cites an event of the new branch');
  const retried=fork.world.tick;
  fork.world.dispose();
  // No access: a host that provisions no space for Mara cannot take her saved outbox, and gives her no memory.
  throws(()=>createMemoryHost({...SCOPE,branch:'main',store,characters:['noor'],checkpoint:saved.tables.memory}),/holds a character that is not provisioned/);
  const bare=await openStage({store,saved:{snapshot:saved.snapshot,tables:{cast:saved.tables.cast,memory:null}},characters:['noor']});
  const unknown=await bare.host.turn('mara');
  deepEqual(unknown.memory,{status:'absent',through:facts.tick,pending:0,attested:[],dialogue:[],memory:[],hypothesis:[]});
  deepEqual(byRule('mara',unknown,reply=>bare.host.decide(unknown.ticket,reply)).reply,{intent:{move:[1,0],ticks:60}},'with no memory she sets off east');
  // Another actor of the same branch.
  equal(await bare.memory.open('noor').source(facts.source),undefined);
  throws(()=>bare.memory.open('mara'),/no memory space was provisioned for mara/);
  bare.world.dispose();
  // None of this touched the records of `main`.
  const main=createMemoryHost({...SCOPE,branch:'main',store,characters:['mara','noor']});
  equal((await main.open('mara').source(facts.source)).data.reason,'blocked');
  return {retriedUntil:retried,records:count?{before,after:await count()}:undefined};
}
