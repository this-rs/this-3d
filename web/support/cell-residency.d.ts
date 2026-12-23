export type CellIndex = [i: number, j: number];
export type CellPoint = readonly [x: number, z: number];
/** Bytes by kind of memory, under names of your own: `{gpu: 81920, ram: 85000}`. */
export type CellBytes = Readonly<Record<string, number>>;
export interface CellResource {
  /** What it takes, where `maxBytes` or `stats()` are to count it. */
  readonly bytes?: CellBytes;
  dispose(): void;
}
/** One version of a cell. `level` is there when the residency has `levels`: 0 is the finest. */
export interface CellVersion {cell: CellIndex; revision: number; level?: number}
export interface CellFailure {cell: CellIndex; revision: number; reason: string}
export interface CellChange<R extends CellResource> {
  tick: number;
  /** Versions that become resident now; `replaces` is the one being superseded, if any. */
  added: (CellVersion & {resource: R; replaces?: R})[];
  /** Cells that stop being resident now. Their resources are disposed after `apply` returns. */
  removed: (CellVersion & {resource: R})[];
  /** Preparations that failed since the previous commit; a resident older version stays. */
  failed: CellFailure[];
}
/** What a commit did, or would like to be told: `refused` versions are released, and what they were to replace stays. */
export interface CellVerdict {refused?: {cell: CellIndex; reason: string}[]}
export interface CellContext {signal: AbortSignal; revision: number; level?: number}
export interface CellResidencyStats {
  started: number; published: number; replaced: number; evicted: number; cancelled: number; discarded: number; failed: number;
  disposed: number; peakResident: number; peakHeld: number; peakLoading: number; resident: number; loading: number; ready: number;
  /** By kind of memory: of what is resident, of what is held or expected as well, and the most of each. */
  bytes: Record<string, {resident: number; held: number; peakResident: number; peakHeld: number}>;
}
export type CellPumped = {loading: number; ready: number; resident: number; /** Wanted, and without a slot, a place or memory yet. */ blocked: number};
export interface CellReach {
  /** Cells within this Chebyshev distance of a centre are requested (0..24). */
  loadRadius?: number;
  /**
   * Instead of `loadRadius`, one growing radius for each level of detail, the finest first, at most eight: a cell is
   * wanted at the first level whose radius holds it. Nearer, it is asked for finer at once; farther, coarser only past
   * the margin between the load and the keep radius.
   */
  levels?: readonly number[];
  /** Resident cells are kept up to this distance: hysteresis. Default load radius + 1, at most 32. */
  keepRadius?: number;
  /** Cells held (resident, arriving or waiting) never exceed this; at least (2·loadRadius + 1)², at most 4096. */
  maxResident: number;
  /** New cells in flight at once (default 4). */
  maxLoading?: number;
  /**
   * New versions of resident cells in flight or waiting for their commit (default 1). They are counted apart: while
   * both versions exist one resource more is held, but asking for one never retires another cell and never takes the
   * slot of a cell that is arriving.
   */
  maxReplacing?: number;
  /** At most so many versions become resident in one commit, the nearest first (default: all that are ready). */
  maxPublishing?: number;
  /** At most so many cells leave in one commit, the farthest first (default: all that must). */
  maxRetiring?: number;
  /**
   * What is resident never takes more than this, by kind of memory. When it is short, everything comes at its coarsest
   * first, nearest first, and then the nearest finer.
   */
  maxBytes?: CellBytes;
}
export function createCellResidency<R extends CellResource>(options: CellReach & {
  /** World units per cell; cell [i, j] is centred on [i·cellSize, j·cellSize]. */
  cellSize: number;
  /** What a version will take, if it is known before it is there; else as much as the biggest seen of its level. What it did take counts from then on. */
  bytesOf?(cell: CellIndex, version: {revision: number; level?: number}): CellBytes | undefined;
  /** Build everything a cell needs. An aborted or superseded result is disposed, never published. */
  prepare(cell: CellIndex, context: CellContext): R | Promise<R>;
}): {
  cellOf(position: CellPoint): CellIndex;
  /** The centre of interest, or one to sixty-four of them: a cell is as near as it is to the nearest. */
  focus(position: CellPoint): CellIndex;
  focus(positions: readonly CellPoint[]): CellIndex[];
  invalidate(cell: CellIndex): number;
  /** Take a resident cell out at the next commit, and ask for it again only once it has changed or has been left behind. */
  withdraw(cell: CellIndex, reason: string): boolean;
  pump(): CellPumped;
  settled(): Promise<void>;
  /** Cells within the load radius that are not resident, nearest first. */
  missing(): CellIndex[];
  commit(tick: number, apply?: (change: CellChange<R>) => CellVerdict | void, room?: {publish?: number; retire?: number}): {
    tick: number; added: CellVersion[]; removed: CellIndex[]; failed: CellFailure[];
  };
  resident(): CellVersion[];
  stats(): CellResidencyStats;
  close(): void;
};
