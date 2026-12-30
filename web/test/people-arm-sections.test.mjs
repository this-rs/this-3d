import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Bone,Matrix4} from 'three';
import {bindArmSections} from '../presentation/people-arm-sections.js';

// A closed elliptical section with a deliberately displaced shaft. The
// active geometry may omit these triangles when hidden inside a sleeve.
function arm(side,kink){
  const bones=['Arm','ForeArm','Hand'].map(part=>{
    const bone=new Bone();
    bone.name=side+part;
    return bone;
  });
  const skeleton={bones,boneInverses:[0,.30,.56].map(y=>new Matrix4().makeTranslation(0,y,0))};
  const positions=[],contacts=[],index=[];
  for(let i=0;i<=36;i++){
    const t=i/24,x=kink*Math.exp(-(((t-.48)/.12)**2));
    for(let j=0;j<12;j++){
      const a=j*Math.PI/6;
      positions.push(.036*Math.cos(a)-x,-.30*t,.03*Math.sin(a));
      contacts.push(0,0,0,0,255,0,0,0);
      if(!i)continue;
      const p=12*i+j,q=12*i+(j+1)%12;
      index.push(p-12,p,q,q,q-12,p-12);
    }
  }
  const solve=bindArmSections({skeleton},{positions,contacts,index});
  return {elbow:bones[1],values:new Float32Array(contacts.length),solve};
}

test('the humeral fit preserves diameter, end anchors, normals and paused Wasm state',()=>{
  for(const side of ['Left','Right']){
    const {solve,values,elbow}=arm(side,.014);
    values[4]=1;
    const source=values.slice(),a=solve(values).slice();
    const mid=12*12*8;
    ok(a[mid]>.004&&a[mid]<.009);
    for(let j=0;j<12;j++)equal(a[mid+8*j],a[mid]);
    for(const i of [0,24,36])ok(Math.abs(a[i*12*8])<1e-9);
    deepEqual(solve(values),a);
    elbow.rotation.x=1.6;
    const b=solve(values);
    ok(b[mid]<a[mid]&&b[mid+3*8+2]>a[mid+3*8+2]);
    for(let j=0;j<b.length;j++)if(j%8>=3)equal(b[j],source[j]);
    deepEqual(values,source);
    elbow.rotation.x=0;
    deepEqual(solve(values),a);
  }
});

test('a straight arm at rest keeps its individual sections',()=>{
  const {solve,values}=arm('Left',0);
  deepEqual(solve(values),values);
});
