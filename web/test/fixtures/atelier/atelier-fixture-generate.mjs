// Generate immutable, texture-free native atelier source assets in an empty scratch directory.
// For existing #476 CI; no renderer, no network, no external assets, no repository writes.
// Usage: node web/authoring/atelier-fixture-generate.mjs <fixture-source-dir> <new-asset-dir>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {cookStaticMeshGlb} from '../../../authoring/mesh-asset.js';

const [inputArg, outputArg, ...extra] = process.argv.slice(2);
assert(inputArg && outputArg && extra.length===0, 'fixture source and new asset directory required');
const input = path.resolve(inputArg), out = path.resolve(outputArg);
const wood = fileURLToPath(new URL('./wood-volume-board-catalog-witness.mjs', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = p => fs.readFileSync(p);
function checked(p, expected) {
  const b = read(p);
  assert.equal(sha(b), expected, p);
  return b;
}
const once = (p,b) => fs.writeFileSync(p,b,{flag:'wx'});
const json = (p,v) => once(p,JSON.stringify(v,null,2)+'\n');
const pinned = {
  'heterogeneous-marble.mjs':'a4b63f9c9689180b0bd90075e96d30650aa3395000bd82036005ae8da248585c',
  'heterogeneous-geometry-carrier.mjs':'2141d9ea4dfd2dc650580b3a5a7c1d15dedc5673bfaea193d5e5c1efec2be558',
  'geology-carriers.mjs':'82178e3fcdc302fc92fcdc0df67cadc50eafa67b1340309e6fe79f7f0117efe6',
  'material-geology-coupons-source.jsbody':'2002c015ddaa3d1447481580725e3ec687f552ef1fa1eb9bb90eada54c7dbc93',
  'material-geometry-v3-source.jsbody':'aeba8e39b618191271bd691943787b1bfaf38de7d67b16413c6f19ee69447853',
  'prior-4-rock-spectra.json':'5280d46c5774db1d51dda56d9db7ece3756550a6e25bcf2801dbe494bd9eee8e',
  'constituents-spectra.json':'7f2ed19f303e6e0ca8c99b11852abdacaf5b9adcf9a17fd16f7cbe4417f7273d',
  'd65-cie21.json':'83c592635bdcdfaca48836ffc70b2aa957a5cac9f07df350ac7a12423e64f004'
};
const woodSHA='5d1e90cb8d25f399c7aa4992a119c5128b9b995ae26f35028fa17b2392236124';
for(const [name,digest] of Object.entries(pinned)) checked(path.join(input,name),digest);
checked(wood,woodSHA);
assert(!fs.existsSync(out), 'asset output must be new');
fs.mkdirSync(out);
const ord = path.join(out,'hetero-original'), carrier = path.join(out,'hetero-carrier');
fs.mkdirSync(ord); fs.mkdirSync(carrier);
function run(name, script, args, cwd) {
  let r=spawnSync(process.execPath,[script,...args],{cwd,encoding:'utf8',timeout:40_000,maxBuffer:2_000_000});
  once(path.join(out,name+'.log'),(r.stdout??'')+(r.stderr??''));
  assert.equal(r.status,0,name+': '+(r.error??r.signal??r.stderr??''));
}
function verifyGlb(b,name,expectedSHA) {
  assert.equal(sha(b),expectedSHA,name);
  assert.equal(b.readUInt32LE(0),0x46546c67);assert.equal(b.readUInt32LE(4),2);
  assert.equal(b.readUInt32LE(8),b.length);
  const end=20+b.readUInt32LE(12);assert.equal(b.readUInt32LE(16),0x4e4f534a);
  const d=JSON.parse(b.subarray(20,end));
  assert.equal(b.readUInt32LE(end+4),0x004e4942);
  assert.equal(b.readUInt32LE(end),b.length-end-8);
  assert.equal(d.images?.length??0,0,'no image textures '+name);
  assert.equal(d.textures?.length??0,0,'no textures '+name);
  assert(d.buffers.every(v=>v.uri===undefined),'no external buffer URI '+name);
  const triangles=d.meshes.flatMap(m=>m.primitives).reduce((n,p)=>{assert.equal(p.mode??4,4);return n+d.accessors[p.indices].count/3},0);
  assert(Number.isSafeInteger(triangles)&&triangles>0);
  return {name,sha256:expectedSHA,bytes:b.length,triangles,geometryOnly:true};
}
const assets=[];
run('hetero-source',path.join(input,'heterogeneous-marble.mjs'),[],ord);
const rawSHA='2f356e2020caaa98ee29cf3a27eeffeb83ca46a8a273dca9fb53806af28f2928',ownerSHA='804b3e8c548a9bd898e2b7f37e4b29250a40b9b73998c9116e3ab23703eedf70';
verifyGlb(checked(path.join(ord,'heterogeneous-marble.glb'),rawSHA),'heterogeneous source',rawSHA);
checked(path.join(ord,'heterogeneous-marble-owner.json'),ownerSHA);
run('hetero-carrier',path.join(input,'heterogeneous-geometry-carrier.mjs'),[ord,carrier],out);
const hetero=checked(path.join(carrier,'heterogeneous-marble-geometry-carrier.glb'),'eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec');
once(path.join(out,'marble-heterogeneous.glb'),hetero);
assets.push({...verifyGlb(hetero,'marble-heterogeneous.glb','eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec'),rawSHA,ownerSHA});
const carrierReceiptSHA=sha(read(path.join(carrier,'heterogeneous-marble-geometry-carrier-receipt.json')));
const originalReceiptSHA=sha(read(path.join(ord,'heterogeneous-marble-receipt.json')));
fs.rmSync(ord,{recursive:true});fs.rmSync(carrier,{recursive:true});

// Exact original authored mesh generation, no studio textures imported into GLB.
const geology=Function(checked(path.join(input,'material-geology-coupons-source.jsbody'),pinned['material-geology-coupons-source.jsbody']).toString('utf8'))();
const checks=Function(checked(path.join(input,'material-geometry-v3-source.jsbody'),pinned['material-geometry-v3-source.jsbody']).toString('utf8'))();
const {scenes}=geology.scenes({version:'2',materials:[],nodes:[]},checks.verify);
const trip=v=>Array.from({length:v.length/3},(_,i)=>v.slice(3*i,3*i+3));
const simpleScenes=path.join(out,'simple-scenes'),simpleIndependent=path.join(out,'simple-independent');
fs.mkdirSync(simpleScenes);fs.mkdirSync(simpleIndependent);
for(const kind of ['marble','limestone']) once(path.join(simpleScenes,kind+'.scene.json'),scenes[kind]);
run('simple-independent',path.join(input,'geology-carriers.mjs'),[simpleScenes,simpleIndependent],out);
for(const [kind,digest,triangles] of [
  ['marble','be5b504badd109b98126373a3ef938f5dd016c1496ed29fc2489de66903eb23b',480],
  ['limestone','2e1adcde763bc01550d4b070c482a5ab65ae46d46f3e112de57408047f4f07de',3968]
]) {
  const scene=JSON.parse(scenes[kind]),mesh=scene.nodes.find(n=>n.id===kind).mesh;
  const bytes=Buffer.from(cookStaticMeshGlb({positions:trip(mesh.positions),faces:trip(mesh.indices).map(vertices=>({vertices,material:0}))}));
  const receipt=verifyGlb(bytes,kind+'.glb',digest);assert.equal(receipt.triangles,triangles);
  const independent=checked(path.join(simpleIndependent,kind+'.glb'),digest);
  assert(bytes.equals(independent),kind+' native cook differs from independent carrier');
  once(path.join(out,kind+'.glb'),bytes);assets.push({...receipt,independentCarrierSHA256:sha(independent)});
}
fs.rmSync(simpleScenes,{recursive:true});fs.rmSync(simpleIndependent,{recursive:true});
run('wood',wood,[path.join(out,'wood-fine.glb')],out);
assets.push(verifyGlb(read(path.join(out,'wood-fine.glb')),'wood-fine.glb','ff4bec21fd59be9464ba847424ee333090cdb5a9c3093027d173739ce1dc834a'));
assert.deepEqual(assets.map(a=>a.triangles),[52192,480,3968,81920]);

// Independent linear RGB projection from pinned measured spectral data;
// source uses these rounded diffuse-only coefficients, not measured BRDF.
const grid=JSON.parse(read(path.join(input,'d65-cie21.json')));
assert.equal(grid.sourceSHA256,'94aa390438a09038430bdd950db17fd1512b079db6dc1a38f88c0b44ab19f240');
const rows=grid.rows, wavelengths=rows.map(r=>r.wavelengthNm);
assert.deepEqual(wavelengths,Array.from({length:21},(_,i)=>380+20*i));
for(const row of rows) assert(Number.isFinite(row.weight)&&row.weight>=0&&row.observerXYZ.length===3&&row.observerXYZ.every(v=>Number.isFinite(v)&&v>=0));
const whiteXYZ=[0,1,2].map(k=>rows.reduce((s,r)=>s+r.weight*r.observerXYZ[k],0));
assert(Math.abs(whiteXYZ[1]-1)<1e-12);
const tables=['prior-4-rock-spectra.json','constituents-spectra.json'].map(n=>JSON.parse(read(path.join(input,n))));
for(const t of tables) assert.deepEqual(t.grid_nm,wavelengths);
const samples=tables.flatMap(t=>t.samples);
const expected=[
 ['marble_HS102_dolomitic',[.71882110,.70242341,.70123925]],
 ['calcite_HS48_mineral',[.88756374,.83366651,.79572550]],
 ['calcite_dolomite_AMX8',[.83870515,.82040548,.81096232]],
 ['ferroan_dolomite_ML97_3',[.56037973,.54781255,.50356635]],
 ['limestone_CU02_11A_weathered',[.21853033,.18742748,.15493637]]
];
const matrix=[[3.2404542,-1.5371385,-.4985314],[-.969266,1.8760108,.041556],[.0556434,-.2040259,1.0572252]];
const projection=expected.map(([id,want])=>{
  const matches=samples.filter(s=>s.id===id);assert.equal(matches.length,1,id);
  const rho=matches[0].rho;assert.equal(rho.length,21);assert(rho.every(v=>Number.isFinite(v)&&v>=0&&v<=1),id);
  const xyz=[0,1,2].map(k=>rows.reduce((s,r,i)=>s+rho[i]*r.weight*r.observerXYZ[k],0));
  const linearRGB=matrix.map(a=>a.reduce((s,v,k)=>s+v*xyz[k],0));
  assert.deepEqual(linearRGB.map(v=>Number(v.toFixed(8))),want,id);
  return {id,xyz,linearRGB,roundedRGB:want};
});
json(path.join(out,'atelier-fixture-manifest.json'),{schema:'atelier-fixture/1',node:process.version,pinned,woodSHA,assets,originalReceiptSHA,carrierReceiptSHA,whiteXYZ,projection,
  limits:'Synthetic source morphology and authored roughness; measured diffuse spectrum projection only. No external images, no whole BRDF or photoreal claim.'});
console.log(JSON.stringify({assets,projection},null,2));
