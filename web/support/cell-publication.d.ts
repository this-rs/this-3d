import type {CellBytes, CellContext, CellFailure, CellIndex, CellPoint, CellPumped, CellReach, CellResidencyStats, CellVersion} from './cell-residency.js';
import type {Vec3Array} from '../src/index.js';
import type {BornSurface, HostDespawn, HostSpawn, Intent, TickReceipt} from '../src/world.js';

/**
 * The view side of a publication. `show`, `swap`, `hide` and `move` are called after the world has stepped; what throws
 * is told by `takeFaults()` and never stops the step. `at` is where the middle of the cell is in the frame of the world.
 */
export interface CellView<V> {
  /** Asked before the world hears of a cell, perhaps more than once: throw, and neither its view nor its ground is published. */
  stage?(cell: CellIndex, visual: V, version: {revision: number; level?: number}): void;
  /** Thrown at, the cell is taken off again: with its ground at the next step where the two are one, alone where they are apart. */
  show(cell: CellIndex, visual: V, at: Vec3Array): void;
  /** A resident cell gets a new visual, another level of detail or another revision. All or nothing: if it throws, the old one is still there, and stays. */
  swap(cell: CellIndex, visual: V, previous: V, at: Vec3Array): void;
  /** Also called for every cell still on stage when the publisher is closed. If it throws it is asked again at every step, and nothing is released before. */
  hide(cell: CellIndex, visual: V): void;
  /** The frame of the world has moved. Leave it out if you move everything together. */
  move?(cell: CellIndex, visual: V, at: Vec3Array): void;
}
export type CellFault = {tick: number; cell: CellIndex; call: 'stage' | 'show' | 'swap' | 'hide' | 'move'; reason: string};
type SteppedWorld = {
  readonly tick: number;
  readonly origin?: Vec3Array;
  step(commands?: Intent[], options?: StepOptions): TickReceipt;
};
type StepOptions = {origin?: Vec3Array; spawns?: HostSpawn[]; despawns?: HostDespawn[]; [option: string]: unknown};
/** Move the frame of the world to the first point of `focus` once that is farther than this from where the frame is, in metres along x or z (at most 8192). */
export type CellRecentring = {beyond: number};
/**
 * What a cell puts in the world. `body` alone names a streamed body of the document; with `like`, it is a copy, named
 * after the cell unless you name it, in the middle of the cell unless you place it (in the frame of the document).
 */
export type CellSpawn = {body?: string; like?: string; position?: Vec3Array; rotation?: [number, number, number, number]; surface?: BornSurface};
type Prepared<V> = {visual: V; bytes?: CellBytes; dispose(): void};

/**
 * Publish cells whole: the collision of a cell and its view appear, are replaced and leave in the same tick boundary,
 * or neither does.
 */
export function createCellPublisher<V>(options: CellReach & {
  cellSize: number;
  recentre?: CellRecentring;
  /** The streamed body of a cell, or null for a cell that is only seen. Not asked where `prepare` brings `spawn`. */
  bodyOf?(cell: CellIndex): string | null;
  /** Build the view of a cell off stage, and its ground if it has its own. An aborted or superseded result is disposed, never shown. `spawn` is let go of once the world has it. */
  prepare(cell: CellIndex, context: CellContext): Prepared<V> & {spawn?: CellSpawn | null} | Promise<Prepared<V> & {spawn?: CellSpawn | null}>;
  view: CellView<V>;
}): {
  cellOf(position: CellPoint): CellIndex;
  focus(position: CellPoint): CellIndex;
  focus(positions: readonly CellPoint[]): CellIndex[];
  /**
   * Ask for a new revision of a cell. Its body stays if the new version has one of the same name: only the view is
   * swapped. Under another name the new ground is laid over the old in the same step.
   */
  invalidate(cell: CellIndex): number;
  pump(): CellPumped;
  settled(): Promise<void>;
  missing(): CellIndex[];
  /** One world step with this tick's publication. If the world refuses it, nothing is published. */
  step(world: SteppedWorld, commands?: Intent[], options?: StepOptions): {
    receipt: TickReceipt; tick: number; added: CellVersion[]; removed: CellIndex[]; failed: CellFailure[];
  };
  published(): (CellVersion & {body: string | null})[];
  /** View calls that threw since the last read. */
  takeFaults(): CellFault[];
  stats(): CellResidencyStats;
  close(): void;
};

/**
 * The ground that the world needs around whoever moves, and the view of it from farther and at several levels of
 * detail, each with its own reach and budgets. Whatever the view does, the world is the same.
 */
export function createCellStreams<V = never>(options: {
  cellSize: number;
  recentre?: CellRecentring;
  /** Where the middle of a cell is, in the frame of the document (default [i·cellSize, 0, j·cellSize]). */
  placeOf?(cell: CellIndex): Vec3Array;
  /** `maxPublishing` is 16 unless you say: one tick takes thirty-two births, and as many removals. */
  ground: CellReach & {
    bytesOf?(cell: CellIndex, version: {revision: number; level?: number}): CellBytes | undefined;
    prepare(cell: CellIndex, context: CellContext): {spawn: CellSpawn | null; bytes?: CellBytes; dispose(): void} | Promise<{spawn: CellSpawn | null; bytes?: CellBytes; dispose(): void}>;
  };
  /** `maxPublishing` is 8 unless you say. */
  view?: CellReach & CellView<V> & {
    bytesOf?(cell: CellIndex, version: {revision: number; level?: number}): CellBytes | undefined;
    prepare(cell: CellIndex, context: CellContext): Prepared<V> | Promise<Prepared<V>>;
  };
}): {
  cellOf(position: CellPoint): CellIndex;
  /** Whoever moves, in the frame of the document. Ground comes around all of them; the view looks from the first. */
  focus(position: CellPoint): CellIndex;
  focus(positions: readonly CellPoint[]): CellIndex[];
  /** The same, told by the world itself: bodies and actors by ID. */
  follow(world: SteppedWorld & {pose(id: string): {position: Vec3Array} | undefined}, ids: readonly string[]): CellIndex[];
  invalidate(cell: CellIndex): {ground: number; view?: number};
  pump(): {ground: CellPumped; view?: CellPumped};
  settled(): Promise<void>;
  /** Where ground is wanted and not there yet, nearest first. */
  missing(): CellIndex[];
  /** One world step with what is due of either. If the world refuses it, neither is published. */
  step(world: SteppedWorld, commands?: Intent[], options?: StepOptions): {
    receipt: TickReceipt; tick: number; ground: {added: CellVersion[]; removed: CellIndex[]; failed: CellFailure[]}; view?: {added: CellVersion[]; removed: CellIndex[]; failed: CellFailure[]};
  };
  published(): {ground: CellVersion[]; view?: CellVersion[]};
  takeFaults(): CellFault[];
  stats(): {ground: CellResidencyStats; view?: CellResidencyStats};
  close(): void;
};
