import init,{editMesh} from './wasm/mesh_edit.js';
import {Group} from 'three';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {buildSceneV2WithAssets,mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createWorld} from '../../src/world.js';
import {createAssetLod} from '../../src/asset-lod.js';
import {cookStaticMeshGlb,cookStaticMeshGlbParts} from '../../authoring/mesh-asset.js';

const status=document.querySelector('[role=status]');
const canvas=document.querySelector('canvas');
const encoder=new TextEncoder(),decoder=new TextDecoder();
function edit(mesh,operation,limits){
  return JSON.parse(decoder.decode(editMesh(encoder.encode(JSON.stringify({version:1,mesh,operation,limits})))));
}
function grid(n) {
  const positions=[],faces=[];
  for(let z=0;z<=n;z++)for(let x=0;x<=n;x++)positions.push([x/n*4-2,0,z/n*4-2]);
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const a=z*(n+1)+x, b=a+1, c=a+n+1, d=c+1;
    faces.push({vertices:[a,c,b]},{vertices:[b,c,d]});
  }
  return {positions,faces};
}
const maxY=mesh=>mesh.positions.reduce((top,p)=>Math.max(top,p[1]),-Infinity);
const polygonCount=root=>{
  let count=0;
  root.traverseVisible(node=>{
    if(node.isMesh)count+=(node.geometry.index?.count??node.geometry.attributes.position.count)/3;
  });
  return count;
};
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  byte=>byte.toString(16).padStart(2,'0')).join('');

async function witness(){
  await init();
  const base=grid(40);
  const brush={kind:'sculpt',center:[0,0,0],radius:1.55,displacement:[0,.95,0]};
  const high=edit(base,{kind:'subdivide',levels:3});
  const editedHigh=edit(high,brush);
  const medium=edit(base,{kind:'subdivide',levels:2});
  const detailed=edit(medium,brush);
  const distant=edit(base,brush);
  let excessEdited=false,excessCooked=false;
  try{edit(base,{kind:'subdivide',levels:4});}catch{excessEdited=true;}
  try{cookStaticMeshGlb(editedHigh);}catch{excessCooked=true;}
  const parts=cookStaticMeshGlbParts(editedHigh);
  const nearIds=parts.map((_,i)=>'near-'+i);
  const packed=[['flat',cookStaticMeshGlb(base)],['far',cookStaticMeshGlb(distant)],
    ['medium',cookStaticMeshGlb(detailed)],...parts.map((bytes,i)=>[nearIds[i],bytes])];
  const rows=await Promise.all(packed.map(async([id,bytes])=>({
    id,bytes,sha256:await hash(bytes),license:'CC0-1.0',provenance:'Synthetic this-3d mesh authoring witness',
  })));
  const repeatHash=await Promise.all(cookStaticMeshGlbParts(editedHigh).map(hash));
  const assetCatalog=await createAssetCatalog(rows);
  const source={
    format:'this.world/1',
    scene:{version:'2',camera:{kind:'orthographic',position:[5,4,6],target:[0,.25,0],left:-3,right:3,bottom:-2,top:2},
      lights:[{kind:'ambient',color:'#ffffff',intensity:1},{kind:'directional',color:'#ffffff',intensity:3,direction:[-3,-6,-2]}],
      nodes:[{id:'floor',asset:'flat'},{id:'probe',primitive:{kind:'sphere',radius:.1},position:[0,1.3,0]}]},
    simulation:{bodies:[{id:'floor',mode:'fixed',shape:{kind:'box',halfExtents:[2,.1,2]}},
      {id:'probe',mode:'dynamic',shape:{kind:'sphere',radius:.1}}]},
  };
  const doc=ids=>({version:'2',nodes:ids.map(asset=>({id:asset,asset}))});
  const view=await mountSceneV2WithAssets(canvas,source.scene,{assetCatalog});
  const worlds=[],candidates=[];
  let lod,ready=false;
  const dispose=()=>{
    lod?.dispose();
    for(const world of worlds)world.dispose();
    for(const candidate of candidates)candidate.dispose();
    view.dispose();
  };
  try {
    view.resize(360,240,1);
    const open=async()=>{const world=await createWorld(source,{assetCatalog});worlds.push(world);return world;};
    const world=await open(), reference=await open();
    const stableRoot=view.objects.get('floor');
    const keepPose=JSON.stringify(world.pose('floor'));
    const gl=canvas.getContext('webgl2');
    function capture(){
      view.render();
      const bytes=new Uint8Array(360*240*4);
      gl.readPixels(0,0,360,240,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      let foreground=0;
      for(let i=0;i<bytes.length;i+=4){
        if(bytes[i]!==16||bytes[i+1]!==24||bytes[i+2]!==39)foreground++;
      }
      return {bytes,foreground};
    }
    const receipts=[],referenceReceipts=[];
    const step=()=>{
      receipts.push(world.step());
      referenceReceipts.push(reference.step());
    };
    for(let i=0;i<20;i++)step();
    const flat=capture();
    for(const ids of [nearIds,['medium'],['far']]){
      candidates.push(await buildSceneV2WithAssets(doc(ids),{assetCatalog}));
    }
    const [near,mid,far]=candidates.map(view=>{
      const group=new Group();
      for(const {root} of view.assets.values())group.add(root);
      return group;
    });
    // Attach approved visual variants, leaving the world node and collider intact.
    const host=new Group();
    stableRoot.add(host);
    const initial=view.assets.get('floor').root;
    host.add(near,mid,far);
    initial.visible=false;
    lod=createAssetLod(host,[{id:'near',node:near,from:0},{id:'medium',node:mid,from:6},{id:'far',node:far,from:8}]);
    const samples=[],cameraRay=view.camera.position.clone().sub(view.target).normalize();
    for(const distance of [4,7,10,4]){
      for(let i=0;i<20;i++)step();
      view.camera.position.copy(view.target).addScaledVector(cameraRay,distance);
      view.camera.lookAt(view.target);
      const record=lod.sample(view.camera.position.distanceTo(view.target));
      const frame=capture();
      const changedPixels=frame.bytes.reduce((count,b,i)=>count+Number(i%4!==3&&b!==flat.bytes[i]),0);
      samples.push({...record,triangles:polygonCount(host),foreground:frame.foreground,changedPixels,tick:world.tick});
    }
    ready=true;
    window.addEventListener('pagehide',dispose,{once:true});
    return {
      initialTriangles:base.faces.length,highTriangles:editedHigh.faces.length,
      originalPeak:maxY(high),sculptPeak:maxY(editedHigh),excessEdited,excessCooked,
      parts:parts.length,deterministic:repeatHash.every((sha,i)=>sha===rows[i+3].sha256), liteSceneBytes:encoder.encode(JSON.stringify(source.scene)).length,
      sameWorldNode:stableRoot===view.objects.get('floor'),sameCollider:keepPose===JSON.stringify(world.pose('floor')),
      probeY:world.pose('probe').position[1],sameProbe:JSON.stringify(world.pose('probe'))===JSON.stringify(reference.pose('probe')),
      exactReceipts:JSON.stringify(receipts)===JSON.stringify(referenceReceipts),
      flatForeground:flat.foreground,samples,
    };
  } finally{
    if(!ready)dispose();
  }
}

window.meshAuthoring=witness().then(
  result=>{status.textContent=JSON.stringify(result,null,2); return result;},
  error=>{status.textContent=String(error); throw error;}
);
