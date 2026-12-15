export type SpatialAudioVec3=readonly [number,number,number];
export interface SpatialAudioListener {
  /** World position in metres. */
  position: SpatialAudioVec3;
  /** Nonparallel world axes: need not be unit length or orthogonal. */
  forward: SpatialAudioVec3;
  up: SpatialAudioVec3;
}
export interface SpatialAudioSource {
  /** Unique ASCII identifier (1–64 chars, [A-Za-z0-9._:-]). */
  id:string;
  position:SpatialAudioVec3;
  /** Linear amplitude [0,1]; defaults to 1. */
  gain?:number;
  /** Distance (metres) below which attenuation is clamped; defaults to 1. */
  referenceDistance?:number;
  /** Exclusive cut-off (metres); defaults to 1,000,000. */
  maxDistance?:number;
  connected?:boolean;
  muted?:boolean;
}
export type SpatialAudioStatus='active'|'disconnected'|'muted'|'unavailable'|'out-of-range'|'voice-limit';
export interface SpatialAudioCue {
  id:string;distanceMetres:number;pan:number;
  gain:number;left:number;right:number;status:SpatialAudioStatus;
}
export interface SpatialAudioOptions {
  /** Host reports device availability; no device detection is attempted. */
  outputAvailable?:boolean;
  /** Limit 0–64; only the strongest audible sources are assigned nonzero gains. */
  maxVoices?:number;
}
/** Samples up to 64 sources and returns cues in input order without mutating arguments. */
export function sampleSpatialAudio(
  listener:SpatialAudioListener,sources:readonly SpatialAudioSource[],options?:SpatialAudioOptions,
):SpatialAudioCue[];
