import type {Camera, Mesh, Scene} from 'three';
export type SceneV2 = {version: '2'; title?: string; caption?: string; nodes: unknown[];
  camera?: object; lights?: object[]; materials?: object[]; textures?: object[]};
export function validateSceneV2(source: unknown): SceneV2;
export type BuiltSceneV2 = {scene: Scene; camera: Camera; objects: Map<string,Mesh>; dispose(): void};
export function buildSceneV2(source: unknown): BuiltSceneV2;
export function mountSceneV2(canvas: HTMLCanvasElement, source: unknown): BuiltSceneV2 & {
  resize(width: number, height: number, pixelRatio?: number): void;
  render(): void;
};
