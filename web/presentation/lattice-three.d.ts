import type {Material, Mesh} from 'three';
import type {LatticeSpec, LatticeVector} from '../src/spring-lattice.js';
import type {LatticePart, LatticeShape, LatticeSkin, LatticeSkinOptions} from './lattice-skin.js';

export interface LatticeView {
  /** To be put in a scene. It has no place of its own: the nodes say where it is. */
  readonly object: Mesh;
  readonly skin: LatticeSkin;
  /** How the lattice now stands, once a tick; `by` is how far the zero of places has moved since the last. */
  tell(shape: LatticeShape & {positions: ArrayLike<number>; intact: readonly boolean[]}, options?: {by?: LatticeVector}): void;
  /** Before a frame: 0 for the tick told before, 1 (the default) for the last. */
  show(alpha?: number): void;
  /** A piece that a body now carries: `object` is to be put where that body is. */
  part(piece: LatticePart, options?: {material?: Material}): {readonly object: Mesh; dispose(): void};
  dispose(): void;
}
export function createLatticeView(spec: LatticeSpec, options: LatticeSkinOptions & {
  material: Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}): LatticeView;
