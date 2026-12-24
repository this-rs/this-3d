import {equal, ok, throws, deepEqual} from 'node:assert/strict';
import test from 'node:test';
import {Color} from 'three';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
import {captureOpticsScene} from '../src/optics-three-scene.js';
import {rendererSettings, shownBackground} from '../src/scene-environment.js';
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
  equal(g.scene.background, null);equal(g.environment.skyMesh, g.scene.getObjectByName('sky'));ok(g.scene.fog.isFogExp2);g.dispose();
  const p = buildSceneV2(doc({environment:{sky:{mode:'procedural'}}}));
  ok(p.environment.skyMesh);equal(b.environment.skyMesh, null);p.dispose();
});
test('the sun of a sky that lights is a lamp, whose light is that of its disc', () => {
  const lamp = (sky, lighting) => {const b = buildSceneV2(doc({environment:{sky, ...(lighting && {environmentLighting:lighting})}}));const sun = b.scene.getObjectByName('sun');b.dispose();return sun;};
  const day = {mode:'procedural', sunDirection:[3,4,0], turbidity:3}, sun = lamp(day, {source:'sky', intensity:.5});
  ok(sun.isDirectionalLight && !sun.castShadow);equal(sun.intensity, .5);
  deepEqual(sun.position.toArray().map(v => Number(v.toPrecision(12))), [.6,.8,0]);
  // High, it is as bright as a disc is drawn, and white; low, the air takes most of its blue.
  const {r, g, b} = sun.color, low = lamp({...day, sunDirection:[10,1,0]}, {source:'sky'}).color;
  ok(r > 12 && r < 13 && g === r && b === r, [r, g, b].join());ok(low.r < r && low.g < .8 * low.r && low.b < .8 * low.g, low.toArray().join());
  equal(lamp(day), undefined);equal(lamp(day, {source:'none'}), undefined);equal(lamp({mode:'gradient', sunDirection:[1,1,0]}, {source:'sky'}), undefined);
});
test('an empty background goes through the exposure and the tones, and stops where a screen does', () => {
  const grey = new Color(.18, .18, .18), shown = env => shownBackground(env, grey).toArray().map(v => Number(v.toFixed(6)));
  deepEqual(shown({exposure:2}), [.18,.18,.18]);
  deepEqual(shown({exposure:2, toneMapping:'linear'}), [.36,.36,.36]);
  deepEqual(shown({exposure:2, toneMapping:'reinhard'}), Array(3).fill(Number((.36 / 1.36).toFixed(6))));
  deepEqual(shownBackground({exposure:4, toneMapping:'linear'}, new Color(.5, .1, 0)).toArray(), [1,.4,0]);
  equal(grey.r, .18);
});
test('post plan lists enabled effects in execution order', () => {
  deepEqual(postPlan({vignette:{}, bloom:{}, ssao:{}}), ['ssao', 'bloom', 'vignette']);
});
test('directional shadows honour mapSize, softness and bias', () => {
  const b = buildSceneV2(doc({lights:[{kind:'directional', direction:[0,-1,0], castsShadow:true, shadow:{mapSize:512, softness:4, bias:-.001}}]}));
  const light = b.scene.children.at(-1).children.find(x => x.isDirectionalLight);
  // A bias is a share of the depth that a map had from the lamp on: it is twice as deep.
  equal(light.shadow.mapSize.x, 512);equal(light.shadow.radius, 4);equal(light.shadow.bias, -.0005);
  b.dispose();
});
test('a lamp casts shadows in a box around the origin, and has their edge as wide on any map', () => {
  const lit = (light, quality) => {
    const built = buildSceneV2(doc({nodes:[{id:'a', receivesShadow:true, primitive:{kind:'box'}}, {id:'b', material:'own', primitive:{kind:'box'}}], materials:[{id:'own'}], lights:[{kind:'directional', direction:[0,-3,0], castsShadow:true, ...light}]}), {quality}), lamp = built.scene.children.at(-1).children.find(x => x.isDirectionalLight), {left, right, top, bottom, near, far} = lamp.shadow.camera;
    return {built, lamp, square:[left, right, bottom, top], deep:[near - lamp.position.y, far - lamp.position.y], soft:lamp.userData.soft};
  };
  // As far above the origin as under it. What receives its shadow looks for it by our own law, and nothing else does.
  const plain = lit({}), worn = ({built}) => ['a', 'b'].map(id => /shade \d+$/.exec(built.objects.get(id).material.customProgramCacheKey())?.[0]);
  deepEqual([plain.square, plain.deep, plain.soft, plain.lamp.shadow.radius, plain.lamp.shadow.normalBias], [[-8,8,-8,8], [-42,42], undefined, 1, 0]);
  deepEqual([worn(plain), worn(lit({castsShadow:undefined}))], [['shade 16', undefined], [undefined, undefined]]);
  deepEqual([lit({shadowExtent:2}).square, lit({shadowExtent:2}).deep], [[-2,2,-2,2], [-18,18]]);
  // Sixteen parts of a map of 256 over sixteen metres, or of 1,024 where the document asks for none, whatever is drawn.
  for (const [shadow, quality, soft, radius] of [[{softness:16, mapSize:256}, undefined, 1, 16], [{softness:4}, undefined, .0625, 4], [{softness:4}, 'high', .0625, 8], [{softness:4, mapSize:512}, 'high', .125, 4]]) {
    const scene = lit({shadow}, quality), {built, lamp, soft:wide} = scene;
    deepEqual([wide, lamp.shadow.radius, worn(scene)[0]], [soft, radius, 'shade 64']);
    const shader = {uniforms:{}, fragmentShader:'#include <shadowmap_pars_fragment>'};
    built.objects.get('a').material.onBeforeCompile(shader);
    ok(shader.fragmentShader.includes('getShadowOfThree') && shader.fragmentShader.includes('#define SH_PLACES 64') && !shader.fragmentShader.includes('#include'));
    throws(() => built.objects.get('a').material.onBeforeCompile({uniforms:{}, fragmentShader:''}), /another way/);
    built.dispose();
  }
  // A live scene is still told as a document, and one whose material a host has changed is not.
  const source = doc({nodes:[{id:'a', castsShadow:true, receivesShadow:true, primitive:{kind:'box'}}], lights:[{kind:'directional', direction:[0,-3,0], castsShadow:true, shadowExtent:5, shadow:{softness:3}}]}), live = buildSceneV2(source);
  deepEqual(captureOpticsScene(live, source), source);
  live.objects.get('a').material.onBeforeCompile = () => {};
  throws(() => captureOpticsScene(live, source), /unsupported physical material/);
  live.dispose();
  // Where clear bodies gather the light its edge is sharp, a part of the map wide, as where none is asked for.
  for (const shadow of [{softness:4, caustics:true}, {softness:0}, {}]) { const scene = lit({shadow}); deepEqual([scene.soft, scene.lamp.shadow.radius, worn(scene)[0]], [undefined, 1, 'shade 16']); }
});
