import {PhysicsWorld} from '@this-rs/3d/physics';
import {readSurface,trianglesOf} from './src/surfaces.js';
const N=16, SIZE=16;
const flat=()=>readSurface({id:'s',kind:'heights',heights:Array((N+1)**2).fill(0),cells:[N,N],size:[SIZE,SIZE]});
for(const [what,tweak] of [['as is',()=>{}],['no ccd',(b)=>b.enableCcd(false)],['no soft',(b)=>{b.setSoftCcdPrediction=()=>{};}],['neither',b=>{b.enableCcd(false);b.setSoftCcdPrediction=()=>{};}]])
  for(const [name,shape,high] of [['sphere',{kind:'sphere',radius:.3},.3],['cylinder',{kind:'cylinder',radius:.3,halfHeight:.2},.2]]){
    const world=await PhysicsWorld.create({});
    for(let i=-3;i<=3;i++)world.addRigidBody('t'+i,{position:[i*SIZE,0.5,0],shape:flat(),fixed:true,friction:0});
    world.addRigidBody('b',{position:[-20,.5+high,.13],shape,friction:0,canSleep:false,velocity:[30,0,0]});
    tweak(world.props.get('b').body);
    const losses=[];let v0=30;
    for(let i=0;i<80;i++){world.step();const b=world.props.get('b').body,v=b.linvel(),p=b.translation();if(Math.abs(v.x-v0)>.05){losses.push([i,+(p.x).toFixed(2),+v.x.toFixed(2),+v.y.toFixed(2)]);v0=v.x;}}
    console.log(what,name,JSON.stringify(losses));
    world.dispose();
  }
// creation cost
for(const cells of [32,64,128]){
  const heights=Array.from({length:(cells+1)**2},(_,i)=>Math.sin(i*.7)*.5+Math.cos(i%(cells+1)*.3));
  const s=readSurface({id:'s',kind:'heights',heights,cells:[cells,cells],size:[cells*2,cells*2]}), m={kind:'mesh',...trianglesOf(s)};m.vertices=Float32Array.from(m.vertices);
  const world=await PhysicsWorld.create({});
  const time=(n,f)=>{const all=[];for(let i=0;i<n;i++){const a=performance.now();f(i);all.push(performance.now()-a);}return Math.min(...all).toFixed(2)+' ms';};
  console.log(cells,'read',time(5,()=>readSurface({id:'s',kind:'heights',heights,cells:[cells,cells],size:[cells*2,cells*2]})),'heights',time(5,i=>world.addRigidBody('h'+i,{position:[i*300,0,0],shape:s,fixed:true})),'mesh',time(5,i=>world.addRigidBody('m'+i,{position:[i*300,0,600],shape:m,fixed:true})));
  world.dispose();
}
