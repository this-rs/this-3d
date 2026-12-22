import test from 'node:test';
import {ok} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {clearance,hullFaces,placed,solids,triangle} from '../support/capsule-oracle.mjs';
import {DT,HALF,SKIN,about,random,step,world} from '../support/actor-fixture.mjs';

// docs/actor-locomotion.md: an actor keeps 10 mm from what it does not stand
// on, and 20 mm above what it does. The distances are worked out from the
// definitions of the shapes, without the physics engine.

// A walker lost in clutter: every tick, its distance to every solid by the oracle.
async function wander(t,seed,ticks){
  const r=random(seed*7919+13),radius=[.15,.35,.6][seed%3],speed=r(.5,6),bodies=[],shapes=[];
  let terrain;
  if(seed%3===2){
    const n=31,vertices=[],triangles=[];
    for(let i=0;i<n;i++)for(let j=0;j<n;j++)vertices.push((i-15)*.7,.5*Math.sin(i*.4)*Math.cos(j*.35)+.15*Math.sin(i*1.7+j),(j-15)*.7);
    for(let i=0;i<n-1;i++)for(let j=0;j<n-1;j++){const a=i*n+j,b=a+n;triangles.push(a,a+1,b,b,a+1,b+1);}
    terrain={vertices,triangles};
    const at=i=>vertices.slice(i*3,i*3+3);
    for(let i=0;i<triangles.length;i+=3){const f=triangles.slice(i,i+3).map(at);shapes.push({at:[0,1,2].map(k=>(f[0][k]+f[1][k]+f[2][k])/3),reach:.7,distance:triangle(...f)});}
  }
  for(let i=0;i<40;i++){
    const kind=['box','box','cylinder','sphere'][Math.floor(r(0,4))],at=[r(-8,8),r(0,.8),r(-8,8)],h=[r(.1,1.4),r(.03,.6),r(.1,1.4)];
    const a=about([1,0,0],r()<.5?0:r(-1,1)),b=about([0,1,0],r(0,Math.PI)),q=[b[3]*a[0],b[1]*a[3],-b[1]*a[0],b[3]*a[3]];
    if(Math.hypot(at[0],at[2])<1.8)continue;
    const [shape,solid,reach]=kind==='box'?[{kind,halfExtents:h},solids.box(h),Math.hypot(...h)]
      :kind==='cylinder'?[{kind,radius:.6*h[0],halfHeight:h[1]},solids.cylinder(.6*h[0],h[1]),Math.hypot(.6*h[0],h[1])]:[{kind,radius:h[1]},solids.sphere(h[1]),h[1]];
    bodies.push({id:'b'+i,at,q,shape});shapes.push({at,reach,distance:placed(solid,at,q)});
  }
  const w=await world(t,{bodies,terrain,actors:[{id:'p',at:[0,terrain?1.2:0,0],radius,speed,jumpSpeed:4}]});
  let least=Infinity,where,move=[1,0],travelled=0,last=w.pose('p').position;
  for(let i=0;i<ticks;i++){
    if(i%40===0){const [x,,z]=last,a=Math.hypot(x,z)>7?Math.atan2(-z,-x)+r(-.5,.5):r(-Math.PI,Math.PI);move=[.999*Math.cos(a),.999*Math.sin(a)];}
    const {position}=step(w,{p:move},{p:{jump:r()<.02}}).p;
    travelled+=Math.hypot(position[0]-last[0],position[2]-last[2]);last=position;
    if(i<40)continue; // it is dropped above the mesh
    const seen=terrain?[]:[position[1]-HALF-radius];
    for(const s of shapes)if(Math.hypot(...position.map((v,k)=>v-s.at[k]))<s.reach+radius+HALF+.05)seen.push(clearance(position,HALF,radius,s.distance));
    const now=Math.min(...seen);
    if(now<least){least=now;where=i;}
  }
  return {least,where,travelled,radius,speed};
}
test('in random clutter, on a floor or a mesh, an actor keeps 10 mm from everything',async t=>{
  let ticks=0,way=0;
  for(let seed=0;seed<9;seed++){
    const {least,where,travelled}=await wander(t,seed,460);
    ok(least>=SKIN-1e-4,`world ${seed}: ${least} m at tick ${where}`);
    ticks+=420;way+=travelled;
  }
  console.log(`${ticks} ticks, ${way.toFixed(0)} m walked`);
  ok(way>120);
});

test('the same on height-field tiles, among convex hulls, and 800 m from the origin',async t=>{
  for(const [seed,origin] of [[1,[0,0,0]],[2,[400,120,-700]],[3,[60,-30,80]]]){
    const r=random(seed*104729),physics=await PhysicsWorld.create();t.after(()=>physics.dispose());physics.radius=1e6;
    const f=(x,z)=>origin[1]+30+.6*Math.sin((x-origin[0])*.4+seed)*Math.cos((z-origin[2])*.33),cells=16,size=8,shapes=[],radius=[.15,.35,.6][seed-1];
    for(const a of [-1,0])for(const b of [-1,0]){
      const ox=origin[0]+a*size,oz=origin[2]+b*size,heights=new Float32Array((cells+1)**2),at=(i,j)=>[ox+i*size/cells,heights[i*(cells+1)+j],oz+j*size/cells];
      for(let i=0;i<=cells;i++)for(let j=0;j<=cells;j++)heights[i*(cells+1)+j]=f(ox+i*size/cells,oz+j*size/cells);
      physics.addTerrainTile(a+' '+b,{cells,size,origin:[ox,0,oz],heights});
      for(let i=0;i<cells;i++)for(let j=0;j<cells;j++)for(const face of [[at(i,j),at(i,j+1),at(i+1,j)],[at(i,j+1),at(i+1,j+1),at(i+1,j)]])
        shapes.push({at:face[0],reach:.8,distance:triangle(...face)});
    }
    for(let i=0;i<14;i++){
      const x=origin[0]+r(-6,6),z=origin[2]+r(-6,6),points=Array.from({length:9},()=>[r(-1,1),r(-.5,.5),r(-1,1)].map(Math.fround)),rotation=about([0,1,0],r(0,3)),position=[x,f(x,z)+r(-.1,.6),z];
      if(Math.hypot(x-origin[0],z-origin[2])<2)continue;
      physics.addRigidBody('h'+i,{fixed:true,shape:{kind:'convexHull',points},position,rotation});
      const faces=hullFaces(points).map(face=>triangle(...face));
      shapes.push({at:position,reach:1.6,distance:placed(p=>Math.min(...faces.map(face=>face(p))),position,rotation)});
    }
    physics.attachActorAtFeet('p',origin[0],f(origin[0],origin[2])+.4,origin[2],radius);
    let fall=0,move=[1,0],least=Infinity,last=physics.getPosition('p'),way=0,aloft=0;
    for(let i=0;i<360;i++){
      if(i%40===0){const dx=last.x-origin[0],dz=last.z-origin[2],a=Math.hypot(dx,dz)>5?Math.atan2(-dz,-dx):r(-Math.PI,Math.PI);move=[Math.cos(a),Math.sin(a)];}
      fall-=9.81*DT;
      physics.refreshQueries();
      if(physics.movePetDelta('p',2.5*DT*move[0],fall*DT,2.5*DT*move[1]).grounded)fall=0;else aloft++;
      physics.step();const p=physics.getPosition('p');way+=Math.hypot(p.x-last.x,p.z-last.z);last=p;
      if(i>30)for(const s of shapes)if(Math.hypot(p.x-s.at[0],p.y-s.at[1],p.z-s.at[2])<s.reach+radius+HALF+.05)least=Math.min(least,clearance([p.x,p.y,p.z],HALF,radius,s.distance));
    }
    ok(least>=SKIN-5e-4,`tiles ${seed}: ${least}`);ok(way>6,'walked '+way);
    ok(aloft<90,`${aloft} ticks of 360 off the ground, from the drop and the edges it walks off`);
  }
});

test('a blade that stands in a mesh stops a small, fast actor, and a wall of a mesh does not hide the next one',async t=>{
  // One triangle across the way, on a floor of the same mesh, and an actor that would clear it in one tick.
  const vertices=[-6,0,-2, 6,0,-2, 6,0,2, -6,0,2, .03,0,-1, .03,0,1, .03,1.5,0],triangles=[0,2,1,0,3,2,4,5,6];
  for(const from of [-2,-2.05,-2.1,-2.15]){
    const w=await world(t,{terrain:{vertices,triangles},actors:[{id:'p',at:[from,0,0],radius:.05,speed:12}]});
    for(let i=0;i<30;i++)step(w,{p:[1,0]});
    const {position}=w.pose('p'),blade=triangle([.03,0,-1],[.03,0,1],[.03,1.5,0]);
    ok(position[0]<.03,'it is still on its side: '+position);
    ok(clearance(position,HALF,.05,blade)>=SKIN-1e-4,'and 10 mm from it: '+clearance(position,HALF,.05,blade));
  }
  // Along one wall of a corner the other is hidden by the first until it is nearer: both are of one mesh.
  const corner=[-6,0,-6, 6,0,-6, 6,0,6, -6,0,6, -6,0,1, 6,0,1, 6,2,1, -6,2,1, 1,0,-6, 1,0,6, 1,2,6, 1,2,-6];
  const faces=[0,2,1,0,3,2,4,5,6,4,6,7,8,9,10,8,10,11],at=i=>corner.slice(i*3,i*3+3);
  for(const [radius,speed,from] of [[.35,12,-3],[.35,12,-3.03],[.35,11,-3],[.6,12,-3],[.15,6,-3.01],[.15,9,-3]]){
    const w=await world(t,{terrain:{vertices:corner,triangles:faces},actors:[{id:'p',at:[from,0,.9-radius],radius,speed}]});
    let least=Infinity;
    for(let i=0;i<60;i++){
      const {position}=step(w,{p:[.8,.59]}).p;
      for(let f=6;f<faces.length;f+=3)least=Math.min(least,clearance(position,HALF,radius,triangle(...faces.slice(f,f+3).map(at))));
    }
    ok(least>=SKIN-1e-4,`radius ${radius} m at ${speed} m/s: ${least} m from the corner`);
  }
});
