// Writes the scenes of the same-picture witness where the Rust tracer reads them, the sums of the textures that a page hands
// to its graphics processor, what the page works out by itself of skies and tones, and what it writes of a scene for the law of
// rays. `--check` fails when a file is stale. The tracer's own pictures are written by
// `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test same_picture`.
import {readFileSync, writeFileSync} from 'node:fs';
import {proceduralPixels} from '../../src/procedural-texture.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createRays} from '../../src/rays-scene.js';
import {finishesOf, toldOf} from '../../src/rays-view.js';
import {orthographicFrustum} from '../../src/camera.js';
import {buildSceneV2, prepareSceneAssets} from '../../src/scene-v2.js';
import {skyLight, skyOf, sunLamp} from '../../src/sky.js';
import {toneCurve} from '../../src/tone-curve.js';
import {assets} from './assets.mjs';
import {HEIGHT, PATTERNS, UNIT, USAGES, WIDTH, frames, sum} from './scenes.mjs';

const fixture = name => new URL('../../../crates/optics/tests/fixtures/' + name, import.meta.url);
export const scenesUrl = fixture('same-picture-scenes.json'), airUrl = fixture('air-reference.json'), raysUrl = fixture('rays-reference.json');
export const scenesText = () => JSON.stringify({width: WIDTH, height: HEIGHT, unit: UNIT, assets: assets(), frames: frames(),
  textures: PATTERNS.map(procedural => ({procedural, sums: Object.fromEntries(USAGES.map(usage => [usage, sum(proceduralPixels(procedural, usage))]))}))}) + '\n';

/** What their asset nodes show. */
export const catalogue = () => createAssetCatalog(assets().map(({glb, ...row}) => ({...row, license: 'CC0-1.0', provenance: 'this-3d', bytes: new Uint8Array(Buffer.from(glb, 'base64'))})));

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

/** Some of those scenes as `rays-shader.js` reads them: every solid, every matter, every lamp and all that a ray goes through, four numbers a row, what a view of them is told, and each pass of their finishes. */
const WRITTEN = ['matters', 'wrapped-ahead', 'embossed-above', 'projected-ahead', 'layered', 'painted-front', 'cut', 'fog-between', 'lit-by-day', 'clear-rough', 'placed', 'glass-within', 'glass-shapes', 'level-solids', 'lit-by-one-colour', 'fog-dense', 'finish-all', 'finish-trail', 'finish-occlusion-level',
  'effect-sparks', 'effect-puffs', 'effect-beads-level', 'effect-laid', 'effect-signs', 'effect-water', 'effect-mist', 'effect-shells', 'effect-trail', 'effect-budget', 'effect-finished', 'effect-mirrored', 'effect-through-glass', 'shade-soft', 'shade-within-hard', 'asset-worn'];
export async function raysText() {
  const prepared = await prepareSceneAssets(await catalogue());
  const written = ({name, scene, time = 0, before = []}) => {
    const built = buildSceneV2(scene, {assets: prepared}), {camera} = built, moment = then => { built.scene.updateMatrixWorld(true); built.effects?.update(then, built.camera); };
    if (camera.isPerspectiveCamera) camera.aspect = WIDTH / HEIGHT; else Object.assign(camera, orthographicFrustum(scene.camera, WIDTH, HEIGHT));
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    for (const {id, position, time: then = time} of [before].flat()) { const {position: place} = built.objects.get(id), was = place.toArray(); place.fromArray(position); moment(then); place.fromArray(was); }
    moment(time); built.scene.updateMatrixWorld(true);
    const short = value => Number(value.toPrecision(8)), rays = createRays(scene, built.objects, built.scene, {effects: built.effects}), features = rays.update(), view = toldOf(scene, built, rays, {width: WIDTH, height: HEIGHT}), list = value => typeof value === 'number' ? [short(value)] : Array.from(value, short), {raData, raFrom, raMany, raClear, raOver, raPlaces} = rays.set, {data} = raData.value.image;
    const [solids, , matters, lamps] = raFrom.value, [, clear, lit] = raMany.value, [through, tree, many, rest] = raOver.value, rows = (first, many) => Array.from({length: many}, (_, k) => Array.from(data.subarray(4 * (first + k), 4 * (first + k + 1)), short));
    // Where each list starts is each one's own.
    const layers = rows(through, 4 * many).map((row, k) => k % 4 === 0 && [3, 4].includes(row[3]) ? [row[0] - through, ...row.slice(1)] : row);
    // Which squares are in each place of the picture: how many places in a row have the same ones, and these.
    const [first, across, up] = raPlaces.value, places = [];
    for (let k = 0; first && k < across * up; k++) {
      const at = 4 * first + 2 * k, list = Array.from(data.subarray(data[at], data[at] + data[at + 1])), last = places.at(-1);
      if (last?.slice(1).join() === list.join()) last[0]++; else places.push([1, ...list]);
    }
    const told = {name, features, solids: rows(solids, raClear.value - solids), matters: rows(matters, lamps - matters), lamps: rows(lamps, 4 * lit), layers, parts: rest ? rows(through + 4 * many, rest - through - 4 * many) : [], turns: tree > 0, clear: rows(raClear.value, Math.ceil(clear / 4)).flat().slice(0, clear), places,
      uniforms: view.filter(([name]) => !['raFrom', 'raClear', 'raOver', 'raPlaces'].includes(name)).map(([name, value]) => [name, name === 'raEven' ? Array.from(value) : list(value)]),
      passes: finishesOf(scene, view, {width: WIDTH, height: HEIGHT, seconds: time}).map(({program, reads, told, writes, size}) => ({program, reads: Object.entries(reads), told: told.map(([name, value]) => [name, list(value)]), writes, size}))};
    rays.dispose(); built.dispose();
    return told;
  };
  return JSON.stringify({scenes: frames().filter(({name}) => WRITTEN.includes(name)).map(written)}) + '\n';
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const check = process.argv.includes('--check');
  for (const [url, text] of [[scenesUrl, scenesText()], [airUrl, airText()], [raysUrl, await raysText()]]) {
    if (!check) writeFileSync(url, text);
    else if (readFileSync(url, 'utf8') !== text) { console.error(url.pathname + ' is stale'); process.exit(1); }
  }
  console.log(`${check ? 'checked' : 'wrote'} ${frames().length} scenes and ${PATTERNS.length} textures`);
}
