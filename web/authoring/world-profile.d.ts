/** The timer queries of a WebGL 2 context, or `{ext: null}` when it has none that count. */
export function elapsedTimer(gl: WebGL2RenderingContext): {ext: any; counterBits: number | null};

/** Milliseconds over the last readings of one pass. */
export type GpuPass = {samples: number; last: number; median: number; most: number};
export interface GpuTimer {
  /** False when the browser offers no timer query: `time` then only draws. */
  readonly supported: boolean;
  /** Runs `draw` inside a query and returns what it returns. One pass at a time. */
  time<T>(name: string, draw: () => T): T;
  /** Read the queries that are ready, without waiting for any: once a frame. Returns how many were read. */
  poll(): number;
  report(): {
    status: 'ok' | 'unsupported' | 'context-lost';
    pending: number;
    /** Thrown away because the GPU was interrupted while they ran. */
    discarded: number;
    /** Drawn without a query: too many were under way. */
    skipped: number;
    passes: {[name: string]: GpuPass};
  };
  dispose(): void;
}
export function createGpuTimer(gl: WebGL2RenderingContext, options?: {
  /** Readings kept by pass (default 240). */
  keep?: number;
  /** Queries under way at most (default 64). */
  pending?: number;
}): GpuTimer;

/**
 * Follow the memory of every WebAssembly module instantiated from now on, the physics among them. It grows and never
 * shrinks: its size is the most that was ever needed.
 */
export function watchWasmMemory(scope?: {WebAssembly: typeof WebAssembly}): {bytes(): number; readonly count: number; stop(): void};
/** The JavaScript heap as the host tells it, or null when it does not. */
export function readHeap(scope?: object): Promise<{bytes: number; source: 'process.memoryUsage' | 'measureUserAgentSpecificMemory' | 'performance.memory'} | null>;
