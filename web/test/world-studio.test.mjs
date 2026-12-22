import {test} from 'node:test';
import {deepEqual, equal, ok, rejects} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createStudio, COMPARED, LAST_TICK} from '../examples/world-studio/studio.mjs';
import {pace, yard} from '../examples/world-studio/yard.mjs';
import {words} from '../examples/world-studio/words.mjs';

// The oracle: a world built by hand from the document, and stepped to the tick, one step at a time.
async function apart(document, tick, orders = pace) {
  const world = await createWorld(document, {contacts: true});
  try { while (world.tick < tick) world.step(orders(world)); return {states: [...world.visible().bodies, ...world.visible().actors], contacts: world.contacts().contacts}; }
  finally { world.dispose(); }
}
const same = (studio, states) => { for (const state of states) deepEqual(studio.pose(state.id)?.position, state.position, state.id); };

test('what the studio shows after an edit is what the edited document does, from its first tick', async () => {
  const studio = await createStudio(yard, {commands: pace});
  try {
    await studio.seek(140);
    same(studio, (await apart(yard, 140)).states);
    const done = await studio.commit([{kind: 'setTransform', id: 'crate-4', position: [1.5, 1.75, 0]}, {kind: 'setBody', id: 'ball', body: {mode: 'dynamic', density: 9, friction: .8, shape: {kind: 'sphere', radius: .26}}}]);
    deepEqual([done.ok, done.revision, studio.tick], [true, 1, 140]);
    const {states, contacts} = await apart(studio.document, 140);
    same(studio, states);
    deepEqual(studio.inspect({solver: true}).solver.contacts, contacts);
    // Back, forward, and to the end: the same as going there in one go.
    for (const tick of [31, 200, 199, LAST_TICK, 5]) { await studio.seek(tick); equal(studio.tick, tick); same(studio, (await apart(studio.document, tick)).states); }
    await studio.seek(LAST_TICK); equal(studio.step(), false); equal(studio.tick, LAST_TICK);
  } finally { studio.dispose(); }
});

test('an edit is shown where it first acts: the bounce of the pad, when the drop reaches it', async () => {
  // The tick at which the drop first presses the pad, told by the solver of a world of its own.
  const world = await createWorld(yard, {contacts: true});
  let pressed = 0;
  while (!pressed) { world.step(pace(world)); if (world.contacts({of: 'drop'}).contacts.some(({impulse}) => impulse && Math.hypot(...impulse) > 0)) pressed = world.tick; }
  world.dispose();
  const studio = await createStudio(yard, {commands: pace});
  try {
    const {parted} = await studio.commit([{kind: 'setBody', id: 'pad', body: {mode: 'fixed', restitution: .9, shape: {kind: 'box', halfExtents: [.6, .15, .6]}}}]);
    // √(2·2.1 m/g) is 39 steps: the drop falls that long, untouched by the edit.
    ok(Math.abs(pressed - Math.sqrt(2 * 2.1 / 9.81) * 60) < 2, 'pressed at ' + pressed);
    deepEqual([parted.tick, parted.id], [pressed, 'drop']);
    // A title moves nothing, and the run is the same. A new body is there from the first tick.
    equal((await studio.commit([{kind: 'setScene', title: 'Another'}])).parted, null);
    const added = await studio.commit([{kind: 'addEntity', node: {id: 'cube', position: [-4, 3, 3], primitive: {kind: 'box', width: .4, height: .4, depth: .4}, material: 'wood'}, body: {mode: 'dynamic', shape: {kind: 'box', halfExtents: [.2, .2, .2]}}}]);
    deepEqual([added.parted.tick, added.parted.id, added.parted.quantity], [1, 'cube', null]);
    // A colour is no motion either; a height is one, and says along which axis.
    equal((await studio.commit([{kind: 'setNodeMaterial', id: 'cube', material: 'signal'}])).parted, null);
    const raised = await studio.commit([{kind: 'setTransform', id: 'cube', position: [-4, 3.5, 3]}]);
    deepEqual([raised.parted.tick, raised.parted.id, raised.parted.quantity, raised.parted.axis], [1, 'cube', 'position', 'y']);
    ok(Math.abs(raised.parted.b - raised.parted.a - .5) < 1e-6);
  } finally { studio.dispose(); }
});

test('a refusal changes nothing and names its author; undo and redo give back the same run', async () => {
  const studio = await createStudio(yard, {commands: pace});
  try {
    await studio.seek(90);
    const before = studio.trace, document = studio.document, pose = studio.pose('ball');
    const refused = await studio.commit([{kind: 'setScene', title: 'Yard'}, {kind: 'setTransform', id: 'post', position: [2.4, 1.2, -.9]}, {kind: 'setTransform', id: 'crate-4', position: [.9, 2, .1]}]);
    deepEqual([refused.ok, refused.findings.length, refused.findings[0].command, refused.findings[0].place.path], [false, 1, 1, 'simulation.joints[0]']);
    ok(studio.document === document && studio.trace === before);
    deepEqual([studio.tick, studio.revision, studio.canUndo, studio.pose('ball')], [90, 0, false, pose]);
    const changed = await studio.commit([{kind: 'setTransform', id: 'ball', position: [-4, 2.2, 0]}]);
    equal(changed.parted.id, 'ball');
    deepEqual([studio.canUndo, studio.canRedo], [true, false]);
    const back = await studio.undo();
    deepEqual([back.parted.id, studio.tick, studio.canUndo, studio.canRedo, studio.pose('ball')], ['ball', 90, false, true, pose]);
    ok(JSON.stringify(studio.trace) === JSON.stringify(before), 'the run is the first one again');
    await studio.redo();
    deepEqual(studio.trace.length, COMPARED);
    same(studio, (await apart(studio.document, 90)).states);
    // The walker goes, and the commands that named it go with it.
    const gone = await studio.commit([{kind: 'removeEntity', id: 'walker'}]);
    deepEqual([gone.ok, gone.parted.tick, gone.parted.id, studio.pose('walker')], [true, 1, 'walker', undefined]);
    same(studio, (await apart(studio.document, 90, () => [])).states);
  } finally { studio.dispose(); }
});

test('what is asked at once is done in turn, and nothing after the studio is closed', async () => {
  const studio = await createStudio(yard, {commands: pace});
  const at = height => studio.commit([{kind: 'setTransform', id: 'ball', position: [-4, height, 0]}]);
  const all = await Promise.all([at(2), studio.seek(40), at(2.1), studio.undo(), studio.seek(12), at(2.3)]);
  deepEqual([all[0].revision, all[1], all[2].revision, all[4]], [1, 40, 2, 12]);
  deepEqual(studio.document.scene.nodes.find(({id}) => id === 'ball').position, [-4, 2.3, 0]);
  equal(studio.tick, 12);
  same(studio, (await apart(studio.document, 12)).states);
  studio.dispose();
  await rejects(() => at(2), /closed/);
});

test('the page says the same things in both languages', () => {
  const keys = (value, path = '') => Object.entries(value).flatMap(([key, inner]) => typeof inner === 'object' ? keys(inner, path + key + '.') : [path + key]);
  const en = words('en-GB'), fr = words('fr-FR');
  ok(en !== fr && words('fr') === fr && words(undefined) === en && words('de') === en);
  deepEqual(keys(fr), keys(en));
  for (const said of [en, fr]) {
    ok(said.parts(3, 'ball', 'speed', 'x', '1', '2').includes('3') && said.contactsAt(1, 9) !== said.contactsAt(2, 9));
    ok(said.culprit(2, [4], 'x').includes('2') && said.culprit(2, [4], 'x').includes('4') && said.culprit(null).length > 10);
  }
});
