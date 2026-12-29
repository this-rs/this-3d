//! A measured microfinish for wood, in the same picture format as the quarry.
//! It is a procedural material, not measured wood anatomy or macro relief: the
//! colour variation, micro-height, normal slope and roughness share a grain field.

use super::{Picture, Sheet, Shown, rows, side_of, way};
use crate::shapes::{Mesh, STRIDE};
use glam::{Vec2, Vec3};
use std::collections::HashMap;
use std::f32::consts::TAU;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Face {
    Along,
    Across,
}

/// The repeated width in metres is explicit. Reject unreasonable sizes before allocation.
pub fn valid(side: usize, metres: f32) -> bool {
    (16..=4096).contains(&side)
        && side.is_power_of_two()
        && metres.is_finite()
        && (0.02..=32.0).contains(&metres)
}

/// The grain is attached to the part, not the camera or the world's axes. Until
/// boards carry a material frame of their own, the longest local extent supplies
/// the default grain direction; ties prefer X, then Y, then Z.
pub(crate) fn axis(mesh: &Mesh) -> Option<usize> {
    let (lo, hi) = mesh.vertices.as_chunks::<STRIDE>().0.iter().fold(
        (Vec3::INFINITY, Vec3::NEG_INFINITY),
        |(lo, hi), v| {
            let p = Vec3::from_slice(v);
            (lo.min(p), hi.max(p))
        },
    );
    let span = hi - lo;
    if !span.is_finite() || span.max_element() <= 0.0 {
        return None;
    }
    Some((1..3).fold(0, |a, b| if span[b] > span[a] { b } else { a }))
}

/// Both faces of a grain: long fibres on the faces parallel to its axis,
/// cut ends on the others. Texture coordinates are in local metres before
/// repeat scaling; rolling/moving the part does not change its grain.
pub(crate) fn sheets(mesh: &Mesh, metres: f32, axis: usize) -> [Sheet; 2] {
    let of = |i: u32, k: usize| Vec3::from_slice(&mesh.vertices[i as usize * STRIDE + k..]);
    let mut out = [Sheet::default(), Sheet::default()];
    let mut told = [HashMap::new(), HashMap::new()];
    for t in mesh.indices.as_chunks::<3>().0 {
        let [a, b, c] = t.map(|i| of(i, 0));
        let (side, n) = side_of((b - a).cross(c - a));
        let across = usize::from(n[axis] != 0.0);
        let (along, up) = if across == 1 {
            way(n)
        } else {
            let mut u = Vec3::ZERO;
            u[axis] = 1.0;
            (u, n.cross(u))
        };
        let sheet = &mut out[across];
        for i in t {
            let next = sheet.vertices.len() as u32;
            let at = *told[across].entry((*i, side)).or_insert(next);
            if at == next {
                let p = of(*i, 0);
                let q = Vec2::new(p.dot(along), p.dot(up)) / metres;
                sheet.vertices.push(Shown {
                    vertex: *i,
                    at: [q.x, 1.0 - q.y],
                    tint: of(*i, 6).min(Vec3::ONE),
                });
            }
            sheet.indices.push(at);
        }
    }
    out
}

/// A periodic, band-limited grain field: the latewood and fine fibre bands are
/// scaled in metres before sampling. The end-grain field follows curved rings
/// rather than incorrectly projecting longitudinal fibres across the cut ends.
/// This is a plausible finish, not a reconstruction of a particular species.
#[derive(Debug, Clone, Copy)]
struct Grain {
    rings: f32,
    fibres: f32,
    phase: f32,
    ratio_x: f32,
}
impl Grain {
    fn new(side: usize, metres: f32, seed: u32) -> Self {
        let frequency = |period: f32| (metres / period).round().clamp(1.0, (side / 8) as f32);
        Self {
            rings: frequency(0.018),
            fibres: frequency(0.0025),
            phase: TAU * crate::noise::unit(crate::noise::hash(0, 0, seed)),
            ratio_x: 1.0,
        }
    }
    fn at(self, face: Face, u: f32, v: f32) -> (f32, f32) {
        let u = u.rem_euclid(1.0);
        let v = v.rem_euclid(1.0);
        let (ring, fibre, late_weight, fine_weight) = match face {
            Face::Along => {
                let bend = 0.22 * (TAU * u + self.phase).sin()
                    + 0.065 * (TAU * (3.0 * u + v) + self.phase).sin();
                // The derivative of this transverse warp stays strictly positive
                // (1 - TAU * (3*.023 + 2*.011 + .014) > .34).
                // Rings vary in spacing without crossing or losing repeat continuity.
                let q = v
                    + 0.023 * (TAU * 3.0 * v + self.phase).sin()
                    + 0.011 * (TAU * (2.0 * v + u) - self.phase).sin()
                    + 0.014 * (TAU * (v - 2.0 * u) + 0.7 * self.phase).sin();
                let ring_bend = 0.24 * (TAU * u + self.phase).sin()
                    + 0.045 * (TAU * (4.0 * u + v) + self.phase).sin();
                (
                    TAU * (self.rings * q + ring_bend) + self.phase,
                    TAU * (self.fibres * q + 0.5 * bend) + self.phase,
                    0.73 + 0.18 * (TAU * (v + 2.0 * u) + self.phase).sin()
                        + 0.09 * (TAU * (3.0 * v - u) - self.phase).sin(),
                    0.7 + 0.3 * (TAU * (4.0 * v - u) + self.phase).sin(),
                )
            }
            Face::Across => {
                // A periodic distance from a growth centre; the slope and the
                // material itself match on opposite sides of the repeat.
                let x = (0.5 * TAU * (u + 0.19)).sin();
                let y = (0.5 * TAU * (v + 0.31)).sin();
                let r = (x * self.ratio_x).hypot(y) / std::f32::consts::PI;
                (
                    TAU * self.rings * r + self.phase,
                    TAU * self.fibres * r + 0.12 * (TAU * u).sin(),
                    0.73 + 0.18 * (TAU * (u + v) + self.phase).sin(),
                    0.7 + 0.3 * (TAU * (u - 2.0 * v) - self.phase).sin(),
                )
            }
        };
        let late = (0.5 + 0.5 * ring.cos()).powi(3) * late_weight;
        let fine = (0.5 + 0.5 * fibre.cos()) * fine_weight;
        (late, fine)
    }
    /// Micrometres: small enough to be a surface finish, not a change of board dimensions.
    fn height(self, face: Face, u: f32, v: f32) -> f32 {
        let (late, fine) = self.at(face, u, v);
        -0.00006 * late - 0.000015 * fine
    }
}

/// One repeating square in the same three maps the existing GLB reader takes.
/// The diffuse picture is a neutral modulation (the caller's linear wood colour
/// is still the base colour factor), material factors retain the chosen finish.
pub fn finish(face: Face, seed: u32, side: usize, metres: f32) -> Result<Picture, String> {
    finish_metric(face, seed, side, [metres, metres])
}
/// Physically rectangular repeating material chart. One period around the
/// actual reference circumference; the longitudinal period remains the
/// material's normal metric repeat. The height gradient is scaled by the
/// separate physical texel sizes, before normalization.
pub fn finish_metric(
    face: Face,
    seed: u32,
    side: usize,
    metres: [f32; 2],
) -> Result<Picture, String> {
    if !valid(side, metres[0]) || !valid(side, metres[1]) {
        return Err("invalid wood finish dimensions".into());
    }
    let mut g = Grain::new(side, metres[1], seed);
    g.ratio_x = metres[0] / metres[1];
    let pixel = 1.0 / side as f32;
    let texel_x = metres[0] * pixel;
    let texel_y = metres[1] * pixel;
    let mut texels = vec![[[0u8; 3]; 3]; side * side];
    let byte = |x: f32| (x.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    rows(side, &mut texels, |j, row| {
        for (i, t) in row.iter_mut().enumerate() {
            let u = (i as f32 + 0.5) * pixel;
            let v = 1.0 - (j as f32 + 0.5) * pixel;
            let (late, fine) = g.at(face, u, v);
            let dx =
                (g.height(face, u + pixel, v) - g.height(face, u - pixel, v)) / (2.0 * texel_x);
            let dy =
                (g.height(face, u, v + pixel) - g.height(face, u, v - pixel)) / (2.0 * texel_y);
            let lean = Vec3::new(-dx, -dy, 1.0).normalize();
            let light = 0.985 - 0.19 * late - 0.033 * fine;
            let screen = if light <= 0.003_130_8 {
                12.92 * light
            } else {
                1.055 * light.powf(1.0 / 2.4) - 0.055
            };
            *t = [
                [byte(screen); 3],
                (lean * 0.5 + 0.5).to_array().map(byte),
                [
                    byte(1.0 - 0.06 * late),
                    byte(0.84 + 0.12 * late + 0.04 * fine),
                    0,
                ],
            ];
        }
    });
    let part = |k: usize| texels.iter().map(|t| t[k]).collect();
    Ok(Picture {
        side,
        metres: metres[0],
        colour: part(0),
        lean: part(1),
        grain: part(2),
    })
}

#[derive(Debug)]
pub(crate) struct AuthoredSheet {
    pub sheet: Sheet,
    pub face: Face,
    pub repeat_v: f32,
    pub tangents: Vec<[f32; 4]>,
}

/// Preserve native per-corner metre charts, including a duplicated UV seam
/// with the same geometric vertex. Invalid explicit charts are never replaced
/// by a dominant face projection.
pub(crate) fn authored_sheets(
    mesh: &Mesh,
    metres: f32,
    side: usize,
) -> Result<Vec<AuthoredSheet>, String> {
    authored_sheets_period(mesh, metres, side, true)
}
/// Book binding charts retain the physical arc metres but need not repeat
/// once around the whole measured perimeter (a real seam is permissible).
pub(crate) fn authored_sheets_period(
    mesh: &Mesh,
    metres: f32,
    side: usize,
    whole_wrap: bool,
) -> Result<Vec<AuthoredSheet>, String> {
    use this_3d_mesh_edit::poly::metric_uv::{Grain, triangle_quality};
    let charts = mesh
        .material_chart
        .as_ref()
        .ok_or("no authored material chart")?;
    if mesh.indices.len() % 3 != 0 || charts.len() != mesh.indices.len() / 3 || !valid(side, metres)
    {
        return Err("authored material chart count or repeat".into());
    }
    let mut sheets =
        std::collections::BTreeMap::<(u8, u32), (Sheet, HashMap<(u32, [u32; 2]), u32>)>::new();
    for (tri, chart) in mesh.indices.as_chunks::<3>().0.iter().zip(charts) {
        if tri.iter().any(|&i| i >= mesh.count()) {
            return Err("authored chart index".into());
        }
        let p = tri.map(|i| mesh.place(i).as_dvec3().to_array());
        triangle_quality(p, chart.uv_m.map(|uv| uv.map(f64::from)))?;
        let repeat = if whole_wrap {
            chart.wrap_m.unwrap_or(metres)
        } else {
            metres
        };
        if !valid(side, repeat) {
            return Err("authored chart wrap period".into());
        }
        let kind = if chart.grain == Grain::Along { 0 } else { 1 };
        let (sheet, ids) = sheets.entry((kind, repeat.to_bits())).or_default();
        for (i, &vertex) in tri.iter().enumerate() {
            let q = [chart.uv_m[i][0] / metres, 1.0 - chart.uv_m[i][1] / repeat];
            if q.iter().any(|v| !v.is_finite()) {
                return Err("nonfinite authored chart".into());
            }
            let next = sheet.vertices.len() as u32;
            let at = *ids.entry((vertex, q.map(f32::to_bits))).or_insert(next);
            if at == next {
                sheet.vertices.push(Shown {
                    vertex,
                    at: q,
                    tint: Vec3::from_slice(&mesh.vertices[vertex as usize * STRIDE + 6..])
                        .min(Vec3::ONE),
                });
            }
            sheet.indices.push(at);
        }
    }
    sheets
        .into_iter()
        .map(|((kind, repeat), (sheet, _))| {
            let tangents = tangents(mesh, &sheet)?;
            Ok(AuthoredSheet {
                sheet,
                face: if kind == 0 { Face::Along } else { Face::Across },
                repeat_v: f32::from_bits(repeat),
                tangents,
            })
        })
        .collect()
}

/// GLTF tangent xyz is an orthonormal local material frame, not the gradient
/// amplitude of normalized UV. Its w is the handedness of the (V down) chart.
/// The native loader retains xyz; the shader independently determines
/// handedness per triangle. Seam duplicate vertices share the same tangent
/// sum for continuous charts, so the normal doesn't jump at the wrap.
fn tangents(mesh: &Mesh, sheet: &Sheet) -> Result<Vec<[f32; 4]>, String> {
    let mut sums = HashMap::<u32, (Vec3, Vec3)>::new();
    for t in sheet.indices.as_chunks::<3>().0 {
        let v = t.map(|i| sheet.vertices[i as usize]);
        let [a, b, c] = v.map(|v| mesh.place(v.vertex));
        let e = b - a;
        let f = c - a;
        let x = Vec2::from_array(v[1].at) - Vec2::from_array(v[0].at);
        let y = Vec2::from_array(v[2].at) - Vec2::from_array(v[0].at);
        let det = x.x * y.y - x.y * y.x;
        if !det.is_finite() || det.abs() < 1e-12 {
            return Err("degenerate normalized authored chart".into());
        }
        let du = (e * y.y - f * x.y) / det;
        let dv = (f * x.x - e * y.x) / det;
        let weight = e.cross(f).length();
        for p in v {
            let sum = sums.entry(p.vertex).or_insert((Vec3::ZERO, Vec3::ZERO));
            sum.0 += du.normalize() * weight;
            sum.1 += dv.normalize() * weight;
        }
    }
    sheet
        .vertices
        .iter()
        .map(|v| {
            let n = Vec3::from_slice(&mesh.vertices[v.vertex as usize * STRIDE + 3..])
                .normalize_or_zero();
            let &(t, b) = sums.get(&v.vertex).ok_or("missing authored tangent")?;
            let along = (t - n * n.dot(t)).normalize_or_zero();
            if !n.is_finite()
                || !along.is_finite()
                || n.length_squared() < 0.99
                || along.length_squared() < 0.99
                || !b.is_finite()
            {
                return Err("degenerate authored tangent frame".into());
            }
            let sign = if n.cross(along).dot(b) < 0.0 {
                -1.0
            } else {
                1.0
            };
            Ok([along.x, along.y, along.z, sign])
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metres_and_grain_are_deterministic_directional_and_periodic() {
        let side = 128;
        let metres = 0.6;
        let p = finish(Face::Along, 11, side, metres).unwrap();
        assert_eq!(p, finish(Face::Along, 11, side, metres).unwrap());
        assert_ne!(p, finish(Face::Along, 12, side, metres).unwrap());
        assert_ne!(p, finish(Face::Across, 11, side, metres).unwrap());
        let delta = |dx: usize, dy: usize| -> u64 {
            (0..side * side)
                .map(|k| {
                    let (i, j) = (k % side, k / side);
                    let l = ((j + dy) % side) * side + (i + dx) % side;
                    u64::from(p.colour[k][0].abs_diff(p.colour[l][0]))
                })
                .sum()
        };
        let (along, across) = (delta(1, 0), delta(0, 1));
        assert!(
            across > along * 3,
            "grain should be longitudinal: {along} vs {across}"
        );
        assert!(p.lean.iter().any(|n| n[0] != 128 || n[1] != 128));
        assert!(p.grain.iter().all(|t| t[2] == 0) && p.grain.iter().any(|t| t[1] < 250));
        // Both repeated surfaces are periodic, and the normals are drawn from
        // the microheight rather than chosen independently of the grain.
        let g = Grain::new(side, metres, 11);
        for face in [Face::Along, Face::Across] {
            for k in 0..31 {
                let a = k as f32 / 31.0;
                assert!((g.height(face, 0.0, a) - g.height(face, 1.0, a)).abs() < 1e-8);
                assert!((g.height(face, a, 0.0) - g.height(face, a, 1.0)).abs() < 1e-8);
            }
        }
        assert!(finish(Face::Along, 0, 31, metres).is_err());
        assert!(finish(Face::Along, 0, side, f32::NAN).is_err());
        assert!(finish(Face::Along, 0, side, 0.0).is_err());
        assert!(finish(Face::Along, 0, side, 33.0).is_err());
    }

    #[test]
    fn sampled_grain_uses_the_same_height_and_varies_ring_spacing() {
        let side = 512;
        let metres = 0.6;
        let q = 1.0 / side as f32;
        for seed in [11, 12, 17] {
            let g = Grain::new(side, metres, seed);
            let p = finish(Face::Along, seed, side, metres).unwrap();
            // Peak repeat at nominal growth-ring period should no longer dominate.
            let lag = (side as f32 / g.rings).round() as usize;
            let mean = p.colour.iter().map(|x| f64::from(x[0])).sum::<f64>() / (side * side) as f64;
            let (mut covariance, mut variance) = (0.0, 0.0);
            for k in 0..side * side {
                let a = f64::from(p.colour[k][0]) - mean;
                let b = f64::from(p.colour[(k + lag * side) % (side * side)][0]) - mean;
                covariance += a * b;
                variance += a * a;
            }
            assert!(variance > 0.0 && covariance / variance < 0.65);
            for j in (0..side).step_by(23) {
                for i in (0..side).step_by(17) {
                    let u = (i as f32 + 0.5) * q;
                    let v = 1.0 - (j as f32 + 0.5) * q;
                    let dx = (g.height(Face::Along, u + q, v) - g.height(Face::Along, u - q, v))
                        / (2.0 * metres * q);
                    let dy = (g.height(Face::Along, u, v + q) - g.height(Face::Along, u, v - q))
                        / (2.0 * metres * q);
                    let expect = Vec3::new(-dx, -dy, 1.0).normalize();
                    let stored = Vec3::from_array(
                        p.lean[j * side + i].map(|b| f32::from(b) / 255.0 * 2.0 - 1.0),
                    );
                    assert!((stored - expect).abs().max_element() <= 1.01 / 255.0);
                }
            }
        }
    }

    pub(super) fn board() -> Mesh {
        let cube = crate::shapes::cube();
        let mut mesh = Mesh::default();
        for (p, n) in cube.p.iter().zip(&cube.n) {
            mesh.vertex(*p * Vec3::new(0.2, 1.0, 0.3), *n, Vec3::ONE, 0.0);
        }
        mesh.indices = cube.f.into_iter().flatten().collect();
        mesh
    }

    #[test]
    fn a_board_has_one_local_grain_axis_and_true_cut_ends() {
        let m = board();
        assert_eq!(axis(&m), Some(1));
        let s = sheets(&m, 0.5, axis(&m).unwrap());
        assert_eq!(s[0].indices.len() / 3, 8);
        assert_eq!(s[1].indices.len() / 3, 4);
        for t in s[0].indices.as_chunks::<3>().0 {
            let v = t.map(|i| s[0].vertices[i as usize]);
            // Every longitudinal triangle follows the same local Y grain
            // even though adjoining faces have different normal vectors.
            for i in 1..3 {
                let expected = (m.place(v[i].vertex).y - m.place(v[0].vertex).y) / 0.5;
                assert!((v[i].at[0] - v[0].at[0] - expected).abs() < 1e-6);
            }
        }
        for t in s[1].indices.as_chunks::<3>().0 {
            let v = t.map(|i| m.place(s[1].vertices[i as usize].vertex));
            assert_eq!(v[0].y, v[1].y);
            assert_eq!(v[0].y, v[2].y);
        }
        assert_eq!(axis(&Mesh::default()), None);
    }
}
