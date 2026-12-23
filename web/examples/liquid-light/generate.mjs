// Writes the frames of the liquid's light where the Rust tracer reads them, with what the laws say of them.
// `--check` fails when the stored file is stale. The tracer's own image of these frames is written by
// `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test liquid_light`.
import {readFileSync, writeFileSync} from 'node:fs';
import {liquidLight} from './scenes.mjs';

export const scenesUrl = new URL('../../../crates/optics/tests/fixtures/liquid-light-scenes.json', import.meta.url);
export const tracerUrl = new URL('../../../crates/optics/tests/fixtures/liquid-light-tracer.json', import.meta.url);
export const scenesText = () => JSON.stringify(liquidLight()) + '\n';

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const text = scenesText();
  if (process.argv.includes('--check')) {
    if (readFileSync(scenesUrl, 'utf8') !== text) { console.error('liquid-light-scenes.json is stale'); process.exit(1); }
  } else writeFileSync(scenesUrl, text);
  console.log(`${process.argv.includes('--check') ? 'checked' : 'wrote'} ${liquidLight().frames.length} frames of the liquid's light`);
}
