//! Measurements of the actual indexed surface. No weld, repair or intersection test.

use crate::{Error, Limits, Mesh, Point, root, topology, union};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct Measurements {
    pub min_m: Point,
    pub max_m: Point,
    pub size_m: Point,
    pub surface_m2: f64,
    pub boundary_edges: usize,
    pub components: usize,
    pub triangles: usize,
    pub used_vertices: usize,
    pub unused_vertices: usize,
    /// Algebraic volume, only when every component is closed and consistently wound.
    /// This is not union volume and does not certify geometric self-intersection freedom.
    pub signed_volume_m3: Option<f64>,
}

fn delta(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}

fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn dot(a: Point, b: Point) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}

/// Inspect a surface without changing it. Bounds exclude unreferenced vertices.
pub fn measure(mesh: &Mesh, limits: Limits) -> Result<Measurements, Error> {
    let boundary_edges = topology(mesh, limits)?
        .values()
        .filter(|edge| edge.second_opposite.is_none())
        .count();
    let mut parent: Vec<_> = (0..mesh.positions.len()).collect();
    let mut rank = vec![0; parent.len()];
    let mut used = vec![false; parent.len()];
    for face in &mesh.faces {
        let [a, b, c] = face.vertices.map(|i| i as usize);
        union(&mut parent, &mut rank, a, b);
        union(&mut parent, &mut rank, a, c);
        used[a] = true;
        used[b] = true;
        used[c] = true;
    }
    let mut anchors = vec![None; parent.len()];
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    let mut used_vertices = 0;
    for (i, &point) in mesh.positions.iter().enumerate() {
        if used[i] {
            used_vertices += 1;
            let index = root(&mut parent, i);
            anchors[index].get_or_insert(point);
            for k in 0..3 {
                min[k] = min[k].min(point[k]);
                max[k] = max[k].max(point[k]);
            }
        }
    }
    let mut area = 0.;
    let mut volume = 0.;
    for face in &mesh.faces {
        let [a, b, c] = face.vertices.map(|i| mesh.positions[i as usize]);
        let normal = cross(delta(b, a), delta(c, a));
        area += dot(normal, normal).sqrt() * 0.5;
        if boundary_edges == 0 {
            let r = root(&mut parent, face.vertices[0] as usize);
            // Shift independently per component; distant tiny shells don't subtract
            // large world-origin tetrahedra to recover their local volume.
            volume += dot(delta(a, anchors[r].expect("used component anchor")), normal) / 6.;
        }
    }
    Ok(Measurements {
        min_m: min,
        max_m: max,
        size_m: delta(max, min),
        surface_m2: area,
        boundary_edges,
        components: anchors.iter().filter(|x| x.is_some()).count(),
        triangles: mesh.faces.len(),
        used_vertices,
        unused_vertices: mesh.positions.len() - used_vertices,
        signed_volume_m3: (boundary_edges == 0).then_some(volume),
    })
}
