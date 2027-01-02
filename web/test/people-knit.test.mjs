import {test} from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createPasserby} from '../presentation/people-scene.js';
import {BufferGeometry,Float32BufferAttribute,Matrix4,PerspectiveCamera,Raycaster,Vector3} from 'three';
import {bindKnit} from '../presentation/people-knit.js';

test('contact normals follow the two panels of a bent cloth without averaging unrelated bones',()=>{
  const geometry=new BufferGeometry();
  const attr=(name,data,width)=>geometry.setAttribute(name,new Float32BufferAttribute(data,width));
  attr('position',[0,0,0,1,0,0,0,1,0,0,0,0,0,1,0,-1,0,0],3);
  attr('skinIndex',new Float32Array(24),4);
  attr('skinWeight',Array(6).fill([1,0,0,0]).flat(),4);
  attr('jointTurn',new Float32Array(18),3);
  geometry.setIndex([0,1,2,3,4,5]);
  geometry.computeVertexNormals();
  const offset=new Float32Array(18),rest=geometry.attributes.position.array.slice();
  offset[17]=.8;
  const n=i=>new Vector3().fromBufferAttribute(geometry.attributes.knitNormal,i);
  for(const copy of [true,false]){
    if(!copy)geometry.attributes.skinIndex.setX(3,1);
    const knit=bindKnit({geometry,material:{name:'sweater'}});
    knit.update(rest,offset);
    ok(n(0).z>.8&&n(3).z>.7);
    if(copy){deepEqual(n(0),n(3));ok(n(0).x>.3);}
    else {equal(n(0).x,0);ok(n(3).x>.6);}
    knit.update(rest,new Float32Array(18));
    equal(n(0).z,1);
    knit.dispose();
    equal(geometry.hasAttribute('knitNormal'),false);
  }
  deepEqual(rest,geometry.attributes.position.array);
  geometry.dispose();
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
const waist=dir&&existsSync(join(dir,'extra/age/scene.glb'));
test('flexing both elbows exposes the sweater flanks over the waistband and skin',
  {skip:!waist},async t=>{
    const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,old));
    const read=file=>readFileSync(join(dir,file));
    const bytes=read('extra/age/scene.glb');
    const anatomy={wasm:new WebAssembly.Module(read('people-live.wasm')),data:read('extra/age/scene.anatomy.bin')};
    const actor=await createPasserby(bytes,createHash('sha256').update(bytes).digest('hex'),{anatomy});
    t.after(()=>actor.dispose());
    const camera=new PerspectiveCamera(16,1,.03,30);
    camera.position.set(1.5,1.1,.7);
    actor.update(camera,1152,.1,undefined,false,{elbow:1});
    actor.group.updateMatrixWorld(true);
    const layers=[];
    actor.group.traverse(o=>{
      if(['body','trousers','sweater'].includes(o.material?.name))layers.push(o);
    });
    // Six probes on each flank of the older reference model, across the
    // fold left in the knit by the resting forearm. No sleeve in view.
    for(const side of [-1,1])for(const y of [.84,.87,.915])for(const z of [-.055,-.04]){
      const ray=new Raycaster(new Vector3(side*.4,y,z),new Vector3(-side,0,0),0,.4);
      const hits=ray.intersectObjects(layers,false);
      equal(hits[0]?.object.material.name,'sweater');
      const inner=hits.find(h=>h.object.material.name!=='sweater');
      ok(inner&&inner.distance-hits[0].distance>.001);
    }
  });

test('knit shadows follow an arm sweep but are invariant under whole-actor motion',()=>{
  const geometry=new BufferGeometry();
  const attr=(name,data,width)=>geometry.setAttribute(name,new Float32BufferAttribute(data,width));
  attr('position',[.16,.94,0,.16,.95,0,.16,.94,.01],3);
  attr('skinIndex',new Float32Array(12),4);
  attr('skinWeight',Array(3).fill([1,0,0,0]).flat(),4);
  attr('jointTurn',new Float32Array(9),3);
  geometry.setIndex([0,1,2]);
  geometry.computeVertexNormals();
  const bones=['Spine','LeftArm','LeftForeArm','LeftHand'].map(name=>({name}));
  const skeleton={bones,boneInverses:[0,1.30,1,.70].map(y=>new Matrix4().makeTranslation(-.21,-y,0))};
  const knit=bindKnit({geometry,skeleton,material:{name:'sweater',defines:{PEOPLE_ARM_AO:1}}});
  const matrices=bones.map(()=>new Matrix4().elements);
  const position=geometry.attributes.position.array.slice(),shift=new Float32Array(9);
  const read=()=>geometry.attributes.knitOpen.getX(0);
  knit.update(position,shift,matrices);
  equal(read(),0);
  const change=new Matrix4().makeRotationY(.5).setPosition(5,2,-1);
  for(const i of matrices.keys())matrices[i]=change.elements.slice();
  for(let i=0;i<3;i++)new Vector3().fromArray(position,3*i).applyMatrix4(change).toArray(position,3*i);
  knit.update(position,shift,matrices);
  equal(read(),0);
  for(let i=1;i<4;i++)matrices[i][14]+=.09;
  knit.update(position,shift,matrices);
  ok(read()>.99);
  for(let i=1;i<4;i++)matrices[i][14]-=.09;
  knit.update(position,shift,matrices);
  equal(read(),0);
  knit.dispose();
  equal(geometry.hasAttribute('knitOpen'),false);
  geometry.dispose();
});
