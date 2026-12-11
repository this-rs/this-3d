import {AmbientLight,Color,DirectionalLight,Mesh,MeshPhysicalMaterial,OrthographicCamera,PlaneGeometry,Scene,WebGLRenderer} from 'three';
import {createAssetAnimator} from '../../src/asset-animation.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {buildSceneV2WithAssets} from '../../src/scene-v2.js';
import {families,marker} from '../loaded-glb-profile/models.mjs';
import {makeProfileRig,rigProfile} from '../loaded-glb-profile/rig.mjs';
import {createResidency} from './residency.mjs';

const digests={
  capsule:'7388279e27ce4c607628de9c37db500e2fef9835ca8efad78303315ed91d0231',
  spire:'28767de767f9edddcb5dd19418dbc238be6ebe55f7d642e5f633d0d7e6936951',
  reactor:'389647ace6af9fb631ab5720521fa67fa3690fc9f0a4ca8d8185709402ad85d6',
  stone:'f5aff9e4de1ec9cc19be72ef24f5f59dfddb6eda3c5d5a9d9e60d2b43b23b6a7',
  [rigProfile.id]:'0a53c33a03b845f325b05e84e63ac31bc858d47001d3bed793820f2c842a74ea',
};
const budget={instances:15,decodedBytes:950_000,texturePixels:49_152};
const coords=[[-2.5,-2.3],[2.5,-2.3],[-2.5,1.3],[2.5,1.3],[0,3.8]];
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const buttons=[...document.querySelectorAll('button')];
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
let active,inFlight,closing=false;
const metadata=(id,bytes)=>({id,sha256:digests[id],bytes,license:'CC0-1.0',provenance:'Original synthetic profile fixture'});

function geometryBytes(live){
  const buffers=new Set();
  for(const entry of live.values())entry.built.scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    for(const a of [mesh.geometry.index,...Object.values(mesh.geometry.attributes)])if(a)
      buffers.add((a.array??a.data.array).buffer);
  });
  return [...buffers].reduce((n,b)=>n+b.byteLength,0);
}

async function setup(){
  const records=families.map(f=>metadata(f.id,marker(f,'detail').bytes));
  records.push(metadata(rigProfile.id,makeProfileRig()));
  const assetCatalog=await createAssetCatalog(records);
  const approved=assetCatalog.list();
  const charge=approved.reduce((acc,{id})=>{
    const row=assetCatalog.metadata(id);
    return {instances:acc.instances+1,decodedBytes:acc.decodedBytes+row.decodedBytes,
      texturePixels:acc.texturePixels+row.texturePixels};
  },{instances:0,decodedBytes:0,texturePixels:0});
  const groups=['a-west','b-center','c-east'].map((id,i)=>({id,x:i*12,charge}));
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(720,360,false);
  const gl=renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
  const scene=new Scene();scene.background=new Color('#17212b');
  const floor=new Mesh(new PlaneGeometry(64,28),new MeshPhysicalMaterial({color:'#34434e',roughness:.8}));
  floor.rotation.x=-Math.PI/2;floor.position.set(12,-.1,0);scene.add(floor,new AmbientLight(0xffffff,2.1));
  const key=new DirectionalLight(0xffffff,2.7);key.position.set(4,8,7);scene.add(key);
  const camera=new OrthographicCamera(-18,18,9,-9,.1,60);
  const live=new Map(),lifecycle=[];
  let serial=0;
  const report=event=>{lifecycle.push(event);if(lifecycle.length>64)lifecycle.shift();};
  function steer(x){camera.position.set(x,8.5,16);camera.lookAt(x,.7,0);}
  function draw(){
    renderer.render(scene,camera);
    const {geometries,textures}=renderer.info.memory,{calls,triangles}=renderer.info.render;
    return {geometries,textures,calls,triangles,cpuGeometryBytes:geometryBytes(live)};
  }
  steer(0);
  const baseline=draw();
  const residency=createResidency({groups,budget,range:14,async load(id){
    const group=groups.find(g=>g.id===id);
    const built=await buildSceneV2WithAssets({version:'2',lights:[],nodes:approved.map(({id:asset},i)=>({
      id:'model-'+i,asset,position:[group.x+coords[i][0],0,coords[i][1]],
    }))},{assetCatalog});
    try{
      const visual=built.assets.get('model-4');
      const cloth=visual.root.getObjectByName('Cloth'),image=cloth.material.map?.image;
      if(!cloth.isSkinnedMesh||image?.width!==128||image.height!==128)throw new Error('Expected real loaded cloth');
      cloth.frustumCulled=false;
      const animator=createAssetAnimator(visual.root,visual.clips,{approvedNames:[rigProfile.clip]});
      animator.play(rigProfile.clip,{atTick:0,loop:true});
      const token=++serial;
      const disposals={geometry:0,map:0,bone:0};
      built.scene.traverse(o=>{if(o.isMesh)o.geometry.addEventListener('dispose',()=>disposals.geometry++);});
      cloth.material.map.addEventListener('dispose',()=>disposals.map++);
      live.set(id,{token,built,animator,cloth});
      scene.add(built.scene);report({kind:'admit',id,token});
      return {dispose(){
        const palette=cloth.skeleton.boneTexture;
        if(palette)palette.addEventListener('dispose',()=>disposals.bone++);
        animator.stop();scene.remove(built.scene);built.dispose();live.delete(id);
        const bitmap=typeof image.close==='function'?(image.width===0&&image.height===0?'closed':'open'):'not-observable';
        report({kind:'evict',id,token,bitmap,...disposals,after:draw()});
      }};
    }catch(error){built.dispose();throw error;}
  }});
  let tick=0;
  async function move(x){
    steer(x);
    const planning=await residency.move(x);
    await nextFrame();
    for(const {animator} of live.values())animator.sample(tick);
    tick+=25;
    const counters=draw();
    const tokens=Object.fromEntries([...live.entries()].map(([id,e])=>[id,e.token]));
    status.textContent=`Camera: ${x}. Resident: ${planning.ids.join(', ')}. `+
      `Charge: ${planning.resident.decodedBytes.toLocaleString()} / ${budget.decodedBytes.toLocaleString()} bytes.`;
    return {...planning,counters,tokens};
  }
  function renderedColors(){
    const buffer=new Uint8Array(canvas.width*canvas.height*4);
    gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,buffer);
    let warm=0;
    for(let i=0;i<buffer.length;i+=4)if(buffer[i]>160&&buffer[i+1]<110&&buffer[i+2]<125)warm++;
    return warm;
  }
  function checkClothColors(){
    const warmPixels=renderedColors();
    const flags=[...live.values()].map(({cloth})=>[cloth,cloth.visible]);
    try{
      // Keep camera, pose, lights, and all static GLBs fixed. Hide only the
      // skinned cloths to attribute the additional warm pixels to them.
      for(const [cloth] of flags)cloth.visible=false;
      const withoutCloth=draw(),withoutClothWarmPixels=renderedColors();
      return {warmPixels,withoutClothWarmPixels,withoutCloth};
    }finally{
      for(const [cloth,visible] of flags)cloth.visible=visible;
      draw();
    }
  }
  return {rendererName,budget,charge,groups,baseline,move,checkClothColors,lifecycle,finish(){
    const trace=residency.close(),after=draw();
    return {trace,after,...residency.read(),approved:assetCatalog.list()};
  },dispose(){
    try{residency.close();}
    finally{floor.geometry.dispose();floor.material.dispose();renderer.dispose();}
  }};
}

async function run(){
  const context=await setup();
  const steps=[];
  try{
    for(const x of [0,12,24,12,0]){
      const step=await context.move(x);
      steps.push({...step,...context.checkClothColors()});
    }
    const result={renderer:context.rendererName,budget:context.budget,charge:context.charge,groups:context.groups.length,
      baseline:context.baseline,steps,finished:context.finish(),lifecycle:context.lifecycle,physicalGpuBytes:null};
    status.textContent=JSON.stringify(result,null,2);
    return result;
  }finally{context.dispose();}
}
function requestMove(x){
  buttons.forEach(b=>b.disabled=true);
  inFlight=active.move(x).finally(()=>{
    inFlight=undefined;
    if(!closing)buttons.forEach(b=>b.disabled=false);
  });
  return inFlight;
}
async function begin(){
  inFlight=setup().then(context=>{active=context;});
  await inFlight;
  inFlight=undefined;
  if(closing)return;
  for(const button of buttons)button.onclick=()=>requestMove(Number(button.dataset.x))
    .catch(error=>{status.textContent=String(error);});
  await requestMove(0);
}
addEventListener('pagehide',event=>{
  if(event.persisted)return;
  closing=true;
  const dispose=()=>active?.dispose();
  if(inFlight)inFlight.then(dispose,dispose);
  else dispose();
});
window.residencyWitness={prepareModules:()=>import('../../src/asset-three.js'),run};
if(!new URLSearchParams(location.search).has('manual'))begin().catch(error=>{status.textContent=String(error);});
