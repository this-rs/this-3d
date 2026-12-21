import type {AssetCatalog} from '../src/asset-catalog.js';
import type {WorldDocument} from '../src/world.js';

export const LEVEL_PACK_FORMAT: 'this.level-pack/1';
export const POSITION_MORPH_LEVEL_PACK_FORMAT: 'this.level-pack/three-position-morph/1';
/**
 * Opt-in storage layout: every PNG embedded in an approved GLB is one typed
 * texture record, carried once and referenced by the assets that use it.
 * Uses the strict default asset profile (no POSITION morphs).
 */
export const SHARED_TEXTURE_LEVEL_PACK_FORMAT: 'this.level-pack/shared-texture/1';
export type LevelPackFormat = typeof LEVEL_PACK_FORMAT | typeof POSITION_MORPH_LEVEL_PACK_FORMAT |
  typeof SHARED_TEXTURE_LEVEL_PACK_FORMAT;
export type LevelPackSource = {id: string; document: WorldDocument};
export type LevelPackOptions = {assetCatalog?: AssetCatalog; format?: LevelPackFormat};

/** Node-only, offline. Returns canonical UTF-8 JSON text for trusted host inputs. */
export function cookLevelPack(levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<string>;
/** Node-only, offline. Replaces one local destination by same-filesystem rename. */
export function writeLevelPack(path: string, levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<void>;
/** Checks canonical format, selected content integrity and SceneV2 admission. */
export function loadPackedLevel(text: string, levelId: string, options?: {format?: LevelPackFormat}): Promise<{
  document: WorldDocument; assetCatalog: AssetCatalog; fingerprint: string;
  /** Shared-texture format only: the textures decoded for this level, sorted by hash, with the assets naming them. */
  textures?: {sha256: string; bytes: number; assets: string[]}[];
}>;

/** Canonical pack text and exactly which level IDs passed or skipped World admission. */
export type IncrementalLevelPackReport = {
  text: string; validated: string[]; reused: string[];
  /** Shared-texture format only. */
  resources?: LevelPackResources;
};
/** What one shared-texture cook did, at the granularity of assets and textures. */
export type LevelPackResources = {
  /** Asset IDs split in this cook, and those whose split was kept from the last successful cook. */
  assets: {cooked: string[]; kept: string[]};
  /** One record per distinct embedded PNG, sorted by hash, with the sorted IDs of the assets that use it. */
  textures: {sha256: string; bytes: number; width: number; height: number; assets: string[]}[];
  /** Approved GLB bytes referenced by the pack, and the bytes actually carried once sharing is applied. */
  bytes: {assets: number; stored: number};
};
/** A bounded process-local, single-transaction cache, never seeded from external packs. */
export function createIncrementalLevelPackCooker(): {
  cook(levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<IncrementalLevelPackReport>;
  write(path: string, levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<IncrementalLevelPackReport>;
};
