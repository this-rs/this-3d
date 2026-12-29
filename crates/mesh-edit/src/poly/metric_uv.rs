//! Metric local surface charts for the native ring/sweep and molded panel
//! primitives. UVs are *metres* until a material applies its repeat. The
//! chart is per corner, so its wrap seam doesn't change mesh topology.
//! Chart quality is measured from the entire affine map of every triangle;
//! highly distorted/degenerate charts refuse rather than silently project
//! a curved object to its bounding box. No geometry is changed.

use super::{Maillage, geo::V, surface::triangles_de};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Grain {
    Along,
    Cut,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FaceChart {
    pub grain: Grain,
    /// The one physical V period for a wrapped chart (None = material repeat).
    pub wrap_m: Option<f64>,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Quality {
    pub minimum: f64,
    pub maximum: f64,
}
pub const CHART_LIMIT: Quality = Quality {
    minimum: 0.30,
    maximum: 3.0,
};

fn difference(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn dot(a: V, b: V) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}
fn cross(a: V, b: V) -> V {
    std::array::from_fn(|i| a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3])
}
fn length(a: V) -> f64 {
    dot(a, a).sqrt()
}
fn unit(a: V) -> Result<V, String> {
    let l = length(a);
    if !l.is_finite() || l < 1e-10 {
        return Err("degenerate chart direction".into());
    }
    Ok(a.map(|x| x / l))
}

/// Singular values of dP/dUV (physical metres per chart metre). Distortion
/// is therefore dimensionless and independent of the final material repeat.
pub fn triangle_quality(p: [V; 3], uv: [[f64; 2]; 3]) -> Result<Quality, String> {
    if p.iter()
        .flatten()
        .chain(uv.iter().flatten())
        .any(|x| !x.is_finite())
    {
        return Err("nonfinite metric chart".into());
    }
    let a = difference(p[1], p[0]);
    let b = difference(p[2], p[0]);
    let x = [uv[1][0] - uv[0][0], uv[1][1] - uv[0][1]];
    let y = [uv[2][0] - uv[0][0], uv[2][1] - uv[0][1]];
    let det = x[0] * y[1] - x[1] * y[0];
    if det.abs() < 1e-14 || length(cross(a, b)) < 1e-14 {
        return Err("degenerate metric triangle".into());
    }
    let du: V = std::array::from_fn(|i| (a[i] * y[1] - b[i] * x[1]) / det);
    let dv: V = std::array::from_fn(|i| (b[i] * x[0] - a[i] * y[0]) / det);
    let (a, b, c) = (dot(du, du), dot(du, dv), dot(dv, dv));
    let large = (a + c + ((a - c) * (a - c) + 4.0 * b * b).sqrt()) * 0.5;
    let small = (a * c - b * b) / large;
    let q = Quality {
        minimum: small.sqrt(),
        maximum: large.sqrt(),
    };
    if !q.minimum.is_finite()
        || !q.maximum.is_finite()
        || q.minimum < CHART_LIMIT.minimum
        || q.maximum > CHART_LIMIT.maximum
    {
        return Err(format!(
            "metric UV distortion [{:.4},{:.4}]",
            q.minimum, q.maximum
        ));
    }
    Ok(q)
}

fn face_normal(m: &Maillage, i: usize) -> Result<V, String> {
    unit(m.normale(i))
}
fn projection(p: &[V], axis: V, normal: V) -> Result<Vec<[f64; 2]>, String> {
    let n = unit(normal)?;
    let along = unit(std::array::from_fn(|i| axis[i] - n[i] * dot(axis, n)))?;
    let across = cross(n, along);
    Ok(p.iter().map(|&x| [dot(x, along), dot(x, across)]).collect())
}

/// Topology contract of the *native* coudre/balayage (open capped): ordered
/// rings, side quads in index order and two end polygons. Winding may have
/// been reversed by native orientation, so faces are verified by vertex sets.
fn topology(m: &Maillage, k: usize) -> Result<usize, String> {
    if k < 3 || !m.positions.len().is_multiple_of(k) {
        return Err("invalid ring chart topology".into());
    }
    let n = m.positions.len() / k;
    if n < 2 || m.faces.len() != (n - 1) * k + 2 {
        return Err("expected capped open ring mesh".into());
    }
    for (i, f) in m.faces.iter().enumerate() {
        let expected: BTreeSet<_> = if i < (n - 1) * k {
            let r = i / k;
            let j = i % k;
            let z = (j + 1) % k;
            [r * k + j, r * k + z, (r + 1) * k + j, (r + 1) * k + z]
                .into_iter()
                .map(|x| x as u32)
                .collect()
        } else {
            let r = if i == (n - 1) * k { 0 } else { n - 1 };
            (r * k..(r + 1) * k).map(|x| x as u32).collect()
        };
        if f.sommets.len() != expected.len()
            || f.sommets.iter().copied().collect::<BTreeSet<_>>() != expected
        {
            return Err("ring chart indices differ".into());
        }
    }
    Ok(n)
}
fn verify_faces(m: &Maillage) -> Result<Quality, String> {
    let mut quality = Quality {
        minimum: f64::INFINITY,
        maximum: 0.0,
    };
    for (i, f) in m.faces.iter().enumerate() {
        let p = m.points(f);
        let uv = f.uv.as_ref().ok_or("missing metric face UV")?;
        if uv.len() != p.len() {
            return Err("metric UV count mismatch".into());
        }
        let triangles = triangles_de(&p);
        if triangles.len() != p.len() - 2 {
            return Err("metric polygon triangulation incomplete".into());
        }
        for t in triangles {
            let q = triangle_quality(t.map(|j| p[j]), t.map(|j| uv[j]))
                .map_err(|e| format!("chart face {i} {e}"))?;
            quality.minimum = quality.minimum.min(q.minimum);
            quality.maximum = quality.maximum.max(q.maximum);
        }
    }
    Ok(quality)
}

/// Curved timber sweep: common U from mean longitudinal fibre arc length
/// between native rings; V parameter follows each corresponding profile point,
/// with a reference circumference equal to the geometric mean of the largest
/// and smallest participating perimeters. That keeps the grain along fibres
/// while bounding scale changes due to taper; it is not an isometry of a
/// tapered/bent body. The last corner of a wrapping quad is exactly one
/// reference period from the first, so periodic maps meet at the seam.
pub fn sweep(m: &mut Maillage, k: usize) -> Result<(Vec<FaceChart>, Quality), String> {
    chart(m, k, None)
}

/// Molded panel: one physical projection frame for all broad surfaces,
/// independent of triangle dominant axes. Strongly transverse/cut edge belts
/// use the same ring chart rather than stretching projection to zero.
/// Grain direction and normal belong to the authoring operation, never camera.
pub fn panel(
    m: &mut Maillage,
    k: usize,
    grain: V,
    normal: V,
) -> Result<(Vec<FaceChart>, Quality), String> {
    let n = unit(normal)?;
    unit(std::array::from_fn(|i| grain[i] - n[i] * dot(grain, n)))?;
    chart(m, k, Some((grain, n)))
}

fn chart(
    m: &mut Maillage,
    k: usize,
    panel: Option<(V, V)>,
) -> Result<(Vec<FaceChart>, Quality), String> {
    let n = topology(m, k)?;
    let side_count = (n - 1) * k;
    let mut broad = vec![false; m.faces.len()];
    let mut used = BTreeSet::new();
    for (i, wide) in broad.iter_mut().enumerate() {
        if let Some((_, normal)) = panel {
            *wide = dot(face_normal(m, i)?, normal).abs() >= 0.60;
        }
        if i < side_count && !*wide {
            used.insert(i / k);
            used.insert(i / k + 1);
        }
    }
    let perimeters: Vec<_> = (0..n)
        .map(|r| {
            (0..k)
                .map(|j| {
                    length(difference(
                        m.positions[r * k + (j + 1) % k],
                        m.positions[r * k + j],
                    ))
                })
                .sum::<f64>()
        })
        .collect();
    if perimeters.iter().any(|&p| !p.is_finite() || p < 1e-6) {
        return Err("degenerate chart perimeter".into());
    }
    let mut u = vec![0.0; n];
    for r in 1..n {
        let arc = (0..k)
            .map(|j| {
                length(difference(
                    m.positions[r * k + j],
                    m.positions[(r - 1) * k + j],
                ))
            })
            .sum::<f64>()
            / k as f64;
        if !arc.is_finite() || arc < 1e-8 {
            return Err("collapsed metric ring".into());
        }
        u[r] = u[r - 1] + arc;
    }
    let (reference, v) = if used.is_empty() {
        (1.0, vec![0.0; k])
    } else {
        let min = used
            .iter()
            .map(|&r| perimeters[r])
            .fold(f64::INFINITY, f64::min);
        let max = used.iter().map(|&r| perimeters[r]).fold(0.0, f64::max);
        // Quantize the reference circumference to a millimetre so identical
        // material repeats share their pages; UV seam uses this exact same
        // reference, and its small physical scale change is still checked.
        let reference = ((min * max).sqrt() * 1000.0).round().max(1.0) * 0.001;
        let r = *used
            .iter()
            .min_by(|&&a, &&b| {
                (perimeters[a] - reference)
                    .abs()
                    .total_cmp(&(perimeters[b] - reference).abs())
            })
            .unwrap();
        let mut v = vec![0.0; k];
        for j in 1..k {
            v[j] = v[j - 1]
                + length(difference(
                    m.positions[r * k + j],
                    m.positions[r * k + j - 1],
                )) * reference
                    / perimeters[r];
        }
        (reference, v)
    };
    let mut infos = Vec::new();
    let mut uv = Vec::new();
    for (i, f) in m.faces.iter().enumerate() {
        let p = m.points(f);
        if broad[i] {
            let (axis, normal) = panel.unwrap();
            uv.push(projection(&p, axis, normal)?);
            infos.push(FaceChart {
                grain: Grain::Along,
                wrap_m: None,
            });
        } else if i < side_count {
            let seam = i % k == k - 1;
            uv.push(
                f.sommets
                    .iter()
                    .map(|&k0| {
                        let k0 = k0 as usize;
                        let j = k0 % k;
                        [u[k0 / k], if seam && j == 0 { reference } else { v[j] }]
                    })
                    .collect(),
            );
            infos.push(FaceChart {
                grain: if panel.is_some() {
                    Grain::Cut
                } else {
                    Grain::Along
                },
                wrap_m: Some(reference),
            });
        } else {
            let centre: V =
                std::array::from_fn(|a| p.iter().map(|x| x[a]).sum::<f64>() / p.len() as f64);
            uv.push(projection(
                &p,
                difference(p[0], centre),
                face_normal(m, i)?,
            )?);
            infos.push(FaceChart {
                grain: Grain::Cut,
                wrap_m: None,
            });
        }
    }
    // Validate before committing UVs: error leaves the authored geometry intact.
    let mut candidate = m.clone();
    for (f, uv) in candidate.faces.iter_mut().zip(uv) {
        f.uv = Some(uv);
    }
    let q = verify_faces(&candidate)?;
    for (a, b) in m.faces.iter_mut().zip(candidate.faces) {
        a.uv = b.uv;
    }
    Ok((infos, q))
}

#[cfg(test)]
mod tests {
    use super::super::primitives::{balayage, cercle, coudre};
    use super::*;
    #[test]
    fn curved_tapered_sweep_is_periodic_scale_checked_and_local() {
        let path = [
            [0.0, 0.0, 0.0],
            [0.0, 0.08, 0.0],
            [0.03, 0.16, 0.0],
            [0.08, 0.22, 0.0],
            [0.14, 0.25, 0.0],
        ];
        let mut m = balayage(
            &cercle(0.009, 24),
            &path,
            &[0.8, 0.9, 1.0, 0.9, 0.8],
            0.0,
            false,
            true,
        )
        .unwrap();
        let original = m.positions.clone();
        let (info, q) = sweep(&mut m, 24).unwrap();
        assert_eq!(m.positions, original);
        assert!(q.minimum > 0.6 && q.maximum < 1.6);
        for r in 0..path.len() - 1 {
            let a = &m.faces[r * 24];
            let b = &m.faces[r * 24 + 23];
            let wrap = info[r * 24].wrap_m.unwrap();
            for vertex in [r * 24, (r + 1) * 24] {
                let x = a.uv.as_ref().unwrap()
                    [a.sommets.iter().position(|&i| i == vertex as u32).unwrap()];
                let y = b.uv.as_ref().unwrap()
                    [b.sommets.iter().position(|&i| i == vertex as u32).unwrap()];
                assert_eq!(x[0], y[0]);
                assert!((y[1] - x[1] - wrap).abs() < 1e-10);
            }
        }
        let mut rotated = balayage(
            &cercle(0.009, 24),
            &path,
            &[0.8, 0.9, 1.0, 0.9, 0.8],
            0.0,
            false,
            true,
        )
        .unwrap();
        for p in &mut rotated.positions {
            *p = [p[2] + 2.0, p[0] - 1.0, p[1] + 3.0];
        }
        let (other, _) = sweep(&mut rotated, 24).unwrap();
        assert_eq!(other.len(), info.len());
        for (f, g) in m.faces[..(path.len() - 1) * 24].iter().zip(&rotated.faces) {
            for (a, b) in f.uv.as_ref().unwrap().iter().zip(g.uv.as_ref().unwrap()) {
                assert!((a[0] - b[0]).abs() < 1e-10 && (a[1] - b[1]).abs() < 1e-10);
            }
        }
    }
    #[test]
    fn projected_panel_and_bad_metric_controls() {
        // Molded rounded panel with one shared grain projection, not a
        // per-face dominant axis or a radius tie.
        let rings: Vec<_> = [(0.97, 0.0), (1.0, 0.006), (1.0, 0.014), (0.97, 0.02)]
            .into_iter()
            .map(|(f, y)| {
                (0..32)
                    .map(|i| {
                        let a = std::f64::consts::TAU * i as f64 / 32.0;
                        [0.2 * f * a.cos(), y, 0.16 * f * a.sin()]
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        let mut m = coudre(&rings, false, true);
        let positions = m.positions.clone();
        let (info, _) = panel(&mut m, 32, [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]).unwrap();
        assert_eq!(m.positions, positions);
        assert!(
            info.iter()
                .any(|f| f.grain == Grain::Along && f.wrap_m.is_none())
        );
        assert!(
            info.iter()
                .any(|f| f.grain == Grain::Cut && f.wrap_m.is_some())
        );
        let p = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]];
        assert_eq!(
            triangle_quality(p, [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]]).unwrap(),
            Quality {
                minimum: 1.0,
                maximum: 1.0
            }
        );
        assert!(triangle_quality(p, [[0.0, 0.0], [0.001, 0.0], [0.0, 1.0]]).is_err());
        assert!(triangle_quality(p, [[0.0, 0.0]; 3]).is_err());
        assert!(triangle_quality([[0.0; 3]; 3], [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]]).is_err());
    }
}
