import {deepEqual,equal} from 'node:assert/strict';
import test from 'node:test';
import {Bone,BufferGeometry,Group,Mesh,MeshStandardMaterial,Skeleton,SkinnedMesh,Texture} from 'three';
import {disposeAssetRoots} from '../src/asset-scene-resources.js';

test('disposing owned GLB roots releases shared graph resources and bitmap aliases once',()=>{
  let bitmapClosures=0;
  const image={close(){bitmapClosures++;}};
  const map=new Texture(image),normalMap=map.clone();
  equal(normalMap.image,image);
  const material=new MeshStandardMaterial({map,normalMap}),geometry=new BufferGeometry();
  const bone=new Bone(),skeleton=new Skeleton([bone]);
  const rig=new SkinnedMesh(geometry,material);
  rig.add(bone);rig.bind(skeleton);skeleton.computeBoneTexture();
  const sibling=new Mesh(geometry,material);
  const root=new Group();root.add(rig,sibling);
  const events={};
  for(const [name,resource] of Object.entries({geometry,material,map,normalMap,bones:skeleton.boneTexture})){
    resource.addEventListener('dispose',()=>events[name]=(events[name]??0)+1);
  }
  disposeAssetRoots([root,sibling]);
  deepEqual(events,{geometry:1,bones:1,material:1,map:1,normalMap:1});
  equal(bitmapClosures,1);
});
