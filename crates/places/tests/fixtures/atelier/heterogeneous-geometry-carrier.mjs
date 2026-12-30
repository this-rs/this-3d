// Diagnostic derivation for ONE exact source asset. Not a renderer or a general
// GLB exporter. Original geometry, primitive order and owner IDs are preserved;
// geometry-only plain material slots are required by the existing static importer.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const [srcDir,outDir]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex');
const input=fs.readFileSync(path.join(srcDir,'heterogeneous-marble.glb'));
const ownerFile=fs.readFileSync(path.join(srcDir,'heterogeneous-marble-owner.json'));
const owner=JSON.parse(ownerFile);
const expect='2f356e2020caaa98ee29cf3a27eeffeb83ca46a8a273dca9fb53806af28f2928';
const assert=(x,msg)=>{if(!x)throw Error(msg)};
assert(sha(input)===expect&&owner.glb_sha256===expect,'source identity');
function glb(buf) {
  assert(buf.readUInt32LE(0)===0x46546c67&&buf.readUInt32LE(4)===2&&buf.readUInt32LE(8)===buf.length,'GLB header');
  const end=20+buf.readUInt32LE(12);assert(buf.readUInt32LE(16)===0x4e4f534a&&buf.readUInt32LE(end+4)===0x004e4942,'GLB chunks');
  const doc=JSON.parse(buf.subarray(20,end)),bin=buf.subarray(end+8);
  assert(buf.readUInt32LE(end)===bin.length,'BIN extent');return {doc,bin};
}
function bytes(pkg,ix,kind,ct,components){
  const a=pkg.doc.accessors[ix],v=pkg.doc.bufferViews[a.bufferView];
  assert(a.type===kind&&a.componentType===ct&&v.buffer===0&&!v.byteStride&&!a.sparse,'narrow accessor');
  const start=(v.byteOffset||0)+(a.byteOffset||0),n=a.count*components*(ct===5123?2:4);
  assert(start+n<=(v.byteOffset||0)+v.byteLength&&start+n<=pkg.bin.length,'accessor bounds');
  return pkg.bin.subarray(start,start+n);
}
const orig=glb(input);assert(orig.doc.meshes.length===1&&orig.doc.meshes[0].primitives.length===4,'exact single source body');
assert(orig.doc.nodes.length===1&&orig.doc.nodes[0].mesh===0,'no original geometric transform');
const ps=orig.doc.meshes[0].primitives;
const pk=ps[0].attributes.POSITION;assert(ps.every(p=>p.attributes.POSITION===pk&&Object.keys(p.attributes).length===1&&(p.mode===undefined||p.mode===4)&&!p.targets),'same original position accessor, no authored normals or pigment');
const pos=bytes(orig,pk,'VEC3',5126,3),N=pos.length/12;assert(N===26098,'position count');
const positions=Array.from({length:N},(_,i)=>[pos.readFloatLE(i*12),pos.readFloatLE(i*12+4),pos.readFloatLE(i*12+8)]);
const groups=ps.map((p,slot)=>{
  const a=orig.doc.accessors[p.indices],b=bytes(orig,p.indices,'SCALAR',a.componentType,1);
  assert([5123,5125].includes(a.componentType)&&p.material===slot,'original indices/slot');
  const indices=Array.from({length:a.count},(_,i)=>a.componentType===5123?b.readUInt16LE(i*2):b.readUInt32LE(i*4));
  const g=owner.groups[slot],m=orig.doc.materials[slot];
  assert(g.primitive===slot&&g.sampleId===m.name&&m.extras.spectralSampleId===m.name,'original owner identity');
  assert(g.sourceTriangleOrdinals.length*3===indices.length&&indices.every(i=>i<N),'source owner count');
  assert(m.pbrMetallicRoughness.roughnessFactor===.24&&m.pbrMetallicRoughness.metallicFactor===0,'exact original authored roughness');
  return {indices,ordinal:g.sourceTriangleOrdinals,id:m.name,originalMaterial:m};
});
const globalOwners=new Set();
for (const [slot,g] of groups.entries())for(const k of g.ordinal){assert(k>=0&&k<owner.triangleCount&&!globalOwners.has(k)&&owner.sourceTriangleMaterial[k]===slot,'source ordinals unique exact owner');globalOwners.add(k)}
assert(globalOwners.size===52192,'source face conservation');
const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
// Derived deterministic area-weighted normals from the FULL closed source,
// not per material slot. Original has no NORMAL. Spectral witness consumes
// geometric normals, but the canonical static carrier requires NORMAL.
const sums=positions.map(()=>[0,0,0]);
for(const g of groups)for(let k=0;k<g.indices.length;k+=3){const f=g.indices.slice(k,k+3),[a,b,c]=f.map(i=>positions[i]),n=cross(sub(b,a),sub(c,a));assert(n.some(x=>x!==0),'nondegenerate original triangle');for(const i of f)for(let j=0;j<3;j++)sums[i][j]+=n[j]}
const norms=sums.map(n=>{const m=Math.hypot(...n);assert(m>0&&Number.isFinite(m),'derived unit normal');return n.map(v=>Math.fround(v/m))});
const chunks=[],views=[],accessors=[],primitives=[],map=[];
let length=0;
function add(buf,target,type,ct,count){
  assert(length%4===0&&buf.length%4===0,'packed alignment');
  const view=views.length;views.push({buffer:0,byteOffset:length,byteLength:buf.length,target});
  chunks.push(buf);length+=buf.length;const ix=accessors.length;accessors.push({bufferView:view,byteOffset:0,componentType:ct,count,type});return ix;
}
let derivedV=0;
for(const [slot,g] of groups.entries()){
  const used=Array.from(new Set(g.indices)).sort((a,b)=>a-b), remap=new Map(used.map((id,k)=>[id,k]));
  const p=Buffer.alloc(used.length*12),n=Buffer.alloc(used.length*12),i=Buffer.alloc(g.indices.length*4);
  for(const [k,id] of used.entries()){
    pos.copy(p,k*12,id*12,id*12+12); // preserve exact original f32 bits
    for(let d=0;d<3;d++)n.writeFloatLE(norms[id][d],k*12+d*4);
  }
  g.indices.forEach((v,k)=>i.writeUInt32LE(remap.get(v),k*4));
  const a=add(p,34962,'VEC3',5126,used.length),b=add(n,34962,'VEC3',5126,used.length),c=add(i,34963,'SCALAR',5125,g.indices.length);
  primitives.push({attributes:{POSITION:a,NORMAL:b},indices:c,material:slot,mode:4});
  derivedV+=used.length;
  for(let k=0;k<g.ordinal.length;k++)map.push([g.ordinal[k],slot]);
}
assert(derivedV<=120000&&map.length===52192,'existing static admission budgets');
const doc={asset:{version:"2.0"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives}],
  materials:groups.map((_,k)=>({name:'slot-'+k,pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:1}})),
  buffers:[{byteLength:length}],bufferViews:views,accessors};
const j0=Buffer.from(JSON.stringify(doc));const j=Buffer.concat([j0,Buffer.alloc((4-j0.length%4)%4,0x20)]);
const head=Buffer.alloc(20);head.writeUInt32LE(0x46546c67,0);head.writeUInt32LE(2,4);head.writeUInt32LE(20+j.length+8+length,8);head.writeUInt32LE(j.length,12);head.writeUInt32LE(0x4e4f534a,16);
const bh=Buffer.alloc(8);bh.writeUInt32LE(length,0);bh.writeUInt32LE(0x004e4942,4);
const derived=Buffer.concat([head,j,bh,...chunks]),again=glb(derived);
let exactCorners=0,exactFaces=0;
for(const [slot,g] of groups.entries()){
  const p=again.doc.meshes[0].primitives[slot],buf=bytes(again,p.attributes.POSITION,'VEC3',5126,3),ix=bytes(again,p.indices,'SCALAR',5125,1);
  assert(p.material===slot,'derived slot order');
  for(let k=0;k<g.indices.length;k++){
    const a=ix.readUInt32LE(k*4),b=g.indices[k];
    assert(buf.subarray(a*12,a*12+12).equals(pos.subarray(b*12,b*12+12)),'oriented corner changed');
    exactCorners++;
  }
  exactFaces+=g.ordinal.length;
}
const derivedSha=sha(derived);
const receipt={
  version:'exact-source-geometry-carrier-v1',sourceGLBSHA256:expect,sourceOwnerSHA256:sha(ownerFile),canonicalGLBSHA256:derivedSha,
  originalVertices:N,canonicalVertices:derivedV,triangles:exactFaces,orientedCornersExact:exactCorners,
  canonicalMaterialMeaning:'Geometry carrier only, neutral slot-N importer profile. Original sample IDs and authored roughness remain explicit in this receipt; no RGB inference or measured BRDF.',
  normals:'Original GLB has no NORMAL. Derived full shared-source area-weighted geometric normals, f32, duplicated identically over split material slots. This changes/creates only explicitly declared derived attributes, not any source corner.',
  slots:groups.map((g,slot)=>({slot,sampleID:g.id,sourceMaterial:g.originalMaterial,sourceTriangleCount:g.ordinal.length})),
  canonicalOrdinalToSourceAndSlot:map
};
fs.mkdirSync(outDir,{recursive:true});
fs.writeFileSync(path.join(outDir,'heterogeneous-marble-geometry-carrier.glb'),derived);
fs.writeFileSync(path.join(outDir,'heterogeneous-marble-geometry-carrier-receipt.json'),JSON.stringify(receipt));
console.log(JSON.stringify({...receipt,canonicalOrdinalToSourceAndSlot:map.length},null,2));
