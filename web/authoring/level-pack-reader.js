// Reading a cooked level pack, with nothing that only Node has: the same code
// loads a pack in a browser and in Node. Cooking and writing stay in
// level-pack.js. No URL is fetched and no path is read: the caller hands the
// pack's text over.
import {createAssetCatalog, isAssetId, POSITION_MORPH_PROFILE} from '../src/asset-catalog.js';
import {validateSceneV2} from '../src/scene-schema.js';

export const LEVEL_PACK_FORMAT = 'this.level-pack/1';
export const POSITION_MORPH_LEVEL_PACK_FORMAT = 'this.level-pack/three-position-morph/1';
// Opt-in storage layout: every PNG embedded in an approved GLB becomes one
// typed texture record, carried once and referenced by the assets using it.
export const SHARED_TEXTURE_LEVEL_PACK_FORMAT = 'this.level-pack/shared-texture/1';
export function assetProfile(format) {
  require(format === LEVEL_PACK_FORMAT || format === POSITION_MORPH_LEVEL_PACK_FORMAT ||
    format === SHARED_TEXTURE_LEVEL_PACK_FORMAT, 'unsupported format');
  return format === POSITION_MORPH_LEVEL_PACK_FORMAT ? POSITION_MORPH_PROFILE : undefined;
}
export const MAX_LEVELS = 8;
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const MAX_ASSET_BYTES = 16 * 1024 * 1024;
export const MAX_PACK_BYTES = 32 * 1024 * 1024;
export const MAX_TEXTURES = 256;
export const MAX_PARTS = 33; // The catalog admits 16 images in one GLB: 16 references between 17 literals.
export const DIGEST = /^[a-f0-9]{64}$/;

export function require(ok, message) {
  if (!ok) throw new TypeError('level pack: ' + message);
}
export function exactKeys(value, fields) {
  require(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key)),
  'unexpected record fields');
}
// The pack is project-specific canonical JSON, not RFC 8785. Preserve -0
// while sorting object keys, keeping array order and rejecting non-JSON data.
export function canonical(value, depth = 0) {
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
const encoder = new TextEncoder();
const utf8 = text => encoder.encode(text);
const utf8Length = text => utf8(text).length;
const sha256 = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
function fromBase64(text) {
  let binary;
  try { binary = atob(text); } catch { require(false, 'invalid canonical asset bytes'); }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function toBase64(bytes) {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}
/** What was declared of an asset besides its bytes (`src/asset-card.js`), where there is any: a pack without it is what it was. */
export const declaredOf = ({collider, lod}) => ({...(collider === undefined ? {} : {collider}), ...(lod === undefined ? {} : {lod})});
/** What a level's digest is taken over; the cooker hashes the same text. */
export const levelDigestText = (format, id, document, assets) => canonical({
  format, id, document,
  assets: assets.map(({id, sha256, license, provenance, ...asset}) => ({id, sha256, license, provenance, ...declaredOf(asset)})),
});
export function identify(value) {
  require(typeof value === 'string' && value.length <= 64 && /^[a-z0-9]+([-.][a-z0-9]+)*$/.test(value),
    'invalid level ID');
  return value;
}
export const dependencyIds = scene => [...new Set(scene.nodes.flatMap(node => node.asset === undefined ? [] : [node.asset]))].sort();
/** Those that a level needs: what its nodes name, and what stands for them from further away. */
export function closureIds(scene, catalog) {
  const ids = new Set(dependencyIds(scene));
  for (const id of ids) for (const {asset} of catalog.metadata(id)?.lod?.levels ?? []) ids.add(asset);
  return [...ids].sort();
}
export function sortedEntries(entries, max, checkId, key = 'id') {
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


/** Decode the selected dependency closure without reading URLs or local paths. */
export async function loadPackedLevel(text, levelId, {format = LEVEL_PACK_FORMAT} = {}) {
  const profile = assetProfile(format), shared = format === SHARED_TEXTURE_LEVEL_PACK_FORMAT;
  identify(levelId);
  require(typeof text === 'string' && utf8Length(text) <= MAX_PACK_BYTES, 'pack byte budget exceeded');
  const pack = JSON.parse(text);
  exactKeys(pack, shared ? ['format', 'assets', 'levels', 'textures'] : ['format', 'assets', 'levels']);
  require(pack.format === format, 'unsupported format');
  require(canonical(pack) + '\n' === text, 'expected canonical pack bytes');
  const levels = sortedEntries(pack.levels, MAX_LEVELS, id => identify(id) === id);
  const assets = sortedEntries(pack.assets, 256, isAssetId);
  const textures = shared ? sortedEntries(pack.textures, MAX_TEXTURES, id => typeof id === 'string' && DIGEST.test(id), 'sha256') : undefined;
  // Only the textures the selected closure references are decoded, once each.
  const decoded = new Map();
  const texture = async digest => {
    if (!decoded.has(digest)) {
      const record = textures.get(digest);
      require(record, 'missing texture dependency');
      exactKeys(record, ['sha256', 'base64']);
      require(typeof record.base64 === 'string' && record.base64.length <= Math.ceil(MAX_ASSET_BYTES / 3) * 4,
        'asset byte budget exceeded');
      const bytes = fromBase64(record.base64);
      require(toBase64(bytes) === record.base64 && await sha256(bytes) === digest, 'texture digest mismatch');
      decoded.set(digest, {bytes, assets: []});
    }
    return decoded.get(digest);
  };
  // A small pack may reference one texture many times: every part is counted
  // against the remaining budget before the asset bytes are put together.
  const assemble = async (asset, budget) => {
    exactKeys(asset, ['id', 'sha256', 'license', 'provenance', 'parts', ...Object.keys(declaredOf(asset))]);
    const {parts} = asset, chunks = [];
    require(Array.isArray(parts) && parts.length >= 1 && parts.length <= MAX_PARTS, 'invalid asset parts');
    let total = 0, literal = false;
    for (const part of parts) {
      let chunk;
      if (typeof part?.texture === 'string') {
        exactKeys(part, ['texture']);
        const record = await texture(part.texture);
        if (!record.assets.includes(asset.id)) record.assets.push(asset.id);
        chunk = record.bytes;
        literal = false;
      } else {
        exactKeys(part, ['base64']);
        require(typeof part.base64 === 'string' && part.base64.length > 0 && !literal, 'invalid asset parts');
        require(part.base64.length <= Math.ceil((budget - total) / 3) * 4, 'asset byte budget exceeded');
        chunk = fromBase64(part.base64);
        require(toBase64(chunk) === part.base64, 'invalid canonical asset bytes');
        literal = true;
      }
      total += chunk.length;
      require(total <= budget, 'asset byte budget exceeded');
      chunks.push(chunk);
    }
    const whole = new Uint8Array(total);
    let at = 0;
    for (const piece of chunks) { whole.set(piece, at); at += piece.length; }
    return whole;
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
    if (shared) bytes = await assemble(asset, MAX_ASSET_BYTES - assetBytes);
    else {
      exactKeys(asset, ['id', 'sha256', 'license', 'provenance', 'base64', ...Object.keys(declaredOf(asset))]);
      const {base64} = asset;
      require(typeof base64 === 'string', 'invalid asset bytes');
      require(base64.length <= Math.ceil((MAX_ASSET_BYTES - assetBytes) / 3) * 4, 'asset byte budget exceeded');
      bytes = fromBase64(base64);
      require(assetBytes + bytes.byteLength <= MAX_ASSET_BYTES && toBase64(bytes) === base64, 'invalid canonical asset bytes');
    }
    const {sha256, license, provenance} = asset;
    assetBytes += bytes.byteLength;
    records.push({id, sha256, license, provenance, ...declaredOf(asset), bytes});
    closure.push(asset);
  }
  require(typeof entry.sha256 === 'string' && DIGEST.test(entry.sha256) &&
    await sha256(utf8(levelDigestText(format, levelId, entry.document, closure))) === entry.sha256, 'level digest mismatch');
  const assetCatalog = await createAssetCatalog(records,{},profile);
  const scene = validateSceneV2(entry.document.scene, {assetCatalog});
  require(canonical(entry.assetIds) === canonical(closureIds(scene, assetCatalog)), 'asset dependency closure mismatch');
  const loaded = {document: entry.document, assetCatalog, fingerprint: entry.sha256};
  if (shared) loaded.textures = [...decoded].sort((a, b) => a[0] < b[0] ? -1 : 1)
    .map(([sha256, {bytes, assets}]) => ({sha256, bytes: bytes.length, assets: assets.sort()}));
  return loaded;
}
