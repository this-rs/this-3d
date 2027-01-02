import test from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {Object3D,PerspectiveCamera,BufferGeometry,Float32BufferAttribute,Uint8BufferAttribute,Vector3} from 'three';
import {refineFace,faceResolution,fitBlink} from '../presentation/people-face-relief.js';
import {expressionNormals} from '../presentation/people-flesh.js';

function patch(seam=false){
  const g=new BufferGeometry();
  const a=[-.002,0,0],b=[.002,0,0],c=[0,.002,0],d=[0,-.002,0];
  const points=seam?[a,b,c,b,a,d]:[a,b,c,d];
  const attr=(name,values,n)=>g.setAttribute(name,new Float32BufferAttribute(values.flat(),n));
  attr('position',points,3);
  attr('normal',points.map(([x])=>[x*100,0,Math.sqrt(1-(x*100)**2)]),3);
  attr('uv',points.map(([x],i)=>[.5+x*100,+(i>2)]),2);
  attr('tangent',points.map(()=>[0,1,0,-1]),4);
  attr('_skinpath',points.map(([x])=>[0,0,-1,5+x*500]),4);
  const bytes=(key,values,normalized=false)=>g.setAttribute(key,new Uint8BufferAttribute(values.flat(),4,normalized));
  bytes('skinIndex',points.map(([x])=>x<0?[1,2,0,0]:[3,1,0,0]));
  bytes('skinWeight',points.map(()=>[204,51,0,0]),true);
  g.setIndex(seam?[0,1,2,3,4,5]:[0,1,2,1,0,3]);
  g.morphTargetsRelative=true;
  // Rotate a lid through a right angle, including the PN displacement.
  const turn=new Float32BufferAttribute(points.flatMap(([,y])=>[0,-y,y]),3);
  turn.name='eye-blink';
  g.morphAttributes.position=[turn,new Float32BufferAttribute(points.flatMap(()=>[0,0,0]),3)];
  return g;
}

test('curved midpoint follows the lid, preserves source anchors and feeds expression normals',()=>{
  const g=patch(),src=g.clone();
  ok(refineFace(g));
  equal(refineFace(g),false);
  const {position,normal,tangent,uv,_skinpath}=g.attributes;
  equal(position.count,9);
  equal(g.index.count,24);
  for(const [key,a] of Object.entries(src.attributes)){
    const refined=g.attributes[key];
    equal(refined.count,9);
    for(let i=0;i<a.count;i++)for(let k=0;k<a.itemSize;k++)
      ok(Math.abs(refined.getComponent(i,k)-a.getComponent(i,k))<1e-7);
  }
  equal(g.index.array.filter(x=>x===4).length,6);
  equal(uv.getX(4),.5);
  equal(_skinpath.getW(4),5);
  equal(normal.getZ(4),1);
  equal(tangent.getW(4),-1);
  const [turn,idle]=g.morphAttributes.position;
  equal(turn.name,'eye-blink');
  const rise=position.getZ(4);
  ok(Math.abs(rise-.0002*Math.sqrt(.96))<1e-9);
  equal(turn.getZ(4),-rise);
  equal(turn.getY(4),-rise);
  ok(idle.array.every(x=>x===0));
  expressionNormals(g);
  for(const a of g.morphAttributes.normal){
    equal(a.count,9);
    ok(a.array.every(Number.isFinite));
  }
});

test('open UV charts meet exactly and never interpolate through an aperture',()=>{
  const g=patch(true);
  ok(refineFace(g));
  const {position,uv}=g.attributes;
  equal(position.count,12);
  for(const a of [position,...g.morphAttributes.position]){
    const v=i=>new Vector3().fromBufferAttribute(a,i);
    deepEqual(v(6),v(9));
    equal(v(6).length(),0);
  }
  equal(uv.getY(6),0);
  equal(uv.getY(9),1);
});

test('face joints merge by bone, preserving normalized weights without dropping influences',()=>{
  const g=patch();
  ok(refineFace(g));
  const {skinIndex,skinWeight}=g.attributes;
  const byBone=[];
  for(let k=0;k<4;k++)byBone[skinIndex.getComponent(4,k)]=skinWeight.getComponent(4,k);
  for(const [bone,w] of [0,.5,.1,.4].entries())ok(Math.abs(byBone[bone]-w)<1e-7);
  const tooMany=patch(),before=tooMany.index;
  tooMany.attributes.skinIndex.setXYZW(0,4,5,6,7);
  tooMany.attributes.skinWeight.setXYZW(0,.4,.2,.2,.2);
  equal(refineFace(tooMany),false);
  equal(tooMany.index,before);
  equal(tooMany.attributes.position.count,4);
});

test('distance changes only the visible triangles, with hysteresis through a zoom',()=>{
  const g=patch(),original=g.index,head=new Object3D(),camera=new PerspectiveCamera(35,1,.05,30);
  ok(refineFace(g));
  const select=faceResolution(g,original,head),indices=g.index;
  const at=pixels=>{
    camera.position.z=.11*720*camera.projectionMatrix.elements[5]/pixels;
    camera.updateMatrixWorld();
    select(camera,720);
    equal(g.index,indices);
    return g.drawRange.count;
  };
  deepEqual([200,90,80,95,107,94].map(at),[24,24,6,6,24,24]);
  deepEqual([...indices.array.slice(24)],[...original.array]);
});

test('the blink fit distributes a bump, keeps the lid margin and preserves a tilted plane',()=>{
  const geometry=new BufferGeometry(),pos=[],uv=[],dz=[];
  for(let y=-4;y<=4;y++)for(let x=-5;x<=5;x++){
    pos.push(.032+x*.001,1.64+y*.001,.095+x*.00025+y*.0001);
    uv.push((659+4*x)/1024,(260-y*5)/1024);
    dz.push(0,-.006,0);
  }
  geometry.setAttribute('position',new Float32BufferAttribute(pos,3));
  geometry.setAttribute('uv',new Float32BufferAttribute(uv,2));
  geometry.morphTargetsRelative=true;
  const blink=new Float32BufferAttribute(dz,3);
  geometry.morphAttributes.position=[blink];
  fitBlink(geometry,0);
  for(let i=0;i<blink.count;i++)ok(Math.abs(blink.getZ(i))<1e-7);
  blink.setZ(49,.00058);
  blink.setZ(5,.00017);
  fitBlink(geometry,0);
  ok(blink.getZ(49)<.00015&&blink.getZ(49)>0);
  ok(Math.abs(blink.getZ(5)-.00017)<1e-8);
  ok(blink.getZ(50)>0);
  equal(blink.getY(49),Math.fround(-.006));
});
