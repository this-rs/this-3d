import RAPIER from '@dimforge/rapier3d-compat';
import {createTileSeams} from './src/tile-seams.js';
await RAPIER.init();const R=RAPIER;
const N=16,SIZE=16;
const run=({shape,high,speed,seams,rule,spin=[0,0,0],turn=[0,0,0,1],height=()=>0,ticks,start=-20,z=.13,vy=0})=>{
  const world=new R.World({x:0,y:-9.81,z:0});world.timestep=1/60;
  const tiles=createTileSeams(world,R);
  const lay=(cx,nx,sx)=>{const h=new Float32Array((nx+1)*(N+1));for(let i=0;i<=nx;i++)for(let j=0;j<=N;j++)h[i*(N+1)+j]=height(cx+(i/nx-.5)*sx,(j/N-.5)*SIZE);
    const b=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(cx,0,0));const c=world.createCollider(R.ColliderDesc.heightfield(N,nx,h,{x:sx,y:1,z:SIZE},R.HeightFieldFlags.FIX_INTERNAL_EDGES).setFriction(0),b);if(rule)tiles.note(c);};
  if(seams)for(let i=-3;i<=3;i++)lay(i*SIZE,N,SIZE);else lay(0,112,112);
  const d=shape.kind==='box'?R.ColliderDesc.cuboid(...shape.halfExtents):shape.kind==='sphere'?R.ColliderDesc.ball(shape.radius):shape.kind==='capsule'?R.ColliderDesc.capsule(shape.halfHeight,shape.radius):R.ColliderDesc.cylinder(shape.halfHeight,shape.radius);
  const b=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(start,height(start,z)+high,z).setRotation({x:turn[0],y:turn[1],z:turn[2],w:turn[3]}).setLinvel(speed,vy,0).setAngvel({x:spin[0],y:spin[1],z:spin[2]}).setCcdEnabled(true).setCanSleep(false).setSoftCcdPrediction(speed>5?7:0));
  world.createCollider(d.setFriction(0),b);
  const q=new R.EventQueue(true);let refusals=0;
  let top=-Infinity,low=Infinity;
  for(let i=0;i<(ticks??Math.min(600,40/speed*60));i++){if(rule){tiles.start();tiles.watch(b);refusals+=tiles.refusals;world.step(q,tiles.hooks);}else world.step(q);const p=b.translation();const g=p.y-height(p.x,p.z);top=Math.max(top,g);low=Math.min(low,g);}
  const p=b.translation(),v=b.linvel();world.free();
  return {x:+(p.x-start).toFixed(3),v:+v.x.toFixed(3),top:+(top-high).toFixed(3),low:+(low-high).toFixed(3),refusals};
};
const shapes={box:[{kind:'box',halfExtents:[.3,.3,.3]},.3],sphere:[{kind:'sphere',radius:.3},.3],capsule:[{kind:'capsule',radius:.2,halfHeight:.3},.5],lying:[{kind:'capsule',radius:.2,halfHeight:.3},.2,[0,0,Math.SQRT1_2,Math.SQRT1_2]],cylinder:[{kind:'cylinder',radius:.3,halfHeight:.2},.2],wheel:[{kind:'cylinder',radius:.3,halfHeight:.2},.3,[Math.SQRT1_2,0,0,Math.SQRT1_2]]};
const show=r=>JSON.stringify(r);
for(const [name,[shape,high,turn]] of Object.entries(shapes))for(const speed of [2,10,30,100]){
  const args={shape,high,turn,speed};
  console.log(name.padEnd(9),speed,'one',show(run(args)),'\n        tiles',show(run({...args,seams:true})),'\n        rule ',show(run({...args,seams:true,rule:true})));
}
