import type {MODULE_API, ModuleCapability, ModuleReport} from './modules.js';
import type {Intent, TickReceipt} from './world.js';

export const MAX_CODE: number;
/** The longest time budget, in milliseconds. */
export const MAX_MILLIS: number;
/** Reads of the world by one module in one tick. */
export const MAX_READS: number;

/**
 * A module as text. `code` is the body of a function that returns `{tick, migrate?}`, the functions of
 * `ModuleDefinition`, with one difference: the reads of `view` return promises, and `tick` may be asynchronous.
 *
 * `return {async tick({tick, state, view}) { const {position} = await view.pose('crate'); return {state: position}; }};`
 */
export type SandboxedModule = {
  api: typeof MODULE_API; id: string; version: number;
  requires: readonly ModuleCapability[];
  budget: {commands: number; stateBytes: number; /** Required, up to MAX_MILLIS: past it the cell is ended, whatever it is doing. */ millis: number};
  code: string;
};
/** What a cell is asked to run, and how it answers. `most` bounds every message in characters. */
export type CellRequest = {script: string; most: number; text(message: string): void; dead(reason?: string): void};
export type Cell = {send(message: string): void; close(): void};

type HostedWorld = {
  readonly tick: number;
  step(commands?: Intent[], options?: any): TickReceipt;
  [read: string]: any;
};
/**
 * A module host whose modules each run in a cell of their own. All of them read the committed state at the same
 * time; their commands go to the world together, in the order of their IDs. The world must not be stepped by
 * anyone else while `step` is under way.
 */
export function createSandboxedModuleHost(world: HostedWorld, options: {
  /** Starts a cell: `openBrowserCell`, or `openNodeCell` of `@this-rs/3d/module-sandbox/node`. */
  open(request: CellRequest): Cell;
  grants?: {readonly [moduleId: string]: readonly ModuleCapability[]};
  maxStrikes?: number;
  /** Time a cell may take to start, before any budget counts (default 5000 ms). */
  bootMillis?: number;
}): {
  readonly tick: number;
  readonly cells: {started: number; ended: number};
  register(module: SandboxedModule, initialState?: unknown): void;
  stage(module: SandboxedModule): void;
  state(id: string): {id: string; version: number; status: 'ok' | 'suspended'; strikes: number; state: unknown} | undefined;
  resume(id: string): void;
  step(commands?: Intent[], options?: Parameters<HostedWorld['step']>[1]): Promise<{receipt: TickReceipt; modules: ModuleReport[]}>;
  close(): void;
};
/** In a page: a worker started by a hidden frame that has an origin of its own, no network and no storage. */
export function openBrowserCell(request: CellRequest, options?: {document?: Document}): Cell;
