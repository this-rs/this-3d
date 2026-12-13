import {createWorld} from '@this-rs/3d/world';
import {createSceneEditor} from '@this-rs/3d/scene-editor';

const ID='ecluse', BEHAVIOR='raise-on-sensor', MAX_TICK=150;
const closed=[0,.55,0], raised=[0,1.65,0], gateSize=[.25,1.1,1.9];
const base={
  format:'this.world/1',seed:42,
  scene:{version:'2',title:'Écluse · démonstrateur',
    camera:{kind:'perspective',position:[0,4.3,7.6],target:[0,.35,0],fov:45},
    lights:[{kind:'ambient',intensity:1.55},{kind:'directional',direction:[-3,-5,-3],intensity:2}],
    materials:[
      {id:'water',baseColor:'#15738a',roughness:.7},
      {id:'rail',baseColor:'#37566d',roughness:.72},
      {id:'yellow',baseColor:'#ffd76f',emissive:'#d19216',emissiveIntensity:.3},
      {id:'cyan',baseColor:'#6ff8ff',emissive:'#267383',emissiveIntensity:.9},
      {id:'gate',baseColor:'#ff6e36',emissive:'#692503',emissiveIntensity:.3},
    ],
    nodes:[
      {id:'water-plane',material:'water',position:[0,-.015,0],primitive:{kind:'plane',width:8,depth:3.1}},
      {id:'north-bank',material:'rail',position:[0,.1,-1.08],primitive:{kind:'box',width:8,height:.2,depth:.19}},
      {id:'south-bank',material:'rail',position:[0,.1,1.08],primitive:{kind:'box',width:8,height:.2,depth:.19}},
      {id:'sensor-mark',material:'cyan',position:[-2.2,.03,0],label:'Capteur',primitive:{kind:'cylinder',radius:.36,height:.055}},
      {id:'buoy',material:'yellow',position:[-3.8,.22,0],primitive:{kind:'sphere',radius:.22}},
    ]},
  simulation:{gravity:[0,0,0],bodies:[
    {id:'buoy',mode:'dynamic',shape:{kind:'sphere',radius:.22},velocity:[3,0,0],friction:0,restitution:0},
    {id:'sensor-mark',mode:'fixed',shape:{kind:'box',halfExtents:[.3,.32,.6]},sensor:true},
  ]},
};
function fields(value,names){
  if(value===null||typeof value!=='object'||Array.isArray(value) || Object.getPrototypeOf(value)!==Object.prototype
     || Object.keys(value).length!==names.length || !names.every(key=>Object.hasOwn(value,key))){
    throw new TypeError('Expected only '+names.join(', '));
  }
}
async function digest(value){
  const bytes=new TextEncoder().encode(JSON.stringify(value));
  const result=await crypto.subtle.digest('SHA-256',bytes);
  return [...new Uint8Array(result)].map(value=>value.toString(16).padStart(2,'0')).join('');
}
function validateRevision(expected,actual){
  if(!Number.isSafeInteger(expected)||expected!==actual)throw new Error('stale revision');
}
function draft(source){
  const editor=createSceneEditor(source.scene);
  editor.applyTopology(editor.revision,[{kind:'addPrimitive',id:ID,primitive:{
    kind:'box',width:gateSize[0],height:gateSize[1],depth:gateSize[2],
  },position:closed,material:'gate'}]);
  const collider={id:ID,mode:'kinematic',shape:{kind:'box',halfExtents:gateSize.map(n=>n/2)}};
  return {collider,document:{...structuredClone(source),scene:editor.snapshot(),simulation:{
    ...structuredClone(source.simulation),bodies:[...structuredClone(source.simulation.bodies),collider],
  }}};
}
function gateAdmission(world,document){
  const spec=document.scene.nodes.find(node=>node.id===ID);
  const collider=document.simulation.bodies.find(body=>body.id===ID);
  if(!spec||!collider||!([spec.primitive.width,spec.primitive.height,spec.primitive.depth].every((n,i)=>n===2*collider.shape.halfExtents[i])))throw new Error('visible gate and collider differ');
  const hits=world.overlapSphere({center:closed,radius:.05,mode:'kinematic'});
  if(!hits.hits.some(hit=>hit.id===ID))throw new Error('admitted gate collider is not at its visible node');
}
async function observedRun(document){
  const world=await createWorld(document,{journalLimit:MAX_TICK});
  try {
    let triggerTick=null, passageTick=null;
    const frames=[];
    while(world.tick<MAX_TICK){
      const receipt=world.step(), buoy=world.pose('buoy'), gate=world.pose(ID);
      if(!buoy||!gate)throw new Error('fixture body missing');
      if(triggerTick===null && receipt.sensorEvents?.some(event=>event.sensor==='sensor-mark'&&event.body==='buoy'&&event.kind==='enter'))triggerTick=world.tick;
      if(passageTick===null&&buoy.position[0]>.5)passageTick=world.tick;
      frames.push({tick:world.tick,buoy,gate,receipt});
    }
    return {triggerTick,passageTick,frames,finalBuoyX:frames.at(-1).buoy.position[0]};
  } finally {world.dispose();}
}
export async function runGateExperiment(approved){
  const document=structuredClone(approved);
  const closedRun=await observedRun(document);
  const tick=closedRun.triggerTick;
  if(tick===null){
    const sameRun=await observedRun(document);
    if(JSON.stringify(closedRun)!==JSON.stringify(sameRun)||closedRun.passageTick!==null||
       sameRun.frames.some(frame=>Math.abs(frame.gate.position[1]-closed[1])>1e-6)){
      throw new Error('missed sensor changed the gate or passage');
    }
    return {triggerTick:null,control:closedRun,treatment:sameRun,
      divergence:{passageTick:null,finalBuoyDeltaX:0},
      verification:{matchingPrefix:true,configuredLiftTicks:0,stepsPerRun:MAX_TICK,
        sameCommittedScene:true,method:'no sensor entry; isolated replays with no motion scheduled',
        documentDigest:await digest(document),receiptDigest:await digest([closedRun.frames,sameRun.frames])}};
  }
  if(!Number.isSafeInteger(tick)||tick<1||tick>=MAX_TICK-18)throw new Error('closed control never reached the sensor in the trigger window');
  // World paths are immutable. Reconstruct in isolation from the confirmed
  // sensor receipt and prove that both runs are the same through that tick.
  const scheduled=structuredClone(document);
  scheduled.simulation.paths=[{id:ID,keys:[
    {tick:0,position:closed},{tick,position:closed},{tick:tick+18,position:raised},
  ]}];
  const openRun=await observedRun(scheduled);
  const prefix=run=>run.frames.slice(0,tick);
  const matchingPrefix=JSON.stringify(prefix(closedRun))===JSON.stringify(prefix(openRun));
  if(!matchingPrefix||openRun.triggerTick!==tick||
     closedRun.passageTick!==null||openRun.passageTick===null||
     openRun.frames.at(-1).gate.position[1]<1.6)throw new Error('isolated gate experiment did not verify expected causality');
  return {triggerTick:tick,control:closedRun,treatment:openRun,
    divergence:{passageTick:openRun.passageTick,finalBuoyDeltaX:openRun.finalBuoyX-closedRun.finalBuoyX},
    verification:{matchingPrefix,configuredLiftTicks:18,stepsPerRun:MAX_TICK,
      sameCommittedScene:true,method:'isolated replay with authored kinematic path; no live World mutation',
      documentDigest:await digest(document),receiptDigest:await digest([closedRun.frames,openRun.frames])}};
}

export async function createGateHost({sensorMiss=false}={}){
  const sourceDocument=structuredClone(base);
  if(sensorMiss)sourceDocument.scene.nodes.find(node=>node.id==='sensor-mark').position[2]=1.4;
  let source=sourceDocument, world=await createWorld(source), revision=0, behavior=null;
  let documentDigest=await digest(source), proposal=null, disposed=false;
  const live=()=>{if(disposed)throw new Error('gate host disposed');};
  function snapshot(){
    live();
    return {revision,scene:structuredClone(source.scene),worldTick:world.tick,documentDigest,behavior};
  }
  return Object.freeze({
    snapshot,
    async preview(input){
      live();
      fields(input,['baseRevision','id','behavior']);
      const {baseRevision,id,behavior:requested}=input;
      validateRevision(baseRevision,revision);
      if(id!==ID||requested!==BEHAVIOR)throw new TypeError('Only ecluse with raise-on-sensor is supported');
      const {document,collider}=draft(source);
      const candidate=await createWorld(document);
      try {gateAdmission(candidate,document);} finally {candidate.dispose();}
      const signature=await digest(document), ticket='gate:'+baseRevision+':'+signature;
      live();
      validateRevision(baseRevision,revision);
      proposal={document,collider,ticket,signature};
      return {proposal:ticket,baseRevision,scene:structuredClone(document.scene),collider:structuredClone(collider)};
    },
    async commit(input){
      live();
      fields(input,['baseRevision','proposal']);
      const {baseRevision,proposal:ticket}=input;
      validateRevision(baseRevision,revision);
      const ready=proposal;
      if(!ready||typeof ticket!=='string'||ticket!==ready.ticket)throw new Error('unknown gate proposal');
      const candidate=await createWorld(ready.document);
      try {
        gateAdmission(candidate,ready.document);
        live();
        validateRevision(baseRevision,revision);
        if(ready!==proposal)throw new Error('gate proposal was replaced');
      } catch(error){candidate.dispose();throw error;}
      const old=world;
      world=candidate;
      source=ready.document;
      documentDigest=ready.signature;
      revision++;
      behavior=BEHAVIOR;
      proposal=null;
      old.dispose();
      return snapshot();
    },
    async experiment(input){
      live();
      if(behavior!==BEHAVIOR)throw new Error('commit the gate before running an experiment');
      fields(input,['revision','documentHash']);
      validateRevision(input.revision,revision);
      if(input.documentHash!==documentDigest)throw new Error('stale document');
      const report=await runGateExperiment(source);
      live();
      validateRevision(input.revision,revision);
      if(input.documentHash!==documentDigest)throw new Error('stale document');
      return report;
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      world.dispose();
      proposal=null;
    },
  });
}
