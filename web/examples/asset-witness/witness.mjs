import {AmbientLight,BoxGeometry,Color,Group,Mesh,MeshBasicMaterial,OrthographicCamera,Scene,SphereGeometry,WebGLRenderer} from 'three';
import {createAssetAnimator} from '../../src/asset-animation.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {loadAssetGlb} from '../../src/asset-three.js';
import {createWorld} from '../../src/world.js';
import {makeBanner} from './banner.mjs';

const parts=[
  {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,-.9]},
  {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,.9]},
];
const railX=.375;
const source={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'rails',primitive:{kind:'box'},position:[railX,0,0]},
    {id:'walker',primitive:{kind:'sphere'},position:[-2,0,.9]},
  ]},
  simulation:{actors:[{id:'walker',speed:2}],bodies:[
    {id:'rails',mode:'fixed',shape:{kind:'compound',parts}},
  ]},
};

const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const button=document.querySelector('button');
const scene=new Scene();
scene.background=new Color('#e5edf9');
scene.add(new AmbientLight(0xffffff,3));
const camera=new OrthographicCamera(-3.2,3.2,2,-2,.1,30);
camera.position.set(1.6,3.25,8);
camera.lookAt(-.15,1,0);
const renderer=new WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true});
renderer.setSize(480,300,false);

const proxyVisual=new Group();
scene.add(proxyVisual);
for(const {shape:{halfExtents},position} of parts){
  const rail=new Mesh(new BoxGeometry(...halfExtents.map(x=>2*x)),new MeshBasicMaterial({color:'#233a54'}));
  rail.position.fromArray(position);
  proxyVisual.add(rail);
}
const walker=new Mesh(new SphereGeometry(.3),new MeshBasicMaterial({color:'#2765d9'}));
scene.add(walker);

// Only the world owns proxy transforms. The animator receives a child subtree
// whose skinned vertices can move independently of the entity root.
function mountBanner(gltf,clips){
  gltf.scene.position.set(-.35,1.35,.9);
  gltf.scene.traverse(o=>{if(o.isSkinnedMesh)o.frustumCulled=false;});
  proxyVisual.add(gltf.scene);
  return createAssetAnimator(gltf.scene,gltf.animations,{approvedNames:clips});
}

let binding;
async function setup(){
  const catalog=await createAssetCatalog([{
    id:'witness-banner',bytes:makeBanner(),
    sha256:'51dfd813e97fa19f84590c4bff3bf7667cfc5bab844df44f840189860180d1c5',
    license:'CC0-1.0',provenance:'Original synthetic asset for this-3d browser witness',
  }]);
  const gltf=await loadAssetGlb(catalog,'witness-banner');
  const mesh=gltf.scene.getObjectByName('Cloth');
  const tip=gltf.scene.getObjectByName('Tip');
  if(!mesh?.isSkinnedMesh||!tip?.isBone||!mesh.skeleton.bones.includes(tip))throw new Error('Expected real skinned mesh and joint');
  if(mesh.material.map?.image?.width!==2||mesh.material.map?.image?.height!==2)throw new Error('Embedded checker did not decode');
  binding={tip,mesh,animator:mountBanner(gltf,catalog.metadata('witness-banner').clips)};
}

function render(world,tick){
  const pose=world.pose('rails');
  proxyVisual.position.fromArray(pose.position);
  proxyVisual.quaternion.fromArray(pose.rotation);
  walker.position.fromArray(world.pose('walker').position);
  binding.animator.sample(tick);
  renderer.render(scene,camera);
}
function measureFrame(){
  const gl=renderer.getContext();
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
    meshX:binding.mesh.position.x,rootX:proxyVisual.position.x};
}
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
async function run({live=false}={}){
  button.disabled=true;
  const displayed=await createWorld(source);
  const headless=await createWorld(source);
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
    await loadAssetGlb(catalog,'invalid-banner');
    return 'unexpectedly accepted';
  }catch(error){return String(error.message);}
}
window.assetWitness={rejectInvalid,async start(options){if(!binding)await setup();return run(options);}};
if(!new URLSearchParams(location.search).has('manual'))window.assetWitness.start({live:true}).catch(error);
else status.textContent='Ready for browser verification.';
