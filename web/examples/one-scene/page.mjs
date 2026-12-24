// The scene on a page: its world runs by the frames of the browser, and each way that a page has of drawing it shows the same
// ticks, when it is let be, when it is asked too much, and once its context, its assets and its world itself were lost and given
// back. Nothing is judged here (`web/scripts/one-scene-browser.mjs`).
import {engineMotion} from '@this-rs/3d';
import {mountGpuOptics} from '@this-rs/3d/optics/gpu';
import {mountSceneV2, prepareSceneAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';
import {loadCorpus} from '../load-budget/corpus.mjs';
import {approve, frameOf, open, raysOf, readBack, step, write} from './run.mjs';
import {MOMENTS, posed} from './scene.mjs';

const nextFrame = () => new Promise(requestAnimationFrame);
/** Three bytes for each pixel, from the top left. */
function read(gl, width, height) {
  const raw = new Uint8Array(4 * width * height), out = new Array(3 * width * height);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) out[3 * (y * width + x) + c] = raw[4 * ((height - 1 - y) * width + x) + c];
  return out;
}
/** The document mounted once, by the materials of Three or by the law of rays; its nodes are put where the world has them. */
function mounted(canvas, {world: source}, prepared, light, [width, height]) {
  const view = mountSceneV2(canvas, source.scene, {assets: prepared, ...(light ? {light} : {})}), own = [...source.simulation.bodies, ...source.simulation.actors].map(({id}) => id);
  view.resize(width, height, 1);
  return {
    draw(world) {
      for (const id of own) {
        const pose = world.pose(id), object = view.objects.get(id);
        object.visible = !!pose;
        if (pose) { object.position.fromArray(pose.position); object.quaternion.fromArray(pose.rotation); }
      }
      view.render(0);
    },
    read: () => read(canvas.getContext('webgl2'), width, height), dispose: () => view.dispose(),
  };
}
/** The document written again as it stands, by the view that has no Three. */
function written(canvas, {world: source}, prepared, [width, height]) {
  const view = mountGpuOptics(canvas), poses = world => source.scene.nodes.filter(({parent}) => parent === undefined).map(({id}) => world.pose(id));
  return {
    // It says that it cannot draw while it has no context, and draws again once it has one.
    draw(world) { if (!canvas.getContext('webgl2').isContextLost()) view.render(posed(source, poses(world)), width, height, {samples: 1, time: 0, reset: true, assets: prepared}); },
    read() { const seen = view.readPixels(); return Array.from({length: 3 * width * height}, (_, k) => seen[4 * (k / 3 | 0) + k % 3]); }, dispose: () => view.dispose(),
  };
}
export const WAYS = {screen: (...told) => mounted(...told.slice(0, 3), undefined, told[3]), traced: (...told) => mounted(...told.slice(0, 3), 'traced', told[3]), view: written};

/** Loses the context of a canvas for real, and gives it back once `meanwhile` is done. */
async function lose(canvas, meanwhile) {
  const gl = canvas.getContext('webgl2'), extension = gl.getExtension('WEBGL_lose_context'), event = name => new Promise(done => canvas.addEventListener(name, done, {once: true})), lost = event('webglcontextlost');
  extension.loseContext(); await lost;
  const gone = gl.isContextLost(), back = event('webglcontextrestored');
  // A browser gives none back while it is still telling of the loss.
  await meanwhile(); await new Promise(done => setTimeout(done, 50));
  extension.restoreContext(); await back;
  return gone && !gl.isContextLost();
}

/**
 * Runs the fixture by the frames of the page, drawn one `way`, and gives a frame for each tick, the rays, what was refused, and
 * the pictures of `MOMENTS`. `stall`: how many milliseconds more than it has each frame is asked; `crowd`: how many worlds of
 * a hundred bodies tick beside it. `lose`: at the first of these ticks the context, for some ticks; at the second the view, the
 * assets and the world, which comes back from its checkpoint written as text.
 */
export async function run(canvas, fixture, bytes, {way = 'screen', size = [48, 36], stall = 0, crowd = 0, lose: ticks = []} = {}) {
  let catalogue = await approve(bytes), prepared = await prepareSceneAssets(catalogue), world = await open(fixture, catalogue), view = WAYS[way](canvas, fixture, prepared, size), last = null, pending = 0;
  const beside = await Promise.all(Array.from({length: crowd}, (_, k) => createWorld(loadCorpus(4, 1 + k), {journalLimit: 0}))), frames = [], refusals = [], rays = raysOf(world, fixture), pictures = {}, handed = {frames: 0, most: 0}, lost = {};
  function tick(untouched) {
    const {receipt, refused} = step(world, fixture, {untouched});
    if (refused) refusals.push(refused);
    frames.push(frameOf(world, fixture.world.scene.nodes, receipt, refused)); rays.push(...raysOf(world, fixture));
    for (const other of beside) other.step();
  }
  try {
    while (world.tick < fixture.ticks) {
      const now = await nextFrame(), {steps, remainder} = engineMotion.fixedFrame(pending, last === null ? 0 : (now - last) / 1000);
      last = now; pending = remainder; handed.frames++; handed.most = Math.max(handed.most, steps);
      for (let k = 0; k < steps && world.tick < fixture.ticks; k++) {
        tick(() => JSON.stringify([world.tick, world.checkpoint()]));
        if (MOMENTS.includes(world.tick)) { view.draw(world); pictures[world.tick] = view.read(); }
        if (world.tick === ticks[0]) lost.context = await lose(canvas, async () => { for (let more = 0; more < 6; more++) { tick(); view.draw(world); } });
        if (world.tick === ticks[1]) {
          const saved = write(world.checkpoint());
          view.dispose(); world.dispose(); catalogue = prepared = world = view = null;
          // Without its bytes the scene is not opened at all.
          lost.refused = await open(fixture, undefined).then(() => null, error => error.message);
          catalogue = await approve(bytes); prepared = await prepareSceneAssets(catalogue);
          world = await open(fixture, catalogue, readBack(saved));
          view = WAYS[way](canvas, fixture, prepared, size);
        }
      }
      view.draw(world);
      for (const until = performance.now() + stall; performance.now() < until;);
    }
    return {frames, rays, refusals, pictures, handed, lost};
  } finally { view?.dispose(); world?.dispose(); for (const other of beside) other.dispose(); }
}
