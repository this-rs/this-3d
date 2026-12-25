import type {WebGLRenderer} from 'three';
import type {BoatCourse} from './swell.js';

export interface OceanFrame {
  /** Elapsed seconds from 0 to 10^7. */
  time?: number;
  /** Wind speed in m/s from 0 to 30. The default is 10. */
  wind?: number;
  /** Optical clarity, from turbid (0) to clear (1). Default 0.82. */
  clarity?: number;
  /** Atmospheric haze from 0 (none) to 1 (default for the current weather). */
  atmosphere?: number;
  /** Base height above mean sea level in metres (2–12). Default 2.7. */
  cameraHeight?: number;
  /** Show the motorboat and its wake. Default false. */
  boat?: boolean;
  /** Optional straight-line speed log, in seconds and m/s. Starts at 0.
   * Overrides boatSpeed. The first entry sets the speed before t=0. */
  boatCourse?: BoatCourse;
  /** Orbit the boat in radians about the vertical axis. Yaw is relative to this view. */
  boatOrbit?: number;
  /** Metres travelled along the track, 0 to 1.4×10^8. Defaults to integrated speed. */
  boatDistance?: number;
  /** Motorboat speed in m/s from 0 to 14. Default 7. */
  boatSpeed?: number;
  weather?: 'sunset' | 'day' | 'squall';
  /** Breaking isolates foam production. Bed shows the seafloor without water. */
  mode?: 'beauty' | 'surface' | 'foam' | 'breaking' | 'bed';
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
