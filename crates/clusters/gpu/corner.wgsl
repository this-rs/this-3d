// A corner of the triangle that is seen, and how far the bumps agree that are too small to be drawn there.
struct Corner {
  at: Borne,
  agree: f32,
}
fn corner_told(it: Drawn, who: u32, v: u32) -> Corner {
  let own = vertex_told(it, v);
  if (hangs(it)) {
    return Corner(borne(borne_of(who), v), own.agree);
  }
  return Corner(Borne(own.place, own.place, unfolded(own.look), vec3<f32>(0.0)), own.agree);
}
