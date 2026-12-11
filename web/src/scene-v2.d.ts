import type {Camera, Mesh, Scene, Vector3} from 'three';
export type SceneV2 = {version: '2'; title?: string; caption?: string; nodes: unknown[];
  camera?: object; lights?: object[]; materials?: object[]; textures?: object[]};
export function validateSceneV2(source: unknown): SceneV2;
export type BuiltSceneV2 = {scene: Scene; camera: Camera; target: Vector3; objects: Map<string,Mesh>; dispose(): void};
export function buildSceneV2(source: unknown): BuiltSceneV2;
export function mountSceneV2(canvas: HTMLCanvasElement, source: unknown, options?: {overlay?: HTMLElement; orbit?: boolean; autoFrame?: boolean}): BuiltSceneV2 & {
  resize(width: number, height: number, pixelRatio?: number): void;
  render(): void;
  fit(): boolean;
};
