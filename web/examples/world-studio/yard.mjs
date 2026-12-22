// What the studio opens on: a ball on a ramp, a stack in its way, a door on a
// hinge, a pad and a walker. Any world document can take its place.
const box=(width,height,depth)=>({kind:'box',width,height,depth}), half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const tilt=Math.PI/10, lean=[0,0,-Math.sin(tilt/2),Math.cos(tilt/2)];
export const yard={format:'this.world/1',seed:11,
  scene:{version:'2',title:'Yard',camera:{position:[5.2,4.2,7.4],target:[.4,.8,0],fov:38},
    lights:[{kind:'hemisphere',skyColor:'#ffffff',groundColor:'#8d8f92',intensity:1.1},{kind:'directional',direction:[-2,-5,-3],intensity:2.4,castsShadow:true,shadowExtent:9}],
    environment:{sky:{mode:'color',zenith:'#c9cbce'}},
    materials:[{id:'floor',baseColor:'#d9dadb',roughness:1},{id:'steel',baseColor:'#2a2c2f',roughness:.6},{id:'wood',baseColor:'#f4f4f2',roughness:.8},{id:'signal',baseColor:'#e4002b',roughness:.45},{id:'glass',baseColor:'#9aa0a6',opacity:.35}],
    nodes:[
      {id:'floor',position:[0,-.05,0],primitive:box(13,.1,8),material:'floor'},
      {id:'ramp',position:[-3,1,0],quaternion:lean,primitive:box(3,.12,1.2),material:'steel'},
      {id:'ball',position:[-4,1.75,0],primitive:{kind:'sphere',radius:.26},material:'wood'},
      ...[0,1,2,3].map(i=>({id:'crate-'+(i+1),position:[.9,.25+.5*i,0],primitive:box(.5,.5,.5),material:'wood'})),
      {id:'post',position:[2.4,.9,-.9],primitive:box(.12,1.8,.12),material:'steel'},
      {id:'door',position:[2.95,.95,-.9],primitive:box(.9,1.6,.08),material:'wood'},
      {id:'handle',parent:'door',position:[.33,0,.09],primitive:{kind:'sphere',radius:.05},material:'steel'},
      {id:'pad',position:[3.4,.15,1.5],primitive:box(1.2,.3,1.2),material:'steel'},
      {id:'drop',position:[3.4,2.6,1.5],primitive:{kind:'sphere',radius:.2},material:'wood'},
      {id:'walker',position:[-1,0,2.4],primitive:{kind:'capsule',radius:.3,halfHeight:.25},material:'glass'}]},
  simulation:{actors:[{id:'walker',speed:1.6,radius:.35}],
    bodies:[{id:'ramp',mode:'fixed',shape:half(1.5,.06,.6)},{id:'ball',mode:'dynamic',density:3,friction:.8,shape:{kind:'sphere',radius:.26}},
      ...[0,1,2,3].map(i=>({id:'crate-'+(i+1),mode:'dynamic',shape:half(.25,.25,.25)})),
      {id:'post',mode:'fixed',shape:half(.06,.9,.06)},{id:'door',mode:'dynamic',density:.6,shape:half(.45,.8,.04)},
      {id:'pad',mode:'fixed',restitution:.2,shape:half(.6,.15,.6)},{id:'drop',mode:'dynamic',shape:{kind:'sphere',radius:.2}}],
    joints:[{kind:'revolute',a:'post',b:'door',anchorA:[.08,0,0],anchorB:[-.47,-.05,0],axisA:[0,1,0],axisB:[0,1,0],options:{limits:[-1.8,1.8]}}]}};
/** The walker paces along the front: the commands of a tick are a function of the tick alone. */
export const pace=world=>[world.actor('walker').intent([world.tick%360<180?1:-1,0],world.tick)];
