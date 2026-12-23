// Writes the scenes of the same-picture witness where the Rust tracer reads them, and the sums of the textures that a page
// hands to its graphics processor. `--check` fails when the stored file is stale. The tracer's own pictures are written by
// `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test same_picture`.
import {readFileSync, writeFileSync} from 'node:fs';
import {proceduralPixels} from '../../src/procedural-texture.js';
import {HEIGHT, PATTERNS, UNIT, USAGES, WIDTH, frames, sum} from './scenes.mjs';

export const scenesUrl = new URL('../../../crates/optics/tests/fixtures/same-picture-scenes.json', import.meta.url);
export const scenesText = () => JSON.stringify({width: WIDTH, height: HEIGHT, unit: UNIT, frames: frames(),
  textures: PATTERNS.map(procedural => ({procedural, sums: Object.fromEntries(USAGES.map(usage => [usage, sum(proceduralPixels(procedural, usage))]))}))}) + '\n';

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const text = scenesText(), check = process.argv.includes('--check');
  if (!check) writeFileSync(scenesUrl, text);
  else if (readFileSync(scenesUrl, 'utf8') !== text) { console.error('same-picture-scenes.json is stale'); process.exit(1); }
  console.log(`${check ? 'checked' : 'wrote'} ${frames().length} scenes and ${PATTERNS.length} textures`);
}
