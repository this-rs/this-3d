// Draws what is around an eye, each way that it looks and at each tick, and again with nothing left out. What was left out has
// to have made no difference to the picture, and to have been most of it. Nothing is judged here (`web/scripts/out-of-sight-browser.mjs`).
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {POSITION_MORPH_PROFILE, createAssetCatalog} from '@this-rs/3d/assets';
import {mountSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {Frustum, InstancedMesh, Matrix4, Mesh, Sphere, Vector3} from 'three';
import {around, heading} from './around.mjs';

const [WIDTH, HEIGHT] = [320, 180];
// What the graphics processor is asked to draw, counted where it is asked.
let asked = 0;
for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const proto = WebGL2RenderingContext.prototype, own = proto[name]; proto[name] = function (...args) { asked++; return own.apply(this, args); }; }

/** `rows`: the two sheets, as text. */
export async function open(canvas, rows, options) {
  const catalog = await createAssetCatalog(rows.map(({glb, ...row}) => ({...row, bytes: Uint8Array.from(atob(glb), letter => letter.charCodeAt(0))})), {}, POSITION_MORPH_PROFILE);
  const view = await mountSceneV2WithAssets(canvas, around(options), {assetCatalog: catalog, orbit: false, autoFrame: false}), gl = canvas.getContext('webgl2'), meshes = [], animators = [];
  view.resize(WIDTH, HEIGHT, 1);
  view.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
  for (const {root, clips} of view.assets.values()) { const animator = createAssetAnimator(root, clips, {approvedNames: ['flex']}); animator.play('flex', {atTick: 0}); animators.push(animator); }
  const drawn = () => { asked = 0; view.render(0); const calls = asked, pixels = new Uint8Array(4 * WIDTH * HEIGHT); gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels); return {calls, pixels}; };
  /** What has a point in sight, for certain, and what might: all that is not wholly beyond one side of what is seen. By every point, where Three has it. */
  const byHand = () => {
    const sight = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(view.camera.projectionMatrix, view.camera.matrixWorldInverse)), point = new Vector3(), place = new Matrix4(), told = {inSight: 0, perhaps: 0};
    for (const mesh of meshes) {
      let inside = false, beyond = sight.planes.map(() => true);
      for (let k = 0; k < (mesh.isInstancedMesh ? mesh.count : 1); k++) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, point);
        if (mesh.isInstancedMesh) { mesh.getMatrixAt(k, place); point.applyMatrix4(place); }
        point.applyMatrix4(mesh.matrixWorld);
        const far = sight.planes.map(plane => plane.distanceToPoint(point)); inside ||= far.every(value => value > 0); beyond = beyond.map((held, side) => held && far[side] < 0);
      }
      if (inside) told.inSight++; if (!beyond.some(Boolean)) told.perhaps++;
    }
    return told;
  };
  return {
    meshes: meshes.length,
    /** One way to look, at one tick: draw calls, pixels that are not the same with nothing left out, and what there is to see. */
    look(sector, tick) {
      for (const animator of animators) animator.sample(tick);
      const angle = heading(sector); view.camera.rotation.set(0, -angle, 0); view.camera.updateMatrixWorld(true);
      const one = drawn(), hand = byHand();
      for (const mesh of meshes) mesh.frustumCulled = false; const all = drawn(); for (const mesh of meshes) mesh.frustumCulled = true;
      let apart = 0; for (let k = 0; k < one.pixels.length; k += 4) if (one.pixels[k] !== all.pixels[k] || one.pixels[k + 1] !== all.pixels[k + 1] || one.pixels[k + 2] !== all.pixels[k + 2]) apart++;
      return {calls: one.calls, all: all.calls, apart, ...hand};
    },
    /** From now on each sheet is looked for where it is at this moment, as Three alone does from the first time that it is asked. */
    freeze() { for (const mesh of meshes) if (mesh.isSkinnedMesh || mesh.geometry.morphAttributes.position) Object.defineProperty(mesh, 'boundingSphere', {value: new Sphere().copy(mesh.boundingSphere), configurable: true}); },
    /** From now on, or no longer, what is turned inside something long is looked for in the ball that Three has round it. */
    narrow(held) { for (const mesh of meshes) if (/^(slab|pins)/.test(mesh.name)) { delete mesh.boundingSphere; if (held) { const three = mesh.isInstancedMesh ? new InstancedMesh(mesh.geometry, mesh.material, 0) : new Mesh(mesh.geometry, mesh.material); if (mesh.isInstancedMesh) { three.instanceMatrix = mesh.instanceMatrix; three.count = mesh.count; three.computeBoundingSphere(); } else three.geometry.computeBoundingSphere(); Object.defineProperty(mesh, 'boundingSphere', {value: (three.boundingSphere ?? three.geometry.boundingSphere).clone(), configurable: true}); } } },
    /** What is seen one way, as a picture. */
    picture(sector) { view.camera.rotation.set(0, -heading(sector), 0); view.camera.updateMatrixWorld(true); view.resize(3 * WIDTH, 3 * HEIGHT, 1); view.render(0); const url = canvas.toDataURL('image/png'); view.resize(WIDTH, HEIGHT, 1); return url; },
    drawnBy() { const info = gl.getExtension('WEBGL_debug_renderer_info'); return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); },
    close() { view.dispose(); },
  };
}
