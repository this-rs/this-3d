import {Frustum,Matrix4,Sphere,Vector3} from 'three';
import {createPasserby} from '../../presentation/people-scene.js';
import {embeddedBytes} from '../../presentation/people-lead.js';
import {createBodyShadow} from './body-shadow.js';
import {createAvatar} from './avatar.js';
import {lightPeople} from './people-light.js';
import {crowdBatches,ready} from './district-crowd.js';
import {sidewalkPaths,sidewalkPose,crowdPose,crowdPlan} from './sidewalk.js';

// Shadow the actual wrist, elbow and shoulder positions after retargeting.
// Keep the gait solver's heel and metatarsal contacts in the same frame.
function contactShadow(actor,sun,material,i){
  const shadow=createBodyShadow(sun);
  const {walkerOrigin,walkerBounds,walkerJoints,soleEnds}=shadow.uniforms;
  Object.assign(material.uniforms,{['passerOrigin'+i]:walkerOrigin,['passerBounds'+i]:walkerBounds,
    ['passerJoints'+i]:walkerJoints,['passerFeet'+i]:soleEnds});
  const probes=['LeftHand','RightHand',null,null,null,'LeftArm','RightArm',
    'Spine3','Hips','LeftForeArm','RightForeArm','LeftLeg','RightLeg','Head'].map(name=>
      name?actor.group.getObjectByName(name):null);
  const points=probes.map(()=>new Vector3());
  return walker=>{
    if(!walker){walkerOrigin.value[3]=0;return;}
    probes.forEach((bone,j)=>{
      if(bone)points[j].setFromMatrixPosition(bone.matrixWorld);
      else points[j].copy(walker.points[j]);
    });
    points[13].y+=.19;
    shadow.update(points,walker.soles);
  };
}

// Begin looking along the return path before the torso pivots. These
// offsets are analytic so a culled walker can re-enter mid-turn without a pop.
export function sidewalkGesture(path,i,time,pose,slot){
  const future=slot?crowdPose(slot,time+.34):sidewalkPose(path,i,time+.34);
  const ahead=Math.sin(future.yaw-pose.yaw);
  const phase=time+i*2.7;
  const stride=pose.distance*4.2;
  return {neck:.53*ahead+.09*Math.sin(.82*phase),nod:.056*Math.cos(1.34*phase),
    fingers:.19+.025*Math.cos(stride),wrist:.055*Math.sin(stride+.3)};
}

export async function districtPeople(site,elements,anatomy,vesselMap=false,count=0){
  // The promenade can be on a different street from the ordinary walk.
  // Keep the two detailed residents available for either route.
  const slots=count>=2?crowdPlan(site,count):[];
  if(slots.length)await ready;
  const paths=sidewalkPaths(site),people=[];
  const capacity=Math.min(2,Math.max(paths.length,slots.length));
  try{
    for(const [i,el] of [...elements].slice(0,capacity).entries()){
      const data=el.ownerDocument?.getElementById('people-detail-'+i);
      const actor=await createPasserby(embeddedBytes(el),el.dataset.pedestrian,{
        anatomy:anatomy?.(i+1),vesselMap,detail:data?embeddedBytes(data):undefined,deferDetail:true});
      people.push({actor,path:paths[i]});
    }
  }catch(error){
    for(const {actor} of people)actor.dispose();
    throw error;
  }
  // The GLBs are shared across relighting. Each view owns its support
  // history and must not reparent a living rig until it actually draws.
  function bind({scene,sun,sunMap,light,height,wardrobe,material}){
    if(people.length)material.defines.PEDESTRIANS=people.length;
    const shade=people.map(({actor},i)=>contactShadow(actor,sun,material,i));
    const walkers=people.map(()=>createAvatar({height,sun,light,wardrobe}));
    const sphere=new Sphere(undefined,1.35),frustum=new Frustum(),matrix=new Matrix4();
    const ordinary=Math.min(people.length,paths.length);
    const stats={population:ordinary,detailed:0,triangles:0,travel:0,ms:0};
    let crowd;
    function hide(i,group){
      shade[i]();
      if(group.parent===scene)group.visible=false;
    }
    function draw(renderer,camera,pixels,time,active,crowded=false){
      const before=performance.now();
      let visible=0;
      stats.population=crowded&&people.length&&slots.length?slots.length:ordinary;
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      for(const [i,{actor,path}] of people.entries()){
        const {group}=actor,walker=walkers[i];
        const slot=crowded&&slots[i];
        if(!slot&&!path){hide(i,group);continue;}
        const pose=slot?crowdPose(slot,time):sidewalkPose(path,i,time);
        const base=height(pose.x,pose.z);
        sphere.center.set(pose.x,base+1,pose.z);
        const distance2=camera.position.distanceToSquared(sphere.center);
        // Preload before the hands approach the camera. Keep the compact
        // skin and the same simulation running throughout the decode.
        if(active&&distance2<24**2&&actor.detail?.state==='idle')
          actor.detail.request().catch(error=>console.warn('Pedestrian detail',error));
        if(!active||distance2>68**2||!frustum.intersectsSphere(sphere)){
          hide(i,group);
          continue;
        }
        if(group.parent!==scene){
          lightPeople(group,sunMap,light.uniforms);
          scene.add(group);
        }
        group.visible=true;
        const seconds=time+i*1.73;
        walker.update({...pose,elapsed:seconds,swim:0,base,grounded:true});
        const gesture=sidewalkGesture(path,i,time,pose,slot);
        gesture.tissueInterval=distance2>32**2?.125:distance2>14**2?.05:0;
        actor.update(camera,pixels,seconds,walker,pose.speed>.05,gesture);
        shade[i](walker);
        actor.shade(renderer,camera,pixels,sun);
        visible++;
      }
      stats.detailed=visible;
      if(crowded&&active&&people.length&&slots.length>people.length)
        crowd??=crowdBatches({scene,sun,sunMap,light,height,wardrobe},people,slots);
      if(crowd)visible+=crowd.draw(time,camera,frustum,active&&crowded,stats,pixels);
      stats.ms=performance.now()-before;
      return visible;
    }
    return {draw,stats,dispose(){crowd?.dispose();for(const walker of walkers)walker.dispose();}};
  }
  return {bind,detail:people.map(({actor})=>actor.detail),contactSamples:people.map(({actor})=>actor.contacts?.reduce((n,c)=>n+c.samples,0)??0),
    columns:people.map(({actor})=>actor.volume?.()?.columns??0),
    anatomyPoints:people.map(({actor})=>actor.anatomyPoints),dispose(){for(const {actor} of people)actor.dispose();}};
}
