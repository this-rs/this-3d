// What every engine is given: the field of `web/examples/billion`, its surfaces as whole meshes from fine to coarse, and for each
// frame which of them stands where. An engine that is told so has nothing left to choose.
const sum = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => a.map(x => x / Math.hypot(...a));

export const lights = {sun: unit([0.42, 0.62, 0.66]), sunlight: [1.15, 1.02, 0.84], above: [0.30, 0.38, 0.52], below: [0.13, 0.11, 0.09]};
export const FOV = 50, NEAR = 0.05, FAR = 1000;
/** The shadow of the sun as these engines have it: four maps of so many texels on a side, over so many metres ahead of the eye. */
export const CASCADES = 4, TEXELS = 2048, SHADOWS = 200;

export async function load(folder) {
  const [field, surfaces] = await Promise.all(['field.json', 'levels.json'].map(async name => (await fetch(folder + name)).json()));
  for (const surface of surfaces) {
    const data = await (await fetch(folder + surface.file)).arrayBuffer();
    for (const level of surface.levels) {
      level.data = data;
      // Sixteen bytes a vertex: three numbers of 32 bits for its place, three of 8 for its normal.
      level.vertexBytes = new Uint8Array(data, level.at, 16 * level.vertices);
      level.indices = new Uint32Array(data, level.at + 16 * level.vertices, 3 * level.triangles);
    }
  }
  return {field, surfaces, folder};
}

/** The box that holds everything: its lowest corner and its highest. */
export function box({field, surfaces}) {
  const low = [Infinity, Infinity, Infinity], high = low.map(x => -x);
  for (const {surface, rows: r, scale} of field.things) for (let i = 0; i < 3; i++) {
    const {center: c, radius} = surfaces[surface], middle = r[4 * i] * c[0] + r[4 * i + 1] * c[1] + r[4 * i + 2] * c[2] + r[4 * i + 3];
    low[i] = Math.min(low[i], middle - radius * scale);
    high[i] = Math.max(high[i], middle + radius * scale);
  }
  return [low, high];
}

/** When all that a WebGL context was asked for is done. */
export const fence = gl => new Promise(done => {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), {port1, port2} = new MessageChannel();
  gl.flush();
  port1.onmessage = () => {
    if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) return port2.postMessage(0);
    gl.deleteSync(sync);
    port1.close();
    done();
  };
  port2.postMessage(0);
});

/** The same walk as `web/examples/billion/main.js`. */
export function step(walk, share) {
  const place = share => {
    const at = Math.min(0.99999, Math.max(0, share)) * (walk.length - 1), k = Math.floor(at), t = at - k;
    const p = i => walk[Math.min(walk.length - 1, Math.max(0, k + i))], [a, b, c, d] = [p(-1), p(0), p(1), p(2)];
    return [0, 1, 2].map(i => 0.5 * (2 * b[i] + (c[i] - a[i]) * t + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t * t + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t ** 3));
  };
  const eye = place(share), at = place(share + 0.03), k = Math.sin(share * 9) * 0.5;
  return {eye, at: [at[0] + k * (at[2] - eye[2]), eye[1] + (at[1] - eye[1]) * 0.5 - 0.15, at[2]]};
}

/**
 * For each surface and each level of it, the matrices (column after column) of the things that are in view and that this level
 * may stand for: the coarsest that is no more than a pixel off at the point of the thing that is nearest to the eye. With
 * `whole`, always the first. With `cast`, those too that are out of view and whose shadow could fall into it.
 */
export function chooser({field, surfaces}) {
  const things = field.things.map(({surface, rows: r, scale}) => {
    const {center: c, radius} = surfaces[surface];
    return {surface, scale, radius: radius * scale,
      center: [0, 1, 2].map(i => r[4 * i] * c[0] + r[4 * i + 1] * c[1] + r[4 * i + 2] * c[2] + r[4 * i + 3]),
      matrix: [r[0], r[4], r[8], 0, r[1], r[5], r[9], 0, r[2], r[6], r[10], 0, r[3], r[7], r[11], 1]};
  });
  const batches = surfaces.map((surface, s) => surface.levels.map(() => ({matrices: new Float32Array(16 * things.filter(thing => thing.surface === s).length), count: 0})));
  // How far a shadow falls at the most: from the top of a thing down to the lowest ground.
  const lowest = Math.min(...things.map(({center}) => center[1])) - 2;
  return ({eye, at}, width, height, whole = false, cast = false) => {
    const back = unit([0, 1, 2].map(k => eye[k] - at[k])), right = unit(cross([0, 1, 0], back)), top = cross(back, right);
    const tall = Math.tan(FOV * Math.PI / 360), wide = tall * width / height, focal = height / 2 / tall;
    // Inwards, from the sides of what is seen.
    const sides = [[right, wide], [right.map(x => -x), wide], [top, tall], [top.map(x => -x), tall]].map(([side, w]) => {
      const n = [0, 1, 2].map(k => side[k] - back[k] * w), long = Math.hypot(...n);
      return n.map(x => x / long);
    });
    for (const levels of batches) for (const batch of levels) batch.count = 0;
    let triangles = 0;
    for (const {surface, scale, radius, center, matrix} of things) {
      const to = [0, 1, 2].map(k => center[k] - eye[k]);
      const long = cast ? (center[1] + radius - lowest) / lights.sun[1] : 0;
      if (sides.some(side => sum(side, to) - Math.min(0, long * sum(side, lights.sun)) < -radius)) continue;
      const far = Math.max(NEAR, Math.hypot(...to) - radius), {levels} = surfaces[surface];
      let k = 0;
      if (!whole) while (k + 1 < levels.length && levels[k + 1].far * scale * focal <= far) k++;
      const batch = batches[surface][k];
      batch.matrices.set(matrix, 16 * batch.count++);
      triangles += levels[k].triangles;
    }
    return {batches, triangles};
  };
}
