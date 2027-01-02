import {test} from 'node:test';
import {equal,notEqual,ok,throws} from 'node:assert/strict';
import {
  Bone,BoxGeometry,Group,MeshStandardMaterial,PerspectiveCamera,Skeleton,SkinnedMesh,Vector3,
} from 'three';
import {createFaceSun} from '../presentation/people-sun.js';

function setup(){
  const root=new Group(),head=new Bone(),camera=new PerspectiveCamera(50,1,.05,30);
  const position=new Vector3(2,1.3,-1);
  head.name='Head';
  const face=new SkinnedMesh(new BoxGeometry(),new MeshStandardMaterial({name:'face'}));
  face.morphTargetInfluences=[.25];
  root.add(head,face);
  root.position.copy(position);
  root.updateMatrixWorld();
  face.bind(new Skeleton([head]));
  camera.position.copy(position).add(new Vector3(0,0,1));
  camera.updateMatrixWorld();
  const prior={},renderer={target:prior,calls:0,autoClear:true,autoClearDepth:true,
    getRenderTarget(){return this.target;},
    setRenderTarget(t){this.target=t;},
    render(scene){
      this.calls++;
      notEqual(this.target,prior);
      equal(scene.children.length,1);
      const copy=scene.children[0];
      equal(copy.geometry,face.geometry);
      equal(copy.skeleton,face.skeleton);
      equal(copy.morphTargetInfluences,face.morphTargetInfluences);
      ok(copy.matrix.equals(face.matrixWorld));
    },
  };
  return {root,head,face,prior,renderer,camera,...createFaceSun(root)};
}

test('the first lit surface follows the head, independently of the observer and render target',()=>{
  const {root,head,face,renderer,prior,camera,shade,uniforms,dispose}=setup();
  const sun=new Vector3(.3,1,.1);
  shade(renderer,camera,800,sun,.18);
  equal(uniforms.sourceSlope.value,.18);
  equal(uniforms.faceBlend.value,1);
  equal(renderer.target,prior);
  equal(face.parent,root);
  const first=uniforms.faceProjection.value.clone();
  camera.position.x+=.1;
  camera.updateMatrixWorld();
  shade(renderer,camera,800,sun);
  equal(uniforms.sourceSlope.value,0);
  ok(uniforms.faceProjection.value.equals(first));
  head.position.x+=.08;
  root.updateMatrixWorld();
  shade(renderer,camera,800,sun);
  ok(!uniforms.faceProjection.value.equals(first));
  const map=uniforms.faceDepth.value;
  equal(map.image.width,512);
  equal(renderer.calls,3);
  renderer.render=()=>{throw Error('interrupted');};
  throws(()=>shade(renderer,camera,800,sun),/interrupted/);
  equal(renderer.target,prior);
  equal(uniforms.faceBlend.value,0);
  dispose();
});

test('night and distant cameras cost no extra draw, with continuous weight on approach',()=>{
  const {renderer,camera,shade,uniforms,dispose}=setup();
  const up=new Vector3(0,1,0);
  shade(renderer,camera,800,new Vector3(0,-1,0));
  shade(renderer,camera,100,up);
  equal(renderer.calls,0);
  equal(uniforms.faceDepth.value,null);
  let last=0;
  for(let pixels=200;pixels<=370;pixels+=10){
    shade(renderer,camera,pixels,up);
    const value=uniforms.faceBlend.value;
    ok(value>last&&value-last<.12);
    last=value;
  }
  equal(last,1);
  shade(renderer,camera,800,new Vector3(1,-.01,0));
  equal(uniforms.faceBlend.value,0);
  dispose();
});
