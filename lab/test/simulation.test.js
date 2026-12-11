import assert from 'node:assert/strict';
import test from 'node:test';
import {SCENES} from '../src/scenes.js';
import {createSimulation, replaySimulation} from '../src/simulation.js';

const fromJSON = value => JSON.parse(JSON.stringify(value));
const scene = id => SCENES.find(candidate => candidate.id === id);

async function open(t, definition, saved) {
  const sim = await createSimulation(definition, saved);
  t.after(() => sim.dispose());
  return sim;
}

function assertTrajectories(definition, first, second) {
  for (const {id} of definition.actors) assert.deepEqual(first.trajectory(id), second.trajectory(id));
}

function scripted(sim) {
  return sim.act({tick: sim.tick});
}

test('la continuation restaurée est identique à chaque pas et le journal rejoue depuis zéro', async t => {
  const definition = scene('contourner-u');
  const original = await open(t, definition);
  for (let i = 0; i < 24; i++) original.act({tick: i, actorId: 'pilote', move: [-1, 0]});
  while (original.tick < 150) scripted(original);

  const saved = fromJSON(original.checkpoint());
  assert.ok(saved.actors[0].waypoint > 0, 'le point de restauration doit tester un script déjà entamé');
  const restored = await open(t, definition, saved);
  assert.deepEqual(restored.observe(), original.observe());
  assert.deepEqual(Array.from(restored.sample(0.37)), Array.from(original.sample(0.37)));
  assertTrajectories(definition, restored, original);

  while (original.status === 'running') {
    assert.deepEqual(scripted(restored), scripted(original));
  }
  assert.equal(original.status, 'success');
  assertTrajectories(definition, restored, original);
  const journal = fromJSON(original.journal());
  assert.deepEqual(restored.journal(), journal);
  assert.equal(journal.frames.length, original.tick);
  assert.ok(journal.frames[0].commands[0].dx < 0, 'le journal garde la commande manuelle résolue');

  const replay = await replaySimulation(definition, journal);
  t.after(() => replay.dispose());
  assert.deepEqual(replay.observe(), original.observe());
  assertTrajectories(definition, replay, original);
  assert.deepEqual(replay.journal(), journal);
  assert.deepEqual(replay.checkpoint().physics, original.checkpoint().physics);
});

test('un instantané au tick zéro conserve l’ordre et les premiers contacts des quatre acteurs', async t => {
  const definition = scene('passage-partage');
  const original = await open(t, definition);
  const restored = await open(t, definition, fromJSON(original.checkpoint()));
  for (let i = 0; i < 35; i++) {
    // Le premier acteur tente de rejoindre la paroi du couloir, les autres continuent.
    const action = {tick: i, actorId: 'pilote', move: [0, -1]};
    assert.deepEqual(restored.act(action), original.act(action));
  }
  assert.equal(original.observe().actors.length, 4);
  assert.deepEqual(original.journal().frames[0].commands.map(command => command.id),
    definition.actors.map(actor => actor.id));
  assertTrajectories(definition, restored, original);
});

test('les commandes hors contrat sont refusées sans avancer; un essai terminé est stable', async t => {
  const definition = {...scene('repere'), maxSteps: 3};
  const sim = await open(t, definition);
  const initial = sim.checkpoint();
  for (const action of [
    null, {tick: 1}, {tick: 0, actorId: 'inconnu', move: [0, 0]},
    {tick: 0, actorId: 'pilote', move: [1, 1]}, {tick: 0, actorId: 'pilote', move: [NaN, 0]},
    {tick: 0, actorId: 'pilote', move: [1]}, {tick: 0, move: [0, 0]},
  ]) assert.throws(() => sim.act(action));
  assert.throws(() => sim.replayStep({tick: 0, commands: []}));
  assert.deepEqual(sim.checkpoint(), initial);

  const observation = sim.observe();
  observation.actors[0].goal.position[0] = 9999;
  assert.equal(sim.observe().actors[0].goal.position[0], definition.actors[0].goal.position[0]);
  for (let i = 0; i < 3; i++) scripted(sim);
  assert.equal(sim.status, 'failure');
  assert.equal(sim.observe().seconds, 3 / 60);
  assert.throws(() => scripted(sim), /terminé/);
  assert.equal(sim.journal().frames.length, 3);
  const segment = sim.trajectory('pilote', 2);
  assert.equal(segment.length, 2);
  assert.deepEqual(segment[0], sim.trajectory('pilote')[2]);
  assert.throws(() => { segment[0].x = 9999; }, TypeError);
  segment.length = 0;
  assert.equal(sim.trajectory('pilote').length, 4);
  await assert.rejects(createSimulation(scene('relief'), sim.checkpoint()), /incompatible/);
  await assert.rejects(replaySimulation(scene('relief'), sim.journal()), /incompatible/);
  sim.dispose();
  assert.throws(() => sim.journal(), /fermé/);
});
