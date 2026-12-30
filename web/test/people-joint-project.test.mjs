import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Matrix4,Skeleton,SkinnedMesh,Uint8BufferAttribute,Vector3} from 'three';
import {bindElbows} from '../presentation/people-elbow.js';
import {bindJointPatch} from '../presentation/people-joint-project.js';
import {layerContacts} from '../presentation/people-layer-contact.js';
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

test('a split UV ring averages pressure once per material point, excluding distinct live links',()=>{
  for(const distinct of [false,true]){
    const {mesh,geometry}=setup();
    geometry.computeBoundingBox();
    geometry.boundingBox.max.y=.32;
    if(distinct)geometry.attributes.liveLink.setX(3,1);
    const patch=bindJointPatch(mesh);
    const degree=Float32Array.of(5,5,3,5);
    const raw=new Float32Array(12),sums=new Float32Array(12);
    raw[6]=raw[9]=.001;
    sums[6]=.003;sums[9]=.011;
    patch.bindPressure(degree);
    patch.joinPressure(sums,raw);
    if(distinct){
      equal(degree[2],3);equal(degree[3],5);
      ok(sums[6]!==sums[9]);
    }else{
      equal(degree[2],7);equal(degree[3],7);
      equal(sums[6],sums[9]);
      ok(Math.abs(sums[6]-.013)<1e-8);
    }
    patch.dispose();
  }
});

test('a second fabric cannot crush a narrow elbow face after fitting, and reports the residual',()=>{
  const {mesh,geometry,position,bones}=setup();
  position.setY(2,.0015);position.setY(3,.0015);
  geometry.computeBoundingBox();geometry.boundingBox.max.y=.32;
  const joints=bindJointPatch(mesh),posedCloth=position.array.slice(),data=new Float32Array(12);
  const planes=new Float32Array(16),self=selfContact(geometry);
  self.solve(posedCloth,data,data.slice());
  joints.solve(bones.map(()=>new Matrix4().elements),posedCloth,data,planes);
  const sleeve={joints,geometry,posedCloth,data,planes,self,toile:1,report:{material:'sleeve'}};
  const rest=new Float32Array([-.02,.0016,-.02,.04,.0016,-.02,-.02,.0016,.04]);
  const other=new BufferGeometry();
  other.setAttribute('position',new Float32BufferAttribute(rest,3));
  const panel={geometry:other,posedCloth:rest,data:new Float32Array(9),
    planes:new Float32Array(12),toile:4,report:{material:'rigid'}};
  const solver=layerContacts([sleeve,panel]);
  solver.update();
  const [pair]=solver.reports;
  equal(pair.before,1);equal(pair.after,1);
  ok(data[7]<0);
  equal(data[7],data[10]);
  const height=posedCloth[7]+data[7];
  ok(height/position.getY(2)>.35);
  ok(Math.abs(pair.maxAfterM-(pair.gapM-rest[1]+height))<1e-8);
  joints.dispose();
});

test('successive pulls at opposite sides of a seam share one finite strain budget',()=>{
  const {mesh,geometry,position,bones}=setup();
  geometry.computeBoundingBox();geometry.boundingBox.max.y=.32;
  const joints=bindJointPatch(mesh),rest=position.getY(2);
  const fit=()=>joints.solve(bones.map(()=>new Matrix4().elements),position.array,
    new Float32Array(12),new Float32Array(16));
  fit();
  const compress=joints.slide(2,0,-2*rest,0);
  ok(Math.abs(compress-.30)<1e-8);
  ok(joints.slide(3,0,-rest,0)<1e-8);
  const stretch=joints.slide(3,0,3*rest,0);
  ok(Math.abs(1-2*compress+3*stretch-2.25)<1e-8);
  ok(joints.slide(2,0,rest,0)<1e-8);
  fit();
  equal(joints.slide(3,0,.5*rest,0),1);
  joints.dispose();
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

test('matched cloth copies keep a shared final point even with distinct incoming contact positions',()=>{
  const {mesh,geometry,position,bones}=setup();
  geometry.computeBoundingBox();geometry.boundingBox.max.y=.32;
  const joints=bindJointPatch(mesh),x=position.array.slice(),out=new Float32Array(12);
  x[10]+=.0007;
  joints.solve(bones.map(()=>new Matrix4().elements),x,out,new Float32Array(16));
  ok(Math.abs(x[7]+out[7]-x[10]-out[10])<1e-8);
  joints.dispose();
});

test('the sleeve and flank only share a collision point when their skin assignments agree',()=>{
  const {geometry}=setup();
  const welded=selfContact(geometry);
  equal(welded.surface.roots.length,3);
  geometry.attributes.skinIndex.setX(3,1);
  const split=selfContact(geometry);
  equal(split.surface.roots.length,4);
});
