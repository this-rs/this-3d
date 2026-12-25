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
// chose; and how many pixels off this world may be. Then of each level the first of its cells, counted from the middle of the world.
const NEAR_ROOM = 0u;
const NEAR_NOTES = 1u;
const NEAR_LAST = 2u;
const NEAR_OFF = 3u;
const NEAR_FIRST = 8u;
// Where the list of each cell begins, from one on. A bit for each cell that has one, block after block. What is known of each cluster.
// Then the lists: the next of it, from one on, and which cluster is there with which of its parts. And the triangles.
const HEADS = 64u;
const FILLED = 229440u;
const LUMPS = 236608u;
const LUMP = 64u;
const NOTES = 32u;
const FACES = 640u;

fn near_number(at: u32) -> f32 {
  return bitcast<f32>(near_word(at));
}
fn near_triple(at: u32) -> vec3<f32> {
  return vec3<f32>(near_number(at), near_number(at + 1u), near_number(at + 2u));
}
fn cell_size(level: u32) -> f32 {
  return CELL * f32(1u << level);
}
fn first_cell(level: u32) -> vec3<i32> {
  let at = NEAR_FIRST + 4u * level;
  return bitcast<vec3<i32>>(vec3<u32>(near_word(at), near_word(at + 1u), near_word(at + 2u)));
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
  return LUMPS + LUMP * near_word(NEAR_ROOM) + 2u * k;
}
fn faces_at(k: u32) -> u32 {
  return LUMPS + (LUMP + NOTES) * near_word(NEAR_ROOM) + FACES * k;
}
