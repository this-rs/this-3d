import {PhysicsWorld} from '@this-rs/3d/physics';
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const world=await PhysicsWorld.create({});
for(let i=0;i<4;i++)world.addRigidBody('c'+i,{position:[i%2*3,.5+Math.floor(i/2),0],shape:box(.5,.5,.5)});
world.addRigidBody('roll',{position:[-3,.3,0],shape:{kind:'sphere',radius:.3},velocity:[1,0,0],canSleep:false});
const asleep=()=>[...world.props].map(([id,{body}])=>id+':'+(body.isSleeping()?'z':'-')).join(' ');
for(let i=0;i<=900;i++){world.step();if(i%150===0)console.log(i,asleep());}
const poses=()=>[...world.props].map(([id,{body}])=>{const p=body.translation();return [p.x+world.origin[0],p.y+world.origin[1],p.z+world.origin[2]].join();});
const before=poses();
world.rebase([512,0,-256]);console.log('rebased',asleep());world.refreshQueries();console.log('refreshed',asleep());
for(let i=0;i<5;i++)world.step();console.log('stepped',asleep());
console.log(before[2],poses()[2]);
world.removeProp('c0');for(let i=0;i<30;i++)world.step();console.log('support gone',asleep(),poses()[2]);
world.dispose();
