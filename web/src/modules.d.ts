import type {Intent, BodyWrench, TickReceipt, Pose, Observation} from './world.js';

export const MODULE_API: 'this.module/1';
/**
 * A world read by name (`pose`, `raycast`, `overlapSphere`, `overlapBox`, `overlapCapsule`, `sweepSphere`,
 * `sweepBox`, `sweepCapsule`, `rigidBodyKinematics`, `rigidBodyReference`, `jointState`, `removal`),
 * or `observe:<actor>`, `intent:<actor>`, `wrench:<body>`.
 */
export type ModuleCapability = string;
export type ModuleIntent = {actor: string; move: [number, number]; jump?: boolean};
export type ModuleWrench = {body: string; force?: [number, number, number]; torque?: [number, number, number]};
export type ModuleView = {
  readonly tick: number;
  readonly pose?: (id: string) => Pose | undefined;
  readonly observe?: {readonly [actor: string]: () => Observation};
  readonly [read: string]: unknown;
};
export type ModuleDefinition<S = unknown> = {
  api: typeof MODULE_API;
  /** Lower-case token; also the key of the host grant. */
  id: string;
  /** Positive integer. */
  version: number;
  /** What the tick function will be handed. Each entry must be granted by the host. */
  requires: readonly ModuleCapability[];
  budget: {
    /** Intents plus wrenches per tick, 0..64. */
    commands: number;
    /** Size of the JSON state, 2..1,048,576 bytes. */
    stateBytes: number;
    /** Optional wall time per tick in milliseconds, measured with the host's clock. */
    millis?: number;
  };
  /** Pure: reads the view, returns the next state and this tick's commands. */
  tick(input: {tick: number; state: S | null; view: ModuleView}): {state?: S | null; intents?: ModuleIntent[]; wrenches?: ModuleWrench[]};
  /** Convert the previous version's state. Required when the version changes. */
  migrate?(state: unknown, fromVersion: number): S | null;
};
export type ModuleReport = {
  id: string; version: number;
  status: 'ok' | 'fault' | 'suspended';
  reason?: string;
  suspended?: true;
  reload?: {outcome: 'committed' | 'rolled-back'; from: number; to: number; reason?: string};
};
type HostedWorld = {
  readonly tick: number;
  actor(id: string): {observe(): Observation; intent(move: [number, number], observedAt: number, options?: {jump?: boolean}): Intent};
  step(commands?: Intent[], options?: {wrenches?: BodyWrench[]; [option: string]: unknown}): TickReceipt;
  [read: string]: any;
};
/** A host-side extension port. A discipline for trusted host code, not a security sandbox. */
export function createModuleHost(world: HostedWorld, options?: {
  grants?: {readonly [moduleId: string]: readonly ModuleCapability[]};
  /** Consecutive faulty ticks before a module is suspended, 1..16 (default 3). */
  maxStrikes?: number;
  now?: () => number;
}): {
  readonly tick: number;
  register(module: ModuleDefinition<any>, initialState?: unknown): void;
  /** Queue a replacement for the next tick boundary; it is rolled back if its migration or first tick fails. */
  stage(module: ModuleDefinition<any>): void;
  state(id: string): {id: string; version: number; status: 'ok' | 'suspended'; strikes: number; state: unknown} | undefined;
  resume(id: string): void;
  step(commands?: Intent[], options?: Parameters<HostedWorld['step']>[1]): {receipt: TickReceipt; modules: ModuleReport[]};
};
