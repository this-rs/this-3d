import test from 'node:test';
import {deepEqual,notDeepEqual,equal,throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BoxGeometry,DoubleSide,Object3D,SphereGeometry,Vector3} from 'three';
import {buildSceneV2} from '../src/scene-v2.js';
import {captureOpticsScene} from '../src/optics-three-scene.js';
import {createOpticsRenderer} from '../src/optics.js';

const wasm=await readFile(new URL('../build/optics.wasm',import.meta.url));
const demo=JSON.parse(await readFile(new URL('../examples/optics/scene.json',import.meta.url)));
function build(t,source){
  const built=buildSceneV2(source);
  t.after(()=>built.dispose());
  return built;
}

test('live Three capture matches detached SceneV2 pixels and guides across IOR, motion and history',async t=>{
  const built=build(t,demo), lens=built.objects.get('lens');
  const a=await createOpticsRenderer(wasm), b=await createOpticsRenderer(wasm);
  t.after(()=>{a.dispose();b.dispose()});
  const direct=structuredClone(demo);
  deepEqual(captureOpticsScene(built,demo),demo);
  const refined=buildSceneV2(demo,{quality:'high'});
  t.after(()=>refined.dispose());
  deepEqual(captureOpticsScene(refined,demo),demo);
  const target=direct.nodes.find(n=>n.id==='lens'), glass=direct.materials.find(m=>m.id===target.material);
  let previous;
  for(const [ior,x,historyWeight] of [[glass.ior,target.position[0],0],[2.11,.09,.65],[2.11,.19,.65]]){
    lens.position.x=x;
    lens.material.ior=ior;
    glass.ior=ior;
    target.position[0]=x;
    const captured=captureOpticsScene(built,demo);
    deepEqual(captured,direct);
    const fromThree=a.render(captured,336,224,{historyWeight});
    const fromDocument=b.render(direct,336,224,{historyWeight});
    deepEqual(fromThree,fromDocument);
    deepEqual(a.guides(),b.guides());
    if(previous)notDeepEqual(fromThree,previous);
    previous=fromThree;
  }
  lens.material.transmission=0;
  const opaque=captureOpticsScene(built,demo).materials.find(m=>m.id===glass.id);
  equal(opaque.transmission,0);
  equal(opaque.attenuationColor,undefined);
  equal(opaque.attenuationDistance,undefined);
  equal(opaque.thickness,undefined);
  equal(demo.materials.find(m=>m.id===glass.id).transmission,1);
});

test('capture honours live camera orientation, lighting, primitive dimensions and shadow flags',async t=>{
  const source={version:'2',nodes:[
    {id:'sample',primitive:{kind:'cylinder',height:2},rotation:[.0001,36,90],scale:1.5},
    {id:'hidden',primitive:{kind:'box'},quaternion:[0,0,0,.99999]},
  ],lights:[
    {kind:'point',intensity:3,position:[1,1,1]},
    {kind:'directional',direction:[0,-2,-1]},
  ]};
  const built=build(t,source),o=built.objects.get('sample'),c=built.camera;
  const initial=captureOpticsScene(built,source);
  deepEqual(initial,source);
  const [point,sun]=built.scene.children.find(group=>group.isGroup).children;
  point.position.set(1,2,3);
  point.color.setRGB(.3,.4,.5);
  point.intensity=2;
  point.distance=5;
  point.decay=3;
  sun.castShadow=true;
  sun.target.position.set(1,1,2);
  sun.position.set(-1,4,0);
  c.position.set(2,1,4);
  c.fov=30;
  c.near=.2;
  c.far=25;
  c.lookAt(0,0,0);
  c.rotateZ(.03);
  o.scale.set(1,2,3);
  o.position.set(.1,.2,.3);
  o.rotateX(.5);
  o.castShadow=true;
  o.receiveShadow=true;
  o.geometry=new BoxGeometry(1,2,3);
  t.after(()=>o.geometry.dispose());
  o.material.color.setRGB(.25,.5,.75);
  o.material.side=DoubleSide;
  built.objects.get('hidden').visible=false;
  const shot=captureOpticsScene(built,source);
  const node=shot.nodes[0];
  deepEqual(shot.lights[0],{kind:'point',color:[.3,.4,.5],intensity:2,position:[1,2,3],distance:5,decay:3});
  deepEqual(shot.lights[1].direction,[2,-3,2]);
  equal(shot.lights[1].castsShadow,true);
  deepEqual(shot.camera.position,[2,1,4]);
  deepEqual(shot.camera.up,new Vector3(0,1,0).applyQuaternion(c.quaternion).toArray());
  deepEqual(shot.camera.target,c.position.clone().add(new Vector3(0,0,-1).applyQuaternion(c.quaternion)).toArray());
  equal(shot.camera.fov,30);
  equal(shot.camera.near,.2);
  equal(shot.camera.far,25);
  deepEqual(node.primitive,{kind:'box',width:1,height:2,depth:3});
  deepEqual(node.position,[.1,.2,.3]);
  deepEqual(node.scale,[1,2,3]);
  deepEqual(node.quaternion,o.quaternion.toArray());
  equal(node.rotation,undefined);
  equal(node.castsShadow,true);
  equal(node.receivesShadow,true);
  equal(shot.nodes[1].visible,false);
  equal(shot.materials[0].doubleSided,true);
  deepEqual(shot.materials[0].baseColor,[.25,.5,.75]);
  deepEqual(initial,source);
  const view=await createOpticsRenderer(wasm);
  t.after(()=>view.dispose());
  notDeepEqual(view.render(shot,80,40),view.render(source,80,40));
});

test('capture retains exact authored attenuation and splits distinct live materials',t=>{
  const source={version:'2',materials:[
    {id:'glass',baseColor:'123',transmission:1,thickness:2,attenuationDistance:4,attenuationColor:[0,1e-12,.3]},
  ],nodes:[
    {id:'a',primitive:{kind:'sphere'},material:'glass'},
    {id:'b',primitive:{kind:'box'},material:'glass'},
  ]};
  const built=build(t,source), b=built.objects.get('b');
  deepEqual(captureOpticsScene(built,source),source);
  b.material=b.material.clone();
  b.material.ior=1.7;
  b.material.attenuationDistance=5;
  b.material.attenuationColor.b=.7;
  b.material.color.set('#aa75dd');
  t.after(()=>b.material.dispose());
  const shot=captureOpticsScene(built,source);
  equal(shot.materials.length,2);
  equal(shot.nodes[0].material,'glass');
  equal(shot.nodes[1].material,shot.materials[1].id);
  equal(shot.materials[1].ior,1.7);
  equal(shot.materials[1].attenuationDistance,5);
  deepEqual(shot.materials[1].attenuationColor,[0,1e-12,.7]);
  equal(shot.materials[1].baseColor,'#aa75dd');
  deepEqual(shot.materials[0],source.materials[0]);
});

test('capture refuses unsupported effects, custom geometry buffers, stale topology and disposed scenes',t=>{
  const source={version:'2',nodes:[{id:'ball',primitive:{kind:'sphere'}}]};
  for(const edit of [
    (b,o)=>o.geometry.translate(1,0,0),
    (b,o)=>o.geometry.attributes.position.setXYZ(0,1,2,3),
    (b,o)=>o.geometry.parameters.radius=2,
    (b,o)=>o.material.clearcoat=1,
    (b,o)=>o.material.transparent=true,
    (b,o)=>o.material.onBeforeCompile=()=>{},
    (b,o)=>o.matrixAutoUpdate=false,
    (b,o)=>o.add(new Object3D()),
    b=>b.camera.zoom=2,
    b=>b.dispose(),
  ]){
    const built=build(t,source);
    edit(built,built.objects.get('ball'));
    throws(()=>captureOpticsScene(built,source),/Optics capture/);
  }
  const built=build(t,source);
  const partial=new SphereGeometry(1,12,16,0,Math.PI);
  built.objects.get('ball').geometry=partial;
  t.after(()=>partial.dispose());
  throws(()=>captureOpticsScene(built,source),/primitive/);
});

test('capture retains an authored XY quad and does not accept a mismatched plane buffer', async t=>{
  const source={version:'2',nodes:[{id:'panel',primitive:{kind:'quad',width:2,height:3},
    rotation:[0,31,28],scale:[1.4,.65,4]}]};
  const panel=build(t,source);
  deepEqual(captureOpticsScene(panel,source),source);
  const renderer=await createOpticsRenderer(wasm);
  t.after(()=>renderer.dispose());
  renderer.render(captureOpticsScene(panel,source),64,48);
  const guides=renderer.guides();
  panel.objects.get('panel').geometry.rotateX(-Math.PI/2);
  throws(()=>captureOpticsScene(panel,source),/modified geometry/);
  const fresh=build(t,source);
  renderer.render(captureOpticsScene(fresh,source),64,48,{reset:true});
  deepEqual(renderer.guides(),guides);
});

test('capture keeps an orthographic camera, its live frustum and zoom',t=>{
  const source={version:'2',camera:{kind:'orthographic',position:[0,0,8],target:[0,0,0],left:-4,right:2,zoom:2},
    nodes:[{id:'ball',primitive:{kind:'sphere'}}]};
  const built=build(t,source);
  deepEqual(captureOpticsScene(built,source).camera,source.camera);
  // A resize grows the frustum to the viewport; an orbit wheel changes the zoom.
  Object.assign(built.camera,{bottom:-6,top:6});built.camera.zoom=.5;
  deepEqual(captureOpticsScene(built,source).camera,
    {kind:'orthographic',position:[0,0,8],target:[0,0,0],left:-4,right:2,zoom:.5,bottom:-6,top:6});
  built.camera.zoom=2000;
  throws(()=>captureOpticsScene(built,source),/zoom/);
});
