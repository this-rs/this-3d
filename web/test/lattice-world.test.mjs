import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createLatticeWorld} from '@this-rs/3d/lattice-world';
import {LATTICE_FORMAT,ropeLattice,sheetLattice} from '@this-rs/3d/spring-lattice';

const G=9.81;
const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted);
const minus=(a,b)=>a.map((v,k)=>v-b[k]), plus=(a,b)=>a.map((v,k)=>v+b[k]), times=(a,s)=>a.map(v=>v*s), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const mean=list=>list.reduce((sum,v)=>sum+v,0)/list.length;
const ball=radius=>({kind:'sphere',radius}), box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), volume=radius=>4/3*Math.PI*radius**3;
// A world of these bodies: {id, mode, shape, position, rotation?, density?, …}.
const worldOf=(bodies,{terrain,...more}={})=>createWorld({format:'this.world/1',
  scene:{version:'2',nodes:bodies.map(({id,position,rotation})=>({id,position,...(rotation?{quaternion:rotation}:{}),primitive:{kind:'box',width:.1,height:.1,depth:.1}}))},
  simulation:{...more,...(terrain?{terrain}:{}),bodies:bodies.map(({position,rotation,...body})=>body)}});
const node=(host,id,i)=>Array.from(host.peek(id).positions.slice(3*i,3*i+3));
const run=(host,ticks,each=()=>{},given)=>{for(let t=0;t<ticks;t++)each(host.step([],{},given?.(t)??{}),t);};

// A line of beads with a load under it, each link as long as what hangs from it makes it; leaning by `lean`.
function hanging({segments,spacing,mass,stiffness,load,top,lean=0}){
  const nodes=[{mass,position:top,pinned:true}];
  for(let i=0,far=0;i<segments;i++){far+=spacing+((segments-i)*mass+load)*G/stiffness;nodes.push({mass,position:[top[0]+far*Math.sin(lean),top[1]-far*Math.cos(lean),top[2]]});}
  return {format:LATTICE_FORMAT,gravity:[0,-G,0],nodes,links:Array.from({length:segments},(_,i)=>({a:i,b:i+1,stiffness,rest:spacing}))};
}
async function weightOn(line,{load,steps,damping}){
  const spec=hanging({...line,load}), end=spec.nodes.at(-1).position;
  const world=await worldOf([{id:'weight',mode:'dynamic',shape:ball(.05),density:load/volume(.05),position:end}]);
  const host=createLatticeWorld(world,{steps,lattices:[{id:'rope',spec:{...spec,dt:1/60/steps,links:spec.links.map(link=>({...link,damping}))},attach:[{node:line.segments,body:'weight',point:[0,0,0]}]}]});
  return {host,world,end,spec};
}

test('a weight hangs from a rope as long as the rope is under it, and swings as a line of beads does',async()=>{
  const line={segments:10,spacing:.1,mass:.01,stiffness:1500,top:[0,5,0]};
  const {host,world,end}=await weightOn(line,{load:1,steps:16,damping:3});
  const held=[], sunk=[];
  run(host,420,({lattices})=>{held.push(lattices.rope.given[1]*60);sunk.push(world.rigidBodyKinematics('weight').centerOfMass[1]-end[1]);});
  // It bobs a little on the rope, for ever less: four times up and down are looked at.
  const last=list=>list.slice(-124), wide=list=>Math.max(...list)-Math.min(...list);
  near(mean(last(held)),G,2e-3,'what holds the weight, in newtons');
  near(mean(last(sunk)),0,1e-5,'it hangs where the weight of all that is under each link puts it, in metres');
  ok(wide(last(sunk))<3e-4&&wide(last(sunk))<wide(sunk.slice(0,124))/2,'and comes to rest: '+wide(last(sunk))+' after '+wide(sunk.slice(0,124)));
  // Its slowest swing: M x″ = −K x for beads on a line whose tension is what hangs below.
  const lean=.05, swing=await weightOn({...line,lean},{load:1,steps:16,damping:.4}), xs=[];
  run(swing.host,720,()=>xs.push(swing.world.rigidBodyKinematics('weight').centerOfMass[0]));
  const at=[];xs.forEach((x,i)=>{if(i&&xs[i-1]>0&&x<=0)at.push((i-1+xs[i-1]/(xs[i-1]-x))/60);});
  const period=(at.at(-1)-at[0])/(at.length-1), masses=Array.from({length:10},(_,i)=>.01+(i===9?1:0)), pull=Array.from({length:10},(_,i)=>{const under=((10-i)*.01+1)*G;return under/(.1+under/1500);});
  let shape=Array(10).fill(1), rate=0;
  for(let pass=0;pass<100;pass++){
    // The deflection of a line under these loads: each link leans by the load below it over its tension.
    const next=[];let below=shape.reduce((sum,x,i)=>sum+x*masses[i],0), far=0;
    shape.forEach((x,i)=>{far+=below/pull[i];next.push(far);below-=x*masses[i];});
    rate=1/next[9];shape=next.map(x=>x/next[9]);
  }
  console.log('période',period/(2*Math.PI/Math.sqrt(rate)*(1+lean*lean/16)),wide(last(sunk)),wide(sunk.slice(0,124)),mean(last(sunk)),mean(last(held)));near(period/(2*Math.PI/Math.sqrt(rate)*(1+lean*lean/16)),1,5e-4,'its period, over that of the line');
});

test('between a rope and what it ties, neither momentum nor angular momentum is made',async()=>{
  // Two balls tied by a slack rope, thrown apart and turning, in no gravity: the rope tightens and pulls them round.
  const bodies=[{id:'left',mode:'dynamic',shape:ball(.1),density:.5/volume(.1),position:[-.5,5,0],velocity:[-1,1.5,.3]},{id:'right',mode:'dynamic',shape:ball(.08),density:300,position:[.5,5,0],velocity:[.5,-1,-.2]}];
  const world=await worldOf(bodies,{gravity:[0,0,0]}), segments=12;
  const spec=ropeLattice({dt:1/960,segments,from:[-.4,5,0],direction:[1,0,0],spacing:.82/segments,mass:.02,stiffness:900,damping:.3});
  for(const [i,each] of spec.nodes.entries()){each.position[1]+=.05*Math.sin(Math.PI*i/segments);each.velocity=[-1+1.5*i/segments,1.5-2.5*i/segments,.3-.5*i/segments];}
  const host=createLatticeWorld(world,{steps:16,lattices:[{id:'rope',spec,radius:.01,friction:.3,attach:[{node:0,body:'left',point:[.1,0,0]},{node:segments,body:'right',point:[-.08,0,0]}]}]});
  const sums=()=>{
    const {linear,angular}=host.lattice('rope').momentum(), all={linear:[...linear],angular:[...angular]};
    for(const id of ['left','right']){
      const {mass,centerOfMass:c,linearVelocity:v,angularVelocity:w,worldInverseInertia:I}=world.rigidBodyKinematics(id), p=times(v,mass);
      all.linear=plus(all.linear,p);
      // Its own spin, through the inverse of its inertia: solved by hand, three by three.
      const [a,b,d]=I, det=a[0]*(b[1]*d[2]-b[2]*d[1])-a[1]*(b[0]*d[2]-b[2]*d[0])+a[2]*(b[0]*d[1]-b[1]*d[0]), solve=k=>{const M=[a,b,d].map((row,r)=>row.map((x,c)=>c===k?w[r]:x));return (M[0][0]*(M[1][1]*M[2][2]-M[1][2]*M[2][1])-M[0][1]*(M[1][0]*M[2][2]-M[1][2]*M[2][0])+M[0][2]*(M[1][0]*M[2][1]-M[1][1]*M[2][0]))/det;};
      all.angular=plus(plus(all.angular,cross(c,p)),[0,1,2].map(solve));
    }
    return all;
  };
  const first=sums(), apart=[];let most=0, hardest=0;
  run(host,240,({lattices})=>{
    const now=sums();
    most=Math.max(most,...minus(now.linear,first.linear).map(Math.abs));hardest=Math.max(hardest,Math.hypot(...lattices.rope.given)*60);
    apart.push(...minus(now.angular,first.angular));
  });
  ok(hardest>5,'the rope did pull: '+hardest+' N');
  ok(most<1e-5,'momentum is kept: '+most+' of '+Math.hypot(...first.linear));
  // To what single numbers tell of it, five metres up: what a ball is given about the origin is what it gets.
  ok(Math.max(...apart.map(Math.abs))<1e-4,'and angular momentum: '+Math.max(...apart.map(Math.abs))+' of '+Math.hypot(...first.angular));
});
