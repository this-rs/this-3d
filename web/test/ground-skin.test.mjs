// The surface of a layer as numbers: a solid with its sides, as large as what it draws, cut where nothing lies.
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createGroundSkin} from '@this-rs/3d/ground-skin';

const near = (value, expected, most, what) => ok(Math.abs(value - expected) <= most, `${what}: ${value} instead of ${expected}`);
/** The volume between a skin and the ground at `floor`, by the triangles that look up or down; and how its edges are shared. */
function measure({positions: p, indices}, floor = 0) {
  let volume = 0; const edges = new Map(), at = v => [p[3 * v], p[3 * v + 1], p[3 * v + 2]], key = v => at(v).map(x => x.toFixed(5)).join(' ');
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map(k => at(indices[t + k])), across = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]); volume += across / 2 * ((a[1] + b[1] + c[1]) / 3 - floor);
    for (let k = 0; k < 3; k++) { const [q, r] = [key(indices[t + k]), key(indices[t + (k + 1) % 3])], back = edges.get(r + '|' + q) ?? 0; if (back > 0) edges.set(r + '|' + q, back - 1); else edges.set(q + '|' + r, (edges.get(q + '|' + r) ?? 0) + 1); }
  }
  return {volume, open: [...edges].filter(([, count]) => count > 0).map(([edge]) => edge)};
}
const nx = 9, nz = 6, dx = .1, dz = .15, plane = (i, k) => .5 + .3 * (i + .5) * dx - .2 * (k + .5) * dz, all = make => Array.from({length: nx * nz}, (_, c) => make(c % nx, Math.floor(c / nx)));

test('a skin has the volume of what it draws, and is closed but for the bed', () => {
  const skin = createGroundSkin({nx, nz, dx, dz, origin: [2, 1, -3]}), depth = all(plane), whole = depth.reduce((sum, h) => sum + h, 0) * dx * dz;
  equal(skin.update(depth), true); const {volume, open} = measure(skin, 1); near(volume, whole, 1e-6, 'volume');
  equal(open.length, 2 * (nx + 1 + nz + 1), 'the edge of the bed, and no other'); for (const edge of open) for (const point of edge.split('|')) equal(point.split(' ')[1], '1.00000');
  equal(skin.update(depth), false, 'the same triangles'); const {indices} = skin; equal(skin.update(depth.map(h => 2 * h)), false); equal(skin.indices, indices, 'and the same array');
});

test('its points are where the cells are, and look the way the ground leans', () => {
  const skin = createGroundSkin({nx, nz, dx, dz, sides: false}), depth = all(plane), wide = nx + 2; skin.update(depth);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const v = 3 * ((k + 1) * wide + i + 1), size = Math.hypot(.3, 1, .2);
    near(skin.positions[v], (i + .5) * dx, 1e-6, 'x'); near(skin.positions[v + 1], depth[k * nx + i], 1e-6, 'height'); near(skin.positions[v + 2], (k + .5) * dz, 1e-6, 'z');
    near(skin.normals[v], -.3 / size, 1e-5, 'lean along x'); near(skin.normals[v + 1], 1 / size, 1e-5, 'up'); near(skin.normals[v + 2], .2 / size, 1e-5, 'lean along z');
  }
  equal(skin.positions[0], 0); near(skin.positions[3 * (wide - 1)], nx * dx, 1e-6, 'to the wall'); equal(skin.vertices, wide * (nz + 2));
  for (let v = 0; v < skin.vertices; v++) near(Math.hypot(skin.normals[3 * v], skin.normals[3 * v + 1], skin.normals[3 * v + 2]), 1, 1e-6, 'a way out');
});

test('where nothing lies on the bed nothing is drawn, and it is drawn again when something does', () => {
  const bedElevation = all((i, k) => .1 * i + .05 * k), skin = createGroundSkin({nx, nz, dx, dz, bedElevation}), heap = all((i, k) => i > 2 && i < 6 && k > 1 && k < 4 ? .2 : 0);
  skin.update(all(() => .1)); const full = skin.indices.length; equal(skin.update(heap), true); ok(skin.indices.length < full / 2 && skin.indices.length > 0);
  equal(measure(skin).open.every(edge => edge.split('|').every(point => { const [x, y, z] = point.split(' ').map(Number); return Math.abs(y - (.1 * (x / dx - .5) + .05 * (z / dz - .5))) < 1e-4; })), true, 'it ends on the bed');
  equal(skin.update(all(() => 0)), true); equal(skin.indices.length, 0); equal(skin.update(all(() => .1)), true); equal(skin.indices.length, full);
  const again = createGroundSkin({nx, nz, dx, dz, bedElevation}); again.update(all(() => .1)); deepEqual(again.indices, skin.indices); deepEqual(again.positions, skin.positions);
});

test('what cannot be drawn is refused by name', () => {
  const good = {nx, nz, dx, dz};
  for (const [bad, said] of [[{nx: 0}, /grid/], [{dx: NaN}, /grid/], [{nx: 5000}, /grid/], [{bedElevation: [1]}, /bedElevation/], [{origin: [0, 0]}, /origin/], [{sides: 1}, /sides/], [{colour: 'sand'}, /options/]]) throws(() => createGroundSkin({...good, ...bad}), said);
  const skin = createGroundSkin(good); for (const bad of [[1, 2], null, all(() => -1), all(() => NaN)]) throws(() => skin.update(bad), /depth/);
});
