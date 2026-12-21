import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';

// Before this was fixed, the first refresh after a timed step left every
// scene query empty whenever something was moving at about 3 m/s or more.
test('scene queries still see the world after a refresh, whatever is moving',async()=>{
  const cases=[{step:.05},{step:.1},{step:.2},{step:.02},{step:0,ball:4},{step:0,ball:12},{step:.05,ball:4}];
  for(const {step,ball} of cases)for(const ticks of [1,2,3,7,20]){
    const physics=await PhysicsWorld.create({gravity:{x:0,y:-9.81,z:0}});
    try{
      physics.addRigidBody('slab',{position:[0,.75,0],fixed:true,shape:{kind:'box',halfExtents:[3,.25,3]}});
      if(ball)physics.addRigidBody('ball',{position:[1,1.2,1],velocity:[ball,0,0],shape:{kind:'sphere',radius:.2}});
      physics.attachPetAtFeet('walker',-2,1,0,.35);
      physics.refreshQueries();
      let vy=0;
      const tick=()=>{
        vy-=9.81/60;
        const move=physics.movePetDelta('walker',step,vy/60,0);
        if(move.grounded)vy=0;
        physics.step();
        return move.grounded;
      };
      for(let i=0;i<ticks;i++)tick();
      const label=`actor ${step} m/tick, ball ${ball??0} m/s, ${ticks} ticks`;
      physics.addRigidBody('far',{position:[40,5,40],fixed:true,shape:{kind:'box',halfExtents:[1,1,1]}});
      physics.refreshQueries();
      ok(physics.world.castRay(new physics.R.Ray({x:2.5,y:3,z:-2.5},{x:0,y:-1,z:0}),10,true),'ray onto the slab: '+label);
      ok(physics.world.castRay(new physics.R.Ray({x:40,y:9,z:40},{x:0,y:-1,z:0}),10,true),'ray onto the new body: '+label);
      if(ticks>=7){
        ok(physics.hasSupport('walker'),'support: '+label);
        ok(tick(),'grounded on the next tick: '+label);
      }
    }finally{physics.dispose();}
  }
});

test('a birth anywhere leaves a running actor exactly as in a world without it',async t=>{
  const nodes=[{id:'walker',position:[-12,1,0],primitive:{kind:'sphere',radius:.3}},
    ...[0,1,2,3,4,5].map(i=>({id:'floor-'+i,position:[-12.5+i*5,.75,0],primitive:{kind:'box',width:5,height:.5,depth:5}})),
    {id:'ball',position:[40,3,40],primitive:{kind:'sphere',radius:.2}}];
  const source={format:'this.world/1',scene:{version:'2',nodes},simulation:{actors:[{id:'walker',speed:3,jumpSpeed:4}],bodies:[
    ...[0,1,2,3,4,5].map(i=>({id:'floor-'+i,mode:'fixed',shape:{kind:'box',halfExtents:[2.5,.25,2.5]}})),
    {id:'ball',mode:'dynamic',activation:'host',shape:{kind:'sphere',radius:.2}}]}};
  const world=await createWorld(source), control=await createWorld(source);
  t.after(()=>{world.dispose();control.dispose();});
  let jumps=0;
  for(let tick=0;tick<120;tick++){
    // Ask for a jump on the tick right after the birth, when support is read.
    const options=tick===41?{jump:true}:{};
    const receipt=world.step([world.actor('walker').intent([1,0],tick,options)],tick===40?{spawns:[{body:'ball',atTick:40}]}:{});
    const plain=control.step([control.actor('walker').intent([1,0],tick,options)]);
    deepEqual(receipt.events,plain.events,'tick '+tick);
    if(receipt.events[0].jump==='launched')jumps++;
  }
  equal(jumps,1,'the jump found its support');
  equal(world.journal()[40].spawned[0].id,'ball','the birth did happen');equal(control.journal()[40].spawned,undefined);
});
