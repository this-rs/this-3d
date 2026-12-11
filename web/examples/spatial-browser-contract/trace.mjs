const panel={id:'panel',position:[-2,2,0],primitive:{kind:'box',width:2.4,height:1,depth:.4}};
const badge={id:'badge',position:[0,3.4,.6],primitive:{kind:'box',width:.4,height:.4,depth:.2}};
const camera={kind:'orthographic',position:[0,2,6],target:[0,2,0],
  left:-5,right:5,bottom:-2,top:2,near:.1,far:20};
const scene={version:'2',camera,nodes:[panel,badge]};
const source={format:'this.world/1',scene,simulation:{gravity:[0,0,0],bodies:[
  {id:'panel',mode:'kinematic',shape:{kind:'compound',parts:[
    {shape:{kind:'box',halfExtents:[.25,.4,.2]},position:[-.75,0,0]},
    {shape:{kind:'box',halfExtents:[.25,.4,.2]},position:[.75,0,0]},
  ]}},
],paths:[{id:'panel',keys:[{tick:0,position:panel.position},{tick:8,position:[2,2,0]}]}]}};

export const viewport={left:137,top:59,width:500,height:200};
export const phases=[0,4,8,12].map(tick=>{
  const x=-2+Math.min(tick,8)*.5;
  return {tick,points:[[x-.8,2],[x,2],[x+.8,2],[0,3.4],[-3.9,2]]};
});
export function pointerAt([x,y],rect=viewport){
  return {clientX:rect.left+(x+5)*rect.width/10,clientY:rect.top+(4-y)*rect.height/4,rect};
}

const round=v=>Math.round(v*1e8)/1e8 || 0;
const point=v=>v.map(round);
export async function makeSpatialWitness({createWorld,buildSceneV2,pickSceneObject},{restoreAt=[]}={}){
  let world=await createWorld(source);
  const view=buildSceneV2(scene);
  let live=true;
  const syncPose=()=>{
    const pose=world.pose('panel'), object=view.objects.get('panel');
    object.position.fromArray(pose.position);
    object.quaternion.fromArray(pose.rotation);
  };
  syncPose();
  return {
    async advanceTo(tick){
      while(world.tick<tick){
        world.step();
        if(restoreAt.includes(world.tick)){
          const snapshot=structuredClone(world.checkpoint());
          world.dispose();
          world=await createWorld(source,{snapshot});
        }
      }
      syncPose();
      return point(world.pose('panel').position);
    },
    probe(pointer){
      const {clientX,clientY,rect}=pointer;
      const render=pickSceneObject(view.camera,view.objects,pointer);
      const x=10*(clientX-rect.left)/rect.width-5,y=4-4*(clientY-rect.top)/rect.height;
      const origin=[x,y,6],direction=[0,0,-1];
      const ray=world.raycast({origin,direction,maxDistance:10});
      const sweep=world.sweepSphere({center:origin,radius:.1,direction,maxDistance:10});
      const overlap=world.overlapSphere({center:[x,y,0],radius:.1});
      return {tick:world.tick,render:render?{id:render.id,point:point(render.point)}:null,
        ray:ray?{id:ray.id,point:point(ray.position),tick:ray.tick}:null,
        sweep:sweep?{id:sweep.id,part:sweep.part,center:point(sweep.center),tick:sweep.tick}:null,
        overlap};
    },
    dispose(){
      if(live){live=false;try{view.dispose();}finally{world.dispose();}}
    },
  };
}

export async function makeSpatialTrace(api,options){
  const witness=await makeSpatialWitness(api,options);
  try{
    const result=[];
    for(const phase of phases){
      const position=await witness.advanceTo(phase.tick);
      result.push({position,probes:phase.points.map(p=>witness.probe(pointerAt(p)))});
    }
    return result;
  }finally{witness.dispose();}
}
