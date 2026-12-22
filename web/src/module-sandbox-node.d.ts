import type {Cell, CellRequest} from './module-sandbox.js';

/** The flags of the process of a cell, besides those of its heap. */
export const CELL_FLAGS: readonly string[];
/** Under Node 22.13 or later: a process with no permission and at most `heapMb` megabytes of heap, 16..4096 (default 64). */
export function openNodeCell(request: CellRequest, options?: {heapMb?: number}): Cell;
