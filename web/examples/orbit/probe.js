import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Individual photovoltaic cells, corner clips and collectors share a mipmapped
// texture. At a distance the grid averages into the blue instead of sparkling.
function photovoltaics() {
  const size = 512;
  const pixels = new Uint8Array(size * size * 4);
  const joint = [10, 13, 20, 255], trace = [78, 91, 114, 255], rail = [141, 147, 153, 255];
  for (let cy = 0; cy < size; cy += 64) {
    for (let cx = 0; cx < size; cx += 32) {
      // Slight film-thickness changes from cell to cell. Fine contacts are
      // narrower than a texel, so blend their coverage into the cell colour.
      const shift = Math.sin(cx * 1.73 + cy * 3.19 + cx * cy * .0031);
      const cell = [29 + 4 * shift, 46 + 2 * shift, 86 + 8 * shift, 255];
      const contact = [cell[0] + 14, cell[1] + 13, cell[2] + 11, 255];
      for (let y = cy; y < cy + 64; y++) {
        for (let x = cx; x < cx + 32; x++) {
          const u = Math.abs(x - cx - 15.5), v = Math.abs(y - cy - 31.5);
          let color = cell;
          if (x % 256 < 2 || y % 256 < 2) color = rail;
          else if (u + v > 42 || u > 15 || v > 31) color = joint;
          else if (u === 7.5 || v === 30.5) color = trace;
          else if (y % 4 === 2) color = contact;
          pixels.set(color, 4 * (y * size + x));
        }
      }
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

// The caps of Three's cylinders repeat their centre for each sector. Reuse
// adjacent vertices only when all six position/normal words match. Keep the
// index order, UVs on the solar cells and the distinct normals at hard edges.
function compactFittings(geometry) {
  geometry.deleteAttribute('uv');
  const {position, normal} = geometry.attributes;
  const xyz = new Uint32Array(position.array.buffer);
  const n = new Uint32Array(normal.array.buffer);
  const indices = geometry.index.array;
  const remap = new indices.constructor(position.count);
  let count = 0;
  for (let i = 0; i < position.count; i++) {
    const src = 3 * i, prev = 3 * (count - 1);
    if (!count || xyz[src] !== xyz[prev] || xyz[src+1] !== xyz[prev+1] || xyz[src+2] !== xyz[prev+2] ||
        n[src] !== n[prev] || n[src+1] !== n[prev+1] || n[src+2] !== n[prev+2]) {
      if (count !== i) {
        xyz.copyWithin(3 * count, src, src + 3);
        n.copyWithin(3 * count, src, src + 3);
      }
      count++;
    }
    remap[i] = count - 1;
  }
  if (count === position.count) return;
  for (let i = 0; i < indices.length; i++) indices[i] = remap[indices[i]];
  geometry.setAttribute('position', new THREE.BufferAttribute(position.array.slice(0, 3 * count), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal.array.slice(0, 3 * count), 3));
}

// One draw per finish, including the small fittings. The origin is the dish's
// vertex. Lengths are in metres, with the antenna boresight along local +Z.
export function createProbe({compact=true}={}) {
  const probe = new THREE.Group();
  const batches = new Map();
  function finish(color, roughness, metalness, options) {
    const list = [];
    batches.set(new THREE.MeshStandardMaterial({color, roughness, metalness, ...options}), list);
    return list;
  }
  const silver = finish(0xc3c6c8, .38, .48);
  const alloy = finish(0xa6a7aa, .29, .6);
  const black = finish(0x282731, .48, .23);
  const carbon = finish(0x11151c, .56, .12);
  const gold = finish(0xf4ad49, .31, .68);
  const copper = finish(0xb7662a, .37, .42);
  const glass = finish(0x142539, .15, .16);
  const solar = finish(0xffffff, .23, .16, {map: photovoltaics()});
  const tau = 2 * Math.PI;
  const vector = p => new THREE.Vector3(...p);
  const polar = (r, angle, z) => [r * Math.cos(angle), r * Math.sin(angle), z];

  function box(material, center, size) {
    material.push(new THREE.BoxGeometry(...size).translate(...center));
  }
  function rod(material, a, b, radius, tip = radius, sides = 8) {
    const start = vector(a), end = vector(b);
    const geo = new THREE.CylinderGeometry(tip, radius, start.distanceTo(end), sides);
    const direction = end.clone().sub(start).normalize();
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction));
    material.push(geo.translate(...start.lerp(end, .5).toArray()));
    return geo;
  }
  function cable(material, points, radius) {
    const curve = new THREE.CatmullRomCurve3(points.map(vector));
    material.push(new THREE.TubeGeometry(curve, 18, radius, 6, false));
  }
  function hoop(material, center, radius, tube) {
    material.push(new THREE.TorusGeometry(radius, tube, 6, 72).translate(...center));
  }
  function blanket(center, size) {
    // Wrinkles taper to the seams so adjacent faces stay joined.
    const [x, y, z] = size;
    const steps = size.map(w => Math.ceil(w * 15));
    const geometry = new THREE.BoxGeometry(x, y, z, ...steps);
    const {position, normal} = geometry.attributes;
    const phase = center[0] * 5 + center[2] * 11;
    for (let i = 0; i < position.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(position, i);
      const n = new THREE.Vector3().fromBufferAttribute(normal, i);
      const inset = Math.min(x/2 - Math.abs(p.x) + Math.abs(n.x),
        y/2 - Math.abs(p.y) + Math.abs(n.y), z/2 - Math.abs(p.z) + Math.abs(n.z));
      const fold = Math.sin(p.x * 22 + p.y * 15 + p.z * 29 + 2 * Math.sin(p.y * 12 + p.z * 7 + phase));
      const crease = Math.sin(i * 42.121 + phase) * Math.sin(i * 93.13);
      p.addScaledVector(n, Math.min(1, Math.max(0, inset * 16)) * (.01 + .016 * fold + .019 * crease));
      position.setXYZ(i, p.x, p.y, p.z);
    }
    geometry.computeVertexNormals();
    gold.push(geometry.translate(...center));
  }

  // Aluminium reflector, graphite backing and ribs. Both faces use the
  // same parabolic profile. The horn aperture sits at the focus.
  const focus = 1.28, radius = 1.32;
  const depth = r => r * r / (4 * focus);
  const profile = Array.from({length: 21}, (_, i) => {
    const r = radius * i / 20;
    return new THREE.Vector2(r, depth(r));
  });
  black.push(new THREE.LatheGeometry(profile, 96).rotateX(Math.PI/2).translate(0, 0, -.024));
  const dish = new THREE.LatheGeometry(profile.reverse(), 96).rotateX(Math.PI/2);
  // Shallow variations in slope between the 24 supporting ribs. Keep the
  // parabolic profile and match the normals across the lathe's UV seam.
  const {position, normal} = dish.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i);
    const slope = .018 * Math.sin(24 * Math.atan2(y, x));
    normal.setXYZ(i, normal.getX(i) - y * slope, normal.getY(i) + x * slope, normal.getZ(i));
  }
  dish.normalizeNormals();
  silver.push(dish);
  hoop(alloy, [0, 0, depth(radius) - .012], radius, .022);
  hoop(black, [0, 0, depth(1.19) - .05], 1.19, .026);
  for (let i = 0; i < 24; i++) {
    const angle = tau * i / 24;
    for (let j = 0; j < 5; j++) {
      const r = .31 + .2 * j;
      rod(alloy, polar(r, angle, depth(r) - .047), polar(r + .2, angle, depth(r + .2) - .047), .015);
    }
    rod(alloy, polar(1.29, angle, .3), polar(1.29, angle, .35), .021);
  }
  rod(black, [0, 0, -.23], [0, 0, .018], .37, .24, 32);
  rod(alloy, [0, 0, .01], [0, 0, .05], .16, .15, 32);
  for (let i = 0; i < 3; i++) {
    const angle = tau * i / 3 + Math.PI / 2;
    const foot = polar(1.265, angle, .324), head = polar(.088, angle, 1.415);
    rod(black, foot, head, .018);
    rod(alloy, polar(1.265, angle, .3), polar(1.265, angle, .39), .042);
    if (!i) cable(copper, [foot, [0, 1.27, .45], [0, .96, .72], [0, .12, 1.42]], .012);
  }
  rod(black, [0, 0, focus], [0, 0, 1.4], .135, .068, 24);
  rod(copper, [0, 0, 1.38], [0, 0, 1.51], .085, .085, 24);
  hoop(alloy, [0, 0, focus], .135, .015);
  hoop(silver, [0, 0, 1.46], .09, .018);

  // The insulated science bus, propulsion stage and four attitude pods.
  box(black, [0, 0, -1.17], [1.69, 1.55, 1.95]);
  for (const z of [-.47, -1.19, -1.91]) {
    blanket([0, 0, z], [1.74, 1.61, .65]);
    box(alloy, [0, 0, z - .35], [1.76, 1.63, .05]);
  }
  for (const x of [-.77, .77]) for (const y of [-.72, .72]) {
    rod(alloy, [x, y, -.2], [x, y, .19], .046);
    box(black, [x, y, -2.29], [.25, .26, .23]);
    rod(copper, [x, y, -2.38], [x, y, -2.51], .065, .088, 16);
    rod(alloy, [x, y, -2.29], [x * 1.33, y, -2.29], .04, .084);
  }
  rod(black, [0, 0, -2.23], [0, 0, -2.5], .37, .23, 24);
  rod(alloy, [0, 0, -2.5], [0, 0, -2.94], .16, .41, 32);
  rod(carbon, [0, 0, -2.94], [0, 0, -2.95], .38, .38, 32);
  for (let i = 0; i < 5; i++) hoop(copper, [0, 0, -2.49 - .04 * i], .17 + .023 * i, .018);

  // Rotary joints and three fold-out panels on each wing.
  for (const s of [-1, 1]) {
    rod(black, [s * .84, 0, -1.07], [s * 1.65, 0, -1.07], .12, .12, 16);
    for (const x of [.955, 1.11, 1.44]) {
      rod(alloy, [s * x, 0, -1.07], [s * (x + .09), 0, -1.07], .19, .19, 16);
    }
    for (const edge of [-1, 1]) {
      rod(alloy, [s * 1.52, 0, -1.07], [s * 1.88, edge * .81, -1.07], .038);
      cable(copper, [[s * .84, edge * .35, -.88], [s * 1.26, edge * .21, -.91],
        [s * 1.43, edge * .23, -1.12], [s * 1.92, edge * .65, -1.04]], .019);
    }
    for (let i = 0; i < 3; i++) {
      const x = s * (2.79 + i * 1.91);
      box(black, [x, 0, -1.07], [1.83, 1.68, .067]);
      solar.push(new THREE.PlaneGeometry(1.78, 1.62).translate(x, 0, -1.034));
      for (const edge of [-1, 1]) {
        box(alloy, [x + edge * .91, 0, -1.07], [.025, 1.7, .103]);
        box(alloy, [x, edge * .84, -1.07], [1.83, .029, .103]);
        rod(alloy, [x - .89, edge * .81, -1.107], [x + .89, edge * -.81, -1.107], .019);
        if (i > 0) box(silver, [x - s * .955, edge * .63, -1.07], [.16, .18, .066]);
      }
    }
  }

  // Stagger the imaging heads above the rim so they have an unobstructed view.
  blanket([.18, 1.15, -1.48], [1.09, .64, .93]);
  for (const [x, r] of [[-.12, .19], [.42, .27]]) {
    box(black, [x, 1.51, -1.45], [r * 2.25, .41, .65]);
    rod(alloy, [x, 1.58, -1.24], [x, 1.58, -.84], r, r, 20);
    rod(black, [x, 1.58, -.85], [x, 1.58, -.48], r, r * 1.12, 24);
    // The front element is optically curved, with its normal on axis at
    // the centre. Glints move across the lens as the spacecraft turns.
    const lens = rod(glass, [x, 1.58, -.48], [x, 1.58, -.475], r * .86, r * .86, 24);
    const {position, normal} = lens.attributes;
    for (let i = 0; i < normal.count; i++) {
      if (normal.getZ(i) > .99) {
        normal.setXYZ(i, (position.getX(i) - x) / r, (position.getY(i) - 1.58) / r, 2.45);
      }
    }
    lens.normalizeNormals();
    hoop(silver, [x, 1.58, -.81], r, .016);
    hoop(copper, [x, 1.58, -.52], r * 1.1, .014);
  }
  box(carbon, [-.62, 1.06, -1.14], [.39, .53, 1.36]);
  for (let i = 0; i < 10; i++) box(alloy, [-.62, 1.33, -1.69 + i * .12], [.36, .053, .061]);
  rod(alloy, [-.68, 1.31, -1.55], [-.68, 2.78, -1.55], .025, .009);
  rod(black, [-.68, 2.61, -1.55], [-.68, 2.8, -1.55], .036);

  // A trussed magnetometer boom keeps the sensor away from the bus.
  const head = [-.67, -3.08, -2.54];
  for (const x of [-.59, -.09]) {
    rod(alloy, [x, -.76, -.58], head, .027, .013);
    rod(black, [x, -.79, -1.76], head, .023, .013);
  }
  cable(copper, [[-.21, -.8, -.61], [-.33, -1.51, -1.29], head], .015);
  blanket(head, [.22, .21, .29]);
  rod(alloy, head, [-.72, -3.4, -2.76], .018);
  for (const [material, parts] of batches) {
    const geometry = mergeGeometries(parts);
    if (compact && !material.map) compactFittings(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    probe.add(mesh);
  }
  return probe;
}
