// The world where the figure stands four times, on three pedestals and falling, and who moves each of them: a clip, at a pace of
// its own. The world has their boxes, and hears of no pose.
import {createAssetAnimator} from '../../src/asset-animation.js';
import {POSITION_MORPH_PROFILE, createAssetCatalog} from '../../src/asset-catalog.js';
import {LIGHTS, MATERIALS, PROXY, SCENE as STILL} from '../detailed-figure/stage.mjs';

const HIGH = .46, SUNK = .16;
const pedestal = (id, x, z) => ({id: 'under-' + id, material: 'slab', position: [x, HIGH / 2, z], castsShadow: true, receivesShadow: true, primitive: {kind: 'cylinder', radius: .24, height: HIGH}});
const bust = (id, position, rotation, material) => ({id, asset: 'figure', ...(material && {material}), position, rotation, castsShadow: true, receivesShadow: true}), up = HIGH + PROXY[1] - SUNK;
const STANDS = [['hero', 0, .7, 0], ['left', -1.55, -.5, 26, 'plaster'], ['right', 1.55, -.5, -26, 'bronze']];
export const PACES = {hero: 1, left: .75, right: 1.25, falling: 1.75};
export const SCENE = {...STILL, camera: {position: [0, 1.95, 5.4], target: [0, 1.02, 0], fov: 36}, lights: LIGHTS, materials: MATERIALS, nodes: [STILL.nodes[0],
  ...STANDS.flatMap(([id, x, z, around, material]) => [pedestal(id, x, z), bust(id, [x, up, z], [0, around, 0], material)]), bust('falling', [.15, 3.4, -1.9], [24, 10, 40], 'slate')]};
export const WORLD = {format: 'this.world/1', scene: SCENE, simulation: {bodies: [{id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [6, .1, 6]}},
  ...STANDS.map(([id]) => ({id, mode: 'fixed', shape: {kind: 'box', halfExtents: PROXY}})), {id: 'falling', mode: 'dynamic', shape: {kind: 'box', halfExtents: PROXY}}]}};

/** Who moves the figures of a view: one animator each, that goes on with whatever file the figure is shown from. */
export function animate(view) {
  const animators = Object.fromEntries(Object.entries(PACES).map(([id, speed]) => {
    const {root, clips} = view.assets.get(id), animator = createAssetAnimator(root, clips, {approvedNames: ['look']});
    animator.play('look', {atTick: 0, speed, loop: true});
    return [id, animator];
  }));
  return {animators, sample(tick) { for (const animator of Object.values(animators)) animator.sample(tick); }};
}
/** Where the workshop of this figure is. */
export const WORKSHOP = () => new URL('./workshop.mjs', import.meta.url);
/** The catalogue of a few cooked figures, `{id: parts}`, each of one part: those have shapes. */
export const catalogue = cooked => createAssetCatalog(Object.entries(cooked).map(([id, [part]]) => ({id, ...part, license: 'CC0-1.0', provenance: 'this-3d moving figure'})), {}, POSITION_MORPH_PROFILE);
