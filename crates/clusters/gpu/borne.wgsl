// What bones carry is worked out once in a frame for all that is drawn, where its triangles are looked at one by one (`triangles.wgsl`), and read by
// whoever draws it or lights it. It lies behind the matrices of all things: first, for each cluster that may be drawn, where its vertices begin; and
// then four times two numbers for each vertex: where it is, in steps of the grid, and which way out is there; and where it was in the frame
// before, and which way its picture goes. Whoever uses this has `drawn`, and says by `front_four` how the buffer is read.

fn front_of(thing: u32) -> mat3x4<f32> {
  let at = 3u * thing;
  return mat3x4<f32>(bitcast<vec4<f32>>(front_four(at)), bitcast<vec4<f32>>(front_four(at + 1u)), bitcast<vec4<f32>>(front_four(at + 2u)));
}
fn borne_table() -> u32 {
  return 3u * view.things;
}
fn borne_first() -> u32 {
  return borne_table() + (arrayLength(&drawn) + 3u) / 4u;
}
// Whether what is drawn hangs on bones that somebody told of.
fn hangs(it: Drawn) -> bool {
  return BENDS && (it.how & BENT) != 0u && things[it.thing].bones != 0u;
}
// Where the vertices of a cluster begin, by its place among those that are drawn.
fn borne_of(who: u32) -> u32 {
  return borne_first() + 2u * front_four(borne_table() + (who >> 2u))[who & 3u];
}
struct Borne {
  spot: vec3<f32>,
  was: vec3<f32>,
  out: vec3<f32>,
  way: vec3<f32>,
}
fn borne(first: u32, vertex: u32) -> Borne {
  let now_ = front_four(first + 2u * vertex);
  let then_ = front_four(first + 2u * vertex + 1u);
  return Borne(bitcast<vec3<f32>>(now_.xyz), bitcast<vec3<f32>>(then_.xyz), turned_out(now_.w), turned_out(then_.w));
}

// A way as two numbers of sixteen bits, on an octahedron that is laid flat.
fn turned_out(code: u32) -> vec3<f32> {
  let p = unpack2x16snorm(code);
  let z = 1.0 - abs(p.x) - abs(p.y);
  let over = max(-z, 0.0);
  return normalize(vec3<f32>(p + select(vec2<f32>(over), vec2<f32>(-over), p >= vec2<f32>(0.0)), z));
}
fn turned_in(way: vec3<f32>) -> u32 {
  let p = way.xy / max(abs(way.x) + abs(way.y) + abs(way.z), 1e-30);
  let back = (1.0 - abs(p.yx)) * select(vec2<f32>(-1.0), vec2<f32>(1.0), p >= vec2<f32>(0.0));
  return pack2x16snorm(select(back, p, way.z >= 0.0));
}

// Which way the picture goes at a corner of a cluster, from its left to its right, where a file says so: bumps that were made of a finer
// surface were made for that. `crates/clusters/src/pack.rs` has the same.
fn way_laid(it: Drawn, v: u32) -> vec3<f32> {
  let looks = looks_of(it);
  let n = unfolded(words[looks + 2u * v]);
  let side = normalize(select(vec3<f32>(-n.y, n.x, 0.0), vec3<f32>(0.0, -n.z, n.y), abs(n.x) < 0.5));
  let turn = f32((words[looks + 2u * vertices_of(it.how) + (v >> 1u)] >> (16u * (v & 1u))) & 0xffffu) * 9.587379924285257e-5;
  return side * cos(turn) + cross(n, side) * sin(turn);
}
// And as its bones have it.
fn way_carried(it: Drawn, base: u32, v: u32) -> vec3<f32> {
  let way = way_laid(it, v);
  if (base == 0u) {
    return way;
  }
  return turned(carrying(it, v, base, false), way);
}
