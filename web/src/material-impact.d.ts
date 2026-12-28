import type {HailState} from './hail.js';

export type ImpactMaterial = 'rock' | 'ice' | 'soil' | 'sand' | 'snow' | 'vegetation' | 'water';

export interface SurfaceMaterial {
  /** Effective indentation modulus and limiting mean pressure in Pa. */
  readonly modulus: number;
  readonly yieldStress: number;
  /** Dry normal restitution before ice damage and plastic losses. */
  readonly restitution: number;
  /** Optical surface roughness in [0,1]. */
  readonly roughness: number;
}

export const surfaceMaterials: Readonly<Record<ImpactMaterial, SurfaceMaterial>>;

export type ImpactBody = Pick<HailState, 'diameter' | 'speed' | 'density' | 'roughness' | 'ice' | 'water'>;

export interface HailImpact {
  /** Incoming normal kinetic energy in J, including the liquid film. */
  energy: number;
  /** Outgoing normal speed of the surviving ice core in m/s. */
  rebound: number;
  /** Peak target penetration and ice compression in m, not permanent depths. */
  indentation: number;
  compression: number;
  /** Nominal splitting stress and threshold in Pa. */
  stress: number;
  strength: number;
  /** Fraction of initial ice mass detached, and chip count excluding the core (0–6). */
  fracture: number;
  fragments: number;
  /** Total detached ice, remaining ice and released film in kg. */
  fragmentMass: number;
  coreMass: number;
  waterMass: number;
  /** Launch speed of each chip in m/s, and kinetic energy of all chips in J. */
  fragmentSpeed: number;
  fragmentEnergy: number;
  /** Normal energy in J allocated to core rebound, cracks and all unresolved
   * losses, including flow, heat and escaping water. */
  reboundEnergy: number;
  fractureEnergy: number;
  dissipatedEnergy: number;
}

/** Positive closing speed in m/s. Wetness is a surface fraction in [0,1].
 * Water receives the incident energy without persistent deformation or rebound. */
export function hailImpact(body: ImpactBody, material: ImpactMaterial, normalSpeed?: number, wetness?: number): HailImpact;
