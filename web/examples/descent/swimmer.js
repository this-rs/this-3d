import {MOTION_STEP as dt} from '../../src/motion.js';
import {createSwimmerPhysics} from '../../src/swimmer-physics.js';
import {createSwimmerLoads} from '../../src/swimmer-loads.js';
import {createLake} from './wake-surface.js';

// Couple the articulated pose and the surface at the same fixed frequency
// as heave and pitch. A slow display must not turn a whole arm recovery
// into one very large impulse at a single cell.
export function createSwimmer({groundAt,avatar,wake,lake=createLake(wake),shore,runoff,froth,splash,footLoads,upload,close,viewportHeight}){
  const body=createSwimmerPhysics(),rig=createSwimmerLoads();
  let input,state,loads,clock,nearShore=false;
  const surface=(x,z)=>shore?.sample?.(x,z)??lake.sample(x,z);
  const stations=[];
  function skinLoads(points,water){
    if(water.heave===undefined)return rig.sample({...state,points},surface);
    // Skin drag belongs in the same moving frame as buoyancy. Preserve
    // the real world pose for rendering, wake emission and spray.
    const {heave,heaveSpeed}=water;
    for(let i=0;i<points.length;i++){
      const local=stations[i]??={};
      Object.assign(local,points[i]);
      local.y-=heave;
    }
    return rig.sample({...state,points:stations},(x,z)=>{
      const fluid=surface(x,z);
      fluid.wave-=heave;
      fluid.vertical-=heaveSpeed;
      return fluid;
    });
  }
  function updateCloth(){
    state.hydro.carried=runoff.carried;
    state.hydro.wetness=runoff.wetness;
    state.hydro.drying=runoff.drying;
  }
  function tick({x,z,heading,elapsed,time,distance,speed,dive,wetsuit},track){
    const floor=groundAt(x,z);
    if(!Number.isFinite(floor))throw new RangeError('Outside the terrain chart');
    lake.time=time;
    const water=surface(x,z);
    // Follow the bulk displacement of the water column. Applying the
    // lake's thin surface drag alone would strand a floating swimmer
    // metres below each passing crest, even in a long rolling swell.
    const heave=water.heave??0;
    const solved=body.update({carried:runoff.carried,elapsed,floor:floor-heave,speed,distance,dive,yaw:heading,
      loads,...water,wave:(water.waterDepth===0?floor:water.wave)-heave});
    solved.base+=heave;
    solved.velocity+=water.heaveSpeed??0;
    state={x,z,exertion:avatar.exertion,yaw:heading,thrust:dive,elapsed,distance,speed,wetsuit,close:close(solved),...solved};
    // Let joints yield to the previous tick's pressure before the next
    // sample overwrites the station buffer. The body already took the impulse.
    avatar.update(state,lake.height,state.wet&&loads?rig.reactions:undefined);
    if(track)footLoads.update(state,avatar.soles,runoff.carried);
    const points=avatar.points;
    // Do not lose the approach velocity of the leading foot just
    // because the pelvis is still above dry sand.
    const entering=nearShore&&floor<.48;
    loads=state.wet||entering?skinLoads(points,water):undefined;
    if(!loads)rig.reset();
    state.hydro={wave:water.waterDepth===0?undefined:water.wave,support:state.support,waterFraction:state.displacedVolume/.0825,
      propulsion:loads?.propulsion??0,dragArea:loads?.dragArea??0};
    if(wake.update({...state,contacts:points,reactions:rig.reactions,surface:lake.sample,contactSurface:shore?.sample}))upload();
    // Return the shore flux before the next load sample, even when a
    // slow display groups several physics steps into one render.
    shore?.update(x,z,time,nearShore,points,avatar.soles);
    splash?.advance(dt,elapsed);
    froth?.advance(dt);
    runoff.update({...state,points,tips:avatar.tips,viewportHeight:viewportHeight()});
    avatar.applyFilm(runoff.layers,runoff.transport);
    updateCloth();
    clock=elapsed;
  }
  return function simulate({x=0,z=0,yaw=0,heading=yaw,elapsed=0,distance=0,moving=false,
    time=elapsed,run=false,pace,exertion,dive=0,wetsuit=false,landed=true,footContact=true}={}){
    avatar.exertion=exertion;
    const floor=groundAt(x,z);
    const f=Math.min(1,Math.max(0,-floor/1.3));
    nearShore=!!shore&&landed&&Math.abs(floor)<1.55;
    const speed=moving?(pace??((run?4.6:1.75)*(1-f)+(run?1.9:1.18)*f)):0;
    const goal={x,z,heading,elapsed,time,distance,speed,dive,wetsuit};
    const duration=input?elapsed-input.elapsed:0;
    // A short teleport can be inside the water solver's chart. Never
    // deposit pressure along its interpolated, physically unwalked path.
    const track=footLoads&&landed&&footContact&&(!input||duration<=0||duration>.5||
      footLoads.continuous(input,goal));
    if(footLoads&&!track)footLoads.reset();
    // Slow redraws on land are not seeks. Catch up the cloth clock
    // without reskinning the avatar sixty times per second of idle time.
    const resting=input&&duration>.08&&!state.wet&&!moving&&!input.speed&&
      x===input.x&&z===input.z&&distance===input.distance&&wetsuit===input.wetsuit;
    // Keep the shore coupled at fixed ticks on ordinary redraws. After
    // a long pause its chart restarts, but the same dry walker retains
    // moisture and must advance the garment clock rather than seek.
    if(resting&&(duration>.5||(!nearShore&&!runoff.active&&!wake.active&&!avatar.acting&&!avatar.settling))){
      tick(goal,track);
    }else if(!input||duration<0||duration>.5||distance<input.distance||
      Math.hypot(input.x-x,input.z-z)>(duration?3:0)){
      body.reset();
      rig.reset();
      wake.reset();
      splash?.reset();
      froth?.reset();
      runoff.reset();
      loads=undefined;
      avatar.reset();
      footLoads?.reset();
      tick(goal,track);
    }else if(duration>0){
      const turn=Math.atan2(Math.sin(heading-input.heading),Math.cos(heading-input.heading));
      while(elapsed-clock>=dt-1e-8){
        const t=Math.min(1,(clock+dt-input.elapsed)/duration);
        const at=k=>input[k]+(goal[k]-input[k])*t;
        tick({elapsed:clock+dt,time:at('time'),x:at('x'),z:at('z'),heading:input.heading+turn*t,
          distance:at('distance'),speed:at('speed'),dive,wetsuit},track);
      }
    }else if(state.wetsuit!==wetsuit||state.close!==close(state)||input.heading!==heading){
      state={...state,wetsuit,close:close(state),yaw:heading};
      avatar.update(state,lake.height);
      runoff.update({...state,points:avatar.points,tips:avatar.tips,viewportHeight:viewportHeight()});
      avatar.applyFilm(runoff.layers,runoff.transport);
      updateCloth();
    }
    // A stationary view can start or stop displaying the beach when
    // the camera returns from orbit without a gameplay clock step.
    if(duration===0&&shore)shore.update(x,z,time,nearShore,avatar.points,avatar.soles);
    if(duration===0&&track)footLoads.update(state,avatar.soles,runoff.carried);
    input=goal;
    return state;
  };
}
