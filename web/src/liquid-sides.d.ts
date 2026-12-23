import type {NetworkLaw, NetworkSide} from './coupling-network.js';
import type {FilmCheckpoint, FilmSpec} from './film.js';
import type {FreeSide, FreeSurfaceCheckpoint, FreeSurfaceSpec} from './free-surface.js';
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
export type TankState = {tank: FreeSurfaceCheckpoint};
/** A liquid resolved in every direction as a side: m³ for each face of its walls, one side after another. */
export function tankSide(tank: FreeSurfaceSpec, options: {id?: string; period: number; quantity?: string}): NetworkSide<TankState>;
/** Liquid that lies on a body, or stands beside it, and what it lets out. The liquid comes first. */
export function soaking(options?: {
  /** A film, a `basinSide` with a `volume`, or the floor of a tank. */
  from?: 'sheet' | 'basin' | 'tank';
  /** Whether it soaks in from above (true by default), and through its rim (not from a tank). */
  top?: boolean; rim?: boolean;
  quantity?: string;
}): NetworkLaw;
export type EdgePair = {/** Of the film, from y = 0. */ row: number; /** Of the basin. */ cell: number; /** Metres. */ width: number};
export function alongEdge(film: {ny: number; width: number}, basin: {nx: number; nz: number; dx: number; dz: number}, side?: '-x' | '+x' | '-z' | '+z'): EdgePair[];
/** The same for the faces of a wall of a tank, `high` metres above its floor: `cell` is then a face of that wall. */
export function alongWall(film: {ny: number; width: number}, tank: {nx: number; ny: number; nz: number; cell: number}, wall: {side?: '-x' | '+x' | '-z' | '+z'; high: number}): EdgePair[];
/** The downhill edge of a film, first, and a basin at its foot, or a tank beside it. The film has no `outlet` of its own there. */
export function shore(options: ({/** Of the edge, in metres from where the basin tells its bed. */ height: number} | {/** The wall of the tank that `pairs` are of. */ side: FreeSide}) & {pairs: readonly EdgePair[]; quantity?: string}): NetworkLaw;
