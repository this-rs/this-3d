import * as THREE from 'three';

const {sin, cos, floor, abs, sqrt, min, max, PI} = Math;
const clamp = x => min(1, max(0, x));

// Share one set of maps across the splits and the small pieces of charcoal.
// All channels are linear. Only open fissures in the hot zones emit light.
function carbon(random) {
  const table = Float32Array.from({length: 256 * 256}, random);
  function noise(x, y) {
    const ix = floor(x), iy = floor(y);
    let s = x - ix, t = y - iy;
    s *= s * (3 - 2 * s);
    t *= t * (3 - 2 * t);
    const a = ix & 255, b = (ix + 1) & 255;
    const c = (iy & 255) << 8, d = ((iy + 1) & 255) << 8;
    return (1-t) * ((1-s) * table[c+a] + s * table[c+b]) +
      t * ((1-s) * table[d+a] + s * table[d+b]);
  }
  function texture(pixels, width, height) {
    const map = new THREE.DataTexture(new Uint8Array(pixels.buffer), width, height);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  }

  const width = 1024, height = 512;
  const paint = new Uint8ClampedArray(width * height * 4);
  const glow = new Uint8ClampedArray(paint.length);
  const relief = new Uint8ClampedArray(paint.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const grit = random();
    const grain = noise(x/30, y/2);
    // Warped, staggered transverse checks end at longer splits along the grain.
    const v = y + 28 * noise(x/105, y/42) + 5.2 * noise(x/31, y/14) + 1.9 * grain;
    const row = v/21 + .71 * noise(x/115, v/18);
    const along = abs(row - Math.round(row));
    const u = x + 20 * noise(x/45, y/22) + 5 * noise(x/10, y/6);
    const column = u/55 + 4 * table[Math.round(row) + 73] + .48 * noise(u/42,v/35);
    const across = abs(column - Math.round(column));
    const edge = min(21 * along, 69 * across) + .94 * grit;
    const split = clamp(1.98 - edge);
    const depth = clamp((edge - 1)/4);
    const fibre = noise(x/52,v/3);
    const flakes = noise(x/6,y/5);
    const soot = noise(x/160,y/70);
    const ash = clamp(4 * (soot + .41 * noise(x/32,y/19) + .31 * flakes + .22 * grain - 1.27));
    const tint = table[256 * Math.round(row) + Math.round(column)];
    const value = (6 + 13 * fibre * fibre + 12 * tint * tint + 147 * ash) *
      (.29 + .68 * grit + .5 * flakes) * (.04 + .96 * depth);
    paint[i] = value;
    paint[i+1] = value * (.8 + .17 * ash);
    paint[i+2] = value * (.69 + .22 * ash);
    paint[i+3] = 255;

    relief[i] = (87 + 45 * tint + 44 * fibre + 28 * grain + 19 * flakes + 22 * grit) *
      (1 - .5 * split) * (.48 + .52 * depth);
    relief[i+3] = 255;

    const heat = clamp(2.8 * (noise(x/90,y/66 + 3) + .43 * noise(x/23,y/15) +
      .41 * flakes + .31 * grit - 1.17));
    const light = heat * heat * (split * (.15 + .85 * grit) +
      .067 * (1-depth) + .22 * max(0, grain + grit - 1.43));
    glow[i] = 255 * light;
    glow[i+1] = 255 * light * (.019 + .171 * light);
    glow[i+2] = 255 * light * .016;
    glow[i+3] = 255;
  }

  const end = new Uint8ClampedArray(256 * 256 * 4);
  const embers = new Uint8ClampedArray(end.length);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const i = (y * 256 + x) * 4;
    const dx = x - 88, dy = y - 51;
    const r = sqrt(dx*dx + dy*dy) + 5 * noise(x/30, y/40);
    const checks = abs(sin(8 * Math.atan2(dy,dx) + noise(x/70,y/70)));
    const value = (47 + 44 * sin(r*.85) + 98 * random()) *
      clamp(checks * 7) * (.26 + .74 * noise(x/58,y/50));
    end[i] = value;
    end[i+1] = value * .60;
    end[i+2] = value * .34;
    end[i+3] = 255;

    const cinder = clamp(2.8 * (noise(x/54,y/43) + .46 * noise(x/18,y/8) +
      .32 * noise(x/7,y/5) + .29 * random() - 1.255));
    embers[i] = 255 * cinder * cinder;
    embers[i+1] = 31 * cinder**5;
    embers[i+2] = 2 * cinder**6;
    embers[i+3] = 255;
  }
  return {
    map: texture(paint,width,height), bumpMap: texture(relief,width,height),
    emissiveMap: texture(glow,width,height), end: texture(end,256,256),
    cinders: texture(embers,256,256)
  };
}

// Unequal split faces, a curved strip of bark and two frayed end cuts.
// The duplicate seam and end vertices keep the bark UVs off the end grain.
function splitGeometry(length, radius, random) {
  const outline = [[-.88,-.58],[-.50,-.9],[.16,-.95],[.94,-.39],[1,.04],
    [.50,.56],[.1,.94],[-.38,.9],[-.83,.56],[-1,.17]];
  const n = 96, m = outline.length * 5;
  const positions = [], uv = [], indices = [];
  const phase = random()*6, offsetU = random()*.21, offsetV = random()*.38;
  const profile = outline.map(([y,z]) => [y+.32*(random()-.5), z+.26*(random()-.5)]);
  const ridge = Array.from({length:m}, () => .15 * (random()-.5));
  const splinters = Array.from({length:m}, () => (random()-.5)*.045);
  for (let i=0; i<=n; i++) {
    const u = i/n;
    for (let j=0; j<=m; j++) {
      const v = j/m;
      uv.push(offsetU+u*.785,offsetV+v*.61);
      if (j === m) {
        const seam = positions.length - 3*m;
        positions.push(positions[seam],positions[seam+1],positions[seam+2]);
        continue;
      }
      const a = floor(j/5), t = (j%5)/5;
      const [y0,z0] = profile[a], [y1,z1] = profile[(a+1)%profile.length];
      const y = y0+(y1-y0)*t, z = z0+(z1-z0)*t;
      const scale = radius*(.946 + ridge[j] + .053*sin(14*u+phase+8*v) +
        .043*cos(31*u+phase+25*v) + .066*(random()-.5));
      positions.push(length*(u-.5) + .03*y + abs(2*u-1)**5*splinters[j],
        y*scale + .017*sin(6*u+phase), z*scale + .021*cos(4*u+phase));
      if (i<n) {
        const p = i*(m+1)+j, q = p+m+1;
        indices.push(p,p+1,q, q,p+1,q+1);
      }
    }
  }
  const sideCount = indices.length;
  for (const side of [0,1]) {
    const centre = positions.length/3, base = side*n*(m+1);
    positions.push(length*(side-.5),0,0);
    uv.push(.5,.5);
    for (let j=0; j<m; j++) {
      const p = 3*(base+j), a = centre+1+j, b = centre+1+(j+1)%m;
      positions.push(positions[p], positions[p+1], positions[p+2]);
      uv.push(.5 + .39*positions[p+1]/radius,.5 + .39*positions[p+2]/radius);
      indices.push(centre,side?a:b,side?b:a);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);
  geometry.addGroup(0,sideCount,0);
  geometry.addGroup(sideCount,indices.length-sideCount,1);
  geometry.computeVertexNormals();
  return geometry;
}

export function createFirewood() {
  let seed = 19872;
  const random = () => (seed = Math.imul(seed,1664525)+1013904223 >>> 0)/4294967296;
  const object = new THREE.Group();
  const pile = new THREE.Group();
  object.add(pile);
  pile.rotation.y = .54;
  const {map,bumpMap,emissiveMap,end,cinders} = carbon(random);
  const char = new THREE.MeshStandardMaterial({
    map,bumpMap,bumpScale:.005,roughness:.92,emissiveMap,emissive:0xffffff
  });
  const ends = new THREE.MeshStandardMaterial({
    map:end,bumpMap:end,bumpScale:.002,color:0x977363,roughness:.96
  });
  const coal = char.clone();
  coal.emissiveMap = cinders;
  const ember = coal.clone();
  function add(mesh) {
    mesh.castShadow = mesh.receiveShadow = true;
    pile.add(mesh);
  }
  function split(x,y,z,length,radius,yaw,pitch,roll) {
    const mesh = new THREE.Mesh(splitGeometry(length,radius,random), [char,ends]);
    mesh.position.set(x,y,z);
    mesh.rotation.set(roll,yaw,pitch,'YZX');
    add(mesh);
  }
  split(-.47,-.121, .01, 1.30,.154, 1.30,-.01,.34);
  split( .46,-.146,-.02, 1.37,.163, 1.89, .04,2.4);
  split(-.06, .074,-.414, 1.43,.123,-.13, .04,1.8);
  split( .45, .121,-.04, 1.19,.114, 1.24, .27,4.7);
  split(-.02, .145, .32, 1.45,.123, .34, .175,1.1);

  // Place tiny incandescent chips on the large fragments near the centre.
  const sites = [];
  function chips(count, material, fine) {
    const lump = new THREE.IcosahedronGeometry(1, fine ? 0 : 1);
    const p = lump.attributes.position;
    for (let i=0; i<p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const r = .89+.16*sin(17*x+8*y-5*z);
      p.setXYZ(i,x*r,y*r,z*r);
    }
    lump.computeVertexNormals();
    const batch = new THREE.InstancedMesh(lump,material,count);
    const item = new THREE.Object3D(), tint = new THREE.Color();
    for (let i=0; i<count; i++) {
      if (!fine) {
        const a = random()*PI*2, r = 1.03 * sqrt(i/count), s = .041 + .078*random();
        // Embed the outer pieces in the dirt. Inward, they overlap under
        // the split logs to build up a shallow, uneven bank of embers.
        const mound=clamp((.97-r)*2.1)*(.112+.06*random());
        item.position.set(r*cos(a),-.31+s*.53+mound,r*sin(a));
        item.scale.set(s*(.91+.76*random()),s*.91,s);
        sites.push(item.position.clone());
        sites[i].y += s*.83;
      } else {
        const s = .005 + .016*random();
        item.position.copy(sites[i]);
        item.scale.set(s*1.35,s*.72,s);
      }
      item.rotation.set(random()*PI,random()*PI,random()*PI);
      item.updateMatrix();
      batch.setMatrixAt(i,item.matrix);
      batch.setColorAt(i,tint.setScalar(.47 + 1.22*(i/count)**4));
    }
    add(batch);
  }
  chips(380,coal,false);
  chips(235,ember,true);

  function update({time,intensity,remaining}) {
    const heat = intensity * (1+.051*sin(8*time)+.029*cos(19*time));
    char.emissiveIntensity = heat*11;
    coal.emissiveIntensity = heat*1.96;
    ember.emissiveIntensity = heat*13;
    const scale = Math.cbrt(clamp(remaining));
    pile.visible = scale>0;
    pile.scale.setScalar(scale);
    pile.position.y = -.31*(1-scale);
  }
  update({time:0,intensity:0,remaining:1});
  return {
    object,update,
    dispose() {
      object.removeFromParent();
      for (const child of pile.children) {
        child.geometry.dispose();
        if (child.isInstancedMesh) child.dispose();
      }
      for (const resource of [char,coal,ends,ember,map,emissiveMap,bumpMap,end,cinders]) resource.dispose();
    }
  };
}
