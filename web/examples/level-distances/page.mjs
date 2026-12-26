// What a coarser level changes of a picture by distance, and what a row of statues costs with their levels and without. Nothing
// is judged here (`web/scripts/level-distances.mjs`).
import {createAssetCatalog, assetLevels} from '@this-rs/3d/assets';
import {createAssetLod} from '@this-rs/3d/asset-lod';
import {buildSceneV2, mountSceneV2, prepareSceneAssets} from '@this-rs/3d/scene-v2';
import {createGpuTimer} from '@this-rs/3d/world-profile';
import {Group} from 'three';

const [WIDTH, HEIGHT] = [1280, 720], next = () => new Promise(requestAnimationFrame), middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
const LIGHTS = [{kind: 'hemisphere', skyColor: '#dfe8ff', groundColor: '#6a5a48', intensity: .8}, {kind: 'directional', direction: [-.5, -1, -.6], intensity: 2.2}];
const scene = nodes => ({version: '2', camera: {position: [0, 0, 0], target: [0, 0, -1], fov: 45, near: .1, far: 60}, lights: LIGHTS, nodes});

// What the graphics processor is asked to draw, counted where it is asked.
const asked = {calls: 0, triangles: 0}, proto = WebGL2RenderingContext.prototype;
for (const [name, count, many] of [['drawElements', 1], ['drawArrays', 2], ['drawElementsInstanced', 1, 4], ['drawArraysInstanced', 2, 3]]) { const own = proto[name]; proto[name] = function (...args) { asked.calls++; asked.triangles += args[count] / 3 * (many === undefined ? 1 : args[many]); return own.apply(this, args); }; }

export async function open(canvas, rows, ledger) {
  const catalog = await createAssetCatalog(rows.map(({glb, ...row}) => ({...row, bytes: Uint8Array.from(atob(glb), letter => letter.charCodeAt(0))}))), prepared = await prepareSceneAssets(catalog), {levels, hysteresis} = assetLevels(catalog, 'statue');
  const mount = nodes => { const view = mountSceneV2(canvas, scene(nodes), {assets: prepared}); view.resize(WIDTH, HEIGHT, 1); return view; }, gl = () => canvas.getContext('webgl2');
  function picture(asset, distance) {
    const view = mount([{id: 'one', asset, position: [0, 0, -distance]}]);
    try { view.render(0); const pixels = new Uint8Array(4 * WIDTH * HEIGHT); gl().readPixels(0, 0, WIDTH, HEIGHT, gl().RGBA, gl().UNSIGNED_BYTE, pixels); return pixels; } finally { view.dispose(); }
  }
  return {
    levels: () => levels,
    /** How many pixels the finest covers from there, and how many of the picture another level changes by more than `steps` of 255. */
    changed(asset, distance, steps) {
      const [fine, other, nobody] = [picture('statue', distance), picture(asset, distance), picture('statue', 59.9)], back = nobody.subarray(0, 3); let covered = 0, changed = 0;
      for (let at = 0; at < fine.length; at += 4) {
        const apart = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])), one = fine.subarray(at, at + 3), two = other.subarray(at, at + 3);
        if (apart(one, back) > 2) covered++; if (apart(one, two) > steps) changed++;
      }
      return {covered, changed, share: changed / WIDTH / HEIGHT};
    },
    /** Six statues at those distances, each at the level that its distance asks for, or all at the finest: `frames` of them. */
    async row(distances, withLevels, frames) {
      // Side by side as they go away, so that none hides another.
      const nodes = distances.map((distance, k) => ({id: 's' + k, asset: 'statue', position: [(k - 2.5) * .16 * distance, 0, -distance]})), view = mount(nodes), shown = [];
      // The coarser levels are built aside, where their statues are, and hang from them: six share the points of one.
      const aside = withLevels ? buildSceneV2(scene(distances.flatMap((_, k) => levels.slice(1).map(({asset}) => ({id: `s${k}.${asset}`, asset})))), {assets: prepared}) : null;
      try {
        if (aside) for (const [k, distance] of distances.entries()) {
          const host = view.objects.get('s' + k), fine = new Group(); fine.add(...host.children); host.add(fine);
          const coarser = levels.slice(1).map(({asset, from}) => { const node = aside.objects.get(`s${k}.${asset}`); host.add(node); return {id: asset, node, from}; });
          shown.push(createAssetLod(host, [{id: 'statue', node: fine, from: 0}, ...coarser], {hysteresis}).sample(distance).id);
        }
        const timer = createGpuTimer(gl(), {keep: 1000}), told = []; view.render(0);
        for (let k = 0; k < frames + 60; k++) { await next(); const since = performance.now(); timer.time('row', () => view.render(0)); if (k >= 60) told.push(performance.now() - since); timer.poll(); }
        for (let k = 0; k < 30; k++) { await next(); timer.poll(); }
        const {status, passes} = timer.report(); Object.assign(asked, {calls: 0, triangles: 0}); view.render(0);
        return {shown, ...asked, submit: middle(told), graphics: passes.row ? passes.row.median : status, bytes: ledger?.live().bufferBytes ?? null};
      } finally { aside?.dispose(); view.dispose(); }
    },
    drawnBy() { const info = gl().getExtension('WEBGL_debug_renderer_info'); return info ? gl().getParameter(info.UNMASKED_RENDERER_WEBGL) : gl().getParameter(gl().RENDERER); },
  };
}
