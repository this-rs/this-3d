// The NPC recipe on a real Obrain base, each act in its own process, and
// optionally with Mara answered by a turn of the real `this-harness`.
//
//   THIS_3D_OBRAIN_BINDING=/abs/path/to/obrain/index.js \
//     node web/examples/npc-story/run.mjs [--harness /abs/path/to/npc-harness-fixture] [--keep]
//
// Every base is created in a new temporary directory and removed at the end
// (unless --keep). No existing base is opened.
//
// Each process writes its own segment (`landing.<n>.obrain`) and reopens the
// earlier ones read-only: the Node binding this was run with reopens a base
// that holds properties for reading, not for writing.
import {deepEqual, equal, ok} from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deserialize, serialize} from 'node:v8';
import {createLayeredMemoryStore, createMemoryHost, createObrainMemoryStore} from '@this-rs/3d/narrative';
import {byRule} from '../../support/story-fixture.mjs';
import {SCOPE, actOne, actTwo, controls, openStage} from './recipe.mjs';

const {ObrainDB}=createRequire(import.meta.url)(process.env.THIS_3D_OBRAIN_BINDING??'@obrain-db/js');
const self=fileURLToPath(import.meta.url);
const flag=name=>process.argv.includes(name);
const option=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:undefined;
const wire=value=>JSON.parse(JSON.stringify(value));
const segment=(directory,index)=>join(directory,'landing.'+index+'.obrain');
// The segments earlier processes closed, reopened read-only, and a new one to write when asked.
function openSegments(directory,{write}){
  const earlier=[];
  let index=1;
  for(;existsSync(segment(directory,index));index++)earlier.push(ObrainDB.open(segment(directory,index)));
  const current=write?ObrainDB.openWrite(segment(directory,index)):undefined;
  const handles=[...earlier,...(current?[current]:[])];
  return {handles,segments:handles.length,
    store:createLayeredMemoryStore({earlier:earlier.map(createObrainMemoryStore),...(current?{current:createObrainMemoryStore(current)}:{})}),
    records:()=>handles.reduce((sum,db)=>sum+db.nodeCountByLabel('CharacterMemory'),0),
    close(){for(const db of handles)db.close();}};
}
const read=(directory,name)=>deserialize(readFileSync(join(directory,name)));
const write=(directory,name,value)=>writeFileSync(join(directory,name),serialize(value));
const spaces=['mara','noor'].map(character=>'this.memory/1/'+SCOPE.world+'/'+SCOPE.campaign+'/main/'+character);
// The records of `main`, read back from the segments themselves, space by space.
const mainRecords=async handles=>{
  let count=0;
  for(const db of handles)for(const space of spaces)
    count+=(await db.execute('MATCH (m:CharacterMemory) WHERE m._agent = $space RETURN m._uuid AS id',{space})).toArray().length;
  return count;
};

/** Mara answered by one run of the harness per turn; anyone else by her rule. */
function byHarness(binary,{delay=0,host,onRun}={}){
  return (character,context,decide)=>character!=='mara'?byRule(character,context,decide):new Promise((resolve,reject)=>{
    const child=spawn(binary,['--character','mara','--transport','scripted'],{stdio:['pipe','pipe','inherit']});
    const send=message=>child.stdin.write(JSON.stringify(message)+'\n');
    let buffer='',reply,decision,summary;
    const handle=message=>{
      if(message.done){summary=message;return;}
      if(message.tool==='npc_observe'){
        deepEqual(message.args,{});
        // The whole context, and nothing else: this is all the harness process ever receives.
        send({id:message.id,ok:true,result:context});
        return;
      }
      equal(message.tool,'npc_decide');
      const {ticket,intent,notes,...rest}=message.args;
      deepEqual([rest,ticket],[{},wire(context.ticket)],'the ticket comes back as it was issued, whatever the order of its keys');
      reply={intent,...(notes===undefined?{}:{notes})};
      // The world does not wait for an answer: it may have stepped any number of ticks by now.
      for(let tick=0;tick<delay;tick++)host.step();
      // The host is given the ticket that came back over the bridge, not its own copy.
      decision=decide(reply,ticket);
      send(decision.status==='queued'?{id:message.id,ok:true,result:decision}:{id:message.id,ok:false,error:decision.reason});
    };
    child.stdout.on('data',chunk=>{
      buffer+=chunk;
      for(let end=buffer.indexOf('\n');end>=0;end=buffer.indexOf('\n')){
        const line=buffer.slice(0,end);
        buffer=buffer.slice(end+1);
        try{handle(JSON.parse(line));}catch(error){child.kill();reject(error);}
      }
    });
    child.on('error',reject);
    child.on('close',code=>{
      if(code!==0||!summary)return reject(new Error('the harness fixture exited '+code));
      onRun?.(summary);
      resolve({reply,decision,harness:summary});
    });
  });
}

async function act(name,directory){
  const binary=option('--harness');
  if(name==='read'){
    // A reader: every segment reopened read-only in yet another process, and none to write.
    const base=openSegments(directory,{write:false}),{facts}=read(directory,'saved.bin');
    try{
      const host=createMemoryHost({...SCOPE,branch:'main',store:base.store,characters:['mara','noor']});
      const cited=await host.open('mara').source(facts.source);
      deepEqual([cited.class,cited.kind,cited.data.reason,cited.incarnation],['attested','decision','blocked',1]);
      equal(await host.open('noor').source(facts.source),undefined);
      const noor=await host.open('noor').recall({through:1e6,limit:32});
      deepEqual(noor.dialogue.map(row=>row.kind),['heard']);
      // With nothing open for writing, a record stays in the outbox and memory says it is lost: nothing is dropped in silence.
      host.open('mara').queue('attested','percept',{incarnation:9,tick:1},{observation:{tick:1}});
      const report=await host.open('mara').publish();
      deepEqual([report.status,report.pending],['lost',1]);
      // And the binding itself refuses to reopen a closed segment for writing.
      let refusal='reopened for writing';
      try{ObrainDB.openWrite(segment(directory,1)).close();}catch(error){refusal=String(error.message).split(': ').slice(-1)[0].slice(0,160);}
      write(directory,'read.bin',{segments:base.segments,records:await mainRecords(base.handles),error:report.error,reopenForWriting:refusal});
    }finally{base.close();}
    return;
  }
  const base=openSegments(directory,{write:true}),store=base.store;
  const runs=[];
  const answer=binary?byHarness(binary,{onRun:summary=>runs.push(summary)}):byRule;
  try{
    if(name==='one'){
      const started=performance.now(),{saved,facts,log}=await actOne({store,answer});
      write(directory,'saved.bin',{saved,facts});
      write(directory,'one.bin',{records:base.records(),millis:performance.now()-started,runs,
        replies:log.filter(row=>row.character==='mara').map(row=>row.reply)});
    }else if(name==='two'){
      const {saved,facts}=read(directory,'saved.bin');
      const started=performance.now(),evidence=await actTwo({store,saved,facts,answer,count:async()=>base.records()});
      const {log,...kept}=evidence;
      write(directory,'two.bin',{...kept,segments:base.segments,millis:performance.now()-started,runs,replies:log.filter(row=>row.character==='mara').map(row=>row.reply)});
    }else if(name==='controls'){
      const {saved,facts}=read(directory,'saved.bin');
      write(directory,'controls.bin',await controls({store,saved,facts,count:()=>mainRecords(base.handles)}));
    }else if(name==='late'){
      // One answer that comes 40 ticks late, and one that comes too late: both through the harness.
      const {saved}=read(directory,'saved.bin');
      const stage=await openStage({store,saved});
      const outcomes=[];
      for(const delay of [40,301]){
        const context=await stage.host.turn('mara');
        const result=await byHarness(binary,{delay,host:stage.host})('mara',context,(reply,ticket)=>stage.host.decide(ticket,reply));
        outcomes.push({delay,status:result.decision.status,reason:result.decision.reason,observedAt:result.decision.observedAt,validatedAt:result.decision.validatedAt,
          stop:result.harness.stop,calls:result.harness.calls,elapsedMs:result.harness.elapsedMs});
      }
      write(directory,'late.bin',{outcomes,metrics:stage.host.metrics().mara});
      stage.world.dispose();
    }else throw new Error('unknown act '+name);
  }finally{base.close();}
}

async function recipe(binary){
  const directory=mkdtempSync(join(tmpdir(),'this-3d-npc-'));
  const child=name=>execFileSync(process.execPath,[self,'--act',name,directory,...(binary?['--harness',binary]:[])],
    {stdio:'inherit',env:process.env,timeout:600_000});
  try{
    for(const name of ['one','two','controls','read',...(binary?['late']:[])])child(name);
    const out={directory,one:read(directory,'one.bin'),saved:read(directory,'saved.bin'),two:read(directory,'two.bin'),controls:read(directory,'controls.bin'),
      read:read(directory,'read.bin'),...(binary?{late:read(directory,'late.bin')}:{})};
    return out;
  }finally{
    if(!flag('--keep'))rmSync(directory,{recursive:true,force:true});
  }
}

if(flag('--act'))await act(option('--act'),process.argv[process.argv.indexOf('--act')+2]);
else{
  const binary=option('--harness');
  const scripted=await recipe();
  const report={
    base:'new Obrain segments in a temporary directory, removed afterwards'+(flag('--keep')?' (kept: '+scripted.directory+')':''),
    scripted:{
      actOne:{untilTick:scripted.saved.facts.tick,maraStoppedAndNotedAtTick:scripted.saved.facts.notedAt,source:scripted.saved.facts.source,
        recordsInBase:scripted.one.records,pendingWhenTheHostSaved:scripted.saved.facts.pendingAtSave},
      actTwo:{untilTick:scripted.two.tick,segments:scripted.two.segments,republished:scripted.two.resumed,recordsInBase:scripted.two.records,
        eastmostOfNewBody:scripted.two.eastmost,toldNoorAtTick:scripted.two.saidAt},
      controls:scripted.controls,
      readOnlyReader:scripted.read,
      mara:{turns:scripted.saved.facts.metrics.mara.turns+scripted.two.metrics.mara.turns,
        contextBytesMax:Math.max(scripted.saved.facts.metrics.mara.contextBytes.max,scripted.two.metrics.mara.contextBytes.max),
        records:scripted.two.metrics.mara.records,decisionMillisMax:scripted.two.metrics.mara.decisionMillis.max},
      wallMillis:{actOne:Math.round(scripted.one.millis),actTwo:Math.round(scripted.two.millis)}},
  };
  equal(scripted.controls.records.after,scripted.controls.records.before);
  equal(scripted.read.error,'This memory is read-only: no segment is open for writing');
  if(binary){
    // The same recipe again on another new base, Mara answered through the harness.
    const viaHarness=await recipe(binary);
    // The scripted transport is the same rule: the same answers, turn for turn, and so the same world and the same base.
    deepEqual([viaHarness.one.replies,viaHarness.two.replies],[scripted.one.replies,scripted.two.replies]);
    deepEqual([viaHarness.saved.facts.checkpoint,viaHarness.two.checkpoint,viaHarness.two.records,viaHarness.saved.facts.source],
      [scripted.saved.facts.checkpoint,scripted.two.checkpoint,scripted.two.records,scripted.saved.facts.source]);
    const runs=[...viaHarness.one.runs,...viaHarness.two.runs];
    ok(runs.length===viaHarness.one.replies.length+viaHarness.two.replies.length&&runs.every(run=>run.done&&run.transport==='scripted'&&run.stop==='done'&&
      run.turns===3&&run.calls.join()==='npc_observe,npc_decide'&&run.decision.status==='queued'),'every turn of Mara was one run of the harness: observe, decide, conclude');
    for(const reply of [...viaHarness.one.replies,...viaHarness.two.replies])ok(reply.intent);
    deepEqual(viaHarness.late.outcomes.map(row=>[row.delay,row.status,row.reason,row.validatedAt-row.observedAt,row.stop,row.calls.join()]),[
      [40,'queued',undefined,40,'done','npc_observe,npc_decide'],
      [301,'rejected','expired',301,'refused: expired','npc_observe,npc_decide']]);
    const millis=runs.map(run=>run.elapsedMs).sort((a,b)=>a-b);
    report.harness={commit:runs[0].harnessCommit,transport:'scripted',runs:runs.length,toolCallsPerRun:2,modelToursPerRun:3,
      sameAnswersWorldAndBaseAsTheRule:true,insideTheHarnessMillis:{median:millis[millis.length>>1],max:millis[millis.length-1]},
      hostDecisionMillisMax:Math.round(viaHarness.two.metrics.mara.decisionMillis.max),
      wallMillis:{actOne:Math.round(viaHarness.one.millis),actTwo:Math.round(viaHarness.two.millis)},late:viaHarness.late.outcomes};
  }
  console.log(JSON.stringify(report,null,1));
  console.log('NPC recipe on a real Obrain base: OK'+(binary?', with Mara answered through this-harness':'')+'.');
}
