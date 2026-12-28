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
/** Camera-independent address on Nadir. Levels 0–25 halve the chart pitch at each step. */
export function planetCell(point:{lat:number,lon:number},level:number):{
  chart:'front'|'back';level:number;column:number;row:number;key:string;
};
