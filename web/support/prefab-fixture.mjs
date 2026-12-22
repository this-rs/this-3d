// One library for a door, an interactive object, a vehicle and a character,
// and the two logics they share. Used by the composition run-time witness and
// its controlled defects; nothing here is part of the public API.
import {createHash} from 'node:crypto';
import {COMPOSITION_FORMAT as format} from '@this-rs/3d/compositions';
import {MODULE_API as api} from '@this-rs/3d/modules';
import {cookStaticMeshGlb} from '@this-rs/3d/mesh-authoring';

const composition=(id,revision)=>({id,revision});
// A door: a fixed post, a leaf on a hinge with a stop, a handle to hang something on.
// The hinge stands clear of the post, so the turning leaf never touches it.
export const door={format,id:'door',revision:1,
  parameters:{swing:{type:'number',default:1.5,min:.2,max:3},push:{type:'number',default:-6,min:-200,max:0},tint:{type:'color',default:'#8a5a2b'}},
  materials:[{id:'wood',baseColor:{param:'tint'}}],
  nodes:[{id:'post',position:[0,1,0],primitive:{kind:'box',width:.2,height:2,depth:.2}},
    {id:'leaf',material:'wood',position:[.8,1,0],primitive:{kind:'box',width:1,height:1.9,depth:.08}}],
  sockets:[{id:'handle',parent:'leaf',position:[.35,0,.06]}],
  bodies:[{node:'post',mode:'fixed',collider:'exact'},{node:'leaf',mode:'dynamic',collider:'exact',density:20}],
  joints:[{kind:'revolute',a:'post',b:'leaf',anchorA:[.25,0,0],anchorB:[-.55,0,0],axisA:[0,1,0],axisB:[0,1,0],options:{limits:[0,{param:'swing'}]}}],
  modules:[{ref:'push',version:1,config:{fz:{param:'push'},until:40},ports:{subject:'leaf'}}]};
// An interactive object: a crate the host gives birth to, a label on it, a pad that senses it.
export const crate={format,id:'crate',revision:2,
  parameters:{size:{type:'number',default:.6,min:.2,max:2}},
  nodes:[{id:'box',position:[0,2,0],primitive:{kind:'box',width:{param:'size'},height:{param:'size'},depth:{param:'size'}}},
    {id:'label',parent:'box',position:[0,.5,0],primitive:{kind:'quad',width:.2,height:.1}},
    {id:'pad',position:[0,2,0],primitive:{kind:'sphere',radius:1.2}}],
  bodies:[{node:'box',mode:'dynamic',collider:'exact',activation:'host'},{node:'pad',mode:'fixed',sensor:true,collider:'exact'}]};
export const wheel={format,id:'wheel',revision:1,
  parameters:{radius:{type:'number',default:.3,min:.1,max:.6}},
  nodes:[{id:'tyre',primitive:{kind:'sphere',radius:{param:'radius'}}}],
  bodies:[{node:'tyre',mode:'dynamic',collider:'exact',friction:1}]};
const axle=(name,x,z)=>({kind:'revolute',a:'deck',b:name+'.tyre',anchorA:[x,-.2,z],anchorB:[0,0,0],axisA:[0,0,1],axisB:[0,0,1]});
// A vehicle: a deck on four wheels pinned at an exact revision, each on its axle, and a hitch.
export const cart={format,id:'cart',revision:4,
  parameters:{thrust:{type:'number',default:20,min:0,max:400}},
  nodes:[{id:'deck',position:[0,.5,0],primitive:{kind:'box',width:2,height:.2,depth:1}}],
  sockets:[{id:'hitch',parent:'deck',position:[-1.1,.1,0]}],
  bodies:[{node:'deck',mode:'dynamic',collider:'exact',density:30}],
  uses:[['fl',.8,.85],['fr',.8,-.85],['rl',-.8,.85],['rr',-.8,-.85]].map(([name,x,z])=>({name,composition:composition('wheel',1),placement:[x,.3,z]})),
  joints:[axle('fl',.8,.85),axle('fr',.8,-.85),axle('rl',-.8,.85),axle('rr',-.8,-.85)],
  modules:[{ref:'push',version:1,config:{fx:{param:'thrust'},until:90},ports:{subject:'deck'}}]};
// A character: a walker, a place to wear something, and where it wants to go.
export const walker={format,id:'walker',revision:2,
  parameters:{speed:{type:'number',default:2,min:.5,max:6},tint:{type:'color',default:'#4477aa'},
    x:{type:'number',default:0,min:-50,max:50},z:{type:'number',default:0,min:-50,max:50}},
  materials:[{id:'skin',baseColor:{param:'tint'}}],
  nodes:[{id:'body',material:'skin',primitive:{kind:'sphere',radius:.3}}],
  sockets:[{id:'head',parent:'body',position:[0,.45,0]}],
  actors:[{node:'body',speed:{param:'speed'}}],
  modules:[{ref:'seek',version:2,config:{x:{param:'x'},z:{param:'z'}},ports:{self:'body'}}]};
// Another body for the same logic: wider, faster, with a beacon instead of a head.
export const rover={format,id:'rover',revision:1,
  parameters:{x:{type:'number',default:0,min:-50,max:50},z:{type:'number',default:0,min:-50,max:50}},
  nodes:[{id:'hull',primitive:{kind:'box',width:.8,height:.4,depth:.8}},
    {id:'beacon',parent:'hull',position:[0,.4,0],primitive:{kind:'sphere',radius:.08}}],
  actors:[{node:'hull',radius:.5,speed:4}],
  modules:[{ref:'seek',version:2,config:{x:{param:'x'},z:{param:'z'},reach:1},ports:{self:'hull'}}]};
// Something to mount on a socket: visual only.
export const lamp={format,id:'lamp',revision:1,
  nodes:[{id:'shade',primitive:{kind:'sphere',radius:.1}},{id:'glow',parent:'shade',position:[0,-.1,0],primitive:{kind:'quad',width:.1,height:.1}}]};

// A 1 m plate; `relief` makes another revision of the same asset.
export function plate(relief=0){
  const positions=[],faces=[],cells=4,at=(i,j)=>j*(cells+1)+i;
  for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++){
    const x=i/cells-.5,y=j/cells-.5;
    positions.push([x,y,relief*Math.max(0,1-4*(x*x+y*y))**2]);
  }
  for(let j=0;j<cells;j++)for(let i=0;i<cells;i++)faces.push({vertices:[at(i,j),at(i+1,j),at(i+1,j+1)]},{vertices:[at(i,j),at(i+1,j+1),at(i,j+1)]});
  return cookStaticMeshGlb({positions,faces});
}
export const assetRecord=(id,bytes)=>({id,bytes,sha256:createHash('sha256').update(bytes).digest('hex'),license:'CC0-1.0',provenance:'Original synthetic plate'});
/** A statue shown from a catalog asset pinned at `revision`; its collider is declared, never derived. */
export const statue=revision=>({format,id:'statue',revision:1,
  nodes:[{id:'figure',position:[0,.6,0],asset:{id:'statue',revision}}],
  bodies:[{node:'figure',mode:'fixed',collider:{kind:'box',halfExtents:[.5,.5,.1]}}]});

// --- The logics of the host ---------------------------------------------------
const range=(min,max,value)=>({type:'number',min,max,default:value});
/** Walk the actor on `self` to a point and stop within reach of it. */
export const seek={api,ref:'seek',version:2,ports:{self:'actor'},requires:['pose','intent:self'],
  config:{x:range(-50,50,0),z:range(-50,50,0),reach:range(.1,5,.5)},budget:{commands:1,stateBytes:128},initial:{steps:0,arrived:false},
  tick({state,view,ports,config}){
    const me=view.pose(ports.self).position,dx=config.x-me[0],dz=config.z-me[2],far=Math.hypot(dx,dz);
    if(far<=config.reach)return {state:{steps:state.steps,arrived:true}};
    return {state:{steps:state.steps+1,arrived:false},intents:[{actor:ports.self,move:[dx/far,dz/far]}]};
  }};
/** Push the body on `subject` with a constant force for a number of ticks. */
export const push={api,ref:'push',version:1,ports:{subject:'body'},requires:['wrench:subject'],
  config:{fx:range(-400,400,0),fy:range(-400,400,0),fz:range(-400,400,0),until:range(0,6000,60)},budget:{commands:1,stateBytes:64},initial:{ticks:0},
  tick({state,ports,config}){
    if(state.ticks>=config.until)return {state};
    return {state:{ticks:state.ticks+1},wrenches:[{body:ports.subject,force:[config.fx,config.fy,config.fz]}]};
  }};

export const ground={format:'this.world/1',seed:7,scene:{version:'2',nodes:[{id:'ground',position:[0,-.25,0],primitive:{kind:'box',width:60,height:.5,depth:60}}]},
  simulation:{gravity:[0,-9.81,0],bodies:[{id:'ground',mode:'fixed',shape:{kind:'box',halfExtents:[30,.25,30]},friction:1}]}};
/** What the host of this fixture allows each instance, written with the port names of the logics. */
export const allow=names=>Object.fromEntries(names.map(name=>[name,{seek:['pose','intent:self'],push:['wrench:subject']}]));
