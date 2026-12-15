import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {applyStackRequest,cookStaticMeshGlb,cookStaticMeshGlbParts,meshEditRequest,toStaticMesh} from '@this-rs/3d/mesh-authoring';
import {ASSET_LIMITS, createAssetCatalog, inspectLocalGlb} from '../src/asset-catalog.js';
import {buildSceneV2WithAssets} from '../src/scene-v2.js';

const mesh={
  positions:[[0,0,0],[1,0,0],[1,1,0],[0,1,0]],
  faces:[{vertices:[0,1,2],uv:[[0,0],[1,0],[1,1]]},{vertices:[0,2,3],uv:[[.25,0],[1,1],[0,1]]}],
};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const entry=(bytes)=>({id:'sculpt',sha256:sha(bytes),bytes,license:'CC0-1.0',provenance:'mesh-asset test'});
test('a deterministic static asset keeps UV seams, renders by reference, and never enters scene JSON',async()=>{
  const cooked=cookStaticMeshGlb(mesh);
  deepEqual(cooked,cookStaticMeshGlb(structuredClone(mesh)));
  const stats=inspectLocalGlb(cooked);
  equal(stats.triangles,2);
  equal(stats.vertices,5);
  deepEqual(stats.clips,[]);
  const catalog=await createAssetCatalog([entry(cooked)]);
  deepEqual(new Uint8Array(catalog.read('sculpt')),cooked);
  const scene={version:'2',nodes:[{id:'one',asset:'sculpt'}, {id:'two',asset:'sculpt',position:[3,0,0]}]};
  ok(!JSON.stringify(scene).includes('vertices'));
  const built=await buildSceneV2WithAssets(scene,{assetCatalog:catalog});
  try{
    const first=[],second=[];
    built.objects.get('one').traverse(o=>{if(o.isMesh)first.push(o);});
    built.objects.get('two').traverse(o=>{if(o.isMesh)second.push(o);});
    equal(first.length,1);equal(second.length,1);
    equal(first[0].geometry.index.count,6);
    deepEqual([...first[0].geometry.getAttribute('normal').array],[0,0,1,0,0,1,0,0,1,0,0,1,0,0,1]);
    deepEqual([...first[0].geometry.getAttribute('uv').array],[0,0,1,0,1,1,.25,0,0,1]);
    deepEqual(built.objects.get('two').position.toArray(),[3,0,0]);
    ok(first[0]!==second[0]);
  }finally{built.dispose();}
  await rejects(createAssetCatalog([{...entry(cooked),sha256:'0'.repeat(64)}]),/hash mismatch/);
});

test('rejects source excess, malformed input, and geometry collapsed in float32',()=>{
  throws(()=>cookStaticMeshGlb({...mesh,faces:new Array(ASSET_LIMITS.triangles+1)}),/source geometry budget/);
  throws(()=>cookStaticMeshGlb({...mesh,positions:Array(ASSET_LIMITS.vertices+1)}),/source geometry budget/);
  throws(()=>cookStaticMeshGlb({...mesh,faces:[{vertices:[0,1,9]}]}),/indices/);
  throws(()=>cookStaticMeshGlb({...mesh,faces:[{vertices:[0,1,2],uv:Array(3)}]}),/UV/);
  throws(()=>cookStaticMeshGlb({...mesh,faces:[{vertices:[0,1,2]},{vertices:[0,2,3],uv:mesh.faces[1].uv}]}),/mixed UV/);
  throws(()=>cookStaticMeshGlb({...mesh,faces:[{vertices:[0,1,2],material:-1}]}),/material/);
  throws(()=>cookStaticMeshGlb({...mesh,positions:[[1e10,0,0],[1e10+1,0,0],[1e10,1,0],[0,1,0]]}),/float32/);
  throws(()=>cookStaticMeshGlb({...mesh,positions:[[1e40,0,0],...mesh.positions.slice(1)]}),/position/);
});

test('counts distinct corner UVs against the expanded render geometry budget',()=>{
  const n=Math.floor(ASSET_LIMITS.vertices/3);
  const faces=Array.from({length:n+1},(_,i)=>({vertices:[0,1,2],uv:[[i,0],[i,1],[i,2]]}));
  throws(()=>cookStaticMeshGlb({positions:mesh.positions,faces}),/expanded vertex budget/);
});


test('two host-authored patches carry 200,000 triangles through the same bounded scene builder',async()=>{
  // Manual partition is a fixture, not an automatic mesh partitioner.
  function patch(firstRow,rows){
    const columns=250,positions=[],faces=[];
    for(let y=0;y<=rows;y++)for(let x=0;x<=columns;x++){
      const row=y+firstRow;
      positions.push([x/100,row/100,(x%10)*(row%10)/1e4]);
    }
    for(let y=0;y<rows;y++)for(let x=0;x<columns;x++){
      const i=y*(columns+1)+x, j=i+columns+1;
      faces.push({vertices:[i,i+1,j+1]},{vertices:[i,j+1,j]});
    }
    return cookStaticMeshGlb({positions,faces});
  }
  const first=entry(patch(0,264)),second={...entry(patch(264,136)),id:'sculpt-b'};
  const catalog=await createAssetCatalog([first,second]);
  const scene={version:'2',nodes:[{id:'one',asset:first.id},{id:'two',asset:second.id}]};
  const built=await buildSceneV2WithAssets(scene,{assetCatalog:catalog});
  let footprint;
  try{
    const indexes=[];
    for(const id of ['one','two']){
      built.objects.get(id).traverse(o=>{if(o.isMesh)indexes.push(o.geometry.index.array);});
    }
    ok(indexes[0] instanceof Uint32Array);ok(indexes[1] instanceof Uint16Array);
    deepEqual(indexes.map(a=>a.length/3),[132000,68000]);
    ok(JSON.stringify(scene).length<120);
    footprint=built.footprint.geometryBufferBytes;
    ok(footprint>0);
  }finally{built.dispose();}
  await rejects(buildSceneV2WithAssets(scene,{assetCatalog:catalog,limits:{geometryBufferBytes:footprint-1}}),
    /exceeds geometryBufferBytes/);
});

test('automatic partitions keep boundary positions, UVs and global normals',async()=>{
  const edited={...mesh,positions:[[0,0,0],[1,0,0],[1,1,0],[0,1,.6]]};
  const parts=cookStaticMeshGlbParts(edited,{facesPerPart:1});
  equal(parts.length,2);
  deepEqual(parts,cookStaticMeshGlbParts(edited,{facesPerPart:1}));
  throws(()=>cookStaticMeshGlbParts(edited,{facesPerPart:0}),/partition count/);
  throws(()=>cookStaticMeshGlb({...edited,morphs:[]}),/unsupported mesh fields/);
  throws(()=>cookStaticMeshGlbParts({...edited,faces:[{...edited.faces[0],skin:[]}]}),/unsupported face fields/);
  const bytes=[cookStaticMeshGlb(edited),...parts];
  const rows=bytes.map((data,i)=>({...entry(data),id:'part-'+i}));
  const assets=await createAssetCatalog(rows);
  const nodes=rows.map(({id})=>({id,asset:id}));
  const built=await buildSceneV2WithAssets({version:'2',nodes},{assetCatalog:assets});
  try {
    const meshes=rows.map(({id})=>built.assets.get(id).root.getObjectByProperty('isMesh',true));
    const attrs=(o,attr)=>Array.from(o.geometry.getAttribute(attr).array);
    const normals=attrs(meshes[0],'normal');
    // Vertex 0 is present in both parts with different UVs. Its normal must
    // use both noncoplanar faces. A per-part normal accumulator fails here.
    ok(normals[0]!==0||normals[1]!==0);
    deepEqual(attrs(meshes[1],'normal').slice(0,3),normals.slice(0,3));
    deepEqual(attrs(meshes[2],'normal').slice(0,3),normals.slice(0,3));
    deepEqual(attrs(meshes[1],'position').slice(0,3),attrs(meshes[2],'position').slice(0,3));
    deepEqual(attrs(meshes[1],'uv').slice(0,2),[0,0]);
    deepEqual(attrs(meshes[2],'uv').slice(0,2),[.25,0]);
  } finally {built.dispose();}
});

test('explicit crease normals survive UV/material separation and GLB part boundaries',async()=>{
  // Right-angle hinge: the two faces have exact analytic normals +Z and +Y.
  const hinge={positions:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]],faces:[
    {vertices:[0,1,2],uv:[[0,0],[1,0],[0,1]]},
    {vertices:[1,0,3],material:1,uv:[[1,0],[.25,0],[0,1]]},
  ]};
  const creases=[[0,1]], original=structuredClone(hinge);
  const smooth=cookStaticMeshGlb(hinge);
  const hard=cookStaticMeshGlb(hinge,{creases});
  deepEqual(cookStaticMeshGlb(hinge,{creases:[]}),smooth);
  deepEqual(cookStaticMeshGlb(hinge,{creases:[[1,0]]}),hard);
  const parts=cookStaticMeshGlbParts(hinge,{facesPerPart:1,creases});
  deepEqual(hinge,original);
  const rows=[smooth,hard,...parts].map((data,i)=>({...entry(data),id:'hinge-'+i}));
  const assets=await createAssetCatalog(rows);
  const built=await buildSceneV2WithAssets({version:'2',nodes:rows.map(({id})=>({id,asset:id}))},{assetCatalog:assets});
  try {
    const normals=rows.map(({id})=>{
      const out=[];
      built.assets.get(id).root.traverse(o=>{if(o.isMesh)out.push([...o.geometry.getAttribute('normal').array]);});
      return out;
    });
    for(const n of normals[0])for(const x of [n[1],n[2],n[4],n[5]])ok(Math.abs(x-Math.SQRT1_2)<1e-6);
    deepEqual(normals[1],[[0,0,1,0,0,1,0,0,1],[0,1,0,0,1,0,0,1,0]]);
    deepEqual(normals[2],[normals[1][0]]);
    deepEqual(normals[3],[normals[1][1]]);
  } finally {built.dispose();}
  throws(()=>cookStaticMeshGlb(hinge,{creases:[[0,1],[1,0]]}),/duplicate crease/);
  throws(()=>cookStaticMeshGlb(hinge,{creases:[[2,3]]}),/not a mesh edge/);
  throws(()=>cookStaticMeshGlb(hinge,{creases:[[0,9]]}),/invalid crease/);
  throws(()=>cookStaticMeshGlb({...hinge,faces:[...hinge.faces,{vertices:[0,1,3]}]},{creases}),/non-manifold/);
});

test('editor requests are built, bounded, and documents convert to the cook input',()=>{
  const stack=JSON.parse(applyStackRequest([{op:'box'},{op:'sculpt',brush:'smooth',center:[0,0,0],radius:1}],{dryRun:true}));
  equal(stack.version,1);equal(stack.operation.kind,'apply_stack');equal(stack.operation.dry_run,true);
  equal(stack.mesh,undefined);
  throws(()=>applyStackRequest([]),/1 to 64/);
  throws(()=>applyStackRequest(Array.from({length:65},()=>({op:'box'}))),/1 to 64/);
  throws(()=>applyStackRequest([{kind:'box'}]),/"op"/);
  deepEqual(JSON.parse(meshEditRequest({kind:'operations'})),{version:1,operation:{kind:'operations'}});
  throws(()=>meshEditRequest({}),/kind/);
  const doc={positions:[[0,0,0],[1,0,0],[1,1,0]],faces:[{vertices:[0,1,2],material:3,marks:1}],sharp_edges:[[0,1,255]],colors:[[1,1,1,1],[1,1,1,1],[1,1,1,1]]};
  const {mesh:triangles,creases}=toStaticMesh(doc);
  deepEqual(creases,[[0,1]]);
  equal(cookStaticMeshGlb(triangles,{creases}).length>0,true);
  throws(()=>toStaticMesh({positions:doc.positions,faces:[{vertices:[0,1,2,0]}]}),/triangulate/);
});

test('authored RGBA and corner normals survive seams, creases, and partitions',async()=>{
  const colors=[[1,0,0,.5],[0,1,0,1],[0,0,1,1],[1,1,0,1]];
  const doc={positions:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]],colors,
    normals:[[[1,0,0],[1,0,0],[1,0,0]],[[0,-1,0],[0,-1,0],[0,-1,0]]],
    sharp_edges:[[0,1,255]],
    faces:[{vertices:[0,1,2],uv:[[0,0],[1,0],[0,1]]},{vertices:[1,0,3],uv:[[1,0],[0,0],[0,1]]}]};
  const original=structuredClone(doc);
  const a=toStaticMesh(doc);
  const whole=cookStaticMeshGlb(a.mesh,a);
  const parts=cookStaticMeshGlbParts(a.mesh,{...a,facesPerPart:1});
  // No explicit crease and identical UVs along the common edge: the
  // authored corner normal alone must force two independently packed corners.
  const uncreased=cookStaticMeshGlb(a.mesh);
  const rows=[whole,...parts,uncreased].map((data,i)=>({...entry(data),id:'authored-'+i}));
  const assets=await createAssetCatalog(rows);
  const built=await buildSceneV2WithAssets({version:'2',nodes:rows.map(({id})=>({id,asset:id}))},{assetCatalog:assets});
  try {
    const geos=rows.map(({id})=>built.assets.get(id).root.getObjectByProperty('isMesh',true).geometry);
    const attr=(geo,key)=>Array.from(geo.getAttribute(key).array);
    for(const g of geos)equal(g.getAttribute('color')?.itemSize,4);
    deepEqual(attr(geos[0],'color'),[...attr(geos[1],'color'),...attr(geos[2],'color')]);
    deepEqual(attr(geos[0],'normal'),[...attr(geos[1],'normal'),...attr(geos[2],'normal')]);
    deepEqual(attr(geos[1],'color'),[...colors[0],...colors[1],...colors[2]]);
    deepEqual(attr(geos[2],'color'),[...colors[1],...colors[0],...colors[3]]);
    deepEqual(attr(geos[1],'normal'),doc.normals[0].flat());
    deepEqual(attr(geos[2],'normal'),doc.normals[1].flat());
    deepEqual(attr(geos[3],'normal'),attr(geos[0],'normal'));
    deepEqual(attr(geos[3],'color'),attr(geos[0],'color'));
  } finally {built.dispose();}
  deepEqual(doc,original);
  throws(()=>cookStaticMeshGlb({...a.mesh,colors:[[1,0,0,1]]}),/color/);
  throws(()=>cookStaticMeshGlb({...a.mesh,faces:[{...a.mesh.faces[0],normals:[[0,0,0],[1,0,0],[1,0,0]]}]}),/normal/);
});
