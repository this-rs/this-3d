import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {prepareAssembly} from '../examples/assembly/prepare.mjs';
import {definition,instances,worldSource} from '../examples/assembly/fixture.mjs';

test('same manifest installs two detached name-scoped assemblies in real Three and World',async t=>{
  const original=structuredClone({worldSource,definition,instances});
  const prepared=await prepareAssembly(worldSource,definition,instances);
  deepEqual(await prepareAssembly(worldSource,definition,[...instances].reverse()),prepared);
  deepEqual({worldSource,definition,instances},original);
  const scene=buildSceneV2(prepared.scene);
  const world=await createWorld(prepared);
  t.after(()=>scene.dispose());t.after(()=>world.dispose());
  scene.scene.updateMatrixWorld(true);
  for(const [name,x,color] of [['west',-2,'f49117'],['east',2,'12cd90']]){
    const lamp=scene.objects.get(name+'.lamp');
    equal(lamp.parent,scene.objects.get(name+'.base'));
    deepEqual(lamp.position.toArray(),[0,.72,0]);
    equal(lamp.matrixWorld.elements[12],x);
    equal(lamp.material.color.getHexString(),color);
    deepEqual(world.pose(name+'.base').position,[x,.5,0]);
    equal(world.pose(name+'.lamp'),undefined,'visual child is not an implicit body');
    const hit=world.raycast({origin:[x,.5,-2],direction:[0,0,1],maxDistance:4});
    equal(hit.id,name+'.base');
    ok(Math.abs(hit.distance-1.5)<1e-6);
  }
  scene.objects.get('west.lamp').material.color.set('#aa00aa');
  equal(scene.objects.get('east.lamp').material.color.getHexString(),'12cd90');
  prepared.scene.nodes.find(n=>n.id==='west.base').primitive.width=5;
  equal(prepared.scene.nodes.find(n=>n.id==='east.base').primitive.width,1);
  equal(definition.nodes[0].primitive.width,1);
  equal(world.tick,0);
});

test('bad dependency, override and local references reject without touching the old World',async t=>{
  const document=await prepareAssembly(worldSource,definition,instances);
  const current=await createWorld(document);
  t.after(()=>current.dispose());
  current.step();
  const checkpoint=current.checkpoint(), journal=current.journal();
  const attempts=[
    [(_m,i)=>i[0].assembly.revision=1,/revision mismatch/],
    [(_m,i)=>i[0].assembly.id='missing',/revision mismatch/],
    [(_m,i)=>i[1].name=i[0].name,/duplicate instance/],
    [(_m,i)=>i[0].colors[0].material='foreign',/colour override/],
    [(_m,i)=>i[0].colors[0].roughness=.3,/colour override/],
    [(m)=>m.nodes[1].parent='east.base',/unknown local parent/],
    [(m)=>m.nodes[1].material='world-shared',/unknown local material/],
    [(m)=>m.fixedColliders.push('lamp'),/local root collider/],
    [(m)=>{m.fixedColliders=[];m.nodes[0].parent='lamp';},/node.parent/],
    [(_m,_i,b)=>b.scene.nodes.push({id:'west.base',primitive:{kind:'sphere',radius:.1}}),/duplicate id/],
  ];
  for(const [mutate,expected] of attempts){
    const m=structuredClone(definition),i=structuredClone(instances),b=structuredClone(worldSource);
    mutate(m,i,b);
    const before=structuredClone({m,i,b});
    await rejects(prepareAssembly(b,m,i),expected);
    deepEqual({m,i,b},before);
    deepEqual(current.checkpoint(),checkpoint);
    deepEqual(current.journal(),journal);
  }
});
