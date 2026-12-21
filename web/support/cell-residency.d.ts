export type CellIndex = [i: number, j: number];
export interface CellResource { dispose(): void }
export interface CellChange<R extends CellResource> {
  tick: number;
  /** Cells that become resident now; `replaces` is the older version being superseded, if any. */
  added: {cell: CellIndex; revision: number; resource: R; replaces?: R}[];
  /** Cells that stop being resident now. Their resources are disposed after `apply` returns. */
  removed: {cell: CellIndex; revision: number; resource: R}[];
  /** Preparations that failed since the previous commit; a resident older version stays. */
  failed: {cell: CellIndex; revision: number; reason: string}[];
}
export function createCellResidency<R extends CellResource>(options: {
  /** World units per cell; cell [i, j] is centred on [i·cellSize, j·cellSize]. */
  cellSize: number;
  /** Cells within this Chebyshev distance of the focus are requested (0..8). */
  loadRadius: number;
  /** Resident cells are kept up to this distance: hysteresis. Default loadRadius + 1. */
  keepRadius?: number;
  /** Cells held (resident, arriving or waiting) never exceed this; at least (2·loadRadius + 1)². */
  maxResident: number;
  /** New cells in flight at once (default 4). */
  maxLoading?: number;
  /**
   * New revisions of resident cells in flight or waiting for their commit (default 1). They are counted
   * apart: a refresh holds one resource more while both versions exist, but never retires another cell
   * and never takes the slot of a cell that is arriving.
   */
  maxReplacing?: number;
  /** Build everything a cell needs. An aborted or superseded result is disposed, never published. */
  prepare(cell: CellIndex, context: {signal: AbortSignal; revision: number}): R | Promise<R>;
}): {
  cellOf(position: readonly [x: number, z: number]): CellIndex;
  focus(position: readonly [x: number, z: number]): CellIndex;
  invalidate(cell: CellIndex): number;
  pump(): {loading: number; ready: number; resident: number; blocked: number};
  settled(): Promise<void>;
  commit(tick: number, apply?: (change: CellChange<R>) => void): {
    tick: number; added: {cell: CellIndex; revision: number}[]; removed: CellIndex[]; failed: CellChange<R>['failed'];
  };
  resident(): {cell: CellIndex; revision: number}[];
  stats(): {
    started: number; published: number; replaced: number; evicted: number; cancelled: number; discarded: number; failed: number;
    disposed: number; peakResident: number; peakHeld: number; peakLoading: number; resident: number; loading: number; ready: number;
  };
  close(): void;
};
