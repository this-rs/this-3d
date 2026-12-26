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
import {VertexData} from '@babylonjs/core/Meshes/mesh.vertexData.js';
import {ShadowGenerator} from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import {GIRSM} from '@babylonjs/core/Rendering/GlobalIllumination/giRSM.js';
import {GIRSMManager} from '@babylonjs/core/Rendering/GlobalIllumination/giRSMManager.js';
import {ReflectiveShadowMap} from '@babylonjs/core/Rendering/reflectiveShadowMap.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import '@babylonjs/core/Rendering/geometryBufferRendererSceneComponent.js';
import '@babylonjs/core/Engines/WebGPU/Extensions/index.js';
import {fence} from './support.js';

/** Babylon, by its global illumination from what the sun falls on: that lights all else, once. */
export async function open(canvas, room, {webgpu, bounced, samples = 512, radius = 0.4, intensity = 0.2, edge = 0.05, ratio = 2, map = 512, noise = 200, bias = 0.0005}) {
  let engine;
  if (webgpu) {
    engine = new WebGPUEngine(canvas, {antialias: false, powerPreference: 'high-performance'});
    await engine.initAsync();
  } else engine = new Engine(canvas, false, {powerPreference: 'high-performance'});
  const scene = new Scene(engine), color = ([r, g, b]) => new Color3(r, g, b);
  scene.clearColor = new Color4(0, 0, 0, 1);
  // Its own way round, in which this light was made: the room as a mirror has it, seen in that mirror.
  const there = ([x, y, z]) => new Vector3(x, y, -z), turned = list => list.map((x, k) => k % 3 === 2 ? -x : x);
  const camera = new FreeCamera('eye', there(room.eye), scene);
  Object.assign(camera, {fov: room.fov * Math.PI / 180, minZ: room.near, maxZ: 100});
  camera.setTarget(there(room.at));
  const sun = new DirectionalLight('sun', there(room.sun).scale(-1), scene);
  sun.position = there(room.sun).scale(12);
  sun.diffuse = color(room.sunlight);
  const sky = new HemisphericLight('sky', new Vector3(0, 1, 0), scene);
  sky.diffuse = color(room.above);
  sky.groundColor = color(room.below);
  // A sky of the same colours lights a physical matter here π times as much as it does in Three.
  sky.intensity = 1 / Math.PI;
  const shadows = new ShadowGenerator(2048, sun);
  Object.assign(shadows, {usePercentageCloserFiltering: true, bias});
  const meshes = room.parts.map(({positions, normals, rows: r, color: own}, k) => {
    const mesh = new Mesh('part ' + k, scene), data = new VertexData(), material = new PBRMaterial('matter ' + k, scene);
    Object.assign(data, {positions: turned(positions), normals: turned(normals), indices: positions.slice(0, positions.length / 3).map((_, i) => i)});
    data.applyToMesh(mesh);
    mesh.freezeWorldMatrix(Matrix.FromValues(r[0], r[4], -r[8], 0, r[1], r[5], -r[9], 0, -r[2], -r[6], r[10], 0, r[3], r[7], -r[11], 1));
    Object.assign(material, {albedoColor: color(own), roughness: 1, metallic: 0, sideOrientation: 1});
    mesh.material = material;
    mesh.receiveShadows = true;
    shadows.addShadowCaster(mesh);
    return mesh;
  });
  if (bounced) {
    const size = {width: canvas.width, height: canvas.height}, seen = new ReflectiveShadowMap(scene, sun, {width: map, height: map});
    meshes.forEach(mesh => seen.addMesh(mesh));
    const gi = Object.assign(new GIRSM(seen), {numSamples: samples, radius, intensity, edgeArtifactCorrection: edge, noiseFactor: noise});
    const manager = new GIRSMManager(scene, size, {width: Math.floor(size.width / ratio), height: Math.floor(size.height / ratio)}, 2048);
    manager.addGIRSM(gi);
    manager.addMaterial();
    manager.enable = true;
  }
  let ready = false;
  scene.whenReadyAsync().then(() => { ready = true; });
  return {
    name: `Babylon ${Engine.Version}, ${webgpu ? 'WebGPU' : 'WebGL'}, ${bounced ? 'RSM' : 'no light that goes on'}`,
    draw() { engine.beginFrame(); scene.render(); engine.endFrame(); },
    ready: () => ready,
    done: () => webgpu ? engine._device.queue.onSubmittedWorkDone() : fence(engine._gl),
  };
}
