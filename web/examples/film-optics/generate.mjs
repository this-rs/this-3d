// Writes the scenes of the film reference where the Rust tracer reads them.
// `--check` fails when the stored file is stale. The tracer's own image of
// these scenes is written by `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test film_reference`.
import {readFileSync, writeFileSync} from 'node:fs';
import {filmReference, COLOUR_UNIT, DEPTH_UNIT, HEIGHT, WIDTH} from './film.mjs';

export const scenesUrl = new URL('../../../crates/optics/tests/fixtures/film-reference-scenes.json', import.meta.url);
export const tracerUrl = new URL('../../../crates/optics/tests/fixtures/film-reference-tracer.json', import.meta.url);
export const scenesText = () => JSON.stringify({width: WIDTH, height: HEIGHT, depthUnit: DEPTH_UNIT, colourUnit: COLOUR_UNIT, ...filmReference()}) + '\n';

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const text = scenesText();
  if (process.argv.includes('--check')) {
    if (readFileSync(scenesUrl, 'utf8') !== text) { console.error('film-reference-scenes.json is stale'); process.exit(1); }
  } else writeFileSync(scenesUrl, text);
  console.log(`${process.argv.includes('--check') ? 'checked' : 'wrote'} ${filmReference().frames.length} film frames`);
}
