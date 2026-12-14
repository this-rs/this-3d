import type {SceneV2} from './scene-schema.js';

export type CinematicVec3 = [number, number, number];
export type CinematicEase = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'step';
/** How positions travel between keys. catmullRom passes through every key. */
export type CinematicPath = 'linear' | 'catmullRom';
/** A scene node plus a world-space offset in metres. */
export type CinematicNodeRef = {node: string; offset?: CinematicVec3};

/** A complete camera pose. `ease` shapes the move that arrives at this key. */
export type CinematicCameraKey = {at: number; fov?: number; ease?: CinematicEase; cut?: boolean}
  & ({position: CinematicVec3; follow?: never} | {follow: CinematicNodeRef; position?: never})
  & ({target: CinematicVec3; lookAt?: never} | {lookAt: CinematicNodeRef; target?: never});
export type CinematicNodeKey = {
  at: number; position?: CinematicVec3;
  /** Euler XYZ degrees, parent-local, as SceneV2 `rotation`. */
  rotation?: CinematicVec3;
  scale?: number | CinematicVec3; visible?: boolean; ease?: CinematicEase;
};
export type CinematicLightKey = {at: number; intensity?: number; color?: CinematicVec3; ease?: CinematicEase};
export type CinematicClipKey = {at: number; clip: string; speed?: number; loop?: boolean; stop?: never}
  | {at: number; stop: true; clip?: never; speed?: never; loop?: never};
export type CinematicEvent = {at: number; name: string; data?: unknown};
export type CinematicValueKey = {at: number; value: number; ease?: CinematicEase};

export type CinematicTrack =
  | {type: 'camera'; path?: CinematicPath; keys: CinematicCameraKey[]}
  | {type: 'node'; node: string; path?: CinematicPath; keys: CinematicNodeKey[]}
  /** `light` is the position in the SceneV2 `lights` array. */
  | {type: 'light'; light: number; keys: CinematicLightKey[]}
  | {type: 'clip'; node: string; keys: CinematicClipKey[]}
  | {type: 'events'; events: CinematicEvent[]}
  /** 0 is clear, 1 is fully covered by `color` (default black). */
  | {type: 'fade'; color?: CinematicVec3; keys: CinematicValueKey[]}
  /** Fraction of the viewport height covered by each bar, 0..0.5. */
  | {type: 'letterbox'; keys: CinematicValueKey[]};

export type Cinematic = {
  format: 'this.cinematic/1'; title?: string;
  /** Seconds, greater than 0 and at most 600. */
  duration: number;
  skippable?: boolean; tracks: CinematicTrack[];
};

export type CinematicError = {path: string; message: string};
export type CinematicValidationOptions = {
  /** When given, targeted nodes and lights must exist in this scene. */
  scene?: SceneV2 | object;
  /** Approved clip names per asset node id. */
  clips?: Record<string, readonly string[]>;
};

export type CinematicCameraSample = {
  position: CinematicVec3 | null; follow: Required<CinematicNodeRef> | null;
  target: CinematicVec3 | null; lookAt: Required<CinematicNodeRef> | null;
  /** Null when the track sets no fov: leave the camera's own. */
  fov: number | null;
  /** Number of cuts at or before this time. A change means: do not interpolate across frames. */
  shot: number;
};
export type CinematicCameraPose = {position: CinematicVec3; target: CinematicVec3; fov: number | null; shot: number};
export type CinematicNodeSample = {node: string; position?: CinematicVec3; rotation?: CinematicVec3; scale?: CinematicVec3; visible?: boolean};
export type CinematicLightSample = {light: number; intensity?: number; color?: CinematicVec3};
/** `time` is seconds since the clip started, times speed. It is not wrapped or clamped. */
export type CinematicClipSample = {node: string; name: string; at: number; time: number; speed: number; loop: boolean};
export type CinematicSample = {
  time: number; camera: CinematicCameraSample | null;
  nodes: CinematicNodeSample[]; lights: CinematicLightSample[]; clips: CinematicClipSample[];
  fade: {value: number; color: CinematicVec3}; letterbox: number;
};
export type CinematicEmittedEvent = {at: number; name: string; data?: unknown; track: number};

export type CinematicTargets = {
  camera: boolean; follows: string[];
  nodes: Array<{node: string; channels: Array<'position' | 'rotation' | 'scale' | 'visible'>}>;
  lights: Array<{light: number; channels: Array<'intensity' | 'color'>}>;
  clips: string[];
};
export type CinematicState = {
  camera: {position: CinematicVec3; target: CinematicVec3; fov: number | null} | null;
  nodes: CinematicNodeSample[]; lights: CinematicLightSample[]; clips: string[];
};

export const CINEMATIC_FORMAT: 'this.cinematic/1';
export const CINEMATIC_EASES: readonly CinematicEase[];
export const CINEMATIC_LIMITS: Readonly<{
  duration: number; tracks: number; keysPerTrack: number; keys: number; errors: number;
  eventDataValues: number; eventDataDepth: number; eventDataString: number;
}>;

/** Every finding (at most 32), each with the path of the value to correct. Never throws for a bad document. */
export function checkCinematic(source: unknown, options?: CinematicValidationOptions): {ok: boolean; errors: CinematicError[]};
/** Returns a detached, frozen copy with defaults written out. Throws a TypeError carrying `errors`. */
export function validateCinematic(source: unknown, options?: CinematicValidationOptions): Cinematic;
/** Pure and stateless: the same document and time give the same bits. Time is clamped to 0..duration. */
export function sampleCinematic(source: Cinematic, time: number): CinematicSample;
/** Events with t0 < at <= t1, ordered by time, then track, then list position. */
export function eventsBetween(source: Cinematic, t0: number, t1: number, options?: {inclusiveStart?: boolean}): CinematicEmittedEvent[];
/** Turn follow/lookAt into points with the host's world positions. */
export function resolveCinematicCamera(camera: CinematicCameraSample | null | undefined,
  nodePosition?: (node: string) => readonly number[] | undefined): CinematicCameraPose | null;
export function cinematicTargets(source: Cinematic): CinematicTargets;
/** Save the values the cinematic will overwrite, read through the host. */
export function captureCinematicState(source: Cinematic, readers?: {
  camera?: () => {position: readonly number[]; target: readonly number[]; fov?: number | null};
  node?: (node: string) => {position?: readonly number[]; rotation?: readonly number[]; scale?: readonly number[]; visible?: boolean};
  light?: (light: number) => {intensity?: number; color?: readonly number[]};
}): CinematicState;
export function restoreCinematicState(state: CinematicState, writers?: {
  camera?: (camera: NonNullable<CinematicState['camera']>) => void;
  node?: (node: CinematicNodeSample) => void;
  light?: (light: CinematicLightSample) => void;
  /** Called with each node whose clip track must stop. */
  clip?: (node: string) => void;
}): void;

export type CinematicEndReason = 'completed' | 'skipped' | 'stopped';
export type CinematicHooks<S = unknown> = {
  /** Once per event and per pass, in order. `skipped` marks events delivered by skip(). */
  onEvent?: (event: CinematicEmittedEvent, info: {skipped: boolean}) => void;
  /** Once per run. */
  onEnd?: (info: {reason: CinematicEndReason; time: number}) => void;
  /** Called when a run starts; the result is kept until restore(). */
  capture?: () => S;
  restore?: (state: S) => void;
};
export type CinematicPlayer = {
  readonly doc: Cinematic; readonly duration: number; readonly skippable: boolean;
  readonly state: 'idle' | 'playing' | 'paused' | 'ended';
  readonly time: number;
  sample(): CinematicSample;
  play(): boolean;
  pause(): boolean;
  /** Moves without emitting; events at the new time fire on the next advance. */
  seek(time: number): number;
  /** Seconds from the host's own step. Does nothing unless playing. */
  advance(dt: number): CinematicSample;
  /** Absolute seconds, not before the current time. Prefer `tick * step` to a sum of dt: it does not drift. */
  advanceTo(time: number): CinematicSample;
  /** False unless the document is skippable and a run is in progress. */
  skip(): boolean;
  stop(): boolean;
  /** Calls hooks.restore with the captured state, once. */
  restore(): boolean;
};
export function createCinematicPlayer<S = unknown>(source: unknown, hooks?: CinematicHooks<S>, options?: CinematicValidationOptions): CinematicPlayer;
