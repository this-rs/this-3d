import {equal, ok, throws, deepEqual} from 'node:assert/strict';
import test from 'node:test';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
import {rendererSettings} from '../src/scene-environment.js';
import {postPlan} from '../src/scene-post.js';

const doc = extra => ({version:'2', nodes:[{id:'a', primitive:{kind:'box'}}], ...extra});
const rejects = (extra, path) => throws(() => validateSceneV2(doc(extra)), e => e.message.startsWith(path + ':'), path);

test('an absent environment, post or light kind keeps the previous scene', () => {
  const b = buildSceneV2(doc());
  equal(b.scene.background, null);equal(b.scene.fog, null);
  deepEqual(rendererSettings(undefined), rendererSettings({}));
  deepEqual(postPlan(undefined), []);
  b.dispose();
});
test('accepts a complete environment, post and spot/hemisphere/soft-shadow document', () => {
  validateSceneV2(doc({
    environment:{sky:{mode:'procedural', zenith:'#223', sunDirection:[1,2,3], sunIntensity:2, turbidity:4},
      fog:{mode:'height', color:'#889', density:.02, heightFalloff:.5}, exposure:1.2, toneMapping:'agx',
      environmentLighting:{intensity:.8, source:'sky'}},
    post:{bloom:{strength:1, radius:.4, threshold:.8}, ssao:{radius:.5, intensity:1, samples:16}, vignette:{strength:.3},
      grading:{saturation:1.1, contrast:1, brightness:0, temperature:.1, tint:0}, grain:{strength:.05},
      outline:{color:'#000', width:1}, dof:{focus:8, aperture:.001, maxBlur:.01}, motionBlur:{strength:.4}},
    lights:[{kind:'spot', direction:[0,-1,0], position:[0,4,0], angle:30, penumbra:.4, distance:20, decay:2},
      {kind:'hemisphere', skyColor:'#ccf', groundColor:'#432', intensity:.5},
      {kind:'directional', direction:[1,-1,0], castsShadow:true, shadow:{mapSize:2048, softness:3, bias:-.0005, cascades:3}}],
  }));
});
test('refuses invalid values with the precise path', () => {
  rejects({post:{bloom:{strength:9}}}, 'post.bloom.strength');
  rejects({post:{ssao:{samples:2.5}}}, 'post.ssao.samples');
  rejects({post:{sepia:{}}}, 'post.sepia');
  rejects({post:{outline:{width:0}}}, 'post.outline.width');
  rejects({environment:{exposure:5}}, 'environment.exposure');
  rejects({environment:{toneMapping:'filmic'}}, 'environment.toneMapping');
  rejects({environment:{sky:{mode:'gradient', turbidity:3}}}, 'environment.sky.turbidity');
  rejects({environment:{sky:{sunDirection:[0,0,0]}}}, 'environment.sky.sunDirection');
  rejects({environment:{fog:{mode:'exp', near:1}}}, 'environment.fog');
  rejects({environment:{fog:{mode:'linear', near:10, far:5}}}, 'environment.fog');
  rejects({environment:{environmentLighting:{source:'sky'}}}, 'environment.environmentLighting.source');
  rejects({lights:[{kind:'spot', position:[0,1,0]}]}, 'light.direction');
  rejects({lights:[{kind:'spot', direction:[0,-1,0], angle:120}]}, 'light.angle');
  rejects({lights:[{kind:'hemisphere', angle:10}]}, 'light');
  rejects({lights:[{kind:'directional', direction:[0,-1,0], shadow:{}}]}, 'light.shadow');
  rejects({lights:[{kind:'directional', direction:[0,-1,0], castsShadow:true, shadow:{cascades:5}}]}, 'light.shadow.cascades');
  rejects({lights:[{kind:'directional', direction:[0,-1,0], castsShadow:true, shadow:{mapSize:1000}}]}, 'light.shadow.mapSize');
  rejects({lights:[{kind:'point', angle:10}]}, 'light');
});
test('applies sky, fog, intensity and extra lights to the Three scene', () => {
  const b = buildSceneV2(doc({
    environment:{sky:{mode:'color', zenith:'#336699'}, fog:{mode:'linear', color:'#ffffff', near:2, far:30}, exposure:2, toneMapping:'aces',
      environmentLighting:{intensity:.5}},
    lights:[{kind:'spot', direction:[0,-1,0], angle:45}, {kind:'hemisphere'}]}));
  ok(b.scene.background.isColor);
  equal(b.scene.fog.near, 2);equal(b.scene.environmentIntensity, .5);
  const lamps = b.scene.children.at(-1).children;
  ok(lamps.some(x => x.isSpotLight));ok(lamps.some(x => x.isHemisphereLight));
  equal(rendererSettings({exposure:2, toneMapping:'aces'}).exposure, 2);
  b.dispose();
  const g = buildSceneV2(doc({environment:{sky:{mode:'gradient', zenith:'#000', horizon:'#fff'}, fog:{mode:'exp2', density:.1}}}));
  ok(g.scene.background.isDataTexture);ok(g.scene.fog.isFogExp2);g.dispose();
  const p = buildSceneV2(doc({environment:{sky:{mode:'procedural'}}}));
  ok(p.environment.skyMesh);p.dispose();
});
test('post plan lists enabled effects in execution order', () => {
  deepEqual(postPlan({vignette:{}, bloom:{}, ssao:{}}), ['ssao', 'bloom', 'vignette']);
});
test('directional shadows honour mapSize, softness and bias', () => {
  const b = buildSceneV2(doc({lights:[{kind:'directional', direction:[0,-1,0], castsShadow:true, shadow:{mapSize:512, softness:4, bias:-.001}}]}));
  const light = b.scene.children.at(-1).children.find(x => x.isDirectionalLight);
  equal(light.shadow.mapSize.x, 512);equal(light.shadow.radius, 4);equal(light.shadow.bias, -.001);
  b.dispose();
});
