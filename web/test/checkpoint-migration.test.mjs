import test from 'node:test';
import {deepEqual,equal,notEqual,ok,rejects,throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ACCEPT_PHYSICS_CHANGE,PhysicsWorld,migrateTrustedCheckpoint,planCheckpointMigration} from '@this-rs/3d';
import {createWorld} from '@this-rs/3d/world';
import {createReciprocalDrag1D} from '@this-rs/3d/reciprocal-drag';
import {createSpatialWaterExchange1D} from '@this-rs/3d/spatial-water-exchange';

const data=JSON.parse(readFileSync(new URL('./fixtures/checkpoint-migration.json',import.meta.url),'utf8'),(_,v)=>
  v?.base64?Uint8Array.from(Buffer.from(v.base64,'base64')):v?.f64?Float64Array.from(v.f64):v);
const mode=ACCEPT_PHYSICS_CHANGE;
const restore=(snapshot,checkpointMigration)=>createWorld(data.source,{snapshot,checkpointMigration});

test('real historical World checkpoints preserve tick, IDs and poses, not necessarily future physics',async t=>{
  for(const [index,fixture] of data.fixtures.entries()){
    const snapshot=structuredClone(fixture.snapshot);
    const before=structuredClone(snapshot);
    const plan=planCheckpointMigration(snapshot);
    equal(plan.mode,'data-migration');
    equal(plan.sourceRevision,fixture.revision);
    equal(plan.determinism,'not-guaranteed');
    await rejects(createWorld(data.source,{snapshot}),/producer/);
    await rejects(migrateTrustedCheckpoint(snapshot,{restore}),/Explicit/);
    const {checkpoint,report}=await migrateTrustedCheckpoint(snapshot,{restore,mode});
    deepEqual(snapshot,before,'historic input remains immutable');
    equal(report.from,snapshot.physics.producer);
    equal(report.to,checkpoint.physics.producer);
    equal(checkpoint.physics.tick,2);
    equal(planCheckpointMigration(checkpoint).mode,'exact-producer');
    deepEqual(checkpoint.actorVelocity,snapshot.actorVelocity);
    deepEqual(checkpoint.despawned,snapshot.despawned);
    deepEqual(checkpoint.physics.pets,snapshot.physics.pets);
    deepEqual(checkpoint.physics.props,snapshot.physics.props);
    // Compare the migrated new snapshot to a direct opt-in restoration, and
    // show that the corrected solver differs from the original pre-267 trace.
    const a=await createWorld(data.source,{snapshot:checkpoint}), b=await restore(snapshot,mode);
    t.after(()=>a.dispose());t.after(()=>b.dispose());
    for(const [id,pose] of fixture.poses){deepEqual(a.pose(id),pose);deepEqual(b.pose(id),pose)}
    equal(a.rigidBodyKinematics('shot').linearVelocity[0],25);
    const positions=[];
    for(let i=0;i<6;i++){
      deepEqual(a.step(),b.step());
      deepEqual(a.pose('shot'),b.pose('shot'));
      positions.push(a.pose('shot').position[0]);
    }
    deepEqual(a.checkpoint(),b.checkpoint());
    ok(Math.abs(positions.at(-1)+.06)<.001, 'new solver holds the sphere');
    if(index<2){
      ok(fixture.trace.at(-1)>1,'historical solver crossed the plate');
      notEqual(positions[1],fixture.trace[1]);
      t.diagnostic(`${fixture.revision.slice(0,9)}: tick 4 old x=${fixture.trace[1]}, migrated x=${positions[1]}`);
    }else{
      deepEqual(positions,fixture.trace,'measured parity for this case only');
    }
  }
});

test('direct physics and paired models migrate through their real owner',async t=>{
  const original=data.fixtures[0].snapshot.physics;
  const direct=await migrateTrustedCheckpoint(original,{mode,restore:(snapshot,checkpointMigration)=>
    PhysicsWorld.restore(snapshot,undefined,{checkpointMigration})});
  const p=await PhysicsWorld.restore(direct.checkpoint);t.after(()=>p.dispose());
  equal(p.tickCount,2);
  deepEqual(p.getRigidPose('shot').position,data.fixtures[0].poses[1][1].position);
  for(const [factory,fixture] of [[createReciprocalDrag1D,data.reciprocal],[createSpatialWaterExchange1D,data.spatial]]){
    const snapshot=structuredClone(fixture.snapshot);
    const original=structuredClone(snapshot);
    await rejects(factory({...fixture.options,snapshot}),/producer/);
    const {checkpoint}=await migrateTrustedCheckpoint(snapshot,{mode,restore:(snapshot,checkpointMigration)=>
      factory({...fixture.options,snapshot,checkpointMigration})});
    deepEqual(snapshot,original);
    const model=await factory({...fixture.options,snapshot:checkpoint});t.after(()=>model.dispose());
    deepEqual(model.state(),fixture.state);
    equal(model.state().tick,4);
    await model.step(4);
    equal(model.state().tick,5);
  }
});

test('unknown or incompatible codecs, old versions, wrong scene and corrupt owner state fail closed',async()=>{
  const snapshot=data.fixtures[0].snapshot;
  let reads=0;
  const wrong={...snapshot.physics,producer:'unknown',get bytes(){reads++;throw new Error('opaque read');}};
  for(const bad of [{...snapshot,physics:wrong},{format:'this.world.snapshot/1',physics:wrong}]){
    throws(()=>planCheckpointMigration(bad),/Unsupported/);
    await rejects(migrateTrustedCheckpoint(bad,{mode,restore}),/Unsupported/);
  }
  equal(reads,0);
  await rejects(PhysicsWorld.restore(wrong,undefined,{checkpointMigration:mode}),/producer/);
  equal(reads,0);
  const known={...snapshot.physics,get bytes(){reads++;throw new Error('opaque read');}};
  await rejects(PhysicsWorld.restore(known),/producer/);
  equal(reads,0);
  await rejects(createWorld({...data.source,seed:42},{snapshot:{...snapshot,physics:known},checkpointMigration:mode}),/document/);
  equal(reads,0);
  await rejects(createWorld(data.source,{snapshot:{...snapshot,actorVelocity:[]},checkpointMigration:mode}),/body set/);
  await rejects(createWorld(data.source,{snapshot,checkpointMigration:'yes'}),/mode/);
  const staged=await migrateTrustedCheckpoint(snapshot,{mode,restore});
  const current=staged.checkpoint;
  throws(()=>planCheckpointMigration({...current,physics:{...current.physics,stateCodec:'unsupported'}}),/codec/);
  const changed={...current,physics:{...current.physics,producer:'this-3d.web-checkpoint-producer/1:sha256:'+'1'.repeat(64)}};
  equal(planCheckpointMigration(changed).mode,'data-migration','new codec-bearing builds need no per-build allowlist');
  await rejects(createWorld(data.source,{snapshot:changed}),/producer/);
  // A malformed result can never be published by the generic staging API.
  let disposed=0;
  await rejects(migrateTrustedCheckpoint(snapshot,{mode,restore:async()=>({checkpoint:()=>snapshot,dispose:()=>disposed++})}),/incompatible/);
  equal(disposed,1);
});

test('portable journal is complete, replays validated options and witnesses, and rejects ring tails',async t=>{
  const {exportWorldJournal,replayWorldJournal}=await import('@this-rs/3d');
  const w=await createWorld(data.source,{journalLimit:8});t.after(()=>w.dispose());
  for(let i=0;i<5;i++)w.step([],{wrenches:[{body:'shot',atTick:i,force:[.0001,0,0]}]});
  const journal=exportWorldJournal(w);
  const {checkpoint,report}=await replayWorldJournal(data.source,JSON.parse(JSON.stringify(journal)));
  equal(report.firstReceiptDifference,null);equal(report.finalMatches,true);
  deepEqual(checkpoint,w.checkpoint());
  // Receipt equality alone does not establish equality of dynamic poses.
  const different=structuredClone(journal);
  different.final[0].pose.position[0]+=1;
  await rejects(replayWorldJournal(data.source,different),/diverged/);
  const fork=await replayWorldJournal(data.source,different,{mode});
  equal(fork.report.firstReceiptDifference,null);equal(fork.report.finalMatches,false);
  const foreign={...journal,producer:data.fixtures[0].snapshot.physics.producer};
  await rejects(replayWorldJournal(data.source,foreign),/Explicit/);
  equal((await replayWorldJournal(data.source,foreign,{mode})).report.determinism,'not-guaranteed');
  await rejects(replayWorldJournal({...data.source,seed:42},journal,{mode}),/source/);
  for(let i=0;i<4;i++)w.step();
  throws(()=>exportWorldJournal(w),/complete/);
  const resumed=await createWorld(data.source,{snapshot:checkpoint});t.after(()=>resumed.dispose());
  throws(()=>exportWorldJournal(resumed),/complete/);
});

test('historic numeric codecs and two-leaf water exchange migrate without losing committed state',async t=>{
  const numeric=JSON.parse(readFileSync(new URL('./fixtures/checkpoint-numeric-legacy.json',import.meta.url),'utf8'),(_,v)=>
    v?.base64?Uint8Array.from(Buffer.from(v.base64,'base64')):v?.f64?Float64Array.from(v.f64):v);
  for(const entry of numeric.cases){
    const {module,factory,options,method,snapshot,state}=entry;
    await t.test(module,async t=>{
      const create=(await import('../src/'+module+'.js'))[factory];
      const restore=(snapshot,checkpointMigration)=>create({...options,snapshot,checkpointMigration});
      await rejects(async()=>restore(snapshot),/producer/);
      const original=structuredClone(snapshot);
      const {checkpoint,report}=await migrateTrustedCheckpoint(snapshot,{mode,restore});
      equal(report.sourceRevision,numeric.revision);
      equal(report.determinism,'not-guaranteed');
      deepEqual(snapshot,original);
      const a=await restore(checkpoint),b=await restore(snapshot,mode);
      t.after(()=>a.dispose?.());t.after(()=>b.dispose?.());
      deepEqual(a.state(),state);
      deepEqual(b.state(),state);
      const args=method==='advance'?[.01]:module==='spatial-water-exchange-2d'?[2,[.01,0]]:[2];
      deepEqual(await a[method](...args),await b[method](...args));
      deepEqual(a.checkpoint(),b.checkpoint());
      if(module==='spatial-water-exchange-2d'){
        const mixed={...snapshot,water:checkpoint.water};
        throws(()=>planCheckpointMigration(mixed),/Mixed/);
        await rejects(restore(mixed,mode),/Mixed/);
      }else{
        const bad={...snapshot,stateCodec:'unsupported'};
        throws(()=>planCheckpointMigration(bad),/producer/);
        await rejects(async()=>restore(bad,mode),/producer/);
      }
    });
  }
});

test('portable journal respects cancellation before replay or during initialization, even from tick zero',async t=>{
  const {exportWorldJournal,replayWorldJournal}=await import('@this-rs/3d');
  const w=await createWorld(data.source);t.after(()=>w.dispose());
  const journal=exportWorldJournal(w);
  equal(journal.tick,0);
  equal((await replayWorldJournal(data.source,journal)).report.tick,0);

  const pre=new AbortController();
  pre.abort();
  await rejects(replayWorldJournal(data.source,journal,{signal:pre.signal}),{name:'AbortError'});

  const inflight=new AbortController();
  const replay=replayWorldJournal(data.source,journal,{signal:inflight.signal});
  inflight.abort();
  await rejects(replay,{name:'AbortError'});
});
