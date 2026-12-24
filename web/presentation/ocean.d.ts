import type {WebGLRenderer} from 'three';

export interface OceanFrame {
  /** Elapsed seconds from 0 to 10^7. */
  time?: number;
  /** Wind speed in m/s from 0 to 30. The default is 10. */
  wind?: number;
  weather?: 'sunset' | 'day' | 'squall';
  mode?: 'beauty' | 'surface' | 'foam';
  /** Radians from -Z towards +X. */
  yaw?: number;
  /** Radians above the horizon in [-0.48, 0.48]. Default -0.06. */
  pitch?: number;
}

export interface OceanView {
  /** Draw the ocean and the sky to the supplied renderer's full viewport. */
  render(frame?: OceanFrame): void;
  /** Release textures, geometry and materials. The caller retains the renderer. */
  dispose(): void;
}

export function createOceanView(options: {
  renderer: WebGLRenderer;
  /** Controls the size of the wave mesh and the cached sky. Defaults to high. */
  quality?: 'low' | 'high';
}): OceanView;
