// oracle: a clear box alone under a sky, followed in double precision
import {readFileSync} from 'node:fs';
import {Euler, Matrix4, Quaternion, Vector3, PerspectiveCamera} from 'three';
import {skyLight, skyOf} from './src/sky.js';
import {toneCurve} from './src/tone-curve.js';
const read = n => JSON.parse(readFileSync('../crates/optics/tests/fixtures/' + n, 'utf8')), scenes = read('same-picture-scenes.json');
const frame = scenes.frames.find(f => f.name === (process.argv[2] ?? 'clear-block')), {scene} = frame, W = scenes.width, H = scenes.height;
const cam = scene.camera, camera = new PerspectiveCamera(cam.fov, W / H, cam.near, cam.far); camera.position.set(...cam.position); camera.lookAt(...cam.target); camera.updateMatrixWorld(); camera.updateProjectionMatrix();
const node = scene.nodes[0], m = scene.materials[0], half = [node.primitive.width / 2, node.primitive.height / 2, node.primitive.depth / 2], D = Math.PI / 180;
const turn = new Matrix4().makeRotationFromEuler(new Euler(...node.rotation.map(a => a * D), 'XYZ')), axes = [0, 1, 2].map(k => new Vector3().setFromMatrixColumn(turn, k));
const sky = skyOf(scene.environment.sky), lit = 1;
const absorbs = (m.attenuationColor ?? [1, 1, 1]).map(c => -Math.log(c) / (m.attenuationDistance ?? 1));
function faces(p, d, inside) { // nearest exit, or entry
  let best = null, near = -Infinity, nearN = null;
  for (let k = 0; k < 3; k++) { const a = axes[k], q = p.dot(a), v = d.dot(a); if (Math.abs(v) < 1e-12) { if (Math.abs(q) > half[k] && !inside) return null; continue; } const s = v > 0 ? 1 : -1, tOut = (s * half[k] - q) / v, tIn = (-s * half[k] - q) / v; if (!best || tOut < best.t) best = {t: tOut, n: a.clone().multiplyScalar(s)}; if (tIn > near) { near = tIn; nearN = a.clone().multiplyScalar(-s); } }
  return inside ? best : near < best.t && near > 0 ? {t: near, n: nearN} : null;
}
function split(d, n, from, to) { // n against d
  const c = -d.dot(n), r = from / to, left = 1 - r * r * (1 - c * c); if (left <= 0) return {kept: 1};
  const t = Math.sqrt(left), s = (from * c - to * t) / (from * c + to * t), p = (to * c - from * t) / (to * c + from * t);
  return {kept: .5 * (s * s + p * p), bent: d.clone().multiplyScalar(r).addScaledVector(n, r * c - t).normalize()};
}
export function trace(x, y, legs, disc = 0, log = false) {
  const d = new Vector3((x + .5) / W * 2 - 1, 1 - (y + .5) / H * 2, .5).unproject(camera).sub(camera.position).normalize(), p = camera.position.clone(), hit = faces(p, d, false);
  if (!hit) return skyLight(sky, d.toArray());
  const f = split(d, hit.n, 1, m.ior), sum = skyLight(sky, d.clone().reflect(hit.n).toArray(), disc).map(v => v * f.kept), here = p.addScaledVector(d, hit.t);
  let along = f.bent, left = [0, 1, 2].map(c => (1 - f.kept) * m.baseColor[c]);
  if (log) console.log('enter', hit.n.toArray().map(v => v.toFixed(2)).join(), 'kept', f.kept.toFixed(3));
  for (let k = 0; k < legs; k++) {
    const out = faces(here, along, true), g = split(along, out.n.clone().negate(), m.ior, 1); here.addScaledVector(along, out.t);
    left = left.map((v, c) => v * Math.exp(-absorbs[c] * out.t));
    const light = g.kept < 1 ? skyLight(sky, g.bent.toArray()) : [0, 0, 0];
    if (log) console.log(' leg', k, 'far', out.t.toFixed(3), 'face', out.n.toArray().map(v => v.toFixed(2)).join(), 'kept', g.kept.toFixed(3), 'left', left[0].toFixed(4), 'light', light.map(v => v.toFixed(3)).join());
    for (let c = 0; c < 3; c++) { sum[c] += left[c] * (1 - g.kept) * light[c]; left[c] *= g.kept; }
    along = along.clone().reflect(out.n);
  }
  return sum;
}
const show = c => toneCurve(scene.environment, c).map(v => { v = Math.min(1, Math.max(0, v)); return (255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)).toFixed(1); }).join(' ');
for (const at of process.argv.slice(3)) { const [x, y] = at.split(',').map(Number); console.log(at, '5 legs', show(trace(x, y, 5)), '| 6', show(trace(x, y, 6)), '| 12', show(trace(x, y, 12)), '| 40', show(trace(x, y, 40))); trace(x, y, 12, 0, true); }
