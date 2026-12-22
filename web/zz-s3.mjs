import {PhysicsWorld} from '@this-rs/3d/physics';
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const make=async()=>{const world=await PhysicsWorld.create({});
for(let i=0;i<4;i++)world.addRigidBody('c'+i,{position:[i%2*3,.5+Math.floor(i/2),0],shape:box(.5,.5,.5)});
world.addRigidBody('roll',{position:[-3,.3,0],shape:{kind:'sphere',radius:.3},velocity:[1,0,0],canSleep:false});
return world;};
const asleep=world=>[...world.props].map(([id,{body}])=>id+':'+(body.isSleeping()?'z':'-')).join(' ');
const world=await make(), plain=await make();
for(let i=0;i<=700;i++){world.step();plain.step();}
console.log(asleep(world));
const were=[...world.props.values()].filter(({body})=>body.isSleeping()).map(({body})=>body);
world.rebase([512,0,-256]);
console.log('refreshed',asleep(world));

console.log('put back',asleep(world));
for(let i=0;i<3;i++){world.step();plain.step();}
console.log('stepped',asleep(world));
for(let i=0;i<300;i++){world.step();plain.step();}
console.log('later',asleep(world));
const pose=(w,id)=>{const p=w.props.get(id).body.translation();return [p.x+w.origin[0],p.y+w.origin[1],p.z+w.origin[2]];};
console.log(pose(world,'c2'),pose(plain,'c2'),pose(world,'roll'),pose(plain,'roll'));
world.removeProp('c0');plain.removeProp('c0');
for(let i=0;i<20;i++){world.step();plain.step();}
console.log('support gone',asleep(world),'|',asleep(plain),pose(world,'c2'),pose(plain,'c2'));
// pushed by something
world.addRigidBody('hit',{position:[-2+3-512,.5,256],shape:box(.2,.2,.2),velocity:[8,0,0]});plain.addRigidBody('hit',{position:[1,.5,0],shape:box(.2,.2,.2),velocity:[8,0,0]});
for(let i=0;i<30;i++){world.step();plain.step();}
console.log('hit',asleep(world),'|',asleep(plain),pose(world,'c1'),pose(plain,'c1'));
