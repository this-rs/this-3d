import type {CellIndex} from './cell-residency.js';
import type {CellMesh, CellTile} from './cell-tiles.js';

export interface CellAnswer {
  /** Without `heights` unless they were asked for. */
  tile: Omit<CellTile, 'heights'> & {heights?: Float32Array};
  mesh?: CellMesh;
  /** Bytes of the file, and how many of them came over the network or from the disk: none when it was still held. */
  size: number;
  network: number;
  /** Times it was tried again. */
  tries: number;
  /** Milliseconds, in the worker. */
  took: {read: number; decode: number; mesh: number};
}
export interface CellLoaderStats {
  asked: number; loaded: number; failed: number; cancelled: number; retried: number; cached: number; pending: number;
  bytes: number;
  ms: {read: number; decode: number; mesh: number};
}
/** A thread of its own, however it is made: for a host that has its own way of starting workers. */
export interface CellWorker {
  post(message: unknown): void;
  listen(answer: (message: any) => void, crash: (error: Error) => void): void;
  stop(): void;
  busy(on: boolean): void;
}
/**
 * Reads tiles and decodes them in workers. `@this-rs/3d/cell-loader` is for a page, `@this-rs/3d/cell-loader/node` for
 * Node, where `file:` URLs are read from the disk.
 */
export function createCellLoader(options: {
  urlOf(cell: CellIndex, version: {level: number; revision: number}): string | URL;
  /** 0..8 (default 1). None: everything is done where the loader is. */
  workers?: number;
  /** Times a request is tried again when that may help (default 2), and how long it waits before the first, twice as long each time (default 250 ms). */
  retries?: number;
  backoff?: number;
  /** Bytes of files held for the next request (default 4e6). */
  maxCached?: number;
  worker?(): CellWorker;
  read?(url: string, options: {signal: AbortSignal; priority?: 'high' | 'low' | 'auto'; reload: boolean}): Promise<Uint8Array>;
}): {
  /** Heights for the world, vertices for a view, or both: arrays of their own, handed over by the worker. */
  load(cell: CellIndex, what?: {level?: number; revision?: number; signal?: AbortSignal; heights?: boolean; mesh?: boolean; priority?: 'high' | 'low' | 'auto'}): Promise<CellAnswer>;
  stats(): CellLoaderStats;
  close(): void;
};
