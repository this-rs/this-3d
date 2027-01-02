// Map HDR lamp light once, when presenting the accumulated linear frame.
// Leave headroom for several overlapping coloured lamps.
export const nightEnvironment = {
  toneMapping: 'agx', exposure: 0.57,
  sky: {mode: 'gradient', horizon: [0.04, 0.065, 0.115], zenith: [0.002, 0.004, 0.013], ground: [0.003, 0.004, 0.006]},
};

// Each 128² shadow page is both a u32 buffer slice and an r32uint tile.
// The atlas is 32 tiles across, with a renderer limit of 2,048 pages.
export function nightPages({maxBufferSize, maxStorageBufferBindingSize, maxTextureDimension2D}) {
  const buffer = Math.min(maxBufferSize, maxStorageBufferBindingSize);
  const rows = Math.min(Math.floor(buffer / (32 * 128 * 128 * 4)), Math.floor(maxTextureDimension2D / 128));
  return Math.min(2048, 32 * rows);
}
