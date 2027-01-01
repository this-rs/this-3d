//! Opt-in metric masonry face refinement. This changes actual geometry, not
//! the quarry maps. The local authored macro-finish is not measured stone
//! morphology. Existing corners, mortar, stone identity and occupied bounds
//! are retained. The source coarse face remains the volume reference.
use crate::shapes::{Mesh, STRIDE};
use glam::{DVec3, Vec3};

const ADDED: usize = 18;
const UV: [[f64; 2]; 13] = [
    [0., 0.],
    [1., 0.],
    [1., 1.],
    [0., 1.],
    [0.25, 0.25],
    [0.5, 0.25],
    [0.75, 0.25],
    [0.25, 0.5],
    [0.5, 0.5],
    [0.75, 0.5],
    [0.25, 0.75],
    [0.5, 0.75],
    [0.75, 0.75],
];
// The original two coarse facets meet along A-C. The new facets retain
// that diagonal as a conforming edge chain and do not split the outer rim.
const TRI: [[usize; 3]; 20] = [
    [0, 1, 5],
    [1, 6, 5],
    [0, 5, 4],
    [1, 2, 9],
    [2, 12, 9],
    [1, 9, 6],
    [2, 3, 11],
    [3, 10, 11],
    [2, 11, 12],
    [3, 0, 7],
    [0, 4, 7],
    [3, 7, 10],
    [4, 5, 8],
    [4, 8, 7],
    [5, 6, 9],
    [5, 9, 8],
    [7, 8, 11],
    [7, 11, 10],
    [8, 9, 12],
    [8, 12, 11],
];

/// Measurements of the refinement relative to the original masonry faces.
/// Residuals are absolute volume differences at the final local f32
/// coordinates, including crest alignment and recentering before export.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FaceDetailReceipt {
    /// Refined stone face cells, each initially a pair of triangles.
    pub cells: usize,
    /// Stone face cells kept at their original resolution.
    pub unchanged_cells: usize,
    pub added_triangles: usize,
    pub max_displacement_m: f64,
    pub max_volume_residual_m3: f64,
    pub sum_abs_volume_residual_m3: f64,
}
impl FaceDetailReceipt {
    pub(crate) fn append(&mut self, r: Self) {
        self.cells += r.cells;
        self.unchanged_cells += r.unchanged_cells;
        self.added_triangles += r.added_triangles;
        self.max_displacement_m = self.max_displacement_m.max(r.max_displacement_m);
        self.max_volume_residual_m3 = self.max_volume_residual_m3.max(r.max_volume_residual_m3);
        self.sum_abs_volume_residual_m3 += r.sum_abs_volume_residual_m3;
    }
}

/// Keep the four original corners and nine inserted vertices of each
/// patch until all translations baked into the part have been applied.
#[derive(Default)]
pub(super) struct Refinement {
    receipt: FaceDetailReceipt,
    normal: DVec3,
    patches: Vec<[u32; 13]>,
}

impl Refinement {
    pub(super) fn finish(self, mesh: &Mesh) -> FaceDetailReceipt {
        let mut r = self.receipt;
        let n = self.normal;
        for ids in self.patches {
            let p = ids.map(|id| mesh.place(id).as_dvec3());
            let f = [p[0], p[1], p[2], p[3]];
            let before = volume([p[0], p[1], p[2]], n, p[0]) + volume([p[0], p[2], p[3]], n, p[0]);
            let after = TRI
                .iter()
                .map(|t| volume(t.map(|i| p[i]), n, p[0]))
                .sum::<f64>();
            let residual = (after - before).abs();
            r.max_volume_residual_m3 = r.max_volume_residual_m3.max(residual);
            r.sum_abs_volume_residual_m3 += residual;
            for i in 4..13 {
                let displacement = (p[i] - sample(f, UV[i])).dot(n).abs();
                r.max_displacement_m = r.max_displacement_m.max(displacement);
            }
        }
        r
    }
}

fn weight(m: &Mesh, i: u32) -> f32 {
    m.vertices[i as usize * STRIDE + 9]
}
fn tint(m: &Mesh, i: u32) -> DVec3 {
    Vec3::from_slice(&m.vertices[i as usize * STRIDE + 6..]).as_dvec3()
}
fn sample(f: [DVec3; 4], [u, v]: [f64; 2]) -> DVec3 {
    if u >= v {
        f[0] * (1. - u) + f[1] * (u - v) + f[2] * v
    } else {
        f[0] * (1. - v) + f[2] * u + f[3] * (v - u)
    }
}
fn area(p: [DVec3; 3], n: DVec3) -> f64 {
    (p[1] - p[0]).cross(p[2] - p[0]).dot(n) * 0.5
}
fn volume(p: [DVec3; 3], n: DVec3, origin: DVec3) -> f64 {
    area(p, n) * p.iter().map(|q| (*q - origin).dot(n)).sum::<f64>() / 3.
}
fn stone_key(m: &Mesh, t: [u32; 3]) -> Option<u32> {
    let w = weight(m, t[0]);
    (w > -0.5 && w < 0. && t.iter().all(|i| weight(m, *i).to_bits() == w.to_bits()))
        .then_some(w.to_bits())
}
fn quad(a: [u32; 3], b: [u32; 3]) -> Option<[u32; 4]> {
    if a[0] != b[0] {
        return None;
    }
    let q = if a[2] == b[1] {
        [a[0], a[1], a[2], b[2]]
    } else if a[1] == b[2] {
        [a[0], b[1], a[1], a[2]]
    } else {
        return None;
    };
    for i in 0..4 {
        if q[..i].contains(&q[i]) {
            return None;
        }
    }
    Some(q)
}

/// Refine only a planar axis-normal masonry sheet. Build in a scratch mesh
/// then commit once, so a failed budget/geometry check leaves input intact.
/// No source vertex position, triangle boundary or random sequence is
/// changed. Same signed weight on every new vertex preserves stone owner.
pub(super) fn refine(
    m: &mut Mesh,
    normal: Vec3,
    seed: u32,
    cap: usize,
) -> Result<Refinement, String> {
    if cap > super::MAX_MASONRY_DETAIL_TRIANGLES
        || m.vertices.len() / STRIDE > u32::MAX as usize - cap / 2
        || m.material_chart.is_some()
        || !m.over.is_empty()
        || m.indices.len() % 3 != 0
        || !m.vertices.len().is_multiple_of(STRIDE)
        || !normal.is_finite()
        || normal.abs().max_element() != 1.0
        || normal.abs().element_sum() != 1.0
        || m.indices.iter().any(|i| *i >= m.count())
    {
        return Err("unsupported masonry detail source".into());
    }
    let n = normal.as_dvec3();
    let old = m.indices.as_chunks::<3>().0;
    let mut out = Mesh {
        vertices: m.vertices.clone(),
        ..Mesh::default()
    };
    let mut receipt = FaceDetailReceipt::default();
    let mut patches = Vec::new();
    let mut at = 0;
    let (mut run_end, mut lo, mut hi) = (0, f64::INFINITY, f64::NEG_INFINITY);
    while at < old.len() {
        let a = old[at];
        let Some(key) = stone_key(m, a) else {
            out.indices.extend(a);
            at += 1;
            continue;
        };
        if at >= run_end {
            // Like quarry cut(), scope one contiguous stone rather than
            // assuming that a finite f32 weight is globally unique.
            run_end = at;
            lo = f64::INFINITY;
            hi = f64::NEG_INFINITY;
            while old
                .get(run_end)
                .is_some_and(|t| stone_key(m, *t) == Some(key))
            {
                for i in old[run_end] {
                    let h = m.place(i).as_dvec3().dot(n);
                    lo = lo.min(h);
                    hi = hi.max(h);
                }
                run_end += 1;
            }
            if (run_end - at) % 2 != 0 {
                return Err("unmatched masonry face run".into());
            }
        }
        let b = *old.get(at + 1).ok_or("incomplete masonry face pair")?;
        if stone_key(m, b) != Some(key) {
            return Err("unmatched masonry face identity".into());
        }
        let q = quad(a, b).ok_or("masonry face is not a conforming quad")?;
        at += 2;
        let f = q.map(|i| m.place(i).as_dvec3());
        let c = q.map(|i| tint(m, i));
        let base_area = area([f[0], f[1], f[2]], n) + area([f[0], f[2], f[3]], n);
        if base_area <= 0. || !base_area.is_finite() {
            return Err("masonry detail source has invalid orientation".into());
        }
        let span = (f[1] - f[0])
            .length()
            .max((f[2] - f[1]).length())
            .max((f[3] - f[2]).length())
            .max((f[0] - f[3]).length());
        let mut p = UV.map(|uv| sample(f, uv));
        let mut weights = [0.; 13];
        for t in TRI {
            let a = area(t.map(|i| p[i]), n);
            if a.partial_cmp(&0.) != Some(std::cmp::Ordering::Greater) {
                return Err("degenerate refined projected triangle".into());
            }
            for i in t {
                weights[i] += a / 3.;
            }
        }
        // Two metric scales, sampled only as local piecewise-linear controls.
        // Authored variation, not a reconstruction of actual grains/pits.
        // A cell cannot gain a new protruding crest or deeper valley.
        if span < 0.08 || hi - lo < 0.00025 {
            receipt.unchanged_cells += 1;
            out.indices.extend(a);
            out.indices.extend(b);
            continue;
        }
        let mut d = [0.; 13];
        let stone_seed = crate::noise::hash(key as i32, 0, seed);
        for i in 4..13 {
            let x = (p[i] / span).as_vec3();
            let coarse = crate::noise::value3(x.to_array(), stone_seed);
            let fine = crate::noise::value3((2. * x).to_array(), stone_seed ^ 0x9E37_79B1);
            d[i] = f64::from(0.65 * coarse + 0.35 * fine - 0.5);
        }
        // With projected triangles unchanged, integral height is linear in
        // vertex heights. Exactly cancel the signed volume change before
        // enforcing one uniform bound (which also preserves zero integral).
        let mean =
            (4..13).map(|i| d[i] * weights[i]).sum::<f64>() / weights[4..].iter().sum::<f64>();
        for x in &mut d[4..] {
            *x -= mean;
        }
        let raw_peak = d[4..].iter().fold(0f64, |a, b| a.max(b.abs()));
        let mut scale = if raw_peak > 0. { 0.004 / raw_peak } else { 0. };
        for i in 4..13 {
            let h = p[i].dot(n);
            if d[i] > 0. {
                scale = scale.min((hi - h).max(0.) / d[i]);
            }
            if d[i] < 0. {
                scale = scale.min((h - lo).max(0.) / -d[i]);
            }
        }
        let peak = d[4..].iter().fold(0f64, |a, b| a.max((b * scale).abs()));
        // At least four native 2^-14 m grid quanta. Refuse pointless
        // microfacets; unresolved source roughness remains optical.
        if peak < 4. * 2f64.powi(-14) {
            receipt.unchanged_cells += 1;
            out.indices.extend(a);
            out.indices.extend(b);
            continue;
        }
        let added = receipt
            .added_triangles
            .checked_add(ADDED)
            .ok_or("detail triangle budget overflow")?;
        if added > cap {
            return Err("masonry face-detail triangle budget exhausted".into());
        }
        let mut ideal = p;
        for i in 4..13 {
            ideal[i] = p[i] + n * (scale * d[i]);
            p[i] = ideal[i].as_vec3().as_dvec3();
        }
        let mut ids = [0u32; 13];
        ids[..4].copy_from_slice(&q);
        for i in 4..13 {
            let h = p[i].dot(n);
            if h < lo || h > hi {
                return Err("rounded masonry face exceeds its source crest or valley".into());
            }
            ids[i] = out.vertex(
                p[i].as_vec3(),
                normal,
                sample(c, UV[i]).as_vec3(),
                f32::from_bits(key),
            );
        }
        let origin = f[0];
        let before = volume([f[0], f[1], f[2]], n, origin) + volume([f[0], f[2], f[3]], n, origin);
        let mut after = 0.;
        let mut ideal_after = 0.;
        let mut round_bound = 0.;
        let mut total_area = 0.;
        for t in TRI {
            let points = t.map(|i| p[i]);
            let a = area(points, n);
            if a.partial_cmp(&0.) != Some(std::cmp::Ordering::Greater) {
                return Err("rounded masonry detail folded".into());
            }
            total_area += a;
            after += volume(points, n, origin);
            let exact = t.map(|i| ideal[i]);
            let ideal_area = area(exact, n);
            ideal_after += volume(exact, n, origin);
            // Bound actual f32 rounding effect on the projected-area integral,
            // not an arbitrary mass/volume acceptance epsilon.
            let h_max = exact
                .iter()
                .fold(0f64, |a, q| a.max((*q - origin).dot(n).abs()));
            let h_error = (0..3)
                .map(|i| (points[i] - exact[i]).dot(n).abs())
                .fold(0., f64::max);
            round_bound += (a - ideal_area).abs() * h_max + a * h_error;
            out.indices.extend(t.map(|i| ids[i]));
        }
        // Both polygon boundaries are identical. In exact arithmetic
        // the sum of projected signed areas is invariant. Error here is
        // only f64 arithmetic at the already-rounded f32 points.
        let area_epsilon = 256. * f64::EPSILON * span * span;
        if (total_area - base_area).abs() > area_epsilon {
            return Err("masonry detail changed projected boundary".into());
        }
        receipt.cells += 1;
        receipt.added_triangles = added;
        let residual = (after - before).abs();
        let vol_epsilon = area_epsilon * span;
        if (ideal_after - before).abs() > vol_epsilon || residual > round_bound + 2. * vol_epsilon {
            return Err("masonry detail volume balance failed".into());
        }
        // Preserve the local balance check above. The exported receipt
        // is measured later, after the remaining f32 coordinate changes.
        patches.push(ids);
        if out.count() < m.count() {
            return Err("masonry detail vertex count overflow".into());
        }
    }
    if receipt.added_triangles > 0 {
        out.smooth((0, 0));
        *m = out;
    }
    Ok(Refinement {
        receipt,
        normal: n,
        patches,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn patch() -> Mesh {
        let mut m = Mesh::default();
        for p in [
            [0., 0., 0.],
            [0., 0.002, 0.24],
            [0.52, 0.004, 0.24],
            [0.52, 0.001, 0.],
        ] {
            m.vertex(Vec3::from_array(p), Vec3::Y, Vec3::ONE, -0.2);
        }
        m.indices.extend([0, 1, 2, 0, 2, 3]);
        m
    }
    // Independent projected area/volume integral for the horizontal witness.
    // Quantization here is an arithmetic model of the stated dyadic grid,
    // not a claim about a cooked CLUS file.
    fn totals(m: &Mesh, grid: Option<f64>) -> (f64, f64) {
        let p = |i| {
            m.place(i)
                .as_dvec3()
                .to_array()
                .map(|x| grid.map_or(x, |g| (x / g).round() * g))
        };
        m.indices
            .as_chunks::<3>()
            .0
            .iter()
            .fold((0., 0.), |(a, v), t| {
                let [p, q, r] = t.map(p);
                let area = ((q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2])) / 2.;
                assert!(area > 0.);
                (a + area, v + area * (p[1] + q[1] + r[1]) / 3.)
            })
    }
    fn boundary(m: &Mesh) -> Result<Vec<(u32, u32)>, ()> {
        let mut edges = BTreeMap::<(u32, u32), (usize, i32)>::new();
        for t in m.indices.as_chunks::<3>().0 {
            for i in 0..3 {
                let (a, b) = (t[i], t[(i + 1) % 3]);
                let e = edges.entry((a.min(b), a.max(b))).or_default();
                e.0 += 1;
                e.1 += if a < b { 1 } else { -1 };
            }
        }
        let mut outer = Vec::new();
        for (edge, (n, turn)) in edges {
            if n == 1 {
                outer.push(edge);
            } else if n != 2 || turn != 0 {
                return Err(());
            }
        }
        Ok(outer)
    }
    #[test]
    fn metric_patch_preserves_boundary_volume_and_owner_under_budget() {
        let old = patch();
        let mut new = old.clone();
        let r = refine(&mut new, Vec3::Y, 17, 18).unwrap().finish(&new);
        assert_eq!(
            (r.cells, r.added_triangles, new.count(), new.triangles()),
            (1, 18, 13, 20)
        );
        assert_eq!(boundary(&old).unwrap(), boundary(&new).unwrap());
        for i in 0..4 {
            assert_eq!(old.place(i), new.place(i));
        }
        for i in 0..new.count() {
            assert_eq!(weight(&new, i), -0.2);
        }
        assert!(r.max_displacement_m >= 4. * 2f64.powi(-14) && r.max_displacement_m < 0.004001);
        let (a, v) = totals(&old, None);
        let (b, w) = totals(&new, None);
        assert!((a - b).abs() < 1e-12);
        // f32 source roundoff of this bounded (<1m) patch.
        assert!((v - w).abs() < a * 4. * f64::from(f32::EPSILON));
        let g = 2f64.powi(-14);
        let (a, v) = totals(&old, Some(g));
        let (b, w) = totals(&new, Some(g));
        assert_eq!(a, b);
        // Independent rounding model: both graphs are integrated after
        // rounding on the same metric grid, not bit-identical raw volume.
        assert!((v - w).abs() <= 2. * a * g);
        let mut cap = old.clone();
        assert!(refine(&mut cap, Vec3::Y, 17, 17).is_err());
        assert_eq!(cap, old);
        let mut missing = new.clone();
        missing.indices.truncate(missing.indices.len() - 3);
        assert_ne!(boundary(&missing), boundary(&old));
        let mut mass = new.clone();
        mass.vertices[4 * STRIDE + 1] += 0.003;
        assert!(
            (totals(&mass, None).1 - totals(&old, None).1).abs() > a * 4. * f64::from(f32::EPSILON)
        );
    }
}
