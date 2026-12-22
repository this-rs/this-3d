import test from 'node:test';
import {deepEqual, equal, notEqual, ok, rejects} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {loadAssetGlb} from '@this-rs/3d/assets/three';
import {createAssetRevisions} from '@this-rs/3d/asset-revisions';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {disposeAssetRoots} from '../src/asset-scene-resources.js';
import {noisePng, texturedQuad} from '../support/shared-texture-fixture.mjs';

// Only the browser's own decoder is stood in for: it gives a bitmap that knows what it was made of, and if it was closed.
const decoded = [];
Object.assign(globalThis, {self: globalThis, createImageBitmap: async blob => {
  const bytes = Buffer.from(await blob.arrayBuffer()), bitmap = {width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), closed: 0, close() { this.closed++; },
    of: createHash('sha256').update(bytes).digest('hex')};
  decoded.push(bitmap);
  return bitmap;
}});
const count = async work => { const before = decoded.length; const value = await work(); return [decoded.slice(before), value]; };
const oak = noisePng(16, 3), pine = noisePng(16, 4);
const maps = root => { const all = []; root.traverse(object => { if (object.isMesh) all.push(object.material.map, ...(object.material.emissiveMap ? [object.material.emissiveMap] : [])); }); return all; };

test('assets that embed the same picture are mounted with one: decoded once, measured once, one source under every texture', async () => {
  // `crate` holds oak twice, as two entries of its file; `barrel` has it once; `post` has another.
  const assetCatalog = await createAssetCatalog([texturedQuad('crate', {pngs: [oak, oak]}), texturedQuad('barrel', {width: 2, pngs: [oak]}), texturedQuad('post', {pngs: [pine]})]);
  const nodes = [['a', 'crate'], ['b', 'barrel'], ['c', 'crate'], ['d', 'post']].map(([id, asset], k) => ({id, asset, position: [3 * k, 0, 0]}));
  const [bitmaps, built] = await count(() => buildSceneV2WithAssets({version: '2', nodes}, {assetCatalog}));
  const textures = id => maps(built.assets.get(id).root);
  equal(bitmaps.length, 2, 'two pictures, whatever the number of nodes and of entries');
  const shared = [...textures('a'), ...textures('b'), ...textures('c')];
  equal(shared.length, 5);
  equal(new Set(shared).size, 5, 'each keeps its own texture: its wrap, its filter, its colour space');
  equal(new Set(shared.map(texture => texture.source)).size, 1);
  notEqual(textures('d')[0].source, shared[0].source, 'another picture is not that one');
  deepEqual([built.footprint.textures, built.footprint.sourceTexels], [6, 2 * 16 * 16], 'six textures over two pictures');
  // What an upload is decided on: one version of the source, however many textures were made from it.
  ok(shared.every(texture => texture.version > 0 && texture.source.version === shared[0].source.version));
  built.dispose();
  deepEqual(bitmaps.map(bitmap => bitmap.closed), [1, 1], 'each is closed, once');
});

test('a picture is closed with the last asset that shows it, in any order, and decoded again if one comes after', async () => {
  const catalog = await createAssetCatalog([texturedQuad('crate', {pngs: [oak]}), texturedQuad('barrel', {width: 2, pngs: [oak]}), texturedQuad('sign', {pngs: [pine, oak]})]);
  for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
    const pictures = new Map(), [bitmaps, roots] = await count(async () => { const all = []; for (const id of ['crate', 'barrel', 'sign']) all.push((await loadAssetGlb(catalog, id, {pictures})).scene); return all; });
    equal(bitmaps.length, 2);
    const shown = bitmaps.find(bitmap => bitmap.of === createHash('sha256').update(oak).digest('hex'));
    for (const [k, at] of order.entries()) { equal(shown.closed, 0, `${k} of 3 gone`); disposeAssetRoots([roots[at]]); }
    deepEqual(bitmaps.map(bitmap => bitmap.closed), [1, 1]);
    const [again, {scene}] = await count(() => loadAssetGlb(catalog, 'crate', {pictures}));
    equal(again.length, 1, 'a closed picture is not shown again');
    equal(maps(scene)[0].image, again[0]);
    disposeAssetRoots([scene]);
    equal(again[0].closed, 1);
  }
  // Without the map, or with one each, nothing is shared: what a caller had before.
  const [alone] = await count(async () => { for (const options of [undefined, {pictures: new Map()}]) disposeAssetRoots([(await loadAssetGlb(catalog, 'crate', options)).scene]); });
  deepEqual(alone.map(bitmap => bitmap.closed), [1, 1]);
});

test('an asset that is refused after its pictures were decoded, or replaced by a revision, leaves the others theirs', async () => {
  const catalog = await createAssetCatalog([texturedQuad('crate', {pngs: [oak]}), texturedQuad('barrel', {width: 2, pngs: [oak, pine]})]);
  const pictures = new Map(), [bitmaps, {scene}] = await count(() => loadAssetGlb(catalog, 'crate', {pictures}));
  // A supplier that promises a clip the bytes do not hold: the asset is refused, its own picture closed, the shared one not.
  const wrong = {metadata: id => ({...catalog.metadata(id), clips: ['none']}), read: id => catalog.read(id)};
  const [during] = await count(() => rejects(loadAssetGlb(wrong, 'barrel', {pictures}), /animation names do not match/));
  deepEqual([bitmaps[0].closed, during.length, during[0].closed], [0, 1, 1]);
  equal(pictures.size, 1, 'and nothing of it is kept');
  disposeAssetRoots([scene]);
  equal(bitmaps[0].closed, 1);

  const document = {version: '2', nodes: [{id: 'a', asset: 'crate'}, {id: 'b', asset: 'barrel', position: [3, 0, 0]}]};
  const [first, built] = await count(() => buildSceneV2WithAssets(document, {assetCatalog: catalog}));
  const next = await createAssetCatalog([texturedQuad('crate', {width: 3, pngs: [oak]}), texturedQuad('barrel', {width: 2, pngs: [oak, pine]})]);
  const revisions = createAssetRevisions(built, document, {assetCatalog: catalog});
  await revisions.stage(next);
  revisions.commit(1);
  // A second swap releases the first generation for good: `barrel` still shows its picture.
  const last = await createAssetCatalog([texturedQuad('crate', {width: 4, pngs: [oak]}), texturedQuad('barrel', {width: 2, pngs: [oak, pine]})]);
  await revisions.stage(last);
  revisions.commit(2);
  deepEqual(first.map(bitmap => bitmap.closed), [0, 0]);
  equal(maps(built.assets.get('b').root)[0].image.closed, 0);
  revisions.dispose?.();
  built.dispose();
  ok(first.every(bitmap => bitmap.closed === 1));
});
