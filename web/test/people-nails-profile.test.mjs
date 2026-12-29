import {test} from 'node:test';
import {ok,equal,deepEqual,notDeepEqual} from 'node:assert/strict';
import {Bone,BufferAttribute,Group,MeshStandardMaterial,Skeleton,SkinnedMesh,SphereGeometry,Vector3} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {createNails} from '../presentation/people-nails.js';

// A bilateral fixture exercises both the fitting and live response without
// a catalogue export. Rotate an elliptical distal pad around its long axis.
function hands(t,profile,radius=.007,angle=.18){
  const root=new Group(),bones=[new Bone()],pads=[];
  root.add(bones[0]);
  for(const [side,sign] of [['Left',1],['Right',-1]]){
    const base=new Bone(),tip=new Bone();
    base.name=side+'HandIndex2';tip.name=side+'HandIndex3';
    base.position.x=sign*.04;tip.position.y=-.018;
    bones[0].add(base);base.add(tip);bones.push(base,tip);
    const g=new SphereGeometry(1,20,20);
    g.scale(.0059,.017,radius).rotateY(sign*angle).translate(sign*.04,-.025,0);
    const n=g.attributes.position.count;
    const j=new Uint8Array(n*4),w=new Uint8Array(n*4);
    for(let i=0;i<n;i++){j[i*4]=bones.length-1;w[i*4]=255;}
    g.setAttribute('skinIndex',new BufferAttribute(j,4));
    g.setAttribute('skinWeight',new BufferAttribute(w,4,true));
    g.setAttribute('digitChart',new BufferAttribute(new Float32Array(n*3),3));
    pads.push(g);
  }
  const material=new MeshStandardMaterial({name:'body'});
  const body=new SkinnedMesh(mergeGeometries(pads),material);
  root.add(body);root.updateMatrixWorld(true);
  body.bind(new Skeleton(bones));
  const result=createNails(root,profile);
  equal(result.plates.length,2);
  result.update(null,0);
  t.after(()=>{
    result.dispose();
    equal(body.geometry.attributes.nailSource,undefined);
    equal(body.material.userData.nailLayer,undefined);
    body.geometry.dispose();body.material.dispose();body.skeleton.dispose();
    for(const g of pads)g.dispose();
  });
  return result;
}

test('the plate follows the real dorsal section and the stable individual profile',t=>{
  const profile={age:37,seed:1702,skin:.38,fatMm:8,muscle:.92,blood:1.04};
  const a=hands(t,profile),b=hands(t,{...profile});
  const other=hands(t,{...profile,seed:8755});
  const broad=hands(t,profile,.009),rotated=hands(t,profile,.007,-.18);
  const coords=n=>n.mesh.geometry.attributes.position.array;
  deepEqual(coords(a),coords(b));
  notDeepEqual(coords(a),coords(other));
  notDeepEqual(a.plates[0].traits,a.plates[1].traits);
  for(const [i,plate] of a.plates.entries()){
    ok(broad.plates[i].widthM>plate.widthM*1.14);
    ok(rotated.plates[i].up.angleTo(plate.up)>.03);
    ok(plate.grid.every(h=>h.clearance>.000049&&h.clearance<.002));
    const {position:p}=a.mesh.geometry.attributes;
    const at=i=>new Vector3().fromBufferAttribute(p,plate.start+i);
    const normal=at(103).sub(at(91)).cross(at(188).sub(at(6))).normalize();
    for(let y=0;y<14;y++)for(let x=0;x<12;x++){
      const k=y*13+x;
      for(const [l,m,n] of [[k,k+1,k+13],[k+13,k+1,k+14]]){
        ok(at(m).sub(at(l)).cross(at(n).sub(at(l))).dot(normal)>0);
      }
    }
  }
});

test('bed colour responds only to the loaded side, holds on pause and recovers after release',t=>{
  const nails=hands(t);
  const [left,right]=nails.plates;
  const {bedResponse,position}=nails.mesh.geometry.attributes;
  const initial=position.array.slice();
  const grip=[{grip:.85},{grip:0}];
  nails.update(null,.08,grip);
  const engaged=left.pressure;
  ok(engaged>.1&&engaged<.8);
  equal(bedResponse.getX(left.start),Math.fround(engaged));
  equal(bedResponse.getX(right.start),0);
  nails.update(null,.08,grip);
  equal(left.pressure,engaged);
  nails.update(null,.16,[{grip:0},{grip:0}]);
  ok(left.pressure>0&&left.pressure<engaged);
  nails.update(null,1,undefined,{side:'right',pinch:1});
  equal(left.pressure,0);
  ok(right.pressure>.2);
  deepEqual(position.array,initial);
});
