export interface ViscousChannelOptions {
  /** Distance between the two stationary no-slip walls, in metres. */
  gap: number;
  /** Constant kinematic viscosity in m²/s (not dynamic viscosity). */
  kinematicViscosity: number;
  /** Constant streamwise forcing per unit mass, in m/s². Defaults to zero. */
  acceleration?: number;
  /** Uniform intervals across the gap. Defaults to 32. */
  intervals?: number;
  /** Nodal streamwise velocity in m/s, including both zero-valued wall nodes. Defaults to rest. */
  initialVelocity?: readonly number[] | Float64Array;
}

export interface ViscousChannelState {
  /** Simulated seconds since construction. */
  time: number;
  /** Nodal spacing in metres; node i lies at i * spacing. */
  spacing: number;
  /** Detached nodal streamwise velocities in m/s. */
  velocity: Float64Array;
}

export interface ViscousChannel1D {
  state(): ViscousChannelState;
  /** Advance the given seconds or throw without changing the state. */
  advance(seconds: number): { time: number; substeps: number };
}

export function createViscousChannel1D(options: ViscousChannelOptions): ViscousChannel1D;
