import {cookStaticMeshGlb} from '../authoring/mesh-asset.js';

/** A closed ball in relief, the size of a head, of `n` sides by `m`, as a GLB: the same surface whatever they are, more or less well followed. */
export function relief(n, m) {
  const positions = [], faces = [], far = (up, turn) => .2 * (1 + .12 * Math.sin(5 * turn) * Math.sin(up) ** 3 + .05 * Math.sin(17 * up) * Math.cos(9 * turn) * Math.sin(up)), at = (j, i) => 1 + (j - 1) * n + i % n;
  const point = (j, i) => { const [up, turn] = [Math.PI * j / m, 2 * Math.PI * i / n], r = far(up, turn); return [r * Math.sin(up) * Math.sin(turn), r * Math.cos(up), r * Math.sin(up) * Math.cos(turn)]; };
  positions.push(point(0, 0)); for (let j = 1; j < m; j++) for (let i = 0; i < n; i++) positions.push(point(j, i)); positions.push(point(m, 0));
  for (let i = 0; i < n; i++) { faces.push([0, at(1, i), at(1, i + 1)]); for (let j = 1; j < m - 1; j++) faces.push([at(j, i), at(j + 1, i), at(j + 1, i + 1)], [at(j, i), at(j + 1, i + 1), at(j, i + 1)]); faces.push([at(m - 1, i), positions.length - 1, at(m - 1, i + 1)]); }
  return cookStaticMeshGlb({positions, faces: faces.map(vertices => ({vertices}))});
}
