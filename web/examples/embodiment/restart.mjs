// Optional native smoke test. Both processes use only a private temporary store.
import {deepEqual,equal,ok} from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {serialize,deserialize} from 'node:v8';
import {createWorld} from '@this-rs/3d/world';
import {bindActorMemory,createObrainPerceptStore} from '@this-rs/3d/embodiment';
import {lab} from '../../support/world-fixture.mjs';

const {ObrainDB} = createRequire(import.meta.url)(process.env.THIS_3D_OBRAIN_BINDING ?? '@obrain-db/js');
const scene = structuredClone(lab);
scene.simulation.bodies.find(b => b.id==='target').mode='kinematic';
scene.simulation.paths.push({id:'target',keys:[
  {tick:0,position:[-3,.4,0]}, {tick:30,position:[-3,.4,2]},
]});
const bind = (world,store,actorId) => bindActorMemory(world,{worldId:'yard',sessionId:'run-1',actorId,store});
const target = observation => observation.visible.find(p => p.id==='target');

async function record(directory) {
  const db = ObrainDB.openWrite(join(directory,'yard.obrain'));
  const world = await createWorld(scene);
  try {
    const store = createObrainPerceptStore(db);
    const alpha = bind(world,store,'alpha'), beta = bind(world,store,'beta');
    await Promise.all([alpha.remember(),beta.remember(),alpha.remember()]);
    equal(db.nodeCount(),2);
    for(let i=0;i<30;i++) world.step();
    writeFileSync(join(directory,'world.bin'),serialize(world.checkpoint()));
  } finally {world.dispose();db.close()}
}

async function verify() {
  const db = ObrainDB.open('yard.obrain');
  const world = await createWorld(scene,{snapshot:deserialize(readFileSync('world.bin'))});
  try {
    const store = createObrainPerceptStore(db);
    const [a] = await bind(world,store,'alpha').recall();
    const [b] = await bind(world,store,'beta').recall();
    equal(target(a.observation).position[2],0);
    ok(target(world.actor('alpha').observe()).position[2] > 1.99);
    equal(target(b.observation),undefined);
    deepEqual(await bindActorMemory(world,{store,worldId:'yard',sessionId:'run-2',actorId:'alpha'}).recall(),[]);
    console.log('Reopened Obrain read-only in a fresh process. Only alpha remembers the old target position.');
  } finally {world.dispose();db.close()}
}

if (process.argv[2] === '--read') {
  await verify();
} else {
  const directory = mkdtempSync(join(tmpdir(),'this-3d-percepts-'));
  try {
    await record(directory);
    const reader = process.env.THIS_3D_PERCEPT_READER;
    if (reader) execFileSync(reader,[join(directory,'yard.obrain')],{stdio:'inherit'});
    execFileSync(process.execPath,[fileURLToPath(import.meta.url),'--read'],{cwd:directory,stdio:'inherit'});
  } finally {rmSync(directory,{recursive:true,force:true})}
}
