import type {Descend} from './descent.js';
import type {TerrainTiles, TerrainTileRequest, TerrainTile} from './terrain.js';
export type {Question, DescentOptions, DescentResult, DescentScale} from './descent.js';

export type MeasuredTile = TerrainTile & {receipt: {key: string; samples: number; triangles: number}};
/** Root distance chart in Nadir's quantised 64×64 format. Dimensions in metres. */
export type TreeForm = {chart: Uint8Array; reach: number; height: number; crown: number; trunk: number};
export type Stem = {x: number; z: number; form: number; scale: number; worth?: number};
export type GroundItem = {kind: 'moss'|'fern'|'stone'|'stick'; on: 'wood'|'stone'|'soil';
  x: number; z: number; size: number; angle: number};
export type StandResult = {status: 'ok'; trees: {id: number; angle: number; things: GroundItem[]}[];
  steps: number; scales: {parts: number; proved: number}[]} |
  {status: 'incomplete'|'invalid'|'impossible'|'unknown'|'exhausted'};
export type Generation = Omit<TerrainTiles, 'generateTile'> & {
  descend: Descend;
  generateTile(request: TerrainTileRequest): MeasuredTile;
  /** A view-only switch. The collision surface stays at full resolution. */
  coarseView(error: number, pixelsPerMetre: number, target?: number, hysteresis?: number, previous?: boolean): boolean;
  setTreeForms(forms: TreeForm[]): void;
  solveStand(stems: Stem[], site?: {seed?: number; rock?: number; down?: [number, number]}): StandResult;
};
/** Create a solver per worker with trusted bytes from wasm/build.sh --generation. */
export function createGeneration(wasm: Uint8Array | WebAssembly.Module): Promise<Generation>;
