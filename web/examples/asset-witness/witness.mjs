import {mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createAssetAnimator} from '../../src/asset-animation.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createWorld} from '../../src/world.js';
import {makeBanner} from './banner.mjs';

const parts=[
  {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,-.9]},
  {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,.9]},
];
const railX=.375;
const source={
  format:'this.world/1',
  scene:{version:'2',
    camera:{kind:'orthographic',position:[1.6,3.25,8],target:[-.15,1,0],
      left:-3.2,right:3.2,bottom:-2,top:2},
    lights:[{kind:'ambient',intensity:3}],
    materials:[{id:'rail-color',baseColor:'#233a54'},{id:'walker-color',baseColor:'#2765d9'}],
    nodes:[
      {id:'rails',asset:'witness-banner',position:[railX,0,0]},
      ...parts.map(({shape:{halfExtents:[x,y,z]},position},i)=>({
        id:'rail-'+i,parent:'rails',position,material:'rail-color',
        primitive:{kind:'box',width:x*2,height:y*2,depth:z*2},
      })),
      {id:'walker',primitive:{kind:'sphere',radius:.3},material:'walker-color',position:[-2,0,.9]},
    ],
  },
  simulation:{actors:[{id:'walker',speed:2}],bodies:[
    {id:'rails',mode:'fixed',shape:{kind:'compound',parts}},
  ]},
};

const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const button=document.querySelector('button');
let binding;
async function setup(){
  const catalog=await createAssetCatalog([{
    id:'witness-banner',bytes:makeBanner(),
    sha256:'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
    license:'CC0-1.0',provenance:'Original synthetic asset for this-3d browser witness',
  }]);
  const view=await mountSceneV2WithAssets(canvas,source.scene,{assetCatalog:catalog});
  view.resize(480,300);
  const {root,clips}=view.assets.get('rails');
  root.position.set(-.35,1.35,.9);
  const mesh=root.getObjectByName('Cloth');
  const tip=root.getObjectByName('Tip');
  if(!mesh?.isSkinnedMesh||!tip?.isBone||!mesh.skeleton.bones.includes(tip))throw new Error('Expected real skinned mesh and joint');
  if(mesh.material.map?.image?.width!==2||mesh.material.map?.image?.height!==2)throw new Error('Embedded checker did not decode');
  mesh.frustumCulled=false;
  binding={tip,mesh,view,catalog,proxyVisual:view.objects.get('rails'),walker:view.objects.get('walker'),
    animator:createAssetAnimator(root,clips,{approvedNames:catalog.metadata('witness-banner').clips})};
}

function render(world,tick){
  const pose=world.pose('rails'),{proxyVisual,walker,view}=binding;
  proxyVisual.position.fromArray(pose.position);
  proxyVisual.quaternion.fromArray(pose.rotation);
  walker.position.fromArray(world.pose('walker').position);
  binding.animator.sample(tick);
  view.render();
}
function measureFrame(){
  const gl=canvas.getContext('webgl2');
  const pixels=new Uint8Array(canvas.width*canvas.height*4);
  gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let red=0,yellow=0,x=0;
  for(let i=0;i<pixels.length;i+=4){
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    if(r>160&&b<125&&r>g+15){
      if(g<110)red++;
      else yellow++;
      x+=(i/4)%canvas.width;
    }
  }
  return {red,yellow,centroid:x/(red+yellow),boneX:binding.tip.position.x,
    meshX:binding.mesh.position.x,rootX:binding.proxyVisual.position.x};
}
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
async function run({live=false}={}){
  button.disabled=true;
  const displayed=await createWorld(source,{assetCatalog:binding.catalog});
  const headless=await createWorld(source,{assetCatalog:binding.catalog});
  try{
    binding.animator.stop();
    binding.animator.play('wave',{atTick:0});
    const receipts=[],headlessReceipts=[],frames=[];
    const step=w=>w.step([w.actor('walker').intent([1,0],w.tick)]);
    for(let i=0;i<=120;i++){
      if(i){
        receipts.push(step(displayed));
        headlessReceipts.push(step(headless));
      }
      if(live||i%60===0)render(displayed,i);
      if(i%60===0)frames.push(measureFrame());
      if(live&&i<120)await nextFrame();
    }
    const blocked=receipts.filter(r=>r.events.some(e=>e.blocked)).length;
    const identical=JSON.stringify(receipts)===JSON.stringify(headlessReceipts);
    status.textContent=`${blocked} blocked ticks. Headless receipts ${identical?'match':'differ'}.`;
    return {receipts,headlessReceipts,frames,blocked,identical,
      walker:displayed.pose('walker').position,headlessWalker:headless.pose('walker').position};
  }finally{displayed.dispose();headless.dispose();button.disabled=false;}
}

const error=e=>{status.textContent=String(e);};
button.onclick=()=>run({live:true}).catch(error);
async function rejectInvalid({brokenImage=false}={}){
  const bytes=makeBanner({brokenImage});
  if(!brokenImage)bytes[0]=0; // Invalid header with a matching manifest digest.
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const sha256=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
  try{
    const catalog=await createAssetCatalog([{id:'invalid-banner',bytes,sha256,license:'CC0-1.0',provenance:'Negative browser fixture'}]);
    await mountSceneV2WithAssets(canvas,{version:'2',nodes:[{id:'bad',asset:'invalid-banner'}]},{assetCatalog:catalog});
    return 'unexpectedly accepted';
  }catch(error){return String(error.message);}
}
window.assetWitness={rejectInvalid,prepareModules:()=>import('../../src/asset-three.js'),async start(options){if(!binding)await setup();return run(options);}};
if(!new URLSearchParams(location.search).has('manual'))window.assetWitness.start({live:true}).catch(error);
else status.textContent='Ready for browser verification.';
