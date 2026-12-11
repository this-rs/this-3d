import {Group,Vector3} from 'three';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createAssetLod} from '../../src/asset-lod.js';
import {buildSceneV2WithAssets,mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createWorld} from '../../src/world.js';
import {gateVariants,makeMarker} from './variants.mjs';

const digests={
  'gate-detail':'60b9e487d5e4480a8cba62fdcd06b5398368e9ae87e95aa8eaa04fe34dd2aa11',
  'gate-simple':'80fe793b0213b4ddf909dd07365e1791955f3b0e22374fab2fd9022ee4c9b446',
};
const gatePosition=[.375,0,0],walkerPosition=[-2,0,.9];
const source={
  format:'this.world/1',
  scene:{
    version:'2',
    camera:{kind:'orthographic',position:[.375,0,5],target:gatePosition,
      left:-3.2,right:3.2,bottom:-.8,top:2.4},
    materials:[{id:'walker',baseColor:'#243aba'}],
    nodes:[
      {id:'gate',asset:'gate-detail',position:gatePosition},
      {id:'walker',primitive:{kind:'sphere',radius:.3},position:walkerPosition,material:'walker'},
    ],
  },
  simulation:{
    actors:[{id:'walker',speed:2}],
    bodies:[{id:'gate',mode:'fixed',shape:{kind:'compound',parts:[
      {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,-.9]},
      {shape:{kind:'box',halfExtents:[.2,.7,.25]},position:[0,.7,.9]},
    ]}}],
  },
};

const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const controls=[...document.querySelectorAll('button')], worldPosition=new Vector3();
let binding;
async function setup(){
  const assetCatalog=await createAssetCatalog(gateVariants.map(({id,sides,rings,tint})=>({
    id,bytes:makeMarker(sides,rings,tint),sha256:digests[id],
    license:'CC0-1.0',provenance:'Original synthetic gate marker from this example',
  })));
  const view=await mountSceneV2WithAssets(canvas,source.scene,{assetCatalog});
  try{
    // Load the other approved ID through the same public asset-aware API, but
    // do not add another world entity (or collider or checkpoint dependency).
    const alternative=await buildSceneV2WithAssets({version:'2',nodes:[{id:'variant',asset:'gate-simple'}]},
      {assetCatalog});
    try{
      const gate=view.objects.get('gate');
      const detail=view.assets.get('gate').root,simple=alternative.assets.get('variant').root;
      const presentation=new Group();
      gate.add(presentation);
      presentation.add(detail,simple);
      const lod=createAssetLod(presentation,[
        {id:'gate-detail',node:detail,from:0},{id:'gate-simple',node:simple,from:6.5},
      ],{hysteresis:.5});
      view.resize(480,300);
      binding={assetCatalog,view,gate,detail,simple,lod,dispose(){
        lod.dispose();presentation.clear();alternative.dispose();view.dispose();
      }};
    }catch(error){alternative.dispose();throw error;}
  }catch(error){view.dispose();throw error;}
}

function positionView(world,distance){
  const {view,gate,lod}=binding;
  if(world){
    for(const id of ['gate','walker']){
      const pose=world.pose(id),object=view.objects.get(id);
      object.position.fromArray(pose.position);
      object.quaternion.fromArray(pose.rotation);
    }
  }
  gate.getWorldPosition(worldPosition);
  view.camera.position.copy(worldPosition);
  view.camera.position.z+=distance;
  view.camera.lookAt(worldPosition);
  const measuredDistance=view.camera.position.distanceTo(worldPosition);
  const selected=lod.sample(measuredDistance);
  view.render();
  return {...selected,distance:measuredDistance};
}
function sample(world,distance){
  const selected=positionView(world,distance),{detail,simple,gate}=binding;
  const gl=canvas.getContext('webgl2'),pixels=new Uint8Array(canvas.width*canvas.height*4);
  gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let magenta=0,cyan=0,triangles=0;
  for(let i=0;i<pixels.length;i+=4){
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    if(r>170&&g<100&&b>130)magenta++;
    if(r<100&&g>170&&b>170)cyan++;
  }
  for(const root of [detail,simple])root.traverseVisible(o=>{
    if(o.isMesh)triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;
  });
  return {...selected,magenta,cyan,triangles,visible:[detail.visible,simple.visible],
    gate:gate.position.toArray(),quaternion:gate.quaternion.toArray(),nodeIds:[...binding.view.objects.keys()]};
}
const statusFrame=f=>{status.textContent=`${f.id}: ${f.triangles} visible model triangles at distance ${f.distance}.`;};
const step=(world,input=[1,0])=>world.step([world.actor('walker').intent(input,world.tick)]);
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
async function exercise({live=false}={}){
  const assetCatalog=binding.assetCatalog,worlds=[];
  controls.forEach(button=>button.disabled=true);
  try{
    const open=async options=>{
      const w=await createWorld(source,{assetCatalog,...options});
      worlds.push(w);return w;
    };
    const displayed=await open(),headless=await open();
    const snapshot=displayed.checkpoint();
    const restored=await open({snapshot});
    const frames=[5,6.7,7.2,6.3,5.8].map(distance=>sample(displayed,distance));
    const rendered=[],plain=[],replay=[];
    status.textContent='Walking toward the compound gate…';
    for(let i=0;i<120;i++){
      rendered.push(step(displayed));
      plain.push(step(headless));
      if(live||i%15===0)positionView(displayed,i<40||i>=80?5:8);
      if(live)await nextFrame();
    }
    status.textContent='Replaying the same walk from a different camera path…';
    for(const [i,receipt] of rendered.entries()){
      replay.push(restored.step(receipt.commands));
      if(live||i%15===0)positionView(restored,i<60?8:5);
      if(live)await nextFrame();
    }
    const blocked=rendered.filter(r=>r.events.some(e=>e.blocked)).length;
    const matches=JSON.stringify(rendered)===JSON.stringify(plain)&&JSON.stringify(rendered)===JSON.stringify(replay);
    positionView(displayed,5);
    status.textContent=`${matches?'Matching':'Different'} rendered, headless and restored receipts. ${blocked} blocked ticks.`;
    return {frames,rendered,plain,replay,blocked,matches,pose:displayed.pose('walker'),
      headlessPose:headless.pose('walker'),replayPose:restored.pose('walker'),
      gatePoses:worlds.map(w=>w.pose('gate')),gateCheckpointUnchanged:displayed.checkpoint().source===snapshot.source};
  }finally{for(const world of worlds)world.dispose();controls.forEach(button=>button.disabled=false);}
}

const reportError=error=>{status.textContent=String(error);};
const begin=async()=>{
  if(!binding)await setup();
  statusFrame(sample(undefined,5));
  controls.forEach(button=>button.disabled=false);
};
document.querySelector('#near').onclick=()=>statusFrame(sample(undefined,5));
document.querySelector('#far').onclick=()=>statusFrame(sample(undefined,8));
document.querySelector('#replay').onclick=()=>exercise({live:true}).catch(reportError);
addEventListener('pagehide',event=>{if(!event.persisted)binding?.dispose();});
window.assetVariantLod={
  prepareModules:()=>import('../../src/asset-three.js'),
  async run(){await begin();return exercise();},
};
if(!new URLSearchParams(location.search).has('manual'))begin().catch(reportError);
