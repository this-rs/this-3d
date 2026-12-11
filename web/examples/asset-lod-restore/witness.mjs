import {Group,Vector3} from 'three';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createAssetLod} from '../../src/asset-lod.js';
import {buildSceneV2WithAssets,createAssembledSceneResidency,mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createWorld} from '../../src/world.js';
import {gateVariants,makeMarker} from '../asset-variant-lod/variants.mjs';
import {makeBanner} from '../asset-witness/banner.mjs';

const digests={
  'gate-detail':'60b9e487d5e4480a8cba62fdcd06b5398368e9ae87e95aa8eaa04fe34dd2aa11',
  'gate-simple':'80fe793b0213b4ddf909dd07365e1791955f3b0e22374fab2fd9022ee4c9b446',
  'banner':'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
};
const width=480,height=300,holdTick=40,restoreTick=90,endTick=120;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const gatePosition=[.375,0,0],walkerPosition=[-2,0,.9],cameraTarget=new Vector3(...gatePosition);
const worldSource={
  format:'this.world/1',
  scene:{
    version:'2',
    camera:{kind:'orthographic',position:[.375,0,5],target:gatePosition,
      left:-3.2,right:3.2,bottom:-.8,top:2.4},
    materials:[{id:'walker',baseColor:'#243aba'}],
    nodes:[
      {id:'gate',asset:'gate-detail',position:gatePosition},
      {id:'walker',primitive:{kind:'sphere',radius:.3},position:walkerPosition,material:'walker'},
      {id:'banner',asset:'banner',position:[1.35,.2,.3]},
    ],
  },
  simulation:{
    actors:[{id:'walker',speed:2}],
    bodies:[{id:'gate',mode:'fixed',shape:{kind:'compound',parts:[-.9,.9].map(z=>({
      shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,z],
    }))}}],
  },
};

function contextEvent(gl,name,request){
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{clearTimeout(timer);canvas.removeEventListener(name,record);};
    const record=event=>{cleanup();resolve({name,prevented:event.defaultPrevented,lost:gl.isContextLost()});};
    const timer=setTimeout(()=>{cleanup();reject(new Error('Timed out waiting for '+name));},12000);
    canvas.addEventListener(name,record);
    try{request();}catch(error){cleanup();reject(error);}
  });
}

function pixels(gl){
  const values=new Uint8Array(width*height*4);
  gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,values);
  let magenta=0,cyan=0,red=0,amber=0;
  for(let i=0;i<values.length;i+=4){
    const r=values[i],g=values[i+1],b=values[i+2];
    if(r>170&&g<100&&b>130)magenta++;
    if(r<100&&g>170&&b>170)cyan++;
    if(r>160&&b<125&&r>g+15){if(g<110)red++;else amber++;}
  }
  return {magenta,cyan,red,amber,background:[...values.subarray(0,4)]};
}

async function run(audit=()=>null){
  const records=gateVariants.map(({id,sides,rings,tint})=>({id,bytes:makeMarker(sides,rings,tint)}));
  records.push({id:'banner',bytes:makeBanner()});
  const assetCatalog=await createAssetCatalog(records.map(row=>({...row,sha256:digests[row.id],
    license:'CC0-1.0',provenance:'Original synthetic illustration for this-3d'})));
  // Main view owns four material objects; the detached variant owns two.
  const residency=createAssembledSceneResidency({materials:6,sourceTexels:4});
  const opts={assetCatalog,residency};
  const candidateDoc={version:'2',nodes:[{id:'variant',asset:'gate-simple'}]};
  const view=await mountSceneV2WithAssets(canvas,worldSource.scene,opts);
  let candidate,lod,alternative;
  const worlds=[],closed={before:0,after:0};
  try{
    view.resize(width,height);
    const gl=canvas.getContext('webgl2'),ext=gl.getExtension('WEBGL_lose_context');
    if(!ext)throw new Error('WEBGL_lose_context unavailable; lifecycle not measured');
    const renderer=gl.getExtension('WEBGL_debug_renderer_info');
    const backend=renderer?gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL):null;
    const gate=view.objects.get('gate'),detail=view.assets.get('gate').root;
    const image=view.assets.get('banner').root.getObjectByName('Cloth').material.map.image;
    detail.getObjectByProperty('isMesh',true).geometry.addEventListener('dispose',()=>closed.before++);
    const open=async()=>{
      const world=await createWorld(worldSource,{assetCatalog});worlds.push(world);return world;
    };
    const displayed=await open(),headless=await open();
    const checkpointIdentity=displayed.checkpoint().source;
    const receipts=[],reference=[];
    function advance(tick){
      while(displayed.tick<tick){
        for(const [world,trace] of [[displayed,receipts],[headless,reference]]){
          trace.push(world.step([world.actor('walker').intent([1,0],world.tick)]));
        }
      }
    }
    function sync(){
      for(const id of ['gate','walker']){
        const pose=displayed.pose(id),o=view.objects.get(id);
        o.position.fromArray(pose.position);o.quaternion.fromArray(pose.rotation);
      }
    }
    let draws=0,skips=0;
    function frame(){
      if(gl.isContextLost()){skips++;return null;}
      view.render();draws++;
      const triangles=[detail,alternative].filter(root=>root&&gate.getObjectById(root.id)).reduce((sum,root)=>{
        root.traverseVisible(node=>{
          if(node.isMesh)sum+=(node.geometry.index?.count??node.geometry.attributes.position.count)/3;
        });
        return sum;
      },0);
      return {...pixels(gl),triangles,walker:view.objects.get('walker').position.toArray()};
    }
    advance(holdTick);sync();
    const before=frame(),early=residency.stats(),beforeAudit=audit();
    const lost=await contextEvent(gl,'webglcontextlost',()=>ext.loseContext());
    const heldDraws=draws;
    const suspended=frame();
    advance(restoreTick);
    const whileLost=displayed.pose('walker');
    candidate=await buildSceneV2WithAssets(candidateDoc,opts);
    alternative=candidate.assets.get('variant').root;
    alternative.getObjectByProperty('isMesh',true).geometry.addEventListener('dispose',()=>closed.after++);
    const staged={stats:residency.stats(),draws,lost:gl.isContextLost(),attached:gate.getObjectById(alternative.id)!==undefined};
    let rejection;
    try{const invalid=await buildSceneV2WithAssets(candidateDoc,opts);invalid.dispose();rejection='unexpected success';}
    catch(error){rejection={name:error.name,message:error.message};}
    const afterRefusal=residency.stats();
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const restored=await contextEvent(gl,'webglcontextrestored',()=>ext.restoreContext());
    // First restored draw is the retained old view, at exactly the held pose.
    const retained=frame(),restoredAudit=audit();
    const anchor=new Group();
    gate.add(anchor);anchor.add(detail,alternative);
    lod=createAssetLod(anchor,[
      {id:'gate-detail',node:detail,from:0},{id:'gate-simple',node:alternative,from:6.5},
    ],{hysteresis:.5});
    sync();
    const samples=[5,6.7,7.2,6.3,5.8].map(distance=>{
      view.camera.position.copy(cameraTarget);
      view.camera.position.z+=distance;
      view.camera.lookAt(cameraTarget);
      return {distance,...lod.sample(view.camera.position.distanceTo(cameraTarget)),frame:frame()};
    });
    advance(endTick);
    const final={tick:displayed.tick,pose:displayed.pose('walker'),reference:headless.pose('walker'),
      sourceUnchanged:checkpointIdentity===displayed.checkpoint().source,
      gateUnchanged:JSON.stringify(displayed.pose('gate'))===JSON.stringify(headless.pose('gate')),
      equalReceipts:JSON.stringify(receipts)===JSON.stringify(reference),blocked:receipts.filter(r=>r.events.some(e=>e.blocked)).length};
    lod.dispose();alternative.removeFromParent();
    candidate.dispose();const afterCandidate=residency.stats();
    view.dispose();const end=residency.stats(),endAudit=audit();
    const result={backend,early,before,beforeAudit,lost,heldDraws,suspended,skips,whileLost,staged,rejection,afterRefusal,
      restored,retained,restoredAudit,samples,final,afterCandidate,end,endAudit,closed,image:[image.width,image.height]};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{
    lod?.dispose();alternative?.removeFromParent();candidate?.dispose();view.dispose();
    for(const world of worlds)world.dispose();
  }
}
window.assetLodRestore={prepareModules:()=>import('../../src/asset-three.js'),run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
