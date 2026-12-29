import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Matrix4,Skeleton,SkinnedMesh,Uint8BufferAttribute,Vector3} from 'three';
import {bindElbows} from '../presentation/people-elbow.js';
import {bindJointPatch} from '../presentation/people-joint-project.js';
import {selfContact} from '../presentation/people-self-contact.js';

function setup(){
  const geometry=new BufferGeometry(),arm=new Bone(),elbow=new Bone();
  arm.name='LeftArm';elbow.name='LeftForeArm';
  arm.position.set(0,.3,0);arm.add(elbow);elbow.position.y=-.3;
  arm.updateMatrixWorld(true);
  const bones=[arm,elbow],boneInverses=bones.map(b=>b.matrixWorld.clone().invert());
  const position=new Float32BufferAttribute([0,0,0,.01,0,0,0,.003,0,0,.003,0],3);
  geometry.setAttribute('position',position);
  geometry.setAttribute('skinIndex',new Float32BufferAttribute(new Float32Array(16),4));
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(Array(4).fill([1,0,0,0]).flat(),4));
  geometry.setAttribute('liveLink',new Float32BufferAttribute(new Float32Array(16),4));
  geometry.setIndex([0,1,2,0,1,3]);
  const mesh={geometry,skeleton:{bones,boneInverses},bindMatrix:new Matrix4(),bindMatrixInverse:new Matrix4()};
  const sample=(_,i,delta,offset,out)=>i>=2?out.copy(delta):out.set(0,0,0);
  return {mesh,geometry,position,sample,bones};
}

test('elbow projection preserves the seam, orientation and a bounded range of strain',()=>{
  const {mesh,geometry,position,sample}=setup();
  const patch=bindJointPatch(mesh,sample);
  const {jointOffset, jointTurn}=geometry.attributes;
  const read=i=>new Vector3().fromBufferAttribute(jointOffset,i);
  for(const delta of [new Vector3(0,.007,.001),new Vector3(0,-.004,.0002),new Vector3(0,-.003,0)]){
    patch.update(delta);
    const [a,b,c]=[0,1,2].map(i=>new Vector3().fromBufferAttribute(position,i)
      .add(sample(null,i,delta,0,new Vector3())).add(read(i)));
    const n=b.sub(a).cross(c.sub(a));
    ok(n.z>0&&n.length()>.35*.00003&&n.length()<2.5*.00003);
    deepEqual(read(2),read(3));
    ok(jointTurn.array.every(Number.isFinite));
  }
  patch.update(new Vector3(0,.05,.01));
  for(let i=0;i<4;i++)ok(read(i).length()<=.00800001);
  ok(jointTurn.array.some(x=>x!==0));
  patch.update(new Vector3());
  ok(jointOffset.array.every(x=>x===0)&&jointTurn.array.every(x=>x===0));
  patch.dispose();
  equal(geometry.hasAttribute('jointOffset'),false);equal(geometry.hasAttribute('jointTurn'),false);
});

test('different skin assignments at a coincident boundary retain independent motion',()=>{
  const {mesh,geometry,sample}=setup();
  geometry.attributes.skinIndex.setX(3,1);
  const patch=bindJointPatch(mesh,sample);
  mesh.skeleton.bones[1].position.y+=.007;
  mesh.skeleton.bones[0].updateMatrixWorld(true);
  patch.update(new Vector3());
  const {jointOffset}=geometry.attributes;
  ok(jointOffset.getY(3)<jointOffset.getY(2));
  patch.dispose();
});

test('a sleeve can slide against the arm without reducing its existing skin clearance',()=>{
  const {mesh,geometry,position}=setup();
  geometry.computeBoundingBox();
  geometry.boundingBox.max.y=.32; // Upper sleeve extends to the shoulder.
  const patch=bindJointPatch(mesh),x=position.array.slice(),data=new Float32Array(12);
  const planes=new Float32Array(16);
  x[7]=x[10]=.01;
  planes[4*3+1]=1;
  const bones=mesh.skeleton.bones.map(()=>new Matrix4().elements);
  patch.solve(bones,x,data,planes);
  ok(data[7]>=-1e-10);
  equal(data[7],data[10]);
  ok(data.some(x=>x!==0));
  patch.dispose();
  equal(geometry.attributes.jointTurn,undefined);
});

test('post-projection self contact includes newly introduced crossings',()=>{
  const g=new BufferGeometry();
  const x=new Float32Array([0,0,0,.02,0,0,0,.02,0,.005,.005,.003,.035,.005,.003,.005,.035,.003]);
  g.setAttribute('position',new Float32BufferAttribute(x,3));
  const self=selfContact(g),data=new Float32Array(x.length);
  self.solve(x,data,data.slice(),true);
  equal(self.report.before,0);
  data[11]=-.0029;
  self.adjust(x,data);
  self.finish();
  equal(self.report.after,1);
  ok(self.report.maxAfterM>.0012);
});

test('low armhole blends continuously above the elbow without rebinding a pure forearm',()=>{
  const rig=['Spine','LeftArm','LeftForeArm','LeftHand','LeftArmSocket0.625'].map(name=>{
    const b=new Bone();b.name=name;return b;
  });
  const [chest,arm,forearm,hand,socket]=rig;
  chest.add(arm,socket);arm.add(forearm);forearm.add(hand);
  forearm.position.y=hand.position.y=-.3;
  const g=new BufferGeometry(),p=[],w=[],j=[],tri=[];
  for(let i=0;i<5;i++)for(let k=0;k<11;k++){
    const a=p.length/3;
    p.push(.02+i*.004,-.3+.3*(.36+.037*k),.025);
    if(i===2){j.push(0,4,0,0);w.push(92,163,0,0);}
    else{j.push(1,0,0,0);w.push(255,0,0,0);}
    if(k&&i)tri.push(a-12,a-11,a-1,a-11,a,a-1);
  }
  p.push(.03,-.465,.025);j.push(2,0,0,0);w.push(255,0,0,0);
  tri.push(0,11,55);
  g.setAttribute('position',new Float32BufferAttribute(p,3));
  g.setAttribute('skinWeight',new Uint8BufferAttribute(w,4,true));
  g.setAttribute('skinIndex',new Uint8BufferAttribute(j,4));
  g.setIndex(tri);
  const m=new SkinnedMesh(g);
  chest.add(m);chest.updateMatrixWorld(true);
  m.bind(new Skeleton(rig));
  const release=bindElbows([m],[{arm,forearm,hand,side:1}]);
  const {skinWeight,skinIndex}=g.attributes;
  const fraction=(i,bone)=>[0,1,2,3].reduce((v,k)=>
    v+(skinIndex.getComponent(i,k)===bone?skinWeight.getComponent(i,k):0),0);
  for(let i=0;i<skinWeight.count;i++)
    ok(Math.abs([0,1,2,3].reduce((x,k)=>x+skinWeight.getComponent(i,k),0)-1)<1e-6);
  equal(fraction(55,2),1);
  // An elbow helper carries the proximal fraction 1-t of an arm vertex.
  const f=Array.from({length:11},(_,i)=>m.skeleton.bones.reduce((sum,b,id)=>
    sum+fraction(22+i,id)*(b===arm?1:b.elbow===forearm?1-b.t:0),0));
  ok(f[1]>.9&&f[10]<.05);
  for(let i=1;i<f.length;i++)ok(Math.abs(f[i-1]-f[i])<=.17);
  release();
});
