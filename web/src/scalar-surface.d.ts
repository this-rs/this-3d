/** A scalar samples grid (i + nx*(j+ny*k)). Coordinates of centres: originMetres + ([i,j,k] + [1/2,1/2,1/2])*spacingMetres. */
export interface ScalarSurfaceGrid {
  readonly nx:number;readonly ny:number;readonly nz:number;
  readonly spacingMetres:number;
  readonly originMetres:readonly [number,number,number];
  readonly values:readonly number[]|Float32Array|Float64Array|Int8Array|Uint8Array|Uint8ClampedArray|Int16Array|Uint16Array|Int32Array|Uint32Array;
  /** Unit of samples and threshold (e.g. '1' for dimensionless). */
  readonly valueUnit:string;
  readonly threshold:number;
  /** A sample equal to threshold belongs to the interior in either convention. */
  readonly inside:'above'|'below';
  /** open: no caps; contained: refuse any inside boundary samples; clip: close at the domain faces, with separate cap normals. */
  readonly boundary:'open'|'contained'|'clip';
  readonly maxTriangles?:number;
}
export interface ScalarSurfaceMesh {
  positions:Float64Array;
  normals:Float64Array;
  indices:number[];
  closed:boolean;
  coordinateUnit:'m';
  valueUnit:string;
  threshold:number;
  inside:'above'|'below';
  boundary:'open'|'contained'|'clip';
}
export const MAX_SCALAR_SURFACE_SAMPLES:1048576;
export const MAX_SCALAR_SURFACE_TRIANGLES:1048576;
/** Extract using centre-to-centre linear interpolation; exact-position-welded manifold admission. Extraction computes in grid coordinates; floating-point representability of the final triangles is checked. Normals are area-weighted from the final exported metric positions with dimensionless edge deltas, with cap normals separate. Large origins can round geometry; no sub-cell accuracy at arbitrary coordinate magnitudes. Not an exact analytic isosurface, volume-conserving fluid mesh, arbitrary crease, or self-intersection proof. Unrepresentable strict crossings are refused rather than silently omitted. Empty has closed=false and empty vertex/index arrays. */
export function extractScalarSurface(source:ScalarSurfaceGrid):ScalarSurfaceMesh;
