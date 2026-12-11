import {mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createAssetAnimator} from '../../src/asset-animation.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createWorld} from '../../src/world.js';
import {makeBanner} from '../asset-witness/banner.mjs';

const width=480,height=300,holdTick=60,restoreTick=100,endTick=120;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const source={
  format:'this.world/1',
  scene:{version:'2',camera:{kind:'orthographic',position:[1.6,3.25,8],target:[-.15,1,0],
    left:-3.2,right:3.2,bottom:-2,top:2},
  lights:[{kind:'ambient',intensity:3}],
  materials:[{id:'walker',baseColor:'#2765d9'}],
  nodes:[
    {id:'gate',asset:'witness-banner',position:[.375,0,0]},
    {id:'walker',primitive:{kind:'sphere',radius:.3},material:'walker',position:[-2,0,.9]},
  ]},
  simulation:{actors:[{id:'walker',speed:2}],bodies:[{
    id:'gate',mode:'fixed',shape:{kind:'compound',parts:[-.9,.9].map(z=>({
      shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,z],
    }))},
  }]},
};

function contextEvent(gl,name,request){
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{clearTimeout(timer);canvas.removeEventListener(name,record);};
    const record=event=>{
      cleanup();
      resolve({name,defaultPrevented:event.defaultPrevented,lost:gl.isContextLost()});
    };
    const timer=setTimeout(()=>{cleanup();reject(new Error('Timed out waiting for '+name));},15000);
    canvas.addEventListener(name,record);
    try{request();}catch(error){cleanup();reject(error);}
  });
}

async function frame(gl){
  const pixels=new Uint8Array(width*height*4);
  gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let red=0,amber=0,weightedX=0;
  for(let i=0;i<pixels.length;i+=4){
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    if(r>160&&b<125&&r>g+15){
      if(g<110)red++;
      else amber++;
      weightedX+=(i/4)%width;
    }
  }
  const corners=[0,width-1,(height-1)*width,width*height-1]
    .map(i=>[...pixels.subarray(i*4,i*4+4)]);
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',pixels));
  return {red,amber,centroid:weightedX/(red+amber),corners,
    sha256:Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')};
}

async function run(observe=()=>null){
  const catalog=await createAssetCatalog([{
    id:'witness-banner',bytes:makeBanner(),
    sha256:'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
    license:'CC0-1.0',provenance:'Original synthetic asset for this-3d browser witness',
  }]);
  const view=await mountSceneV2WithAssets(canvas,source.scene,{assetCatalog:catalog});
  const worlds=[];
  try{
    view.resize(width,height);
    const gl=canvas.getContext('webgl2');
    const ext=gl.getExtension('WEBGL_lose_context');
    if(!ext){
      status.textContent='WEBGL_lose_context not exposed; restore was not measured.';
      return {supported:false,reason:status.textContent};
    }
    const debug=gl.getExtension('WEBGL_debug_renderer_info');
    const renderer=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
    const {root,clips}=view.assets.get('gate');
    root.position.set(-.35,1.35,.9);
    const mesh=root.getObjectByName('Cloth'),tip=root.getObjectByName('Tip');
    if(!mesh?.isSkinnedMesh||!tip?.isBone||!mesh.skeleton.bones.includes(tip))throw new Error('Expected skin and animated joint');
    const map=mesh.material.map,image=map?.image;
    if(image?.width!==2||image.height!==2)throw new Error('Approved checker did not decode');
    mesh.frustumCulled=false;
    const animator=createAssetAnimator(root,clips,{approvedNames:['wave']});
    animator.play('wave',{atTick:0});
    const open=async()=>{
      const world=await createWorld(source,{assetCatalog:catalog});
      worlds.push(world);return world;
    };
    const world=await open(),headless=await open();
    const receipts=[],headlessReceipts=[];
    const move=w=>w.tick>=holdTick&&w.tick<restoreTick?[-1,0]:[1,0];
    const step=w=>w.step([w.actor('walker').intent(move(w),w.tick)]);
    function advance(tick){
      while(world.tick<tick){receipts.push(step(world));headlessReceipts.push(step(headless));}
    }
    const viewPose=()=>['walker','gate'].map(id=>{
      const o=view.objects.get(id);
      return {id,position:o.position.toArray(),quaternion:o.quaternion.toArray()};
    });
    function sync(){
      for(const id of ['walker','gate']){
        const pose=world.pose(id),o=view.objects.get(id);
        o.position.fromArray(pose.position);o.quaternion.fromArray(pose.rotation);
      }
      animator.sample(world.tick);
    }
    let draws=0,suspended=0;
    function draw(){
      if(gl.isContextLost()){suspended++;return 'suspended';}
      view.render();draws++;return 'rendered';
    }
    sync();draw();
    const initial=await frame(gl);
    advance(holdTick);sync();draw();
    const held=await frame(gl),visibleBefore=viewPose(),physicalBefore=world.pose('walker');
    const palette=mesh.skeleton.boneTexture;
    if(!palette?.isTexture)throw new Error('Skin palette was not uploaded');
    const resources={geometry:mesh.geometry,material:mesh.material,map,palette};
    const ids=()=>Object.fromEntries(Object.entries({
      ...resources,geometry:mesh.geometry,material:mesh.material,map:mesh.material.map,palette:mesh.skeleton.boneTexture,
    }).map(([name,value])=>[name,value?.uuid??null]));
    const lifecycle={};
    for(const [name,value] of Object.entries(resources))value.addEventListener('dispose',()=>lifecycle[name]=(lifecycle[name]??0)+1);
    const beforeIds=ids(),observedBefore=observe(),beforeBoneX=tip.position.x;
    status.textContent='Waiting for the WebGL context-loss event…';
    const lost=await contextEvent(gl,'webglcontextlost',()=>ext.loseContext());
    const drawCountAtLoss=draws,drawIfLost=draw();
    advance(restoreTick);
    const physicalWhileLost=world.pose('walker'),visibleWhileLost=viewPose(),worldTickWhileLost=world.tick;
    const stillLost=gl.isContextLost(),drawCountWhileLost=draws;
    await nextFrame();
    status.textContent='Waiting for the WebGL restore event…';
    const restored=await contextEvent(gl,'webglcontextrestored',()=>ext.restoreContext());
    // Re-render the old visual state with the same mounted view before syncing the world.
    draw();
    const afterRestore=await frame(gl),visibleRestored=viewPose(),afterIds=ids(),observedRestored=observe();
    const restoredBoneX=tip.position.x,openBitmap=[image.width,image.height];
    sync();draw();
    const caughtUp=await frame(gl),visibleCatchup=viewPose(),catchupBoneX=tip.position.x;
    advance(endTick);sync();draw();
    const final=await frame(gl),walker=world.pose('walker'),headlessWalker=headless.pose('walker');
    animator.stop();view.dispose();view.dispose();
    let disposedDraw;
    try{view.render();disposedDraw='unexpectedly rendered';}catch(error){disposedDraw=String(error.message);}
    const result={supported:true,renderer,initial,held,afterRestore,caughtUp,final,
      events:[lost,restored],beforeIds,afterIds,observedBefore,observedRestored,openBitmap,
      visibleBefore,visibleWhileLost,visibleRestored,visibleCatchup,physicalBefore,physicalWhileLost,
      worldTickWhileLost,drawIfLost,drawCountAtLoss,drawCountWhileLost,stillLost,suspended,
      beforeBoneX,restoredBoneX,catchupBoneX,receipts,headlessReceipts,walker,headlessWalker,
      released:{lifecycle,disposedDraw,bitmap:[image.width,image.height],palette:mesh.skeleton.boneTexture===null,
        observed:observe()},
    };
    status.textContent='Context restored. Held frame checked; world caught up. View disposed.';
    return result;
  }finally{for(const world of worlds)world.dispose();view.dispose();}
}
window.assetContextRestore={prepareModules:()=>import('../../src/asset-three.js'),run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
