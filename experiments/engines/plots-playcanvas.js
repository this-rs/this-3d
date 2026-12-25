import * as pc from 'playcanvas';
import {FAR, FOV, NEAR, over, shown} from './plots.js';
import {fence, someAtATime} from './support.js';

/** PlayCanvas, through WebGL or through WebGPU: a mesh for each plot, with a standard material and its three maps. */
export async function open(canvas, field, {webgpu, side, lights}) {
  const {folder, places} = field, device = await pc.createGraphicsDevice(canvas, {deviceTypes: [webgpu ? 'webgpu' : 'webgl2'], antialias: false, powerPreference: 'high-performance'});
  if (device.isWebGPU !== webgpu) throw new Error('PlayCanvas has no WebGPU here');
  const app = new pc.Application(canvas, {graphicsDevice: device});
  app.setCanvasFillMode(pc.FILLMODE_NONE, canvas.width, canvas.height);
  app.setCanvasResolution(pc.RESOLUTION_FIXED, canvas.width, canvas.height);
  app.autoRender = false;
  const color = ([r, g, b]) => new pc.Color(r, g, b);
  // It has no light from above and from below: the mean of both, from everywhere.
  app.scene.ambientLight = color(over(lights.above.map((x, k) => (x + lights.below[k]) / 2)));
  const camera = new pc.Entity('eye');
  camera.addComponent('camera', {fov: FOV, nearClip: NEAR, farClip: FAR, clearColor: color(shown(lights.above))});
  app.root.addChild(camera);
  const sun = new pc.Entity('sun');
  sun.addComponent('light', {type: 'directional', color: color(over(lights.sunlight)), intensity: 1});
  sun.setRotation(new pc.Quat().setFromDirections(new pc.Vec3(0, 1, 0), new pc.Vec3(...lights.sun)));
  app.root.addChild(sun);
  const mesh = new pc.Mesh(device);
  mesh.setPositions(field.positions);
  mesh.setNormals(field.normals);
  mesh.setUvs(0, field.uvs);
  mesh.setIndices(field.indices);
  mesh.update(pc.PRIMITIVE_TRIANGLES);
  let left = side ? places.length : 0, wrong = null;
  const materials = places.map(([x, y, z]) => {
    const material = Object.assign(new pc.StandardMaterial(), {diffuse: new pc.Color(0.35, 0.3, 0.22), gloss: 0.1, metalness: 0, useMetalness: true}), entity = new pc.Entity();
    material.update();
    entity.addComponent('render', {meshInstances: [new pc.MeshInstance(mesh, material)], castShadows: false});
    entity.setPosition(x, y, z);
    app.root.addChild(entity);
    return material;
  });
  const map = async (name, format) => {
    const bitmap = await createImageBitmap(await (await fetch(`${folder}${name}-${side}.jpg`)).blob(), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const own = new pc.Texture(device, {name, width: side, height: side, format, mipmaps: true, anisotropy: 8, addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR});
    own.setSource(bitmap);
    return own;
  };
  if (side) someAtATime(places.map((_, k) => async () => {
    const [diffuseMap, normalMap, grain] = await Promise.all([map('color', pc.PIXELFORMAT_SRGBA8), map('bumps', pc.PIXELFORMAT_RGBA8), map('grain', pc.PIXELFORMAT_RGBA8)]);
    Object.assign(materials[k], {diffuseMap, normalMap, aoMap: grain, aoMapChannel: 'r', glossMap: grain, glossMapChannel: 'g', glossInvert: true, metalnessMap: grain, metalnessMapChannel: 'b',
      diffuse: new pc.Color(1, 1, 1), gloss: 1, metalness: 1});
    materials[k].update();
    left--;
  })).catch(error => { wrong = error; });
  app.start();
  const gl = webgpu ? null : device.gl;
  return {
    name: `PlayCanvas ${pc.version}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}) {
      camera.setPosition(...eye);
      camera.lookAt(...at);
      app.render();
    },
    done: () => webgpu ? device.wgpu.queue.onSubmittedWorkDone() : fence(gl),
    async whole() {
      if (wrong) throw wrong;
      if (gl?.isContextLost()) throw new Error('its context is lost');
      return left === 0;
    },
  };
}
