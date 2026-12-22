import {createWorld} from '@this-rs/3d/world';
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const doc={format:'this.world/1',scene:{version:'2',nodes:[
  {id:'floor',position:[0,-.5,0],primitive:{kind:'box',width:40,height:1,depth:40}},
  ...Array.from({length:5},(_,i)=>({id:'crate'+i,position:[-3,.5+i,2],primitive:{kind:'box',width:1,height:1,depth:1}})),
  {id:'ball',position:[2,.3,1],primitive:{kind:'sphere',radius:.3}},
  {id:'lift',position:[5,1,0],primitive:{kind:'box',width:2,height:.2,depth:2}},
  {id:'hero',position:[0,0,0],primitive:{kind:'sphere',radius:.35}}]},
  simulation:{actors:[{id:'hero',speed:3}],paths:[{id:'lift',keys:[{tick:0,position:[5,1,0]},{tick:600,position:[5,3,4]}]}],
   bodies:[{id:'floor',mode:'fixed',shape:box(20,.5,20)},...Array.from({length:5},(_,i)=>({id:'crate'+i,mode:'dynamic',shape:box(.5,.5,.5)})),{id:'ball',mode:'dynamic',shape:{kind:'sphere',radius:.3}},{id:'lift',mode:'kinematic',shape:box(1,.1,1)}]}};
const a=await createWorld(doc), b=await createWorld(doc);
let worst=0;
for(let t=0;t<600;t++){
  const cmd=w=>[{actor:'hero',observedAt:t,move:[Math.sin(t/50)*.9,Math.cos(t/70)*.4]}];
  a.step(cmd(a));
  const o=t%50===10?[t*3,(t%3)-1,-t*2]:undefined;
  const r=b.step(cmd(b),o?{origin:o}:{});
  const origin=b.origin;
  for(const id of ['hero','ball','crate4','lift','floor']){
    const p=a.pose(id).position,q=b.pose(id).position.map((v,k)=>v+origin[k]);
    const d=Math.hypot(...p.map((v,k)=>v-q[k]));
    if(d>worst){worst=d;console.log(t,id,d);}
  }
}
console.log('worst',worst,b.origin,b.visible().origin);
const s=await createWorld(doc,{snapshot:b.checkpoint()});console.log(s.origin,JSON.stringify(s.visible())===JSON.stringify(b.visible()));
const v=await createWorld(doc,{visible:b.visible()});console.log(v.origin,JSON.stringify(v.visible())===JSON.stringify(b.visible()));
// asleep?
const {world}=await (async()=>{const {PhysicsWorld}=await import('@this-rs/3d/physics');const world=await PhysicsWorld.create({});return {world};})();
world.addRigidBody('c',{position:[0,.5,0],shape:box(.5,.5,.5)});world.addRigidBody('d',{position:[0,1.5,0],shape:box(.5,.5,.5)});
for(let i=0;i<400;i++)world.step();
const body=world.props.get('c').body;console.log('asleep',body.isSleeping());
world.rebase([1000,0,-300]);console.log(body.isSleeping(),body.translation());world.refreshQueries();console.log(body.isSleeping());world.step();console.log(body.isSleeping(),body.translation());
world.dispose();
