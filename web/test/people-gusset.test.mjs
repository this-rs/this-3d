import {test} from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Mesh,MeshStandardMaterial,
  Skeleton,SkinnedMesh,Uint8BufferAttribute,Vector3} from 'three';
import {bindGussets,splitRims} from '../presentation/people-gusset.js';
import {bindElbows} from '../presentation/people-elbow.js';

function cloth(n){
  const g=new BufferGeometry(),pos=[],indices=[],skin=[];
  for(let i=0;i<2;i++){
    const first=pos.length/3;
    for(let k=0;k<=n;k++){
      pos.push(.01*k,0,0,.01*k,i?.01:-.01,0);
      if(k){
        const a=first+2*(k-1);
        indices.push(...(i?[a+2,a,a+3,a,a+1,a+3]:[a,a+2,a+3,a+3,a+1,a]));
      }
      skin.push(i,0,0,0,i,0,0,0);
    }
  }
  g.setAttribute('position',new Float32BufferAttribute(pos,3));
  g.setAttribute('skinIndex',new Uint8BufferAttribute(skin,4));
  g.setAttribute('skinWeight',new Uint8BufferAttribute(Array(pos.length/3).fill([255,0,0,0]).flat(),4,true));
  g.setAttribute('uv',new Float32BufferAttribute(new Float32Array(pos.length*2/3),2));
  g.setIndex(indices);
  g.morphAttributes.position=Array(4).fill(g.attributes.position);
  return new Mesh(g,new MeshStandardMaterial());
}

test('gussets follow both animated rims but leave open hems and merged UV seams alone',()=>{
  for(const n of [2,13,22]){
    const mesh=cloth(n),g=mesh.geometry;
    const paths=splitRims(g);
    equal(paths.length,1);
    equal(paths[0].left.length,n+1);
    const initial=g.index.array.slice();
    const fit=bindGussets(mesh);
    const offset=new Float32Array(g.attributes.position.array.length);
    for(let i=0;i<=n;i++)offset[3*(2*(n+1)+2*i)+2]=.04*Math.sin(i*Math.PI/n);
    fit.update(g.attributes.position.array,offset);
    const insert=mesh.children[0].geometry;
    ok(insert.attributes.normal.array.every(Number.isFinite));
    const nodes=new Set();
    for(let i=0;i<insert.attributes.position.count;i++)
      nodes.add(new Vector3().fromBufferAttribute(insert.attributes.position,i).toArray().join(','));
    for(const id of paths[0].left.concat(paths[0].right)){
      const p=new Vector3().fromBufferAttribute(g.attributes.position,id);
      p.z+=offset[3*id+2];
      ok(nodes.has(p.toArray().join(',')));
    }
    fit.dispose();
    equal(mesh.children.length,0);
    deepEqual(g.index.array,initial);
    g.attributes.skinIndex.array.fill(0);
    equal(bindGussets(mesh),undefined);
  }
});

test('a broad sleeve has continuous angular attachment across the skin support radius',()=>{
  const rig=['LeftArm','LeftForeArm','LeftHand'].map(name=>{const b=new Bone();b.name=name;return b;});
  const [arm,forearm,hand]=rig;
  arm.add(forearm);forearm.add(hand);
  forearm.position.y=hand.position.y=-.25;
  arm.updateMatrixWorld(true);
  const g=new BufferGeometry(),m=new SkinnedMesh(g);
  m.material.name='sweater';
  g.setAttribute('position',new Float32BufferAttribute([0,-.175,.12,0,-.175,.125],3));
  g.setAttribute('skinIndex',new Uint8BufferAttribute([0,1,0,0,0,1,0,0],4));
  g.setAttribute('skinWeight',new Uint8BufferAttribute([255,0,0,0,255,0,0,0],4,true));
  m.bind(new Skeleton(rig));
  const release=bindElbows([m],[{arm,forearm,hand,side:1}]);
  forearm.rotation.x=-2.2;
  arm.updateMatrixWorld(true);
  const edge=m.getVertexPosition(0,new Vector3()).distanceTo(m.getVertexPosition(1,new Vector3()));
  ok(Math.abs(edge-.005)<.0001);
  release();
});
