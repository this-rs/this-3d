import {PhysicsWorld} from '@this-rs/3d/physics';
const world=await PhysicsWorld.create({});
world.addRigidBody('c',{position:[0,.2,0],shape:{kind:'cylinder',radius:.3,halfHeight:.2},contactEvents:true});
for(let i=0;i<5;i++)world.step();
world.addRigidBody('d',{position:[0,1.2,0],shape:{kind:'box',halfExtents:[.2,.2,.2]}});
try{world.refreshQueries();console.log('refresh fine');}catch(e){console.log('refresh:',String(e).slice(0,200));}
for(let i=0;i<900;i++)world.step();
console.log('asleep',world.props.get('c').body.isSleeping());
