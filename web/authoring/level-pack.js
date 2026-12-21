import {createHash} from 'node:crypto';
import {mkdtemp, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {assetCatalogProfile, createAssetCatalog, isAssetCatalog, isAssetId, POSITION_MORPH_PROFILE} from '../src/asset-catalog.js';
import {validateSceneV2} from '../src/scene-schema.js';
import {createWorld} from '../src/world.js';

export const LEVEL_PACK_FORMAT = 'this.level-pack/1';
export const POSITION_MORPH_LEVEL_PACK_FORMAT = 'this.level-pack/three-position-morph/1';
// Opt-in storage layout: every PNG embedded in an approved GLB becomes one
// typed texture record, carried once and referenced by the assets using it.
export const SHARED_TEXTURE_LEVEL_PACK_FORMAT = 'this.level-pack/shared-texture/1';
function assetProfile(format) {
  require(format === LEVEL_PACK_FORMAT || format === POSITION_MORPH_LEVEL_PACK_FORMAT ||
    format === SHARED_TEXTURE_LEVEL_PACK_FORMAT, 'unsupported format');
  return format === POSITION_MORPH_LEVEL_PACK_FORMAT ? POSITION_MORPH_PROFILE : undefined;
}
const MAX_LEVELS = 8;
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MAX_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_PACK_BYTES = 32 * 1024 * 1024;
const MAX_TEXTURES = 256;
const MAX_PARTS = 33; // The catalog admits 16 images in one GLB: 16 references between 17 literals.
const DIGEST = /^[a-f0-9]{64}$/;

function require(ok, message) {
  if (!ok) throw new TypeError('level pack: ' + message);
}
function exactKeys(value, fields) {
  require(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key)),
  'unexpected record fields');
}
// The pack is project-specific canonical JSON, not RFC 8785. Preserve -0
// while sorting object keys, keeping array order and rejecting non-JSON data.
function canonical(value, depth = 0) {
  require(depth <= 64, 'document nesting exceeds 64');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    require(Number.isFinite(value), 'non-finite number');
    return Object.is(value, -0) ? '-0' : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = [];
    for (let i = 0; i < value.length; i++) {
      require(Object.hasOwn(value, i), 'expected dense arrays');
      items.push(canonical(value[i], depth + 1));
    }
    return '[' + items.join(',') + ']';
  }
  require(value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null),
  'expected plain JSON data');
  return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + canonical(value[key], depth + 1)
  ).join(',') + '}';
}
const sha256 = value => createHash('sha256').update(value).digest('hex');
const levelDigest = (format, id, document, assets) => sha256(canonical({
  format, id, document,
  assets: assets.map(({id, sha256, license, provenance}) => ({id, sha256, license, provenance})),
}));
function identify(value) {
  require(typeof value === 'string' && value.length <= 64 && /^[a-z0-9]+([-.][a-z0-9]+)*$/.test(value),
    'invalid level ID');
  return value;
}
const dependencyIds = scene => [...new Set(scene.nodes.flatMap(node => node.asset === undefined ? [] : [node.asset]))].sort();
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

function sortedEntries(entries, max, checkId, key = 'id') {
  require(Array.isArray(entries) && entries.length <= max, 'invalid entry count');
  const index = new Map();
  let last;
  for (const entry of entries) {
    const id = entry?.[key];
    require(checkId(id) && (last === undefined || last < id), 'duplicate, invalid or unordered ID');
    index.set(id, entry);
    last = id;
  }
  return index;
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
    level.assetIds = dependencyIds(level.document.scene);
    const closure = level.assetIds.map(id => {
      if (!assets.has(id)) {
        const {sha256, license, provenance, bytes} = assetCatalog.metadata(id);
        assetBytes += bytes;
        require(assetBytes <= MAX_ASSET_BYTES, 'asset byte budget exceeded');
        assets.set(id, shared ? {id, sha256, license, provenance, parts: split(id, sha256)}
          : {id, sha256, license, provenance, base64: Buffer.from(assetCatalog.read(id)).toString('base64')});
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

/** Decode the selected dependency closure without reading URLs or local paths. */
export async function loadPackedLevel(text, levelId, {format = LEVEL_PACK_FORMAT} = {}) {
  const profile = assetProfile(format), shared = format === SHARED_TEXTURE_LEVEL_PACK_FORMAT;
  identify(levelId);
  require(typeof text === 'string' && Buffer.byteLength(text) <= MAX_PACK_BYTES, 'pack byte budget exceeded');
  const pack = JSON.parse(text);
  exactKeys(pack, shared ? ['format', 'assets', 'levels', 'textures'] : ['format', 'assets', 'levels']);
  require(pack.format === format, 'unsupported format');
  require(canonical(pack) + '\n' === text, 'expected canonical pack bytes');
  const levels = sortedEntries(pack.levels, MAX_LEVELS, id => identify(id) === id);
  const assets = sortedEntries(pack.assets, 256, isAssetId);
  const textures = shared ? sortedEntries(pack.textures, MAX_TEXTURES, id => typeof id === 'string' && DIGEST.test(id), 'sha256') : undefined;
  // Only the textures the selected closure references are decoded, once each.
  const decoded = new Map();
  const texture = digest => {
    if (!decoded.has(digest)) {
      const record = textures.get(digest);
      require(record, 'missing texture dependency');
      exactKeys(record, ['sha256', 'base64']);
      require(typeof record.base64 === 'string' && record.base64.length <= Math.ceil(MAX_ASSET_BYTES / 3) * 4,
        'asset byte budget exceeded');
      const bytes = Buffer.from(record.base64, 'base64');
      require(bytes.toString('base64') === record.base64 && sha256(bytes) === digest, 'texture digest mismatch');
      decoded.set(digest, {bytes, assets: []});
    }
    return decoded.get(digest);
  };
  // A small pack may reference one texture many times: every part is counted
  // against the remaining budget before the asset bytes are put together.
  const assemble = (asset, budget) => {
    exactKeys(asset, ['id', 'sha256', 'license', 'provenance', 'parts']);
    const {parts} = asset, chunks = [];
    require(Array.isArray(parts) && parts.length >= 1 && parts.length <= MAX_PARTS, 'invalid asset parts');
    let total = 0, literal = false;
    for (const part of parts) {
      let chunk;
      if (typeof part?.texture === 'string') {
        exactKeys(part, ['texture']);
        const record = texture(part.texture);
        if (!record.assets.includes(asset.id)) record.assets.push(asset.id);
        chunk = record.bytes;
        literal = false;
      } else {
        exactKeys(part, ['base64']);
        require(typeof part.base64 === 'string' && part.base64.length > 0 && !literal, 'invalid asset parts');
        require(part.base64.length <= Math.ceil((budget - total) / 3) * 4, 'asset byte budget exceeded');
        chunk = Buffer.from(part.base64, 'base64');
        require(chunk.toString('base64') === part.base64, 'invalid canonical asset bytes');
        literal = true;
      }
      total += chunk.length;
      require(total <= budget, 'asset byte budget exceeded');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total);
  };
  const entry = levels.get(levelId);
  require(entry, 'unknown level ID');
  exactKeys(entry, ['id', 'document', 'assetIds', 'sha256']);
  require(Array.isArray(entry.assetIds) && entry.assetIds.length <= 32, 'invalid asset list');
  const seen = new Set();
  let assetBytes = 0;
  const records = [], closure = [];
  for (const id of entry.assetIds) {
    const asset = assets.get(id);
    require(asset && !seen.has(id), 'missing or duplicated asset dependency');
    seen.add(id);
    let bytes;
    if (shared) bytes = assemble(asset, MAX_ASSET_BYTES - assetBytes);
    else {
      exactKeys(asset, ['id', 'sha256', 'license', 'provenance', 'base64']);
      const {base64} = asset;
      require(typeof base64 === 'string', 'invalid asset bytes');
      require(base64.length <= Math.ceil((MAX_ASSET_BYTES - assetBytes) / 3) * 4, 'asset byte budget exceeded');
      bytes = Buffer.from(base64, 'base64');
      require(assetBytes + bytes.byteLength <= MAX_ASSET_BYTES && bytes.toString('base64') === base64, 'invalid canonical asset bytes');
    }
    const {sha256, license, provenance} = asset;
    assetBytes += bytes.byteLength;
    records.push({id, sha256, license, provenance, bytes});
    closure.push(asset);
  }
  require(typeof entry.sha256 === 'string' && DIGEST.test(entry.sha256) &&
    levelDigest(format, levelId, entry.document, closure) === entry.sha256, 'level digest mismatch');
  const assetCatalog = await createAssetCatalog(records,{},profile);
  const scene = validateSceneV2(entry.document.scene, {assetCatalog});
  require(canonical(entry.assetIds) === canonical(dependencyIds(scene)), 'asset dependency closure mismatch');
  const loaded = {document: entry.document, assetCatalog, fingerprint: entry.sha256};
  if (shared) loaded.textures = [...decoded].sort((a, b) => a[0] < b[0] ? -1 : 1)
    .map(([sha256, {bytes, assets}]) => ({sha256, bytes: bytes.length, assets: assets.sort()}));
  return loaded;
}
