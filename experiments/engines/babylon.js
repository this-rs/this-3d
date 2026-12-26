import {Engine} from '@babylonjs/core/Engines/engine.js';
import {WebGPUEngine} from '@babylonjs/core/Engines/webgpuEngine.js';
import {Scene} from '@babylonjs/core/scene.js';
import {Color3, Color4} from '@babylonjs/core/Maths/math.color.js';
import {Vector3} from '@babylonjs/core/Maths/math.vector.js';
import {FreeCamera} from '@babylonjs/core/Cameras/freeCamera.js';
import {DirectionalLight} from '@babylonjs/core/Lights/directionalLight.js';
import {HemisphericLight} from '@babylonjs/core/Lights/hemisphericLight.js';
import {PBRMaterial} from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import {Mesh} from '@babylonjs/core/Meshes/mesh.js';
import {CascadedShadowGenerator} from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator.js';
import {Buffer, VertexBuffer} from '@babylonjs/core/Buffers/buffer.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import '@babylonjs/core/Engines/WebGPU/Extensions/index.js';
import {BoundingInfo} from '@babylonjs/core/Culling/boundingInfo.js';
import {CASCADES, FAR, FOV, NEAR, SHADOWS, TEXELS, box, lights} from './scene.js';
import {fence} from './support.js';

/** Babylon, through WebGL or through WebGPU: one mesh with thin instances for each level of each surface, and its own cascades. */
export async function open(canvas, {surfaces, field}, batches, {webgpu, shadow, sunlight, bias = 0.02, slope = 0.001}) {
  let engine;
  if (webgpu) {
    engine = new WebGPUEngine(canvas, {antialias: false, powerPreference: 'high-performance'});
    await engine.initAsync();
  } else engine = new Engine(canvas, false, {powerPreference: 'high-performance'});
  const scene = new Scene(engine), color = ([r, g, b]) => new Color3(r, g, b);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(...lights.above, 1);
  scene.skipPointerMovePicking = true;
  scene.autoClear = true;
  const camera = new FreeCamera('eye', Vector3.Zero(), scene);
  Object.assign(camera, {fov: FOV * Math.PI / 180, minZ: NEAR, maxZ: FAR});
  const sun = new DirectionalLight('sun', new Vector3(...lights.sun.map(x => -x)), scene);
  sun.diffuse = color(sunlight);
  let cascades = null;
  if (shadow) {
    sun.position = new Vector3(...lights.sun).scale(200);
    cascades = new CascadedShadowGenerator(TEXELS, sun, undefined, camera);
    Object.assign(cascades, {numCascades: CASCADES, shadowMaxZ: SHADOWS, lambda: 0.7, depthClamp: true, usePercentageCloserFiltering: true, bias: slope, normalBias: bias});
    // It asks its meshes where they are, and these do not know where their instances stand.
    const [low, high] = box({surfaces, field});
    cascades.freezeShadowCastersBoundingInfo = true;
    cascades.shadowCastersBoundingInfo = new BoundingInfo(new Vector3(...low), new Vector3(...high));
    cascades.splitFrustum();
  }
  const sky = new HemisphericLight('sky', new Vector3(0, 1, 0), scene);
  sky.diffuse = color(lights.above);
  sky.groundColor = color(lights.below);
  const material = new PBRMaterial('matter', scene);
  // Faces are told counterclockwise, as every other engine here takes them.
  Object.assign(material, {albedoColor: new Color3(0.8, 0.8, 0.8), roughness: 1, metallic: 0, sideOrientation: 1});
  const meshes = surfaces.map((surface, s) => surface.levels.map((level, k) => {
    const mesh = new Mesh(`${surface.file} ${k}`, scene), {matrices} = batches[s][k];
    const buffer = new Buffer(engine, new Uint8Array(level.vertexBytes), false, 16, false, false, true);
    mesh.setVerticesBuffer(new VertexBuffer(engine, buffer, VertexBuffer.PositionKind, false, false, 16, false, 0, 3, VertexBuffer.FLOAT, false, true));
    mesh.setVerticesBuffer(new VertexBuffer(engine, buffer, VertexBuffer.NormalKind, false, false, 16, false, 12, webgpu ? 4 : 3, VertexBuffer.BYTE, true, true));
    mesh.setIndices(level.indices, level.vertices);
    mesh.setBoundingInfo(new BoundingInfo(new Vector3(-1, -1, -1), new Vector3(1, 1, 1)));
    mesh.material = material;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    if (cascades) { cascades.addShadowCaster(mesh); mesh.receiveShadows = true; }
    const own = new Float32Array(matrices.length);
    mesh.thinInstanceSetBuffer('matrix', own, 16, false);
    return {mesh, own};
  }));
  const gl = webgpu ? null : engine._gl;
  let ready = false;
  scene.whenReadyAsync().then(() => { ready = true; });
  return {
    name: `Babylon ${Engine.Version}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}) {
      camera.position.set(...eye);
      camera.setTarget(new Vector3(...at));
      batches.forEach((levels, s) => levels.forEach(({matrices, count}, k) => {
        const {mesh, own} = meshes[s][k];
        mesh.setEnabled(count > 0);
        if (!count) return;
        own.set(matrices.subarray(0, 16 * count));
        mesh.thinInstanceCount = count;
        mesh.thinInstanceBufferUpdated('matrix');
      }));
      engine.beginFrame();
      scene.render();
      engine.endFrame();
    },
    ready: () => ready && meshes.flat().every(({mesh}) => !mesh.isEnabled() || mesh.isReady(true)),
    done: () => webgpu ? engine._device.queue.onSubmittedWorkDone() : fence(gl),
  };
}
