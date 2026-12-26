import {Engine} from '@babylonjs/core/Engines/engine.js';
import {WebGPUEngine} from '@babylonjs/core/Engines/webgpuEngine.js';
import {Scene} from '@babylonjs/core/scene.js';
import {Color3, Color4} from '@babylonjs/core/Maths/math.color.js';
import {Vector3} from '@babylonjs/core/Maths/math.vector.js';
import {FreeCamera} from '@babylonjs/core/Cameras/freeCamera.js';
import {DirectionalLight} from '@babylonjs/core/Lights/directionalLight.js';
import {HemisphericLight} from '@babylonjs/core/Lights/hemisphericLight.js';
import {PBRMaterial} from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import {Texture} from '@babylonjs/core/Materials/Textures/texture.js';
import {Mesh} from '@babylonjs/core/Meshes/mesh.js';
import {VertexData} from '@babylonjs/core/Meshes/mesh.vertexData.js';
import '@babylonjs/core/Engines/WebGPU/Extensions/index.js';
import '@babylonjs/core/Loading/loadingScreen.js';
import {FAR, FOV, NEAR, over, shown} from './plots.js';
import {fence, someAtATime} from './support.js';

/** Babylon, through WebGL or through WebGPU: a mesh for each plot, with a physical material and its three maps. */
export async function open(canvas, field, {webgpu, side, lights}) {
  const {folder, places} = field;
  let engine;
  if (webgpu) {
    engine = new WebGPUEngine(canvas, {antialias: false, powerPreference: 'high-performance'});
    await engine.initAsync();
  } else engine = new Engine(canvas, false, {powerPreference: 'high-performance'});
  const scene = new Scene(engine), color = ([r, g, b]) => new Color3(r, g, b);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(...shown(lights.above), 1);
  scene.skipPointerMovePicking = true;
  const camera = new FreeCamera('eye', Vector3.Zero(), scene);
  Object.assign(camera, {fov: FOV * Math.PI / 180, minZ: NEAR, maxZ: FAR});
  new DirectionalLight('sun', new Vector3(...lights.sun.map(x => -x)), scene).diffuse = color(lights.sunlight);
  const sky = new HemisphericLight('sky', new Vector3(0, 1, 0), scene);
  sky.diffuse = color(over(lights.above));
  sky.groundColor = color(over(lights.below));
  const data = Object.assign(new VertexData(), {positions: field.positions, normals: field.normals, uvs: field.uvs, indices: field.indices});
  let left = side ? places.length : 0, wrong = null;
  const materials = places.map(([x, y, z], k) => {
    const mesh = new Mesh('plot ' + k, scene), material = new PBRMaterial('matter ' + k, scene);
    data.applyToMesh(mesh);
    mesh.position.set(x, y, z);
    // Faces are told counterclockwise, and bumps as in a GLB.
    Object.assign(material, {albedoColor: new Color3(0.35, 0.3, 0.22), roughness: 0.9, metallic: 0, sideOrientation: 1, invertNormalMapX: false, invertNormalMapY: true});
    mesh.material = material;
    return material;
  });
  // Of one address it takes one texture for all.
  const map = (name, k) => new Promise((done, no) => {
    const own = new Texture(`${folder}${name}-${side}.jpg?${k}`, scene, false, false, Texture.TRILINEAR_SAMPLINGMODE, () => done(own), message => no(new Error(message ?? 'a picture was not to be had')));
    own.anisotropicFilteringLevel = 8;
  });
  if (side) someAtATime(places.map((_, k) => async () => {
    const [albedoTexture, bumpTexture, metallicTexture] = await Promise.all(['color', 'bumps', 'grain'].map(name => map(name, k)));
    Object.assign(materials[k], {albedoTexture, bumpTexture, metallicTexture, albedoColor: new Color3(1, 1, 1), roughness: 1, metallic: 1,
      useRoughnessFromMetallicTextureAlpha: false, useRoughnessFromMetallicTextureGreen: true, useMetallnessFromMetallicTextureBlue: true, useAmbientOcclusionFromMetallicTextureRed: true});
    left--;
  })).catch(error => { wrong = error; });
  const gl = webgpu ? null : engine._gl;
  let ready = false;
  scene.whenReadyAsync().then(() => { ready = true; });
  return {
    name: `Babylon ${Engine.Version}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}) {
      camera.position.set(...eye);
      camera.setTarget(new Vector3(...at));
      engine.beginFrame();
      scene.render();
      engine.endFrame();
    },
    done: () => webgpu ? engine._device.queue.onSubmittedWorkDone() : fence(gl),
    async whole() {
      if (wrong) throw wrong;
      if (gl?.isContextLost()) throw new Error('its context is lost');
      return left === 0 && ready && scene.isReady();
    },
  };
}
