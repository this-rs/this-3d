import test from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {
  BufferGeometry,Float32BufferAttribute,Mesh,MeshStandardMaterial,
  ShaderLib,Uint16BufferAttribute,Uint8BufferAttribute,Vector3,
} from 'three';
import {refineBody} from '../presentation/people-refine.js';
import {dressSurface} from '../presentation/people-surface.js';

function cloth(points,indices){
  const g=new BufferGeometry(),count=points.length;
  const repeat=(...values)=>Array.from({length:count},()=>values).flat();
  g.setIndex(indices);
  g.setAttribute('position',new Float32BufferAttribute(points.flat(),3));
  g.setAttribute('normal',new Float32BufferAttribute(repeat(0,0,1),3));
  g.setAttribute('uv',new Float32BufferAttribute(repeat(0,0),2));
  g.setAttribute('skinWeight',new Uint8BufferAttribute(repeat(160,60,30,5),4,true));
  g.setAttribute('skinIndex',new Uint8BufferAttribute(repeat(1,2,3,4),4));
  g.setAttribute('_live',new Uint16BufferAttribute(repeat(18,19,20,255),4));
  return g;
}

test('one PN midpoint per long edge, even where one triangle needs more cuts than its neighbour',()=>{
  const g=cloth([[0,0,0],[.020,0,0],[.010,.010,0],[.010,-.022,0]],[0,1,2,1,0,3]);
  const attrs=g.attributes;
  attrs.normal.setXYZ(0,-.2,0,Math.sqrt(.96));
  attrs.normal.setXYZ(1,.2,0,Math.sqrt(.96));
  attrs.uv.setXY(1,1,.25);
  attrs._live.setXYZW(1,1,2,3,512);
  ok(refineBody(g));
  equal(attrs.position.count,7);
  equal(g.index.count,6*3);
  equal(g.index.array.filter(x=>x===4).length,5);
  ok(Math.abs(attrs.position.getZ(4)-.001*Math.sqrt(.96))<1e-8);
  equal(attrs.uv.getX(4),.5);
  equal(attrs.uv.getY(4),.125);
  deepEqual([...attrs._live.array.slice(16,20)],[18,19,20,255]);
  deepEqual([...attrs._live2.array.slice(16,20)],[1,2,3,512]);
  equal(refineBody(g),false);
});

test('two-edge cuts agree across split UV charts and preserve triangle orientation',()=>{
  const a=[0,0,0],b=[.02,0,0];
  const g=cloth([a,b,[.002,.01,0],b,a,[.018,-.01,0]],[0,1,2,3,4,5]);
  g.attributes.uv.setXY(3,1,1).setXY(4,1,0);
  ok(refineBody(g));
  const {position,uv}=g.attributes;
  equal(position.count,10);
  equal(g.index.count,18);
  const point=i=>new Vector3().fromBufferAttribute(position,i);
  ok(point(6).equals(point(8)));
  equal(uv.getX(6),0);
  equal(uv.getX(8),1);
  for(let i=0;i<18;i+=3){
    const [x,y,z]=g.index.array.slice(i,i+3);
    ok(point(y).sub(point(x)).cross(point(z).sub(point(x))).z>0);
  }
});

test('more than four joint influences and both live links reach the colour and two shadow passes',()=>{
  const g=cloth([[0,0,0],[.02,0,0],[.01,.01,0]],[0,1,2]);
  g.attributes.skinIndex.setXYZW(1,2,5,6,7);
  ok(refineBody(g));
  const {skinIndex,skinWeight,extraBones}=g.attributes;
  const tail=extraBones.array.slice(12,16),sum=tail.reduce((s,v)=>s+v%1,0);
  const weights=new Float32Array(8);
  for(let k=0;k<4;k++)weights[skinIndex.getComponent(3,k)]=(1-sum)*skinWeight.getComponent(3,k);
  for(const entry of tail)if(entry)weights[Math.floor(entry)]=entry%1;
  deepEqual(Array.from(weights,x=>Math.round(x*510)),[0,160,220,30,5,60,30,5]);
  const mesh=new Mesh(g,new MeshStandardMaterial());
  mesh.material.userData.this={toile:0};
  dressSurface(mesh,null,{livingBody:{},jointLoad:{}});
  for(const [pass,key] of [[mesh.material,'standard'],[mesh.customDepthMaterial,'depth'],[mesh.customDistanceMaterial,'distance']]){
    const shader={uniforms:{},vertexShader:ShaderLib[key].vertexShader};
    pass.onBeforeCompile(shader);
    equal(pass.defines.PEOPLE_MIDPOINT,1);
    equal(pass.defines.PEOPLE_EXTRA_BONES,1);
    ok(shader.vertexShader.includes('linkedDelta(ivec4(_live2),kind)'));
    ok(shader.vertexShader.includes('boneMatX=mainShare*boneMatX+residual'));
  }
});
