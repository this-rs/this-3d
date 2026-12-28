// XZ height fields, +Y up, all distances in the same units. The grid's
// first axis points towards the sun. Direct visibility then costs a single
// horizon scan per row, regardless of the number of shadow-casting ridges.
const directions = [[1,0], [1,1], [0,1], [-1,1], [-1,0], [-1,-1], [0,-1], [1,-1]];

/**
 * Bake an RGBA8 *linear* light field without a GPU or a renderer dependency.
 * Call again when the terrain or sun direction changes. Supply a function
 * height(x,z) and a direction sun = {x,y,z} from the ground to the sun.
 * shadowMin/shadowMax are signed heights relative to the projected horizon.
 *
 * With p = worldXZ - vec2(centerX, centerZ), sample at
 *   uv = .5 + vec2(dot(p,axis), dot(p,vec2(-axis.y,axis.x)))
 * Fade out before the edge to (1,1,0) as terrain outside the grid is unknown.
 * R = direct visibility. G = diffuse sky visibility for an upward receiver.
 * B = first-bounce solar irradiance fraction *before* terrain reflectance.
 * A = 1. Multiply B by the average surrounding linear diffuse albedo and
 * the unoccluded solar irradiance, independently of the local sun shadow.
 * G and B approximate broad relief using eight rays at octave distances.
 * Use a separate contact term for small objects and thin features.
 */
export function bakeTerrainLight({
  height, sun, size = 512, step = 1, centerX = 0, centerZ = 0,
  shadowMin = -step, shadowMax = 0,
}) {
  if (typeof height !== 'function') throw new TypeError('Expected height(x,z)');
  if (!Number.isInteger(size) || size < 2 || size > 4096 ||
      ![step, centerX, centerZ, shadowMin, shadowMax].every(Number.isFinite) ||
      !(step > 0) || !(shadowMax > shadowMin)) throw new RangeError('Invalid terrain light grid');
  if (![sun?.x, sun?.y, sun?.z].every(Number.isFinite) || sun.y < 0 ||
      !(sun.x || sun.y || sun.z)) throw new RangeError('Expected a nonzero sun direction above the horizon');

  const horizontal = Math.hypot(sun.x, sun.z), length = Math.hypot(horizontal, sun.y);
  const dx = horizontal ? sun.x / horizontal : 1, dz = horizontal ? sun.z / horizontal : 0;
  const fall = horizontal ? step * sun.y / horizontal : Infinity;
  const heights = new Float32Array(size * size), incident = new Float32Array(size * size);
  const data = new Uint8Array(4 * size * size);
  for (let j = 0; j < size; j++) {
    const across = (j + .5 - size / 2) * step;
    let edge = -Infinity;
    for (let i = size - 1; i >= 0; i--) {
      const along = (i + .5 - size / 2) * step, k = i + size * j;
      const h = height(centerX + (along * dx - across * dz), centerZ + (along * dz + across * dx));
      if (!Number.isFinite(h) || !Number.isFinite(Math.fround(h)))
        throw new RangeError('Expected finite float32 terrain height');
      heights[k] = h;
      edge -= fall;
      const t = Math.max(0, Math.min(1, (h - edge - shadowMin) / (shadowMax - shadowMin)));
      data[4 * k] = Math.round(255 * t * t * (3 - 2 * t));
      edge = Math.max(h, edge);
    }
  }

  // The sun has no component across the grid. A texel in shadow or facing
  // away still occludes the sky, but contributes no reflected sunlight.
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = i + j * size;
      const sx = (heights[k + (i < size - 1 ? 1 : 0)] - heights[k - (i ? 1 : 0)]) /
        (i && i < size - 1 ? 2 * step : step);
      const sz = (heights[k + (j < size - 1 ? size : 0)] - heights[k - (j ? size : 0)]) /
        (j && j < size - 1 ? 2 * step : step);
      incident[k] = data[4 * k] / 255 * Math.max(0, sun.y - horizontal * sx) /
        (length * Math.sqrt(1 + sx * sx + sz * sz));
    }
  }

  // Integrate over azimuth, using progressively wider steps into the
  // distance. For a Lambertian receiver the projected solid angle below
  // elevation a is proportional to sin²(a) = rise²/(rise²+run²).
  // Only the *new* arc above the previous horizon can bounce light here.
  const strides = directions.map(([x, z]) => x + size * z);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = i + j * size, h = heights[k];
      let blocked = 0, bounce = 0;
      for (let d = 0; d < directions.length; d++) {
        const x = directions[d][0], z = directions[d][1], stride = strides[d];
        const radius = Math.min(x ? (x > 0 ? size - 1 - i : i) : size,
                                z ? (z > 0 ? size - 1 - j : j) : size);
        const unit2 = step * step * (x * x + z * z);
        let covered = 0, edge = h;
        for (let r = 1; r <= radius; r *= 2) {
          const index = k + r * stride;
          if (heights[index] > edge) {
            edge = heights[index];
            const rise = edge - h;
            const arc = rise * rise / (rise * rise + unit2 * r * r);
            bounce += (arc - covered) * incident[index];
            covered = arc;
          }
          // Project the existing horizon to twice the current distance.
          edge += edge - h;
        }
        blocked += covered;
      }
      const sky = Math.round(255 * (1 - blocked / directions.length));
      data[4 * k + 1] = sky;
      data[4 * k + 2] = Math.min(255 - sky, Math.round(255 * bounce / directions.length));
      data[4 * k + 3] = 255;
    }
  }
  const span = size * step;
  return {data, size, axis: [dx / span, dz / span]};
}

// A normal/concavity field from the same height source as the geometry.
// Unlike normals from derivatives of a coarsened mesh this retains narrow
// gullies between the ridges. Filter in Cartesian space before normalising.
export function bakeTerrainNormals({height,size,step}) {
  if(typeof height!=='function'||!Number.isInteger(size)||size<2||size>4096||
    !(step>0 && Number.isFinite(step)))throw new RangeError('Invalid terrain normal grid');
  const bytes=new Uint8ClampedArray(size*size*4),pitch=size+2;
  const rows=new Float32Array(pitch*3);
  for(let z=-1;z<=size;z++) {
    const next=((z+1)%3)*pitch;
    for(let x=-1;x<=size;x++) {
      const h=height((x+.5-size/2)*step,(z+.5-size/2)*step);
      if(!Number.isFinite(Math.fround(h)))throw new RangeError('Non-finite terrain height');
      rows[next+x+1]=h;
    }
    if(z<1)continue;
    const row=(z%3)*pitch,prev=((z+2)%3)*pitch;
    for(let x=0;x<size;x++) {
      const k=4*(x+size*(z-1)),p=x+1;
      const a=rows[row+x],b=rows[row+x+2],c=rows[prev+p],d=rows[next+p];
      const dx=a-b,dz=c-d,dy=2*step,inv=127/Math.hypot(dx,dy,dz);
      bytes[k]=128+inv*dx;
      bytes[k+1]=128+inv*dy;
      bytes[k+2]=128+inv*dz;
      bytes[k+3]=128+(4*rows[row+p]-a-b-c-d)*inv;
    }
  }
  return new Uint8Array(bytes.buffer);
}
