import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import {FAR, FOV, NEAR} from './plots.js';
import {fence, someAtATime} from './support.js';

/** Three, through WebGL or through WebGPU: a mesh for each plot, with a standard material and its three maps. */
export async function open(canvas, field, {webgpu, side, lights}) {
  const T = webgpu ? GPU : THREE, {folder, places} = field;
  const renderer = webgpu ? new T.WebGPURenderer({canvas, antialias: false}) : new T.WebGLRenderer({canvas, antialias: false, powerPreference: 'high-performance'});
  if (webgpu) {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw new Error('Three has no WebGPU here');
  }
  renderer.setSize(canvas.width, canvas.height, false);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(FOV, canvas.width / canvas.height, NEAR, FAR);
  scene.background = new T.Color(...lights.above);
  scene.add(new T.HemisphereLight(new T.Color(...lights.above), new T.Color(...lights.below), 1));
  const sun = new T.DirectionalLight(new T.Color(...lights.sunlight), 1);
  sun.position.set(...lights.sun);
  scene.add(sun, sun.target);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(field.positions, 3));
  geometry.setAttribute('normal', new T.BufferAttribute(field.normals, 3));
  geometry.setAttribute('uv', new T.BufferAttribute(field.uvs, 2));
  geometry.setIndex(new T.BufferAttribute(field.indices, 1));
  let left = side ? places.length : 0, wrong = null;
  const materials = places.map(([x, y, z]) => {
    const material = new T.MeshStandardMaterial({color: new T.Color(0.35, 0.3, 0.22), roughness: 0.9}), mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return material;
  });
  const map = async (name, told) => {
    const bitmap = await createImageBitmap(await (await fetch(`${folder}${name}-${side}.jpg`)).blob(), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const own = Object.assign(new T.Texture(bitmap), {flipY: false, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, anisotropy: 8, colorSpace: told ?? T.NoColorSpace, needsUpdate: true});
    own.onUpdate = () => bitmap.close();
    return own;
  };
  if (side) someAtATime(places.map((_, k) => async () => {
    const [color, bumps, grain] = await Promise.all([map('color', T.SRGBColorSpace), map('bumps'), map('grain')]);
    Object.assign(materials[k], {map: color, normalMap: bumps, aoMap: grain, roughnessMap: grain, metalnessMap: grain, roughness: 1, metalness: 1, needsUpdate: true});
    materials[k].color.setRGB(1, 1, 1);
    left--;
  })).catch(error => { wrong = error; });
  const gl = webgpu ? null : renderer.getContext();
  return {
    name: `Three ${T.REVISION}, ${webgpu ? 'WebGPU' : 'WebGL'}`,
    draw({eye, at}) {
      camera.position.set(...eye);
      camera.lookAt(...at);
      renderer.render(scene, camera);
    },
    done: () => webgpu ? renderer.backend.device.queue.onSubmittedWorkDone() : fence(gl),
    async whole() {
      if (wrong) throw wrong;
      if (gl?.isContextLost()) throw new Error('its context is lost');
      return left === 0;
    },
  };
}
