import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

// What there is around a place, told as numbers: checked against queries that find it another way, and by hand.
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), ball=radius=>({kind:'sphere',radius});
function random(seed){let a=seed>>>0;return ()=>{a=(a+0x6d2b79f5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};}
const wave=(x,z)=>.3*Math.sin(x)*Math.cos(.8*z), cells=12, size=8, at=i=>(i/cells-.5)*size, heights=[], vertices=[], triangles=[];
for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++){heights.push(wave(at(i),at(j)));vertices.push(at(i),wave(at(i),at(j)),at(j));}
for(let j=0;j<cells;j++)for(let i=0;i<cells;i++){const a=j*(cells+1)+i, c=a+cells+1;triangles.push(a,c,a+1,a+1,c,c+1);}
const quat=draw=>{const q=[0,0,0,0].map(()=>draw()-.5), n=Math.hypot(...q);return q.map(v=>v/n);};
const shapes=[ball(.3),box(.3,.2,.5),{kind:'capsule',radius:.2,halfHeight:.4},{kind:'cylinder',radius:.3,halfHeight:.2},{kind:'compound',parts:[{shape:box(.3,.1,.1),position:[.2,0,0]},{shape:ball(.2),position:[-.3,.1,0]}]}];

async function scene(t){
  const draw=random(332), bodies=[];
  for(let i=0;i<40;i++){
    const mode=['fixed','dynamic','kinematic'][i%3], shape=shapes[i%shapes.length];
    bodies.push({id:'b'+i,mode,shape,position:[draw()*7-3.5,1+draw()*4,draw()*7-3.5],quaternion:quat(draw),...(mode==='dynamic'?{velocity:[draw()*6-3,draw()*4,draw()*6-3]}:{})});
  }
  bodies.push({id:'trap',mode:'fixed',sensor:true,shape:ball(3),position:[0,2,0]},{id:'hills',mode:'fixed',shape:{kind:'surface',surface:'h'},position:[0,6,0]},{id:'net',mode:'fixed',shape:{kind:'surface',surface:'m'},position:[0,-3,0]});
  const nodes=bodies.map(({id,position,quaternion})=>({id,position,...(quaternion?{quaternion}:{}),primitive:{kind:'box',width:.1,height:.1,depth:.1}})).concat([{id:'who',position:[1,0,1],primitive:{kind:'box',width:.1,height:.1,depth:.1}}]);
  const world=await createWorld({format:'this.world/1',scene:{version:'2',nodes},simulation:{surfaces:[{id:'h',kind:'heights',cells:[cells,cells],size:[size,size],heights},{id:'m',kind:'mesh',vertices,triangles}],
    actors:[{id:'who',speed:3}],paths:[{id:'b2',keys:[{tick:0,position:bodies[2].position},{tick:30,position:bodies[2].position.map(v=>v+1)}]}],bodies:bodies.map(({position,quaternion,...body})=>body)}});
  t.after(()=>world.dispose());
  for(let i=0;i<5;i++)world.step([{actor:'who',observedAt:i,move:[1,0]}]);
  return {world,draw};
}
const names=list=>[...new Set(list.map(({id,limb})=>id+(limb??'')))].sort();

test('everything that is in a box is told, where it stands and as it moves, and nothing that is far from it',async t=>{
  const {world,draw}=await scene(t), before=JSON.stringify(world.checkpoint());
  let told=0, near=0;
  const others=world.visible().bodies.map(({id})=>id);
  for(let k=0;k<60;k++){
    const center=[draw()*7-3.5,draw()*9-3,draw()*7-3.5], halfExtents=[draw()+.05,draw()+.05,draw()+.05], {tick,solids}=world.around({center,halfExtents});
    equal(tick,5);
    // What a box of that size touches is there: found by another query, that measures shapes.
    const touched=world.overlap({shape:box(...halfExtents),center,maxHits:256}).hits;
    for(const {id} of touched)ok(solids.some(solid=>solid.id===id),id+' is touched, and not told');
    near+=touched.length;told+=solids.length;
    for(const solid of solids){
      ok(solid.id!=='trap','a sensor is not a solid');
      if(solid.triangles){
        // Of a surface, the triangles whose bounds meet the box. Their corners are on it, and where a ray meets it in the box one of them is.
        const list=Array.from({length:solid.triangles.length/9},(_,f)=>[0,1,2].map(c=>Array.from(solid.triangles.slice(9*f+3*c,9*f+3*c+3))));
        const down=(x,z)=>world.raycast({origin:[x,9,z],direction:[0,-1,0],maxDistance:20,targets:['bodies'],excludeBodyIds:others.filter(id=>id!==solid.id)});
        for(const corners of list){
          ok([0,1,2].every(x=>Math.min(...corners.map(p=>p[x]))<=center[x]+halfExtents[x]&&Math.max(...corners.map(p=>p[x]))>=center[x]-halfExtents[x]),'a triangle that is not there');
          const middle=[0,1,2].map(x=>corners.reduce((sum,p)=>sum+p[x]/3,0)), hit=down(middle[0],middle[2]);
          ok(hit&&Math.abs(9-hit.distance-middle[1])<1e-4,'the middle of a triangle is on the surface');
        }
        if(solid.id==='net'){
          let count=0;const lift=world.pose('net').position;
          for(let f=0;f<triangles.length;f+=3){const corners=[0,1,2].map(c=>[0,1,2].map(x=>Math.fround(vertices[3*triangles[f+c]+x])+lift[x]));if([0,1,2].every(x=>Math.min(...corners.map(p=>p[x]))<=center[x]+halfExtents[x]&&Math.max(...corners.map(p=>p[x]))>=center[x]-halfExtents[x]))count++;}
          equal(list.length,count,'as many as going through the whole net finds');
        }
        for(let n=0;n<20;n++){
          const x=center[0]+(2*draw()-1)*halfExtents[0], z=center[2]+(2*draw()-1)*halfExtents[2], hit=down(x,z), y=hit&&9-hit.distance;
          if(!hit||Math.abs(y-center[1])>halfExtents[1])continue;
          const side=(p,q)=>(q[0]-p[0])*(z-p[2])-(q[2]-p[2])*(x-p[0]);
          ok(list.some(([a,b,c])=>{const s=[side(a,b),side(b,c),side(c,a)];return s.every(v=>v>=-1e-6)||s.every(v=>v<=1e-6);}),'the surface goes through the box at a place that no triangle told covers');
        }
        continue;
      }
      // Where it is told, it is: a point of it, and none a little outside its reach.
      const reach=solid.shape.kind==='sphere'?solid.shape.radius:solid.shape.kind==='box'?Math.hypot(...solid.shape.halfExtents):Math.hypot(solid.shape.radius,solid.shape.halfHeight)+solid.shape.radius;
      ok(solid.position.every((v,x)=>Math.abs(v-center[x])<=halfExtents[x]+reach+1e-6),solid.id+' is far from there');
      if(solid.kind==='body')ok(world.overlap({shape:ball(.001),center:solid.position,maxHits:256}).hits.some(hit=>hit.id===solid.id&&hit.parts.includes(solid.part)),solid.id+' is not where it is told');
      const body=world.rigidBodyKinematics(solid.id);
      if(body){deepEqual(solid.velocity,body.linearVelocity);deepEqual(solid.spin,body.angularVelocity);deepEqual(solid.center,body.centerOfMass);}
      else if(solid.id!=='b2'&&solid.kind==='body')ok(!solid.velocity||solid.velocity.every(v=>Math.abs(v)<1e-4),solid.id+' '+solid.velocity);
    }
  }
  ok(near>60&&told>near,'enough was there: '+near+' '+told);
  // What goes along a path moves as fast as its path.
  const path=world.around({center:world.pose('b2').position,halfExtents:[.1,.1,.1]}).solids.find(({id})=>id==='b2');
  path.velocity.forEach(v=>ok(Math.abs(v-2)<1e-3,'one metre in thirty ticks: '+v));
  equal(JSON.stringify(world.checkpoint()),before,'and asking changes nothing');
});

test('what comes fast is seen coming, filters and bounds hold, and what is not a question is refused',async t=>{
  const world=await createWorld({format:'this.world/1',scene:{version:'2',nodes:['shot','wall','left'].map((id,i)=>({id,position:[[-3,2,0],[0,2,0],[3,2,0]][i],primitive:{kind:'box',width:.1,height:.1,depth:.1}}))},
    simulation:{bodies:[{id:'shot',mode:'dynamic',shape:ball(.1),velocity:[90,0,0]},{id:'wall',mode:'fixed',shape:box(.2,.2,.2)},{id:'left',mode:'dynamic',shape:ball(.1),velocity:[90,0,0]}]}});
  t.after(()=>world.dispose());
  const query={center:[-1.7,2,0],halfExtents:[.2,.2,.2]};
  deepEqual(names(world.around(query).solids),[]);
  deepEqual(names(world.around({...query,within:1/60}).solids),['shot']);
  deepEqual(names(world.around({...query,within:1/60,targets:['actors']}).solids),[]);
  deepEqual(names(world.around({...query,within:.01}).solids),[],'not so soon');
  deepEqual(names(world.around({center:[0,1,0],halfExtents:[9,2,1]}).solids.filter(({kind})=>kind==='body')),['left','shot','wall']);
  deepEqual(names(world.around({center:[0,2,0],halfExtents:[9,1,1],excludeBodyIds:['wall']}).solids),['left','shot']);
  const ground=world.around({center:[0,0,0],halfExtents:[1,.1,1],targets:['terrain']}).solids;equal(ground.length,1);equal(ground[0].kind,'terrain');
  for(const bad of [null,{},{center:[0,0,0]},{center:[0,0],halfExtents:[1,1,1]},{center:[0,0,0],halfExtents:[1,-1,1]},{center:[0,0,0],halfExtents:[1,1,1],within:-1},{center:[0,0,0],halfExtents:[1,1,1],within:2},{center:[0,0,0],halfExtents:[1,1,1],maxTriangles:0},{center:[0,0,0],halfExtents:[1,1,1],near:1}])throws(()=>world.around(bad),TypeError,JSON.stringify(bad));
  const {world:hills}=await scene(t);
  throws(()=>hills.around({center:[0,-3,0],halfExtents:[4,1,4],maxTriangles:100}),/More than 100 triangles/);
  equal(hills.around({center:[0,-3,0],halfExtents:[4.1,1,4.1],maxTriangles:288,targets:['bodies']}).solids.find(({id})=>id==='net').triangles.length,288*9);
});
