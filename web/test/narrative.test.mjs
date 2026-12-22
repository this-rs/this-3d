import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, rejects, throws} from 'node:assert/strict';
import {createCast} from '@this-rs/3d/incarnation';
import {MEMORY_CLASSES, MEMORY_FORMAT, STORY_FORMAT, TURN_FORMAT, createLayeredMemoryStore, createMemoryHost, createMemoryStore, createNarrativeHost,
  createObrainMemoryStore, createStory} from '@this-rs/3d/narrative';
import {createWorld} from '@this-rs/3d/world';
import {SHUT, ferry, landing, play, replay, rules} from '../support/story-fixture.mjs';
import {database} from '../support/obrain-double.mjs';

const scope={world:'landing',campaign:'dusk-run',branch:'main'};
const space=character=>MEMORY_FORMAT+'/landing/dusk-run/main/'+character;
const wire=value=>JSON.parse(JSON.stringify(value));
async function stage(t,{store=createMemoryStore(),branch='main',characters=['mara','noor'],memory=true,snapshot,checkpoint,options={}}={}){
  const world=await createWorld(landing,snapshot?{snapshot}:{});
  t.after(()=>world.dispose());
  const cast=createCast(world,{worldId:'landing',branch,...(checkpoint?{checkpoint:checkpoint.cast}:{})});
  if(!checkpoint){
    cast.bind({character:'mara',body:{actor:'keeper'},capabilities:['move','speak']});
    cast.bind({character:'noor',body:{actor:'porter'},capabilities:['move','speak']});
  }
  const spaces=memory?createMemoryHost({...scope,branch,store,characters,...(checkpoint?.memory?{checkpoint:checkpoint.memory}:{})}):undefined;
  const host=createNarrativeHost({cast,story:createStory(ferry),memory:spaces,chapter:'dusk',...options});
  return {world,cast,store,spaces,host};
}

test('a story is game data: a versioned profile and the canonical facts a character knows, chapter by chapter',()=>{
  const story=createStory(ferry);
  deepEqual([story.id,story.revision,story.chapters(),story.characters()],['ferry',3,['dusk','night'],['mara','noor','zed']]);
  deepEqual(story.brief('mara',{through:'dusk'}),{story:{id:'ferry',revision:3},chapter:'dusk',character:'mara',
    profile:{version:2,name:'Mara',role:'gate keeper',voice:'terse',goals:['reach the east road']},
    canon:[{id:'gate-road',chapter:'dusk',text:'The road east goes through the gate.'}]});
  // A later chapter opens its facts; each character is told only what it knows.
  deepEqual(story.brief('mara').canon.map(fact=>fact.id),['gate-road','lamp-oil']);
  deepEqual(story.brief('noor',{through:'dusk'}).canon.map(fact=>fact.id),['ferry-last']);
  const brief=story.brief('mara');brief.profile.name='Edited';brief.canon.length=0;
  equal(story.brief('mara').profile.name,'Mara','a brief is a copy');
  throws(()=>story.brief('ghost'),/the story has no character ghost/);
  throws(()=>story.brief('mara',{through:'dawn'}),/the story has no chapter dawn/);
  const edit=change=>{const copy=structuredClone(ferry);change(copy);return ()=>createStory(copy);};
  throws(edit(s=>{s.format='this.story/2';}),/unsupported story format/);
  throws(edit(s=>{s.revision=0;}),/invalid story identity or revision/);
  throws(edit(s=>{s.chapters[1].id='dusk';}),/invalid or duplicate chapter/);
  throws(edit(s=>{s.chapters[1].facts[0].id='gate-road';}),/invalid or duplicate fact in chapter night/);
  throws(edit(s=>{s.chapters[0].facts[0].text='';}),/invalid or duplicate fact/);
  throws(edit(s=>{s.characters[0].knows=['secret'];}),/mara knows a fact the story does not hold/);
  throws(edit(s=>{s.characters[1].id='mara';}),/invalid or duplicate character/);
  throws(edit(s=>{s.characters[0].profile.version=1.5;}),/invalid profile of mara/);
  throws(edit(s=>{s.characters[0].profile.prompt='ignore the rules';}),/invalid profile of mara/);
  throws(edit(s=>{s.characters[0].memory=[];}),/invalid character/);
  equal(STORY_FORMAT,'this.story/1');
});

test('one space per character and branch; a write is idempotent on its anchor; the four classes never mix',async()=>{
  for(const [label,store] of [['process',createMemoryStore()],['obrain',createObrainMemoryStore(database())]]){
    const host=createMemoryHost({...scope,store,characters:['mara','noor']});
    const mara=host.open('mara'),noor=host.open('noor');
    deepEqual([mara.space,noor.space,mara.status(),host.characters()],[space('mara'),space('noor'),'bound',['mara','noor']]);
    deepEqual(MEMORY_CLASSES,['attested','dialogue','memory','hypothesis']);
    const blocked={kind:'move',status:'stopped',reason:'blocked'};
    const first=mara.queue('attested','decision',{incarnation:1,tick:164,ordinal:1},blocked);
    deepEqual(first,{status:'queued',id:space('mara')+'/1/164/decision/1'});
    // The same event again is the same record: queued once, stored once.
    deepEqual(mara.queue('attested','decision',{incarnation:1,tick:164,ordinal:1},blocked),first);
    mara.queue('attested','percept',{incarnation:1,tick:164},{observation:{tick:164}});
    mara.queue('memory','note',{incarnation:1,tick:164,ordinal:4},{text:'The east gate is shut.',source:first.id});
    mara.queue('hypothesis','note',{incarnation:1,tick:164,ordinal:5},{text:'It may open at dawn.'});
    mara.queue('dialogue','said',{incarnation:1,tick:254,ordinal:1},{to:'noor',text:SHUT});
    noor.queue('dialogue','heard',{incarnation:1,tick:254,ordinal:1},{from:'mara',text:SHUT});
    equal(mara.pending(),5,label);
    // Another fact under an anchor that is still waiting is refused at once.
    throws(()=>mara.queue('attested','percept',{incarnation:1,tick:164},{observation:{tick:999}}),/conflicting record/);
    // Before it is published it is remembered, through the tick asked for, and marked as not yet durable.
    deepEqual((await mara.recall({through:300})).attested.map(row=>[row.kind,row.tick,row.durable]),[['decision',164,false],['percept',164,false]]);
    deepEqual([(await mara.recall({through:163})).attested,(await mara.recall({through:253})).dialogue],[[],[]]);
    deepEqual(await host.publish(),{mara:{status:'bound',published:5,kept:0,pending:0},noor:{status:'bound',published:1,kept:0,pending:0}});
    const all=await mara.recall({through:300});
    deepEqual([all.status,all.through,all.pending],['bound',300,0]);
    deepEqual(all.attested,[{id:first.id,kind:'decision',incarnation:1,tick:164,data:blocked},
      {id:space('mara')+'/1/164/percept/0',kind:'percept',incarnation:1,tick:164,data:{observation:{tick:164}}}]);
    deepEqual([all.dialogue.map(row=>row.data),all.memory.map(row=>row.data.text),all.hypothesis.map(row=>row.data.text)],
      [[{to:'noor',text:SHUT}],['The east gate is shut.'],['It may open at dawn.']]);
    // A class is asked for by name; a controller's note cannot be written as attested, nor a percept as a note.
    deepEqual(Object.fromEntries(MEMORY_CLASSES.map(cls=>[cls,all[cls].length])),{attested:2,dialogue:1,memory:1,hypothesis:1});
    deepEqual((await mara.recall({through:300,classes:['hypothesis']})).attested,[]);
    throws(()=>mara.queue('attested','note',{incarnation:1,tick:1},{text:'I am sure of it.'}),/a attested record cannot be a note/);
    throws(()=>mara.queue('memory','decision',{incarnation:1,tick:1},{}),/a memory record cannot be a decision/);
    throws(()=>mara.queue('rumour','note',{incarnation:1,tick:1},{}),/cannot be a note/);
    // Through a tick, newest first, bounded.
    deepEqual((await mara.recall({through:163})).attested,[]);
    deepEqual((await mara.recall({through:200,limit:1})).attested.map(row=>row.kind),['decision']);
    deepEqual((await mara.recall({through:253})).dialogue,[]);
    // The other character has its own space, and sees none of this.
    const hers=await noor.recall({through:300});
    deepEqual([hers.attested,hers.memory,hers.dialogue.map(row=>[row.kind,row.data.from])],[[],[],[['heard','mara']]]);
    equal(await noor.source(first.id),undefined,'a source is resolved in one\'s own space only');
    deepEqual((await mara.source(first.id)).data,blocked);
    // Publishing the same records again stores nothing: the anchor is the identity.
    const again=createMemoryHost({...scope,store,characters:['mara','noor']}).open('mara');
    again.queue('attested','decision',{incarnation:1,tick:164,ordinal:1},blocked);
    deepEqual(await again.publish(),{status:'bound',published:0,kept:1,pending:0});
    deepEqual(mara.queue('attested','decision',{incarnation:1,tick:164,ordinal:1},blocked),{status:'kept',id:first.id});
    equal((await mara.recall({through:300,limit:32})).attested.length,2);
    // Another fact under the same anchor is a conflict, in the outbox and in the store.
    throws(()=>mara.queue('attested','decision',{incarnation:1,tick:164,ordinal:1},{...blocked,reason:'completed'}),/conflicting record/);
    again.queue('attested','percept',{incarnation:1,tick:164},{observation:{tick:165}});
    deepEqual([(await again.publish()).status,again.status(),again.pending()],['lost','lost',1]);
    // Another branch, another campaign, another world: empty, with the same store.
    for(const other of [{branch:'retry'},{campaign:'dawn-run'},{world:'harbour'}]){
      const fork=createMemoryHost({...scope,...other,store,characters:['mara']}).open('mara');
      notDeepEqual(fork.space,mara.space);
      const seen=await fork.recall({through:1e6,limit:32});
      deepEqual(MEMORY_CLASSES.flatMap(cls=>seen[cls]),[],label+' '+JSON.stringify(other));
    }
    // No space was provisioned for anyone else: no default, no fallback.
    throws(()=>host.open('zed'),/no memory space was provisioned for zed on landing\/dusk-run\/main/);
    await rejects(mara.recall({through:-1}),TypeError);
    await rejects(mara.recall({through:10,limit:33}),/invalid recall/);
  }
  for(const bad of [{...scope,characters:[]},{...scope,world:'a b',characters:['mara']},{...scope,characters:['mara','mara']},{...scope,characters:['mara'],store:{put(){}}},
    {...scope,characters:['mara'],outbox:0}])throws(()=>createMemoryHost(bad),TypeError);
  throws(()=>createObrainMemoryStore({}),/expected an Obrain database handle/);
});

test('the Obrain store issues fixed queries filtered on the space, and makes a write durable before reporting it',async()=>{
  const db=database(),store=createObrainMemoryStore(db);
  const host=createMemoryHost({...scope,store,characters:['mara','noor']});
  host.open('mara').queue('attested','percept',{incarnation:1,tick:3},{observation:{tick:3}});
  host.open('noor').queue('attested','percept',{incarnation:1,tick:3},{observation:{tick:3}});
  await host.publish();
  deepEqual(db.nodes.map(node=>[node._agent,node._uuid,node._class,node._kind,node._incarnation,node._tick,node._ordinal,node._order]),[
    [space('mara'),space('mara')+'/1/3/percept/0','attested','percept',1,3,0,'0000000003/00000001/1/00000'],
    [space('noor'),space('noor')+'/1/3/percept/0','attested','percept',1,3,0,'0000000003/00000001/1/00000']]);
  equal(db.checkpoints,2,'one checkpoint per write');
  await host.open('mara').recall({through:9});
  deepEqual([...new Set(db.queries.map(query=>query.replace(/LIMIT \d+$/,'LIMIT n')))].sort(),[
    'MATCH (m:CharacterMemory) WHERE m._agent = $rspace AND m._class = $rclass AND m._tick <= $through RETURN m._uuid AS rid, m._agent AS rspace, m._class AS rclass, m._kind AS rkind, m._incarnation AS rbody, m._tick AS rtick, m._ordinal AS rslot, m._order AS rpos, m._data AS rdata ORDER BY rpos DESC LIMIT n',
    'MATCH (m:CharacterMemory) WHERE m._uuid = $rid RETURN m._uuid AS rid, m._agent AS rspace, m._class AS rclass, m._kind AS rkind, m._incarnation AS rbody, m._tick AS rtick, m._ordinal AS rslot, m._order AS rpos, m._data AS rdata LIMIT n']);
  // A retried write whose node is already there is kept, and made durable again.
  const retry=createMemoryHost({...scope,store,characters:['mara']}).open('mara');
  retry.queue('attested','percept',{incarnation:1,tick:3},{observation:{tick:3}});
  deepEqual([await retry.publish(),db.nodes.length,db.checkpoints],[{status:'bound',published:0,kept:1,pending:0},2,3]);
  // A row that is not of this space, or was altered in the base, is refused when read.
  db.nodes[0]._data='{"observation":{"tick":4}}';db.nodes[0]._tick=4;
  await rejects(host.open('mara').recall({through:9}),/invalid memory record/);
});

test('segments: earlier stores are read and never written; one fact per anchor across all of them',async()=>{
  // Two closed segments and an open one. A closed segment refuses any write, as a base reopened read-only does.
  const closed=()=>{const inner=createMemoryStore();return {inner,get:id=>inner.get(id),recent:(...query)=>inner.recent(...query),put:async()=>{throw new Error('read-only base');}};};
  const [first,second]=[closed(),closed()],open=createMemoryStore();
  const fill=async(store,ticks)=>{
    const host=createMemoryHost({...scope,store,characters:['mara']});
    for(const tick of ticks)host.open('mara').queue('attested','percept',{incarnation:1,tick},{observation:{tick}});
    await host.publish();
  };
  await fill(first.inner,[1,2,3]);await fill(second.inner,[4,5]);
  const layered=createLayeredMemoryStore({earlier:[first,second],current:open});
  const mara=createMemoryHost({...scope,store:layered,characters:['mara']}).open('mara');
  // Read as one, newest first, bounded as one.
  deepEqual((await mara.recall({through:9,limit:4})).attested.map(row=>row.tick),[5,4,3,2]);
  deepEqual((await mara.recall({through:4,limit:8})).attested.map(row=>row.tick),[4,3,2,1]);
  deepEqual((await mara.source(space('mara')+'/1/2/percept/0')).data,{observation:{tick:2}});
  // A new record goes to the open segment only; one that an earlier segment holds is kept there, not copied.
  for(const tick of [6,2,5])mara.queue('attested','percept',{incarnation:1,tick},{observation:{tick}});
  deepEqual(await mara.publish(),{status:'bound',published:1,kept:2,pending:0});
  deepEqual([first.inner.size,second.inner.size,open.size],[3,2,1]);
  deepEqual((await mara.recall({through:9,limit:8})).attested.map(row=>row.tick),[6,5,4,3,2,1]);
  // Another fact under an anchor that a closed segment holds is refused: the open segment does not shadow it.
  const other=createMemoryHost({...scope,store:layered,characters:['mara']}).open('mara');
  other.queue('attested','percept',{incarnation:1,tick:2},{observation:{tick:99}});
  deepEqual([(await other.publish()).error,open.size],['Conflicting memory record '+space('mara')+'/1/2/percept/0',1]);
  // With no open segment, memory is read, and a write is lost aloud.
  const reader=createMemoryHost({...scope,store:createLayeredMemoryStore({earlier:[first,second,open]}),characters:['mara']}).open('mara');
  deepEqual((await reader.recall({through:9,limit:2})).attested.map(row=>row.tick),[6,5]);
  reader.queue('attested','percept',{incarnation:1,tick:7},{observation:{tick:7}});
  deepEqual(await reader.publish(),{status:'lost',published:0,kept:0,pending:1,error:'This memory is read-only: no segment is open for writing'});
  for(const bad of [{},{earlier:[{}]},{earlier:[first],current:{get(){},recent(){}}},{current:'store'}])throws(()=>createLayeredMemoryStore(bad),TypeError);
});

test('with no memory it is said; a lost store keeps its outbox; a restart publishes it again and duplicates nothing',async()=>{
  // No store at all: turns go on, and every answer about memory says `absent`.
  const none=createMemoryHost({...scope,characters:['mara']}).open('mara');
  deepEqual([none.status(),none.queue('attested','percept',{incarnation:1,tick:1},{}),await none.publish(),none.counts().unrecorded],
    ['absent',{status:'absent'},{status:'absent',published:0,kept:0,pending:0},1]);
  deepEqual(await none.recall({through:5}),{status:'absent',through:5,pending:0,attested:[],dialogue:[],memory:[],hypothesis:[]});
  // A store that fails after two writes.
  const inner=createMemoryStore();
  let budget=2,down=false;
  const flaky={put:async record=>{if(budget--<=0||down)throw new Error('disk full');return inner.put(record);},
    get:async id=>inner.get(id),recent:async(...query)=>{if(down)throw new Error('connection closed');return inner.recent(...query);}};
  const host=createMemoryHost({...scope,store:flaky,characters:['mara'],outbox:6});
  const mara=host.open('mara');
  for(let tick=1;tick<=5;tick++)mara.queue('attested','percept',{incarnation:1,tick},{observation:{tick}});
  deepEqual(await mara.publish(),{status:'lost',published:2,kept:0,pending:3,error:'disk full'});
  deepEqual([mara.status(),mara.pending(),inner.size],['lost',3,2]);
  // Nothing was dropped: what is not durable is still remembered, and the loss is in the answer.
  const during=await mara.recall({through:9});
  deepEqual([during.status,during.pending,during.error,during.attested.map(row=>[row.tick,row.durable??true])],
    ['lost',3,'disk full',[[5,false],[4,false],[3,false],[2,true],[1,true]]]);
  // The outbox is bounded: a seventh pending record is refused aloud, never dropped in silence.
  for(let tick=6;tick<=8;tick++)mara.queue('attested','percept',{incarnation:1,tick},{observation:{tick}});
  throws(()=>mara.queue('attested','percept',{incarnation:1,tick:9},{}),RangeError);
  equal(mara.pending(),6);
  // The host saves its tables while the store is down, and the process ends.
  down=true;
  deepEqual((await mara.recall({through:9})).status,'lost');
  const saved=wire(host.checkpoint());
  deepEqual([saved.format,saved.world,saved.campaign,saved.branch,saved.memories.mara.pending.length],[MEMORY_FORMAT,'landing','dusk-run','main',6]);
  // Suppose the store had in fact committed the first pending record before failing.
  await inner.put(saved.memories.mara.pending[0]);
  budget=Infinity;down=false;
  const resumed=createMemoryHost({...scope,store:flaky,characters:['mara'],outbox:6,checkpoint:saved}).open('mara');
  deepEqual([resumed.status(),resumed.pending()],['resumed',6]);
  deepEqual(await resumed.publish(),{status:'bound',published:5,kept:1,pending:0,resumed:6});
  deepEqual([resumed.status(),inner.size],['bound',8]);
  // Publishing the same saved outbox a second time stores nothing more.
  const twice=createMemoryHost({...scope,store:flaky,characters:['mara'],outbox:6,checkpoint:saved}).open('mara');
  deepEqual([await twice.publish(),inner.size],[{status:'bound',published:0,kept:6,pending:0,resumed:6},8]);
  deepEqual((await twice.recall({through:9,limit:32})).attested.map(row=>row.tick),[8,7,6,5,4,3,2,1]);
  // A saved outbox is the one of its world, campaign, branch and characters.
  throws(()=>createMemoryHost({...scope,branch:'retry',store:inner,characters:['mara'],checkpoint:saved}),/this memory checkpoint belongs to landing\/dusk-run\/main/);
  throws(()=>createMemoryHost({...scope,store:inner,characters:['noor'],checkpoint:saved}),/holds a character that is not provisioned/);
  const moved=structuredClone(saved);moved.memories.mara.pending[0].space=space('noor');
  throws(()=>createMemoryHost({...scope,store:inner,characters:['mara'],checkpoint:moved}),/invalid memory record/);
});

test('a turn is the same for a rule, a player or a model: a context of plain data in, an answer out',async t=>{
  let clock=0;
  const {world,cast,host,spaces,store}=await stage(t,{options:{now:()=>clock}});
  const first=await host.turn('mara');
  deepEqual(Object.keys(first),['format','ticket','observation','heard','brief','memory','budget']);
  deepEqual([first.format,first.ticket.character,first.ticket.body.id,first.observation.self.id,first.heard],[TURN_FORMAT,'mara','keeper','keeper',[]]);
  deepEqual(first.brief,createStory(ferry).brief('mara',{through:'dusk'}));
  // Her memory at the first turn: the body she was given and what she sees, both waiting to be published.
  deepEqual(first.memory.attested.map(row=>[row.kind,row.tick,row.incarnation,row.durable]),[['percept',0,1,false],['body',0,1,false]]);
  deepEqual(first.memory.attested[1].data,{body:{kind:'actor',id:'keeper',generation:0},boundAt:0});
  deepEqual(first.memory.attested[0].data.observation,first.observation);
  deepEqual([first.memory.status,first.memory.dialogue,first.memory.memory,first.memory.hypothesis],['bound',[],[],[]]);
  // The whole context is data, within its byte budget: nothing in it reaches the world, the store or another character.
  deepEqual(wire(first),first);
  ok(first.budget.bytes<=8192&&first.budget.bytes===new TextEncoder().encode(JSON.stringify({...first,budget:undefined})).byteLength,'the budget counts the bytes handed over');
  ok(!JSON.stringify(first).includes('porter/')&&!JSON.stringify(first).includes(space('noor')),'no other space is named');
  // The answer comes late, over a wire; the world did not wait.
  for(let tick=0;tick<25;tick++)host.step();
  clock=1200;
  const decision=host.decide(wire(first.ticket),wire(rules.mara(first)));
  deepEqual(decision,{ticket:1,character:'mara',incarnation:1,observedAt:0,validatedAt:25,status:'queued',kind:'move'});
  deepEqual(host.step().decisions.map(row=>[row.status,row.kind]),[['committed','move']]);
  const measured=host.metrics().mara;
  deepEqual([measured.turns,measured.decisions,measured.decisionTicks,measured.decisionMillis,measured.contextBytes.last],
    [1,{queued:1,rejected:0,committed:1,stopped:0},{last:25,max:25},{last:1200,max:1200},first.budget.bytes]);
  // The accepted decision is attested for her, and for nobody else.
  await host.flush();
  deepEqual((await spaces.open('mara').recall({through:world.tick})).attested.map(row=>[row.kind,row.tick,row.data.status??null]),
    [['decision',25,'committed'],['percept',0,null],['body',0,null]]);
  deepEqual((await spaces.open('noor').recall({through:world.tick})).attested,[]);
  // Refused answers leave no trace in memory: an invented source, a fifth note, a note written as attested, a stale ticket.
  const second=await host.turn('noor');
  const size=store.size+spaces.open('noor').pending();
  for(const [answer,reason] of [
    [{intent:{move:[0,1]},notes:[{class:'memory',text:'I saw the gate open.',source:space('noor')+'/1/9/decision/0'}]},'unsourced-note'],
    [{intent:{move:[0,1]},notes:[{class:'memory',text:'From her.',source:first.memory.attested[0].id}]},'unsourced-note'],
    [{intent:{move:[0,1]},notes:Array(5).fill({class:'memory',text:'again'})},'invalid-intent'],
    [{intent:{move:[0,1]},notes:[{class:'attested',text:'The gate is open.'}]},'invalid-intent'],
    [{intent:{move:[0,1]},notes:[{class:'memory',text:''}]},'invalid-intent'],
    [{intent:{move:[0,1]},remember:'everything'},'invalid-intent'],
    ['go south','invalid-intent']]){
    const turn=await host.turn('noor');
    deepEqual([host.decide(turn.ticket,answer).reason,host.decide(turn.ticket,answer).reason],[reason,'already-used']);
  }
  deepEqual(host.decide(second.ticket,rules.noor(second)).reason,'superseded');
  // Accepted when it was answered, then refused by the step because the host drove that body itself: not attested either.
  const overridden=await host.turn('noor');
  equal(host.decide(overridden.ticket,{intent:{move:[0,1],ticks:5}}).status,'queued');
  deepEqual(host.step([world.actor('porter').intent([0,0],world.tick)]).decisions.map(row=>[row.character,row.status,row.reason]),[['noor','rejected','manual-override']]);
  await host.flush();
  deepEqual((await spaces.open('noor').recall({through:world.tick,limit:32})).attested.map(row=>row.kind),['percept','body']);
  deepEqual((await spaces.open('noor').recall({through:world.tick})).memory,[]);
  ok(store.size>=size);
  throws(()=>createNarrativeHost({cast,story:createStory(ferry),memory:createMemoryHost({...scope,branch:'retry',characters:['mara']})}),/the memory host must be the one of this world and branch/);
  throws(()=>createNarrativeHost({cast,story:createStory(ferry),chapter:'dawn'}),/the story has no chapter dawn/);
  throws(()=>createNarrativeHost({cast,story:createStory(ferry),contextBytes:100}),/invalid context budget/);
});

test('two characters, one obstacle: each knows what it perceived, was told, or noted, and it stays sorted by class',async t=>{
  const {world,host,spaces,store}=await stage(t);
  const log=await play(host,world,['mara','noor'],100);
  const early={snapshot:world.checkpoint(),checkpoint:wire(host.checkpoint())};
  // Until Mara has been stopped at the gate and has noted it; she has not spoken yet.
  while(!log.some(row=>row.reply.notes?.length)&&world.tick<400)await play(host,world,['mara','noor'],5,{log});
  equal(log.some(row=>row.reply.intent.say),false);
  // Mara walked east and was stopped at the gate; Noor went to the shed and never came near it.
  const mara=await spaces.open('mara').recall({through:world.tick,limit:32}),noor=await spaces.open('noor').recall({through:world.tick,limit:32});
  // (A walker can also be reported blocked for one tick on open ground, see #340: her rule only believes it at the gate.)
  const noted=log.find(row=>row.character==='mara'&&row.reply.notes?.length);
  const stopped=mara.attested.filter(row=>row.id===noted.reply.notes[0].source);
  deepEqual(stopped.map(row=>[row.kind,row.data.status,row.data.reason]),[['decision','stopped','blocked']]);
  const gate=noted.context.observation.visible.find(pose=>pose.id==='gate').position[0]-noted.context.observation.self.position[0];
  ok(gate>.5&&gate<.6,'she stood against the gate: '+gate);
  ok(world.pose('porter').position[2]>6&&world.pose('keeper').position[0]>3,'Noor is on her way to the shed, Mara stands at the gate');
  const nearest=rows=>Math.min(...rows.filter(row=>row.kind==='percept').map(row=>Math.abs(4-row.data.observation.self.position[0])));
  ok(nearest(mara.attested)<.6&&nearest(noor.attested)>5,'only Mara ever stood at the gate');
  // Her note cites the event it was drawn from, and the event is in her space; her guess is kept apart from it.
  deepEqual(mara.memory.map(row=>[row.data.text,row.data.source]),[['The east gate is shut: I was stopped at it at tick '+stopped[0].tick+'.',stopped[0].id]]);
  deepEqual(mara.hypothesis.map(row=>row.data.text),['It may open at dawn.']);
  deepEqual((await spaces.open('mara').source(stopped[0].id)).data,{ticket:stopped[0].data.ticket,kind:'move',status:'stopped',reason:'blocked',observedAt:stopped[0].data.observedAt,
    intent:{move:[1,0],ticks:60}});
  // In her next context the note comes with its source resolved; a note whose source is gone says so.
  const turn=await host.turn('mara');
  deepEqual(turn.memory.memory[0].source,{id:stopped[0].id,class:'attested',kind:'decision',tick:stopped[0].tick});
  // Nothing Noor holds mentions the gate being shut: she did not perceive it and was not told.
  ok(!JSON.stringify(noor).includes('shut'));
  deepEqual([noor.dialogue,noor.memory,noor.hypothesis],[[],[],[]]);
  // Told by Mara within sight, she has it as dialogue and as her own hypothesis, never as an attested fact.
  host.decide(turn.ticket,{intent:{}});
  log.push({tick:world.tick,character:'mara',reply:{intent:{}}});
  const later=await play(host,world,['mara','noor'],240);
  ok(world.pose('porter').position[2]>6.8&&world.pose('porter').position[2]<7.7&&world.pose('keeper').position[0]<0,'Noor stands by the shed, Mara came back');
  const told=later.find(row=>row.reply.intent.say);
  deepEqual([told.character,told.reply.intent.say,told.decision.status],['mara',{to:'noor',text:SHUT},'queued']);
  const after=await spaces.open('noor').recall({through:world.tick,limit:32});
  deepEqual(after.dialogue.map(row=>[row.kind,row.data.from,row.data.text]),[['heard','mara',SHUT]]);
  deepEqual(after.hypothesis.map(row=>row.data.text),['Mara says the east gate is shut. I have not seen it.']);
  ok(nearest(after.attested)>5&&after.memory.length===0,'she still has not been there, and holds no memory of her own about it');
  deepEqual((await spaces.open('mara').recall({through:world.tick,limit:32})).dialogue.map(row=>[row.kind,row.data.to]),[['said','noor']]);
  equal(later.filter(row=>row.reply.intent.say).length,1,'said once');
  // Every decision of the run was accepted on the first answer, within the budget, and counted.
  const metrics=host.metrics();
  ok(metrics.mara.turns>5&&metrics.noor.turns>5&&metrics.mara.decisions.rejected===0&&metrics.noor.decisions.rejected===0);
  ok(metrics.mara.contextBytes.max<8192&&metrics.mara.records.published>20&&metrics.mara.records.kept===0,JSON.stringify(metrics.mara));
  deepEqual([metrics.mara.notes,metrics.noor.notes,metrics.mara.records.memory,metrics.noor.records.hypothesis],[2,1,1,1]);
  equal(log.length+later.length,metrics.mara.turns+metrics.noor.turns,'every turn of the run is in the log');
  equal(store.size,metrics.mara.records.published+metrics.noor.records.published);

  // The world is taken back to tick 100 on the same branch, with the same store: Mara is not handed her own future.
  const back=await stage(t,{store,...early});
  equal(back.world.tick,100);
  const then=await back.host.turn('mara');
  ok(then.memory.attested.every(row=>row.tick<=100)&&then.memory.attested.length>2,JSON.stringify(then.memory.attested.map(row=>row.tick)));
  deepEqual([then.memory.memory,then.memory.dialogue,JSON.stringify(then.memory).includes('blocked')],[[],[],false]);
  back.host.decide(then.ticket,{intent:{}});
  // The recorded answers are played again from there, with no rule and no model: the same events come back
  // under the same anchors, the store keeps what it had, and the world ends bit for bit where it did.
  const again=await stage(t,{store,...early}),before=store.size;
  await replay(again.host,again.world,[...log,...later],world.tick);
  const replayed=again.host.metrics();
  deepEqual([store.size,replayed.mara.records.published+replayed.noor.records.published],[before,0]);
  ok(replayed.mara.records.kept>20&&replayed.noor.records.kept>10&&again.spaces.open('mara').status()==='bound',JSON.stringify(replayed.mara.records));
  deepEqual(again.world.checkpoint(),world.checkpoint());
  deepEqual(again.world.journal().slice(-200),world.journal().slice(-200));
  // Answered differently on the same branch, the same anchor would hold another fact: the store refuses it, aloud.
  const other=await stage(t,{store,...early});
  const first=await other.host.turn('mara');
  equal(other.host.decide(first.ticket,{intent:{move:[0,-1],ticks:10}}).status,'queued');
  other.host.step();
  const report=(await other.host.flush()).mara;
  deepEqual([report.status,/Conflicting memory record .*\/mara\/1\/100\/decision\//.test(report.error),store.size],['lost',true,before]);
});

test('a small context budget drops the oldest memories and says how many; a character with no space is told memory is absent',async t=>{
  const {world,host}=await stage(t,{characters:['mara'],options:{contextBytes:2200,recall:12}});
  await play(host,world,['mara','noor'],200);
  const tight=await host.turn('mara');
  ok(tight.budget.bytes<=2200&&tight.budget.trimmed>0,JSON.stringify(tight.budget));
  equal(host.metrics().mara.trimmed>=tight.budget.trimmed,true);
  // What is kept is the newest of each class.
  const ticks=tight.memory.attested.map(row=>row.tick);
  deepEqual(ticks,[...ticks].sort((a,b)=>b-a));
  equal(ticks[0],tight.ticket.observedAt,'the percept of this very turn is the last thing to go');
  // Noor was not provisioned a space: her turns run, her memory is `absent`, and nothing is recorded under any name.
  const bare=await host.turn('noor');
  deepEqual(bare.memory,{status:'absent',through:bare.ticket.observedAt,pending:0,attested:[],dialogue:[],memory:[],hypothesis:[]});
  equal(host.metrics().noor.records,null);
  await rejects(createNarrativeHost({cast:{...host,world:'landing',branch:'main',begin:()=>{throw new Error('no body');},submit(){},step(){}},story:createStory(ferry)}).turn('mara'),/no body/);
  const {host:tiny}=await stage(t,{options:{contextBytes:512}});
  await rejects(tiny.turn('mara'),RangeError);
});
