import type {AssetCatalog} from '../src/asset-catalog.js';
import type {WorldDocument} from '../src/world.js';

export const LEVEL_PACK_FORMAT: 'this.level-pack/1';
export const POSITION_MORPH_LEVEL_PACK_FORMAT: 'this.level-pack/three-position-morph/1';
export type LevelPackFormat = typeof LEVEL_PACK_FORMAT | typeof POSITION_MORPH_LEVEL_PACK_FORMAT;
export type LevelPackSource = {id: string; document: WorldDocument};
export type LevelPackOptions = {assetCatalog?: AssetCatalog; format?: LevelPackFormat};

/** Node-only, offline. Returns canonical UTF-8 JSON text for trusted host inputs. */
export function cookLevelPack(levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<string>;
/** Node-only, offline. Replaces one local destination by same-filesystem rename. */
export function writeLevelPack(path: string, levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<void>;
/** Checks canonical format, selected content integrity and SceneV2 admission. */
export function loadPackedLevel(text: string, levelId: string, options?: {format?: LevelPackFormat}): Promise<{
  document: WorldDocument; assetCatalog: AssetCatalog; fingerprint: string;
}>;

/** Canonical pack text and exactly which level IDs passed or skipped World admission. */
export type IncrementalLevelPackReport = {text: string; validated: string[]; reused: string[]};
/** A bounded process-local, single-transaction cache, never seeded from external packs. */
export function createIncrementalLevelPackCooker(): {
  cook(levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<IncrementalLevelPackReport>;
  write(path: string, levels: readonly LevelPackSource[], options?: LevelPackOptions): Promise<IncrementalLevelPackReport>;
};
