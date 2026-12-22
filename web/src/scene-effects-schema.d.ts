type V3=readonly [number,number,number];
type V2=readonly [number,number];
type Color=string|V3;
type Blend='additive'|'normal';
type Pattern='ring'|'cross'|'splat'|'soft';
type Common<K extends string>={
  /** Lowercase id, unique among effects. */id:string;kind:K;enabled?:boolean;
  /** Node ID; the effect follows that node (particles/decals/billboards/water/volume are in its local space). */
  attach?:string;
  /** uint32; same seed and time give identical results. */seed?:number};
export type ParticleEffect=Common<'particles'>&{
  position?:V3;emitter?:'point'|'box'|'sphere'|'cone';
  /** Box half-extents. */extent?:V3;radius?:number;
  /** Cone half-angle in degrees (0..90). */angle?:number;
  /** Emission axis (point/box/cone). */direction?:V3;
  /** Particles per second; ceil(rate*lifetime) must stay <= 20000 (100000 for the whole scene). */rate:number;
  lifetime:number;speed?:V2;gravity?:V3;
  /** 2..8 evenly spaced samples over life. Size is in pixels at 1 m for perspective cameras. */sizeOverLife?:number[];
  alphaOverLife?:number[];colorOverLife?:Color[];sprite?:'disc'|'star'|'smoke';blend?:Blend;
  /** Who is served first when `effectLimits.maxParticles` does not suffice for all: the highest, then by id. −1000..1000, default 0. */priority?:number};
/** Limits of the whole scene. */
export type EffectLimits={/** Particles alive at once, over all enabled emitters: 0..100000. */maxParticles:number};
export type DecalEffect=Common<'decals'>&{position?:V3;normal?:V3;/** Width and height in metres. Required: a decal has no default extent. */size:V2;rotation?:number;pattern?:Pattern;color?:Color;opacity?:number;blend?:Blend};
export type TrailEffect=Common<'trails'>&{attach:string;segments?:number;duration?:number;width?:number;color?:Color;opacity?:number;blend?:Blend};
export type BillboardEffect=Common<'billboards'>&{position?:V3;size?:number;color?:Color;opacity?:number;blend?:Blend}&
  ({text:string;icon?:never}|{icon:'disc'|'star'|'ring'|'cross'|'arrow';text?:never});
export type WaterEffect=Common<'water'>&{position?:V3;size?:V2;segments?:number;waveHeight?:number;waveLength?:number;
  waveSpeed?:number;windDirection?:number;color?:Color;absorptionColor?:Color;depth?:number;opacity?:number;
  foam?:number;skyColor?:Color;horizonColor?:Color};
export type VolumeEffect=Common<'volume'>&{position?:V3;size?:V3;density?:number;color?:Color;noise?:number;shafts?:number;lightDirection?:V3};
export type GlowEffect=Common<'glow'>&{attach:string;color?:Color;intensity?:number;power?:number;scale?:number};
export type SceneEffect=ParticleEffect|DecalEffect|TrailEffect|BillboardEffect|WaterEffect|VolumeEffect|GlowEffect;
export const MAX_EFFECTS:64;
export const MAX_PARTICLES_PER_EFFECT:20000;
export const MAX_PARTICLES_TOTAL:100000;
export function particleBudget(e:{rate:number;lifetime:number}):number;
export function validateSceneEffects(effects:unknown,nodeIds:ReadonlySet<string>,limits?:unknown):void;
