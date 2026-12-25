import * as THREE from 'three/webgpu';
import {builtinIndirectDiffuseContext, mrt, normalView, packNormalToRGB, pass, rtt, sample, screenUV, unpackRGBToNormal, vec3, vec4, velocity, velocityViewZ} from 'three/tsl';
import {reprojectedBeauty} from 'three/addons/tsl/display/ReprojectedBeautyNode.js';
import {ssgi} from 'three/addons/tsl/display/SSGINode.js';
import {traa} from 'three/addons/tsl/display/TRAANode.js';

/**
 * Three, by the steps of its own example `webgpu_postprocessing_ssgi`: what is seen first, then the light that goes on, traced on the screen
 * through the picture of the frame before, then the picture with that light in it, then one made of many.
 */
export async function open(canvas, room, {bounced, slices = 1, steps = 8, intensity = 8, radius = 2.5, thickness = 0.25, bias = -0.0005}) {
  const renderer = new THREE.WebGPURenderer({canvas, antialias: false});
  await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw new Error('Three has no WebGPU here');
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(room.fov, canvas.width / canvas.height, room.near, 100), color = c => new THREE.Color(...c);
  camera.position.set(...room.eye);
  camera.lookAt(...room.at);
  scene.add(new THREE.HemisphereLight(color(room.above), color(room.below), 1));
  const sun = new THREE.DirectionalLight(color(room.sunlight), 1);
  sun.position.set(...room.sun).multiplyScalar(12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 0.5, far: 24});
  sun.shadow.bias = bias;
  scene.add(sun, sun.target);
  for (const {positions, normals, rows: r, color: own} of room.parts) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({color: color(own), roughness: 1, metalness: 0}));
    mesh.matrixAutoUpdate = false;
    mesh.matrix.set(...r, 0, 0, 0, 1);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }
  const pipeline = new THREE.RenderPipeline(renderer);
  const first = pass(scene, camera, {type: THREE.UnsignedByteType});
  first.setMRT(mrt({output: packNormalToRGB(normalView), velocity: vec3(velocity, velocityViewZ)}));
  const depth = first.getTextureNode('depth'), normal = first.getTextureNode(), moved = first.getTextureNode('velocity');
  first.getTexture('velocity').type = THREE.HalfFloatType;
  const beauty = pass(scene, camera), picture = beauty.getTextureNode('output');
  if (bounced) {
    const gi = ssgi(rtt(reprojectedBeauty(beauty, first)), depth, sample(uv => unpackRGBToNormal(normal.sample(uv))), camera);
    gi.sliceCount.value = slices;
    gi.stepCount.value = steps;
    gi.giIntensity.value = intensity;
    gi.radius.value = radius;
    gi.thickness.value = thickness;
    beauty.contextNode = builtinIndirectDiffuseContext(vec4(gi.getGINode().sample(screenUV).rgb.mul(Math.PI), gi.getAONode().sample(screenUV).r.oneMinus()));
  }
  pipeline.outputNode = traa(picture, depth, moved, camera);
  return {
    name: `Three ${THREE.REVISION}, WebGPU, ${bounced ? 'SSGI' : 'no light that goes on'}`,
    draw() { pipeline.render(); },
    done: () => renderer.backend.device.queue.onSubmittedWorkDone(),
  };
}
