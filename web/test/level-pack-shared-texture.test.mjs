import {deepEqual, equal, notEqual, ok, rejects} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {cookLevelPack, createIncrementalLevelPackCooker, LEVEL_PACK_FORMAT, loadPackedLevel,
  POSITION_MORPH_LEVEL_PACK_FORMAT, SHARED_TEXTURE_LEVEL_PACK_FORMAT as SHARED} from '@this-rs/3d/level-pack';
import {createWorld} from '@this-rs/3d/world';
import {noisePng, sharedTextureFixture, texturedQuad} from '../support/shared-texture-fixture.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const options = async fixture => ({assetCatalog: await createAssetCatalog(fixture.assets), format: SHARED});
const occurrences = (text, needle) => text.split(needle).length - 1;
// Re-serialise an edited pack the way the cooker does for these fixtures:
// sorted keys, no -0 and no non-finite numbers are involved.
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : value !== null && typeof value === 'object'
    ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
    : JSON.stringify(value);
const edited = (text, change) => {
  const pack = JSON.parse(text);
  change(pack);
  return canonical(pack) + '\n';
};

test('two assets share one texture: stored once, typed, and rebuilt to the approved bytes', async () => {
  const fixture = sharedTextureFixture();
  const planks = digest(fixture.planks), glow = digest(fixture.glow);
  const text = await cookLevelPack(fixture.levels, await options(fixture));
  const pack = JSON.parse(text);
  equal(pack.format, SHARED);
  // The typed texture records are exactly the two source PNGs, each carried once.
  deepEqual(pack.textures.map(texture => texture.sha256), [glow, planks].sort());
  for (const [id, png] of [[planks, fixture.planks], [glow, fixture.glow]]) {
    equal(pack.textures.find(texture => texture.sha256 === id).base64, png.toString('base64'));
    equal(occurrences(text, png.toString('base64')), 1);
  }
  const references = id => pack.assets.find(asset => asset.id === id).parts.flatMap(part => part.texture ?? []);
  deepEqual(references('crate'), [planks]);
  deepEqual(references('barrel'), [planks]);
  deepEqual(references('lamp'), [glow]);
  deepEqual(references('sign'), [glow, planks]);
  // Independent reassembly: concatenating the parts gives back every approved GLB.
  const table = new Map(pack.textures.map(texture => [texture.sha256, Buffer.from(texture.base64, 'base64')]));
  for (const source of fixture.assets) {
    const stored = pack.assets.find(asset => asset.id === source.id);
    const rebuilt = Buffer.concat(stored.parts.map(part => part.texture ? table.get(part.texture) : Buffer.from(part.base64, 'base64')));
    ok(rebuilt.equals(source.bytes), source.id);
    ok(stored.parts.length >= 3, 'bytes remain on both sides of the image');
  }
  // The self-contained format carries planks three times and glow twice:
  // sharing saves two planks and one glow, less the references.
  const plain = await cookLevelPack(fixture.levels, {assetCatalog: await createAssetCatalog(fixture.assets)});
  const saved = plain.length - text.length, ideal = (2 * fixture.planks.length + fixture.glow.length) * 4 / 3;
  ok(saved > ideal - 1000 && saved < ideal, `saved ${saved} of ${ideal}`);
  // No-op and reordered sources give the same bytes.
  equal(await cookLevelPack([...fixture.levels].reverse(), await options({assets: [...fixture.assets].reverse()})), text);

  const expected = {yard: [[planks, ['crate']]], cellar: [[planks, ['barrel']]], street: [[glow, ['lamp']]],
    plaza: [[glow, ['sign']], [planks, ['sign']]]};
  for (const [id, textures] of Object.entries(expected)) {
    const level = await loadPackedLevel(text, id, {format: SHARED});
    // Only the textures of the selected closure are decoded and reported.
    deepEqual(level.textures.map(texture => [texture.sha256, texture.assets]),
      textures.sort((a, b) => a[0] < b[0] ? -1 : 1));
    const [asset] = level.assetCatalog.list();
    const source = fixture.assets.find(candidate => candidate.id === asset.id);
    ok(Buffer.from(level.assetCatalog.read(asset.id)).equals(source.bytes));
    equal(level.assetCatalog.metadata(asset.id).sha256, source.sha256);
    const world = await createWorld(level.document, {assetCatalog: level.assetCatalog});
    try { world.step(); equal(world.tick, 1); } finally { world.dispose(); }
  }
});

test('image bytes named twice inside one asset are carried once and rebuilt exactly', async () => {
  const {planks} = sharedTextureFixture(), twin = texturedQuad('twin', {pngs: [planks], alias: true});
  const assetCatalog = await createAssetCatalog([twin]);
  equal(assetCatalog.metadata('twin').texturePixels, 2 * 48 * 48, 'the catalog sees two images');
  const cooker = createIncrementalLevelPackCooker();
  const report = await cooker.cook([{id: 'hall', document: {format: 'this.world/1',
    scene: {version: '2', nodes: [{id: 'twin', asset: 'twin'}]}}}], {assetCatalog, format: SHARED});
  deepEqual(report.resources.textures.map(texture => [texture.sha256, texture.assets]), [[digest(planks), ['twin']]]);
  deepEqual(report.resources.bytes, {assets: twin.bytes.length, stored: twin.bytes.length});
  const [stored] = JSON.parse(report.text).assets;
  deepEqual(stored.parts.map(part => Object.keys(part)[0]), ['base64', 'texture', 'base64']);
  const level = await loadPackedLevel(report.text, 'hall', {format: SHARED});
  ok(Buffer.from(level.assetCatalog.read('twin')).equals(twin.bytes));
});

test('a texture edit rebuilds exactly its dependants; a mesh edit leaves the texture table alone', async () => {
  const cooker = createIncrementalLevelPackCooker();
  const base = sharedTextureFixture();
  const first = await cooker.cook(base.levels, await options(base));
  deepEqual(first.resources.assets, {cooked: ['barrel', 'crate', 'lamp', 'sign'], kept: []});
  deepEqual(first.validated, ['cellar', 'plaza', 'street', 'yard']);
  deepEqual(first.resources.textures, [
    {sha256: digest(base.glow), bytes: base.glow.length, width: 33, height: 33, assets: ['lamp', 'sign']},
    {sha256: digest(base.planks), bytes: base.planks.length, width: 48, height: 48, assets: ['barrel', 'crate', 'sign']},
  ].sort((a, b) => a.sha256 < b.sha256 ? -1 : 1));
  const total = base.assets.reduce((sum, asset) => sum + asset.bytes.length, 0);
  deepEqual(first.resources.bytes, {assets: total, stored: total - 2 * base.planks.length - base.glow.length});

  const again = await cooker.cook(base.levels, await options(base));
  equal(again.text, first.text);
  deepEqual(again.resources.assets, {cooked: [], kept: ['barrel', 'crate', 'lamp', 'sign']});
  deepEqual(again.validated, []);

  // New planks: three assets and their three levels move; lamp, street and glow do not.
  const repainted = sharedTextureFixture({planks: noisePng(48, 7)});
  const second = await cooker.cook(repainted.levels, await options(repainted));
  deepEqual(second.resources.assets, {cooked: ['barrel', 'crate', 'sign'], kept: ['lamp']});
  deepEqual(second.validated, ['cellar', 'plaza', 'yard']);
  deepEqual(second.reused, ['street']);
  equal(second.text, await cookLevelPack(repainted.levels, await options(repainted)), 'same bytes as a cold cook');
  const before = JSON.parse(first.text), after = JSON.parse(second.text);
  const entry = (pack, list, key, id) => JSON.stringify(pack[list].find(item => item[key] === id));
  equal(entry(after, 'assets', 'id', 'lamp'), entry(before, 'assets', 'id', 'lamp'));
  equal(entry(after, 'levels', 'id', 'street'), entry(before, 'levels', 'id', 'street'));
  equal(entry(after, 'textures', 'sha256', digest(base.glow)), entry(before, 'textures', 'sha256', digest(base.glow)));
  equal(occurrences(second.text, digest(base.planks)), 0);
  deepEqual(second.resources.textures.find(texture => texture.sha256 === digest(repainted.planks)).assets,
    ['barrel', 'crate', 'sign']);

  // A wider crate with the same planks: one asset, one level, same texture table.
  const widened = sharedTextureFixture({planks: repainted.planks, crateWidth: 1.5});
  const third = await cooker.cook(widened.levels, await options(widened));
  deepEqual(third.resources.assets, {cooked: ['crate'], kept: ['barrel', 'lamp', 'sign']});
  deepEqual(third.validated, ['yard']);
  deepEqual(third.reused, ['cellar', 'plaza', 'street']);
  equal(third.text, await cookLevelPack(widened.levels, await options(widened)), 'same bytes as a cold cook');
  deepEqual(JSON.parse(third.text).textures, after.textures);
  deepEqual(third.resources.textures, second.resources.textures);

  // Back to the first sources under the same IDs: nothing stale is served.
  const back = await cooker.cook(base.levels, await options(base));
  equal(back.text, first.text);
  deepEqual(back.resources.assets, {cooked: ['barrel', 'crate', 'sign'], kept: ['lamp']});
});

test('a late failure keeps the published pack and the last successful baseline', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'this-shared-texture-pack-'));
  t.after(() => rm(scratch, {recursive: true, force: true}));
  const path = join(scratch, 'level.json');
  const cooker = createIncrementalLevelPackCooker();
  const base = sharedTextureFixture();
  const first = await cooker.write(path, base.levels, await options(base));
  const repainted = sharedTextureFixture({planks: noisePng(48, 7)});
  // yard is last in ID order: cellar and plaza are admitted before it fails.
  const broken = structuredClone(repainted.levels);
  broken.find(level => level.id === 'yard').document.simulation = {bodies: [{id: 'missing', mode: 'dynamic', shape: {kind: 'sphere', radius: .25}}]};
  await rejects(cooker.write(path, broken, await options(repainted)), /body|node/i);
  equal(await readFile(path, 'utf8'), first.text);
  deepEqual(await readdir(scratch), ['level.json']);
  const live = await loadPackedLevel(await readFile(path, 'utf8'), 'plaza', {format: SHARED});
  equal(live.assetCatalog.metadata('sign').sha256, base.assets.find(asset => asset.id === 'sign').sha256);
  // The failed attempt split three assets; none of that reaches the baseline.
  const retry = await cooker.write(path, repainted.levels, await options(repainted));
  deepEqual(retry.resources.assets, {cooked: ['barrel', 'crate', 'sign'], kept: ['lamp']});
  deepEqual(retry.validated, ['cellar', 'plaza', 'yard']);
  equal(await readFile(path, 'utf8'), retry.text);
  notEqual(retry.text, first.text);
});

test('tampered, missing, oversized and malformed shared data fail closed', async () => {
  const fixture = sharedTextureFixture();
  const planks = digest(fixture.planks);
  const text = await cookLevelPack(fixture.levels, await options(fixture));
  const load = (pack, id) => loadPackedLevel(pack, id, {format: SHARED});
  const flipped = base64 => (base64[0] === 'A' ? 'B' : 'A') + base64.slice(1);

  // Texture bytes changed under their recorded hash: both dependants refuse, the unrelated level loads.
  const tampered = edited(text, pack => {
    const record = pack.textures.find(texture => texture.sha256 === planks);
    record.base64 = flipped(record.base64);
  });
  await rejects(load(tampered, 'yard'), /texture digest mismatch/);
  await rejects(load(tampered, 'cellar'), /texture digest mismatch/);
  equal((await load(tampered, 'street')).textures.length, 1);
  // A texture swapped consistently (bytes, key and references) still fails the approved asset hash.
  const swapped = edited(text, pack => {
    const record = pack.textures.find(texture => texture.sha256 === planks);
    const bytes = Buffer.from(flipped(record.base64), 'base64'), key = digest(bytes);
    record.base64 = bytes.toString('base64');
    record.sha256 = key;
    for (const asset of pack.assets) for (const part of asset.parts) if (part.texture === planks) part.texture = key;
    pack.textures.sort((a, b) => a.sha256 < b.sha256 ? -1 : 1);
  });
  await rejects(load(swapped, 'yard'), /asset hash mismatch/);
  const missing = edited(text, pack => { pack.textures = pack.textures.filter(texture => texture.sha256 !== planks); });
  await rejects(load(missing, 'yard'), /missing texture dependency/);
  equal((await load(missing, 'street')).fingerprint.length, 64);

  // A reference bomb: 600 kB named 33 times is 19.8 MB from a pack under 1 MB.
  const filler = Buffer.alloc(600_000, 7), fillerKey = digest(filler);
  const bomb = edited(text, pack => {
    pack.textures.push({sha256: fillerKey, base64: filler.toString('base64')});
    pack.textures.sort((a, b) => a.sha256 < b.sha256 ? -1 : 1);
    pack.assets.find(asset => asset.id === 'crate').parts = Array.from({length: 33}, () => ({texture: fillerKey}));
  });
  ok(bomb.length < 1_000_000);
  await rejects(load(bomb, 'yard'), /asset byte budget exceeded/);
  const crate = change => edited(text, pack => change(pack.assets.find(asset => asset.id === 'crate')));
  await rejects(load(crate(asset => { asset.parts = Array.from({length: 34}, () => ({texture: planks})); }), 'yard'), /invalid asset parts/);
  await rejects(load(crate(asset => { asset.parts = []; }), 'yard'), /invalid asset parts/);
  await rejects(load(crate(asset => { asset.parts = [{base64: ''}, {texture: planks}]; }), 'yard'), /invalid asset parts/);
  await rejects(load(crate(asset => {
    const [head, ...rest] = asset.parts, bytes = Buffer.from(head.base64, 'base64');
    asset.parts = [{base64: bytes.subarray(0, 3).toString('base64')}, {base64: bytes.subarray(3).toString('base64')}, ...rest];
  }), 'yard'), /invalid asset parts/);
  await rejects(load(crate(asset => { asset.parts[1].note = 'x'; }), 'yard'), /unexpected record fields/);
  await rejects(load(crate(asset => { asset.base64 = 'AAAA'; }), 'yard'), /unexpected record fields/);
  await rejects(load(edited(text, pack => { pack.textures[0].width = 48; }), 'plaza'), /unexpected record fields/);
  await rejects(load(edited(text, pack => { pack.textures.reverse(); }), 'yard'), /duplicate, invalid or unordered ID/);

  // Formats do not read each other, and the morph profile is not combined with this layout.
  await rejects(loadPackedLevel(text, 'yard'), /unexpected record fields|unsupported format/);
  const plain = await cookLevelPack(fixture.levels, {assetCatalog: await createAssetCatalog(fixture.assets)});
  await rejects(load(plain, 'yard'), /unexpected record fields|unsupported format/);
  equal(JSON.parse(plain).format, LEVEL_PACK_FORMAT);
  await rejects(cookLevelPack(fixture.levels, {assetCatalog: (await options(fixture)).assetCatalog, format: 'this.level-pack/shared-texture/2'}), /unsupported format/);
  await rejects(loadPackedLevel(text, 'yard', {format: POSITION_MORPH_LEVEL_PACK_FORMAT}), /unexpected record fields|unsupported format/);
});
