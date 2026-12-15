import {deepEqual, equal, notEqual, ok, rejects} from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createIncrementalLevelPackCooker, cookLevelPack, LEVEL_PACK_FORMAT, loadPackedLevel, writeLevelPack} from '@this-rs/3d/level-pack';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';
import {levelPackFixture} from '../support/level-pack-fixture.mjs';

const reordered = value => Array.isArray(value) ? value.map(reordered)
  : value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).reverse().map(key => [key, reordered(value[key])]))
    : value;
const cook = async (fixture, levels = fixture.levels) =>
  cookLevelPack(levels, {assetCatalog: await createAssetCatalog(fixture.assets)});

test('same canonical bytes after a no-op, reordering or an unused source change', async () => {
  const sources = levelPackFixture();
  const first = await cook(sources);
  equal(await cook(sources), first);
  equal(await cook({assets: [...sources.assets].reverse()}, [...sources.levels].reverse().map(reordered)), first);
  equal(await cook(levelPackFixture(1, 3)), first);
  const parsed = JSON.parse(first);
  equal(parsed.format, LEVEL_PACK_FORMAT);
  deepEqual(parsed.assets.map(asset => asset.id), ['marker']);
  equal(parsed.levels.length, 3);
  const loaded = await loadPackedLevel(first, 'empty-lane');
  equal(Object.is(loaded.document.scene.nodes[0].position[0], -0), true);
  deepEqual(loaded.assetCatalog.list(), []);
});

test('a local asset source change invalidates precisely its dependants', async () => {
  const initial = JSON.parse(await cook(levelPackFixture()));
  const edited = JSON.parse(await cook(levelPackFixture(2)));
  notEqual(initial.assets[0].sha256, edited.assets[0].sha256);
  const touched = edited.levels.filter((level, index) => level.sha256 !== initial.levels[index].sha256);
  deepEqual(touched.map(level => level.id), ['relay', 'training-yard']);
  deepEqual(edited.levels[0], initial.levels[0]);
});

test('cooked data opens in the actual headless World and renderer', async () => {
  const text = await cook(levelPackFixture());
  const level = await loadPackedLevel(text, 'training-yard');
  const world = await createWorld(level.document, {assetCatalog: level.assetCatalog});
  const built = await buildSceneV2WithAssets(level.document.scene, {assetCatalog: level.assetCatalog});
  try {
    const start = world.pose('ball').position[1];
    for (let i = 0; i < 10; i++) world.step();
    equal(world.tick, 10);
    ok(world.pose('ball').position[1] < start);
    deepEqual(built.objects.get('beacon').position.toArray(), [1, 0, 0]);
    equal(built.assets.get('beacon').root.children.length > 0, true);
    deepEqual(level.assetCatalog.list().map(asset => asset.id), ['marker']);
  } finally {built.dispose(); world.dispose();}
});

test('late invalid cook preserves previous on-disk bytes and leaves no staging directory', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'this-level-pack-test-'));
  t.after(() => rm(scratch, {recursive: true, force: true}));
  const path = join(scratch, 'level.json');
  const {assets, levels} = levelPackFixture();
  const assetCatalog = await createAssetCatalog(assets);
  await writeLevelPack(path, levels, {assetCatalog});
  const first = await readFile(path, 'utf8');
  await writeLevelPack(path, levels, {assetCatalog});
  equal(await readFile(path, 'utf8'), first);
  const invalid = structuredClone(levels);
  invalid[0].document.simulation.bodies[0].id = 'missing';
  await rejects(writeLevelPack(path, invalid, {assetCatalog}), /body|node/i);
  equal(await readFile(path, 'utf8'), first);
  deepEqual(await readdir(scratch), ['level.json']);
  const changed = levelPackFixture(2);
  await writeLevelPack(path, changed.levels, {assetCatalog: await createAssetCatalog(changed.assets)});
  notEqual(await readFile(path, 'utf8'), first);
  deepEqual(await readdir(scratch), ['level.json']);
});

test('noncanonical, tampered, unsupported or unapproved data fail closed', async () => {
  const input = levelPackFixture();
  const text = await cook(input);
  await rejects(loadPackedLevel(text + ' ', 'training-yard'), /canonical pack/);
  await rejects(loadPackedLevel(text.replace('this.level-pack/1', 'this.level-pack/9'), 'training-yard'), /format/);
  await rejects(loadPackedLevel(text.replace('Training yard', 'Training void'), 'training-yard'), /level digest mismatch/);
  const b64 = JSON.parse(text).assets[0].base64;
  const replacement = (b64[0] === 'A' ? 'B' : 'A') + b64.slice(1);
  await rejects(loadPackedLevel(text.replace(b64, replacement), 'training-yard'), /asset hash mismatch/);
  await rejects(loadPackedLevel(text, 'unknown'), /unknown level ID/);
  await rejects(cookLevelPack(input.levels), /approved host asset catalog/);
  const invalid = structuredClone(input.levels);
  invalid[0].document.scene.nodes[1].position[0] = NaN;
  await rejects(cook({assets: input.assets, levels: invalid}), /non-finite number/);
});

test('incremental admission revalidates exactly the levels affected by a shared GLB edit', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'this-incremental-level-pack-'));
  t.after(() => rm(scratch, {recursive: true, force: true}));
  const path = join(scratch, 'level.json');
  const cooker = createIncrementalLevelPackCooker();
  const sources = levelPackFixture();
  const original = {assetCatalog: await createAssetCatalog(sources.assets)};
  const before = await cooker.write(path, sources.levels, original);
  deepEqual(before.validated, ['empty-lane', 'relay', 'training-yard']);
  deepEqual(before.reused, []);
  const noOp = await cooker.cook([...sources.levels].reverse().map(reordered), original);
  equal(noOp.text, before.text);
  deepEqual(noOp.validated, []);
  deepEqual(noOp.reused, before.validated);
  const changed = levelPackFixture(2);
  const options = {assetCatalog: await createAssetCatalog(changed.assets)};
  const invalid = structuredClone(changed.levels);
  invalid.find(level => level.id === 'training-yard').document.simulation.bodies[0].id = 'missing';
  await rejects(cooker.write(path, invalid, options), /body|node/i);
  equal(await readFile(path, 'utf8'), before.text);
  const live = await loadPackedLevel(await readFile(path, 'utf8'), 'training-yard');
  const world = await createWorld(live.document, {assetCatalog: live.assetCatalog});
  try { world.step(); equal(world.tick, 1); } finally { world.dispose(); }
  const after = await cooker.write(path, changed.levels, options);
  deepEqual(after.reused, ['empty-lane']);
  // Relay was prepared before training-yard failed, but not published to the cache.
  deepEqual(after.validated, ['relay', 'training-yard']);
  equal(after.text, await cookLevelPack(changed.levels, options));
  equal(await readFile(path, 'utf8'), after.text);
  const done = await cooker.cook(changed.levels, options);
  deepEqual(done.validated, []);
  deepEqual(done.reused, before.validated);
  deepEqual(await readdir(scratch), ['level.json']);
});

test('incremental cache rejects concurrent calls and does not commit after an IO failure', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'this-incremental-level-pack-failure-'));
  t.after(() => rm(scratch, {recursive: true, force: true}));
  const fixture = levelPackFixture();
  const options = {assetCatalog: await createAssetCatalog(fixture.assets)};
  const cooker = createIncrementalLevelPackCooker();
  const invalidParent = cooker.write(join(scratch, 'missing', 'level.json'), fixture.levels, options);
  await Promise.all([
    rejects(invalidParent, /ENOENT/),
    rejects(cooker.cook(fixture.levels, options), /already in progress/),
  ]);
  const retry = await cooker.cook(fixture.levels, options);
  deepEqual(retry.validated, ['empty-lane', 'relay', 'training-yard']);
  deepEqual(retry.reused, []);
});
