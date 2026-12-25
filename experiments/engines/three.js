import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import {CSM} from 'three/addons/csm/CSM.js';
import {CSMShadowNode} from 'three/addons/csm/CSMShadowNode.js';
import {CASCADES, FAR, FOV, NEAR, SHADOWS, TEXELS, lights} from './scene.js';
import {fence} from './support.js';

/** Three, through WebGL or through WebGPU: one instanced mesh for each level of each surface, and its own cascades for the shadow. */
export async function open(canvas, {surfaces}, batches, {webgpu, shadow, sunlight, bias = 0.06, slope = 0}) {
  const T = webgpu ? GPU : THREE;
  const renderer = webgpu ? new T.WebGPURenderer({canvas, antialias: false}) : new T.WebGLRenderer({canvas, antialias: false, powerPreference: 'high-performance'});
  if (webgpu) {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw new Error('Three has no WebGPU here');
  }
  renderer.setSize(canvas.width, canvas.height, false);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(FOV, canvas.width / canvas.height, NEAR, FAR);
  scene.background = new T.Color(...lights.above);
  scene.add(new T.HemisphereLight(new T.Color(...lights.above), new T.Color(...lights.below), 1));
  const sun = new T.DirectionalLight(new T.Color(...sunlight), 1), own = {cascades: CASCADES, maxFar: SHADOWS, mode: 'practical'};
  let cascades = null;
  if (shadow) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
  }
  if (shadow && !webgpu) {
    // Its cascades are as many lights of their own.
    cascades = new CSM({...own, parent: scene, camera, shadowMapSize: TEXELS, lightDirection: new T.Vector3(...lights.sun).negate(), lightIntensity: 1, lightMargin: 60, lightFar: 600});
    for (const light of cascades.lights) { light.color.setRGB(...sunlight); light.shadow.normalBias = bias; light.shadow.bias = -slope; }
  } else {
    sun.position.set(...lights.sun);
    scene.add(sun, sun.target);
  }
  if (shadow && webgpu) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(TEXELS, TEXELS);
    sun.shadow.normalBias = bias;
    sun.shadow.bias = -slope;
    Object.assign(sun.shadow.camera, {near: 1, far: 600});
    cascades = new CSMShadowNode(sun, {...own, lightMargin: 60});
    sun.shadow.shadowNode = cascades;
  }
  const material = new T.MeshStandardMaterial({color: new T.Color(0.8, 0.8, 0.8), roughness: 1});
  if (cascades && !webgpu) cascades.setupMaterial(material);
  const meshes = surfaces.map((surface, s) => surface.levels.map((level, k) => {
    const geometry = new T.BufferGeometry(), {matrices} = batches[s][k];
    const floats = new T.InterleavedBuffer(new Float32Array(level.vertexBytes.slice().buffer), 4);
    geometry.setAttribute('position', new T.InterleavedBufferAttribute(floats, 3, 0));
    const bytes = new T.InterleavedBuffer(new Int8Array(level.vertexBytes.slice().buffer), 16);
    geometry.setAttribute('normal', new T.InterleavedBufferAttribute(bytes, webgpu ? 4 : 3, 12, true));
    geometry.setIndex(new T.BufferAttribute(level.indices, 1));
    const mesh = new T.InstancedMesh(geometry, material, matrices.length / 16);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = shadow;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(mesh);
    return mesh;
  }));
  const gl = webgpu ? null : renderer.getContext();
  return {
    name: `Three ${T.REVISION}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}) {
      camera.position.set(...eye);
      camera.lookAt(...at);
      if (cascades && !webgpu) { camera.updateMatrixWorld(); cascades.update(); }
      batches.forEach((levels, s) => levels.forEach(({matrices, count}, k) => {
        const mesh = meshes[s][k];
        mesh.visible = count > 0;
        mesh.count = count;
        if (!count) return;
        mesh.instanceMatrix.array.set(matrices.subarray(0, 16 * count));
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, 16 * count);
        mesh.instanceMatrix.needsUpdate = true;
      }));
      renderer.render(scene, camera);
    },
    done: () => webgpu ? renderer.backend.device.queue.onSubmittedWorkDone() : fence(gl),
  };
}
