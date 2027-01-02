// Wave vectors in local XZ, amplitude in metres, phase in radians.
// Keep the dominant wavelength and the sum of squared amplitudes when
// spreading the wind energy over a bank of shorter, crossing crests.
// Same ordering and seed channels as crates/optics/src/authored.rs.
import {rand} from './scene-effects-sim.js';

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
export function sampleWater(waves, rates, width, length, n, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > width / 2 || Math.abs(z) > length / 2) return null;
  const stepX = width / n, stepZ = length / n;
  const u = Math.min(n, (x + width / 2) / stepX), v = Math.min(n, (z + length / 2) / stepZ);
  const i = Math.min(n - 1, Math.floor(u)), j = Math.min(n - 1, Math.floor(v));
  const a = u - i, b = v - j;
  let height = 0, verticalVelocity = 0, nx = 0, ny = 0, nz = 0;
  function corner(ix, iz, weight) {
    if (weight === 0) return;
    const px = ix * stepX - width / 2, pz = iz * stepZ - length / 2;
    let dx = 0, dz = 0;
    for (let k = 0; k < waves.length; k++) {
      const w = waves[k], turn = w.x * px + w.y * pz + w.w, slope = w.z * Math.cos(turn);
      height += weight * w.z * Math.sin(turn);
      verticalVelocity += weight * rates[k] * slope;
      dx += w.x * slope; dz += w.y * slope;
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
  return {height, verticalVelocity, normal: [nx / s, ny / s, nz / s]};
}
