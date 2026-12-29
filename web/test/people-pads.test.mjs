import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {BufferAttribute,Matrix4,SphereGeometry,Vector3} from 'three';
import {refinePads} from '../presentation/people-pads.js';

function fixture(){
  // Coarse pad with a texture seam and a deliberately sharp pole.
  const g=new SphereGeometry(.007,9,10);
  const {position,normal}=g.attributes,n=position.count;
  const links=new Uint16Array(n*4);
  const skinIndex=new BufferAttribute(new Uint16Array(n*4),4);
  const skinWeight=new BufferAttribute(new Uint8Array(n*4),4,true);
  for(let i=0;i<n;i++){
    const row=Math.floor(i/10);
    if(row===0||row===10||i%10===9){
      position.copyAt(i,position,10*row);
      normal.copyAt(i,normal,10*row);
    }
    if(!row)position.setY(i,.0077);
    skinIndex.setXYZW(i,0,1,0,0);
    skinWeight.setXYZW(i,(235+2*row)/255,(20-2*row)/255,0,0);
    links.set([1,2,3,(40+row)*256+80],4*i);
  }
  g.setAttribute('digitChart',new BufferAttribute(new Float32Array(4*n),4));
  g.setAttribute('skinIndex',skinIndex);
  g.setAttribute('skinWeight',skinWeight);
  g.morphAttributes.position=[position.clone()];
  const skeleton={bones:[{name:'LeftHandIndex3'},{name:'LeftHandIndex2'}],
    boneInverses:[new Matrix4(),new Matrix4()]};
  return {mesh:{geometry:g,skeleton},links};
}

test('pad fairing rounds an existing spike, respects UV cuts and preserves winding',()=>{
  const {mesh,links}=fixture(),g=mesh.geometry,rest=g.clone();
  const next=refinePads(mesh,links);
  const {position:p,skinWeight,uv}=g.attributes;
  const n=rest.attributes.position.count;
  ok(p.count>n);
  equal(next.length,4*p.count);
  equal(g.morphAttributes.position[0].count,p.count);
  deepEqual(next.subarray(0,links.length),links);
  for(const name of ['skinWeight','skinIndex','uv']){
    const original=rest.attributes[name].array;
    deepEqual(g.attributes[name].array.subarray(0,original.length),original);
  }
  ok(p.getY(0)<.0076);
  const at=i=>new Vector3().fromBufferAttribute(p,i);
  for(let i=0;i<n;i++)ok(at(i).distanceTo(new Vector3().fromBufferAttribute(rest.attributes.position,i))<.00051);
  const sides=[new Map(),new Map()];
  for(let i=0;i<p.count;i++){
    equal(skinWeight.array.slice(4*i,4*i+4).reduce((a,b)=>a+b),255);
    ok((next[4*i+3]&255)+(next[4*i+3]>>8)<=255);
    const u=uv.getX(i);
    if(u===0||u===1)sides[u].set(uv.getY(i),[at(i),next.slice(4*i,4*i+4)]);
  }
  ok(sides[0].size>9);
  deepEqual(sides[0],sides[1]);
  for(let i=0;i<g.index.count;i+=3){
    const [a,b,c]=[0,1,2].map(k=>at(g.index.getX(i+k)));
    ok(b.sub(a).cross(c.sub(a)).dot(a)>0);
  }
});

test('unmapped surfaces keep the native topology',()=>{
  const {mesh,links}=fixture(),g=mesh.geometry,index=g.index;
  g.deleteAttribute('digitChart');
  equal(refinePads(mesh,links),links);
  equal(g.index,index);
});

test('mixed-weight sections refine inside a phalanx without splitting a hinge',()=>{
  const {mesh,links}=fixture(),g=mesh.geometry;
  mesh.skeleton.bones[0].name='LeftHandIndex2';
  mesh.skeleton.bones[1].name='LeftHandIndex1';
  const {skinIndex:j,skinWeight:w,position:p}=g.attributes;
  for(let i=0;i<p.count;i++){
    const primary=i<50?0:1;
    j.setXYZW(i,primary,1-primary,0,0);
    w.setXYZW(i,.8,.2,0,0);
  }
  refinePads(mesh,links);
  const {skinIndex,skinWeight,position}=g.attributes;
  ok(position.count>p.count);
  for(let i=p.count;i<position.count;i++){
    equal(skinWeight.getX(i),.8);
    equal(skinWeight.getY(i),.2);
    equal(skinIndex.getX(i),position.getY(i)>.001?0:1);
  }
});
