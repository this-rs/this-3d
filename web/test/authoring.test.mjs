import test from 'node:test';
import {equal, ok, throws} from 'node:assert/strict';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
const nodes=['box','sphere','cylinder','plane','arrow'].map(kind=>({id:kind,primitive:{kind},label:kind}));
test('all supported primitives have geometry and need no mesh data',()=>{
  const b=buildSceneV2({version:'2',nodes});
  for(const {id} of nodes)ok(b.objects.get(id).geometry.attributes.position.count>=3);
  b.dispose();
});
test('directional shadow setup is explicit and bounded',()=>{
  const b=buildSceneV2({version:'2',nodes:[{...nodes[0],castsShadow:true},{...nodes[3],receivesShadow:true}],lights:[
    {kind:'directional',direction:[-1,-1,0],castsShadow:true,shadowExtent:12},
  ]});
  equal(b.objects.get('box').castShadow,true);equal(b.objects.get('plane').receiveShadow,true);
  const light=b.scene.children.at(-1).children.find(x=>x.isDirectionalLight);
  equal(light.castShadow,true);equal(light.shadow.camera.right,12);
  b.dispose();
  throws(()=>validateSceneV2({version:'2',nodes,lights:[{kind:'point',castsShadow:true}]}),/shadow/);
});
test('invalid primitives and overlong labels are rejected',()=>{
  throws(()=>validateSceneV2({version:'2',nodes:[{id:'one',primitive:{kind:'sphere',radius:-1}}]}),/radius/);
  throws(()=>validateSceneV2({version:'2',nodes:[{...nodes[0],label:'a'.repeat(121)}]}),/label/);
});

test('auto-frame covers distant geometry in portrait and landscape',async()=>{
  const {frameScene}=await import('../src/camera.js');
  const {Vector3}=await import('three');
  for(const aspect of [.4,2])for(const kind of ['perspective','orthographic']){
    const b=buildSceneV2({version:'2',camera:{kind},nodes:[
      {id:'far',position:[70,8,-20],primitive:{kind:'box',width:10,height:7,depth:5}},
      {id:'other',position:[90,11,-20],primitive:{kind:'sphere',radius:2}},
    ]});
    ok(frameScene(b.scene,b.camera,b.target,aspect));
    for(const m of b.objects.values()){
      const p=m.geometry.attributes.position;
      for(let i=0;i<p.count;i++){
        const ndc=new Vector3().fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld).project(b.camera);
        ok(Math.max(Math.abs(ndc.x),Math.abs(ndc.y),Math.abs(ndc.z))<=1);
      }
    }
    b.dispose();
  }
});

test('authored kinematic rotation is present in the authoritative world pose',async t=>{
  const {createWorld}=await import('@this-rs/3d/world');
  const {readFile}=await import('node:fs/promises');
  const doc=JSON.parse(await readFile(new URL('../examples/world/world.json',import.meta.url)));
  const world=await createWorld(doc);t.after(()=>world.dispose());
  const marker=world.pose('marker');
  ok(Math.abs(marker.rotation[2]+Math.SQRT1_2)<1e-6);
  for(let i=0;i<60;i++)world.step();
  ok(world.pose('marker').position[0]>marker.position[0]);
  ok(Math.abs(world.pose('marker').rotation[2]+Math.SQRT1_2)<1e-6);
});

test('auto-frame includes the placed instances, not their unplaced prototype',async t=>{
  const {frameScene}=await import('../src/camera.js');
  const {Matrix4,Vector3}=await import('three');
  for(const aspect of [.4,2])for(const kind of ['perspective','orthographic']){
    const b=buildSceneV2({version:'2',camera:{kind},nodes:[
      {id:'parent',primitive:{kind:'box'},position:[-20,2,10],rotation:[9,17,4]},
      {id:'placed',parent:'parent',position:[14,8,-20],rotation:[5,33,12],primitive:{kind:'box'},
        instances:[{position:[70,8,-20],rotation:[15,30,8],scale:[6,2,1]},{position:[100,12,8]}]},
    ]});
    t.after(()=>b.dispose());
    ok(frameScene(b.scene,b.camera,b.target,aspect));
    const mesh=b.objects.get('placed');
    const p=mesh.geometry.attributes.position;
    const instance=new Matrix4();
    for(let row=0;row<mesh.count;row++){
      mesh.getMatrixAt(row,instance);
      for(let i=0;i<p.count;i++){
        const ndc=new Vector3().fromBufferAttribute(p,i).applyMatrix4(instance)
          .applyMatrix4(mesh.matrixWorld).project(b.camera);
        ok(Math.max(Math.abs(ndc.x),Math.abs(ndc.y),Math.abs(ndc.z))<=1,
          `instance ${row} vertex ${i} outside ${kind} frame at aspect ${aspect}: ${ndc.toArray()}`);
      }
    }
  }
});

test('an empty instance set does not reframe the camera',async t=>{
  const {frameScene}=await import('../src/camera.js');
  const b=buildSceneV2({version:'2',nodes:[
    {id:'empty',primitive:{kind:'box'},position:[100,0,20],instances:[]},
  ]});
  t.after(()=>b.dispose());
  const before=b.camera.position.toArray();
  equal(frameScene(b.scene,b.camera,b.target,1),false);
  ok(b.camera.position.toArray().every((value,i)=>value===before[i]));
});
