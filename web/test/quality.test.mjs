import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {LinearFilter, LinearMipmapLinearFilter, NearestFilter} from 'three';
import {
  buildSceneV2, buildSceneV2WithAssets, mountSceneV2, mountSceneV2WithAssets,
} from '@this-rs/3d/scene-v2';

const scene = {
  version:'2',
  textures:[{id:'checks',kind:'procedural',procedural:{type:'checker'}}],
  materials:[
    {id:'glass',transmission:1,thickness:2.06,ior:2.11,roughness:.03},
    {id:'surface',baseColorTexture:'checks'},
  ],
  nodes:[
    {id:'lens',primitive:{kind:'sphere',radius:1.03},position:[.09,1.03,0],material:'glass'},
    {id:'tube',primitive:{kind:'cylinder',radius:.3,height:2},castsShadow:true},
    {id:'pointer',primitive:{kind:'arrow'}},
    {id:'floor',primitive:{kind:'plane',width:16,depth:16},material:'surface',receivesShadow:true},
  ],
  lights:[{kind:'directional',direction:[3,-5,-3],castsShadow:true,shadowExtent:5}],
};
const high={quality:'high'};

test('high quality refines curved geometry with the same optics and dimensions', t => {
  const source=structuredClone(scene);
  for(const options of [undefined,{quality:'standard'},high]){
    const view=buildSceneV2(source,options);
    t.after(()=>view.dispose());
    const refined=options===high;
    const lens=view.objects.get('lens'), cylinder=view.objects.get('tube');
    const sphere=lens.geometry.parameters;
    equal(sphere.radius,1.03);
    deepEqual(lens.position.toArray(),[.09,1.03,0]);
    equal(lens.material.ior,2.11);
    equal(lens.material.thickness,2.06);
    equal(lens.material.transmission,1);
    equal(sphere.widthSegments,refined?128:24);
    equal(sphere.heightSegments,refined?80:16);
    equal(cylinder.geometry.parameters.radialSegments,refined?96:24);
    equal(cylinder.geometry.parameters.radiusTop,.3);
    equal(cylinder.geometry.parameters.height,2);
    equal(view.objects.get('pointer').geometry.parameters.segments,refined?48:16);

    const light=view.scene.getObjectByProperty('isDirectionalLight',true);
    equal(light.castShadow,true);
    equal(cylinder.castShadow,true);
    const floor=view.objects.get('floor');
    equal(floor.receiveShadow,true);
    deepEqual(light.shadow.mapSize.toArray(),refined?[2048,2048]:[1024,1024]);
    equal(light.shadow.normalBias,refined?10/2048:.018);
    const map=floor.material.map;
    equal(map.generateMipmaps,refined);
    equal(map.minFilter,refined?LinearMipmapLinearFilter:NearestFilter);
    equal(map.magFilter,refined?LinearFilter:NearestFilter);
    equal(map.anisotropy,refined?4:1);
  }
  deepEqual(source,scene);
});

test('high-quality buffers are charged to the assembled footprint', async t=>{
  const standard=await buildSceneV2WithAssets(scene);
  const enhanced=await buildSceneV2WithAssets(scene,high);
  t.after(()=>{standard.dispose();enhanced.dispose()});
  const {geometryBufferBytes}=standard.footprint;
  ok(enhanced.footprint.geometryBufferBytes>geometryBufferBytes);
  await rejects(buildSceneV2WithAssets(scene,{...high,limits:{geometryBufferBytes}}),/geometryBufferBytes/);
});

test('unknown quality options fail before WebGL allocation',async()=>{
  for(const quality of ['ultra',false,null,1]){
    throws(()=>buildSceneV2(scene,{quality}),/quality/);
    throws(()=>mountSceneV2(null,scene,{quality}),/quality/);
    await rejects(buildSceneV2WithAssets(scene,{quality}),/quality/);
    await rejects(mountSceneV2WithAssets(null,scene,{quality}),/quality/);
  }
});
