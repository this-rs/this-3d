const start=[-2,3,0], goal=[2,3,0], payloadRadius=.25, clearanceRadius=.30;
const gate={position:[0,3,.32],halfExtents:[.09,1,.15]};
const source={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'payload',position:start,primitive:{kind:'sphere',radius:payloadRadius}},
    {id:'gate',position:gate.position,primitive:{kind:'box',width:.18,height:2,depth:.30}},
  ]},
  simulation:{gravity:[0,0,0],bodies:[
    {id:'payload',mode:'dynamic',density:100,shape:{kind:'sphere',radius:payloadRadius}},
    {id:'gate',mode:'fixed',shape:{kind:'box',halfExtents:gate.halfExtents}},
  ]},
};
const subtract=(a,b)=>a.map((v,i)=>v-b[i]);
const norm=v=>Math.hypot(...v);
const corridor=(z)=>[start,[start[0],3,z],[goal[0],3,z],goal];
const candidates=[['straight',[start,goal]],['narrow-side',corridor(.32)],['wide-side',corridor(-.65)]];
const checkpointTick=60, maxTicks=540;
function sweepLeg(world,a,b){
  const direction=subtract(b,a);
  return world.sweepSphere({center:a,radius:clearanceRadius,direction,maxDistance:norm(direction),mode:'fixed'})??null;
}
function sampledClearance([x,,z]){
  // Independently computed planar distance from the sphere centre to the box.
  // The straight driving programme holds the payload inside the box's Y span.
  const dx=Math.max(0,Math.abs(x-gate.position[0])-gate.halfExtents[0]);
  const dz=Math.max(0,Math.abs(z-gate.position[2])-gate.halfExtents[2]);
  return Math.hypot(dx,dz)-payloadRadius;
}

export async function makeClearanceTrace(createWorld,{restoreAt=[],fromReceipts}={}){
  const document=structuredClone(source), frames=[], restore=new Set(restoreAt);
  let live=await createWorld(document,{journalLimit:8}), targetIndex=0;
  try{
    // Begin slightly past the sphere's front face because world.raycast has
    // no body filter. This suffix includes the gate and the entire open exit.
    const rayOrigin=[start[0]+payloadRadius+.01,3,0];
    const pointRay=live.raycast({origin:rayOrigin,direction:[1,0,0],maxDistance:goal[0]-rayOrigin[0]})??null;
    const checks=candidates.map(([name,points])=>({
      name,legs:points.slice(1).map((next,i)=>sweepLeg(live,points[i],next)),
    }));
    const selected=checks.find(row=>row.legs.every(leg=>leg===null))?.name??null;
    const route=candidates.find(([name])=>name===selected)?.[1]?.slice(1)??[];
    let reached=false;
    for(let i=0;i<maxTicks&&targetIndex<route.length;i++){
      if(restore.has(i)){
        const snapshot=structuredClone(live.checkpoint());
        live.dispose();
        live=await createWorld(document,{snapshot,journalLimit:8});
      }
      const target=route[targetIndex];
      let receipt;
      if(fromReceipts){
        const row=fromReceipts[i];
        if(!row)throw new Error('Clearance replay ended before arrival');
        receipt=live.step(row.commands,{wrenches:row.wrenches});
      }else{
        // Explicit bounded host servo; the clearance API itself chooses no
        // controls and does not apply or hide motion.
        const state=live.rigidBodyKinematics('payload');
        const raw=subtract(target,state.centerOfMass).map((error,i)=>100*error-55*state.linearVelocity[i]);
        const magnitude=norm(raw), scale=magnitude>100?100/magnitude:1;
        receipt=live.step([],{wrenches:[{body:'payload',atTick:state.tick,force:raw.map(value=>value*scale)}]});
      }
      const state=live.rigidBodyKinematics('payload');
      const pose=live.pose('payload');
      const overlap=live.overlapSphere({center:pose.position,radius:payloadRadius,mode:'fixed'});
      frames.push({tick:receipt.tick,receipt,pose,overlap,leg:targetIndex,clearance:sampledClearance(pose.position)});
      if(norm(subtract(target,pose.position))<.025&&norm(state.linearVelocity)<.035){
        targetIndex++;
        reached=targetIndex===route.length;
      }
    }
    if(fromReceipts&&frames.length!==fromReceipts.length)throw new Error('Clearance replay did not consume all inputs');
    const final=live.pose('payload').position;
    const distanceToGoal=norm(subtract(goal,final));
    const minimumClearance=frames.length?Math.min(...frames.map(frame=>frame.clearance)):null;
    const noOverlap=frames.length>0&&frames.every(frame=>frame.overlap.hits.length===0);
    const pass=pointRay===null&&checks[0].legs[0]?.id==='gate'&&checks[1].legs.some(leg=>leg?.id==='gate')&&
      selected==='wide-side'&&reached&&distanceToGoal<.025&&minimumClearance>.25&&noOverlap;
    return {format:'this-3d.world-clearance/1',checkpointTick,checks,pointRay,selected,
      reached,distanceToGoal,minimumClearance,noOverlap,frames,pass};
  }finally{live.dispose();}
}

export function firstClearanceDifference(expected,actual){
  for(const field of ['format','checkpointTick','checks','pointRay','selected','reached','distanceToGoal','minimumClearance','noOverlap','pass'])
    if(JSON.stringify(expected[field])!==JSON.stringify(actual[field]))return {field,expected:expected[field],actual:actual[field]};
  if(expected.frames.length!==actual.frames.length)return {field:'frames.length',expected:expected.frames.length,actual:actual.frames.length};
  for(let i=0;i<expected.frames.length;i++){
    const a=expected.frames[i],b=actual.frames[i];
    for(const field of ['tick','receipt','pose','overlap','leg','clearance'])
      if(JSON.stringify(a[field])!==JSON.stringify(b[field]))return {tick:a.tick,field,expected:a[field],actual:b[field]};
  }
  return null;
}
