// A person made for a scene (`"for": "scene"`), handed to the asset catalogue and the scene rules of this-3d as they are: they were written
// without knowing how it is made, and are not loosened for it.
//   node scripts/check-person-in-scene.mjs <person.glb>
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createAssetCatalog, POSITION_MORPH_PROFILE} from '../web/src/asset-catalog.js';
import {validateSceneV2} from '../web/src/scene-schema.js';

const file = process.argv[2];
assert.ok(file, 'usage: node scripts/check-person-in-scene.mjs <person.glb>');
const bytes = new Uint8Array(await readFile(file));
const sha256 = createHash('sha256').update(bytes).digest('hex');
const record = {id: 'someone', sha256, license: 'MIT AND Apache-2.0', provenance: 'this-3d-people', bytes};
const assetCatalog = await createAssetCatalog([record], {}, POSITION_MORPH_PROFILE);
const person = assetCatalog.metadata('someone');
for (const clip of ['rest', 'joy', 'anger', 'sorrow']) assert.ok(person.clips.includes(clip), 'no clip ' + clip);
assert.equal(person.joints, 87, 'the joints of a body, and those inside its limbs that share out a twist');
assert.ok(person.bounds.max[1] > 1.4 && person.bounds.min[1] > -0.01, 'it stands on the ground');
const measured = Object.fromEntries(['bytes', 'vertices', 'triangles', 'decodedBytes', 'texturePixels'].map(field => [field, person[field]]));
console.log('Measured asset allocation:', JSON.stringify(measured));

const scene = count => ({version: '2', nodes: Array.from({length: count}, (_, i) => ({id: 'person-' + i, asset: 'someone', position: [i, 0, 0]}))});
let held = 0;
let refusal = null;
try {
  for (let n = 1; n <= 8; n++) {validateSceneV2(scene(n), {assetCatalog}); held = n;}
} catch (error) {
  if (!/budget exceeded/.test(error.message)) throw error;
  refusal = error.message;
  console.log(`Scene placement ${held + 1} refused: ${refusal}`);
}
assert.ok(held >= 3, `a scene holds only ${held}: ${refusal ?? 'no refusal recorded'}; measured ${JSON.stringify(measured)}`);
console.log(`${file}: admitted, ${person.triangles} triangles, ${person.vertices} vertices, ${(person.bytes / 1048576).toFixed(1)} MiB; a scene holds ${held === 8 ? '8 or more' : held}`);
