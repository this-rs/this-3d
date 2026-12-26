import * as pc from 'playcanvas';
import {CASCADES, FAR, FOV, NEAR, SHADOWS, TEXELS, box, lights} from './scene.js';
import {fence} from './support.js';

/** PlayCanvas, through WebGL or through WebGPU: one hardware-instanced mesh for each level of each surface, and its own cascades. */
export async function open(canvas, {surfaces, field}, batches, {webgpu, shadow, sunlight, bias = 0.02, slope = 0.3}) {
  const device = await pc.createGraphicsDevice(canvas, {deviceTypes: [webgpu ? 'webgpu' : 'webgl2'], antialias: false, powerPreference: 'high-performance'});
  if (device.isWebGPU !== webgpu) throw new Error('PlayCanvas has no WebGPU here');
  const app = new pc.Application(canvas, {graphicsDevice: device});
  app.setCanvasFillMode(pc.FILLMODE_NONE, canvas.width, canvas.height);
  app.setCanvasResolution(pc.RESOLUTION_FIXED, canvas.width, canvas.height);
  app.autoRender = false;
  const color = ([r, g, b]) => new pc.Color(r, g, b);
  // It has no light from above and from below: the mean of both, from everywhere.
  app.scene.ambientLight = color(lights.above.map((x, k) => (x + lights.below[k]) / 2));
  const camera = new pc.Entity('eye');
  camera.addComponent('camera', {fov: FOV, nearClip: NEAR, farClip: FAR, clearColor: color(lights.above)});
  app.root.addChild(camera);
  const sun = new pc.Entity('sun');
  sun.addComponent('light', {type: 'directional', color: color(sunlight), intensity: 1, ...shadow && {castShadows: true, shadowType: pc.SHADOW_PCF3_32F,
    shadowResolution: TEXELS, numCascades: CASCADES, cascadeDistribution: 0.7, shadowDistance: SHADOWS, shadowBias: slope, normalOffsetBias: bias}});
  // It shines along its own way down.
  sun.setRotation(new pc.Quat().setFromDirections(new pc.Vec3(0, 1, 0), new pc.Vec3(...lights.sun)));
  app.root.addChild(sun);
  const material = new pc.StandardMaterial();
  Object.assign(material, {diffuse: new pc.Color(0.8, 0.8, 0.8), gloss: 0, metalness: 0, useMetalness: true});
  material.update();
  const format = new pc.VertexFormat(device, [
    {semantic: pc.SEMANTIC_POSITION, components: 3, type: pc.TYPE_FLOAT32},
    {semantic: pc.SEMANTIC_NORMAL, components: 4, type: pc.TYPE_INT8, normalize: true}]);
  const each = pc.VertexFormat.getDefaultInstancingFormat(device), [low, high] = box({surfaces, field});
  const meshes = surfaces.map((surface, s) => surface.levels.map((level, k) => {
    const mesh = new pc.Mesh(device), {matrices} = batches[s][k];
    mesh.vertexBuffer = new pc.VertexBuffer(device, format, level.vertices, {data: level.vertexBytes.slice().buffer});
    mesh.indexBuffer[0] = new pc.IndexBuffer(device, pc.INDEXFORMAT_UINT32, level.indices.length, pc.BUFFER_STATIC, level.indices.slice().buffer);
    mesh.primitive[0] = {type: pc.PRIMITIVE_TRIANGLES, base: 0, count: level.indices.length, indexed: true};
    // How deep the light has to look goes by where the meshes are, and these do not know where their instances stand.
    mesh.aabb = new pc.BoundingBox(new pc.Vec3(...low.map((x, i) => (x + high[i]) / 2)), new pc.Vec3(...low.map((x, i) => (high[i] - x) / 2)));
    const own = new pc.MeshInstance(mesh, material);
    own.cull = false;
    const buffer = new pc.VertexBuffer(device, each, matrices.length / 16, {usage: pc.BUFFER_DYNAMIC, data: new ArrayBuffer(4 * matrices.length)});
    own.setInstancing(buffer);
    own.cull = false;
    const entity = new pc.Entity();
    entity.addComponent('render', {meshInstances: [own], castShadows: shadow, receiveShadows: shadow});
    app.root.addChild(entity);
    return {own, buffer, entity};
  }));
  app.start();
  const gl = webgpu ? null : device.gl;
  return {
    name: `PlayCanvas ${pc.version}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}) {
      camera.setPosition(...eye);
      camera.lookAt(...at);
      batches.forEach((levels, s) => levels.forEach(({matrices, count}, k) => {
        const {own, buffer, entity} = meshes[s][k];
        entity.enabled = count > 0;
        if (!count) return;
        new Float32Array(buffer.lock()).set(matrices.subarray(0, 16 * count));
        buffer.unlock();
        own.instancingCount = count;
      }));
      app.render();
    },
    done: () => webgpu ? device.wgpu.queue.onSubmittedWorkDone() : fence(gl),
  };
}
