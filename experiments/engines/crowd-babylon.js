import {Engine} from '@babylonjs/core/Engines/engine.js';
import {WebGPUEngine} from '@babylonjs/core/Engines/webgpuEngine.js';
import {Scene} from '@babylonjs/core/scene.js';
import {Color3, Color4} from '@babylonjs/core/Maths/math.color.js';
import {Matrix, Vector3} from '@babylonjs/core/Maths/math.vector.js';
import {FreeCamera} from '@babylonjs/core/Cameras/freeCamera.js';
import {DirectionalLight} from '@babylonjs/core/Lights/directionalLight.js';
import {HemisphericLight} from '@babylonjs/core/Lights/hemisphericLight.js';
import {PBRMaterial} from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import {Mesh} from '@babylonjs/core/Meshes/mesh.js';
import {CreateGround} from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import {Bone} from '@babylonjs/core/Bones/bone.js';
import {Skeleton} from '@babylonjs/core/Bones/skeleton.js';
import {CascadedShadowGenerator} from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator.js';
import {Buffer, VertexBuffer} from '@babylonjs/core/Buffers/buffer.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import '@babylonjs/core/Engines/WebGPU/Extensions/index.js';
import {BoundingInfo} from '@babylonjs/core/Culling/boundingInfo.js';
import {CASCADES, FAR, FIGURE, FLOOR, FOV, NEAR, SHADOWS, TEXELS, lights} from './crowd.js';
import {fence} from './support.js';

/** Babylon, through WebGL or through WebGPU: for each figure a skeleton, and a mesh for each level that hangs on it. */
export async function open(canvas, {levels, figures, bones, center, radius, matricesOf}, {webgpu, shadow}) {
  let engine;
  if (webgpu) {
    engine = new WebGPUEngine(canvas, {antialias: false, powerPreference: 'high-performance'});
    await engine.initAsync();
  } else engine = new Engine(canvas, false, {powerPreference: 'high-performance'});
  const scene = new Scene(engine), color = ([r, g, b]) => new Color3(r, g, b);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(...lights.above, 1);
  scene.skipPointerMovePicking = true;
  const camera = new FreeCamera('eye', Vector3.Zero(), scene);
  Object.assign(camera, {fov: FOV * Math.PI / 180, minZ: NEAR, maxZ: FAR});
  const sun = new DirectionalLight('sun', new Vector3(...lights.sun.map(x => -x)), scene);
  sun.diffuse = color(lights.sunlight);
  let cascades = null;
  if (shadow) {
    sun.position = new Vector3(...lights.sun).scale(100);
    cascades = new CascadedShadowGenerator(TEXELS, sun, undefined, camera);
    Object.assign(cascades, {numCascades: CASCADES, shadowMaxZ: SHADOWS, lambda: 0.7, depthClamp: true, usePercentageCloserFiltering: true, bias: 0.001, normalBias: 0.02});
    cascades.splitFrustum();
  }
  const sky = new HemisphericLight('sky', new Vector3(0, 1, 0), scene);
  sky.diffuse = color(lights.above);
  sky.groundColor = color(lights.below);
  const [matter, below] = [FIGURE, FLOOR].map(({color: of, roughness}, k) => Object.assign(new PBRMaterial(`matter ${k}`, scene), {albedoColor: color(of), roughness, metallic: 0}));
  matter.sideOrientation = 1;
  matter.maxSimultaneousLights = below.maxSimultaneousLights = 2;
  const floor = CreateGround('floor', {width: FLOOR.wide, height: FLOOR.wide}, scene);
  floor.material = below;
  floor.receiveShadows = shadow;
  const shapes = levels.map(({vertexBytes, indices, vertices}) => {
    const buffer = new Buffer(engine, new Uint8Array(vertexBytes), false, 24, false, false, true);
    const own = (kind, at, size, type, unit) => new VertexBuffer(engine, buffer, kind, false, false, 24, false, at, size, type, unit, true);
    return {indices, vertices, buffers: [own(VertexBuffer.PositionKind, 0, 3, VertexBuffer.FLOAT, false), own(VertexBuffer.NormalKind, 12, webgpu ? 4 : 3, VertexBuffer.BYTE, true),
      own(VertexBuffer.MatricesIndicesKind, 16, 4, VertexBuffer.UNSIGNED_BYTE, false), own(VertexBuffer.MatricesWeightsKind, 20, 4, VertexBuffer.UNSIGNED_BYTE, true)]};
  });
  const held = [];
  let seconds = 0;
  const stand = figures.map(({matrix}, k) => {
    const skeleton = new Skeleton(`bones ${k}`, `bones ${k}`, scene);
    for (let b = 0; b < bones; b++) new Bone(`bone ${b}`, skeleton, null, Matrix.Identity());
    // Where they are is known: nothing is left to work out.
    skeleton._computeTransformMatrices = to => { to.set(matricesOf(k, seconds)); Matrix.IdentityReadOnly.copyToArray(to, 16 * bones); };
    const meshes = shapes.map(({indices, vertices, buffers}, level) => {
      const mesh = new Mesh(`figure ${k} ${level}`, scene);
      if (held[level]) held[level].applyToMesh(mesh);
      else {
        for (const own of buffers) mesh.setVerticesBuffer(own);
        mesh.setIndices(indices, vertices);
        held[level] = mesh.geometry;
      }
      mesh.skeleton = skeleton;
      mesh.numBoneInfluencers = 4;
      mesh.material = matter;
      mesh.setBoundingInfo(new BoundingInfo(new Vector3(...center.map(x => x - radius)), new Vector3(...center.map(x => x + radius))));
      Matrix.FromArray(matrix).decomposeToTransformNode(mesh);
      if (cascades) { cascades.addShadowCaster(mesh); mesh.receiveShadows = true; }
      return mesh;
    });
    return {skeleton, meshes};
  });
  const gl = webgpu ? null : engine._gl;
  let ready = false;
  scene.whenReadyAsync().then(() => { ready = true; });
  return {
    name: `Babylon ${Engine.Version}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}, time, count, which) {
      seconds = time;
      camera.position.set(...eye);
      camera.setTarget(new Vector3(...at));
      stand.forEach(({skeleton, meshes}, k) => {
        if (k < count) skeleton._markAsDirty();
        meshes.forEach((mesh, level) => { const on = k < count && level === which[k]; if (mesh.isEnabled(false) !== on) mesh.setEnabled(on); });
      });
      engine.beginFrame();
      scene.render();
      engine.endFrame();
    },
    done: () => webgpu ? engine._device.queue.onSubmittedWorkDone() : fence(gl),
    ready: () => ready,
  };
}
