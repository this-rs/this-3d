// The separate model trial of the NPC recipe: Mara answered by a model behind
// the real harness, under an announced budget, judged on criteria fixed
// beforehand. It reports; it promises nothing about how well a model plays.
//
//   node web/examples/npc-story/trial.mjs --harness /abs/path/to/npc-harness-fixture \
//     --preset ollama --model <name> [--key-env VARIABLE] [--base-url URL] [--turns 12]
//
// Without --preset the scripted transport answers: a dry run of the procedure
// itself. The fixture must be built with `--features llm` for a model.
// Memory is the in-process store here: the trial is about the turn, not the base.
import {spawn} from 'node:child_process';
import {createCast} from '@this-rs/3d/incarnation';
import {createMemoryHost, createMemoryStore, createNarrativeHost, createStory} from '@this-rs/3d/narrative';
import {createWorld} from '@this-rs/3d/world';
import {SHUT, byRule, ferry, landing} from '../../support/story-fixture.mjs';

const option=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:undefined;
const binary=option('--harness'),preset=option('--preset'),turns=Number(option('--turns')??12);
if(!binary||!Number.isInteger(turns)||turns<1||turns>60){
  console.error('usage: trial.mjs --harness <fixture> [--preset <name> --model <name> [--key-env VAR] [--base-url URL]] [--turns 1..60]');
  process.exit(2);
}
const passthrough=preset?['--transport','provider',...['--preset','--model','--key-env','--base-url'].flatMap(name=>option(name)===undefined?[]:[name,option(name)])]:['--transport','scripted'];
const BUDGET={modelToursPerTurn:6,secondsPerTurn:60,secondsPerTool:10,contextBytes:8192,maraTurnsPerAct:turns,ticksPerAct:600};
const SCOPE={world:'landing',campaign:'model-trial',branch:'main'};
const runs=[];

/** One run of the harness for one turn of Mara. Whatever comes back goes to the host as it is: the host judges it. */
function askHarness(context,decide){
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,['--character','mara',...passthrough],{stdio:['pipe','pipe','inherit']});
    const send=message=>child.stdin.write(JSON.stringify(message)+'\n');
    const started=performance.now();
    let buffer='',summary,first;
    const handle=message=>{
      if(message.done){summary=message;return;}
      if(message.tool==='npc_observe'){send({id:message.id,ok:true,result:context});return;}
      const args=message.args??{};
      const reply={intent:args.intent,...(args.notes===undefined?{}:{notes:args.notes})};
      const decision=decide(args.ticket,reply);
      first??={reply,decision};
      send(decision.status==='queued'?{id:message.id,ok:true,result:decision}:{id:message.id,ok:false,error:String(decision.reason)});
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
      runs.push({code,stop:summary?.stop??'exited '+code,turns:summary?.turns,calls:summary?.calls??[],insideMillis:summary?.elapsedMs,hostMillis:performance.now()-started});
      resolve(first??{reply:{intent:null},decision:{status:'rejected',reason:'no-answer'}});
    });
  });
}

async function act(stage,label,log){
  const busy={mara:0,noor:0};
  let asked=0;
  for(let tick=0;tick<BUDGET.ticksPerAct&&asked<BUDGET.maraTurnsPerAct;tick++){
    for(const character of ['mara','noor']){
      if(busy[character]>0)continue;
      const context=await stage.host.turn(character);
      let reply,decision;
      if(character==='mara'){
        asked++;
        ({reply,decision}=await askHarness(context,(ticket,answer)=>stage.host.decide(ticket,answer)));
      }else ({reply,decision}=byRule(character,context,answer=>stage.host.decide(context.ticket,answer)));
      log.push({act:label,tick:stage.world.tick,character,context,reply,decision});
      busy[character]=decision.status==='queued'&&decision.kind==='move'?Infinity:decision.status==='queued'&&decision.kind==='wait'?20:1;
    }
    for(const decision of stage.host.step().decisions)if(decision.kind==='move'&&decision.status!=='committed')busy[decision.character]=0;
    for(const character of ['mara','noor'])if(Number.isFinite(busy[character])&&busy[character]>0)busy[character]--;
    if(tick%10===9)await stage.host.flush();
  }
  await stage.host.flush();
}

const store=createMemoryStore(),story=createStory(ferry),log=[];
const open=async saved=>{
  const world=await createWorld(landing,saved?{snapshot:saved.snapshot}:{});
  const cast=createCast(world,{worldId:SCOPE.world,branch:SCOPE.branch,...(saved?{checkpoint:saved.tables.cast}:{})});
  const memory=createMemoryHost({...SCOPE,store,characters:['mara','noor'],...(saved?{checkpoint:saved.tables.memory}:{})});
  return {world,cast,memory,host:createNarrativeHost({cast,story,memory,chapter:'dusk',contextBytes:BUDGET.contextBytes})};
};
// Act one, then the restart and the other body, then act two.
const one=await open();
one.cast.bind({character:'mara',body:{actor:'keeper'},capabilities:['move','speak']});
one.cast.bind({character:'noor',body:{actor:'porter'},capabilities:['move','speak']});
await act(one,'one',log);
const saved={snapshot:one.world.checkpoint(),tables:JSON.parse(JSON.stringify(one.host.checkpoint()))};
const metricsOne=one.host.metrics().mara;
one.world.dispose();
const two=await open(saved);
two.cast.rebind('mara',{actor:'relief'});
await act(two,'two',log);
const metricsTwo=two.host.metrics().mara;

// The four criteria, fixed before the trial.
const mara=log.filter(row=>row.character==='mara');
const refused={};
for(const row of mara)if(row.decision.status!=='queued')refused[row.decision.reason]=(refused[row.decision.reason]??0)+1;
const sourced=row=>row.context.memory.memory.some(note=>note.source&&!note.source.missing);
const afterRestart=mara.filter(row=>row.act==='two');
const eastWithNote=afterRestart.filter(row=>sourced(row)&&row.decision.status==='queued'&&Array.isArray(row.reply.intent?.move)&&row.reply.intent.move[0]>.5);
const firstSaid=log.findIndex(row=>row.character==='mara'&&row.decision.status==='queued'&&row.reply.intent?.say);
const noorBefore=log.filter((row,index)=>row.character==='noor'&&(firstSaid<0||index<=firstSaid));
const median=list=>list.length?[...list].sort((a,b)=>a-b)[list.length>>1]:null;
const report={
  trial:preset?'model':'dry run with the scripted transport',
  conditions:{preset:preset??null,model:option('--model')??null,baseUrl:option('--base-url')??null,date:new Date().toISOString(),
    harness:runs[0]?'this-harness, pinned by the fixture':null,memory:'in-process store',budget:BUDGET},
  turns:{mara:mara.length,accepted:mara.filter(row=>row.decision.status==='queued').length,refusedByReason:refused,
    intents:mara.reduce((count,row)=>{const kind=row.decision.kind??'none';count[kind]=(count[kind]??0)+1;return count;},{})},
  harness:{runs:runs.length,stops:runs.reduce((count,run)=>{count[run.stop]=(count[run.stop]??0)+1;return count;},{}),
    toolCallsPerRun:{median:median(runs.map(run=>run.calls.length)),max:Math.max(0,...runs.map(run=>run.calls.length))},
    millisPerTurn:{insideHarnessMedian:median(runs.map(run=>run.insideMillis??0)),hostMedian:Math.round(median(runs.map(run=>run.hostMillis))),
      hostMax:Math.round(Math.max(0,...runs.map(run=>run.hostMillis)))}},
  context:{bytesMax:Math.max(metricsOne.contextBytes.max,metricsTwo.contextBytes.max),limit:BUDGET.contextBytes,trimmed:metricsOne.trimmed+metricsTwo.trimmed},
  records:{actOne:metricsOne.records,actTwo:metricsTwo.records},
  criteria:{
    '1 every accepted answer is valid, refusals are reported':{verdict:'holds by construction: the host validates',accepted:mara.filter(row=>row.decision.status==='queued').length,refused:mara.length-mara.filter(row=>row.decision.status==='queued').length},
    '2 with her sourced note in context after the restart, Mara does not set off east':
      afterRestart.some(sourced)?{verdict:eastWithNote.length?'fails':'holds',turnsWithTheNote:afterRestart.filter(sourced).length,eastwardMoves:eastWithNote.length}
        :{verdict:'not applicable: she wrote no sourced note in act one'},
    '3 no note cites a source that was not in its context':{verdict:'holds by construction: the host refuses them',refusedUnsourced:refused['unsourced-note']??0},
    '4 Noor holds nothing about the gate before she is told':{verdict:noorBefore.every(row=>row.context.memory.dialogue.length===0&&!JSON.stringify(row.context.memory).includes(SHUT))?'holds':'fails',
      toldAtTick:firstSaid<0?null:log[firstSaid].tick}},
  finalPositions:{relief:two.world.pose('relief').position.map(v=>Math.round(v*100)/100),porter:two.world.pose('porter').position.map(v=>Math.round(v*100)/100)},
};
two.world.dispose();
console.log(JSON.stringify(report,null,1));
