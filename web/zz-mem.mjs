import {PhysicsWorld} from '@this-rs/3d/physics';
import {readSurface,trianglesOf} from './src/surfaces.js';
for(const cells of [32,64,128])for(const kind of ['heights','mesh']){
  const heights=Array.from({length:(cells+1)**2},(_,i)=>Math.sin(i*.7)*.5+Math.cos(i%(cells+1)*.3));
  const s=readSurface({id:'s',kind:'heights',heights,cells:[cells,cells],size:[cells*2,cells*2]}), m={kind:'mesh',...trianglesOf(s)};m.vertices=Float32Array.from(m.vertices);
  const world=await PhysicsWorld.create({});
  const empty=world.checkpoint().bytes.length;
  const t=[];
  for(let i=0;i<16;i++){const a=performance.now();world.addRigidBody('h'+i,{position:[(i%4)*300,0,Math.floor(i/4)*300],shape:kind==='heights'?s:m,fixed:true});t.push(performance.now()-a);}
  world.refreshQueries();
  const a=performance.now(),bytes=world.checkpoint().bytes.length;const took=performance.now()-a;
  t.sort((a,b)=>a-b);
  console.log(cells,kind,'median birth',t[8].toFixed(2),'ms; checkpoint per tile',((bytes-empty)/16/1024).toFixed(1),'KB; taken in',took.toFixed(1),'ms');
  world.dispose();
}
