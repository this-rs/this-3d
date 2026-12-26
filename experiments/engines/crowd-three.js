import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import {CSM} from 'three/addons/csm/CSM.js';
import {CSMShadowNode} from 'three/addons/csm/CSMShadowNode.js';
import {CASCADES, FAR, FIGURE, FLOOR, FOV, NEAR, SHADOWS, TEXELS, lights} from './crowd.js';
import {fence} from './support.js';

/** Three, through WebGL or through WebGPU: for each figure a skeleton, and a mesh for each level that hangs on it. */
export async function open(canvas, {levels, figures, bones, center, radius, matricesOf}, {webgpu, shadow}) {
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
  const own = {cascades: CASCADES, maxFar: SHADOWS, mode: 'practical'}, sun = new T.DirectionalLight(new T.Color(...lights.sunlight), 1);
  let cascades = null;
  if (shadow) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
  }
  if (shadow && !webgpu) {
    cascades = new CSM({...own, parent: scene, camera, shadowMapSize: TEXELS, lightDirection: new T.Vector3(...lights.sun).negate(), lightIntensity: 1, lightMargin: 40, lightFar: 300});
    for (const light of cascades.lights) { light.color.setRGB(...lights.sunlight); light.shadow.normalBias = 0.02; }
  } else {
    sun.position.set(...lights.sun);
    scene.add(sun, sun.target);
  }
  if (shadow && webgpu) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(TEXELS, TEXELS);
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, {near: 1, far: 300});
    cascades = new CSMShadowNode(sun, {...own, lightMargin: 40});
    sun.shadow.shadowNode = cascades;
  }
  const [matter, below] = [FIGURE, FLOOR].map(({color, roughness}) => new T.MeshStandardMaterial({color: new T.Color(...color), roughness}));
  if (cascades && !webgpu) for (const one of [matter, below]) cascades.setupMaterial(one);
  const floor = new T.Mesh(new T.PlaneGeometry(FLOOR.wide, FLOOR.wide).rotateX(-Math.PI / 2), below);
  floor.receiveShadow = shadow;
  scene.add(floor);
  const shapes = levels.map(({vertexBytes, indices}) => {
    const geometry = new T.BufferGeometry(), whole = vertexBytes.slice().buffer, bytes = new T.InterleavedBuffer(new Uint8Array(whole), 24);
    geometry.setAttribute('position', new T.InterleavedBufferAttribute(new T.InterleavedBuffer(new Float32Array(whole), 6), 3, 0));
    geometry.setAttribute('normal', new T.InterleavedBufferAttribute(new T.InterleavedBuffer(new Int8Array(whole), 24), webgpu ? 4 : 3, 12, true));
    geometry.setAttribute('skinIndex', new T.InterleavedBufferAttribute(bytes, 4, 16));
    geometry.setAttribute('skinWeight', new T.InterleavedBufferAttribute(bytes, 4, 20, true));
    geometry.setIndex(new T.BufferAttribute(indices, 1));
    return geometry;
  });
  let seconds = 0;
  const stand = figures.map(({matrix}, k) => {
    const skeleton = new T.Skeleton(Array.from({length: bones}, () => new T.Bone()), Array.from({length: bones}, () => new T.Matrix4()));
    // Where they are is known: nothing is left to work out.
    skeleton.update = function () { this.boneMatrices.set(matricesOf(k, seconds)); if (this.boneTexture) this.boneTexture.needsUpdate = true; };
    return shapes.map(geometry => {
      const mesh = new T.SkinnedMesh(geometry, matter);
      mesh.bindMode = T.DetachedBindMode;
      mesh.bind(skeleton, new T.Matrix4());
      mesh.boundingSphere = new T.Sphere(new T.Vector3(...center), radius);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(matrix);
      mesh.matrixWorldNeedsUpdate = true;
      mesh.castShadow = mesh.receiveShadow = shadow;
      scene.add(mesh);
      return mesh;
    });
  });
  const gl = webgpu ? null : renderer.getContext();
  return {
    name: `Three ${T.REVISION}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}, time, count, which) {
      seconds = time;
      camera.position.set(...eye);
      camera.lookAt(...at);
      if (cascades && !webgpu) { camera.updateMatrixWorld(); cascades.update(); }
      stand.forEach((meshes, k) => meshes.forEach((mesh, level) => { mesh.visible = k < count && level === which[k]; }));
      renderer.render(scene, camera);
    },
    done: () => webgpu ? renderer.backend.device.queue.onSubmittedWorkDone() : fence(gl),
  };
}
