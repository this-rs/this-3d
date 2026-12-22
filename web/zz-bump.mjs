import {PhysicsWorld} from '@this-rs/3d/physics';
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
async function run(what,at=[0,0,0]){
  const world=await PhysicsWorld.create({});
  for(let i=0;i<5;i++)world.addRigidBody('c'+i,{position:[at[0],.5+i,at[2]],shape:box(.5,.5,.5),canSleep:false});
  world.addRigidBody('ball',{position:[at[0]+3,.3,at[2]],shape:{kind:'sphere',radius:.3},canSleep:false,velocity:[.5,0,0]});
  for(let i=0;i<300;i++)world.step();
  const y=()=>world.props.get('c4').body.translation().y+world.origin[1], x0=world.props.get('ball').body.translation().x+world.origin[0];
  const rest=y();let most=0;
  what(world);
  for(let i=0;i<120;i++){world.step();most=Math.max(most,Math.abs(y()-rest));}
  const speed=world.props.get('ball').body.linvel().x;
  console.log(rest,'moved at most',most,'speed',speed);
  world.dispose();
}
await run(()=>{});
await run(w=>{w.queriesStale=true;w.refreshQueries();});
await run(w=>{w.rebase([64,0,-128]);w.refreshQueries();});
await run(w=>{w.rebase([64,0,-128]);});
await run(w=>{w.rebase([1000,0,-128]);w.refreshQueries();});
await run(w=>{w.rebase([64,0,-128]);w.refreshQueries();w.rebase([0,0,0]);w.refreshQueries();});
