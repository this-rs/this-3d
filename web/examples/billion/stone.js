// The soil tiles share world coordinates. Each boulder carries its own grain
// as it turns, and scatters a different fraction of the incoming light.
export const fieldMaterials = [
  {baseColor: [0.29, 0.235, 0.17], roughness: 0.92, stone: {size: 0.33, relief: 0.82, world: true}},
  {baseColor: [0.31, 0.29, 0.26], roughness: 0.79, stone: {size: 0.10, relief: 0.82}},
  {baseColor: [0.39, 0.32, 0.25], roughness: 0.83, stone: {size: 0.14, relief: 0.85}},
  {baseColor: [0.245, 0.25, 0.26], roughness: 0.76, stone: {size: 0.09, relief: 0.72}},
  {baseColor: [0.33, 0.315, 0.29], roughness: 0.8, stone: {size: 0.12, relief: 0.8}},
  {baseColor: [0.16, 0.14, 0.125], roughness: 0.9, stone: {size: 0.41}},
  {baseColor: [0.43, 0.38, 0.32], roughness: 0.78, stone: {size: 0.49}},
];

export const dayEnvironment = {
  sky: {mode: 'procedural', sunDirection: [-0.88, 0.385, -0.275], turbidity: 2},
  exposure: 1.65, toneMapping: 'agx',
};

// Diffuse irradiance from the night sky and reflected ground light.
export const skyFill = {above: [0.055, 0.087, 0.155, 0], below: [0.012, 0.016, 0.022, 0]};
