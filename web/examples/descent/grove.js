import {plantWindGLSL,plantLight,crownShadow} from './plant-light.js';
import {groveShoots,scoreGLSL} from './shoots.js';
import {foliageAtlas,foliageGLSL} from './foliage.js';
import {bakeTerrainBatches,terrainBatches,terrainRanges} from '../../src/terrain-batches.js';
import * as THREE from 'three';
import {noise} from '../../presentation/sea-noise.js';
import {createFoliageLight} from '../../src/foliage-light.js';
import {createMeadow,bakeMeadow} from './meadow.js';
import {plantCopse,createCopse} from './copse.js';
import {flatSnow,snowlineLift} from './biome.js';
import {siteHabitat} from './forest.js';
import {groveNear,groveFar} from './aerial-forest.js';
import {elevation,trailDistance} from './site.js';
import {createPlacement,groveSites} from './placement.js';

const tau = Math.PI * 2;
const vector = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = x => Math.max(0, Math.min(1, x));
// Fixed in the lake chart. A neighbouring crown still shades a growing
// branch when it leaves the camera's planting window.
const lakePines=[
  [-4.2,-6.1,9.1,true,19414],[-6.3,-9.6,7.6,true,1112997148],
  [-6.9,-8.2,5.4,false,879473970],[-6.8,-13.1,3.8,false,2366813140],
  [-8.6,-14,5.8,false,3188953373],[10.3,-13.2,5.7,true,2866575223],
  [12.1,-13.8,7.1,false,4102250673],[9.7,-14.5,2.7,false,1187439870],
];

function map(data, size) {
  const t = new THREE.DataTexture(data, size, data.length/size, THREE.RedFormat);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Shadow decals sampled by the terrain itself. Soft penetration at the roots,
// then oblique projections on the local tangent plane. No extra depth layer.
function groundShade(height, sun, baked, crowns=[]) {
  // Extend the chart to the strand at z=-48, keeping 24 texels per metre.
  const scale=24,size=64*scale,rows=80*scale,origin=48*scale;
  const {strength}=crownShadow(sun);
  const pixels=baked??new Uint8Array(size*rows).fill(255);
  function stamp(x, z, radius, value) {
    const cx = x * scale + size / 2, cy = z * scale + origin;
    const r = Math.max(.85, radius * scale);
    const x0 = Math.max(4, Math.floor(cx - r)), x1 = Math.min(size - 4, cx + r);
    const y0 = Math.max(4, Math.floor(cy - r)), y1 = Math.min(rows - 4, cy + r);
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
      const q = ((i + .5 - cx)**2 + (j + .5 - cy)**2) / (r * r);
      const k = i + size * j;
      pixels[k] = Math.min(pixels[k], 255 * (1 - value * clamp(1.8 * (1 - q))));
    }
  }
  function project(x, y, z) {
    if(!strength)return ()=>{};
    const d = 1 / Math.max(.22, sun.y - (height(x + sun.x, z + sun.z) - y));
    return (p, r, value) => {
      const dist = (p.y - y) * d;
      stamp(p.x - sun.x * dist, p.z - sun.z * dist, r, strength*value);
    };
  }
  function light(x,z) {
    const i=Math.floor(x*scale+size/2),j=Math.floor(z*scale+origin);
    return i>=0&&i<size&&j>=0&&j<rows ? .2+.8*pixels[j*size+i]/255 : 1;
  }
  // Annual sky access follows canopy closure even when a projected
  // shadow now covers a different root. Never reseed a tuft at dusk.
  const exposure=canopy=>1-.55*canopy;
  return {stamp, project, light, exposure, crowns, texture: map(pixels, size)};
}

// Granite and bark occupy separate channel pairs of one periodic texture.
// The fractures, mineral veins and plate edges are generated once. Only
// the directional shading of the bark depends on a particular trunk.
function surfaces() {
  const n=512, pixels=new Uint8ClampedArray(n*n*4);
  const coarse=noise(n,2,[5,10,20,40,80,160],68447);
  const fine=noise(n,2,[33,66,132,264],48214);
  let seed=683456;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const cols=23,rows=11;
  const plates=Float32Array.from({length:cols*rows*3},rand);
  const bark=new Float32Array(n*n);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++) {
    const k=j*n+i, a=coarse[k],b=fine[k],grit=rand()-.5;
    const seam=clamp(1-41*Math.abs(a+.078*b+.046*grit));
    const vein=clamp(1-9*Math.abs(Math.sin(tau*(i+3*j)/n+2.7*a+.28*b)));
    pixels[4*k]=127+52*a+71*b+67*grit-74*seam+vein*(49+65*b);
    pixels[4*k+1]=111+207*coarse[(k+23763)%(n*n)]+147*b+65*grit;

    // Warp the long plates around one another and carve the cracks where
    // the two nearest plates meet. A lateral derivative lights their lips.
    const x=i*cols/n+.79*a+.15*b+.061*grit;
    const y=j*rows/n+.58*coarse[(k+90331)%(n*n)]+.18*b;
    let first=9,second=9,plate=0;
    for(let v=Math.floor(y)-1;v<=Math.floor(y)+1;v++)
      for(let u=Math.floor(x)-1;u<=Math.floor(x)+1;u++) {
        const p=3*((u+cols)%cols+cols*((v+rows)%rows));
        const dx=x-u-.14-.72*plates[p],dy=y-v-.14-.72*plates[p+1];
        const d=dx*dx+dy*dy;
        if(d<first){second=first;first=d;plate=plates[p+2];}
        else if(d<second)second=d;
      }
    const scale=clamp((second-first)*3.25);
    bark[k]=.56*scale+.19*plate+.2*b+.18*grit;
    pixels[4*k+2]=58+92*scale+64*b+83*grit+58*(plate-.5);
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++) {
    const left=bark[n*j+(i+n-1)%n],right=bark[n*j+(i+1)%n];
    pixels[4*(j*n+i)+3]=128+217*(left-right);
  }
  const t=new THREE.DataTexture(new Uint8Array(pixels.buffer),n,n);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;
  t.magFilter=THREE.LinearFilter;
  t.needsUpdate=true;
  return t;
}

const vertexShader = plantWindGLSL+`
  attribute vec3 tint;
  varying vec2 coord;
  varying vec3 rgb;
  uniform vec3 sunlight;
  uniform vec4 plantDay;
  #ifdef SPRUCE
    attribute vec3 start, along, across;
    ${scoreGLSL}
    varying vec3 shootRay;
    varying float sunAccess;
    varying float variant,visibility;
  #elif defined(BARK)
    varying float aspect;
    attribute vec3 tangentAxis;
  #else
    varying vec3 weight, stone;
    varying vec3 face;
  #endif
  void main() {
    vec3 p = position;
    coord = uv;
    rgb = tint;
    #ifdef SPRUCE
      // Two sprays meet on each twig. The second fan hangs from the
      // stem at a different angle and keeps its volume seen edge-on.
      vec3 width=across;
      vec3 axis=along;
      if(position.x>0.) {
        width=cross(normalize(along),across)*.88+.20*across;
        axis=along*.83+width*.28;
        axis.y-=length(along)*.13;
      }
      // Torsion across a shoot keeps its centreline on the woody axis.
      vec3 twist=cross(normalize(axis),width);
      p=start+axis*uv.y+(width+twist*((uv.y-.5)*.51))*(uv.x-.5);
      p.xz+=.12*length(axis)*uv.y*uv.y*gustLoad(start.xz);
      shootRay=p-cameraPosition;
      sunAccess=clamp(.17+2.27*(tint.g-.112),.17,1.);
      // A subpixel sliver has a very elongated footprint. Keep its mip
      // average from hardening into a solid green streak along the stem.
      float facing=abs(dot(normalize(cross(axis,width)),normalize(cameraPosition-start)));
      visibility=smoothstep(.03,.24,facing)*shootOpacity(start+.5*axis-cameraPosition,length(axis));
      // All four vertices of a fan share its axis, width and start.
      // Clip only whole fans below the fragment's .06 discard even at
      // full texture coverage, leaving derivatives of survivors intact.
      if(visibility<.0599){gl_Position=vec4(0.,0.,2.,1.);return;}
      variant=abs(step(0.,across.y)-position.x);
      // The upper fan intercepts light before it reaches the lower one.
      sunAccess*=1.-.148*position.x;
      rgb*=(.69+.66*uv.y)*(1.-.148*position.x);
    #elif defined(BARK)
      aspect=plantDay.w*dot(tangentAxis,sunlight);
    #else
      stone=position*.83;
      face=normal;
      weight=normal*normal;
      weight*=weight;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
  }`;

const fragmentShader = `
  varying vec2 coord;
  varying vec3 rgb;
  #ifndef SPRUCE
    uniform sampler2D grain;
  #endif
  uniform float growth;
  uniform vec4 plantDay;
  #ifdef BARK
    varying float aspect;
  #elif defined(SPRUCE)
    varying float variant,visibility,sunAccess;
    uniform vec3 sunlight;
    ${foliageGLSL}
  #else
    varying vec3 weight,stone;
    varying vec3 face;
    uniform sampler2D slab,fracture;
    uniform float polarCap,climateLift;
    uniform vec3 sunlight;
  #endif
  void main() {
    vec3 c = rgb;
    #ifdef SPRUCE
      vec4 shoot=texture(foliar,vec3(coord,4.*variant));
      float opacity=growth*visibility*smoothstep(.052,.79,shoot.a);
      c=leafLight(shoot,coord,c,sunlight,sunAccess,0.,opacity);
      gl_FragColor=vec4(c,opacity);
    #elif defined(BARK)
      vec2 relief=texture2D(grain,coord).ba;
      // Both layers wrap on the same longitudinal seam.
      vec2 age=texture2D(grain,coord*vec2(2.,2.35)).rg;
      c*=.33+1.04*relief.x+.55*aspect*(relief.y-.5)+.45*(age.x-.5);
      c+=vec3(.068,.095,.074)*smoothstep(.58,.94,age.y);
    #else
      vec3 w=weight/dot(weight,vec3(1.));
      vec3 pigment=w.x*texture2D(slab,stone.zy).rgb+w.y*texture2D(slab,stone.xz).rgb+
                w.z*texture2D(slab,stone.xy).rgb;
      vec2 x=texture2D(fracture,stone.zy).rg*2.-1.;
      vec2 y=texture2D(fracture,stone.xz).rg*2.-1.;
      vec2 z=texture2D(fracture,stone.xy).rg*2.-1.;
      vec3 bump=vec3(0.,x.yx)*w.x+vec3(y.x,0.,y.y)*w.y+vec3(z,0.)*w.z;
      vec3 n=normalize(face);
      vec3 detail=normalize(n+1.31*(bump-n*dot(n,bump)));
      float incidence=plantDay.w*max(0.,dot(detail,sunlight));
      c*=(.47+incidence)/(.47+plantDay.w*max(0.,dot(n,sunlight)));
      vec2 grit=vec2(dot(pigment,vec3(.27,.59,.14)),pigment.r);
      vec2 salt=texture2D(grain,vec2(stone.x+.6*stone.z,stone.y-.75*stone.z)*4.3).rg;
      // Fractures follow the larger grain, flecks interrupt their edges.
      float seam=1.-smoothstep(.26,.39,grit.x+.14*(salt.x-.5));
      c*=(.12+vec3(1.23,1.47,1.72)*pigment+.32*salt.x)*(1.-.48*seam);
      // Pale grey-green lichen prefers small sheltered crevices.
      float colony=smoothstep(.71,.91,grit.y+.37*(salt.y-.5)-.08*(grit.x-.5));
      c=mix(c,c*vec3(.94,1.02,.77)+vec3(.031,.039,.014),colony);
      // Snow settles on the upper facets, leaving steep edges bare.
      float altitude=stone.y/.83;
      float cover=max(polarCap*smoothstep(0.,2.,altitude),smoothstep(740.,1008.,altitude-climateLift));
      float hold=smoothstep(.43,.88,n.y+.18*(salt.x-.5)+.28*(detail.y-n.y));
      float beam=plantDay.w*max(0.,dot(normalize(n+.17*bump),sunlight));
      vec3 cap=vec3(.54,.62,.75)+vec3(.51,.42,.29)*beam+.04*(salt.y-.5);
      c=mix(c,cap,hold*cover);
    #endif
    #ifndef SPRUCE
      gl_FragColor = vec4(c,growth);
    #endif
    gl_FragColor.rgb*=plantDay.rgb;
  }`;

function attributes(geometry, buffers) {
  for (const [name, values] of Object.entries(buffers)) {
    const n = name === 'uv' ? 2 : 3;
    geometry.setAttribute(name, new THREE.BufferAttribute(values, n));
  }
  return geometry;
}

export function bakeGrove(height,sun,forestShadow,siteSeed=0,detailedHeight=height,origin){
  const habitat=siteHabitat(siteSeed,origin);
  if(habitat)siteSeed=habitat.seed;
  const mapSite=createPlacement(origin),sites=origin?groveSites(mapSite):{pines:[],aspen:[],stones:[]};
  const lakeHeight=origin?elevation:height;
  let seed;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const shade=groundShade(height,sun),obstacles=[];
  const {strength}=crownShadow(sun);
  // Contact follows the stem, not the camera. Bake the compact core
  // into the existing 24 texel/m chart before shading the understory.
  const roots=forestShadow?.roots;
  if(roots)for(let k=0;k<roots.length;k+=16){
    const x=roots[k],z=roots[k+2],h=roots[k+3];
    if(Math.abs(x)>33||z< -49||z>33)continue;
    shade.stamp(x,z,h*.058,.25);
    shade.stamp(x,z,h*.034,.66);
  }
  let canopy=createFoliageLight(sun);
  const woodLight=[],sprayLight=[];
  const timber = {position: [], tint: [], anchor: [], uv: [], tangentAxis:[]}, wood = [];
  const branches=[],sprays=[];
  function vertex(p, color, anchor, u, v, tangent) {
    const i = timber.anchor.length / 3;
    timber.position.push(p.x, p.y, p.z);
    timber.tint.push(...color);
    timber.anchor.push(...anchor);
    timber.uv.push(u, v);
    timber.tangentAxis.push(tangent.x,tangent.y,tangent.z);
    return i;
  }

  // Cylindrical grain follows the limb, including horizontal branches.
  // Uneven longitudinal flutes widen into buttresses at the foot.
  function barkVertex(p,base,s,normal,tangent,anchor,trunk,y) {
    const h=p.y-anchor[1];
    const rib=Math.sin(5*tau*s+.7*h)+.59*Math.sin(7*tau*s-.6*h);
    const radius=base*(1+(trunk?.036+.064*clamp(1-h/.72):.022)*rib);
    const light=strength*Math.max(0,normal.dot(sun));
    const l=light*(trunk?.68:.59)*(.86+.14*rib);
    const ambient=(trunk?.96+.05*rib:.89)*(.75+.25*clamp(h/.36));
    const color=[.183*ambient,.169*ambient,.155*ambient];
    // Only direct irradiance sees the directional mask. The diffuse
    // skylight remains visible on wood under a dense whorl.
    if(l>0)woodLight.push(timber.tint.length,
      canopy.receiver(p.x+normal.x*radius,p.y+normal.y*radius,p.z+normal.z*radius,.045),l);
    return vertex(p.clone().addScaledVector(normal,radius),color,anchor,s,y,tangent);
  }
  function limb(a,b,r,top,anchor,n,trunk=false) {
    const dir=b.clone().sub(a).normalize();
    const u=vector(0,0,1).cross(dir).normalize();
    const v=dir.clone().cross(u);
    const start=(a.y-anchor[1])*.79,end=trunk?(b.y-anchor[1])*.79:start+1.3*a.distanceTo(b);
    for(let i=0;i<=n;i++) {
      const s=i/n;
      const normal=u.clone().multiplyScalar(Math.cos(tau*s)).addScaledVector(v,Math.sin(tau*s));
      const tangent=dir.clone().cross(normal);
      const k=barkVertex(a,r,s,normal,tangent,anchor,trunk,start);
      barkVertex(b,top,s,normal,tangent,anchor,trunk,end);
      if(i)wood.push(k-2,k-1,k,k,k-1,k+1);
    }
  }

  // One ring per growth node, including at the bends. The bisector
  // carries the same bark and light across the two adjoining spans.
  function bough(points,r,anchor,n){
    const last=points.length-1,stride=n+1;
    let length=(points[0].y-anchor[1])*.79;
    for(let i=0;i<=last;i++){
      const p=points[i];
      if(i)length+=1.3*p.distanceTo(points[i-1]);
      const dir=points[Math.min(last,i+1)].clone().sub(points[Math.max(0,i-1)]).normalize();
      const side=vector(dir.z,0,-dir.x).normalize(),up=dir.clone().cross(side);
      const radius=.002+r*(1-i/last);
      for(let j=0;j<=n;j++){
        const s=j/n;
        const normal=side.clone().multiplyScalar(Math.cos(tau*s)).addScaledVector(up,Math.sin(tau*s));
        const k=barkVertex(p,radius,s,normal,dir.clone().cross(normal),anchor,false,length);
        if(i&&j)wood.push(k-stride-1,k-1,k-stride,k-stride,k-1,k);
      }
    }
  }

  // Joint rings rather than overlapping capped cones. Each root curves
  // on the sampled bed, tapers below it and shares the trunk draw/bounds.
  // Phase is a tree trait. No extra random draws in the planting stream.
  function buttress(anchor,r,turn,phase){
    const [x,y,z]=anchor,n=6;
    for(let i=0;i<5;i++){
      const a=phase+i*tau/5+.31*Math.sin(phase*3+2.7*i);
      const run=r*(3.28+1.04*Math.sin(7*a)),bend=.27*Math.cos(4*a);
      const thick=r*(.49+.12*Math.cos(5.3*a));
      for(const [t,h,width] of [[0,1.35,1],[.24,.47,.86],[.61,.035,.51],[1,-.38,.11]]){
        const angle=turn+a+t*bend;
        const d=.68*r+t*run,dx=Math.cos(angle),dz=Math.sin(angle);
        const px=x+d*dx,pz=z+d*dz;
        const bed=t?detailedHeight(px,pz):y;
        const py=(Number.isFinite(bed)?bed:y)+r*h;
        const radial=thick*width;
        shade.stamp(px,pz,radial*1.65,.53*width);
        for(let j=0;j<=n;j++){
          const s=j/n,c=Math.cos(tau*s),v=Math.sin(tau*s);
          const point=vector(px-dz*radial*c,py+v*radial*.85,pz+dx*radial*c);
          const ambient=.47+.31*clamp((point.y-py+r*h)/r)+.07*v;
          const k=vertex(point,[.183*ambient,.169*ambient,.155*ambient],anchor,
            s*.56,1.27*d,vector(dz*v,c,-dx*v));
          if(t&&j)wood.push(k-n-2,k-n-1,k,k-n-2,k,k-1);
        }
      }
    }
  }

  function pine(u,v,h,near,treeSeed,site){
    seed=treeSeed;
    if(!site&&lakeHeight(u,v)<.55)return;
    const {x,z,turn}=site??mapSite.project(u,v);
    const y=height(x,z);
    const c=Math.cos(turn),s=Math.sin(turn);
    const anchor=[x,y,z],project=shade.project(x,y,z);
    const lean=(random()-.55)*h*.11;
    const radius=h*(.016+.005*random());
    const sway=.04+.05*random();
    const trunk=t=>{
      const dx=t*lean+.028*Math.sin(13*t),dz=sway*Math.sin(9*t);
      return vector(x+c*dx-s*dz,y+h*t,z+s*dx+c*dz);
    };
    shade.stamp(x,z,3.8*radius,.54);
    shade.crowns.push(x,z,.29*h,.85);
    obstacles.push({x,z,radius:radius*1.35});
    const girth=t=>radius*((1-t)**.81+.24*clamp(1-t/.071));
    const count=near?15:8;
    for(let i=0;i<count;i++){
      const t=i/count,next=(i+1)/count;
      limb(trunk(i?t-.004:-.04),trunk(next),girth(t),girth(next),anchor,near?14:7,true);
    }
    for(let i=0;i<64;i++){
      const t=i/64,p=trunk(t),r=girth(t);
      project(p,r+.065,.56-.21*t);
      canopy.cast(p.x,p.y,p.z,r+.026,2.2);
    }
    if(near)buttress(anchor,radius,turn,lean*9);

    const boughs=near?63:36;
    const skirt=.14+.095*random(), spread=.237+.073*random(), twist=random()*tau;
    const cool=random();
    for(let i=0;i<boughs;i++){
      const t=.07+.919*(i+random())/boughs;
      const a=i*2.39996+.87*random()+twist;
      const radial=vector(Math.cos(a+turn),0,Math.sin(a+turn));
      const side=vector(-radial.z,0,radial.x);
      const base=trunk(t);
      const dead=t<skirt-.052+.12*random() || (t<.53 && random()<.058);
      const l=h*spread*(.74+.44*random())*(1-.97*t)**.77;
      if(dead) {
        // A broken branch ends bluntly, with the occasional short snag.
        if(random()<.18)continue;
        const length=l*(.094+.34*random()**2);
        const end=base.clone().addScaledVector(radial,length);
        end.y+=length*(random()*.72-.5);
        limb(base,end,.025*l,.009*l,anchor,4);
        if(random()<.48){
          const tip=end.clone().addScaledVector(side,(random()-.5)*length*.76);
          tip.y+=length*(.12+.31*random());
          limb(base.clone().lerp(end,.68),tip,.011*l,.003,anchor,3);
        }
        continue;
      }
      // Estimate sky access in the original chart, independent of the
      // current sunlight and camera. Only a higher crown in the path of
      // this whorl shades it. Outside the lake use the site's fixed cover.
      let gap=1-(site?.habitat.cover??0);
      if(!site){
        const dx=Math.cos(a),dz=Math.sin(a);
        for(const [east,south,height] of lakePines){
          const x=east-u,z=south-v,along=x*dx+z*dz;
          if(along<=0||height<=h*t)continue;
          const lateral=Math.abs(z*dx-x*dz);
          const overlap=clamp(1-lateral/(.23*height+.35*l));
          gap*=1-overlap*clamp((height-h*t)/Math.max(1,along))*clamp(1.4-along/(.68*height+l));
        }
      }
      const sky=clamp(.65*t+.35*gap);
      const rise=-.23+.46*sky+.27*(random()-.5),sweep=.48*(random()-.5);
      // Sag grows with the lever arm and the load of needles. Reserve
      // the upward response for young growth near the exposed tip.
      const load=(.11+.18*random())*(l/(h*spread))**2;
      const renewal=.078*sky;
      const nodes=near?5:3;
      const points=[base];
      for(let j=1;j<=nodes;j++) {
        const f=j/nodes;
        const p=base.clone().addScaledVector(radial,l*f).addScaledVector(side,l*sweep*f*f);
        const kink=.015*l*Math.sin(Math.PI*f);
        p.addScaledVector(side,kink*Math.sin(7*a+j*2.7));
        p.y+=l*f*(rise-load*f+renewal*f*f)+.44*kink*Math.cos(3*a+j*2.3);
        points.push(p);
      }
      bough(points,.0125*l,anchor,near?4:3);
      const lit=clamp(radial.dot(sun)*.48+.38*t+.15);
      const twigs=near?15:9;
      const bounds=new THREE.Box3();
      let pad=0;
      function spray(p,along,width,length,k,sunlit,shade){
        const probe=p.clone().addScaledVector(along,.64);
        sprayLight.push(canopy.receiver(probe.x,probe.y,probe.z,.15*length),k*sunlit);
        sprays.push(p.x,p.y,p.z,along.x,along.y,along.z,width.x,width.y,width.z,
          k*.092,k*.153,k*(.118+.02*cool),...anchor);
        bounds.expandByPoint(p).expandByPoint(p.clone().add(along));
        // Second fan reaches at most .78 widths sideways and .13
        // lengths down from the centreline. The first is narrower.
        pad=Math.max(pad,.78*width.length()+.13*length);
        for(const t of [.18,.47,.77]){
          const q=p.clone().addScaledVector(along,t),r=(.31-.106*t)*length;
          canopy.cast(q.x,q.y,q.z,r,.79);
          project(q,r+.026,shade);
        }
      }
      for(let j=0;j<twigs;j++) {
        const f=.015+.978*(j+random())/twigs;
        const index=Math.floor(f*nodes);
        const p=points[index].clone().lerp(points[index+1],f*nodes-index);
        const sign=j%2?1:-1;
        const angle=sign*(.99-.53*f+.48*random());
        const dir=radial.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side,Math.sin(angle));
        const length=.083+l*(.261+.216*random())*(1-.39*f);
        const along=dir.clone();
        along.y=-.53+.49*sky+.33*f+.71*(random()-.5);
        if(j%4===0)along.y-=.50;
        along.normalize().multiplyScalar(length);
        const roll=j%4===0?1.27*(random()<.5?1:-1):1.72*(random()-.5);
        const width=vector(-dir.z,0,dir.x).applyAxisAngle(along.clone().normalize(),roll);
        width.multiplyScalar(length*(.61+.28*random()));
        const sunlit=clamp(.17+lit*(.3+.68*f)+.24*along.dot(sun));
        const k=(.76+.41*random())*(.83+.26*f);
        spray(p,along,width,length,k,sunlit,.29+.21*random());
        // Long, low boughs also renew from buds on the upper side.
        // Alternate the new shoots about the hanging axis.
        if(near && l>1.15 && (j===7 || j===10)) {
          const shoot=radial.clone().multiplyScalar(.69).addScaledVector(side,sign*.55);
          shoot.y=.54+.23*Math.cos(a+j);
          shoot.normalize().multiplyScalar(l*(.2+.034*Math.sin(a+j)));
          const width=vector(-shoot.z,0,shoot.x).normalize().applyAxisAngle(shoot.clone().normalize(),sign*.66);
          spray(p,shoot,width.multiplyScalar(.16*l),shoot.length(),1.08*k,sunlit,.26);
        }
        // A fork carries a shorter pendant tuft. Its stem is real wood,
        // so it survives edge-on views and gaps between the needle fans.
        if(near && j%3===1 && length>.4) {
          const fork=p.clone().addScaledVector(along,.37);
          limb(p,fork,.011*length,.004*length,anchor,3);
          const drop=along.clone().multiplyScalar(.45).addScaledVector(radial,length*.19);
          drop.y-=length*(.31+.13*Math.cos(a+j));
          const span=vector(-drop.z,0,drop.x).normalize().applyAxisAngle(drop.clone().normalize(),sign*.54);
          spray(fork,drop,span.multiplyScalar(.45*length),drop.length(),.87*k,sunlit,.23);
        }
      }
      // The leading shoot follows the actual tip before turning skyward.
      // Intermediate leaders cover the otherwise bare axes of long limbs.
      for(let j=nodes;j>0;j-=2) {
        const tip=j===nodes;
        if(!tip && (!near || l<1 || j===1))break;
        const p=points[j-1].clone().lerp(points[j],tip?.74:.39);
        const along=points[j].clone().sub(points[j-1]);
        along.y+=along.length()*(tip?.11+.27*sky:.08+.15*sky);
        const length=.074+l*(tip?.17:.26);
        along.normalize().multiplyScalar(length);
        const width=vector(-along.z,0,along.x).normalize().applyAxisAngle(along.clone().normalize(),Math.sin(a+j));
        spray(p,along,width.multiplyScalar(length*.76),length,tip?1.13:.94,lit,.32);
      }
      const {min,max}=bounds.expandByScalar(pad+.01);
      branches.push(sprays.length,min.x,min.y,min.z,max.x,max.y,max.z);
    }
  }
  for(const p of sites.pines)pine(p.u,p.v,p.h,p.near,p.seed,p);
  if(mapSite.atLake)for(const tree of lakePines)pine(...tree);
  seed=1133476111;

  const finishCopse=plantCopse({mapSite,sites,lakeHeight,height,sun,shade,canopy,limb,buttress,obstacles});
  const through=canopy.bake();
  const copse=finishCopse(through);
  canopy=null;
  for(let i=0;i<woodLight.length;i+=3){
    const j=woodLight[i],light=woodLight[i+2]*Math.sqrt(through[woodLight[i+1]]);
    timber.tint[j]+=.43*light;
    timber.tint[j+1]+=.31*light;
    timber.tint[j+2]+=.19*light;
  }
  for(let i=0,j=9;i<sprayLight.length;i+=2,j+=15){
    const light=strength*sprayLight[i+1]*Math.sqrt(through[sprayLight[i]]);
    sprays[j]+=.337*light;
    sprays[j+1]+=.313*light;
    sprays[j+2]+=.141*light;
  }
  woodLight.length=sprayLight.length=0;
  const stones={position:[],normal:[],anchor:[],tint:[]},index=[];
  function rock(p,normal,anchor,rgb) {
    stones.anchor.push(...anchor);
    stones.position.push(p.x,p.y,p.z);
    stones.normal.push(normal.x,normal.y,normal.z);
    stones.tint.push(...rgb);
    return stones.position.length/3-1;
  }
  // Share the icosphere vertices across faces so fractured slabs can
  // retain a weathered edge instead of reflecting as a field of facets.
  const templates = [0,1,3].map(detail => {
    const template=new THREE.IcosahedronGeometry(1,detail),positions=template.attributes.position;
    const points=[],order=[],keys=new Map();
    for(let i=0;i<positions.count;i++) {
      const p=vector().fromBufferAttribute(positions,i);
      const key=p.toArray().map(c=>Math.round(c*1e5)).join(',');
      if(!keys.has(key)){keys.set(key,points.length);points.push(p);}
      order.push(keys.get(key));
    }
    template.dispose();
    return {points,order};
  });
  function boulder(u,v,size,site) {
    const {x,z,turn}=site??mapSite.project(u,v);
    // The original shingle stream also depends on which stones were
    // above water. Make this decision in the lake chart, before fitting.
    if(!site&&lakeHeight(u,v)<.02)return;
    const y = site?detailedHeight(x,z):height(x,z);
    const anchor = [x,y,z];
    if (size>.35&&(!site||site.altitude>-.8)) obstacles.push({x,z,radius:size*.92});
    const {points,order} = templates[size > .44 ? 2 : size > .12 ? 1 : 0];
    const axis = vector(size, size*(.49+.46*random()), size*(.58+.42*random()));
    const yaw = random() * tau-turn, vertical = vector(0,1,0);
    const tint = .68 + .4*random();
    const phase = random()*tau;
    // Intersect radial samples with oblique joint planes. A radial cut
    // leaves a single closed surface even where two planes meet.
    const slope=.49*Math.cos(phase),tilt=.32*Math.sin(phase);
    const cuts=[
      vector(slope,1,tilt).divideScalar(.72+.13*Math.sin(phase)),
      vector(1,-.14+tilt,.11).divideScalar(.77+.08*Math.cos(phase)),
      vector(-1,.22,-.28+tilt).divideScalar(.83),
      vector(.24,-.19+slope,-1).divideScalar(.79),
      vector(-.34+tilt,.25,1).divideScalar(.86),
      vector(-.63,1,.43+slope).divideScalar(.91+.14*Math.cos(phase)),
    ];
    const facets=[];
    const slab=points.map(point=>{
      const grain=Math.cos(5*point.x+phase)*Math.sin(7*point.z+phase);
      let inverse=1/(1+.1*grain),face=0;
      for(let j=0;j<cuts.length;j++){
        const d=point.dot(cuts[j]);
        if(d>inverse){inverse=d;face=j+1;}
      }
      facets.push(face);
      return point.clone().multiplyScalar((1+.025*grain)/inverse).multiply(axis).applyAxisAngle(vertical,yaw);
    });
    const normals=points.map(()=>vector(0,0,0));
    for(let i=0;i<order.length;i+=3) {
      const a=order[i],b=order[i+1],c=order[i+2];
      const n=slab[b].clone().sub(slab[a]).cross(slab[c].clone().sub(slab[a]));
      normals[a].add(n);normals[b].add(n);normals[c].add(n);
    }
    // Split only at the rim of a cleavage plane. Retain a little of the
    // area-weighted vertex normal even there for a weathered bevel.
    for(const n of cuts)n.divide(axis).applyAxisAngle(vertical,yaw).normalize();
    const cache=new Int32Array(2*points.length).fill(-1);
    const origin=vector(x,y-.07*size,z);
    function corner(i,face) {
      const key=face ? i+points.length : i;
      if(cache[key]>=0)return cache[key];
      const p=slab[i],n=normals[i].clone().normalize();
      if(face)n.lerp(cuts[face-1],.73).normalize();
      const l = strength*Math.max(0,n.dot(sun)) * .45;
      const ao = tint * (.37 + .63*clamp(p.y / axis.y + .31));
      const sky = .15 + .106 * (1 + n.y);
      const rgb = [ao * (sky + 1.14*l), ao * (sky + .018 + l), ao * (sky + .042 + .78*l)];
      return cache[key]=rock(p.clone().add(origin),n,anchor,rgb);
    }
    for(let i=0;i<order.length;i+=3) {
      const a=order[i],b=order[i+1],c=order[i+2];
      const face=facets[a]===facets[b] && facets[a]===facets[c] ? facets[a] : 0;
      index.push(corner(a,face),corner(b,face),corner(c,face));
    }
    shade.stamp(x,z,1.33*size,.53);
    const k = axis.y / Math.max(.27,sun.y);
    for (let i = 1; strength && i <= 5; i++)
      shade.stamp(x-sun.x*k*i/5,z-sun.z*k*i/5,size*(1.1-.1*i),.4*strength);
  }
  // Loose flat chips collect in small fans on the outside of the trail.
  // Sink each rim separately on the slope, sharing the trunk draw call.
  function chip(u,v,size,site) {
    const {x,z,turn}=site??mapSite.project(u,v);
    const surface=site?detailedHeight:height;
    const y=surface(x,z);
    if(!site&&lakeHeight(u,v)<.15)return;
    const anchor=[x,y,z], angle=tau*random()+turn, thin=.45+.45*random();
    const top=vector(x,y+size*(.32+.36*random()),z);
    const gain=(.66+.6*random())*shade.light(x,z), quartz=random();
    const count=5+Math.floor(random()*3),rim=[];
    for (let k=0;k<count;k++) {
      const t=tau*(k+.38*random())/count;
      const dx=size*(1+.19*random())*Math.cos(t),dz=size*thin*Math.sin(t);
      const u=x+dx*Math.cos(angle)-dz*Math.sin(angle);
      const v=z+dz*Math.cos(angle)+dx*Math.sin(angle);
      rim.push(vector(u,surface(u,v)-.012,v));
    }
    for (let k=0;k<count;k++) {
      const a=rim[k],b=rim[(k+1)%count];
      const n=b.clone().sub(top).cross(a.clone().sub(top)).normalize();
      const l=.22+.12*n.y+.35*strength*Math.max(0,n.dot(sun));
      for(const p of [a,b,top]) {
        const c=l*gain*(p===top?1:.66);
        const rgb=[c*(.94+.23*quartz),c*(.92+.10*quartz),c*(1.04-.29*quartz)];
        index.push(rock(p,n,anchor,rgb));
      }
    }
    shade.stamp(x-.24*size,z+.23*size,1.21*size,.37);
  }
  if(mapSite.atLake){
    for (const [x,z,r] of [[2.3,-4.4,.84],[1.84,-5.1,.37],[3.3,-4.6,.59],[-2.2,-4.8,.51],
      [-1.76,-4.3,.24],[-3.4,-5.2,.62],[-3.6,-9,.9],[3.7,-10,.83],[5.3,-11,1.34]]) {
      boulder(x,z,r);
      for (let i = 0; i < 6; i++)
        boulder(x+3.4*r*(random()-.5),z+3.4*r*(random()-.5),r*(.09+.33*random()));
    }
    for (let i = 0; i < 144; i++) {
      const d = 1.8 + random()**1.5 * 16;
      const x = (random() - .5) * 1.8*d + .08*d;
      boulder(x,-d,(.023 + random()**3 * .091) * (trailDistance(x,-d)<.9 ? .58 : 1));
    }
    for(let i=0;i<1180;i++) {
      const x=(random()-.5)*8, z=25-55*random(), d=trailDistance(x,z);
      if(d<.58||d>1.17)continue;
      const r=.025+.068*random()**2;
      chip(x,z,r);
      for(let k=0;k<4;k++) {
        const a=tau*random(),s=r*(1.2+random()*3.8);
        chip(x+s*Math.cos(a),z+s*Math.sin(a),(.19+.45*random())*r);
      }
    }
    // Scattered stone fans on the outer bank. Keep the walking line
    // free, and leave the underlying wet sediment visible between groups.
    for(let i=0;i<43;i++){
      const x=(random()-.5)*53,z=-21-random()*10;
      if(trailDistance(x,z)<1.9)continue;
      const r=.086+.51*random()**3;
      boulder(x,z,r);
      for(let k=0;k<8;k++){
        const a=random()*tau,d=r*(.61+random()*5.);
        chip(x+d*Math.cos(a),z+d*Math.sin(a),(.11+.38*random())*r);
      }
    }
    // Stranded shingle follows the local contour. Cluster the small stones
    // along the water's edge with a few larger blocks on the dry side.
    for(let i=0;i<118;i++) {
      const x=35*(random()-.5),z=-25-19*random(),y=lakeHeight(x,z);
      if(y<.16||y>1.16)continue;
      const dx=lakeHeight(x+.5,z)-lakeHeight(x-.5,z),dz=lakeHeight(x,z+.5)-lakeHeight(x,z-.5);
      const angle=Math.atan2(-dx,dz),c=Math.cos(angle),s=Math.sin(angle);
      const radius=.094+.32*random()**3;
      if(radius>.21 && Math.abs(x)>1.5)boulder(x,z,radius);
      for(let k=0;k<14;k++) {
        const u=radius*(random()-.5)*12,v=radius*(random()-.5)*3.;
        chip(x+u*c-v*s,z+v*c+u*s,radius*(.1+.5*random()**2));
      }
    }
  }
  for(const site of sites.stones){
    seed=site.seed;
    (site.chip?chip:boulder)(site.u,site.v,site.r,site);
  }
  // Ship raw arrays only. The worker never owns a GL resource.
  function bounds(index,attrs){
    // Three.js sorts even meshes with manual frustum culling by their
    // bounding sphere. Keep that first-draw vertex scan off the UI too.
    const shape=new THREE.BufferGeometry();
    shape.setAttribute('position',new THREE.BufferAttribute(attrs.position,3));
    shape.computeBoundingSphere();
    return {sphere:shape.boundingSphere,cells:bakeTerrainBatches(index,attrs)};
  }
  function pack(attrs,indices){
    const index=attrs.position.length/3>=65535?new Uint32Array(indices):new Uint16Array(indices);
    const buffers={};
    for(const [name,array] of Object.entries(attrs))buffers[name]=new Float32Array(array);
    return {buffers,index,...bounds(index,buffers)};
  }
  Object.assign(copse,bounds(copse.index,copse));
  const meadow=bakeMeadow(height,shade,sun,forestShadow,siteSeed,detailedHeight,habitat);
  return {pixels:shade.texture.image.data,crowns:shade.crowns,obstacles,branches:Float64Array.from(branches),source:new Float32Array(sprays),
    timber:pack(timber,wood),stones:pack(stones,index),leaves:copse,grass:meadow};
}

export function createGrove(height, sun, seconds, forestShadow, scans={}, siteSeed=0, detailedHeight=height, origin, baked, library, shoots) {
  const habitat=siteHabitat(siteSeed,origin);
  if(habitat)siteSeed=habitat.seed;
  const {pixels,crowns,obstacles,branches,source,timber,stones,leaves,grass}=
    baked??bakeGrove(height,sun,forestShadow,siteSeed,detailedHeight,origin);
  const group = new THREE.Group();
  const shade=groundShade(height,sun,pixels,crowns);
  const bark=library?.bark??surfaces();
  const needles=foliageAtlas(library);
  if(library)library.bark=bark;

  const growth = {value: 1};
  const detail={plantWind:{value:new THREE.Vector4()},plantDay:plantLight(sun),detailLimit:shoots?.limit??{value:0},shootLook:shoots?.look??{value:new THREE.Vector3()}};
  function batch(geometry, defines, texture) {
    const material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, defines, side: THREE.DoubleSide, alphaToCoverage:true,
      uniforms: {...detail,growth, [defines.SPRUCE?'foliar':'grain']: {value: texture}, sunlight:{value:sun},
        climateLift:{value:origin?.basis?snowlineLift(...origin.basis.slice(3,6)):0},
        polarCap:{value:origin?.basis?flatSnow(origin,2):0},
        slab:{value:scans.slab},fracture:{value:scans.fracture}},
    });
    const mesh = new THREE.Mesh(geometry, material);
    // The local bounds of instanced cards exclude the roots.
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  }

  const copse=createCopse(leaves,group,growth,sun,library,detail);
  function geometry({buffers,index,sphere}){
    const g=attributes(new THREE.BufferGeometry(),buffers);
    g.setIndex(new THREE.BufferAttribute(index,1));
    g.boundingSphere=new THREE.Sphere().copy(sphere);
    return g;
  }
  const trunks=geometry(timber),solid=geometry(stones);
  batch(trunks,{BARK:1},bark);
  batch(solid,{},bark);

  const fronds = new THREE.InstancedBufferGeometry();
  fronds.setAttribute('position',new THREE.Float32BufferAttribute([
    0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,1,0,0,1,0,0,1,0,0],3));
  fronds.setAttribute('uv',new THREE.Float32BufferAttribute([
    0,0,1,0,0,1,1,1,0,0,1,0,0,1,1,1],2));
  fronds.setIndex([0,1,2,2,1,3,4,5,6,6,5,7]);
  // Compact in branch order, uploading a single instance buffer only
  // on visibility changes. Fade coverage without moving a single root.
  const buffer=new THREE.InstancedInterleavedBuffer(source.slice(),15);
  buffer.setUsage(THREE.DynamicDrawUsage);
  ['start','along','across','tint','anchor'].forEach((name,i)=>{
    fronds.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,3,3*i));
  });
  fronds.instanceCount=source.length/15;
  batch(fronds,{SPRUCE:1},needles);
  const clip=new THREE.Matrix4(),frustum=new THREE.Frustum();
  const selectBranches=terrainRanges(source,buffer,branches,n=>{fronds.instanceCount=n/15;});
  const cullWood=terrainBatches(trunks,timber.cells),cullStone=terrainBatches(solid,stones.cells);
  const meadow=createMeadow(group,height,shade,sun,seconds,forestShadow,siteSeed,detailedHeight,habitat,grass,library);
  return {
    group, shadow: shade.texture, obstacles,
    collectShoots:shoots?groveShoots(leaves,source,branches,sun):null,
    placeHiker(mesh) {
      const {x,y,z}=mesh.position,project=shade.project(x,y,z);
      const p=vector(0,0,0),vertices=mesh.geometry.attributes.position;
      mesh.updateMatrix();
      // Only bake the shadow here. The articulated body follows its
      // pose in 3D and must never enter the static obstacle grid.
      for(let i=0;i<vertices.count;i+=3) {
        p.fromBufferAttribute(vertices,i).applyMatrix4(mesh.matrix);
        project(p,.067+.035*(p.y-y),.52);
      }
      shade.stamp(x,z,.37,.45);
      group.add(mesh);
    },
    update(clearance,camera,cull=true,observer=null) {
      const active=clearance<groveFar;
      // On a direct jump out of the walking view restore compacted
      // batches once. No submission or grass selection in distant views.
      if(!active&&!group.visible)return;
      group.visible=active;
      if(active)meadow.update(clearance,camera,cull,observer);
      growth.value=1-THREE.MathUtils.smoothstep(clearance,groveNear,groveFar);
      const eye=cull&&active?camera:null;
      if(eye){
        eye.updateMatrixWorld();
        frustum.setFromProjectionMatrix(clip.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse));
      }
      selectBranches(eye?frustum:null);
      copse.select(eye?frustum:null);
      cullWood(eye?frustum:null);
      cullStone(eye?frustum:null);
    },
    dispose() {
      for (const child of group.children) {
        child.geometry.dispose();
        child.material.dispose();
      }
      meadow.dispose();
      copse.dispose();
      if(!library)needles.dispose();
      shade.texture.dispose();
      if(!library)bark.dispose();
    },
  };
}
