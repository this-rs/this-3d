// What a part of a surface is made of; and, if a picture lies on it, which of all pages is its first one, what else is known of it
// (`pictures.wgsl`), or nothing, and its colour on the whole, as a screen is told of it, with how much of a metal it is. A picture tells by
// how much of each of these there is at a place.

struct Matter {
  color: vec3<f32>,
  roughness: f32,
  // Less than nothing: it is seen to shine by as much, and lights nothing. That light is told by a lamp.
  emission: vec3<f32>,
  metal: f32,
  ior: f32,
  leaf: u32,
  sides: u32,
  mean: u32,
  // Optional mineral detail in addition to the picture. Zero grain disables it.
  grain: f32,
  relief: f32,
  world: f32,
}
