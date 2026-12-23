// Writes the scenes of the same-picture witness where the Rust tracer reads them, the sums of the textures that a page hands
// to its graphics processor, and what the page works out by itself of skies and tones. `--check` fails when a file is stale. The tracer's own pictures are written by
// `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test same_picture`.
import {readFileSync, writeFileSync} from 'node:fs';
import {proceduralPixels} from '../../src/procedural-texture.js';
import {skyLight, skyOf, sunLamp} from '../../src/sky.js';
import {toneCurve} from '../../src/tone-curve.js';
import {HEIGHT, PATTERNS, UNIT, USAGES, WIDTH, frames, sum} from './scenes.mjs';

const fixture = name => new URL('../../../crates/optics/tests/fixtures/' + name, import.meta.url);
export const scenesUrl = fixture('same-picture-scenes.json'), airUrl = fixture('air-reference.json');
export const scenesText = () => JSON.stringify({width: WIDTH, height: HEIGHT, unit: UNIT, frames: frames(),
  textures: PATTERNS.map(procedural => ({procedural, sums: Object.fromEntries(USAGES.map(usage => [usage, sum(proceduralPixels(procedural, usage))]))}))}) + '\n';

/** The skies and the tones of those scenes: light by its way, with the disc of the sun and without, and light as it is shown. */
export function airText() {
  const said = kind => [...new Map(frames().map(({scene}) => scene.environment?.[kind]).filter(value => value !== undefined).map(value => [JSON.stringify(value), value])).values()];
  const short = value => Number(value.toPrecision(10)), ways = Array.from({length: 48}, (_, k) => { const y = 1 - (2 * k + 1) / 48, flat = Math.sqrt(1 - y * y), turn = 2.399963229728653 * k; return [flat * Math.cos(turn), y, flat * Math.sin(turn)]; });
  const sky = document => {
    const sky = skyOf(document), lamp = sunLamp(sky), near = lamp ? [0, .5, .92, .96, 1.5].map(k => { const [x, y, z] = lamp.toward, bent = [x + k * .0093, y, z], long = Math.hypot(...bent); return bent.map(value => value / long); }) : [];
    return {sky: document, sun: lamp && {toward: lamp.toward, power: lamp.power.map(short)}, light: [...ways, [1, 0, 0], [0, 1, 0], [0, -1, 0], ...near].map(way => [way, skyLight(sky, way).map(short), skyLight(sky, way, 0).map(short)])};
  };
  const lights = [.0003, .004, .02, .1, .18, .5, .9, 1.4, 3, 9].flatMap(value => [[value, value, value], [value, value / 3, value / 20], [0, value / 9, value]]);
  const tone = toneMapping => ({toneMapping, exposure: 1.3, light: lights.map(light => [light, toneCurve({toneMapping, exposure: 1.3}, light).map(short)])});
  return JSON.stringify({skies: said('sky').filter(skyOf).map(sky), tones: said('toneMapping').map(tone)}) + '\n';
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const check = process.argv.includes('--check');
  for (const [url, text] of [[scenesUrl, scenesText()], [airUrl, airText()]]) {
    if (!check) writeFileSync(url, text);
    else if (readFileSync(url, 'utf8') !== text) { console.error(url.pathname + ' is stale'); process.exit(1); }
  }
  console.log(`${check ? 'checked' : 'wrote'} ${frames().length} scenes and ${PATTERNS.length} textures`);
}
