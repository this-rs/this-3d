import {PhysicsWorld} from '@this-rs/3d/physics';
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const world=await PhysicsWorld.create({});
for(let i=0;i<4;i++)world.addRigidBody('c'+i,{position:[i%2*3,.5+Math.floor(i/2),0],shape:box(.5,.5,.5)});
const asleep=()=>[...world.props].map(([id,{body}])=>id+':'+(body.isSleeping()?'z':'-')).join(' ');
for(let i=0;i<=700;i++)world.step();
console.log(asleep());world.queriesStale=true;world.refreshQueries();console.log('refresh alone',asleep());
for(let i=0;i<=700;i++)world.step();
console.log(asleep());
for(const [,{body}] of world.props){const p=body.translation();body.setTranslation({x:p.x+1,y:p.y,z:p.z},false);}
world.queriesStale=true;world.refreshQueries();console.log('bodies moved',asleep());
for(let i=0;i<=700;i++)world.step();
console.log(asleep());
const g=world.floorCollider.parent();g.setTranslation({x:1,y:0,z:0},false);
world.queriesStale=true;world.refreshQueries();console.log('ground moved',asleep());
