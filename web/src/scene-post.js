// Three realisation of scene v2 `post`, on the EffectComposer of three/addons.
// Order: scene, ssao, dof, bloom, motion blur, tone mapping (OutputPass), then
// one display-space finishing pass for grading, vignette, grain and outline.
import {HalfFloatType, Vector2, WebGLRenderTarget} from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {BokehPass} from 'three/addons/postprocessing/BokehPass.js';
import {AfterimagePass} from 'three/addons/postprocessing/AfterimagePass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {Color} from 'three';
import {POST_EFFECTS} from './scene-environment-schema.js';

// Pure: the effects a document turns on, in execution order. A block that is
// present (even `{}`) enables the effect with default values.
export function postPlan(post) {
  return post ? POST_EFFECTS.filter(name => post[name] !== undefined) : [];
}
const FINISH = ['grading', 'vignette', 'grain', 'outline'];
export const postNeedsComposer = post => postPlan(post).length > 0;

const FinishShader = {
  name: 'SceneFinish',
  uniforms: {
    tDiffuse: {value: null}, texel: {value: new Vector2(1, 1)}, time: {value: 0},
    saturation: {value: 1}, contrast: {value: 1}, brightness: {value: 0}, temperature: {value: 0}, tint: {value: 0},
    vignette: {value: 0}, grain: {value: 0}, outlineWidth: {value: 0}, outlineColor: {value: new Color(0, 0, 0)},
  },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `
    uniform sampler2D tDiffuse;uniform vec2 texel;uniform float time,saturation,contrast,brightness,temperature,tint,vignette,grain,outlineWidth;
    uniform vec3 outlineColor;varying vec2 vUv;
    float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
    void main(){
      vec4 s=texture2D(tDiffuse,vUv);vec3 c=s.rgb;
      if(outlineWidth>0.){
        vec2 o=texel*outlineWidth;
        float tl=luma(texture2D(tDiffuse,vUv+vec2(-o.x,o.y)).rgb),t=luma(texture2D(tDiffuse,vUv+vec2(0.,o.y)).rgb),tr=luma(texture2D(tDiffuse,vUv+o).rgb);
        float l=luma(texture2D(tDiffuse,vUv+vec2(-o.x,0.)).rgb),r=luma(texture2D(tDiffuse,vUv+vec2(o.x,0.)).rgb);
        float bl=luma(texture2D(tDiffuse,vUv-o).rgb),b=luma(texture2D(tDiffuse,vUv+vec2(0.,-o.y)).rgb),br=luma(texture2D(tDiffuse,vUv+vec2(o.x,-o.y)).rgb);
        float gx=-tl-2.*l-bl+tr+2.*r+br,gy=-tl-2.*t-tr+bl+2.*b+br;
        c=mix(c,outlineColor,smoothstep(.15,.45,length(vec2(gx,gy))));
      }
      c+=vec3(temperature*.1,tint*.05,-temperature*.1)+brightness;
      c=(c-.5)*contrast+.5;
      c=mix(vec3(luma(c)),c,saturation);
      vec2 d=vUv-.5;c*=1.-vignette*smoothstep(.25,.85,length(d)*1.2);
      c+=(fract(sin(dot(vUv*1000.+time,vec2(12.9898,78.233)))*43758.5453)-.5)*grain;
      gl_FragColor=vec4(max(c,0.),s.a);
    }`,
};

const hex = v => Array.isArray(v) ? new Color(...v) : new Color(v?.startsWith('#') ? v : '#' + (v ?? '000000'));

// Builds the composer for a mounted scene. The caller owns disposal.
export function createPost(renderer, scene, camera, post, width = 1, height = 1) {
  // Four samples a pixel, as the canvas has: without them a scene loses its smooth edges as soon as a pass follows.
  const composer = new EffectComposer(renderer, new WebGLRenderTarget(width, height, {type: HalfFloatType, samples: 4}));
  composer.setSize(width, height);
  composer.addPass(new RenderPass(scene, camera));
  const plan = postPlan(post), passes = {};
  const add = (name, pass) => {passes[name] = pass;composer.addPass(pass);};
  if (plan.includes('ssao')) {
    const b = post.ssao, pass = new GTAOPass(scene, camera, width, height);
    pass.updateGtaoMaterial({radius: b.radius ?? .25, samples: b.samples ?? 16});
    pass.blendIntensity = b.intensity ?? 1;
    add('ssao', pass);
  }
  if (plan.includes('dof')) {
    const b = post.dof;
    add('dof', new BokehPass(scene, camera, {focus: b.focus ?? 10, aperture: b.aperture ?? .0002, maxblur: b.maxBlur ?? .01}));
  }
  if (plan.includes('bloom')) {
    const b = post.bloom;
    add('bloom', new UnrealBloomPass(new Vector2(width, height), b.strength ?? .6, b.radius ?? .4, b.threshold ?? .85));
  }
  if (plan.includes('motionBlur')) add('motionBlur', new AfterimagePass(Math.min(.98, (post.motionBlur.strength ?? .5) * .9)));
  add('output', new OutputPass());
  if (FINISH.some(n => plan.includes(n))) {
    const pass = new ShaderPass(FinishShader), u = pass.uniforms;
    const g = post.grading ?? {};
    u.saturation.value = g.saturation ?? 1;u.contrast.value = g.contrast ?? 1;u.brightness.value = g.brightness ?? 0;
    u.temperature.value = g.temperature ?? 0;u.tint.value = g.tint ?? 0;
    u.vignette.value = post.vignette ? (post.vignette.strength ?? .4) : 0;
    u.grain.value = post.grain ? (post.grain.strength ?? .08) : 0;
    if (post.outline) {u.outlineWidth.value = post.outline.width ?? 1;u.outlineColor.value.copy(hex(post.outline.color));}
    add('finish', pass);
  }
  const resize = (w, h, ratio = 1) => {
    composer.setPixelRatio(ratio);composer.setSize(w, h);
    if (passes.finish) passes.finish.uniforms.texel.value.set(1 / (w * ratio), 1 / (h * ratio));
  };
  const clear = new Color();
  const render = (seconds = 0) => {
    // Match the explicit scene clock even when seeking back or replaying the same frame.
    if (passes.finish) passes.finish.uniforms.time.value = (seconds % 1 + 1) % 1;
    // The empty background is cleared with the colour as it was last told, which is ready for the screen: the output
    // pass would encode it a second time. Told again before a target that holds light, it is light too.
    const shown = renderer.getRenderTarget();
    renderer.setRenderTarget(composer.readBuffer);
    renderer.setClearColor(renderer.getClearColor(clear), renderer.getClearAlpha());
    renderer.setRenderTarget(shown);
    composer.render();
  };
  return {composer, passes, plan, resize, render, dispose() {composer.dispose();}};
}
