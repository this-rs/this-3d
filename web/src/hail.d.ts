export interface HailColumn {
  /** Cloud boundaries, zero-degree level and receiver elevation in metres. */
  base: number;
  top: number;
  freezing: number;
  altitude?: number;
  /** Peak core ascent in m/s. */
  updraft: number;
  /** Available supercooled cloud liquid in g/m³. */
  supercooled: number;
  /** Deterministic sample of embryo size and crosswind. */
  seed?: number;
}
export interface HailState {
  /** Seconds since the embryo entered the mixed-phase layer. */
  time: number;
  /** Elevation, storm-relative horizontal travel and equivalent diameter in m. */
  altitude: number;
  drift: number;
  diameter: number;
  /** Ambient °C and bulk particle density in kg/m³. */
  temperature: number;
  density: number;
  /** Terminal settling relative to air (positive down) and local ascent in m/s. */
  speed: number;
  updraft: number;
  /** Current stocks in kg. Water is the film or the residual drop. */
  ice: number;
  water: number;
  /** Cumulative transfers in kg since the initial graupel state. */
  caught: number;
  shed: number;
  melted: number;
  dry: number;
  wet: number;
  /** Dimensionless surface roughness in [0,1]. */
  roughness: number;
  phase: 'graupel' | 'dry' | 'wet' | 'fall' | 'melt' | 'rain';
}
export interface HailJourney {
  /** Ice including pores reached 5 mm in cloud, even if it later melted. */
  formed: boolean;
  /** Null for invalid columns, failed lift or incomplete tracks. */
  release: HailState | null;
  ground: HailState | null;
  /** Empty unless record is true. */
  history: HailState[];
}
export function hailJourney(column: HailColumn, record?: boolean): HailJourney;
