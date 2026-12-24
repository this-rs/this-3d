// The figure under one's hand: a press on any of its four copies is a stroke on the asset, that the workshop makes while the
// world goes on.
import {Matrix3, Raycaster, Vector2, Vector3} from 'three';
import {LEVELS, STROKES} from './figure.mjs';
import {catalogue, openStage, openWorkshop} from './stage.mjs';

/** Where on the figure, as its file has it, a place that was pressed is, and which way there a way of the world is. */
function rigid({root, point}) {
  const back = root.matrixWorld.clone().invert(), turned = new Matrix3().setFromMatrix4(back);
  return {place: point.clone().applyMatrix4(back), way: v => v.clone().applyMatrix3(turned)};
}
/** `workshop` says where another one is, `make` what makes a catalogue of its files, `stage` what else the scene is, and `touch` where on a figure that moves a place is. */
export async function play(canvas, form, {status, facts, edit, workshop, make = catalogue, stage: scene, levels: cuts = [LEVELS.far, LEVELS.medium], shown = 1, touch = rigid}) {
  const shop = openWorkshop(edit, workshop), {brush, radius, strength, undo, redo, horns} = form.elements, say = text => { status.textContent = text; };
  const first = await shop.ask('start'), stage = await openStage(canvas, await make({figure: first.parts}), scene), {view} = stage, ray = new Raycaster(), names = ['hero', 'left', 'right', 'falling'];
  stage.run();
  const tell = (row, more = {}) => { facts.replaceChildren(...Object.entries({Triangles: `${row.triangles.toLocaleString('en')} on each of four nodes, in one asset of ${Math.round(row.parts[0].bytes.byteLength / 1000)} kB`, Revision: row.parts[0].sha256.slice(0, 16), ...more}).flatMap(([name, value]) => [Object.assign(document.createElement('dt'), {textContent: name}), Object.assign(document.createElement('dd'), {textContent: value})])); };
  tell(first);
  const {levels} = await shop.ask('open', {name: 'figure', levels: cuts});
  let made = 0, undone = 0, busy = false;
  /** Asks the workshop for something, then shows the figure as it is after that. */
  async function work(what, act, told = {}) {
    if (busy) return;
    busy = true; undo.disabled = redo.disabled = horns.disabled = true; say(what + '…');
    const since = performance.now(), before = stage.world.tick;
    try {
      await shop.ask(act, {name: 'figure', ...told});
      const cooked = await shop.ask('cook', {name: 'figure', level: shown});
      await stage.publish(await make({figure: cooked.parts}));
      if (act === 'stroke') { made += told.strokes.length; undone = 0; } else { const by = act === 'undo' ? -1 : 1; made += by; undone -= by; }
      say(`${what}: ${Math.round(performance.now() - since)} ms, and ${stage.world.tick - before} ticks of the world meanwhile.`);
      tell(cooked, {Strokes: String(made)});
    } catch (error) { say(error.message); } finally { busy = false; undo.disabled = !made; redo.disabled = !undone; horns.disabled = made > 0; }
  }
  const at = event => { const box = canvas.getBoundingClientRect(); return new Vector2(2 * (event.clientX - box.left) / box.width - 1, 1 - 2 * (event.clientY - box.top) / box.height); };
  let held = null;
  canvas.addEventListener('pointerdown', event => {
    ray.setFromCamera(at(event), view.camera);
    const [hit] = names.map(name => view.assets.get(name).root).flatMap(root => ray.intersectObject(root, true).map(found => ({...found, root}))).sort((a, b) => a.distance - b.distance);
    if (!hit) return;
    held = {...hit, ...touch(hit)}; canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointerup', event => {
    if (!held) return;
    const {point, place, way, distance} = held, wide = Number(radius.value), force = Number(strength.value), center = place.toArray(); held = null;
    const strokes = {inflate: {brush: 'inflate', strength: .1 * force * wide / .12}, carve: {brush: 'inflate', strength: -.1 * force * wide / .12}, crease: {brush: 'crease', strength: -.06 * force * wide / .12}, smooth: {brush: 'smooth', strength: force, iterations: 3}, grab: {brush: 'grab'}};
    const stroke = {op: 'sculpt', center, radius: wide, ...strokes[brush.value]};
    if (brush.value === 'grab') {
      // As far as the hand went, in the plane that faces the eye there; and straight out if it did not.
      ray.setFromCamera(at(event), view.camera);
      const ahead = view.camera.getWorldDirection(new Vector3()), depth = point.clone().sub(ray.ray.origin).dot(ahead) / ray.ray.direction.dot(ahead);
      const pull = way(ray.ray.at(depth, new Vector3()).sub(point));
      if (pull.length() < .01) pull.copy(place).normalize().multiplyScalar(.15 * force * Math.min(1, distance));
      stroke.direction = pull.clampLength(0, .5).toArray();
    }
    work('A stroke', 'stroke', {strokes: [stroke]});
  });
  canvas.addEventListener('pointercancel', () => { held = null; });
  undo.addEventListener('click', () => work('Undone', 'undo')); redo.addEventListener('click', () => work('Made again', 'redo'));
  horns.addEventListener('click', async () => { for (let k = 0; k < STROKES.length && (k === 0 || made === k); k += 6) await work(`Strokes ${k + 1} to ${Math.min(k + 6, STROKES.length)} of ${STROKES.length}`, 'stroke', {strokes: STROKES.slice(k, k + 6)}); });
  addEventListener('pagehide', () => { stage.dispose(); shop.close(); }, {once: true});
  say(`Press on a figure to make a stroke. In the workshop it has ${levels.map(({triangles}) => triangles.toLocaleString('en')).join(' and ')} triangles, by level.`);
  return {stage, shop};
}
