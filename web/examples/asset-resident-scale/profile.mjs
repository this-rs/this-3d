import {AmbientLight,AnimationMixer,Color,DirectionalLight,OrthographicCamera,Scene,WebGLRenderer} from 'three';
import {buildSceneV2WithAssets,createAssembledSceneResidency} from '../../src/scene-v2.js';
import {admitFixture,sampleFixture} from '../asset-first-visible/fixture.mjs';

const width=720,height=400;
const one={geometryBufferBytes:1_313_472,materials:25,textures:8,sourceTexels:128*128+2*2};
// Fixed reviewable capacity, never expanded from a measured candidate.
const ceiling=Object.freeze(Object.fromEntries(Object.entries(one).map(([key,value])=>[key,2*value])));
const status=document.querySelector('[role=status]');

function viewFor(canvas){
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(width,height,false);
  const scene=new Scene();scene.background=new Color('#121e2c');
  const camera=new OrthographicCamera(-11,11,4,-4,.1,30);
  camera.position.set(0,0,10);camera.lookAt(0,0,0);
  scene.add(new AmbientLight(0xffffff,2.1));
  const key=new DirectionalLight(0xffffff,2.2);key.position.set(3,8,7);scene.add(key);
  const gl=renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
  function sample(x,y,w,h){
    const rgba=new Uint8Array(w*h*4);
    gl.readPixels(x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    let red=0,amber=0,nonBackground=0,digest=2166136261;
    for(let i=0;i<rgba.length;i+=4){
      const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
      if(r>160&&b<125){
        if(g<110)red++;
        else if(g>150&&r>=g-10)amber++;
      }
      if(r!==18||g!==30||b!==44)nonBackground++;
      digest=Math.imul(digest^(r<<16|g<<8|b),16777619)>>>0;
    }
    return {red,amber,nonBackground,digest};
  }
  function frame(){
    renderer.render(scene,camera);
    const {calls,triangles}=renderer.info.render,{geometries,textures}=renderer.info.memory;
    return {calls,triangles,geometries,textures,left:sample(97,213,35,84),right:sample(646,213,35,84),
      static:sample(28,30,664,65)};
  }
  return {scene,frame,renderer,rendererName};
}

async function run(audit=()=>null){
  const {records,source}=sampleFixture();
  const {assetCatalog,workload}=await admitFixture({records,source});
  const candidate={...source,nodes:source.nodes.map(n=>n.id==='cloth-0'?{...n,position:[9.25,0,0]}:n)};
  const residency=createAssembledSceneResidency(ceiling);
  const opts={assetCatalog,limits:one,residency};
  const lhs=viewFor(document.querySelector('#primary')),rhs=viewFor(document.querySelector('#auxiliary'));
  const owned=new Set();
  async function build(doc){
    const view=await buildSceneV2WithAssets(doc,opts);
    owned.add(view);return view;
  }
  function retire(view){
    view.scene.removeFromParent();view.dispose();owned.delete(view);
  }
  function snapshots(){return {primary:lhs.frame(),auxiliary:rhs.frame(),resident:residency.stats(),audit:audit()};}

  try{
    const blank=snapshots();
    const primary=await build(source);lhs.scene.add(primary.scene);
    const secondary=await build(source);rhs.scene.add(secondary.scene);
    const primaryToken=primary.assets.get('cloth-0').root.uuid;
    const dual=snapshots();
    let rejection;
    try{const invalid=await build(candidate);retire(invalid);rejection='unexpected success';}
    catch(error){rejection={name:error.name,message:error.message};}
    const refused=snapshots();
    retire(secondary);
    const freed=snapshots();
    const replacement=await build(candidate);
    const staged=snapshots();
    rhs.scene.add(replacement.scene);
    const rig=replacement.assets.get('cloth-0');
    const bothVisible=snapshots();
    const hidden=rig.root.visible;rig.root.visible=false;
    const masked=rhs.frame();rig.root.visible=hidden;
    const mixer=new AnimationMixer(rig.root);
    const clip=rig.clips.find(clip=>clip.name==='wave');
    if(!clip)throw new Error('Named cloth clip not loaded');
    mixer.clipAction(clip).play();
    const bones=rig.root.getObjectByName('Cloth').skeleton.bones;
    const pose=()=>bones.flatMap(bone=>bone.position.toArray());
    const poseBefore=pose();
    mixer.setTime(clip.duration*.25);
    const poseAfter=pose(),animated=rhs.frame();
    mixer.stopAllAction();mixer.uncacheRoot(rig.root);
    const preservedPrimary=primary.assets.get('cloth-0').root.uuid===primaryToken;
    const footprint=replacement.footprint;
    let skinned=0,staticMeshes=0;
    replacement.scene.traverse(mesh=>{if(mesh.isSkinnedMesh)skinned++;else if(mesh.isMesh)staticMeshes++;});
    retire(primary);
    const handedOff=snapshots();
    retire(replacement);
    const end=snapshots();
    const result={renderer:rhs.rendererName,one,ceiling,workload,footprint,skinned,staticMeshes,blank,dual,
      rejection,refused,freed,staged,bothVisible,masked,animated,poseBefore,poseAfter,preservedPrimary,handedOff,end};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{
    for(const view of owned)retire(view);
    lhs.renderer.dispose();rhs.renderer.dispose();
  }
}
window.assetResidentScale={prepareModules:()=>import('../../src/asset-three.js'),run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
