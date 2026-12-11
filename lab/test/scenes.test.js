import {deepEqual, equal, ok} from 'node:assert/strict';
import test from 'node:test';
import {SCENES} from '../src/scenes.js';
import {createSimulation} from '../src/simulation.js';

const selected = (id) => SCENES.find((scene) => scene.id === id);
const near = (a, b, delta = 1e-8) => Math.abs(a - b) <= delta;

function runReference(sim) {
  const observations = [sim.observe()];
  while (sim.status === 'running' && sim.tick < 600) {
    observations.push(sim.act({tick: sim.tick}));
  }
  return observations;
}

function expectArrival(scene, last) {
  equal(last.sceneId, scene.id);
  equal(last.status, 'success');
  ok(last.tick > 0 && last.tick < scene.maxSteps);
  ok(near(last.seconds, last.tick / 60));
  equal(last.actors.length, scene.actors.length);
  for (const actor of last.actors) {
    equal(actor.reached, true, actor.id);
    const [x, , z] = actor.goal.position;
    ok(Math.hypot(actor.position.x - x, actor.position.z - z) <= actor.goal.radius);
  }
}

test('les scènes sont des données JSON et les identifiants sont uniques', () => {
  deepEqual(JSON.parse(JSON.stringify(SCENES)), SCENES);
  equal(new Set(SCENES.map(({id}) => id)).size, SCENES.length);
  for (const {id, actors, obstacles} of SCENES) {
    const ids = [...actors, ...obstacles].map((item) => item.id);
    equal(new Set(ids).size, ids.length, id);
  }
});

test('aller au repère : succès en terrain plat au pas fixe', async (t) => {
  const scene = selected('repere');
  const sim = await createSimulation(scene);
  t.after(() => sim.dispose());
  const observations = runReference(sim);
  expectArrival(scene, observations.at(-1));
  ok(observations.every(({actors: [{position}]}) => position.y < .57));
});

test('contourner le U : le passage direct est bloqué, la sortie ouverte fonctionne', async (t) => {
  const scene = selected('contourner-u');
  const direct = await createSimulation(scene);
  t.after(() => direct.dispose());
  let blocked = false;
  for (let n = 0; n < 180; n++) {
    const {actors: [actor]} = direct.act({tick: direct.tick, actorId: 'pilote', move: [-1, 0]});
    blocked ||= actor.blocked;
  }
  ok(blocked);
  ok(direct.observe().actors[0].position.x > -1.42, 'le centre ne traverse pas le fond');
  equal(direct.status, 'running');

  const around = await createSimulation(scene);
  t.after(() => around.dispose());
  const observations = runReference(around);
  expectArrival(scene, observations.at(-1));
  const positions = observations.map(({actors: [{position}]}) => position);
  const exit = positions.findIndex(({x, z}) => x > 2.3 && Math.abs(z) < .20);
  const outside = positions.findIndex(({x, z}) => x < -1.75 && z < -2.05);
  ok(exit > 0 && outside > exit, 'sort d’abord par l’ouverture puis longe l’extérieur');
});

test('relief : franchit les deux marches et gagne de la hauteur sur la rampe', async (t) => {
  const scene = selected('relief');
  const sim = await createSimulation(scene);
  t.after(() => sim.dispose());
  const observations = runReference(sim);
  expectArrival(scene, observations.at(-1));
  const supportRise = (xmin, xmax, min, max) => observations.some(({actors: [{position}]}) =>
    position.x >= xmin && position.x <= xmax && position.y - scene.actors[0].radius - .22 >= min
    && position.y - scene.actors[0].radius - .22 <= max);
  ok(supportRise(-2.8, -2.5, .08, .16), 'marche de 0,10 m');
  ok(supportRise(-1.06, -.84, .18, .26), 'marche de 0,20 m');
  ok(supportRise(2.3, 2.5, .27, .38), 'milieu de la rampe');
  ok(supportRise(4.0, 4.65, .56, .67), 'plateau à 0,60 m');
});

test('passage partagé : quatre acteurs empruntent ensemble le couloir et atteignent les côtés opposés', async (t) => {
  const scene = selected('passage-partage');
  const sim = await createSimulation(scene);
  t.after(() => sim.dispose());
  const observations = runReference(sim);
  const last = observations.at(-1);
  expectArrival(scene, last);
  equal(last.actors.length, 4);
  const together = observations.find(({actors}) => actors.every(({position: {x, z}}) =>
    Math.abs(x) < 3.7 && Math.abs(z) < .62));
  ok(together, 'les quatre centres passent simultanément entre les parois');
  for (const [index, actor] of last.actors.entries()) {
    ok(scene.actors[index].position[0] * actor.position.x < 0);
  }
});

test('une absence de déplacement donne un échec au budget de pas, pas un succès', async (t) => {
  const scene = {...selected('repere'), maxSteps: 30};
  const sim = await createSimulation(scene);
  t.after(() => sim.dispose());
  let last;
  for (let n = 0; n < scene.maxSteps; n++) {
    last = sim.act({tick: sim.tick, actorId: 'pilote', move: [0, 0]});
  }
  equal(last.status, 'failure');
  equal(last.tick, scene.maxSteps);
  equal(last.seconds, .5);
  equal(last.actors[0].reached, false);
});
