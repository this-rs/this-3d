import type {AssetCatalog} from '../src/asset-catalog.js';
import type {PreparedRoot} from './pose-three.js';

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
  /**
   * Decodes off the render path. Rejects on a missing asset, bones or clips that are not the same, a budget, a failed decode or an
   * abort; nothing is visible either way.
   */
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

/** What `createAssetAnimator`, `createGraphAnimator` and `bindPose` give: who moves an asset, and goes on with another of the same bones. */
export type AssetMover = {prepare(root: any, clips: any): PreparedRoot; moveTo(root: PreparedRoot): PreparedRoot};

/**
 * `built` is the result of `buildSceneV2WithAssets` for this `scene` and
 * `assetCatalog`: from each commit on, its `assets` have the root that is
 * shown, and its `objects` stay those of its nodes. No World is involved.
 */
export function createAssetRevisions(
  built: {readonly assets: ReadonlyMap<string, {root: unknown; clips: unknown[]}>; readonly objects: ReadonlyMap<string, unknown>},
  scene: {nodes: readonly {id: string; asset?: string; castsShadow?: boolean; receivesShadow?: boolean}[]},
  options: {
    assetCatalog: AssetCatalog;
    /** Defaults to the package GLB loader. */
    load?: (catalog: AssetCatalog, id: string) => Promise<{scene: unknown; animations?: unknown[]}>;
    /** Applied to the staged roots, which are resident next to the mounted ones. */
    budget?: {triangles?: number; vertices?: number};
    /**
     * Who moves each node whose asset has bones, shapes or clips, by its id; `null` where nobody does. It goes on where it was with
     * each revision, at the same moment of the same clip.
     */
    animators?: ReadonlyMap<string, AssetMover | null> | Readonly<Record<string, AssetMover | null>>;
  },
): AssetRevisions;
