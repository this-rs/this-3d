export {panLanding} from '../../presentation/planet-navigation.js';
/** Geographic degrees. North and east are positive. */
export type ExplorerDestination={
  /** Latitude in [-90, 90]. Defaults to 0. */
  lat?:number;
  /** Longitude in [-180, 180]. Defaults to 0. */
  lon?:number;
  /** Initial view. Defaults to orbit. */
  view?:'orbit'|'flight'|'ground';
  /** Normalized in-flight position (1e-8 to 1-1e-8), default .25. */
  progress?:number;
};
export type ExplorerOptions=ExplorerDestination&{
  /** Standalone Nadir HTML, relative to the host page or absolute. Defaults to the adjacent index.html. */
  url?:string|URL;
  /** Accessible title for the embedded player. */
  title?:string;
};
export type Explorer={
  readonly frame:HTMLIFrameElement;
  /** Omitted fields keep their last requested values. Calls before loading coalesce. */
  navigate(next:ExplorerDestination):void;
  /** Removes this iframe only. Safe to call more than once. */
  destroy():void;
};
/** Mount the interactive Nadir player in a container sized by the host. */
export function createExplorer(container:HTMLElement,options?:ExplorerOptions):Explorer;
/** Annual climate at geographic coordinates. Altitude is in metres,
 * wet and stress in [0,1], equatorward exposure in [-1,1]. Temperature
 * and its half-range are in °C, precipitation and evaporation in mm/year.
 * Remaining values are dimensionless fractions. */
export function planetClimateAt(point:{
  lat:number,lon:number,altitude?:number,wet?:number,exposure?:number,stress?:number
}):{
  temperature:number;amplitude:number;seasonality:number;precipitation:number;evaporation:number;
  water:number;warmth:number;aridity:number;tropical:number;woodland:number;pasture:number;
};
/** Growth potential under a generation's extremes. Altitude in metres,
 * exposure in [-1,1], soil wetness, erosion stress, shelter and forage
 * in [0,1]. Generation is an unsigned 32-bit index, seed a signed or
 * unsigned 32-bit individual identifier. Both default to zero.
 * Minimum and maximum are in °C. Water and productivity are fractions.
 * Tree scale caps potential height, bird scale multiplies adult length.
 * These ratios describe growth conditional on establishment. */
export function planetGrowthAt(point:{
  lat:number,lon:number,altitude?:number,wet?:number,exposure?:number,stress?:number,
  shelter?:number,generation?:number,seed?:number,food?:number
}):{
  minimum:number;maximum:number;water:number;productivity:number;treeScale:number;birdScale:number;
};
/** Camera-independent address on Nadir. Levels 0–25 halve the chart pitch at each step. */
export function planetCell(point:{lat:number,lon:number},level:number):{
  chart:'front'|'back';level:number;column:number;row:number;key:string;
};
