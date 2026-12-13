import {readFile} from 'node:fs/promises';
import {loadPackedLevel, writeLevelPack} from '@this-rs/3d/level-pack';
import {worldOptions} from './fixture.mjs';

/** Explicit host admission of a copied browser export. No transform fixes. */
export async function cookExport(path, text) {
  const scene = JSON.parse(text);
  await writeLevelPack(path, [{id: 'corridor', document: {...worldOptions, scene}}]);
  const bytes = await readFile(path, 'utf8');
  return {bytes, document: (await loadPackedLevel(bytes, 'corridor')).document};
}
