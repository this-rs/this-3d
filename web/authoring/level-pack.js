import {createHash} from 'node:crypto';
import {mkdtemp, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {assetCatalogProfile, isAssetCatalog} from '../src/asset-catalog.js';
import {validateSceneV2} from '../src/scene-schema.js';
import {createWorld} from '../src/world.js';

import {
  LEVEL_PACK_FORMAT, POSITION_MORPH_LEVEL_PACK_FORMAT, SHARED_TEXTURE_LEVEL_PACK_FORMAT, MAX_LEVELS, MAX_DOCUMENT_BYTES,
  MAX_ASSET_BYTES, MAX_PACK_BYTES, MAX_TEXTURES, assetProfile, canonical, closureIds, declaredOf, exactKeys, identify, levelDigestText,
  loadPackedLevel, require,
} from './level-pack-reader.js';

export {LEVEL_PACK_FORMAT, POSITION_MORPH_LEVEL_PACK_FORMAT, SHARED_TEXTURE_LEVEL_PACK_FORMAT, loadPackedLevel};
const sha256 = value => createHash('sha256').update(value).digest('hex');
const levelDigest = (format, id, document, assets) => sha256(levelDigestText(format, id, document, assets));
// File ranges of the PNGs embedded in a GLB the catalog has already
// inspected: one JSON chunk, then one BIN chunk. A range overlapping an
// earlier one stays inline. The split is only a storage layout: loading
// rebuilds the exact bytes and the catalog checks their approved hash again.
function embeddedImageRanges(bytes) {
  const jsonLength = bytes.readUInt32LE(12), bin = 28 + jsonLength;
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength));
  const ranges = (doc.images ?? []).map(image => {
    const {byteOffset = 0, byteLength} = doc.bufferViews[image.bufferView];
    return [bin + byteOffset, bin + byteOffset + byteLength];
  }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const kept = [];
  let end = bin;
  for (const [start, stop] of ranges) {
    if (start < end || stop > bytes.length) continue;
    kept.push([start, stop]);
    end = stop;
  }
  return kept;
}
function splitAsset(bytes) {
  const parts = [], textures = [];
  let cursor = 0, literalBytes = 0;
  const literal = end => {
    if (end === cursor) return;
    parts.push({base64: bytes.subarray(cursor, end).toString('base64')});
    literalBytes += end - cursor;
  };
  for (const [start, end] of embeddedImageRanges(bytes)) {
    literal(start);
    const png = bytes.subarray(start, end), digest = sha256(png);
    textures.push({sha256: digest, base64: png.toString('base64'), bytes: png.length,
      width: png.readUInt32BE(16), height: png.readUInt32BE(20)});
    parts.push({texture: digest});
    cursor = end;
  }
  literal(bytes.length);
  return {parts, textures, literalBytes};
}

/** Cook trusted host-authored JSON data and an optional approved GLB catalog. */
export async function cookLevelPack(levels, options) {
  return (await prepareLevelPack(levels, options)).text;
}

async function prepareLevelPack(levels, {assetCatalog, format = LEVEL_PACK_FORMAT} = {},
  previous = new Map(), previousSplits = new Map()) {
  const profile = assetProfile(format), shared = format === SHARED_TEXTURE_LEVEL_PACK_FORMAT;
  require(Array.isArray(levels) && levels.length >= 1 && levels.length <= MAX_LEVELS, 'expected 1 to 8 levels');
  require(assetCatalog === undefined || isAssetCatalog(assetCatalog), 'expected approved host catalog');
  require(assetCatalogProfile(assetCatalog) === profile, 'catalog profile does not match pack format');
  // Take all snapshots before the first await; later source edits do not
  // influence the transaction while Rapier validates each level.
  let documentBytes = 0;
  const ids = new Set();
  const staged = levels.map(source => {
    exactKeys(source, ['id', 'document']);
    const id = identify(source.id);
    require(!ids.has(id), 'duplicate level ID');
    ids.add(id);
    const text = canonical(source.document);
    documentBytes += Buffer.byteLength(text);
    require(documentBytes <= MAX_DOCUMENT_BYTES, 'document byte budget exceeded');
    return {id, document: JSON.parse(text)};
  }).sort((a, b) => a.id < b.id ? -1 : 1);
  const assets = new Map(), textures = new Map(), nextSplits = new Map();
  let assetBytes = 0, literalBytes = 0;
  const validated = [], reused = [], cooked = [], kept = [], next = new Map();
  // Splitting is keyed by the approved content hash, never by the asset ID.
  const split = (id, digest) => {
    let record = previousSplits.get(digest);
    if (record) kept.push(id);
    else {
      record = splitAsset(Buffer.from(assetCatalog.read(id)));
      // Nothing is published unless the stored parts give back the approved bytes.
      const table = new Map(record.textures.map(texture => [texture.sha256, texture.base64]));
      const rebuilt = createHash('sha256');
      for (const part of record.parts) rebuilt.update(Buffer.from(part.base64 ?? table.get(part.texture), 'base64'));
      require(rebuilt.digest('hex') === digest, 'asset split does not reproduce the approved bytes');
      cooked.push(id);
    }
    nextSplits.set(digest, record);
    literalBytes += record.literalBytes;
    for (const texture of record.textures) {
      if (!textures.has(texture.sha256)) textures.set(texture.sha256, {...texture, assets: new Set()});
      textures.get(texture.sha256).assets.add(id);
    }
    return record.parts;
  };
  for (const level of staged) {
    // Resolve the current closure against this request before looking at the cache.
    validateSceneV2(level.document.scene, {assetCatalog});
    level.assetIds = closureIds(level.document.scene, assetCatalog);
    const closure = level.assetIds.map(id => {
      if (!assets.has(id)) {
        const {sha256, license, provenance, bytes, ...card} = assetCatalog.metadata(id), told = declaredOf(card);
        assetBytes += bytes;
        require(assetBytes <= MAX_ASSET_BYTES, 'asset byte budget exceeded');
        assets.set(id, shared ? {id, sha256, license, provenance, ...told, parts: split(id, sha256)}
          : {id, sha256, license, provenance, ...told, base64: Buffer.from(assetCatalog.read(id)).toString('base64')});
      }
      return assets.get(id);
    });
    level.sha256 = levelDigest(format, level.id, level.document, closure);
    if (previous.get(level.id) === level.sha256) reused.push(level.id);
    else {
      const world = await createWorld(level.document, {assetCatalog});
      world.dispose();
      validated.push(level.id);
    }
    next.set(level.id, level.sha256);
  }
  const table = [...textures.values()].sort((a, b) => a.sha256 < b.sha256 ? -1 : 1);
  require(table.length <= MAX_TEXTURES, 'texture count budget exceeded');
  const pack = {format, assets: [...assets.values()].sort((a, b) => a.id < b.id ? -1 : 1), levels: staged};
  if (shared) pack.textures = table.map(({sha256, base64}) => ({sha256, base64}));
  const text = canonical(pack) + '\n';
  require(Buffer.byteLength(text) <= MAX_PACK_BYTES, 'pack byte budget exceeded');
  const resources = shared ? {
    assets: {cooked: cooked.sort(), kept: kept.sort()},
    textures: table.map(({sha256, bytes, width, height, assets}) =>
      ({sha256, bytes, width, height, assets: [...assets].sort()})),
    bytes: {assets: assetBytes, stored: literalBytes + table.reduce((sum, texture) => sum + texture.bytes, 0)},
  } : undefined;
  return {text, validated, reused, next, nextSplits, resources};
}

/** Atomically replace one local file after all levels have passed admission. */
export async function writeLevelPack(path, levels, options) {
  await publishLevelPack(path, await cookLevelPack(levels, options));
}

async function publishLevelPack(path, text) {
  const destination = resolve(path);
  const staging = await mkdtemp(join(dirname(destination), '.this-level-pack-'));
  const candidate = join(staging, 'pack.json');
  try {
    await writeFile(candidate, text, {encoding: 'utf8', mode: 0o600, flag: 'wx'});
    await rename(candidate, destination);
  } finally {
    // Cleanup must not report a failed transaction after rename committed.
    await rm(staging, {recursive: true, force: true}).catch(() => {});
  }
}

/**
 * Host-owned, process-local admission cache. Only successful transactions seed
 * the next request. The pack has canonical bytes and is rebuilt in full.
 */
export function createIncrementalLevelPackCooker() {
  let previous = new Map(), previousSplits = new Map(), pending = false;
  async function transaction(path, levels, options) {
    require(!pending, 'incremental cook already in progress');
    pending = true;
    try {
      const {text, validated, reused, next, nextSplits, resources} =
        await prepareLevelPack(levels, options, previous, previousSplits);
      if (path !== undefined) await publishLevelPack(path, text);
      previous = next;
      previousSplits = nextSplits;
      return resources ? {text, validated, reused, resources} : {text, validated, reused};
    } finally {
      pending = false;
    }
  }
  return {
    cook(levels, options) { return transaction(undefined, levels, options); },
    async write(path, levels, options) { return transaction(resolve(path), levels, options); },
  };
}
