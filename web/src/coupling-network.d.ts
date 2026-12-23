import type {CheckpointMigrationMode} from './index.js';
import type {CouplingSide} from './coupling-port.js';

export const NETWORK_FORMAT: 'this.coupling-network/1';
export const NETWORK_UNITS: readonly ['kg·m/s', 'kg', 'm³', 'J', 'mol', 'kg·m²/s'];
export const MAX_NETWORK_SIDES: 16;
export const MAX_NETWORK_LINKS: 64;
export const MAX_NETWORK_QUANTITIES: 8;

export type NetworkUnit = (typeof NETWORK_UNITS)[number];

/** What is exchanged: a number at each place, or `components` of them side by side. */
export interface NetworkQuantity {
  name: string;
  unit: NetworkUnit;
  /** 1 to 6; 1 by default. */
  components?: number;
}

/** For each quantity, one number for each place and component: `[x₀, y₀, z₀, x₁, …]`. */
export type NetworkBanks = Record<string, Float64Array>;
/** For each quantity, one number for each component; or the number itself when there is one. */
export type NetworkFigures = Partial<Record<string, readonly number[] | Float64Array | number>>;

/**
 * One solver in a network. A state is the side's own value and is never written to: `advance` returns a new one. A side
 * may keep a working solver as a cache, but must give the same answer from any state it is handed. The sides of a port
 * (`CouplingSide`) are admitted as they are: they exchange the one quantity that has their unit.
 */
export interface NetworkSide<State = unknown, View = unknown, Given = unknown, Encoded = unknown> {
  readonly id: string;
  /** What `view` shows the laws; must be what they read. */
  readonly observes: string;
  /** Seconds of one own step: a whole number of fine ticks, at most 64. */
  readonly period: number;
  /** The quantities it exchanges, and at how many places. */
  readonly exchanges: Readonly<Record<string, number>>;
  readonly resolution: Readonly<Record<string, number>>;
  /** Names the side's own configuration, so that a checkpoint cannot be put back on another. */
  readonly identity: string;
  /** It cannot be undone: it steps once in a window, when all the others have agreed. At most one side is. */
  readonly last?: boolean;
  initial(): State;
  /** What the laws read of it, with what the host has given it for this window. */
  view(state: State, given?: Given): View;
  /** One own step, having received this over it. Throws to refuse. */
  advance(state: State, received: NetworkBanks, given?: Given): State;
  encode(state: State): Encoded;
  decode(saved: Encoded, checkpointMigration?: CheckpointMigrationMode): State;
  /**
   * What `view` would show `since` seconds after its last step, given all it has been given since. In a `foreseen`
   * network it is asked at each fine tick in turn, and again in the same one when a link before has given it something:
   * each law sees what those before it have done. Without it, the side is read as it was.
   */
  foresee?(state: State, received: NetworkBanks, since: number, given?: Given): View;
  /** What the side holds of each quantity it accounts for. Given together with `supplied`, or not at all. */
  amount?(state: State): NetworkFigures;
  /** What it has taken so far from elsewhere than the network. */
  supplied?(state: State): NetworkFigures;
  /** How much its amounts are made of, signs aside: what rounding is told against. The amounts themselves by default. */
  scale?(state: State): NetworkFigures;
  measure?(state: State): unknown;
  /** What it has to say of the step that led to this state: in the receipt, under its name. */
  told?(state: State): unknown;
}

/** Between two sides. With `quantity` it is handed one array for each; with `quantities`, one for each quantity. */
export interface NetworkLaw<ViewA = any, ViewB = any, Banks = Float64Array | NetworkBanks> {
  readonly id: string;
  readonly reads: string | readonly [string, string];
  /**
   * Add to `intoA` and `intoB` what each side receives over `dt`, `time` seconds after the start. The sums must cancel, to
   * a billionth of what moved. A law that adds many shares up in one place, where they may all but cancel, returns how much
   * that was, signs aside: one number for each component of a quantity.
   */
  exchange(a: ViewA, b: ViewB, dt: number, intoA: Banks, intoB: Banks, time: number): void | Readonly<Record<string, readonly number[]>>;
}

export type NetworkLink = {
  between: readonly [string, string];
  law: NetworkLaw<any, any, any>;
  /**
   * Read once this side has stepped, in the same fine tick: with where it now is, and before the other steps. What the
   * one that has gone is given is booked, and changes nothing more for it.
   */
  after?: string;
} & ({quantity: string; quantities?: undefined} | {quantities: readonly string[]; quantity?: undefined});

/**
 * - `explicit`: each side is read where it was at its last step.
 * - `foreseen`: a slower side is read where it has got to since, by its own `foresee`.
 * - `iterated`: all step together, and the exchange is a share of what the laws say before the step and the rest of what
 *   they say after it, found by trying: no stiffness of the exchange makes it unstable. `weight` is the share of after:
 *   ½ (default) is second order and keeps energy, 1 damps.
 */
export type NetworkScheme = 'explicit' | 'foreseen' | 'iterated' |
  {kind: 'explicit' | 'foreseen'} |
  {kind: 'iterated'; /** Relative, 1e-15 to 0.1; 1e-12 by default. */ tolerance?: number; /** Tries before the step is refused; 50 by default. */ most?: number; weight?: number};

export interface NetworkManifest {
  readonly format: typeof NETWORK_FORMAT;
  readonly dt: number;
  /** Fine ticks per `advance`: the least common multiple of the strides, at most 256. */
  readonly window: number;
  readonly scheme: Readonly<Record<string, string | number>>;
  readonly quantities: readonly Readonly<Required<NetworkQuantity>>[];
  readonly sides: readonly {readonly id: string; readonly observes: string; readonly period: number; readonly stride: number; readonly exchanges: Readonly<Record<string, number>>; readonly resolution: Readonly<Record<string, number>>; readonly identity: string; readonly last?: true}[];
  readonly links: readonly {readonly between: readonly [string, string]; readonly quantities: readonly string[]; readonly law: string; readonly reads: readonly [string, string]; readonly after?: string}[];
}

export interface NetworkReceipt {
  tick: number;
  /** For each link, what its second side received over the window. */
  passed: Record<string, number[]>[];
  /** What each side's account missed over the window; `null` for a side that gives none. */
  residual: Record<string, Record<string, number[]> | null>;
  /** Of an iterated network: how many tries it took, and by how much, relative, the last one missed. */
  iterations?: number;
  miss?: number;
  told?: Record<string, unknown>;
}

export interface NetworkReport {
  tick: number;
  time: number;
  iterations?: number;
  links: (NetworkManifest['links'][number] & {passed: Record<string, number[]>})[];
  sides: {id: string; period: number; stride: number; resolution: Record<string, number>; verified: boolean; residual: Record<string, number[]> | null; worstResidual: Record<string, number[]> | null; measure?: unknown}[];
}

export interface NetworkCheckpoint {
  format: typeof NETWORK_FORMAT;
  producer: string;
  stateCodec: string;
  network: string;
  tick: number;
  sides: unknown[];
  ledger: unknown;
}

export interface CouplingNetwork {
  readonly manifest: NetworkManifest;
  readonly signature: string;
  readonly tick: number;
  /** Seconds since the start: whole windows only. */
  readonly time: number;
  /** One window, or `windows` of them (1 to 256) published together, or a throw before anything changed. `given[id]` is handed to that side as it is. */
  advance(expectedTick: number, options?: {given?: Record<string, unknown>; windows?: number}): NetworkReceipt;
  /** One side's committed state as it is: not to be written to. */
  peek(id: string): any;
  /** A detached copy of one side's committed state, in that side's own encoding. */
  side(id: string): any;
  report(): NetworkReport;
  checkpoint(): NetworkCheckpoint;
  dispose(): void;
}

export function createCouplingNetwork(config: {
  /** Seconds of a fine tick, 1e-6 to 1. */
  dt: number;
  quantities: readonly NetworkQuantity[];
  /** 2 to 16, in the order in which they step. */
  sides: readonly (NetworkSide<any, any, any, any> | CouplingSide<any, any, any, any>)[];
  /** 1 to 64, in the order in which they are asked. */
  links: readonly NetworkLink[];
  scheme?: NetworkScheme;
}, options?: {checkpoint?: NetworkCheckpoint; checkpointMigration?: CheckpointMigrationMode}): CouplingNetwork;
