import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Matrix4,Vector3} from 'three';
import {bindFingerProjection} from '../presentation/people-finger-project.js';
import {webMeasures} from './people-finger-webs.metrics.mjs';

const vec=()=>new Vector3();

test('principal strain catches a stretched web even when area and winding are unchanged',()=>{
  const geometry=new BufferGeometry();
  const attr=(name,data,k)=>geometry.setAttribute(name,new Float32BufferAttribute(data,k));
  attr('position',[0,0,0,.001,0,0,0,.002,0],3);
  attr('skinIndex',[0,0,0,0,1,0,0,0,0,1,0,0],4);
  attr('skinWeight',[1,0,0,0,1,0,0,0,.75,.25,0,0],4);
  attr('liveLink',new Float32Array(12),4);
  geometry.setIndex([0,1,2]);
  const bones=['RightHand','RightHandIndex1'].map(name=>{
    const b=new Bone();
    b.name=name;
    b.rotation.z=.35;
    b.updateMatrixWorld(true);
    return b;
  });
  const skeleton={bones,boneInverses:bones.map(()=>new Matrix4())};
  const mesh={skeleton,geometry,bindMatrixInverse:new Matrix4(),bindMatrix:new Matrix4()};
  // Equal rotations isolate a tissue displacement with principal stretches
  // 2.5 and 0.4. The fully palmar vertex is an immovable anchor.
  const shift=[vec(),new Vector3(.0015,0,0),new Vector3(0,-.0012,0)];
  const projection=bindFingerProjection(mesh,(_,i,values,offset,out)=>out.copy(values[i]));
  const {position,fingerOffset}=geometry.attributes;
  const source=i=>vec().fromBufferAttribute(position,i).add(shift[i]).applyMatrix4(bones[0].matrixWorld);
  const delta=i=>vec().fromBufferAttribute(fingerOffset,i);
  ok(Math.abs(source(1).cross(source(2)).z-2e-6)<1e-12);
  projection.update(shift);
  equal(delta(0).length(),0);
  ok(delta(1).length()>0&&delta(1).length()<=.00200001);
  ok(delta(2).length()>0&&delta(2).length()<=.00150001);
  const a=source(1).add(delta(1)),b=source(2).add(delta(2));
  ok(a.length()<.0018&&b.length()>.0011);
  ok(a.cross(b).z>0);
  projection.dispose();
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
test('native web, root and palm triangles preserve orientation and principal stretches during fist and pinch',
  {skip:!dir},async()=>{
    const seen=new Set();
    for await(const row of webMeasures(dir,4)){
      const message=JSON.stringify(row);
      seen.add(row.side+' '+row.kind);
      ok(row.faces>0,message);
      equal(row.narrow+row.large+row.reversed,0,message);
      equal(row.distorted,0,message);
      ok(row.signed>0&&row.shortest>=.5&&row.longest<=2,message);
      ok(row.offset<=(row.kind==='palm'?1.50001:2.00001),message);
    }
    equal(seen.size,6);
  });
