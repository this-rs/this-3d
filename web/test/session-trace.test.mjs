import test, {after} from 'node:test';
import {deepEqual, equal, notDeepEqual, ok} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP} from '@this-rs/3d/motion';
import {recordInjections, replayInjections} from '@this-rs/3d/session';
import {SPEED, bench, distance, source} from '../support/session-bench.mjs';
import {checkpointBytes} from '../support/checkpoint-size.mjs';

// 2 to 5 ticks each way, 12 % loss, 10 % duplication (unequal delays reorder),
// and fifty ticks during which nothing reaches or leaves beta.
const profile={seed:0xc0ffee,latency:2,jitter:3,loss:.12,duplicate:.1,outages:[{channel:'beta',from:150,to:200}]};
const play={ticks:240,settle:60,quiet:90};
const cleanups=[], shared={after:fn=>cleanups.push(fn)};
after(()=>{for(const fn of cleanups)fn();});
let first;
// One recorded session, shared by the tests below.
const recorded=()=>first??=(async()=>{
  // Requests at a fixed delay: session-links.test.mjs compares them with ones that follow the link.
  const net=recordInjections(profile), run=await bench(shared,{net,client:{retry:4,patience:3}});
  await run.play(play);
  return {run,trace:net.trace()};
})();

test('delay, jitter, loss, duplication, reordering and an outage are a trace; replaying it reproduces the session exactly',async t=>{
  const {run,trace}=await recorded();
  const fates=Object.values(trace.channels).flat();
  const tally={messages:fates.length,lost:fates.filter(f=>f===-1).length,duplicated:fates.filter(Array.isArray).length,
    delays:[...new Set(fates.flat().filter(d=>d>=0))].sort((a,b)=>a-b)};
  ok(tally.lost>150&&tally.duplicated>60,JSON.stringify(tally));
  deepEqual(tally.delays,[2,3,4,5]);
  // The same seed writes the same trace on every machine.
  const text=JSON.stringify(trace);
  equal(createHash('sha256').update(text).digest('hex'),'2b16d923f3ae5fc02236e3f8e069567971cb6f5254ae03c713c0497bd1e44b49');
  // Replayed from its text, with no random source: the same session, message for message.
  const net=replayInjections(JSON.parse(text)), again=await bench(t,{net,client:{retry:4,patience:3}});
  await again.play(play);
  equal(net.unused(),0,'every fate of the trace was used');
  deepEqual(again.summary(),run.summary());
  for(const peer of run.peers){
    const stats=peer.client.stats();
    ok(stats.buffered>0&&stats.duplicates>0&&stats.stale>0,'receipts arrived early, twice and late: '+JSON.stringify(stats));
  }
  // The trace is the cause: deliver one receipt that was lost and the session differs.
  const altered=JSON.parse(text), lostAt=altered.channels['alpha:down'].indexOf(-1,10);
  altered.channels['alpha:down'][lostAt]=2;
  for(const fates of Object.values(altered.channels))fates.push(...Array(400).fill(2));
  const other=await bench(t,{net:replayInjections(altered),client:{retry:4,patience:3}});
  await other.play(play);
  notDeepEqual(other.peers[0].receipts.lost,run.peers[0].receipts.lost);
  notDeepEqual(other.summary().peers[0].messages,run.summary().peers[0].messages);
  deepEqual(other.peers[0].client.confirmedCheckpoint(),other.world.checkpoint(),'and it still converges');
  t.diagnostic(JSON.stringify(tally));
});

test('under that trace: bounded error, exact convergence, late commands refused, small messages; no reconciliation drifts; the journal alone rebuilds the world',async t=>{
  const {run}=await recorded();
  const host=run.host.stats();
  // Every command the authority applied was applied at the tick it named.
  const journal=run.world.journal();
  equal(journal.length,run.host.tick);
  let applied=0;
  for(const row of journal)for(const command of row.commands){applied++;equal(command.observedAt,row.tick-1);}
  equal(applied,host.input.accepted);
  ok(host.input.stale>0&&host.input.duplicate>0,'late and duplicated commands reached the host: '+JSON.stringify(host.input));
  const report=[];
  for(const peer of run.peers){
    let worst=0, blind=0;
    for(let tick=1;tick<run.truth.length;tick++){
      if(peer.predicted[tick])worst=Math.max(worst,distance(peer.predicted[tick],run.truth[tick][peer.actor]));
      if(peer.blind[tick])blind=Math.max(blind,distance(peer.blind[tick],run.truth[tick][peer.actor]));
    }
    // What `lead` ticks of full-speed motion can undo, on each side.
    const bound=2*SPEED*MOTION_STEP*peer.maxLead;
    ok(worst<=bound,`${peer.actor}: predicted error ${worst} m within ${bound} m`);
    const stats=peer.client.stats(), session=peer.session.stats();
    ok(peer.maxLead<=32&&stats.pending<=32&&stats.held<=32&&session.asked<=32&&session.seen<=32,'bounded buffers');
    ok(stats.rollbacks>0);
    // Converged: confirmed state is the authority's, prediction rests on it.
    equal(peer.session.status,'live');
    equal(peer.client.confirmedTick,run.host.tick);
    equal(peer.client.tick,run.host.tick);
    deepEqual(peer.client.confirmedCheckpoint(),run.world.checkpoint());
    for(const id of ['alpha','beta','crate'])deepEqual(peer.client.pose(id),run.world.pose(id),id);
    // Control: the same inputs with no reconciliation never come back.
    const drift=distance(peer.naive.pose(peer.actor).position,run.world.pose(peer.actor).position);
    ok(drift>.1,`${peer.actor}: uncorrected control ends ${drift} m away`);
    report.push({actor:peer.actor,worst,blind,bound,drift,maxLead:peer.maxLead,rollbacks:stats.rollbacks,resimulated:stats.resimulated,
      refusedInputs:stats.refusedInputs,hellos:session.hellos,needs:session.needs,commands:peer.commands,
      receiptsLost:peer.receipts.lost.length,receiptsResent:peer.receipts.resent.length,
      upBytesPerTick:Math.round(session.bytesOut/play.ticks),largest:session.largest});
  }
  ok(report[0].blind>report[0].worst*1.3,`alpha: uncorrected ${report[0].blind} m against reconciled ${report[0].worst} m`);
  deepEqual([...run.peers[1].statuses].sort(),['connecting','live','silent'],'beta went through the outage');
  // Sizes: a command, a request and a receipt for two actors, against one checkpoint of this world.
  const checkpoint=checkpointBytes(run.world.checkpoint()).total;
  ok(host.largest.rcpt<=600&&report.every(row=>row.largest.cmd<=110&&row.largest.need<=64&&row.largest.hello<=140),JSON.stringify([host.largest,report.map(row=>row.largest)]));
  ok(checkpoint>10*host.largest.rcpt,`a checkpoint is ${checkpoint} bytes: none of these messages is one`);
  ok(host.throttled===0&&host.malformed===0&&host.oversize===0&&host.unsendable===0&&host.input.queued===0);
  // The same journal read back with no network.
  const offline=await createWorld(source);
  t.after(()=>offline.dispose());
  for(const row of journal)deepEqual(offline.step(row.commands),row);
  deepEqual(offline.checkpoint(),run.world.checkpoint());
  t.diagnostic(JSON.stringify({report,host,checkpoint,downBytesPerPeerTick:Math.round(host.bytesOut/2/run.host.tick)}));
});
