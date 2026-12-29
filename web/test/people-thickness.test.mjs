import * as three from 'three';
import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {BoxGeometry,BufferGeometry,PlaneGeometry,Vector3} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {skinThickness} from '../presentation/people-thickness.js';

function slab(mm=5){
  return new BoxGeometry(.04,.04,mm/1000,4,4);
}
function centre(g){
  const p=g.attributes.position;
  for(let i=0;i<p.count;i++){
    if(p.getX(i)===0&&p.getY(i)===0&&p.getZ(i)>0)return i;
  }
  throw Error('missing front centre');
}
function sample(g,i=centre(g)){
  return skinThickness(g,three).slice(4*i,4*i+4);
}

test('measures axial millimetres across a slab with UV seams and hard edges',()=>{
  const g=slab();
  for(const geometry of [g,g.toNonIndexed()]){
    const data=skinThickness(geometry,three);
    ok(data instanceof Float32Array);
    equal(data.length,4*geometry.attributes.position.count);
    const i=centre(geometry);
    deepEqual([...data.slice(4*i,4*i+4)],[0,0,-1,5]);
    deepEqual(skinThickness(geometry,three),data);
  }
  equal(sample(slab(26))[3],20);
});

test('reports the opposite geometric normal in object space',()=>{
  const g=slab(),i=centre(g),p=g.attributes.position;
  // Tilt the exit surface, leaving the authored vertex normals unchanged.
  for(let j=0;j<p.count;j++){
    if(p.getZ(j)<0)p.setZ(j,p.getZ(j)+.1*p.getX(j));
  }
  g.rotateY(.7).translate(.01,1.6,.03);
  const data=sample(g,i);
  const expected=new Vector3(.1,0,-1).normalize().applyAxisAngle(new Vector3(0,1,0),.7);
  ok(Math.abs(data[3]-5)<.001);
  ok(new Vector3().fromArray(data).distanceTo(expected)<1e-5);
});

test('rejects holes and two unrelated sheets even with opposing windings',()=>{
  const g=slab();
  const back=g.groups[5];
  g.setIndex([...g.index.array.slice(0,back.start)]);
  equal(sample(g)[3],20);
  const a=new PlaneGeometry(.04,.04,4,4).translate(0,0,.002);
  const b=a.clone().rotateY(Math.PI);
  equal(sample(mergeGeometries([a,b]))[3],20);
});

test('the rim of a puncture stays opaque even with an intact exit',()=>{
  const g=slab(),i=centre(g),indices=[...g.index.array];
  const triangle=Math.floor(indices.indexOf(i)/3);
  indices.splice(triangle*3,3);
  g.setIndex(indices);
  equal(sample(g,i)[3],20);
});

test('rejects reversed exit winding independently of authored normals',()=>{
  const g=slab(),{start,count}=g.groups[5];
  g.index.array.subarray(start,start+count).reverse();
  equal(sample(g)[3],20);
});

test('the first crossing blocks an otherwise plausible exit behind it',()=>{
  const shell=slab(10),occluder=slab(3);
  const g=mergeGeometries([shell,occluder]);
  equal(sample(g,centre(shell))[3],20);
});

test('one isolated central hit cannot make a thin wall',()=>{
  const g=new BoxGeometry(.001,.001,.005,2,2);
  // Oblique probes hit perpendicular sides instead of the rear face.
  equal(sample(g)[3],20);
});

test('empty, degenerate and missing normal data stay finite and opaque',()=>{
  equal(skinThickness(new BufferGeometry(),three).length,0);
  for(const g of [slab().deleteAttribute('normal'),slab().setIndex([0,0,0])]){
    const data=skinThickness(g,three);
    ok(data.every((x,i)=>i%4===3?x===20:Number.isFinite(x)));
  }
});
