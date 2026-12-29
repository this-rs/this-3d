import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute} from 'three';
import {checkSupport,createFlesh,expressionNormals,readFlesh} from '../presentation/people-flesh.js';
import {flexures} from '../presentation/people-flexure.js';

// One triangle bent by one polynomial mode on a hinge about X.
function field(){
  const data=new ArrayBuffer(512),v=new DataView(data);
  new Uint8Array(data).set(new TextEncoder().encode('THISLIV1'));
  let p=8;
  function words(...values){for(const x of values){v.setUint32(p,x,true);p+=4;}}
  function floats(...values){for(const x of values){v.setFloat32(p,x,true);p+=4;}}
  words(3,1,1,0);
  floats(0,0,0,1,0,0,0,1,0);
  words(0,1,2);
  words(0,1,0);
  floats(1,0,0,0,0,0,1,0,0,0,1,-1,-1,-1,1,1,1);
  floats(1,...Array(33).fill(0),-.4,.4);
  words(1);
  for(const x of [2,0,0,1000]){v.setInt16(p,x,true);p+=2;}
  return data.slice(0,p);
}

test('live bend is bounded and local, updates normals and returns exactly to rest',()=>{
  const joint=new Bone(),parent=new Bone();parent.add(joint);
  const f=createFlesh(field(),[joint]);
  const {data}=f.texture.image;
  parent.rotation.x=1;parent.updateMatrixWorld(true);
  equal(f.update(),false);
  joint.rotation.y=1;
  ok(f.update());
  ok(data.every(x=>x===0));
  joint.rotation.set(1.6,0,0);
  ok(f.update());
  ok(Math.abs(data[18]-.004)<1e-8);
  ok(data[5]<-.0039);
  const version=f.texture.version;
  equal(f.update(),false);
  equal(version,f.texture.version);
  joint.quaternion.identity();
  ok(f.update());
  ok(data.every(x=>x===0));
  f.dispose();
});

test('reject out of range tissue supports and incomplete modes',()=>{
  throws(()=>readFlesh(field().slice(0,-1),[new Bone()]),/Invalid/);
  throws(()=>readFlesh(field(),[]),/Invalid/);
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([0,0,0],3));
  g.setAttribute('_live',new Uint16BufferAttribute([0,1,2,255],4));
  checkSupport(g,3);
  throws(()=>checkSupport(g,2),/point/);
  g.attributes._live.setW(0,65535);
  throws(()=>checkSupport(g,3),/shares/);
  g.attributes._live.setX(0,65535);
  checkSupport(g,3);
});

test('the blink gets smooth relative normals while the mesh stays untouched',()=>{
  const g=new BufferGeometry();
  const base=[0,0,0,1,0,0,0,1,0,1,1,0];
  g.setAttribute('position',new Float32BufferAttribute(base,3));
  g.setIndex([0,1,2,1,3,2]);
  g.morphTargetsRelative=true;
  g.morphAttributes.position=[new Float32BufferAttribute([...Array(11).fill(0),1],3)];
  expressionNormals(g);
  const [delta]=g.morphAttributes.normal;
  equal(delta.getX(0),0);
  ok(delta.getX(3)<delta.getX(1)&&delta.getX(1)<0);
  equal(delta.getY(2),delta.getY(1));
  deepEqual([...g.attributes.position.array],base);
  expressionNormals(g);
  equal(g.morphAttributes.normal[0],delta);
});

test('a fold follows the inside of its own joint on different skeletons',()=>{
  for(const size of [.8,1.17]){
    const arm=new Bone(),fore=new Bone();
    arm.name='LeftArm';fore.name='LeftForeArm';arm.add(fore);
    arm.position.y=1.4*size;fore.position.y=-.32*size;
    const g=new BufferGeometry(),y=1.08*size;
    g.setAttribute('position',new Float32BufferAttribute([0,y,.024,0,y,-.024,0,y+.115,.02],3));
    g.setAttribute('skinIndex',new Uint16BufferAttribute(new Uint16Array(12),4));
    g.setAttribute('skinWeight',new Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
    const folds=flexures([arm,fore]);folds.bind(g);
    const line=g.attributes.jointLine;
    equal(line.getZ(0),1);
    equal(line.getZ(1),0);
    equal(line.getZ(2),0);
    fore.rotation.x=-1.2;folds.update();
    ok(folds.load[0]>.9);
    fore.rotation.x=1.2;folds.update();
    equal(folds.load[0],0);
  }
});
