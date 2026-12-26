// The world as light meets it on its way from one surface to another: the triangles of clusters from all around the eye, told more
// coarsely than the picture is, and a grid that says where they are. Each level of the grid has cells twice as large as the one before,
// around the eye; where there is a finer one, a coarser one is not asked. Whoever uses this says by `near_word` how the buffer is read.

const NEAR_LEVELS = 7u;
// The side of a cell of the first level, in metres. A level has 32 along each side, and is told in blocks of four by four by four, of
// which it is known at a look whether anything is in them.
const CELL = 0.25;
const CELLS = 32;
// In how many parts a cluster is told, of eight triangles that follow one another: each has a box of its own.
const RUNS = 16u;

// The words of the buffer. How many clusters there is room for; how many places in cells were taken; how many clusters the last frame
// chose; and how many pixels off this world may be. Then where the eye was when it was told, that all levels lie around, and how many
// pixels something was that is as large as it is far; and the box that holds all, from its lowest corner to its highest, in 64ths of a
// metre from a place that is under everything.
const NEAR_ROOM = 0u;
const NEAR_NOTES = 1u;
const NEAR_LAST = 2u;
const NEAR_OFF = 3u;
const NEAR_EYE = 8u;
const NEAR_LOW = 12u;
const NEAR_HIGH = 16u;
const FAR_UNDER = 1048576.0;
// Where the list of each cell begins, from one on. A bit for each cell that has one, block after block. What is known of each cluster:
// its box, by its lowest corner and how large it is, how many triangles it has, and which one of which thing it is; the light that it
// sends back, with the picture that lies on it, and that it gives, and how far off its surface may be, in metres; and the boxes of its
// parts, four by four, in 255ths of its own. Then the lists: the next of it, from one
// on; which cluster is there with which of its parts; and a bit for each of the four by four by four pieces of the cell that a triangle of
// it may be in. And the triangles, each corner in 14 bits an axis. All of it goes by four words, that a graphics processor reads at once.
const HEADS = 64u;
const FILLED = 229440u;
const LUMPS = 236608u;
const LUMP = 48u;
const NOTES = 64u;
const NOTE = 4u;
const FACES = 512u;
const FINE_STEPS = 16383.0;
// Which words of a cluster tell the thing that it is of, its colour, its own number, and how far off it may be; and where its boxes begin.
const LUMP_THING = 7u;
const LUMP_COLOR = 8u;
const LUMP_CLUSTER = 11u;
const LUMP_OFF = 15u;
const LUMP_BOXES = 16u;

fn near_number(at: u32) -> f32 {
  return bitcast<f32>(near_word(at));
}
fn near_triple(at: u32) -> vec3<f32> {
  return vec3<f32>(near_number(at), near_number(at + 1u), near_number(at + 2u));
}
fn cell_size(level: u32) -> f32 {
  return CELL * f32(1u << level);
}
// The first of the cells of a level, counted from the middle of the world: by eights, so that the border of each level is one of blocks
// of the next.
fn first_cell(level: u32, eye: vec3<f32>) -> vec3<i32> {
  return vec3<i32>(floor(eye / (8.0 * cell_size(level)) + 0.5)) * 8 - CELLS / 2;
}
fn cell_at(level: u32, c: vec3<i32>) -> u32 {
  let own = vec3<u32>(c);
  return HEADS + (((level * 32u + own.z) * 32u + own.y) * 32u + own.x);
}
// The first of the two words of its block, and which of their bits it is.
fn block_at(level: u32, c: vec3<i32>) -> u32 {
  let own = vec3<u32>(c) >> vec3<u32>(2u);
  return FILLED + 2u * (((level * 8u + own.z) * 8u + own.y) * 8u + own.x);
}
fn bit_in_block(c: vec3<i32>) -> u32 {
  let own = vec3<u32>(c) & vec3<u32>(3u);
  return (own.z * 4u + own.y) * 4u + own.x;
}
fn lump_at(k: u32) -> u32 {
  return LUMPS + LUMP * k;
}
fn note_at(k: u32) -> u32 {
  return LUMPS + LUMP * near_word(NEAR_ROOM) + NOTE * k;
}
fn faces_at(k: u32) -> u32 {
  return LUMPS + (LUMP + NOTES) * near_word(NEAR_ROOM) + FACES * k;
}
// A triangle in four words, and back.
fn face_told(a: vec3<u32>, b: vec3<u32>, c: vec3<u32>) -> vec4<u32> {
  return vec4<u32>(a.x | (a.y << 14u) | (a.z << 28u), (a.z >> 4u) | (b.x << 10u) | (b.y << 24u), (b.y >> 8u) | (b.z << 6u) | (c.x << 20u), (c.x >> 12u) | (c.y << 2u) | (c.z << 16u));
}
struct Face {
  a: vec3<f32>,
  b: vec3<f32>,
  c: vec3<f32>,
}
fn face_at(v: vec4<u32>) -> Face {
  let a = vec3<u32>(v.x, v.x >> 14u, (v.x >> 28u) | (v.y << 4u));
  let b = vec3<u32>(v.y >> 10u, (v.y >> 24u) | (v.z << 8u), v.z >> 6u);
  let c = vec3<u32>((v.z >> 20u) | (v.w << 12u), v.w >> 2u, v.w >> 16u);
  let most = vec3<u32>(16383u);
  return Face(vec3<f32>(a & most), vec3<f32>(b & most), vec3<f32>(c & most));
}
