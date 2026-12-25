/** Oxygen mass fraction of dry air. */
export const AIR_OXYGEN: number;
/** Energy needed to heat water from 20 °C to 100 °C and evaporate it at 1 atm. */
export const DRYING_J_PER_KG: number;
export const FUELS: readonly ['wood','charcoal','ethanol','methane','propane','wax'];
export type Fuel = typeof FUELS[number];

export interface FuelProperties {
  /** Atom counts per formula unit of dry fuel. */
  readonly carbon: number;
  readonly hydrogen: number;
  readonly oxygen: number;
  /** Grams per mole. */
  readonly molarMassG: number;
  /** Lower heating value of dry fuel in MJ/kg. */
  readonly lhvMJkg: number;
  readonly oxygenKgPerKg: number;
  readonly airKgPerKg: number;
}
export function fuelProperties(fuel: Fuel): FuelProperties;

export interface Charge {
  fuel: Fuel;
  /** Initial wet mass in kg, greater than zero and at most 1e6. */
  massKg: number;
  /** Water / wet mass, 0..0.8. Only wood and charcoal allow nonzero moisture. */
  moisture?: number;
}
export interface Balance {
  /** Dry fuel consumed. */
  burnedKg: number;
  /** Wet fuel remaining at the end of the interval. */
  remainingKg: number;
  /** Total supplied dry air, including inert gas. */
  airKg: number;
  /** Oxygen consumed. */
  oxygenKg: number;
  excessOxygenKg: number;
  co2Kg: number;
  /** All water vapour, including evaporated moisture. */
  waterKg: number;
  evaporatedKg: number;
  /** Energy from combustion on the lower heating value basis. */
  releasedJ: number;
  dryingJ: number;
  netJ: number;
  /** For cumulative balances, at least one step was air limited. */
  airLimited: boolean;
}
/** An omitted air mass supplies the exact stoichiometric requirement. */
export function combustion(spec: Charge & {airKg?: number}): Balance;

export interface FireStep extends Balance {
  /** Mean net thermal power over the entire interval, including any idle tail. */
  powerW: number;
  /** State at the end of the step. */
  lit: boolean;
}
export interface Fire {
  readonly remainingKg: number;
  readonly lit: boolean;
  /** Returns false if the stock is empty. */
  ignite(): boolean;
  stop(): void;
  totals(): Balance;
  /** Supply a duration in seconds (0 < dt <= 60), dry feed cap and dry air flow in kg/s. */
  step(input: {dt: number; feedKgS: number; airKgS: number}): FireStep;
}
/** Starts unlit. Zero feed, zero air, or exhaustion extinguishes it. */
export function createFire(spec: Charge): Fire;
