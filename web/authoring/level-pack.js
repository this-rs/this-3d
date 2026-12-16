import {createHash} from 'node:crypto';
import {mkdtemp, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {assetCatalogProfile, createAssetCatalog, isAssetCatalog, isAssetId, POSITION_MORPH_PROFILE} from '../src/asset-catalog.js';
import {validateSceneV2} from '../src/scene-schema.js';
import {createWorld} from '../src/world.js';

export const LEVEL_PACK_FORMAT = 'this.level-pack/1';
export const POSITION_MORPH_LEVEL_PACK_FORMAT = 'this.level-pack/three-position-morph/1';
function assetProfile(format) {
  require(format === LEVEL_PACK_FORMAT || format === POSITION_MORPH_LEVEL_PACK_FORMAT, 'unsupported format');
  return format === POSITION_MORPH_LEVEL_PACK_FORMAT ? POSITION_MORPH_PROFILE : undefined;
}
const MAX_LEVELS = 8;
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MAX_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_PACK_BYTES = 32 * 1024 * 1024;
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
function sortedEntries(entries, max, checkId) {
  require(Array.isArray(entries) && entries.length <= max, 'invalid entry count');
  const index = new Map();
  let last;
  for (const entry of entries) {
    const id = entry?.id;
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

async function prepareLevelPack(levels, {assetCatalog, format = LEVEL_PACK_FORMAT} = {}, previous = new Map()) {
  const profile = assetProfile(format);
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
  const assets = new Map();
  let assetBytes = 0;
  const validated = [], reused = [], next = new Map();
  for (const level of staged) {
    // Resolve the current closure against this request before looking at the cache.
    validateSceneV2(level.document.scene, {assetCatalog});
    level.assetIds = dependencyIds(level.document.scene);
    const closure = level.assetIds.map(id => {
      if (!assets.has(id)) {
        const {sha256, license, provenance, bytes} = assetCatalog.metadata(id);
        assetBytes += bytes;
        require(assetBytes <= MAX_ASSET_BYTES, 'asset byte budget exceeded');
        assets.set(id, {id, sha256, license, provenance, base64: Buffer.from(assetCatalog.read(id)).toString('base64')});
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
  const text = canonical({format,
    assets: [...assets.values()].sort((a, b) => a.id < b.id ? -1 : 1), levels: staged}) + '\n';
  require(Buffer.byteLength(text) <= MAX_PACK_BYTES, 'pack byte budget exceeded');
  return {text, validated, reused, next};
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
  let previous = new Map(), pending = false;
  async function transaction(path, levels, options) {
    require(!pending, 'incremental cook already in progress');
    pending = true;
    try {
      const {text, validated, reused, next} = await prepareLevelPack(levels, options, previous);
      if (path !== undefined) await publishLevelPack(path, text);
      previous = next;
      return {text, validated, reused};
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
  const profile = assetProfile(format);
  identify(levelId);
  require(typeof text === 'string' && Buffer.byteLength(text) <= MAX_PACK_BYTES, 'pack byte budget exceeded');
  const pack = JSON.parse(text);
  exactKeys(pack, ['format', 'assets', 'levels']);
  require(pack.format === format, 'unsupported format');
  require(canonical(pack) + '\n' === text, 'expected canonical pack bytes');
  const levels = sortedEntries(pack.levels, MAX_LEVELS, id => identify(id) === id);
  const assets = sortedEntries(pack.assets, 256, isAssetId);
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
    exactKeys(asset, ['id', 'sha256', 'license', 'provenance', 'base64']);
    const {sha256, license, provenance, base64} = asset;
    require(typeof base64 === 'string', 'invalid asset bytes');
    require(base64.length <= Math.ceil((MAX_ASSET_BYTES - assetBytes) / 3) * 4, 'asset byte budget exceeded');
    const bytes = Buffer.from(base64, 'base64');
    assetBytes += bytes.byteLength;
    require(assetBytes <= MAX_ASSET_BYTES && bytes.toString('base64') === base64, 'invalid canonical asset bytes');
    records.push({id, sha256, license, provenance, bytes});
    closure.push(asset);
  }
  require(typeof entry.sha256 === 'string' && DIGEST.test(entry.sha256) &&
    levelDigest(format, levelId, entry.document, closure) === entry.sha256, 'level digest mismatch');
  const assetCatalog = await createAssetCatalog(records,{},profile);
  const scene = validateSceneV2(entry.document.scene, {assetCatalog});
  require(canonical(entry.assetIds) === canonical(dependencyIds(scene)), 'asset dependency closure mismatch');
  return {document: entry.document, assetCatalog, fingerprint: entry.sha256};
}
