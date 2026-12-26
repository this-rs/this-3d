import * as pc from 'playcanvas';
import {CASCADES, FAR, FIGURE, FLOOR, FOV, NEAR, SHADOWS, TEXELS, lights} from './crowd.js';
import {fence} from './support.js';

/** PlayCanvas, through WebGL or through WebGPU: for each figure the bones that it hangs on, and a mesh for each level. */
export async function open(canvas, {levels, figures, bones, center, radius, rowsOf}, {webgpu, shadow}) {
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
  sun.addComponent('light', {type: 'directional', color: color(lights.sunlight), intensity: 1, ...shadow && {castShadows: true, shadowType: pc.SHADOW_PCF3_32F,
    shadowResolution: TEXELS, numCascades: CASCADES, cascadeDistribution: 0.7, shadowDistance: SHADOWS, shadowBias: 0.3, normalOffsetBias: 0.02}});
  sun.setRotation(new pc.Quat().setFromDirections(new pc.Vec3(0, 1, 0), new pc.Vec3(...lights.sun)));
  app.root.addChild(sun);
  const [matter, below] = [FIGURE, FLOOR].map(({color: of, roughness}) => {
    const own = Object.assign(new pc.StandardMaterial(), {diffuse: color(of), gloss: 1 - roughness, metalness: 0, useMetalness: true});
    own.update();
    return own;
  });
  const floor = new pc.Entity('floor');
  floor.addComponent('render', {type: 'plane', material: below, castShadows: false, receiveShadows: shadow});
  floor.setLocalScale(FLOOR.wide, 1, FLOOR.wide);
  app.root.addChild(floor);
  const format = new pc.VertexFormat(device, [
    {semantic: pc.SEMANTIC_POSITION, components: 3, type: pc.TYPE_FLOAT32}, {semantic: pc.SEMANTIC_NORMAL, components: 4, type: pc.TYPE_INT8, normalize: true},
    {semantic: pc.SEMANTIC_BLENDINDICES, components: 4, type: pc.TYPE_UINT8}, {semantic: pc.SEMANTIC_BLENDWEIGHT, components: 4, type: pc.TYPE_UINT8, normalize: true}]);
  const shapes = levels.map(({vertices, vertexBytes, indices}) => {
    const mesh = new pc.Mesh(device);
    mesh.vertexBuffer = new pc.VertexBuffer(device, format, vertices, {data: vertexBytes.slice().buffer});
    mesh.indexBuffer[0] = new pc.IndexBuffer(device, pc.INDEXFORMAT_UINT32, indices.length, pc.BUFFER_STATIC, indices.slice().buffer);
    mesh.primitive[0] = {type: pc.PRIMITIVE_TRIANGLES, base: 0, count: indices.length, indexed: true};
    mesh.aabb = new pc.BoundingBox(new pc.Vec3(...center), new pc.Vec3(radius, radius, radius));
    return mesh;
  });
  const skin = new pc.Skin(device, Array.from({length: bones}, () => new pc.Mat4()), Array.from({length: bones}, (_, b) => `bone ${b}`));
  let seconds = 0;
  const stand = figures.map(({at, turn}, k) => {
    const entity = new pc.Entity(), own = new pc.SkinInstance(skin);
    own.bones = Array.from({length: bones}, () => entity);
    // Where they are is known: nothing is left to work out.
    own._updateMatrices = () => {};
    own.updateMatrixPalette = () => { own.matrixPalette.set(rowsOf(k, seconds)); own.uploadBones(device); };
    const meshes = shapes.map(mesh => {
      const one = new pc.MeshInstance(mesh, matter);
      one.skinInstance = own;
      return one;
    });
    entity.addComponent('render', {meshInstances: meshes, castShadows: shadow, receiveShadows: shadow});
    // It would work out where they are from each vertex and bone.
    for (const one of meshes) one.setCustomAabb(new pc.BoundingBox(new pc.Vec3(...center), new pc.Vec3(radius, radius, radius)));
    entity.setLocalPosition(...at);
    entity.setLocalEulerAngles(0, turn * 180 / Math.PI, 0);
    app.root.addChild(entity);
    return meshes;
  });
  app.start();
  const gl = webgpu ? null : device.gl;
  return {
    name: `PlayCanvas ${pc.version}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}, time, count, which) {
      seconds = time;
      camera.setPosition(...eye);
      camera.lookAt(...at);
      stand.forEach((meshes, k) => meshes.forEach((mesh, level) => { mesh.visible = k < count && level === which[k]; }));
      app.render();
    },
    done: () => webgpu ? device.wgpu.queue.onSubmittedWorkDone() : fence(gl),
  };
}
