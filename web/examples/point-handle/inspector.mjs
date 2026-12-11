import {createWorld} from '@this-rs/3d/world';
import {mountSceneV2} from '@this-rs/3d/scene-v2';
import {Raycaster} from 'three';

const source={
  format:'this.world/1',
  scene:{
    version:'2',
    camera:{kind:'orthographic',position:[0,2.4,6],target:[0,1.35,0],left:-2.2,right:2.2,top:2.2,bottom:-2.2},
    materials:[{id:'floor',baseColor:'#25364b'},{id:'payload',baseColor:'#51ddc1'},{id:'spare',baseColor:'#eaa76b'}],
    nodes:[
      {id:'floor',primitive:{kind:'plane',width:4,depth:4},material:'floor'},
      {id:'payload',position:[-.95,.25,0],primitive:{kind:'sphere',radius:.25},material:'payload',label:'Payload'},
      {id:'spare',position:[.95,.25,0],primitive:{kind:'sphere',radius:.25},material:'spare',label:'Spare'},
      {id:'block',position:[0,.3,0],primitive:{kind:'box',width:.45,height:.6,depth:.45},label:'Fixed block'},
      {id:'guide',position:[0,1.65,0],primitive:{kind:'sphere',radius:.15},label:'Visual guide'},
    ],
  },
  simulation:{bodies:[
    ...['payload','spare'].map(id=>({id,mode:'dynamic',density:100,shape:{kind:'sphere',radius:.25},restitution:0})),
    {id:'block',mode:'fixed',shape:{kind:'box',halfExtents:[.225,.3,.225]}},
  ]},
};
const payloads=['payload','spare'];
const handle={localAnchor:[0,0,0],stiffness:300,damping:90,maxForce:150,maxTorque:10};
const raycaster=new Raycaster();
const tickBatch=6,liftTicks=180,releaseTicks=15;
const canvas=document.querySelector('canvas'),status=document.querySelector('#receipt');
const buttons=Object.fromEntries(['lift','release','replay','reset'].map(id=>[id,document.getElementById(id)]));
const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
let active,busy=false,closed=false,phase='ready',frames=[],selection=null;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b); // Same-build authored fixture and accepted inputs only.
const controls=()=>{
  buttons.lift.disabled=busy||closed||phase!=='ready'||selection===null;
  buttons.release.disabled=busy||closed||phase!=='lifted';
  buttons.replay.disabled=busy||closed||phase!=='released';
  buttons.reset.disabled=busy||closed;
};

const world=await createWorld(source);
active=world;
const initial=world.checkpoint();
const view=mountSceneV2(canvas,source.scene,{overlay:document.querySelector('#labels')});
const poses=()=>payloads.map(id=>active.pose(id));
const resize=()=>{view.resize(canvas.clientWidth,canvas.clientHeight,Math.min(2,devicePixelRatio));render();};
const observer=new ResizeObserver(resize);
observer.observe(canvas);
function render(){
  for(const id of payloads){
    const pose=active.pose(id),mesh=view.objects.get(id);
    mesh.position.fromArray(pose.position);mesh.quaternion.fromArray(pose.rotation);
  }
  view.render();
}

function select(event){
  if(closed||busy||phase!=='ready'||event.button!==0)return;
  const rect=canvas.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0)return;
  raycaster.setFromCamera({
    x:2*(event.clientX-rect.left)/rect.width-1,
    y:1-2*(event.clientY-rect.top)/rect.height,
  },view.camera);
  const {origin,direction}=raycaster.ray;
  const hit=active.raycast({origin:origin.toArray(),direction:direction.toArray(),maxDistance:20});
  selection=hit&&payloads.includes(hit.id)?hit.id:null;
  show('ready',hit?.id??'none');controls();
}
canvas.addEventListener('pointerdown',select);

function show(name,hit=status.dataset.hit??'none'){
  const body=selection?active.rigidBodyKinematics(selection):null,last=frames.at(-1)?.receipt;
  const force=last?.wrenches?.[0]?.force[1]??0;
  Object.assign(status.dataset,{state:name,tick:active.tick,selected:selection??'none',hit,force,
    height:body?.centerOfMass[1]??'',verticalSpeed:body?.linearVelocity[1]??'',
    otherHeight:selection?active.rigidBodyKinematics(payloads.find(id=>id!==selection)).centerOfMass[1]:''});
  status.textContent=body
    ?`${name} · ${selection}\nTick ${active.tick} · height ${body.centerOfMass[1].toFixed(3)} m · vertical speed ${body.linearVelocity[1].toFixed(3)} m/s\nLast accepted upward force: ${force.toFixed(2)} N`
    :hit==='none'?'Select a payload on the canvas.':'Fixed body: select a movable payload.';
}

async function each(n,fn){
  for(let i=0;i<n&&!closed;i++){
    fn(i);
    if((i+1)%tickBatch===0||i===n-1){render();await raf();}
  }
}
function record(withHandle){
  const x=source.scene.nodes.find(node=>node.id===selection).position[0];
  const receipt=active.step([],withHandle
    ?{wrenches:[active.pointSpring({...handle,body:selection,target:[x,2.8,0]})]}:{});
  frames.push({receipt,poses:poses()});
}
async function fresh(){
  const next=await createWorld(source,{snapshot:initial});
  if(closed){next.dispose();return;}
  active.dispose();
  active=next;
}
async function run(action){
  if(busy||closed)return;
  busy=true;controls();
  try{await action();}
  catch(error){if(!closed){phase='error';status.dataset.state='error';status.textContent=String(error);}}
  finally{busy=false;controls();}
}
buttons.lift.onclick=()=>run(async()=>{await each(liftTicks,()=>record(true));if(!closed){phase='lifted';show(phase);}});
buttons.release.onclick=()=>run(async()=>{await each(releaseTicks,()=>record(false));if(!closed){phase='released';show(phase);}});
buttons.replay.onclick=()=>run(async()=>{
  const final=active.checkpoint();
  await fresh();if(closed)return;
  await each(frames.length,index=>{
    const saved=frames[index],{receipt}=saved;
    const actual=active.step(receipt.commands,{wrenches:receipt.wrenches});
    if(!same(actual,receipt)||!same(poses(),saved.poses))throw new Error(`Diverged at tick ${index+1}`);
  });
  if(closed)return;
  if(!same(active.checkpoint(),final))throw new Error('Diverged in final checkpoint');
  show('replayed exactly');
});
buttons.reset.onclick=()=>run(async()=>{await fresh();if(!closed){frames=[];selection=null;phase='ready';render();show(phase,'none');}});
addEventListener('pagehide',e=>{
  if(e.persisted||closed)return;
  closed=true;
  observer.disconnect();canvas.removeEventListener('pointerdown',select);view.dispose();active.dispose();
});
resize();show(phase);controls();
