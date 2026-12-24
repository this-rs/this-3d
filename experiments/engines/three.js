import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import {FAR, FOV, NEAR, lights} from './scene.js';

/** Three, through WebGL or through WebGPU: one instanced mesh for each level of each surface. */
export async function open(canvas, {surfaces}, batches, {webgpu}) {
  const T = webgpu ? GPU : THREE;
  const renderer = webgpu ? new T.WebGPURenderer({canvas, antialias: false}) : new T.WebGLRenderer({canvas, antialias: false, powerPreference: 'high-performance'});
  if (webgpu) {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw new Error('Three has no WebGPU here');
  }
  renderer.setSize(canvas.width, canvas.height, false);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(FOV, canvas.width / canvas.height, NEAR, FAR);
  scene.background = new T.Color(...lights.above);
  const sun = new T.DirectionalLight(new T.Color(...lights.sunlight), 1);
  sun.position.set(...lights.sun);
  scene.add(sun, new T.HemisphereLight(new T.Color(...lights.above), new T.Color(...lights.below), 1));
  const material = new T.MeshStandardMaterial({color: new T.Color(0.8, 0.8, 0.8), roughness: 1});
  const meshes = surfaces.map((surface, s) => surface.levels.map((level, k) => {
    const geometry = new T.BufferGeometry(), {matrices} = batches[s][k];
    const floats = new T.InterleavedBuffer(new Float32Array(level.vertexBytes.slice().buffer), 4);
    geometry.setAttribute('position', new T.InterleavedBufferAttribute(floats, 3, 0));
    const bytes = new T.InterleavedBuffer(new Int8Array(level.vertexBytes.slice().buffer), 16);
    geometry.setAttribute('normal', new T.InterleavedBufferAttribute(bytes, webgpu ? 4 : 3, 12, true));
    geometry.setIndex(new T.BufferAttribute(level.indices, 1));
    const mesh = new T.InstancedMesh(geometry, material, matrices.length / 16);
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(mesh);
    return mesh;
  }));
  const gl = webgpu ? null : renderer.getContext(), pixel = new Uint8Array(4);
  return {
    name: `Three ${T.REVISION}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}) {
      camera.position.set(...eye);
      camera.lookAt(...at);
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
    async done() {
      if (webgpu) await renderer.backend.device.queue.onSubmittedWorkDone();
      else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    },
  };
}
