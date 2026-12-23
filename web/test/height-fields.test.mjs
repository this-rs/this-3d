// Fields of heights: laid side by side they are one ground for whatever goes
// over them, and no ray falls between two of their cells. Each is held against
// the same ground in one piece, or against the heights it was made from.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';
import {readSurface} from '../src/surfaces.js';

const SIZE=16, CELLS=16, TILES=7;
const randomOf=seed=>()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
const spin=(angle,axis=[0,1,0])=>[...axis.map(v=>v*Math.sin(angle/2)),Math.cos(angle/2)];
const plain=(height,[cx,cz],[nx,nz],[sx,sz],apron=0)=>{
  const rows=nz+1+2*apron;
  return {id:'s',kind:'heights',cells:[nx,nz],size:[sx,sz],...(apron?{apron}:{}),
    heights:Array.from({length:(nx+1+2*apron)*rows},(_,n)=>height(cx+((Math.floor(n/rows)-apron)/nx-.5)*sx,cz+((n%rows-apron)/nz-.5)*sz))};
};
const field=(...args)=>readSurface(plain(...args));
const lying=spin(Math.PI/2,[0,0,1]), aside=spin(Math.PI/2,[1,0,0]);
const shapes={sphere:{shape:{kind:'sphere',radius:.3},high:.3},capsule:{shape:{kind:'capsule',radius:.2,halfHeight:.3},high:.5},log:{shape:{kind:'capsule',radius:.2,halfHeight:.3},high:.2,rotation:lying},
  drum:{shape:{kind:'cylinder',radius:.3,halfHeight:.2},high:.2},wheel:{shape:{kind:'cylinder',radius:.3,halfHeight:.2},high:.3,rotation:aside},box:{shape:{kind:'box',halfExtents:[.3,.3,.3]},high:.3},
  pair:{shape:{kind:'compound',parts:[{shape:{kind:'sphere',radius:.2},position:[-.3,0,0]},{shape:{kind:'sphere',radius:.2},position:[.3,0,0]}]},high:.2}};
/** One body over a strip of ground 112 m long, ten metres up, in one field or in seven side by side: where it went, and how high and low over the ground. */
const UP=10;
async function cross(name,{pieces,apron,height=()=>0,speed,fall=0,above=0,from=-20,z=.13,ticks,turn=[0,0,0]}){
  const physics=await PhysicsWorld.create({belowWorld:-200}), {shape,high,rotation}=shapes[name], sheets=pieces===1?[[0,TILES*CELLS,TILES*SIZE]]:Array.from({length:pieces},(_,i)=>[(i-(pieces-1)/2)*SIZE,CELLS,SIZE]);
  for(const [at,cells,size] of sheets)physics.addRigidBody('ground '+at,{position:[at,UP,0],shape:field(height,[at,0],[cells,CELLS],[size,SIZE],apron),fixed:true,friction:0});
  const body=physics.addRigidBody('it',{position:[from,UP+height(from,z)+high+above,z],...(rotation?{rotation}:{}),shape,friction:0,canSleep:false,velocity:[speed,-fall,0]});
  body.setAngvel({x:turn[0],y:turn[1],z:turn[2]},true);
  let top=-Infinity, low=Infinity;
  for(let n=0;n<ticks;n++){
    physics.step();
    const p=physics.getRigidPose('it')?.position;
    if(!p)break;
    if(Math.abs(p[2])<SIZE/2&&Math.abs(p[0])<TILES*SIZE/2){const over=p[1]-UP-height(p[0],p[2]);top=Math.max(top,over);low=Math.min(low,over);}
  }
  const at=physics.getRigidPose('it')?.position, v=body.isValid()?body.linvel():null;
  physics.dispose();
  return {at,speed:v&&Math.hypot(v.x,v.y,v.z),top:top-high,low:low-high};
}

test('across the borders of tiles everything goes on as over one ground, however fast',async t=>{
  let crossings=0;
  for(const name of Object.keys(shapes))for(const speed of [1.5,6,15,40,120]){
    const ticks=Math.min(700,Math.round(38/speed*60)), way=speed*ticks/60, runs={one:{pieces:1},tiles:{pieces:TILES,apron:2},bare:{pieces:TILES}};
    for(const [what,how] of Object.entries(runs)){
      // A drum stood on its end may still catch where two tiles do not know of each other: that is what the apron is for.
      if(what==='bare'&&name==='drum')continue;
      const run=await cross(name,{speed,ticks,...how});
      // Friction and slope are none: whatever it lost, it lost to an edge.
      ok(Math.abs(run.at[0]+20-way)<.02&&Math.abs(run.speed-speed)<.01,name+' at '+speed+' m/s over '+what+': '+JSON.stringify(run));
      // A capsule stood on its end ends up lying: it goes no lower than that.
      ok(run.top<2e-3&&run.low>(name==='capsule'?-.302:-4e-3),name+' at '+speed+' m/s leaves the ground of '+what+': '+run.top+' '+run.low);
    }
    crossings+=2*(Math.floor((way-4)/SIZE)+1);
  }
  t.diagnostic(crossings+' borders crossed by seven solids at 1.5 to 120 m/s');
});

test('over hills cut in tiles that know how the ground goes on, a body goes where it goes over the whole',async t=>{
  const hills=(x,z)=>.6*Math.sin(x*.35+1)*Math.cos(z*.28+.4), bowls=(x,z)=>.25*Math.abs((((x-8)%32)+32)%32-16), ridges=(x,z)=>-bowls(x,z);
  const random=randomOf(11), apart={}, bare={}, higher={};
  for(const [name,height] of Object.entries({hills,bowls,ridges}))for(const solid of ['sphere','capsule','log','wheel','drum','pair'])for(const speed of [12,30,60])for(let k=0;k<2;k++){
    const args={height,speed,above:random()*1.5,fall:random()*speed*.4,from:-22+random()*4,z:random()*3-1.5,ticks:Math.ceil(36/speed*60),turn:[random(),random(),random()]};
    const [one,tiles,loose]=[await cross(solid,{...args,pieces:1}),await cross(solid,{...args,pieces:TILES,apron:2}),await cross(solid,{...args,pieces:TILES})];
    const far=run=>one.at&&run.at?Math.hypot(...one.at.map((v,i)=>v-run.at[i])):one.at===run.at?0:Infinity;
    (apart[solid]??=[]).push(far(tiles));(bare[solid]??=[]).push(far(loose));higher[solid]=Math.max(higher[solid]??0,tiles.top-one.top,loose.top-one.top);
  }
  const share=(list,limit)=>list.filter(v=>v<limit).length/list.length, told=lists=>Object.fromEntries(Object.entries(lists).map(([solid,list])=>[solid,+share(list,.05).toFixed(2)]));
  t.diagnostic('within 5 cm of the way over one field: '+JSON.stringify(told(apart))+'; with no apron '+JSON.stringify(told(bare))+'; never higher by more than '+JSON.stringify(higher));
  // A ball goes the same way. What lands on a corner tumbles, and the last bit of a number says how.
  ok(apart.sphere.every(v=>v<.05)&&higher.sphere<.2,'sphere '+apart.sphere);
  for(const [solid,list] of Object.entries(apart))ok(share(list,.05)>.65,solid+' apart '+list.map(v=>v.toFixed(3)));
});

test('what comes down over a border is held by the tile it comes to, and past the last tile there is nothing',async()=>{
  const random=randomOf(3), slope=(x,z)=>.3*x;
  for(let k=0;k<60;k++){
    // From over one tile, a metre before the border and more, into the next, within one step or a few.
    const speed=20+random()*180, down=20+random()*150, above=1+random()*4, solid=['sphere','capsule','drum','box'][k%4];
    const run=await cross(solid,{pieces:TILES,height:k%2?slope:()=>0,speed,fall:down,above,from:-8.5-random()*2,z:random()*4-2,ticks:8});
    ok(run.low>-.35,solid+' at '+speed.toFixed(0)+' and '+down.toFixed(0)+' m/s went '+run.low+' m into the ground');
  }
  // Off the last tile: held while its centre is over it, and no longer.
  const off=await cross('sphere',{pieces:3,speed:3,from:20,ticks:240});
  ok(off.at[1]<UP-5&&off.at[0]>30);
  // Its apron tells how the ground would go on, and holds nobody.
  const beyond=await cross('sphere',{pieces:3,apron:2,speed:3,from:20,ticks:120});
  ok(beyond.at[1]<UP-1&&Math.abs(beyond.at[0]-26)<.1,'past the last tile, over its apron: '+beyond.at);
  const near=await cross('box',{pieces:3,speed:0,from:23.9,ticks:120});
  ok(Math.abs(near.at[1]-UP-.3)<.01,'a box whose centre is over the edge stands on it: '+near.at);
});

test('no ray falls between two cells: straight down on the lines of the grid, or along them, the ground is met where its heights say',async t=>{
  const height=(x,z)=>2+Math.sin(x*.9)*Math.cos(z*.7), at=[31,-2,-17], cells=[24,20], size=[36,25], shape=field(height,[0,0],cells,size);
  const heightAt=(x,z)=>{const [u,v]=[(x/size[0]+.5)*cells[0],(z/size[1]+.5)*cells[1]], i=Math.min(cells[0]-1,Math.floor(u)), j=Math.min(cells[1]-1,Math.floor(v)), [a,b]=[u-i,v-j], h=(i,j)=>shape.heights[i*(cells[1]+1)+j];
    return a+b<1?h(i,j)+a*(h(i+1,j)-h(i,j))+b*(h(i,j+1)-h(i,j)):h(i+1,j+1)+(1-a)*(h(i,j+1)-h(i+1,j+1))+(1-b)*(h(i+1,j)-h(i+1,j+1));};
  const physics=await PhysicsWorld.create({belowWorld:-200});
  physics.addRigidBody('field',{position:at,shape,fixed:true});physics.refreshQueries();
  const document={format:'this.world/1',scene:{version:'2',nodes:[{id:'field',position:at,primitive:{kind:'sphere',radius:.1}},{id:'eye',position:[at[0],9,at[2]],primitive:{kind:'sphere',radius:.35}},{id:'mark',position:[at[0]+1.5,-7,at[2]+1.25],primitive:{kind:'sphere',radius:.1}}]},
    simulation:{belowWorld:-200,gravity:[0,0,0],surfaces:[{id:'s',kind:'heights',cells,size,heights:[...shape.heights]}],actors:[{id:'eye',sight:60}],
      bodies:[{id:'field',mode:'fixed',shape:{kind:'surface',surface:'s'}},{id:'mark',mode:'fixed',shape:{kind:'sphere',radius:.1}}]}};
  const world=await createWorld(document);
  const random=randomOf(5), step=size.map((v,k)=>v/cells[k]);
  let worst=0, asked=0;
  for(const noise of [0,1e-7,1e-6,1e-5,1e-3])for(let k=0;k<3000;k++){
    const line=[0,1].map(axis=>(Math.floor(1+random()*(cells[axis]-1))-cells[axis]/2)*step[axis]+(random()-.5)*noise), free=[0,1].map(axis=>(random()-.5)*(size[axis]-.1));
    const [x,z]=k%3===0?[line[0],free[1]]:k%3===1?[free[0],line[1]]:line, origin=[at[0]+x,at[1]+10,at[2]+z], told=at[1]+heightAt(origin[0]-at[0],origin[2]-at[2]);
    const hit=physics.firstOnRay(origin,[0,-1,0],40), seen=world.raycast({origin,direction:[0,-1,0],maxDistance:40});
    ok(hit&&seen,'a ray '+noise+' m from a line of the grid at '+[x,z]);
    worst=Math.max(worst,Math.abs(origin[1]-hit.distance-told),Math.abs(origin[1]-seen.distance-told));asked+=2;
    equal(seen.id,'field');
    if(k%10===0){const foot=physics.footContact('nobody',origin[0],origin[2]);ok(foot===null||Math.abs(foot.height-told)<1e-6);}
  }
  ok(worst<1e-6,'told '+worst+' m from the heights');
  // Along a line, a hair above the ground or into it, from either side.
  for(let k=0;k<400;k++){
    const i=1+Math.floor(random()*(cells[0]-1)), x=(i-cells[0]/2)*step[0], [z0,z1]=[(random()-.5)*20,(random()-.5)*20], from=[at[0]+x,at[1]+heightAt(x,z0)+3,at[2]+z0], to=[at[0]+x,at[1]+heightAt(x,z1)-.5,at[2]+z1];
    const way=to.map((v,axis)=>v-from[axis]), length=Math.hypot(...way), hit=physics.firstOnRay(from,way.map(v=>v/length),length);
    ok(hit,'along a line');
    const met=from.map((v,axis)=>v+way[axis]/length*hit.distance);
    ok(Math.abs(met[1]-at[1]-heightAt(met[0]-at[0],met[2]-at[2]))<1e-5);
    const back=physics.firstOnRay(to,way.map(v=>-v/length),length);
    ok(back&&Math.abs(back.normal[1])>.3);
  }
  // An eye over the crossing of two lines does not see through the ground.
  world.step();
  deepEqual(world.actor('eye').observe().visible.map(({id})=>id).includes('mark'),false);
  world.dispose();physics.dispose();
  t.diagnostic(asked+' rays within a millimetre of a line of the grid; the ground told within '+(worst*1e9).toFixed(1)+' nm of its heights');
});

test('turned or tilted, a field answers a ray and carries a body as it does lying straight',async()=>{
  const height=(x,z)=>1+.4*Math.sin(x)*Math.cos(z), shape=field(height,[0,0],[12,12],[18,18]), random=randomOf(8);
  const back=([a,b,c],[x,y,z,w])=>{const q=[-x,-y,-z,w], t=[2*(q[1]*c-q[2]*b),2*(q[2]*a-q[0]*c),2*(q[0]*b-q[1]*a)];return [a+q[3]*t[0]+q[1]*t[2]-q[2]*t[1],b+q[3]*t[1]+q[2]*t[0]-q[0]*t[2],c+q[3]*t[2]+q[0]*t[1]-q[1]*t[0]];};
  const forth=(v,[x,y,z,w])=>back(v,[-x,-y,-z,w]);
  const straight=await PhysicsWorld.create({belowWorld:-200});straight.addRigidBody('f',{position:[0,0,0],shape,fixed:true});straight.refreshQueries();
  for(const rotation of [spin(.7),spin(2.6),spin(.3,[1,0,0]),spin(.5,[.6,0,.8])]){
    const turned=await PhysicsWorld.create({belowWorld:-200}), at=[40,3,-25];
    turned.addRigidBody('f',{position:at,rotation,shape,fixed:true});turned.refreshQueries();
    for(let k=0;k<300;k++){
      const origin=[random()*24-12,random()*9,random()*24-12], aim=[random()*2-1,-random(),random()*2-1], n=Math.hypot(...aim), unit=aim.map(v=>v/n);
      const a=straight.firstOnRay(origin,unit,50,{skips:({handle})=>handle===straight.floorCollider.handle}), b=turned.firstOnRay(forth(origin,rotation).map((v,i)=>v+at[i]),forth(unit,rotation),50,{skips:({handle})=>handle===turned.floorCollider.handle});
      equal(!a,!b);
      if(a){ok(Math.abs(a.distance-b.distance)<2e-5);back(b.normal,rotation).forEach((v,i)=>ok(Math.abs(v-a.normal[i])<1e-6));}
    }
    turned.dispose();
  }
  straight.dispose();
  // Two tiles turned together about the vertical: the border between them is no line of the world, and stops nothing.
  for(const angle of [.4,1.1,2.9]){
    const physics=await PhysicsWorld.create({belowWorld:-200}), rotation=spin(angle), flat=field(()=>0,[0,0],[CELLS,CELLS],[SIZE,SIZE]);
    for(const x of [-SIZE/2,SIZE/2])physics.addRigidBody('t'+x,{position:forth([x,0,0],rotation).map((v,k)=>k===1?.5:v),rotation,shape:flat,fixed:true,friction:0});
    physics.addRigidBody('ball',{position:forth([-6,0,1],rotation).map((v,k)=>k===1?.8:v),shape:{kind:'sphere',radius:.3},friction:0,canSleep:false,velocity:forth([25,0,0],rotation)});
    for(let n=0;n<28;n++)physics.step();
    const [x,y,z]=back(physics.getRigidPose('ball').position.map((v,k)=>k===1?v-.5:v),rotation);
    ok(Math.abs(x-(-6+25*28/60))<.02&&Math.abs(y-.3)<2e-3&&Math.abs(z-1)<.01,'turned by '+angle+': '+[x,y,z]);
    physics.dispose();
  }
});

test('the terrain tiles of the physics are such fields too: added, replaced and taken away while things roll over them',async()=>{
  const physics=await PhysicsWorld.create({belowWorld:-200}), heights=new Float32Array((CELLS+1)**2).fill(2);
  const lay=i=>({heights,cells:CELLS,size:SIZE,origin:[i*SIZE,0,-SIZE/2].map((v,k)=>v-physics.origin[k]),friction:0});
  for(let i=0;i<6;i++)physics.addTerrainTile('t'+i,lay(i));
  const start=2, ball=physics.addRigidBody('ball',{position:[start,2.3,0],shape:{kind:'sphere',radius:.3},friction:0,canSleep:false,velocity:[24,0,0]});
  for(let n=0;n<200;n++){
    if(n%7===3)physics.replaceTerrainTile('t'+(1+n%5),lay(1+n%5));
    if(n===90)physics.removeTerrainTile('t0');
    if(n===120)physics.rebase([48,1,0]);
    physics.step();
    const {x,y}=ball.translation();
    ok(Math.abs(x+physics.origin[0]-(start+24*(n+1)/60))<.02&&Math.abs(y+physics.origin[1]-2.3)<2e-3,'after '+(n+1)+' steps '+[x,y]);
  }
  physics.dispose();
});
