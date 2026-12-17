import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createOpticsRenderer} from '@this-rs/3d/optics';

const bytes = await readFile(new URL('../build/optics.wasm', import.meta.url));
const fresh = async t => {
  const renderer = await createOpticsRenderer(bytes);
  t.after(() => renderer.dispose());
  return renderer;
};
// A unit square in the XY plane with a square hole: its box is full, it is not.
const frame = () => {
  const ring = [[-1,-1],[1,-1],[1,1],[-1,1]], positions = [], indices = [];
  for (const s of [1, .5]) for (const [x,y] of ring) positions.push(x*s, y*s, 0);
  for (let i = 0; i < 4; i++) {
    const j = (i+1)%4;
    indices.push(i, j, 4+j, i, 4+j, 4+i);
  }
  return {positions, indices};
};
const scene = mesh => ({
  version:'2', camera:{position:[0,0,6],target:[0,0,0],fov:40},
  nodes:[{id:'frame',mesh}],
});

test('the WASM tracer draws the triangles of a mesh node, not its bounding box', async t => {
  const renderer = await fresh(t);
  const n = 65, middle = (n*n-1)/2;
  renderer.render(scene(frame()), n, n);
  const {ids, depth} = renderer.guides();
  equal(ids[middle], 0, 'the hole shows the background');
  equal(ids[middle+11], 1, 'the rim is hit');
  ok(Math.abs(depth[middle+11]-6) < 1e-4);
  equal(ids[middle+20], 0, 'past the rim');
  deepEqual(renderer.unrendered(), []);
  // Clockwise triangles face away from this camera.
  renderer.render(scene({...frame(), winding:'cw'}), n, n);
  equal(renderer.guides().ids[middle+11], 0);
});

test('a mesh without area is refused with the reason, and a zero-area triangle is reported', async t => {
  const renderer = await fresh(t);
  throws(() => renderer.unrendered(), /Render an optics frame/);
  const flat = {positions:[0,0,0, 1,0,0, 2,0,0], indices:[0,1,2]};
  throws(() => renderer.render(scene(flat), 8, 8), /no triangle with a nonzero area/);
  const mixed = frame();
  mixed.indices.push(0, 1, 1);
  renderer.render(scene(mixed), 8, 8);
  deepEqual(renderer.unrendered(), ['nodes.frame.mesh: 1 triangles without area left out']);
});

test('fields the tracer does not draw are listed for the host', async t => {
  const renderer = await fresh(t);
  const source = scene(frame());
  source.environment = {fog:{mode:'exp',density:.1}};
  source.post = {bloom:{strength:1}};
  source.lights = [{kind:'spot',direction:[0,0,-1],position:[0,0,4]},{kind:'hemisphere'}];
  renderer.render(source, 8, 8);
  deepEqual(renderer.unrendered(), [
    'environment.fog: accepted by the format, not rendered by this path',
    'post.bloom: accepted by the format, not rendered by this path',
  ]);
});
