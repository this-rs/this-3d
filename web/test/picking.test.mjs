import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {BoxGeometry,Group,InstancedMesh,Matrix4,Mesh,MeshBasicMaterial,OrthographicCamera,PerspectiveCamera} from 'three';
import {createScenePickRegistry,instanceScenery,pickSceneObject} from '../src/three.js';
import {buildSceneV2} from '../src/scene-v2.js';

const rect={left:100,top:25,width:440,height:200};
const pointer={clientX:320,clientY:125,rect};
const box=()=>new Mesh(new BoxGeometry(),new MeshBasicMaterial());
const frontCamera=()=>{const c=new OrthographicCamera(-2,2,1,-1,.1,10);c.position.z=5;return c;};

test('a reusable scene exposes stable IDs through an offset CSS viewport',()=>{
  const view=buildSceneV2({version:'2',camera:{kind:'orthographic',position:[0,0,5],target:[0,0,0]},
    nodes:[{id:'pump',primitive:{kind:'box'}}]});
  try{
    const hit=pickSceneObject(view.camera,view.objects,pointer);
    equal(hit.id,'pump');
    deepEqual(hit.point,[0,0,.5]);
    ok(Math.abs(hit.distance-4.5)<1e-10);
    equal(pickSceneObject(view.camera,view.objects,{...pointer,clientX:99}),null);
    equal(pickSceneObject(view.camera,view.objects,{...pointer,clientX:529}),null);
  }finally{view.dispose();}
});

test('child geometry returns the deepest registered ID, including unregistered descendants',()=>{
  const a=new Group(),b=new Group(),mesh=box();
  a.add(b);b.add(mesh);a.position.z=1;
  const camera=frontCamera(),objects=new Map([['machine',a],['handle',b]]);
  equal(pickSceneObject(camera,objects,pointer).id,'handle');
  objects.delete('handle');
  equal(pickSceneObject(camera,objects,pointer).id,'machine');
  a.position.x=9;
  equal(pickSceneObject(camera,objects,pointer),null);
});

test('nearest selection respects ancestor visibility, camera layers and hidden materials',()=>{
  const holder=new Group(),front=box(),back=box(),c=frontCamera();
  front.position.z=1;holder.add(front);
  const objects=new Map([['back',back],['front',front]]);
  equal(pickSceneObject(c,objects,pointer).id,'front');
  holder.visible=false;equal(pickSceneObject(c,objects,pointer).id,'back');
  holder.visible=true;front.layers.set(3);equal(pickSceneObject(c,objects,pointer).id,'back');
  c.layers.enable(3);equal(pickSceneObject(c,objects,pointer).id,'front');
  front.material.visible=false;equal(pickSceneObject(c,objects,pointer).id,'back');
  front.material.visible=true;front.material.transparent=true;front.material.opacity=0;
  equal(pickSceneObject(c,objects,pointer).id,'back');
});

test('perspective picking excludes intersections outside camera clip planes',()=>{
  const c=new PerspectiveCamera(50,1,1,7);c.position.z=5;
  const tooNear=box(),inside=box(),tooFar=box();
  tooNear.position.z=4.8;tooFar.position.z=-4;
  const objects=new Map([['near',tooNear],['inside',inside],['far',tooFar]]);
  equal(pickSceneObject(c,objects,pointer).id,'inside');
  objects.delete('inside');equal(pickSceneObject(c,objects,pointer),null);
});

test('an instance hit keeps the batch ID, including instance zero',()=>{
  const c=frontCamera(),mesh=new InstancedMesh(new BoxGeometry(),new MeshBasicMaterial(),2);
  mesh.setMatrixAt(0,new Matrix4());mesh.setMatrixAt(1,new Matrix4().makeTranslation(1.25,0,0));
  const objects=new Map([['pumps',mesh]]);
  const first=pickSceneObject(c,objects,pointer);
  equal(first.id,'pumps');equal(first.instanceId,0);ok(first.distance>0);
  equal(pickSceneObject(c,objects,{...pointer,clientX:457.5}).instanceId,1);
});

test('malformed viewport and duplicate object identity are rejected',()=>{
  const c=frontCamera(),mesh=box();
  throws(()=>pickSceneObject(c,new Map(),{...pointer,rect:{...rect,width:0}}),/viewport/);
  throws(()=>pickSceneObject(c,new Map([['one',mesh],['two',mesh]]),pointer),/unique/);
});

test('registry transfers ID by instance slot and suppresses detached batches immediately',()=>{
  const scene=new Group(),sector=new Group(),outside=new Group(),registry=createScenePickRegistry(scene);
  scene.add(sector);
  const geometry=new BoxGeometry(.7,.7,.7),material=new MeshBasicMaterial();
  const camera=new OrthographicCamera(-3,3,2,-2,.1,20);camera.position.z=8;
  const mesh=x=>{const m=new Mesh(geometry,material);m.position.x=x;sector.add(m);return m;};
  const pick=x=>pickSceneObject(camera,registry,{clientX:300+x*100,clientY:200,rect:{left:0,top:0,width:600,height:400}});
  const a=mesh(.6),b=mesh(1.8);
  const releaseA=registry.register('amber',a),releaseB=registry.register('blue',b);
  throws(()=>registry.register('amber',b),/already registered/);
  throws(()=>registry.register('outside',outside),/attached/);
  throws(()=>instanceScenery(outside,[],24,{pickRegistry:registry}),/registry scene/);
  const [batch]=instanceScenery(sector,[b,a],24,{pickRegistry:registry});
  equal(pick(.6).id,'amber');equal(pick(.6).instanceId,1);
  equal(pick(1.8).id,'blue');equal(pick(1.8).instanceId,0);
  scene.remove(sector);
  equal(pick(.6),null);
  scene.add(sector);equal(pick(.6).id,'amber');
  equal(releaseA(),true);equal(pick(.6),null);
  equal(pick(1.8).id,'blue');
  const replacement=mesh(.6), releaseReplacement=registry.register('amber',replacement);
  equal(releaseA(),false);equal(pick(.6).id,'amber');
  releaseReplacement();releaseB();equal(pick(1.8),null);
  batch.dispose();geometry.dispose();material.dispose();
});

test('registry skips an unregistered instance or falls back to its explicitly registered ancestor',()=>{
  const scene=new Group(),sector=new Group(),registry=createScenePickRegistry(scene);
  scene.add(sector);
  const geometry=new BoxGeometry(.7,.7,.7),material=new MeshBasicMaterial();
  const camera=new OrthographicCamera(-3,3,2,-2,.1,20);camera.position.z=8;
  const a=new Mesh(geometry,material),b=new Mesh(geometry,material);
  a.position.x=.6;b.position.x=1.8;sector.add(a,b);
  const pick=x=>pickSceneObject(camera,registry,{clientX:300+x*100,clientY:200,rect:{left:0,top:0,width:600,height:400}});
  const releaseLeaf=registry.register('leaf',b);
  const [batch]=instanceScenery(sector,[a,b],24,{pickRegistry:registry});
  equal(pick(.6),null);
  const releaseSector=registry.register('sector',sector);
  equal(pick(.6).id,'sector');equal(pick(1.8).id,'leaf');
  releaseLeaf();equal(pick(1.8).id,'sector');
  releaseSector();equal(pick(.6),null);
  batch.dispose();geometry.dispose();material.dispose();
});
