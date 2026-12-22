// Writes the scenes of the lit reference where the Rust tracer reads them,
// and what the law of matter and light says of ten of them. `--check` fails
// when a stored file is stale. The tracer's own image of the matte scenes and
// of the glass is written by
// `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test lit_reference`.
import {readFileSync, writeFileSync} from 'node:fs';
import {absent, finishes} from './finishes.mjs';
import {effectCases, glassFrame, interior, kindsFrame, litFrames, litOracle, matterFrames, COLOUR_UNIT, DEPTH_UNIT, HEIGHT, WIDTH} from './lit.mjs';

export const scenesUrl = new URL('../../../crates/optics/tests/fixtures/lit-reference-scenes.json', import.meta.url);
export const matterUrl = new URL('../../../crates/optics/tests/fixtures/matter-reference.json', import.meta.url);
export const tracerUrl = new URL('../../../crates/optics/tests/fixtures/lit-reference-tracer.json', import.meta.url);
export const scenesText = () => JSON.stringify({width: WIDTH, height: HEIGHT, depthUnit: DEPTH_UNIT, colourUnit: COLOUR_UNIT,
  frames: litFrames(), kinds: kindsFrame(), glass: glassFrame(), effects: effectCases(),
  finishes: finishes().map(({name, scene}) => ({name, scene})), absent}) + '\n';
/** Pixels of an oracle away from every silhouette and every edge of a shadow. */
export const settled = ({ids, lit}, width, height) => {
  const inside = interior(ids, width, height), even = interior(lit.map(value => value ? 1 : 2), width, height);
  return ids.map((id, index) => id > 0 && inside[index] && even[index]);
};
/** Every other pixel of every other row, where one surface and one state of the light fill the neighbourhood: metals with the scene they mirror. */
export const matterText = () => JSON.stringify({width: WIDTH, height: HEIGHT, colourUnit: COLOUR_UNIT, frames: matterFrames().map(({name, scene}) => {
  const oracle = litOracle(scene, WIDTH, HEIGHT, {}, {mirror: true}), good = settled(oracle, WIDTH, HEIGHT), points = [];
  for (let index = 0; index < WIDTH * HEIGHT; index++) if (good[index] && index % WIDTH % 2 === 0 && (index / WIDTH | 0) % 2 === 0) points.push(index);
  return {name, scene, points, colour: points.flatMap(index => oracle.rgb[index].map(value => Math.round(value / COLOUR_UNIT)))};
})}) + '\n';

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  for (const [url, text] of [[scenesUrl, scenesText()], [matterUrl, matterText()]]) {
    if (process.argv.includes('--check')) {
      if (readFileSync(url, 'utf8') !== text) { console.error(url.pathname.split('/').at(-1) + ' is stale'); process.exit(1); }
    } else writeFileSync(url, text);
  }
  console.log(`${process.argv.includes('--check') ? 'checked' : 'wrote'} ${litFrames().length} lit frames, ${matterFrames().length} frames of light and matter, one of every primitive, one of glass, ${effectCases().cases.length} effect cases and ${finishes().length} finishes`);
}
