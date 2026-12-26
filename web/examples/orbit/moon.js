import * as THREE from 'three';

const H = 768, W = H * 2, STEP = Math.PI / H, TAU = Math.PI * 2;
const clip = x => Math.max(0, Math.min(1, x));
const smooth = x => x * x * (3 - 2 * x);
const mix = (a, b, t) => a + (b - a) * t;

// Noise in object coordinates avoids both a date line and stretched polar terrain.
function makeNoise(random) {
  const values = new Float32Array(64 ** 3);
  for (let i = 0; i < values.length; i++) values[i] = random() * 2 - 1;
  return function noiseRow(out, cx, sx, cy, sy, frequency) {
    const y = sy * frequency, j = Math.floor(y);
    const v = smooth(y - j);
    const c = (j & 63) << 6, d = ((j + 1) & 63) << 6;
    for (let i = 0; i < W; i++) {
      const x = cx[i] * cy * frequency, z = sx[i] * cy * frequency;
      const ix = Math.floor(x), iz = Math.floor(z);
      const u = smooth(x - ix), w = smooth(z - iz);
      const a = ix & 63, b = (ix + 1) & 63;
      const e = (iz & 63) << 12, f = ((iz + 1) & 63) << 12;
      out[i] = mix(
        mix(mix(values[e+c+a], values[e+c+b], u), mix(values[e+d+a], values[e+d+b], u), v),
        mix(mix(values[f+c+a], values[f+c+b], u), mix(values[f+d+a], values[f+d+b], u), v), w);
    }
  };
}

// cos(5q) + sin(9q) + 0.45 sin(17q), where q is the polar angle plus
// a rotation fixed per crater. Repeated angle doubling avoids evaluating
// atan2 and three trigonometric functions at each affected texel.
function rimHarmonics(east, north, cSeed, sSeed) {
  if (east === 0 && north === 0) east = 1;
  const inverse = 1 / Math.sqrt(east * east + north * north);
  const x = (east * cSeed - north * sSeed) * inverse;
  const y = (east * sSeed + north * cSeed) * inverse;
  const c2 = x * x - y * y, s2 = 2 * x * y;
  const c4 = c2 * c2 - s2 * s2, s4 = 2 * c2 * s2;
  const c8 = c4 * c4 - s4 * s4, s8 = 2 * c4 * s4;
  const c16 = c8 * c8 - s8 * s8, s16 = 2 * c8 * s8;
  const c5 = c4 * x - s4 * y, s9 = s8 * x + c8 * y, s17 = s16 * x + c16 * y;
  return c5 + s9 + 0.45 * s17;
}

// R stores diffuse reflectance. GBA encodes the signed object-space normal
// mapped to [0,1]. Sample with atan(z,x) and asin(y), increasing v northward.
export function createMoonTexture() {
  let seed = 0x7d132b;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const noiseRow = makeNoise(random);
  const octaves = [2.4, 5.1, 11.3, 23, 47, 96, 198, 391];
  // Along one latitude the noise lattice shares its y indices and weights.
  // Reuse a row per octave and retain double precision until the terrain write.
  const rows = octaves.map(() => new Float64Array(W));
  const height = new Float32Array(W * H), albedo = new Float32Array(W * H);
  const relief = new Float32Array(W * H);
  const sx = new Float64Array(W), cx = new Float64Array(W);
  const sy = new Float64Array(H), cy = new Float64Array(H);
  for (let i = 0; i < W; i++) {
    const lon = (i + 0.5 - H) * STEP;
    cx[i] = Math.cos(lon);
    sx[i] = Math.sin(lon);
  }
  for (let j = 0; j < H; j++) {
    const lat = (j + 0.5 - H / 2) * STEP;
    sy[j] = Math.sin(lat);
    cy[j] = Math.cos(lat);
    for (let n = 0; n < octaves.length; n++) noiseRow(rows[n], cx, sx, cy[j], sy[j], octaves[n]);
    for (let i = 0; i < W; i++) {
      const a = rows[0][i], b = rows[1][i], c = rows[2][i], d = rows[3][i];
      const e = rows[4][i], f = rows[5][i], g = rows[6][i], h = rows[7][i];
      const basalt = smooth(clip(0.13 - 2 * (a + b * 0.56 + c * 0.32 + d * 0.16 + e * 0.1)));
      const fault = Math.abs(b + c * 0.29 + d * 0.11 + e * 0.04);
      const rift = Math.max(0, 1 - fault * 30) * clip(0.5 + 2 * a);
      const k = j * W + i;
      relief[k] = f + 0.8 * g + 0.6 * h;
      height[k] = 0.008 * a + 0.003 * b - 0.003 * basalt - 0.0014 * rift +
        (1 - 0.62 * basalt) * (0.0017 * c + 0.00096 * d + 0.00054 * e + 0.00022 * relief[k]);
      albedo[k] = 0.505 - 0.25 * basalt + 0.08 * b + 0.07 * d + 0.064 * e + 0.065 * relief[k] - 0.14 * rift;
    }
  }

  // Stamp a spherical cap by chord distance. Clip each scanline to its own
  // longitude span, including impacts crossing the date line or either pole.
  function impact(lon, lat, radius, age, fresh) {
    const reach = radius * (fresh ? 5.2 : 1.8);
    const x0 = Math.cos(lon), z0 = Math.sin(lon), y0 = Math.sin(lat), c0 = Math.cos(lat);
    const angularRadius = 2 * Math.asin(reach * 0.5);
    const start = Math.max(0, Math.floor((lat - angularRadius) / STEP + H / 2));
    const end = Math.min(H, Math.ceil((lat + angularRadius) / STEP + H / 2));
    const i0 = lon / STEP + H - 0.5;
    const erosion = 1 - 0.7 * age;
    const scale = radius * erosion;
    const complex = clip((radius - 0.024) * 16);
    const angleSeed = random() * TAU;
    const cSeed = Math.cos(angleSeed), sSeed = Math.sin(angleSeed);
    for (let j = start; j < end; j++) {
      const bound = (1 - reach * reach * 0.5 - sy[j] * y0) / (cy[j] * c0);
      if (bound >= 1) continue;
      const span = Math.acos(Math.max(-1, bound)) / STEP;
      const first = Math.ceil(i0 - span), last = Math.min(first + W, Math.floor(i0 + span) + 1);
      for (let u = first; u < last; u++) {
        const i = (u + W) % W, k = j * W + i;
        const along = (cx[i] * x0 + sx[i] * z0) * cy[j];
        const distance = Math.sqrt(Math.max(0, 2 * (1 - (sy[j] * y0 + along * c0)))) / radius;
        let r = distance * (1 + relief[k] * 0.010);
        if (complex > 0) {
          const east = (sx[i] * x0 - cx[i] * z0) * cy[j];
          const north = c0 * sy[j] - y0 * along;
          // Angular ripples would converge into spokes at the central peak.
          // Fade their amplitude quadratically there, keeping the full rim.
          const rimWeight = smooth(clip(r / 0.65));
          r += 0.026 * complex * rimWeight * rimHarmonics(east, north, cSeed, sSeed);
          if (fresh && r > 1) {
            const q = Math.atan2(north, east) + angleSeed;
            const fan = Math.max(0, 0.39 * Math.sin(11 * q) + 0.28 * Math.sin(23 * q) + 0.33 * Math.sin(51 * q));
            albedo[k] += (0.06 + fan * fan * 0.72) * clip((5 - r) / 3) / Math.sqrt(r);
          }
        }
        if (r >= 1.8) continue;
        const rim = clip(1 - Math.abs(r - 1) / (r < 1 ? 0.24 : 0.43));
        const bowl = smooth(clip((0.99 - r) / (0.96 - complex * 0.5)));
        const peak = complex * smooth(clip(1 - r / 0.27));
        const ejecta = clip((1.8 - r) * 1.25);
        height[k] += scale * (0.044 * rim * rim - (0.184 - complex * 0.106) * bowl +
          0.052 * peak + relief[k] * 0.005 * rim);
        albedo[k] += erosion * (0.13 * rim + 0.09 * peak - 0.083 * bowl + 0.035 * ejecta);
      }
    }
  }
  function bombard(count, low, high) {
    for (let i = 0; i < count; i++) {
      impact(TAU * (random() - 0.5), Math.asin(random() * 2 - 1),
        mix(low, high, random() ** 2), random(), false);
    }
  }
  bombard(40, 0.098, 0.28);
  bombard(345, 0.035, 0.115);
  bombard(2500, 0.013, 0.044);
  impact(1.86, 0.18, 0.093, 0.12, true);
  impact(-1.28, -0.36, 0.125, 0.21, true);
  bombard(12500, 0.0045, 0.018);

  const data = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < H; j++) {
    // Widen the east-west difference near the poles to keep a nearly
    // constant surface sampling distance. Reflect across the pole for north.
    const delta = Math.round(1 / cy[j]);
    const eastSpacing = 2 * Math.sin(delta * STEP) * cy[j];
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const west = j * W + (i + W - delta) % W, east = j * W + (i + delta) % W;
      const opposite = j * W + (i + H) % W;
      const south = j === 0 ? opposite : k - W, north = j === H - 1 ? opposite : k + W;
      const du = (height[east] - height[west]) / eastSpacing;
      const dv = (height[north] - height[south]) / (2 * STEP);
      const n = 127.5 / Math.sqrt(1 + du * du + dv * dv);
      const radial = cy[j] + sy[j] * dv;
      data[4*k] = 255 * albedo[k];
      data[4*k+1] = 127.5 + n * (cx[i] * radial + sx[i] * du);
      data[4*k+2] = 127.5 + n * (sy[j] - cy[j] * dv);
      data[4*k+3] = 127.5 + n * (sx[i] * radial - cx[i] * du);
    }
  }
  const texture = new THREE.DataTexture(new Uint8Array(data.buffer), W, H);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
