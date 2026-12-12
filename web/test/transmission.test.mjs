import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {Color} from 'three';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {buildSceneV2} from '@this-rs/3d/scene-v2';

const scene = material => ({
  version:'2',
  materials:[{id:'glass', ...material}],
  nodes:[{id:'lens',primitive:{kind:'sphere',radius:.8},material:'glass'}],
});
const glass = {
  transmission:1, thickness:1.6, ior:1.52, roughness:.03,
  attenuationColor:'#a5e5ff', attenuationDistance:4,
};

test('a volume uses physical transmission and Beer attenuation on both primitive and inline mesh', t => {
  const doc = scene(glass);
  doc.nodes.push({id:'pane',mesh:{positions:[0,0,0, 1,0,0, 0,1,0],indices:[0,1,2],material:'glass'}});
  const view = buildSceneV2(doc);
  t.after(() => view.dispose());
  const m = view.objects.get('lens').material;
  equal(m,view.objects.get('pane').material);
  equal(m.isMeshPhysicalMaterial,true);
  equal(m.transmission,1);
  equal(m.ior,1.52);
  equal(m.thickness,1.6);
  equal(m.roughness,.03);
  equal(m.opacity,1);
  equal(m.transparent,false);
  equal(m.metalness,0);
  equal(m.attenuationDistance,4);
  deepEqual(m.attenuationColor.toArray(),new Color(0xa5e5ff).toArray());
});

test('linear attenuation channels survive authoring, with a finite shader logarithm at zero', t => {
  const rgb = [0,.5,1];
  const view = buildSceneV2(scene({...glass,attenuationColor:rgb}));
  t.after(() => view.dispose());
  const m = view.objects.get('lens').material;
  deepEqual(rgb,[0,.5,1]);
  rgb.fill(.7);
  deepEqual(m.attenuationColor.toArray(),[1e-8,.5,1]);
  ok(m.attenuationColor.toArray().every(c => Number.isFinite(Math.log(c))));
});

test('thin transmission is opt-in and does not change legacy IOR or alpha materials', t => {
  for (const [material,transmission,transparent] of [
    [{transmission:.25},.25,false],
    [{transmission:1,thickness:0},1,false],
    [{ior:1.33},0,false],
    [{opacity:.4,ior:1.4,metallic:.25,alphaCutoff:.1},0,true],
    [{transmission:0,opacity:.35},0,true],
  ]) {
    const view = buildSceneV2(scene(material));
    t.after(() => view.dispose());
    const m = view.objects.get('lens').material;
    equal(m.transmission,transmission);
    equal(m.transparent,transparent);
    equal(m.thickness,0);
    equal(m.attenuationDistance,Infinity);
    equal(m.ior,material.ior??1.5);
    equal(m.opacity,material.opacity??1);
  }
});

test('reject inconsistent or malformed volume parameters before renderer allocation', () => {
  for (const overrides of [
    {transmission:0},{transmission:-.01},{transmission:1.01},{transmission:NaN},{transmission:'1'},
    {ior:.99},{ior:2.334},{ior:Infinity},{opacity:.99},{alphaCutoff:.1},{metallic:.1},
    {thickness:0},{thickness:-1},{thickness:100.001},{thickness:NaN},{thickness:undefined},
    {attenuationDistance:0},{attenuationDistance:1e-7},{attenuationDistance:1e7},
    {attenuationDistance:Infinity},{attenuationDistance:undefined},{attenuationColor:undefined},
    {attenuationColor:'#ff'},{attenuationColor:[0,,0]},{attenuationColor:[0,0,-.1]},
    {attenuationColor:[0,2,0]},{attenuationColor:null},{transmissionMap:'texture'},
  ]) throws(() => validateSceneV2(scene({...glass,...overrides})),/material/);
  throws(() => validateSceneV2(scene({thickness:.25})),/transmission/);
  for (const [ior,attenuationDistance] of [[1,1e-6],[2.333,1e6]]) {
    const doc = scene({...glass,ior,attenuationDistance,thickness:100,opacity:1,metallic:0,alphaCutoff:0});
    equal(validateSceneV2(doc),doc);
  }
});
