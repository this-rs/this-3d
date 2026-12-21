import type {CellIndex} from './cell-residency.js';
import type {HostDespawn, HostSpawn, Intent, TickReceipt} from '../src/world.js';

/** The view side of a publication. Called after the world has stepped; a throw is recorded as a fault, not propagated. */
export interface CellView<V> {
  show(cell: CellIndex, visual: V): void;
  /** A resident cell gets a new visual (another level of detail, another revision). Its body is not touched. */
  swap(cell: CellIndex, visual: V, previous: V): void;
  /** Also called for every cell still on stage when the publisher is closed. */
  hide(cell: CellIndex, visual: V): void;
}
type SteppedWorld = {
  readonly tick: number;
  step(commands?: Intent[], options?: {spawns?: HostSpawn[]; despawns?: HostDespawn[]; [option: string]: unknown}): TickReceipt;
};

/**
 * Publish cells whole: the collision of a cell (a body declared `activation: 'streamed'`) and its view
 * appear, are replaced and leave in the same tick boundary, or neither does.
 */
export function createCellPublisher<V>(options: {
  cellSize: number;
  loadRadius: number;
  keepRadius?: number;
  maxResident: number;
  maxLoading?: number;
  maxReplacing?: number;
  /** The streamed body of a cell, or null for a cell that is only seen. */
  bodyOf(cell: CellIndex): string | null;
  /** Build the view of a cell off stage. An aborted or superseded result is disposed, never shown. */
  prepare(cell: CellIndex, context: {signal: AbortSignal; revision: number}): {visual: V; dispose(): void} | Promise<{visual: V; dispose(): void}>;
  view: CellView<V>;
}): {
  cellOf(position: readonly [x: number, z: number]): CellIndex;
  focus(position: readonly [x: number, z: number]): CellIndex;
  /** Ask for a new revision of a cell. A resident cell keeps its body: only its view is swapped. */
  invalidate(cell: CellIndex): number;
  pump(): {loading: number; ready: number; resident: number; blocked: number};
  settled(): Promise<void>;
  /** One world step with this tick's publication. If the world refuses it, nothing is published. */
  step(world: SteppedWorld, commands?: Intent[], options?: {spawns?: HostSpawn[]; despawns?: HostDespawn[]; [option: string]: unknown}): {
    receipt: TickReceipt; tick: number;
    added: {cell: CellIndex; revision: number}[]; removed: CellIndex[]; failed: {cell: CellIndex; revision: number; reason: string}[];
  };
  published(): {cell: CellIndex; revision: number; body: string | null}[];
  takeFaults(): {tick: number; cell: CellIndex; call: 'show' | 'swap' | 'hide'; reason: string}[];
  stats(): {
    started: number; published: number; replaced: number; evicted: number; cancelled: number; discarded: number; failed: number;
    disposed: number; peakResident: number; peakHeld: number; peakLoading: number; resident: number; loading: number; ready: number;
  };
  close(): void;
};
