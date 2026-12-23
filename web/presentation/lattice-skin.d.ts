import type {LatticeSpec, LatticeVector} from '../src/spring-lattice.js';

export interface LatticeSkinOptions {
  /** Triangles of nodes to draw as a sheet, all turned the same way: those of the lattice by default. */
  faces?: readonly (readonly [number, number, number])[];
  /** Metres, for the faces. */
  thickness?: number;
  /** Metres, for the links under no face: half the thickness by default, or the radius of the lattice's contacts. */
  radius?: number;
  /** Of a cord; 8 by default. */
  sides?: 4 | 8 | 16 | 32;
  /** Two numbers for each node; by default a picture is laid once over the sheet at rest. */
  uvs?: ArrayLike<number>;
}
/** What a drawing needs to know of a lattice besides where it is. A state, a checkpoint and a `peek` all have it. */
export interface LatticeShape {
  intact?: readonly boolean[];
  gone?: readonly number[];
}
/** Three numbers a vertex, two for `uvs`, and three vertices a triangle, counter-clockwise from outside. */
export interface LatticeSurface {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}
/** What `LatticeWorld.piece` says of a piece, and all that is needed to draw it again after a save. */
export interface LatticePart {
  nodes: readonly number[];
  links: readonly number[];
  /** Of each node, in what carries the piece. */
  places: readonly LatticeVector[];
}
export interface LatticeSkin extends Readonly<LatticeSurface> {
  /** How many of them are in use; `positions` and `normals` can be longer. */
  readonly vertices: number;
  /** The box that holds the surface. */
  readonly low: LatticeVector;
  readonly high: LatticeVector;
  /** Put the surface where the nodes are, three numbers for each; whether its triangles are others than before. */
  update(places: ArrayLike<number>, shape?: LatticeShape): boolean;
  part(piece: LatticePart): LatticeSurface & {low: LatticeVector; high: LatticeVector};
}
export function createLatticeSkin(spec: LatticeSpec, options?: LatticeSkinOptions): LatticeSkin;

/** A surface as a node of a SceneV2 document. */
export function latticeNode(id: string, surface: Readonly<LatticeSurface> & {readonly vertices?: number}, options?: {
  material?: string;
  /** A textured material needs them; SceneV2 takes no more than 64 turns of a picture along a cord. */
  uv?: boolean;
  position?: [number, number, number];
  quaternion?: [number, number, number, number];
  castsShadow?: boolean;
  receivesShadow?: boolean;
}): {id: string; mesh: {positions: number[]; normals: number[]; uvs?: number[]; indices: number[]}; material?: string};
