import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {placedShape, shapeDistance} from '../src/convex-distance.js';
import {randomOf, randomShape} from './support/convex-certificate.mjs';

const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), sphere=radius=>({kind:'sphere',radius});
const made=async(t,document,options)=>{const world=await createWorld(document,options);t.after(()=>world.dispose());return world;};
const documentOf=(rows,{simulation={},nodes=[]}={})=>({format:'this.world/1',scene:{version:'2',nodes:[...Object.entries(rows).map(([id,{position,rotation}])=>({id,position,...(rotation?{quaternion:rotation}:{}),primitive:sphere(.1)})),...nodes]},
  simulation:{...simulation,bodies:Object.entries(rows).map(([id,{position,rotation,mode='fixed',...body}])=>({id,mode,...body}))}});
const near=(a,b,limit,label='')=>ok(Math.abs(a-b)<=limit,label+' '+a+' for '+b+' (±'+limit+')');
const turned=([x,y,z,w],[a,b,c])=>{const t=[2*(y*c-z*b),2*(z*a-x*c),2*(x*b-y*a)];return [a+w*t[0]+y*t[2]-z*t[1],b+w*t[1]+z*t[0]-x*t[2],c+w*t[2]+x*t[1]-y*t[0]];};
const product=([ax,ay,az,aw],[bx,by,bz,bw])=>[aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz];
const spin=vector=>{const angle=Math.hypot(...vector), s=angle?Math.sin(angle/2)/angle:0;return [...vector.map(v=>v*s),Math.cos(angle/2)];};
// A cube as a closed surface, faces outwards, and several of them as one.
const cube=(h,at=[0,0,0])=>({vertices:Array.from({length:8},(_,i)=>[i&1?h:-h,i&2?h:-h,i&4?h:-h].map((v,k)=>v+at[k])).flat(),triangles:[0,4,6,0,6,2,1,3,7,1,7,5,0,1,5,0,5,4,2,6,7,2,7,3,0,2,3,0,3,1,4,5,7,4,7,6]});
const joined=(...parts)=>parts.reduce((all,part)=>({kind:'mesh',vertices:[...all.vertices,...part.vertices],triangles:[...all.triangles,...part.triangles.map(i=>i+all.vertices.length/3)]}),{vertices:[],triangles:[]});
const corners=h=>Array.from({length:8},(_,i)=>[i&1?h:-h,i&2?h:-h,i&4?h:-h]);

// How far apart two things are where a query says one of them stops. test/convex-distance.test.mjs proves this distance.
const gapOf=(volume,center,rotation,body)=>{
  const parts=shape=>shape.kind==='compound'?shape.parts:[{shape}], place=(shape,position,rotation)=>parts(shape).map(part=>
    placedShape(part.shape,position.map((v,k)=>v+turned(rotation,part.position??[0,0,0])[k]),product(rotation,part.rotation??[0,0,0,1])));
  return Math.min(...place(volume,center,rotation).flatMap(a=>place(body.shape,body.position,body.rotation??[0,0,0,1]).map(b=>shapeDistance(a,b)?.distance??-1)));
};
// Bodies of every kind at random, no two of them close: each is a target of its own.
function scatter(random,count=24){
  const kinds=['sphere','capsule','box','cylinder','convexHull'], rows={};
  for(let i=0;i<count;i++){
    const shape=i%6===5?{kind:'compound',parts:[{shape:sphere(.3),position:[-.4,0,0]},{shape:half(.2,.3,.2),position:[.4,0,0],rotation:spin([0,.5,.3])}]}:randomShape(random,kinds[i%6]).shape;
    rows['b'+String(i).padStart(2,'0')]={shape,rotation:spin([random()*3,random()*3,random()*3]),position:[(i%4-1.5)*2.6+random()*.5,3+Math.floor(i/4)%3*2.6+random()*.5,Math.floor(i/12)*2.6+random()*.5]};
  }
  return rows;
}
// From somewhere among them, towards one of them, more or less.
const aimed=(random,rows,i)=>{const ids=Object.keys(rows), center=[random()*14-7,random()*10+1,random()*8-3];return {center,rotation:spin([random()*3,random()*3,random()*3]),direction:rows[ids[i%ids.length]].position.map((v,k)=>v-center[k]+(random()-.5)*1.4)};};
const volumes=random=>['sphere','capsule','box','cylinder','convexHull'].map(kind=>randomShape(random,kind).shape);

test('a sweep ends on the touch: there the two are together, a tenth of a millimetre before they are not, and nothing was met earlier',async t=>{
  const random=randomOf(328);
  let hits=0, worst=0, clear=0;
  for(let run=0;run<3;run++){
    const rows=scatter(random), world=await made(t,documentOf(rows)), ids=Object.keys(rows);
    for(let i=0;i<120;i++){
      const shape=volumes(random)[i%5], {center,rotation,direction}=aimed(random,rows,i), maxDistance=9;
      const unit=direction.map(v=>v/Math.hypot(...direction)), at=distance=>center.map((v,k)=>v+unit[k]*distance), gaps=distance=>ids.map(id=>gapOf(shape,at(distance),rotation,rows[id]));
      const hit=world.sweep({shape,center,rotation,direction,maxDistance});
      const start=gaps(0), inside=ids.filter((_,k)=>start[k]<=0);
      if(inside.length){deepEqual([hit.initialOverlap,hit.id,hit.distance,hit.normal],[true,inside[0],0,null]);continue;}
      const end=hit?hit.distance:maxDistance;
      // Every body, all along the way: nothing is touched before the end that is told.
      for(let k=0;k<=60;k++){const least=Math.min(...gaps(end*k/60-(hit&&k===60?1e-4:0)));ok(least>0,'met '+least+' at '+k+'/60 of '+end);}
      if(!hit){clear++;continue;}
      hits++;
      worst=Math.max(worst,Math.abs(Math.max(0,gapOf(shape,hit.center,rotation,rows[hit.id]))));
      near(hit.share*maxDistance,hit.distance,1e-12);
      hit.center.forEach((v,k)=>near(v,at(hit.distance)[k],1e-9));
      ok(hit.normal.reduce((sum,v,k)=>sum+v*unit[k],0)<1e-6&&Math.abs(Math.hypot(...hit.normal)-1)<1e-9,'the normal faces the sweep');
    }
  }
  ok(hits>120&&clear>40,hits+' hits, '+clear+' clear');
  ok(worst<1e-6,'a sweep ends '+worst+' m from what it meets');
  t.diagnostic('sweeps of every shape against every shape: '+hits+' hits, the farthest '+worst+' m from what it met');
});

test('round against round is a closed form: spheres and capsules meet at the root of a square, not two millimetres beside it',async t=>{
  // A sphere on its way to a sphere: |c + d·u|² = (r+s)². A capsule standing the same way, met on its side, is a circle in the plane.
  const rows={ball:{position:[0,5,0],shape:sphere(.35)},post:{position:[0,5,6],shape:{kind:'capsule',radius:.2,halfHeight:1}}}, world=await made(t,documentOf(rows));
  const random=randomOf(12);
  let worst=0;
  const root=(offset,unit,sum)=>{const b=offset.reduce((s,v,k)=>s+v*unit[k],0), c=offset.reduce((s,v)=>s+v*v,0)-sum*sum;return -b-Math.sqrt(b*b-c);};
  for(let i=0;i<200;i++){
    const radius=.05+random()*.4, angle=random()*6, aim=(random()-.5)*(.35+radius)*1.8, unit=[Math.cos(angle),0,Math.sin(angle)], side=[-unit[2],0,unit[0]];
    const from=(target,reach)=>target.map((v,k)=>v-unit[k]*reach+side[k]*aim);
    const a=world.sweepSphere({center:from([0,5,0],3),radius,direction:unit,maxDistance:5,excludeBodyIds:['post']}), exact=root(from([0,0,0],3),unit,.35+radius);
    worst=Math.max(worst,Math.abs(a.distance-exact));
    const reach=(.2+radius)*.9*Math.sign(aim)*Math.min(1,Math.abs(aim)/(.2+radius)), c=[0,5,6].map((v,k)=>v-unit[k]*3+side[k]*reach);
    const b=world.sweepCapsule({center:c,radius,halfHeight:.3,direction:unit,maxDistance:5,excludeBodyIds:['ball']});
    worst=Math.max(worst,Math.abs(b.distance-root(c.map((v,k)=>k===1?0:v-[0,5,6][k]),unit,.2+radius)));
    // The normal is the line of the centres.
    a.normal.forEach((v,k)=>near(v,(a.center[k]-[0,5,0][k])/(.35+radius),1e-6));
  }
  ok(worst<1e-7,worst+' m off');
  t.diagnostic('spheres and capsules: at most '+worst+' m from the closed form, grazes included');
});

test('on the seam of two blocks a round volume touches both at one place, and the first of the order answers, whichever way they were written',async t=>{
  const blocks=[['alpha',{position:[-1,1,0],shape:half(1,1,2)}],['omega',{position:[1,1,0],shape:half(1,1,2)}]];
  // The same top told by other numbers: single precision puts it 12 nm lower, which decides nothing.
  const lower=[['alpha',{position:[-1,.7,0],shape:half(1,1.3,2)}],blocks[1]];
  for(const order of [blocks,[...blocks].reverse(),lower]){
    const world=await made(t,documentOf(Object.fromEntries(order)));
    for(const z of [-1.5,-.3,0,.7,1.9])for(const shape of [sphere(.3),{kind:'capsule',radius:.2,halfHeight:.4},{kind:'cylinder',radius:.25,halfHeight:.1}]){
      const hit=world.sweep({shape,center:[0,4,z],direction:[0,-1,0],maxDistance:5}), low=shape.kind==='sphere'?.3:shape.kind==='capsule'?.6:.1;
      deepEqual([hit.id,hit.initialOverlap],['alpha',false]);
      near(hit.distance,2-low,2e-8,shape.kind);
      near(hit.normal[1],1,1e-9);
      const both=world.sweepAll({shape,center:[0,4,z],direction:[0,-1,0],maxDistance:5});
      deepEqual(both.hits.map(({id})=>id),['alpha','omega']);
      deepEqual(world.sweepSphere({center:[0,4,z],radius:.3,direction:[0,-1,0],maxDistance:5}).id,'alpha');
    }
  }
});

test('every target on the way is told once, nearest first: what a sweep against each of them alone finds',async t=>{
  const random=randomOf(77), rows=scatter(random,36), ids=Object.keys(rows);
  const nodes=[{id:'walker',position:[2,0,-4],primitive:sphere(.35)}], world=await made(t,documentOf(rows,{nodes,simulation:{actors:[{id:'walker'}]}}));
  let told=0;
  for(let i=0;i<60;i++){
    const query={shape:volumes(random)[i%5],...aimed(random,rows,i),maxDistance:12,targets:['bodies','actors','terrain'],...(i%3===0?{turn:[random()*2-1,random()*2,random()]}:{})};
    const {hits,truncated,tick}=world.sweepAll(query);
    deepEqual([truncated,tick],[false,0]);
    const alone=[...ids.map(id=>world.sweep({...query,targets:['bodies'],excludeBodyIds:ids.filter(other=>other!==id)})),world.sweep({...query,targets:['actors']}),world.sweep({...query,targets:['terrain']})].filter(Boolean);
    alone.sort((a,b)=>a.distance-b.distance);
    deepEqual(hits.map(({id})=>id),alone.map(({id})=>id));
    hits.forEach((hit,k)=>near(hit.distance,alone[k].distance,1e-7));
    // A place for fewer: the nearest are kept. And the first of all is what the plain sweep tells.
    if(hits.length>1){
      const some=world.sweepAll({...query,maxHits:hits.length-1});
      deepEqual([some.truncated,some.hits],[true,hits.slice(0,-1)]);
    }
    const [first]=hits, one=world.sweep(query);
    equal(one?.id,first?.id);if(first)near(one.distance,first.distance,1e-9);
    told+=hits.length;
  }
  ok(told>60,told+' hits');
});

test('a volume may turn on its way, or turn alone: a blade stops against a post at the angle that trigonometry gives',async t=>{
  const post={position:[1,2,0],shape:{kind:'capsule',radius:.1,halfHeight:1}}, rows={post}, world=await made(t,documentOf(rows)), blade=half(.02,.1,1.4);
  // Turning about the upright axis through its middle: its face, 2 cm off the axis, meets the post, 10 cm around (1, 0).
  const free=Math.PI/2-Math.asin(.12), told=world.sweep({shape:blade,center:[0,2,0],turn:[0,Math.PI,0]});
  near(told.share*Math.PI,free,1e-7,'angle');
  deepEqual([told.id,told.distance,told.center],['post',0,[0,2,0]]);
  told.rotation.forEach((v,k)=>near(v,spin([0,free,0])[k],1e-7));
  near(told.normal[0]*Math.sin(told.share*Math.PI)+told.normal[2]*Math.cos(told.share*Math.PI),0,1e-6,'the normal is square on the blade');
  equal(world.sweep({shape:blade,center:[0,2,0],turn:[0,free-1e-4,0]}),undefined);
  equal(world.sweep({shape:half(.02,.1,.85),center:[0,2,0],turn:[0,Math.PI,0]}),undefined,'a shorter blade goes round');
  // Going and turning at once, against everything, by looking at a thousand places on the way.
  const random=randomOf(5), all=scatter(random), wide=await made(t,documentOf(all)), ids=Object.keys(all);
  let hits=0, clear=0;
  for(let i=0;i<60;i++){
    const shape=volumes(random)[i%5], {center,rotation,direction}=aimed(random,all,i), maxDistance=6, turn=[random()*4-2,random()*4-2,random()*4-2];
    const unit=direction.map(v=>v/Math.hypot(...direction)), gap=share=>Math.min(...ids.map(id=>gapOf(shape,center.map((v,k)=>v+unit[k]*maxDistance*share),product(spin(turn.map(v=>v*share)),rotation),all[id])));
    const hit=wide.sweep({shape,center,rotation,direction,maxDistance,turn});
    if(gap(0)<=0){equal(hit.initialOverlap,true);continue;}
    const end=hit?hit.share-1e-5:1;
    for(let k=0;k<=100;k++)ok(gap(end*k/100)>0,'met before the end that is told');
    if(!hit){clear++;continue;}
    hits++;ok(gap(hit.share)<1e-6,'nothing there');
    near(hit.distance,hit.share*maxDistance,1e-12);
  }
  ok(hits>15&&clear>8,hits+' hits, '+clear+' clear');
});

test('any convex shape is a volume, a compound and a closed surface are too, and a hollow stays hollow',async t=>{
  const rows={low:{position:[0,2,0],shape:half(.5,.5,.5)},nook:{position:[6,3.2,.6],shape:sphere(.1)},core:{position:[10,3,0],shape:sphere(.1)}}, world=await made(t,documentOf(rows));
  // A cube told as a box, as eight corners and as twelve triangles is one cube, turned or not, moved or not.
  const shapes=[half(.4,.4,.4),{kind:'convexHull',points:corners(.4)},{kind:'mesh',...cube(.4)},{kind:'compound',parts:[{shape:half(.2,.4,.4),position:[-.2,0,0]},{shape:half(.2,.4,.4),position:[.2,0,0]}]}];
  for(const rotation of [[0,0,0,1],spin([0,Math.PI/4,0]),spin([.7,.2,.4])]){
    const falls=shapes.map(shape=>world.sweep({shape,center:[.1,6,.05],rotation,direction:[0,-1,0],maxDistance:6})), [box]=falls;
    for(const fall of falls){near(fall.distance,box.distance,1e-6);equal(fall.id,'low');near(fall.normal[1],box.normal[1],1e-6);}
    const aside=.9+.4*(1-1e-3);
    for(const [x,expected] of [[.05,['low']],[aside*3,[]]])for(const shape of shapes)deepEqual(world.overlap({shape,center:[x,2,0],rotation}).hits.map(({id})=>id),expected);
  }
  // An L of three cubes: what stands in its corner is not in it, though it is in the hull of its corners; what is wholly
  // inside a closed surface is in it.
  const [a,b,c]=[cube(.5),cube(.5,[1.001,0,0]),cube(.5,[0,1.001,0])], ell=joined(a,b,c), around={kind:'convexHull',points:[a,b,c].flatMap(({vertices})=>Array.from({length:8},(_,i)=>vertices.slice(3*i,3*i+3)))};
  const nook=[5,2.2,.6];
  deepEqual([world.overlap({shape:ell,center:nook}).hits,world.overlap({shape:around,center:nook}).hits.map(({id})=>id)],[[],['nook']]);
  // The ball is four tenths of a metre from either wall of the corner.
  for(const [direction,id] of [[[1,0,0],'nook'],[[0,1,0],'nook'],[[-1,0,0],undefined]]){
    const hit=world.sweep({shape:ell,center:nook,direction,maxDistance:2});
    equal(hit?.id,id);if(id)near(hit.distance,.4,1e-7);
  }
  deepEqual(world.overlap({shape:{kind:'mesh',...cube(.5)},center:[10,3,0]}).hits,[{id:'core',mode:'fixed',parts:[0]}]);
  deepEqual(world.sweep({shape:{kind:'mesh',...cube(.5)},center:[10,3,0],direction:[0,1,0],maxDistance:1}).initialOverlap,true);
  equal(world.overlap({shape:{kind:'mesh',...cube(.5)},center:[10,3.7,0]}).hits.length,0);
  // What is no volume is refused, and says why.
  const refused=(shape,message)=>{throws(()=>world.overlap({shape,center:[0,3,0]}),message);throws(()=>world.sweep({shape,center:[0,3,0],direction:[1,0,0],maxDistance:1}),message);};
  const open=cube(.5);
  refused({kind:'mesh',vertices:open.vertices,triangles:open.triangles.slice(3)},/not closed/);
  refused({kind:'mesh',vertices:open.vertices,triangles:[...open.triangles.slice(0,33),open.triangles[34],open.triangles[33],open.triangles[35]]},/same way/);
  refused({kind:'mesh',vertices:[0,0,0],triangles:[0,0,0]},/4 to 1024 triangles/);
  refused({kind:'convexHull',points:corners(.5).slice(0,4)},/convex hull/);
  refused({kind:'cone',radius:1},/shape/);refused(null,/shape/);refused({kind:'sphere',radius:NaN},/bounds/);
  for(const extra of [{turn:[0,0,0]},{turn:[7,0,0]},{turn:[0,NaN,0]},{direction:[1,0,0]},{maxDistance:1},{}])throws(()=>world.sweep({shape:sphere(1),center:[0,9,0],...extra}),/Invalid world sweep bounds/,JSON.stringify(extra));
});

test('a query on a layer reads what a body there would meet, both ways; one on none reads everything',async t=>{
  const at=(x,collisionGroups)=>({position:[x,2,0],shape:half(.4,.4,.4),...(collisionGroups?{collisionGroups}:{})});
  const rows={a:at(0,[1,0xffff]),b:at(1,[2,0xffff]),c:at(2,[3,1]),d:at(3),e:at(4,[0,0xffff]),f:at(5,[0,0])};
  const nodes=[{id:'walker',position:[2,0,3],primitive:sphere(.35)}], world=await made(t,documentOf(rows,{nodes,simulation:{actors:[{id:'walker'}]}}));
  const box={center:[2,2,0],halfExtents:[4,.1,.1]}, reads=([m,f],[M,F])=>(m&F)!==0&&(M&f)!==0, groups={a:[1,0xffff],b:[2,0xffff],c:[3,1],d:[0xffff,0xffff],e:[0,0xffff],f:[0,0]};
  for(const layer of [undefined,[0xffff,0xffff],[1,0xffff],[2,0xffff],[1,1],[4,2],[0xffff,0],[0,0xffff]]){
    const expected=Object.keys(groups).filter(id=>!layer||reads(layer,groups[id])), asked=layer?{collisionGroups:layer}:{};
    const found=[world.overlapBox({...box,...asked}).hits,world.overlap({shape:half(4,.1,.1),center:box.center,...asked}).hits,world.sweepAll({shape:half(.1,.1,.1),center:[-2,2,0],direction:[1,0,0],maxDistance:9,...asked}).hits];
    for(const hits of found)deepEqual(hits.map(({id})=>id),expected,JSON.stringify(layer));
    const first=world.raycast({origin:[-2,2,0],direction:[1,0,0],maxDistance:9,...asked});
    equal(first?.id,expected[0]);equal(world.sweepSphere({center:[-2,2,0],radius:.1,direction:[1,0,0],maxDistance:9,...asked})?.id,expected[0]);
    equal(world.sweepSphere({center:[2,3,3],radius:.1,direction:[0,-1,0],maxDistance:9,targets:['actors'],...asked})?.id,!layer||(layer[0]&&layer[1])?'walker':undefined);
  }
  for(const bad of [[1],[1,2,3],[-1,1],[1,65536],'all'])throws(()=>world.overlapBox({...box,collisionGroups:bad}),/collisionGroups/);
});

test('a query looks at a few of many: the same answers as one body at a time, wherever they went',async t=>{
  // 256 bodies that fall and scatter. What each query should find is asked of the shapes themselves.
  const random=randomOf(4), rows={};
  for(let i=0;i<256;i++)rows['b'+String(i).padStart(3,'0')]={mode:i%5?'dynamic':'fixed',position:[(i%16-7.5)*1.1,.6+Math.floor(i/64)*1.1,(Math.floor(i/16)%4-1.5)*1.1+random()*.1],shape:[sphere(.3),half(.3,.25,.3),{kind:'capsule',radius:.2,halfHeight:.2}][i%3]};
  const world=await made(t,documentOf(rows)), ids=Object.keys(rows);
  let found=0;
  for(const ticks of [0,1,20,90]){
    while(world.tick<ticks)world.step(world.tick===5?[]:[],world.tick===10?{despawns:[{body:'b001',atTick:10},{body:'b002',atTick:10}]}:undefined);
    const bodies=new Map(ids.flatMap(id=>{const pose=world.pose(id);return pose?[[id,{shape:rows[id].shape,...pose}]]:[];}));
    for(let i=0;i<30;i++){
      const shape=[sphere(.5),half(.6,.1,.4),{kind:'cylinder',radius:.4,halfHeight:.5}][i%3], center=[random()*18-9,random()*4,random()*6-3], rotation=spin([random(),random(),random()]);
      const expected=[...bodies].filter(([,body])=>gapOf(shape,center,rotation,body)<=1e-9).map(([id])=>id);
      deepEqual(world.overlap({shape,center,rotation,maxHits:256}).hits.map(({id})=>id),expected);
      found+=expected.length;
    }
  }
  ok(found>100,found+' found');
});
