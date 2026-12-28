export type Phase = 'rain' | 'snow' | 'hail';
export interface Hydrometeor {
  /** Volume-equivalent diameter in m, including aggregate pore space. */
  diameter: number;
  /** kg, m/s and kg/m³ respectively. */
  mass: number;
  speed: number;
  density: number;
  /** Height divided by width. */
  aspect: number;
  /** Material refractive index and RGB absorption coefficients in m⁻¹. */
  index: number;
  absorption: readonly [number, number, number];
}
export function hydrometeor(phase: Phase, diameter: number): Hydrometeor;
/** Rate in mm/h water equivalent. */
export function representative(phase: Phase, rate: number): Hydrometeor;
/** Local surface stocks in kg/m². */
export interface WaterStocks { liquid: number; ice: number; snow: number }
export interface SurfaceForcing {
  /** Rain, snow and hail in mm/h water equivalent, temperature in °C. */
  rain?: number;
  snow?: number;
  hail?: number;
  temperature?: number;
  /** Net absorbed flux in W/m². Positive during radiative heating. */
  netRadiation?: number;
  /** Fractions in [0,1]. */
  slope?: number;
  permeability?: number;
}
export interface WaterBalance extends WaterStocks {
  /** Transfers in kg/m² during this interval. Melt and freeze are internal. */
  input: number;
  evaporated: number;
  infiltrated: number;
  runoff: number;
  melted: number;
  frozen: number;
}
/** Advance a local reservoir by dt seconds without mutating its inputs. */
export function advanceSurface(state: Partial<WaterStocks>, fall: SurfaceForcing, dt: number): WaterBalance;

/** Allocation-free advanceSurface for prevalidated inputs. Writes into out. */
export function surfaceBudget(state: Partial<WaterStocks>, fall: SurfaceForcing, dt: number, out: Partial<WaterBalance>): WaterBalance;
export interface IceConditions {
  /** Flux in mm/h water equivalent, wind and updraft in m/s. */
  rate: number;
  wind?: number;
  updraft?: number;
  /** Time falling below cloud and time in cloud, in seconds. */
  duration: number;
  residence?: number;
  /** Mean cold-path and mixed-layer temperatures in °C. */
  temperature: number;
  cloudTemperature?: number;
  /** Supercooled liquid content in g/m³ and cloud depth in metres. */
  supercooled?: number;
  cloudDepth?: number;
}
/** Collection probabilities and fraction of the incoming flux forming hail. */
export function iceGrowth(conditions: IceConditions): {aggregation: number; rime: number; hailFraction: number};
