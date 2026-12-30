// Wave vectors in local XZ, amplitude in metres, phase in radians.
// Keep the dominant wavelength and the sum of squared amplitudes when
// spreading the wind energy over a bank of shorter, crossing crests.
// Same ordering and seed channels as crates/optics/src/authored.rs.
import {rand} from './scene-effects-sim.js';
import {packetBend} from './ocean.js';

// The three corners, their visible slopes and the spray launch all
// use the same deformation. The curve is stationary in the frame used
// for backtracing bubble history, including on an accelerated sea.
export const seaCurveGLSL = /* glsl */`
uniform bool uSeaPackets;
uniform vec4 uSeaParcel;
float curvePhase(vec4 curve, vec2 p, inout vec2 gradient) {
  float r = 2. * fract(dot(curve.xy, p) + curve.z) - 1.;
  float t = 2. * abs(r) - 1.;
  gradient += (6. * ${packetBend} * sign(r) * (1. - t * t)) * curve.xy;
  return ${packetBend} * t * (1.5 - .5 * t * t) - curve.w;
}
`;

const modes = [
  [.861, -.29, 9.4], [1.047, .67, 8.7], [1.217, .16, 7.9], [1.413, -.77, 7],
  [1.673, .98, 6.1], [1.946, -.14, 5.25], [2.391, -1.12, 4.3], [3.071, .34, 3.8],
];
const tau = 2 * Math.PI;
const energy = 1 + .35 ** 2 + (.4 / 3) ** 2;
const gain = Math.sqrt(energy / modes.reduce((sum, [, , a]) => sum + a * a, 0));

export function wavesOf({seed = 0, waveLength = 4, waveHeight = .2, windDirection = 0, size = [20, 20], segments = 64}) {
  const wind = windDirection * Math.PI / 180;
  // Only add this band where the mesh resolves its shortest wave.
  // Never base the mix on distance to the eye, zoom or frame rate.
  const samples = segments * waveLength * (1.217 / 3.071) / Math.max(...size);
  if (samples <= 2 || waveHeight === 0) {
    return [0, 1, 2].map(i => {
      const a = wind + (rand(seed, i, 1) - .5) * 1.2, k = tau / (waveLength * (1 - .28 * i));
      return [Math.cos(a) * k, Math.sin(a) * k, waveHeight * (1 - .3 * i) / (1 + i), rand(seed, i, 2) * Math.PI * 2];
    });
  }
  const u = Math.min(1, (samples - 2) / 3), mix = u * u * (3 - 2 * u);
  const weights = modes.map(([, , weight], i) => (i < 3 ? (1 - .3 * i) / (1 + i) : 0) * (1 - mix) + weight * gain * mix);
  const scale = waveHeight * Math.sqrt(energy / weights.reduce((sum, w) => sum + w * w, 0));
  return modes.map(([frequency, offset], i) => {
    const spread = (rand(seed, i, 1) - .5) * 1.2;
    const angle = wind + spread * (1 - .8 * mix) + offset * mix;
    const ratio = i < 3 ? 1 / (1 - .28 * i) : frequency / 1.217;
    const k = tau / waveLength * (ratio * (1 - mix) + frequency / 1.217 * mix);
    return [Math.cos(angle) * k, Math.sin(angle) * k, weights[i] * scale, rand(seed, i, 2) * tau];
  });
}

export const frequencyOf = ([x, z], speed = 1) => speed * Math.sqrt(9.81 * Math.hypot(x, z));
export const turnsOf = (waves, t, speed = 1) => waves.map(w => (w[3] + t * frequencyOf(w, speed)) % tau);

// Match PlaneGeometry.rotateX(-PI/2) and the two triangles of Sea::meets.
// A crest between grid points is not a contact with the displayed mesh.
export function sampleWater(waves, rates, width, length, n, x, z, flow) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > width / 2 || Math.abs(z) > length / 2) return null;
  const stepX = width / n, stepZ = length / n;
  const u = Math.min(n, (x + width / 2) / stepX), v = Math.min(n, (z + length / 2) / stepZ);
  const i = Math.min(n - 1, Math.floor(u)), j = Math.min(n - 1, Math.floor(v));
  const a = u - i, b = v - j;
  let height = 0, verticalVelocity = 0, nx = 0, ny = 0, nz = 0;
  const east = flow?.currentX ?? 0, south = flow?.currentZ ?? 0;
  let currentX = east, currentZ = south, driftX = east, driftZ = south;
  function corner(ix, iz, weight) {
    if (weight === 0) return;
    const px = ix * stepX - width / 2, pz = iz * stepZ - length / 2;
    if (flow?.surf) {
      // The exact same three displaced vertices support the body and
      // the depth pass. The sampling footprint never depends on the eye.
      const s = flow.surf.vertex(ix, iz, px, pz, flow.time);
      height += weight * s.wave;
      verticalVelocity += weight * s.vertical;
      currentX += weight * (s.currentX - east);
      currentZ += weight * (s.currentZ - south);
      driftX += weight * (s.driftX - east);
      driftZ += weight * (s.driftZ - south);
      const n = weight / Math.hypot(s.slopeX, 1, s.slopeZ);
      nx -= n * s.slopeX; ny += n; nz -= n * s.slopeZ;
      return;
    }
    let dx = 0, dz = 0;
    for (let k = 0; k < waves.length; k++) {
      const w = waves[k];
      let turn = w.x * px + w.y * pz + w.w, gx = w.x, gz = w.y;
      let rate = rates[k] - east * w.x - south * w.y;
      if (flow?.curves) {
        const c = flow.curves[k], q = flow.parcel;
        const u = c.x * (px - q.x) + c.y * (pz - q.y) + c.z;
        const r = 2 * (u - Math.floor(u)) - 1, t = 2 * Math.abs(r) - 1;
        const d = 6 * packetBend * Math.sign(r) * (1 - t * t);
        turn += packetBend * t * (1.5 - .5 * t * t) - c.w;
        gx += d * c.x;
        gz += d * c.y;
        rate -= d * (q.z * c.x + q.w * c.y);
      }
      const slope = w.z * Math.cos(turn);
      const h = weight * w.z * Math.sin(turn);
      height += h;
      // The mesh uses +omega*t. Crests carry parcels against k.
      // Doppler shift changes the height at a fixed probe, never the
      // intrinsic angular frequency of the orbit around the mean flow.
      const speed = h * rates[k] / Math.hypot(w.x, w.y);
      currentX -= speed * gx;
      currentZ -= speed * gz;
      verticalVelocity += weight * rate * slope;
      dx += gx * slope; dz += gz * slope;
    }
    const s = weight / Math.hypot(dx, 1, dz);
    nx -= dx * s; ny += s; nz -= dz * s;
  }
  if (a + b <= 1) corner(i, j, 1 - a - b);
  else corner(i + 1, j + 1, a + b - 1);
  corner(i + 1, j, Math.min(a, 1 - b));
  corner(i, j + 1, Math.min(b, 1 - a));
  // A finite time can still overflow when multiplied by a wave's frequency.
  if (!Number.isFinite(height)) return null;
  const s = Math.hypot(nx, ny, nz);
  const layers = flow?.surf?.breakers?.column(x, z, flow.time, height);
  return {height, verticalVelocity, currentX, currentZ, driftX, driftZ, normal: [nx / s, ny / s, nz / s],
    ...(layers && {layers})};
}
