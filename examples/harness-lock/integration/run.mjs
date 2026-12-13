import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createGateHost} from '../world/gate-host.mjs';
import {compareGatePressure} from '../lab/gate-pressure.mjs';

const args = process.argv.slice(2);
if (args.length < 2 || args.length > 4 || new Set(args.slice(2)).size !== args.length-2 || args.slice(2).some(a=>!['--keep','--sensor-miss'].includes(a))) {
  throw new Error('Usage: node integration/run.mjs <harness-bin> <obrain-evidence-bin> [--keep] [--sensor-miss]');
}
const [harness, evidence] = args.slice(0, 2).map(path => resolve(path));
const keep = args.includes('--keep');
const sensorMiss = args.includes('--sensor-miss');
const scratch = await mkdtemp(join(tmpdir(), 'this-lock-harness-'));
const limit = 16_384;
const route = ['world_preview', 'world_commit', 'world_replay', 'lab_compare', 'lab_compare'];
const json = JSON.stringify;
const digest = value => createHash('sha256').update(json(value)).digest('hex');
const host = await createGateHost({sensorMiss});
const start = host.snapshot();
assert.equal(start.revision, 0);
assert.ok(!start.scene.nodes.some(n => n.id === 'ecluse'));
let committed, good, refused, experiment;

function exactKeys(object, keys) {
  assert.ok(object && typeof object === 'object' && !Array.isArray(object));
  assert.deepEqual(Object.keys(object).sort(), [...keys].sort());
}
async function handle(request, seq) {
  exactKeys(request, ['id','tool','args']);
  const {id,tool,args} = request;
  assert.equal(id, seq + 1);
  assert.equal(tool, route[seq]);
  const startOfCall = host.snapshot();
  if (tool === 'world_preview') {
    const draft = await host.preview(args);
    assert.deepEqual(host.snapshot(), startOfCall);
    assert.ok(draft.scene.nodes.some(n => n.id === 'ecluse'));
    return {id,ok:true,result:{proposal:draft.proposal,baseRevision:draft.baseRevision,colliderId:draft.collider.id}};
  }
  if (tool === 'world_commit') {
    committed = await host.commit(args);
    assert.equal(committed.revision, 1);
    assert.equal(committed.worldTick, 0);
    assert.ok(committed.scene.nodes.some(n => n.id === 'ecluse'));
    return {id,ok:true,result:{revision:committed.revision,documentHash:committed.documentDigest}};
  }
  if (tool === 'world_replay') {
    experiment = await host.experiment(args);
    assert.deepEqual(host.snapshot(), committed, 'branching must not mutate the active world');
    assert.equal(experiment.verification.matchingPrefix, true);
    assert.equal(experiment.verification.documentDigest, committed.documentDigest);
    assert.equal(experiment.control.passageTick, null);
    if (sensorMiss) {
      assert.equal(experiment.triggerTick, null);
      assert.equal(experiment.treatment.passageTick, null);
      assert.equal(experiment.verification.configuredLiftTicks, 0);
    } else {
      assert.ok(Number.isSafeInteger(experiment.triggerTick));
      assert.ok(experiment.treatment.passageTick > experiment.triggerTick);
    }
    return {id,ok:true,result:{revision:committed.revision,documentHash:committed.documentDigest,
      triggerTick:experiment.triggerTick,passageTick:experiment.treatment.passageTick,
      controlPassage:experiment.control.passageTick,receiptDigest:experiment.verification.receiptDigest}};
  }
  exactKeys(args, ['revision','baseline','candidate']);
  assert.equal(args.revision, committed.revision);
  assert.equal(args.baseline, 'midpoint');
  assert.equal(args.candidate, seq === 3 ? 'integrated' : 'invalid-negative');
  const forkedScene = structuredClone(startOfCall.scene);
  const gate = forkedScene.nodes.find(n => n.id === 'ecluse');
  assert.equal(gate.primitive.kind, 'box');
  // The host derives this law's orthogonal face from the admitted scene. It
  // does not accept a replacement geometry, pressure solver or time from the model.
  const datum = {gateHeight:gate.primitive.height, width:gate.primitive.depth};
  const tested = compareGatePressure({...args,atTick:startOfCall.worldTick,datum});
  assert.deepEqual(host.snapshot(), startOfCall, 'lab may not mutate the active authored world or tick');
  assert.deepEqual(host.snapshot(), committed);
  if (seq === 3) {
    assert.equal(tested.acceptance.accepted, true);
    assert.ok(tested.candidate.errorN < tested.baseline.errorN);
    good = tested;
    return {id,ok:true,result:tested};
  }
  assert.equal(tested.acceptance.accepted, false);
  assert.equal(tested.acceptance.reason, 'negative-side-force');
  refused = tested;
  return {id,ok:false,error:tested.acceptance.reason};
}

function readClaim(subcommand, input) {
  const child = spawnSync(evidence, [subcommand, join(scratch, 'evidence-db')], {
    input, encoding:'utf8', timeout:20_000, maxBuffer:256_000,
  });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout.trim());
}

let child;
try {
  child = spawn(harness, [], {stdio:['pipe','pipe','inherit']});
  const exit = new Promise((resolveExit,reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolveExit({code,signal}));
  });
  // Attach a rejection handler immediately even if the child dies before emitting its first line.
  void exit.catch(() => {});
  child.stdin.on('error', () => {});
  const timer = setTimeout(() => child.kill('SIGKILL'), 45_000);
  let count = 0, done, buffer = '';
  try {
    child.stdout.setEncoding('utf8');
    for await (const chunk of child.stdout) {
      buffer += chunk;
      assert.ok(Buffer.byteLength(buffer) <= 2 * limit, 'harness frame overflow');
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0,newline);
        buffer = buffer.slice(newline+1);
        assert.ok(Buffer.byteLength(line) <= limit && !done, 'trailing or overlong harness frame');
        const record = JSON.parse(line);
        if (record.done === true) {
          assert.equal(count, route.length);
          done = record;
          child.stdin.end();
        } else {
          assert.ok(count < route.length, 'unexpected extra harness call');
          const response = await handle(record, count++);
          assert.ok(Buffer.byteLength(json(response)) <= limit);
          child.stdin.write(json(response)+'\n');
        }
      }
    }
    assert.equal(buffer.trim(), '', 'unterminated harness frame');
    assert.deepEqual(await exit, {code:0,signal:null});
  } finally { clearTimeout(timer); }
  assert.ok(done && committed && experiment && good && refused);
  assert.equal(done.revision, 1);
  assert.equal(done.negativeRefused, true);
  assert.equal(done.transport, 'scripted');
  assert.equal(done.harnessCommit, '9362a7d379be98c0f3e7652addbbec98980a3e79');
  assert.equal(done.requests, route.length);
  assert.equal(done.negativeReason, 'negative-side-force');
  assert.equal(done.runStop, 'refused');
  assert.ok(Number.isInteger(done.turns) && done.turns >= 1 && done.turns <= 7);

  assert.deepEqual(done.replay,{revision:committed.revision,documentHash:committed.documentDigest,
    triggerTick:experiment.triggerTick,passageTick:experiment.treatment.passageTick,
    controlPassage:null,receiptDigest:experiment.verification.receiptDigest});
  const proof = {
    schema:'this.lock-evidence/1',revision:committed.revision,documentHash:committed.documentDigest,
    baseline:{accepted:true,report:good,gateReplay:done.replay},
    negative:{accepted:false,report:refused,worldUnchanged:true},
  };
  const envelope = {...proof,runId:digest(proof)};
  const checkpointed=readClaim('write',json(envelope));
  assert.deepEqual(checkpointed,{checkpoint:true,runId:envelope.runId});
  const reopened=readClaim('reopen'); // different process, read-only native Obrain
  assert.deepEqual(reopened,{reopened:true,runId:envelope.runId,documentHash:proof.documentHash,
    baselineJson:json(proof.baseline),negativeJson:json(proof.negative)});
  const artifact = join(scratch,'canvas.json');
  if (keep) await writeFile(artifact,json({scene:committed.scene,experiment}),{mode:0o600,flag:'wx'});
  console.log(json({harness:done, revision:committed.revision, activeTick:host.snapshot().worldTick,
    worldReplay:proof.baseline.gateReplay, pressure:{midpointN:good.baseline.netForceN,
    integratedN:good.candidate.netForceN,maxBaselineErrorN:good.baseline.errorN,negativeRefused:true},
    obrain:{reopened:true,runId:envelope.runId,semanticPaths:2}, ...(keep ? {artifact} : {})}, null, 2));
} catch (error) {
  child?.kill('SIGKILL');
  throw error;
} finally {
  host.dispose();
  if (!keep) await rm(scratch,{recursive:true,force:true});
}
