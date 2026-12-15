//! Bounded, static triangle-surface distance for mechanical measurements.
//!
//! The result is not a solid occupancy, penetration, clearance certificate, or
//! continuous collision query. Nested disjoint surfaces have positive distance.
use crate::{
    Mesh, Point, coordinates,
    poly::geo::{fois as scale, moins as sub, plus as add, scalaire as dot, vectoriel as cross},
};

pub const MAX_FACE_PAIRS: usize = 65_536;
pub const MAX_POSITIONS_PER_SURFACE: usize = 262_144;
const MIN_EDGE_SQUARED: f64 = 1.0e-16; // 10 nm
const MIN_SHAPE_RATIO_SQUARED: f64 = 1.0e-16; // |u × v| / longest_edge²

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SurfaceClearanceError {
    Empty,
    Budget,
    Position,
    PrecisionIndeterminate,
    Index { face: usize, side: SurfaceSide },
    IllConditionedTriangle { face: usize, side: SurfaceSide },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SurfaceSide {
    A,
    B,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SurfaceClearance {
    pub distance_m: f64,
    pub face_a: usize,
    pub face_b: usize,
    pub point_a_m: Point,
    pub point_b_m: Point,
}

#[derive(Clone, Copy)]
struct Triangle {
    points: [Point; 3],
    normal: Point,
    normal_sq: f64,
    resolution_m: f64,
}

impl Triangle {
    fn new(points: [Point; 3]) -> Option<Self> {
        let [a, b, c] = points;
        let u = sub(b, a);
        let v = sub(c, a);
        let w = sub(c, b);
        let edges = [dot(u, u), dot(v, v), dot(w, w)];
        let longest_sq = edges.into_iter().fold(0.0, f64::max);
        let normal = cross(u, v);
        let normal_sq = dot(normal, normal);
        // An absolute world frame cannot preserve features much smaller than
        // its representable spacing, even when the shape is well proportioned.
        let resolution_m = 64.0
            * f64::EPSILON
            * points
                .into_iter()
                .flatten()
                .map(f64::abs)
                .fold(0.0, f64::max);
        if edges
            .into_iter()
            .any(|e| e < MIN_EDGE_SQUARED.max(resolution_m * resolution_m))
            || normal_sq < resolution_m * resolution_m * longest_sq
            || normal_sq < (longest_sq * longest_sq) * MIN_SHAPE_RATIO_SQUARED
        {
            return None;
        }
        Some(Self {
            points,
            normal,
            normal_sq,
            resolution_m,
        })
    }

    fn edges(self) -> [(Point, Point); 3] {
        let [a, b, c] = self.points;
        [(a, b), (b, c), (c, a)]
    }

    // Orthogonal projection does not affect these oriented in-plane side tests.
    fn within_edges(self, p: Point) -> bool {
        self.edges()
            .into_iter()
            .all(|(a, b)| dot(cross(sub(b, a), sub(p, a)), self.normal) >= 0.0)
    }

    fn closest_point(self, p: Point) -> Point {
        let from_plane = dot(sub(p, self.points[0]), self.normal) / self.normal_sq;
        let projected = sub(p, scale(self.normal, from_plane));
        if self.within_edges(projected) {
            return projected;
        }
        let mut nearest = self.points[0];
        let mut best = norm_sq(sub(p, nearest));
        for (a, b) in self.edges() {
            let axis = sub(b, a);
            let t = (dot(sub(p, a), axis) / norm_sq(axis)).clamp(0.0, 1.0);
            let q = add(a, scale(axis, t));
            let d = norm_sq(sub(p, q));
            if d < best {
                best = d;
                nearest = q;
            }
        }
        nearest
    }

    // Coplanar overlaps use the point/edge distances instead; this detects a
    // true face piercing that distance candidates at the boundaries could miss.
    fn segment_intersection(self, a: Point, b: Point) -> Option<Point> {
        let p = dot(sub(a, self.points[0]), self.normal);
        let q = dot(sub(b, self.points[0]), self.normal);
        if (p > 0.0 && q > 0.0) || (p < 0.0 && q < 0.0) || p == q {
            return None;
        }
        let t = p / (p - q);
        let x = add(a, scale(sub(b, a), t));
        self.within_edges(x).then_some(x)
    }
}

fn norm_sq(v: Point) -> f64 {
    dot(v, v)
}

fn triangles(mesh: &Mesh, side: SurfaceSide) -> Result<Vec<Triangle>, SurfaceClearanceError> {
    if !mesh.positions.iter().copied().all(coordinates) {
        return Err(SurfaceClearanceError::Position);
    }
    mesh.faces
        .iter()
        .enumerate()
        .map(|(face, indices)| {
            let [Some(a), Some(b), Some(c)] = indices
                .vertices
                .map(|i| mesh.positions.get(i as usize).copied())
            else {
                return Err(SurfaceClearanceError::Index { face, side });
            };
            Triangle::new([a, b, c])
                .ok_or(SurfaceClearanceError::IllConditionedTriangle { face, side })
        })
        .collect()
}

fn closest_interior_edges(
    (a, b): (Point, Point),
    (c, d): (Point, Point),
) -> Option<(Point, Point)> {
    let u = sub(b, a);
    let v = sub(d, c);
    let w = sub(c, a);
    let normal = cross(u, v);
    let denominator = norm_sq(normal);
    if denominator == 0.0 {
        return None; // Parallel minima are also attained at an endpoint projection.
    }
    let s = dot(cross(w, v), normal) / denominator;
    let t = dot(cross(w, u), normal) / denominator;
    ((0.0..=1.0).contains(&s) && (0.0..=1.0).contains(&t))
        .then(|| (add(a, scale(u, s)), add(c, scale(v, t))))
}

/// Measure unsigned minimum distance between triangle surfaces in a common metre frame.
///
/// This reads only vertex positions and triangle indices. Disconnected/open meshes
/// are allowed; winding and volumes are irrelevant. Every input position must be
/// finite in `[-1e9,1e9]`; every triangle must have edges >= 10 nm and normalized
/// area `|u × v| / longest_edge² >= 1e-8`. Excess work is refused before a pair
/// is queried. Ties use input face/feature order. This calculation uses f64,
/// not exact predicates. A 64-epsilon coordinate-scale guard rejects features
/// and nonzero results too near the precision floor (not a formal error bound).
/// Zero and nearly tangent configurations should not certify safety.
/// Negative clearance, containment, tolerances, material and motion are not inferred.
pub fn measure_surface_clearance(
    a: &Mesh,
    b: &Mesh,
    max_pairs: usize,
) -> Result<SurfaceClearance, SurfaceClearanceError> {
    if a.faces.is_empty() || b.faces.is_empty() {
        return Err(SurfaceClearanceError::Empty);
    }
    if a.positions.len() > MAX_POSITIONS_PER_SURFACE
        || b.positions.len() > MAX_POSITIONS_PER_SURFACE
        || a.faces.len().saturating_mul(b.faces.len()) > max_pairs.min(MAX_FACE_PAIRS)
    {
        return Err(SurfaceClearanceError::Budget);
    }
    let a = triangles(a, SurfaceSide::A)?;
    let b = triangles(b, SurfaceSide::B)?;
    let mut best = (f64::INFINITY, 0, 0, [0.0; 3], [0.0; 3]);
    'scan: for (i, &x) in a.iter().enumerate() {
        for (j, &y) in b.iter().enumerate() {
            if let Some(p) = x
                .edges()
                .into_iter()
                .find_map(|(p, q)| y.segment_intersection(p, q))
                .or_else(|| {
                    y.edges()
                        .into_iter()
                        .find_map(|(p, q)| x.segment_intersection(p, q))
                })
            {
                best = (0.0, i, j, p, p);
                break 'scan;
            }
            let mut include = |p, q| {
                let distance_sq = norm_sq(sub(p, q));
                if distance_sq < best.0 {
                    best = (distance_sq, i, j, p, q);
                }
            };
            for p in x.points {
                include(p, y.closest_point(p));
            }
            for q in y.points {
                include(x.closest_point(q), q);
            }
            for edge in x.edges() {
                for other in y.edges() {
                    if let Some((p, q)) = closest_interior_edges(edge, other) {
                        include(p, q);
                    }
                }
            }
            if best.0 == 0.0 {
                break 'scan;
            }
        }
    }
    let (sq, face_a, face_b, point_a_m, point_b_m) = best;
    let distance_m = sq.sqrt();
    if distance_m != 0.0 && distance_m <= a[face_a].resolution_m.max(b[face_b].resolution_m) {
        return Err(SurfaceClearanceError::PrecisionIndeterminate);
    }
    Ok(SurfaceClearance {
        distance_m,
        face_a,
        face_b,
        point_a_m,
        point_b_m,
    })
}
