// What a part of a surface is made of; and, if a picture lies on it, which of all pages is its first one, and what else is known of it
// (`pictures.wgsl`), or nothing: then it tells by how much of each of these there is at a place.

struct Matter {
  color: vec3<f32>,
  roughness: f32,
  emission: vec3<f32>,
  metal: f32,
  ior: f32,
  leaf: u32,
  sides: u32,
  spare: u32,
}
