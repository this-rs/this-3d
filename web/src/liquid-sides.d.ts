import type {NetworkLaw, NetworkSide} from './coupling-network.js';
import type {FilmCheckpoint, FilmSpec} from './film.js';
import type {MediumCheckpoint, MediumConditions, MediumSpec} from './porous-medium.js';

/** What the sides below pass by default: a quantity in m³. */
export const LIQUID: 'liquid volume';
export type FilmState = {film: FilmCheckpoint; /** m³ in its last step, through each row of its edge and into each hole. */ edge: Float64Array; holes: Float64Array};
export type BodyState = {body: MediumCheckpoint; /** m³ that it has had from outside the network. */ outside: number};

/** A film as a side: m³ for each of its cells. `given[id]` is `{inflow}`, in m³/s, for one step. */
export function filmSide(film: FilmSpec, options: {
  id?: string;
  /** Seconds of one of its steps: it takes as many smaller ones as it needs. */
  period: number;
  /** kg/m³; 1000 by default. */
  density?: number;
  quantity?: string;
  /** What a law passes on, and that it then does not lose: what goes through its opening, or into its holes. */
  hands?: readonly ('edge' | 'holes')[];
}): NetworkSide<FilmState, unknown, {inflow?: number}>;
/** A porous body as a side: m³ for each of its faces. `given[id]` is what its faces are under besides what a law says. */
export function mediumSide(body: MediumSpec, options: {id?: string; period: number; quantity?: string}): NetworkSide<BodyState, unknown, MediumConditions>;
/** Liquid that lies on a body, or stands beside it, and what it lets out. The liquid comes first. */
export function soaking(options?: {
  /** A film, or a `basinSide` with a `volume`. */
  from?: 'sheet' | 'basin';
  /** Whether it soaks in from above (true by default), and through its rim. */
  top?: boolean; rim?: boolean;
  quantity?: string;
}): NetworkLaw;
export type EdgePair = {/** Of the film, from y = 0. */ row: number; /** Of the basin. */ cell: number; /** Metres. */ width: number};
export function alongEdge(film: {ny: number; width: number}, basin: {nx: number; nz: number; dx: number; dz: number}, side?: '-x' | '+x' | '-z' | '+z'): EdgePair[];
/** The downhill edge of a film, first, and a basin at its foot. The film has no `outlet` of its own there. */
export function shore(options: {/** Of the edge, in metres from where the basin tells its bed. */ height: number; pairs: readonly EdgePair[]; quantity?: string}): NetworkLaw;
