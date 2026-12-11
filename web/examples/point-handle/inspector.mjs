import {createWorld} from '@this-rs/3d/world';
import {mountSceneV2} from '@this-rs/3d/scene-v2';

const source={
  format:'this.world/1',
  scene:{
    version:'2',
    camera:{kind:'orthographic',position:[4,3.8,6],target:[0,1.35,0],left:-2.2,right:2.2,top:2.2,bottom:-2.2},
    materials:[{id:'floor',baseColor:'#25364b'},{id:'payload',baseColor:'#51ddc1'}],
    nodes:[
      {id:'floor',primitive:{kind:'plane',width:4,depth:4},material:'floor'},
      {id:'payload',position:[0,.25,0],primitive:{kind:'sphere',radius:.25},material:'payload',label:'Payload'},
    ],
  },
  simulation:{bodies:[{id:'payload',mode:'dynamic',density:100,shape:{kind:'sphere',radius:.25},restitution:0}]},
};
const handle={body:'payload',localAnchor:[0,0,0],target:[0,2.8,0],stiffness:300,damping:90,maxForce:150,maxTorque:10};
const tickBatch=6,liftTicks=180,releaseTicks=15;
const canvas=document.querySelector('canvas'),status=document.querySelector('#receipt');
const buttons=Object.fromEntries(['lift','release','replay','reset'].map(id=>[id,document.getElementById(id)]));
const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
let active,busy=false,closed=false,phase='ready',frames=[];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b); // Same-build authored fixture and accepted inputs only.
const controls=()=>{
  buttons.lift.disabled=busy||closed||phase!=='ready';
  buttons.release.disabled=busy||closed||phase!=='lifted';
  buttons.replay.disabled=busy||closed||phase!=='released';
  buttons.reset.disabled=busy||closed;
};

const world=await createWorld(source);
active=world;
const initial=world.checkpoint();
const view=mountSceneV2(canvas,source.scene,{overlay:document.querySelector('#labels')});
const payload=view.objects.get('payload');
const resize=()=>{view.resize(canvas.clientWidth,canvas.clientHeight,Math.min(2,devicePixelRatio));render();};
const observer=new ResizeObserver(resize);
observer.observe(canvas);
function render(){payload.position.fromArray(active.pose('payload').position);view.render();}

function show(name){
  const body=active.rigidBodyKinematics('payload'),last=frames.at(-1)?.receipt;
  const force=last?.wrenches?.[0]?.force[1]??0;
  Object.assign(status.dataset,{state:name,tick:active.tick,height:body.centerOfMass[1],verticalSpeed:body.linearVelocity[1],force});
  status.textContent=`${name}\nTick ${active.tick} · height ${body.centerOfMass[1].toFixed(3)} m · vertical speed ${body.linearVelocity[1].toFixed(3)} m/s\nLast accepted upward force: ${force.toFixed(2)} N`;
}

async function each(n,fn){
  for(let i=0;i<n&&!closed;i++){
    fn(i);
    if((i+1)%tickBatch===0||i===n-1){render();await raf();}
  }
}
function record(withHandle){
  const receipt=active.step([],withHandle?{wrenches:[active.pointSpring(handle)]}:{});
  frames.push({receipt,pose:active.pose('payload')});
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
    const {receipt,pose}=frames[index];
    const actual=active.step(receipt.commands,{wrenches:receipt.wrenches});
    if(!same(actual,receipt)||!same(active.pose('payload'),pose))throw new Error(`Diverged at tick ${index+1}`);
  });
  if(closed)return;
  if(!same(active.checkpoint(),final))throw new Error('Diverged in final checkpoint');
  show('replayed exactly');
});
buttons.reset.onclick=()=>run(async()=>{await fresh();if(!closed){frames=[];phase='ready';render();show(phase);}});
addEventListener('pagehide',e=>{
  if(e.persisted||closed)return;
  closed=true;
  observer.disconnect();view.dispose();active.dispose();
});
resize();show(phase);controls();
