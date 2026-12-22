import type {CheckpointMigrationMode} from './index.js';

export const POROUS_FORMAT: 'this.porous-coupon/1';
export const MAX_COLUMNS: 4096;
export const MAX_LAYERS: 256;
export const MAX_POROUS_SUBSTEPS: 20000;
export const MAX_POROUS_TICK: number;

/**
 * How the liquid moves inside. Each is an assumption about one material; none is a law for all.
 * - `front`: a sharp wet front under a constant suction (Washburn, Green–Ampt).
 * - `linear`: a saturation profile with the constant diffusivity `k suction / (mu phi)`.
 * - `brooks-corey`: `pc = entry S^(-1/lambda)`, `kr = S^((2 + 3 lambda)/lambda)`.
 */
export type PorousClosure =
  | {kind: 'front'; /** Pa, 0 to 1e9. */ suction: number}
  | {kind: 'linear'; suction: number; /** 2 to 256 layers from the wet face inward. */ layers: number}
  | {kind: 'brooks-corey'; /** Entry pressure in Pa. */ entry: number; /** Pore-size index, 0.1 to 20. */ lambda: number; layers: number};

export interface PorousCouponSpec {
  format: typeof POROUS_FORMAT;
  /** m² of wetted face of each column: 1 to 4096 columns, independent of one another. */
  areas: readonly number[];
  /** Metres from the wet face to the sealed back. */
  thickness: number;
  /** Fillable porosity, 1e-4 to 0.999. */
  porosity: number;
  /** Intrinsic permeability in m²; 0 seals the coupon. */
  permeability: number;
  /** Dynamic viscosity of the liquid in Pa·s. */
  viscosity: number;
  closure: PorousClosure;
}

export interface PorousLedger {
  /** m³ in the pores now, and received since the start. */
  stored: number;
  received: number;
  /** m³ the pores can hold in all. */
  capacity: number;
  /** stored − received: round-off only. */
  residual: number;
}

export interface PorousReceipt extends PorousLedger {
  tick: number;
  time: number;
  /** m³ taken during this step. */
  absorbed: number;
  substeps: number;
}

export interface PorousState {
  tick: number;
  time: number;
  /** `front` closure: wet depth of each column, in metres. */
  front?: number[];
  /** Other closures: saturation of each layer of each column, from the wet face inward. */
  saturation?: number[][];
  /** m³ each column holds. */
  held: number[];
}

export interface PorousCheckpoint {
  format: typeof POROUS_FORMAT;
  producer: string;
  stateCodec: string;
  coupon: string;
  tick: number;
  time: number;
  field: number[];
  received: number[];
}

export interface PorousCoupon {
  readonly signature: string;
  readonly columns: number;
  readonly tick: number;
  readonly time: number;
  /** m³ each column would take over `dt` seconds from a face kept wet. Reading it changes nothing. */
  demand(dt: number): Float64Array;
  /** Take exactly `supplied[column]` m³ over `dt` seconds: at most the demand, never less than nothing. */
  advance(dt: number, supplied: ArrayLike<number>): PorousReceipt;
  state(): PorousState;
  ledger(): PorousLedger;
  checkpoint(): PorousCheckpoint;
  restore(saved: PorousCheckpoint, options?: {checkpointMigration?: CheckpointMigrationMode}): void;
  dispose(): void;
}

/** A rigid porous coupon that takes liquid through one face and gives none back. */
export function createPorousCoupon(
  spec: PorousCouponSpec,
  options?: {checkpoint?: PorousCheckpoint; checkpointMigration?: CheckpointMigrationMode},
): PorousCoupon;
