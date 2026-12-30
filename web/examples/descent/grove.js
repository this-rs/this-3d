import {plantWindGLSL,plantLight,crownShadow} from './plant-light.js';
import {scatterFragments,fragmentShell,shellNormals} from './fragments.js';
import {createPebbles} from './pebbles.js';
import {groveShoots} from './shoots.js';
import {sunMapGLSL} from './sun-map.js';
import {bakeTerrainBatches,terrainBatches} from '../../src/terrain-batches.js';
import * as THREE from 'three';
import {noise} from '../../presentation/sea-noise.js';
import {createFoliageLight} from '../../src/foliage-light.js';
import {createMeadow,bakeMeadow} from './meadow.js';
import {plantCopse,createCopse} from './copse.js';
import {flatSnow,snowlineLift} from './biome.js';
import {footOf,siteHabitat} from './forest.js';
import {createGroundPlan,stoneFoot,stoneSourceFoot,reserveFittedStone} from './ground-plan.js';
import {slopesAround} from './treeline.js';
import {tall} from './ecology.js';
import {groveNear,groveFar} from './aerial-forest.js';
import {elevation,trailDistance} from './site.js';
import {paved,bridgehead} from './basin.js';
import {createPlacement,groveSites} from './placement.js';

const tau = Math.PI * 2;
const vector = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = x => Math.max(0, Math.min(1, x));
// Fixed in the lake chart: where, how tall, and a seed.
const lakePines=[
  [-4.2,-6.1,9.1,19414],[-6.3,-9.6,7.6,1112997148],
  [-6.9,-8.2,5.4,879473970],[-6.8,-13.1,3.8,2366813140],
  [-8.6,-14,5.8,3188953373],[10.3,-13.2,5.7,2866575223],
  [12.1,-13.8,7.1,4102250673],[9.7,-14.5,2.7,1187439870],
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

// Use the measured bounds of each stone, including loose blocks too
// small for the walker collision grid. Bin only the occupied metres and
// their fringe. The same test applies to baked and streamed plants.
function roomAround(cells,plan){
  const grid=new Map();
  for(let k=0;k<cells.length;k+=7){
    const left=cells[k+1],right=cells[k+4],near=cells[k+3],far=cells[k+6];
    if(Math.max(right-left,far-near)<.10)continue;
    for(let j=Math.floor(near-1);j<=far+1;j++)for(let i=Math.floor(left-1);i<=right+1;i++){
      const key=i+65536*j;
      let list=grid.get(key);
      if(!list)grid.set(key,list=[]);
      list.push(k);
    }
  }
  function stones(x,z){
    const list=grid.get(Math.floor(x)+65536*Math.floor(z));
    let gap=1;
    if(list)for(const k of list){
      const dx=Math.max(cells[k+1]-x,x-cells[k+4],0);
      const dz=Math.max(cells[k+3]-z,z-cells[k+6],0);
      gap=Math.min(gap,dx*dx+dz*dz);
    }
    return Math.sqrt(gap);
  }
  const room=(x,z)=>Math.max(0,plan.gap(x,z,stones(x,z)));
  // Turf goes up to the bark. `beside` is where a tuft of radius `r` is
  // that a trunk has pushed out of its way.
  return Object.assign(room,{stones,beside:plan.settle,also:plan.also});
}
// The trees of the slopes that are as near as this count too.
export const around=160;
function groundOf(...stands){
  const plan=createGroundPlan();
  for(const data of stands)if(data)for(let i=0;i<data.length;i+=16){
    const foot=footOf(data,i);
    plan.add(foot);
  }
  return plan;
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
  varying vec3 rgb;
  uniform vec3 sunlight;
  uniform vec4 plantDay;
  #ifdef BARK
    varying vec2 coord;
    varying float aspect;
    attribute vec3 tangentAxis;
  #else
    attribute float earth;
    varying vec3 weight, stone;
    varying vec3 face;
    varying float soilWeight;
  #endif
  void main() {
    vec3 p = position;
    rgb = tint;
    #ifdef BARK
      coord = uv;
      aspect=plantDay.w*dot(tangentAxis,sunlight);
    #else
      soilWeight=earth;
      stone=position*.83;
      face=normal;
      weight=normal*normal;
      weight*=weight;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
  }`;

const fragmentShader = `
  varying vec3 rgb;
  uniform sampler2D grain;
  uniform float growth;
  uniform vec4 plantDay;
  #ifdef BARK
    varying vec2 coord;
    varying float aspect;
  #else
    varying vec3 weight,stone;
    varying vec3 face;
    varying float soilWeight;
    uniform sampler2D slab,fracture;
    uniform float polarCap,climateLift;
    uniform vec3 sunlight;
    #ifdef CANOPY
      ${sunMapGLSL}
    #endif
  #endif
  void main() {
    vec3 c = rgb;
    #ifdef BARK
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
      vec3 detail=normalize(n+mix(1.31,.45,soilWeight)*(bump-n*dot(n,bump)));
      float incidence=plantDay.w*max(0.,dot(detail,sunlight));
      c*=(.47+incidence)/(.47+plantDay.w*max(0.,dot(n,sunlight)));
      float direct=1.;
      #ifdef CANOPY
        // The grain is read at .83 of the size of the world.
        vec2 spots=throughTrees(stone/.83,.12,.11);
        direct=mix(1.,spots.x,spots.y);
        c*=(.47+incidence*direct)/(.47+incidence);
      #endif
      vec2 grit=vec2(dot(pigment,vec3(.27,.59,.14)),pigment.r);
      vec2 salt=texture2D(grain,vec2(stone.x+.6*stone.z,stone.y-.75*stone.z)*4.3).rg;
      // Soil crumbs carry fine grain without quartz seams or lichen.
      vec3 soil=c*(.77+.28*salt.x+.19*salt.y);
      // Fractures follow the larger grain, flecks interrupt their edges.
      float seam=1.-smoothstep(.26,.39,grit.x+.14*(salt.x-.5));
      c*=(.12+vec3(1.23,1.47,1.72)*pigment+.32*salt.x)*(1.-.48*seam);
      // Pale grey-green lichen prefers small sheltered crevices.
      float colony=smoothstep(.71,.91,grit.y+.37*(salt.y-.5)-.08*(grit.x-.5));
      c=mix(c,c*vec3(.94,1.02,.77)+vec3(.031,.039,.014),colony);
      c=mix(c,soil,soilWeight);
      // Snow settles on the upper facets, leaving steep edges bare.
      float altitude=stone.y/.83;
      float cover=max(polarCap*smoothstep(0.,2.,altitude),smoothstep(740.,1008.,altitude-climateLift));
      // Snow settles in the joints. Sunny shoulders thaw first. Use
      // the same filtered stone scan and grain as the exposed mineral.
      float sunward=direct*plantDay.w*max(0.,dot(n,sunlight));
      float pocket=.12*seam+.22*(salt.y-.5)-.16*(grit.x-.5);
      float hold=smoothstep(.46,.86,n.y+pocket+.37*(detail.y-n.y)-.10*sunward);
      vec3 crust=normalize(mix(detail,n,.67+.25*hold));
      float beam=direct*plantDay.w*max(0.,dot(crust,sunlight));
      float scatter=.92+.08*n.y+.09*(salt.x-.5)-.06*seam;
      vec3 cap=(vec3(.41,.49,.61)+vec3(.47,.37,.22)*beam)*scatter;
      // Preserve the texture even under the full midday exposure.
      vec3 lit=plantDay.rgb*cap;
      float peak=max(lit.r,max(lit.g,lit.b)),excess=max(0.,peak-.80);
      cap*=1.-excess*excess/((excess+.20)*max(.01,peak));
      c=mix(c,cap,hold*cover);
    #endif
    gl_FragColor=vec4(plantDay.rgb*c,growth);
  }`;

function attributes(geometry, buffers) {
  for (const [name, values] of Object.entries(buffers)) {
    const n = name === 'uv' ? 2 : name === 'earth' ? 1 : 3;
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
  // Trunks first. What comes after stands beside them.
  const plan=groundOf(roots,forestShadow?.slopes??(origin&&slopesAround(sun,origin,height,roots??[],around)));
  let canopy=createFoliageLight(sun);
  const woodLight=[];
  const timber = {position: [], tint: [], anchor: [], uv: [], tangentAxis:[]}, wood = [];
  const stand=[];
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

  function pine(u,v,h,treeSeed,site){
    seed=treeSeed;
    if(!site&&lakeHeight(u,v)<.55)return;
    const {turn,...at}=site??mapSite.project(u,v);
    const settled=plan.settle(at.x,at.z,.045*tall(h));
    if(!settled)return;
    const {x,z}=settled;
    const y=height(x,z);
    const anchor=[x,y,z];
    const radius=tall(h)*(.016+.005*random());
    shade.stamp(x,z,3.8*radius,.54);
    shade.crowns.push(x,z,.29*h,.85);
    tree(anchor,h,0,turn,site?.habitat.cover??.35);
  }
  // The trees of the grove are the same grown ones as the forest's.
  // Leave a record for each, in the forest's own format.
  function tree([x,y,z],h,family,turn,cover){
    const a=turn+random()*tau;
    stand.push(x,y,z,tall(h),Math.cos(a),Math.sin(a),.86+.26*random(),1,
      .9+.25*random(),.03*(random()-.5),.03*(random()-.5),.7*(random()-.5)+2*family,1,1,1,cover);
    const foot=footOf(stand,stand.length-16);
    plan.add(foot);
    obstacles.push({x,z,radius:foot.walk});
  }
  for(const p of sites.pines)pine(p.u,p.v,p.h,p.seed,p);
  if(mapSite.atLake)for(const tree of lakePines)pine(...tree);
  seed=1133476111;

  const finishCopse=plantCopse({mapSite,sites,lakeHeight,height,sun,shade,canopy,limb,tree,plan});
  const through=canopy.bake();
  const copse=finishCopse(through);
  canopy=null;
  for(let i=0;i<woodLight.length;i+=3){
    const j=woodLight[i],light=woodLight[i+2]*Math.sqrt(through[woodLight[i+1]]);
    timber.tint[j]+=.43*light;
    timber.tint[j+1]+=.31*light;
    timber.tint[j+2]+=.19*light;
  }
  woodLight.length=0;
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
  // Fit a *grown* shell in the real terrain chart. The first projector
  // already sees its measured envelope, including asymmetric centre.
  // Bounded alternating projection of contact and path, never a fallback.
  function fitStone(at,points,site,share,minWater){
    let x=at.x,z=at.z;
    const local=stoneSourceFoot(points,at.turn);
    if(!local)return null;
    const footAt=(x,z)=>({x:x+local.x,z:z+local.z,radius:local.radius});
    const reach=2.5+2*local.radius;
    for(let k=0;k<12;k++){
      const old=footAt(x,z);
      // A tiny positive numerical margin prevents f32 rounding so a
      // projector's 0.1mm tolerance cannot become extra overlap.
      const result=plan.settleResult(old.x,old.z,old.radius+.001,share);
      if(result.state!=='produced')return null;
      x+=result.value.x-old.x;z+=result.value.z-old.z;
      if(Math.hypot(x-at.x,z-at.z)>reach)return null;
      const foot=footAt(x,z);
      const chart=mapSite.chartOf(foot.x,foot.z);
      if(chart.sign>0&&(paved(chart.u,chart.v)||bridgehead(chart.u,chart.v,chart.sign)))return null;
      if(mapSite.atLake&&foot.radius>=.1){
        const short=.45+foot.radius-trailDistance(chart.u,chart.v);
        if(short>.01){
          const to=mapSite.project(chart.u+(short+.005)*(trailDistance(chart.u+.01,chart.v)<trailDistance(chart.u-.01,chart.v)?-1:1),chart.v,chart.sign);
          x+=to.x-foot.x;z+=to.z-foot.z;
          if(Math.hypot(x-at.x,z-at.z)>reach)return null;
          continue;
        }
      }
      // Use the same receiving terrain, not a translated vertical mesh.
      const root=mapSite.chartOf(x,z);
      if(!site&&lakeHeight(root.u,root.v)<minWater)return null;
      if(plan.gap(foot.x,foot.z,2)<foot.radius*(1-share))continue;
      return {x,z,foot};
    }
    return null;
  }
  function boulder(u,v,size,site) {
    // Keep source-water rejection before consuming the shell stream.
    if(!site&&lakeHeight(u,v)<.02)return;
    const at=site??mapSite.project(u,v);
    const turn=at.turn;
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
    const slab=points.map(point=>{
      const grain=Math.cos(5*point.x+phase)*Math.sin(7*point.z+phase);
      let inverse=1/(1+.1*grain);
      for(let j=0;j<cuts.length;j++){
        const d=point.dot(cuts[j]);
        // Round the lip at the intersection of two joint planes,
        // keeping the broad flat surfaces and the original topology.
        const bevel=Math.max(0,.19-Math.abs(inverse-d));
        inverse=Math.max(inverse,d)+bevel*bevel/(4*.19);
      }
      return point.clone().multiplyScalar((1+.025*grain)/inverse).multiply(axis).applyAxisAngle(vertical,yaw);
    });
    const fitted=fitStone(at,slab,site,.3,.02);
    if(!fitted)return;
    const {x,z,foot}=fitted,bed=height(x,z),detail=detailedHeight===height?bed:detailedHeight(x,z);
    if(![bed,detail].every(Number.isFinite)||slab.some(p=>!Number.isFinite(p.y)))return;
    const y=site?detail:bed,bottom=Math.min(bed,detail),anchor=[x,y,z];
    const measured=stoneFoot(slab,anchor,x,z);
    if(!reserveFittedStone(plan,foot,measured,.3))return;
    if(size>.35&&(!site||site.altitude>-.8))obstacles.push({x:foot.x,z:foot.z,radius:foot.radius});
    const normals=points.map(()=>vector(0,0,0));
    for(let i=0;i<order.length;i+=3) {
      const a=order[i],b=order[i+1],c=order[i+2];
      const n=slab[b].clone().sub(slab[a]).cross(slab[c].clone().sub(slab[a]));
      normals[a].add(n);normals[b].add(n);normals[c].add(n);
    }
    // The centimetre walking surface fades into the underlying rings.
    // Embed the block in both, keeping the collision centre and radius.
    const origin=vector(x,bottom-.12*size,z),base=stones.position.length/3;
    for(let i=0;i<slab.length;i++){
      const p=slab[i],n=normals[i].normalize();
      const l = strength*Math.max(0,n.dot(sun)) * .45;
      const ao = tint * (.37 + .63*clamp(p.y / axis.y + .31));
      const sky = .15 + .106 * (1 + n.y);
      const rgb = [ao * (sky + 1.14*l), ao * (sky + .018 + l), ao * (sky + .042 + .78*l)];
      rock(p.add(origin),n,anchor,rgb);
    }
    for(const i of order)index.push(base+i);
    // Mobile gravel carries its occlusion on the shell. Keep strong
    // permanent shadows for rocks too large to move under a shoe.
    if(size<.095)return;
    shade.stamp(x,z,1.33*size,.53);
    const k = axis.y / Math.max(.27,sun.y);
    for (let i = 1; strength && i <= 5; i++)
      shade.stamp(x-sun.x*k*i/5,z-sun.z*k*i/5,size*(1.1-.1*i),.4*strength);
  }
  // Loose flat chips collect in small fans on the outside of the trail.
  // Sink each rim separately on the slope, sharing the stone draw call.
  function chip(u,v,size,site) {
    if(!site&&lakeHeight(u,v)<.15)return;
    const at=site??mapSite.project(u,v),turn=at.turn;
    const surface=site?detailedHeight:height;
    const angle=tau*random()+turn,thin=.45+.45*random();
    const rise=size*(.24+.28*random());
    const tint=.66+.6*random(),quartz=random();
    const count=5+Math.floor(random()*3),shell=fragmentShell(count),points=[],rim=[];
    // The full projected shell is contained in the outer rim and its
    // anchor; inner lip is a positive fraction below one even after fitting.
    // Draw the same shape parameters only once, then resample the bed at
    // each final vertex to keep it embedded in both terrain layers.
    for(let k=0;k<count;k++){
      const t=tau*(k+.38*random())/count;
      const dx=size*(1+.19*random())*Math.cos(t),dz=size*thin*Math.sin(t);
      const u=dx*Math.cos(angle)-dz*Math.sin(angle);
      const v=dz*Math.cos(angle)+dx*Math.sin(angle);
      const lift=rise*(.75+.16*Math.cos(t+angle)+.085*Math.sin(3*t));
      rim.push({x:u,z:v,t,lift});
    }
    const fitted=fitStone(at,rim,site,0,.15);
    if(!fitted)return;
    const {x,z}=fitted,y=surface(x,z),anchor=[x,y,z];
    if(!Number.isFinite(y))return;
    const gain=tint*shade.light(x,z);
    const washed=1-THREE.MathUtils.smoothstep(y,.21,.9);
    const cap=Math.min(y,detailedHeight(x,z));
    if(!Number.isFinite(cap))return;
    for(let k=0;k<count;k++){
      const {x:u,z:v,t,lift}=rim[k];
      const bed=height(x+u,z+v);
      const low=detailedHeight===height?bed:Math.min(bed,detailedHeight(x+u,z+v));
      if(!Number.isFinite(low))return;
      const lip=.59+.13*washed+.075*Math.sin(2*t+angle);
      points[k]=vector(x+u*lip,cap+lip*(low-cap)+lift,z+v*lip);
      points[k+count]=vector(x+u,low-.012,z+v);
    }
    points.push(vector(x,cap+rise,z),vector(x,cap-.015-.32*size,z));
    const foot=stoneFoot(points,anchor);
    // Final packed shell must be contained in the fitted source envelope.
    if(!reserveFittedStone(plan,fitted.foot,foot))return;
    const normals=points.map(()=>vector(0,0,0)),a=vector(),b=vector();
    shellNormals(points,normals,shell,a,b);
    const base=stones.position.length/3;
    for(let i=0;i<points.length;i++){
      const n=normals[i].normalize();
      const l=.22+.12*n.y+.35*strength*Math.max(0,n.dot(sun));
      const c=l*gain*(i===count*2?1:i<count?.88:.58);
      rock(points[i],n,anchor,[c*(.94+.23*quartz),c*(.92+.10*quartz),c*(1.04-.29*quartz)]);
    }
    for(const i of shell)index.push(base+i);
    if(size>.095)shade.stamp(x-.24*size,z+.23*size,1.21*size,.37);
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
  // Share the stone draw, culling cells, light and coverage transition.
  const first=stones.position.length/3,soil=[];
  scatterFragments(mapSite,origin,height,detailedHeight,sun,shade,plan,(p,n,anchor,rgb,earth)=>{
    soil.push(earth);
    return rock(p,n,anchor,rgb);
  },index);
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
  const solid=pack(stones,index);
  solid.buffers.earth=new Uint8Array(stones.position.length/3);
  solid.buffers.earth.set(soil,first);
  shade.room=roomAround(solid.cells,plan);
  const meadow=bakeMeadow(height,shade,sun,forestShadow,siteSeed,detailedHeight,habitat,origin);
  return {pixels:shade.texture.image.data,crowns:shade.crowns,obstacles,
    stand:new Float32Array(stand),timber:pack(timber,wood),stones:solid,leaves:copse,grass:meadow};
}

export function createGrove(height, sun, seconds, forestShadow, scans={}, siteSeed=0, detailedHeight=height, origin, baked, library, shoots, shadows, plantingMask) {
  const habitat=siteHabitat(siteSeed,origin);
  if(habitat)siteSeed=habitat.seed;
  const {pixels,crowns,obstacles,stand,timber,stones,leaves,grass}=
    baked??bakeGrove(height,sun,forestShadow,siteSeed,detailedHeight,origin);
  const group = new THREE.Group();
  const shade=groundShade(height,sun,pixels,crowns);
  const bark=library?.bark??surfaces();
  if(library)library.bark=bark;

  const growth = {value: 1};
  const detail={plantWind:{value:new THREE.Vector4()},plantDay:plantLight(sun),detailLimit:shoots?.limit??{value:0},shootLook:shoots?.look??{value:new THREE.Vector3()}};
  function batch(geometry, defines) {
    const material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, defines:{...defines,...(shadows&&{CANOPY:1})}, side: THREE.DoubleSide, alphaToCoverage:true,
      uniforms: {plantDay:plantLight(sun),growth,grain:{value:bark},sunlight:{value:sun},...shadows,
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
  const trunks=geometry(timber),solid=geometry({...stones,index:stones.index.slice()});
  const pebbles=createPebbles(solid,stones,detailedHeight,sun);
  batch(trunks,{BARK:1});
  batch(solid,{});

  const clip=new THREE.Matrix4(),frustum=new THREE.Frustum();
  const cullWood=terrainBatches(trunks,timber.cells),cullStone=terrainBatches(solid,pebbles.cells);
  shade.room=roomAround(stones.cells,groundOf(forestShadow?.roots,stand));
  const meadow=createMeadow(group,height,shade,sun,seconds,forestShadow,siteSeed,detailedHeight,habitat,grass,library,shadows,origin,plantingMask);
  return {
    group, shadow: shade.texture, obstacles, stand, room:shade.room, pebbles, trampling:meadow.trampling,planting:meadow.planting,
    collectShoots:shoots?groveShoots(leaves,sun):null,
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
      shade.texture.dispose();
      if(!library)bark.dispose();
    },
  };
}
