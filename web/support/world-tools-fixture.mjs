// A small yard shared by the tool tests, the installed consumer and the bench:
// a stack on a fixed base, a ball above a pad, a puck on the ground, a sensor
// and an actor. Not part of the published API.
const box=(width,height,depth)=>({kind:'box',width,height,depth});
const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});

export const yard=Object.freeze({format:'this.world/1',scene:{version:'2',
  materials:[{id:'paint',baseColor:'#cc3322'}],
  nodes:[
    {id:'base',position:[0,.25,0],primitive:box(1,.5,1)},
    {id:'crate',position:[0,.75,0],primitive:box(.5,.5,.5),material:'paint'},
    {id:'lid',position:[0,1.25,0],primitive:box(.5,.5,.5),material:'paint'},
    {id:'handle',parent:'lid',position:[0,.3,0],primitive:{kind:'sphere',radius:.05}},
    {id:'pad',position:[3,.25,0],primitive:box(1,.5,1)},
    {id:'ball',position:[3,2,0],primitive:{kind:'sphere',radius:.2}},
    {id:'puck',position:[-1.5,.1,0],primitive:box(.4,.2,.4)},
    {id:'gate',position:[0,.75,0],primitive:box(.8,.8,.8)},
    {id:'walker',position:[-3,0,2],primitive:{kind:'sphere',radius:.35}}]},
  simulation:{actors:[{id:'walker',speed:2}],bodies:[
    {id:'base',mode:'fixed',shape:half(.5,.25,.5)},
    {id:'crate',mode:'dynamic',shape:half(.25,.25,.25)},
    {id:'lid',mode:'dynamic',shape:half(.25,.25,.25)},
    {id:'pad',mode:'fixed',shape:half(.5,.25,.5)},
    {id:'ball',mode:'dynamic',shape:{kind:'sphere',radius:.2}},
    {id:'puck',mode:'dynamic',shape:half(.2,.1,.2)},
    {id:'gate',mode:'fixed',sensor:true,shape:half(.4,.4,.4)}]}});

/** The commands of one tick: the walker pushes along +x. */
export const walk=world=>[world.actor('walker').intent([1,0],world.tick)];

/** `count` dynamic boxes resting on the ground in a square grid, each touching none. */
export function field(count){
  const side=Math.ceil(Math.sqrt(count)), nodes=[], bodies=[];
  for(let i=0;i<count;i++){
    const id='box'+String(i).padStart(3,'0');
    nodes.push({id,position:[(i%side)*.6,.2,Math.floor(i/side)*.6],primitive:box(.4,.4,.4)});
    bodies.push({id,mode:'dynamic',shape:half(.2,.2,.2)});
  }
  return {format:'this.world/1',scene:{version:'2',nodes},simulation:{bodies}};
}
