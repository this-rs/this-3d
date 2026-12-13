import {readFile} from 'node:fs/promises';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {loadPackedLevel, writeLevelPack} from '@this-rs/3d/level-pack';
import {createWorld} from '@this-rs/3d/world';
import {levelPackFixture} from '../support/level-pack-fixture.mjs';

const path = process.argv[2];
if (!path) throw new Error('Usage: node web/examples/level-pack.mjs output.json');
const {assets, levels} = levelPackFixture();
const assetCatalog = await createAssetCatalog(assets);
await writeLevelPack(path, levels, {assetCatalog});
const level = await loadPackedLevel(await readFile(path, 'utf8'), 'training-yard');
const world = await createWorld(level.document, {assetCatalog: level.assetCatalog});
try {
  world.step();
  console.log(JSON.stringify({fingerprint: level.fingerprint, tick: world.tick, ball: world.pose('ball')}));
} finally {
  world.dispose();
}
