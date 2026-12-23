// Three realisation of scene v2 `post`: the picture of a scene as light, in a target of its own, then the passes of `finish.js`
// over it, the last one on the canvas. None of them comes from three/addons: they are the same whatever the version of Three.
import {ACESFilmicToneMapping, AgXToneMapping, BufferAttribute, BufferGeometry, Color, DepthTexture, FloatType, GLSL3, HalfFloatType, LinearToneMapping, Mesh, NeutralToneMapping, NoBlending, OrthographicCamera, RawShaderMaterial, ReinhardToneMapping, Vector2, WebGLRenderTarget} from 'three';
import {FINISH_PROGRAMS, finishSteps, needsDepth, postPlan} from './finish.js';

export {postPlan};
export const postNeedsComposer = post => postPlan(post).length > 0;
const CURVES = new Map([[LinearToneMapping, 'linear'], [ReinhardToneMapping, 'reinhard'], [ACESFilmicToneMapping, 'aces'], [NeutralToneMapping, 'neutral'], [AgXToneMapping, 'agx']]);

/**
 * Builds what draws a mounted scene and its finishes. The caller owns disposal. `samples` is how many places of a pixel are
 * looked at: four, as the canvas has, or one.
 */
export function createPost(renderer, scene, camera, post, {samples = 4} = {}) {
  const deep = needsDepth(post), light = {type: HalfFloatType, depthBuffer: false}, picture = new WebGLRenderTarget(1, 1, {type: HalfFloatType, samples: samples > 1 ? samples : 0});
  if (deep) picture.depthTexture = new DepthTexture(1, 1, FloatType);
  const targets = new Map(), materials = new Map(), size = new Vector2(1, 1), clear = new Color(), eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // One triangle over everything.
  const over = new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)));
  over.frustumCulled = false;
  const target = (name, [width, height]) => {
    if (!targets.has(name)) targets.set(name, new WebGLRenderTarget(width, height, light));
    const one = targets.get(name);
    one.setSize(width, height);
    return one;
  };
  const texture = name => name === 'light' ? picture.texture : name === 'deep' ? picture.depthTexture : targets.get(name).texture;
  /** Each pass has its own material: what it is told changes from a pass to the next, and hardly from a frame to the next. */
  const material = ({program, writes}) => {
    const key = program + '>' + writes;
    if (!materials.has(key)) materials.set(key, new RawShaderMaterial({name: 'SceneFinish ' + key, glslVersion: GLSL3, vertexShader: 'in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: FINISH_PROGRAMS[program],
      uniforms: {}, blending: NoBlending, depthTest: false, depthWrite: false, toneMapped: false}));
    return materials.get(key);
  };
  return {
    /** The size of the canvas, in its own pixels and how many of the screen each of them is. */
    resize(width, height, ratio = 1) {
      size.set(Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio)));
      picture.setSize(size.x, size.y);
      // What was there is of another size.
      for (const name of ['trail', 'was']) { targets.get(name)?.dispose(); targets.delete(name); }
    },
    render(seconds = 0) {
      const shown = renderer.getRenderTarget(), auto = renderer.autoClear, whole = [size.x, size.y];
      renderer.setRenderTarget(picture);
      // An empty background is cleared with a colour as it was last told, which is ready for the screen. Told again before a
      // target that holds light, it is light too.
      renderer.setClearColor(renderer.getClearColor(clear), renderer.getClearAlpha());
      renderer.autoClear = true;
      renderer.render(scene, camera);
      const steps = finishSteps(post, {width: size.x, height: size.y, eye: [camera.near, camera.far, 2 / (camera.projectionMatrix.elements[5] * size.y), camera.isOrthographicCamera ? 1 : 0], tone: CURVES.get(renderer.toneMapping), exposure: renderer.toneMappingExposure, seconds});
      renderer.autoClear = false;
      if (steps.some(step => step.writes === 'trail')) target('was', whole);
      for (const step of steps) {
        const drawn = over.material = material(step), {uniforms} = drawn;
        for (const [name, from] of Object.entries(step.reads)) (uniforms[name] ??= {value: null}).value = texture(from);
        for (const [name, value] of step.told) (uniforms[name] ??= {value: null}).value = value;
        drawn.uniformsNeedUpdate = true;
        renderer.setRenderTarget(step.writes === null ? shown : target(step.writes, step.size));
        renderer.render(over, eye);
      }
      if (targets.has('trail')) { const trail = targets.get('trail'); targets.set('trail', targets.get('was')); targets.set('was', trail); }
      renderer.autoClear = auto;
      renderer.setRenderTarget(shown);
      renderer.setClearColor(renderer.getClearColor(clear), renderer.getClearAlpha());
    },
    dispose() {
      picture.depthTexture?.dispose(); picture.dispose(); over.geometry.dispose();
      for (const one of [...targets.values(), ...materials.values()]) one.dispose();
      targets.clear(); materials.clear();
    },
  };
}
