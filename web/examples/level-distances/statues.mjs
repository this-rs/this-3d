// One statue at three levels, and from how far the coarser ones may stand for it. The distances are measured, not wished:
// `page.mjs` draws one level in the place of another, from nearer and nearer, on a window of 1280 by 720 that opens by 45 degrees.
import {createHash} from 'node:crypto';
import {relief} from '../../support/relief.mjs';

/** The first of `DISTANCES` from which the picture hardly changes when a level takes over, on every engine and machine where it was measured. */
export const FROM = {medium: 18, far: 36};
/** Hardly: fewer pixels of the picture than one in ten thousand, 92 of them, by more than so many steps of 255. */
export const CHANGED = 1e-4, STEPS = 8;
export const DISTANCES = [2, 3, 4.5, 6.5, 9, 13, 18, 26, 36, 50];
/** Six statues, each further than the one before: as many as a scene may have of the finest, 320,000 triangles. */
export const ROW = [2, 6, 20, 28, 40, 50];

export function statues() {
  const row = (id, glb, more = {}) => ({id, glb: Buffer.from(glb).toString('base64'), sha256: createHash('sha256').update(glb).digest('hex'), license: 'CC0-1.0', provenance: 'this-3d, support/relief.mjs', ...more});
  return [row('statue', relief(128, 197), {collider: {kind: 'sphere', radius: .2}, lod: {levels: [{asset: 'statue.medium', from: FROM.medium}, {asset: 'statue.far', from: FROM.far}]}}), row('statue.medium', relief(64, 99)), row('statue.far', relief(32, 49))];
}
