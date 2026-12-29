// Opt-in smooth interface helper shared by a future visible/shadow/indirect
// transport program. This module has no bindings and cannot by itself admit
// geometry. Existing opaque passes do not use it until their geometry provider
// proves a region and an actual first terminal hit. Matches the Rust 12-word
// sidecar record, and liquid::optical_path's smooth-interface power law.
struct OpticalBoundaryV1 {
  identity: vec4<u32>, // material ID, region ID, reserved, reserved
  indices: vec4<f32>, // outside IOR, inside IOR, reserved, reserved
  sigma: vec4<f32>, // linear absorption per metre R,G,B, reserved
}
struct OpticalCrossingV1 {
  status: u32, // 0 unknown; 1 entering; 2 leaving; 3 total internal reflection
  reflected: vec3<f32>,
  transmitted: vec3<f32>,
  reflectance: f32,
}
struct OpticalBedV1 {
  status: u32, // 0 unknown, not an opaque fallback; 1 bound first opaque bed
  chord_m: f32,
  reflected: f32,
  reaches_bed: vec3<f32>,
  absorbed: vec3<f32>,
}
fn optical_boundary_valid_v1(m: OpticalBoundaryV1) -> bool {
  return m.identity.x != 0u && m.identity.y != 0u && all(m.identity.zw == vec2<u32>(0u)) &&
    all(m.indices.xy >= vec2<f32>(1.0)) && all(m.indices.xy <= vec2<f32>(10.0)) && all(m.indices.zw == vec2<f32>(0.0)) &&
    all(m.sigma.xyz >= vec3<f32>(0.0)) && all(m.sigma.xyz <= vec3<f32>(3.402823466e38)) && m.sigma.w == 0.0;
}
fn optical_cross_v1(m: OpticalBoundaryV1, incident: vec3<f32>, outside_normal: vec3<f32>) -> OpticalCrossingV1 {
  let none = OpticalCrossingV1(0u, vec3<f32>(0.0), vec3<f32>(0.0), 0.0);
  if !optical_boundary_valid_v1(m) || !(abs(dot(incident, incident) - 1.0) <= 1e-5) || !(abs(dot(outside_normal, outside_normal) - 1.0) <= 1e-5) {return none;}
  let d = dot(incident, outside_normal);
  if !(abs(d) > 1e-7) {return none;}
  let enters = d < 0.0;
  let n = select(-outside_normal, outside_normal, enters);
  let n_from = select(m.indices.y, m.indices.x, enters);
  let n_to = select(m.indices.x, m.indices.y, enters);
  let ci = clamp(-dot(incident,n),0.0,1.0);
  let eta = n_from / n_to;
  let ct2 = 1.0 - eta * eta * (1.0 - ci * ci);
  let reflected = normalize(incident + 2.0 * ci * n);
  if ct2 <= 0.0 {return OpticalCrossingV1(3u, reflected, vec3<f32>(0.0), 1.0);}
  let ct = sqrt(ct2);
  let rs = (n_from * ci - n_to * ct) / (n_from * ci + n_to * ct);
  let rp = (n_to * ci - n_from * ct) / (n_to * ci + n_from * ct);
  let r = 0.5 * (rs * rs + rp * rp);
  return OpticalCrossingV1(select(2u,1u,enters), reflected, normalize(eta * incident + (eta * ci - ct) * n), r);
}
// Geometry-provider contract: terminal_kind == 1 is an actual first opaque bed
// on this refracted ray and within this admitted region. Other kinds, missing
// IDs and off-axis endpoints remain unknown. The helper does not trace rays;
// it cannot turn an ordinary primary depth or an open ray into a valid chord.
fn optical_to_bed_v1(m: OpticalBoundaryV1, c: OpticalCrossingV1, entry_m: vec3<f32>, terminal_m: vec3<f32>, terminal_region: u32, terminal_kind: u32) -> OpticalBedV1 {
  let none = OpticalBedV1(0u, 0.0, 0.0, vec3<f32>(0.0), vec3<f32>(0.0));
  if !optical_boundary_valid_v1(m) || c.status != 1u || terminal_kind != 1u || terminal_region != m.identity.y || !(abs(dot(c.transmitted,c.transmitted)-1.0)<=1e-5) || !(c.reflectance>=0.0 && c.reflectance<=1.0) {return none;}
  let delta = terminal_m-entry_m;
  let chord = dot(delta,c.transmitted);
  // Tolerance is for f32 reconstruction only; the geometry provider still
  // owns exact first-hit support. No loosened geometric admission threshold.
  if !(chord>0.0 && chord<=3.402823466e38) || !(length(delta-chord*c.transmitted)<=2e-5*max(chord,1.0)) {return none;}
  let through = exp(-m.sigma.xyz*chord);
  return OpticalBedV1(1u,chord,c.reflectance,(1.0-c.reflectance)*through,(1.0-c.reflectance)*(vec3<f32>(1.0)-through));
}
