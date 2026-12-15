//! Axis-aligned sections of closed, oriented indexed surfaces. No mesh edits.
use crate::{Key, Limits, Mesh, key, topology};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_SECTION_SEGMENTS: usize = 2048;
const EDGE_EPS_M: f64 = 1e-9;

#[derive(Debug, Serialize)]
pub struct Section {
    pub loops_m: Vec<Vec<[f64; 2]>>,
    pub signed_areas_m2: Vec<f64>,
    pub algebraic_area_m2: f64,
    pub perimeter_m: f64,
}

fn cross(a: [f64; 2], b: [f64; 2], p: [f64; 2]) -> f64 {
    (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
}

fn intersects(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    if (0..2).any(|i| {
        a[i].max(b[i]) + EDGE_EPS_M < c[i].min(d[i]) || c[i].max(d[i]) + EDGE_EPS_M < a[i].min(b[i])
    }) {
        return false;
    }
    let one_side = |a, b, c, d| {
        let s = cross(a, b, c);
        let t = cross(a, b, d);
        let eps = distance(a, b) * EDGE_EPS_M;
        (s > eps && t > eps) || (s < -eps && t < -eps)
    };
    !one_side(a, b, c, d) && !one_side(c, d, a, b)
}
fn distance(a: [f64; 2], b: [f64; 2]) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

/// Cross-sectional loops in cyclic coordinates (yz for x, zx for y, xy for z).
/// Every loop omits its repeated ending point. Reversed surfaces reverse the area.
/// Ambiguous vertex/edge contacts, touching/crossing contours, and open meshes fail closed.
/// Area is algebraic, not union area for nested overlapping solids. IEEE-754 evaluation.
pub fn section(mesh: &Mesh, limits: Limits, axis: usize, at: f64) -> Result<Section, String> {
    if axis >= 3 || !at.is_finite() {
        return Err("section needs a finite plane offset on axis x, y or z".into());
    }
    if topology(mesh, limits)
        .map_err(|e| e.to_string())?
        .values()
        .any(|edge| edge.second_opposite.is_none())
    {
        return Err("section needs a closed, consistently wound mesh".into());
    }
    let project = |k: Key| {
        let a = mesh.positions[k.0 as usize];
        let b = mesh.positions[k.1 as usize];
        let t = (at - a[axis]) / (b[axis] - a[axis]);
        [1, 2].map(|i| {
            let i = (axis + i) % 3;
            a[i] + t * (b[i] - a[i])
        })
    };
    let mut next = BTreeMap::new();
    let mut incoming = BTreeSet::new();
    for face in &mesh.faces {
        let ids = face.vertices;
        let h = ids.map(|id| mesh.positions[id as usize][axis] - at);
        if h.iter().any(|d| d.abs() <= EDGE_EPS_M) {
            return Err(
                "section plane meets a vertex or coplanar edge/face; offset the plane".into(),
            );
        }
        let (mut from, mut to) = (None, None);
        for i in 0..3 {
            let j = (i + 1) % 3;
            if h[i] < 0. && h[j] > 0. {
                from = Some(key(ids[i], ids[j]));
            } else if h[i] > 0. && h[j] < 0. {
                to = Some(key(ids[i], ids[j]));
            }
        }
        if let (Some(a), Some(b)) = (to, from) {
            if distance(project(a), project(b)) <= EDGE_EPS_M {
                return Err("section has a near-zero segment; offset the plane".into());
            }
            if next.len() == MAX_SECTION_SEGMENTS {
                return Err("section segment budget exceeded".into());
            }
            if next.insert(a, b).is_some() || !incoming.insert(b) {
                return Err("ambiguous section contour: non-unique continuation".into());
            }
        }
    }
    let mut result = Section {
        loops_m: Vec::new(),
        signed_areas_m2: Vec::new(),
        algebraic_area_m2: 0.,
        perimeter_m: 0.,
    };
    let segments: Vec<_> = next
        .iter()
        .map(|(&a, &b)| (a, b, project(a), project(b)))
        .collect();
    for (i, &(ak, bk, a, b)) in segments.iter().enumerate() {
        for &(ck, dk, c, d) in &segments[i + 1..] {
            if ak == dk || bk == ck {
                let (pivot, first, second) = if ak == dk { (a, b, c) } else { (b, a, d) };
                let dot = (first[0] - pivot[0]) * (second[0] - pivot[0])
                    + (first[1] - pivot[1]) * (second[1] - pivot[1]);
                if dot > 0.
                    && cross(pivot, first, second).abs() <= distance(pivot, first) * EDGE_EPS_M
                {
                    return Err("section contour doubles back".into());
                }
            } else if intersects(a, b, c, d) {
                return Err("section contours cross or touch".into());
            }
        }
    }
    while let Some((&start, _)) = next.first_key_value() {
        let mut points = Vec::new();
        let mut cursor = start;
        loop {
            let following = next.remove(&cursor).ok_or("section contour is open")?;
            points.push(project(cursor));
            cursor = following;
            if cursor == start {
                break;
            }
        }
        let origin = points[0];
        let mut area = 0.;
        for i in 0..points.len() {
            let a = points[i];
            let b = points[(i + 1) % points.len()];
            area += cross(origin, a, b) * 0.5;
            result.perimeter_m += distance(a, b);
        }
        if points.len() < 3 || area.abs() <= EDGE_EPS_M * EDGE_EPS_M {
            return Err("section contour has near-zero area".into());
        }
        result.algebraic_area_m2 += area;
        result.signed_areas_m2.push(area);
        result.loops_m.push(points);
    }
    Ok(result)
}
