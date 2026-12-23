import type {Vec3Array} from './index.js';
import type {NetworkLaw, NetworkSide} from './coupling-network.js';
import type {createShallowWater2D} from './shallow-water-2d.js';

/** A basin as authored: grid, walls, bed, depth, outlets. */
export type Basin = Omit<Parameters<typeof createShallowWater2D>[0], 'snapshot' | 'checkpointMigration'>;

/** The water of a basin at one time. */
export interface BasinState {
  time: number;
  depth: Float64Array;
  /** m²/s. */
  dischargeX: Float64Array;
  dischargeZ: Float64Array;
  /** m³ gone through each outlet. */
  outlets: ArrayLike<number>;
  /** Momentum it had from walls, bed and films along x and z, and what the ground had of it along y, in kg·m/s. */
  outside: Vec3Array;
}

/**
 * Shallow water in two directions as a side of a network: momentum, three numbers a cell. Its account is checked
 * whatever its walls, its bed, its dry ground and its outlets.
 */
export function basinSide(basin: Basin, options: {
  id?: string;
  /** Seconds of one of its steps: it takes as many smaller ones as it needs. */
  period: number;
  /** kg/m³; 1000 by default. */
  density?: number;
  /** The corner of its first cell, at the height that beds are told from. */
  origin?: Vec3Array;
  /** Whether the network passes momentum, and angular momentum too; true by default. */
  momentum?: boolean; turns?: boolean;
  /** The name of a quantity in m³ that it takes and gives as water, one number a cell. */
  volume?: string;
}): NetworkSide<BasinState>;

export interface WaterOnLattice {
  /** m³ of water that each node displaces: one number, or one for each. */
  volume?: number | readonly number[];
  /** kg/s: slows a node as its speed through the water. */
  drag?: number | readonly number[];
  /** kg/m: as the square of it. */
  resistance?: number | readonly number[];
}
export function waterOnLattice(options?: WaterOnLattice): NetworkLaw;
