export interface FilmField {
  /** Cells along and across the plane, at least 2 × 2, and their size in metres. */
  nx: number;
  ny: number;
  dx: number;
  dy: number;
  /** Metres, row-major `x + nx * y`; or the method of a film that returns it. */
  thickness: ArrayLike<number> | (() => ArrayLike<number>);
  tick?: number;
}

export interface FilmVolume {
  /** Tick of the film the mesh was read from, when the source had one. */
  tick: number | null;
  /** Number of wet quads: four neighbouring cells that all hold liquid. */
  quads: number;
  /** x along the plane, y the thickness, z across; vertices at cell centres. */
  positions: number[];
  indices: number[];
  /** With `normals`: the way each point looks. A wall then has points of its own. */
  normals?: number[];
}

/** The film as a closed mesh: simulated thickness on top, the plane underneath, walls where it ends. `null` when dry. */
export function filmVolumeMesh(source: FilmField, options?: {
  /** Metres under which a cell holds no film; 1e-6 by default. */
  wet?: number;
  /** The way each point looks, by the slope of the surface up to where the film ends. Default false. */
  normals?: boolean;
}): FilmVolume | null;

export interface FilmMaterial {
  id: string;
  baseColor: [number, number, number];
  metallic: 0;
  roughness: 0;
  transmission: 1;
  ior: number;
  thickness: number;
  attenuationColor: [number, number, number];
  attenuationDistance: number;
}

/** A SceneV2 material for the liquid. `thickness` is the one value a rasteriser uses; a ray tracer uses true chords. */
export function filmMaterial(options?: {
  id?: string;
  ior?: number;
  baseColor?: readonly [number, number, number];
  /** What is left of each channel after `attenuationDistance` metres. */
  attenuationColor?: readonly [number, number, number];
  attenuationDistance?: number;
  thickness?: number;
}): FilmMaterial;

export interface FilmSceneNode {
  tick: number | null;
  quads: number;
  node: {
    id: string;
    position: [number, number, number];
    rotation: [number, number, number];
    mesh: {positions: number[]; normals: number[]; indices: number[]};
    material?: string;
  };
}

/** A SceneV2 node for the film on a plane tilted by `slope` radians (+x downhill). `null` when the film is dry. */
export function filmSceneNode(source: FilmField, options?: {
  id?: string;
  slope?: number;
  position?: readonly [number, number, number];
  /** Id of a material of the scene. */
  material?: string;
  wet?: number;
}): FilmSceneNode | null;

/** Cosine of the refracted angle (Snell), or `null` beyond the critical angle. */
export function refractedCosine(cosIncidence: number, from: number, to: number): number | null;

/** Power reflectance of a smooth interface for unpolarised light (Fresnel); 1 beyond the critical angle. */
export function fresnelReflectance(cosIncidence: number, from: number, to: number): number;

/**
 * A flat film between air above and air below: reflectance of one face, refracted cosine, chord, what one
 * crossing leaves of each channel, and what the film transmits and reflects with all internal reflections.
 */
export function filmTransmission(options: {
  thickness: number;
  cosIncidence?: number;
  ior?: number;
  attenuationColor?: readonly [number, number, number];
  attenuationDistance?: number;
}): {
  reflectance: number;
  cosRefracted: number;
  chord: number;
  crossing: number[];
  transmitted: number[];
  reflected: number[];
};
