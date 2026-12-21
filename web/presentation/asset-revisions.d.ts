import type {AssetCatalog} from '../src/asset-catalog.js';

/** One asset moving from one approved content hash to another, on every node that shows it. */
export type AssetRevisionChange = {asset: string; from: string; to: string; nodes: string[]};
export type AssetRevisionPreview = {
  /** Declared cost of each change: catalog metadata multiplied by the number of nodes. */
  changes: (AssetRevisionChange & {triangles: number; vertices: number})[];
  /** Assets in use whose hash is the mounted one: not decoded, not touched. */
  unchanged: string[];
  cost: {triangles: number; vertices: number};
};
export type AssetRevisionRecord = {tick: number; kind: 'commit' | 'undo'; changes: AssetRevisionChange[]};

export type AssetRevisions = {
  current(): {asset: string; sha256: string; nodes: string[]}[];
  /** Decodes off the render path. Rejects on a missing asset, an animated asset, a budget, a failed decode or an abort; nothing is visible either way. */
  stage(nextCatalog: AssetCatalog, options?: {signal?: AbortSignal}): Promise<AssetRevisionPreview>;
  discard(): boolean;
  /** One synchronous swap. `tick` is the world tick just committed; it never goes backwards. */
  commit(tick: number): AssetRevisionRecord;
  /** Restores the roots kept by the last commit, without decoding. One level. */
  undo(tick: number): AssetRevisionRecord;
  release(): boolean;
  history(): AssetRevisionRecord[];
  dispose(): void;
};

/**
 * Static visual assets only. `built` is the result of `buildSceneV2WithAssets`
 * for this `scene` and `assetCatalog`. No World is involved.
 */
export function createAssetRevisions(
  built: {assets: Map<string, {root: unknown; clips: unknown[]}>; objects: Map<string, unknown>},
  scene: {nodes: readonly {id: string; asset?: string; castsShadow?: boolean; receivesShadow?: boolean}[]},
  options: {
    assetCatalog: AssetCatalog;
    /** Defaults to the package GLB loader. */
    load?: (catalog: AssetCatalog, id: string) => Promise<{scene: unknown}>;
    /** Applied to the staged roots, which are resident next to the mounted ones. */
    budget?: {triangles?: number; vertices?: number};
  },
): AssetRevisions;
