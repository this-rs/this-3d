import type {CheckpointMigrationMode} from './index.js';

export const PORT_FORMAT: 'this.coupling-port/1';
export const PORT_UNITS: readonly ['kg·m/s', 'kg', 'm³', 'J', 'mol'];
export const MAX_PORT_STRIDE: 64;
export const MAX_PORT_WINDOW: 256;
export const MAX_PORT_CHANNELS: 65536;
export const MAX_PORT_TICK: number;

export type PortUnit = (typeof PORT_UNITS)[number];

/**
 * One solver behind a port. A state is the side's own value and is never written to: `advance` returns a new
 * one. A side may keep a working solver as a cache, but must give the same answer from any state it is handed.
 */
export interface CouplingSide<State = unknown, View = unknown, Limits = unknown, Encoded = unknown> {
  readonly id: string;
  /** Unit of the exchanged quantity; must be the port's. */
  readonly unit: PortUnit;
  /** Unit of what `view` shows the law; must be what the law reads. */
  readonly observes: string;
  /** Seconds of one own step: a whole number of fine ticks, at most 64. */
  readonly period: number;
  /** Number of places that can receive the quantity (nodes, cells…). */
  readonly channels: number;
  /** Published as is in the manifest and the report. */
  readonly resolution: Readonly<Record<string, number>>;
  /** Names the side's own configuration, so that a checkpoint cannot be put back on another. */
  readonly identity: string;
  initial(): State;
  view(state: State): View;
  /** One own step, having received `received[channel]` of the quantity over it. Throws to refuse. */
  advance(state: State, received: Float64Array, limits?: Limits): State;
  encode(state: State): Encoded;
  decode(saved: Encoded, checkpointMigration?: CheckpointMigrationMode): State;
  /** What the side holds of the quantity. Given together with `supplied`, or not at all. */
  amount?(state: State): number;
  /** What the side has taken so far from outside the port (pins, gravity…). */
  supplied?(state: State): number;
  measure?(state: State): unknown;
}

export interface CouplingLaw<ViewA = unknown, ViewB = unknown> {
  readonly id: string;
  /** The observable the law reads of both sides, or of the first side then of the second. */
  readonly reads: string | readonly [string, string];
  /** Add to `intoA` and `intoB` what each side receives over `dt`. The two sums must cancel. */
  exchange(a: ViewA, b: ViewB, dt: number, intoA: Float64Array, intoB: Float64Array): void;
}

export interface CouplingManifest {
  readonly format: typeof PORT_FORMAT;
  readonly dt: number;
  /** Fine ticks per `advance`: the least common multiple of the two strides. */
  readonly window: number;
  readonly quantity: {readonly name: string; readonly unit: PortUnit};
  readonly law: {readonly id: string; readonly reads: string | readonly [string, string]};
  readonly sides: readonly {
    readonly id: string;
    readonly unit: PortUnit;
    readonly observes: string;
    readonly period: number;
    readonly stride: number;
    readonly channels: number;
    readonly resolution: Readonly<Record<string, number>>;
    readonly identity: string;
  }[];
}

export interface CouplingReceipt {
  tick: number;
  /** What the second side received over the window. */
  transferred: number;
  /** What each side's account missed over the window; `null` for a side that gives no account. */
  residual: [number | null, number | null];
}

export interface CouplingReport {
  tick: number;
  time: number;
  quantity: {name: string; unit: PortUnit};
  transferred: number;
  sides: {
    id: string;
    period: number;
    stride: number;
    resolution: Record<string, number>;
    verified: boolean;
    residual: number | null;
    worstResidual: number | null;
    measure?: unknown;
  }[];
}

export interface CouplingCheckpoint {
  format: typeof PORT_FORMAT;
  producer: string;
  stateCodec: string;
  port: string;
  tick: number;
  sides: [unknown, unknown];
  ledger: {transferred: number; residual: [number, number]; worst: [number, number]};
}

export interface CouplingPort {
  readonly manifest: CouplingManifest;
  readonly signature: string;
  readonly tick: number;
  readonly time: number;
  /** One window, published whole or not at all. `limits[sideId]` is handed to that side's `advance`. */
  advance(expectedTick: number, options?: {limits?: Record<string, unknown>}): CouplingReceipt;
  /** A detached copy of one side's committed state, in that side's encoding. */
  side(id: string): unknown;
  report(): CouplingReport;
  checkpoint(): CouplingCheckpoint;
  dispose(): void;
}

export function createCouplingPort(
  config: {
    /** Seconds of one fine tick, 1e-6 to 1. */
    dt: number;
    quantity: {name: string; unit: PortUnit};
    sides: readonly [CouplingSide<any, any, any, any>, CouplingSide<any, any, any, any>];
    law: CouplingLaw<any, any>;
  },
  options?: {checkpoint?: CouplingCheckpoint; checkpointMigration?: CheckpointMigrationMode},
): CouplingPort;
