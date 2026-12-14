//! Bounded static geometry editing. Faces index topological positions; UVs are
//! per corner, so texture seams do not split topology. No skin, morph, or
//! collider data are consumed or produced.
use std::collections::{BTreeMap, BTreeSet};

pub type Point = [f64; 3];
pub type TexCoord = [f64; 2];
const MAX_COORD: f64 = 1.0e9;
const MAX_VERTICES: usize = 1_000_000;
const MAX_FACES: usize = 1_000_000;
const MAX_LEVELS: u32 = 8;

#[derive(Clone, Debug, PartialEq)]
pub struct Mesh {
    pub positions: Vec<Point>,
    pub faces: Vec<Face>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Face {
    pub vertices: [u32; 3],
    pub uv: Option<[TexCoord; 3]>,
    pub material: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    pub max_vertices: usize,
    pub max_faces: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_vertices: 240_000,
            max_faces: 240_000,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Brush {
    pub center: Point,
    pub radius: f64,
    pub displacement: Point,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Empty,
    Budget,
    Position,
    TexCoord,
    Index,
    DegenerateFace,
    DuplicateFace,
    InconsistentWinding,
    NonManifoldEdge,
    NonManifoldVertex,
    InvalidBrush,
    FoldedFace,
}

impl std::fmt::Display for Error {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{self:?}")
    }
}

impl std::error::Error for Error {}

fn budget(vertices: usize, faces: usize, limits: Limits) -> Result<(), Error> {
    if vertices > limits.max_vertices.min(MAX_VERTICES) || faces > limits.max_faces.min(MAX_FACES) {
        return Err(Error::Budget);
    }
    Ok(())
}

fn coordinates<const N: usize>(point: [f64; N]) -> bool {
    point
        .into_iter()
        .all(|coordinate| coordinate.abs() <= MAX_COORD)
}

fn delta(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}

fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn normal(positions: &[Point], face: [u32; 3]) -> Point {
    let [a, b, c] = face.map(|i| positions[i as usize]);
    let u = delta(b, a);
    let v = delta(c, a);
    std::array::from_fn(|i| u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3])
}

type Key = (u32, u32);
type Corner = usize;

fn key(a: u32, b: u32) -> Key {
    (a.min(b), a.max(b))
}

#[derive(Clone, Copy)]
struct Edge {
    ascending: bool,
    low: Corner,
    high: Corner,
    paired: bool,
}

fn root(parent: &mut [usize], mut corner: Corner) -> Corner {
    while parent[corner] != corner {
        let next = parent[corner];
        parent[corner] = parent[next];
        corner = parent[corner];
    }
    corner
}

fn union(parent: &mut [usize], rank: &mut [u8], a: Corner, b: Corner) {
    let mut a = root(parent, a);
    let mut b = root(parent, b);
    if a != b {
        if rank[a] < rank[b] {
            std::mem::swap(&mut a, &mut b);
        }
        parent[b] = a;
        if rank[a] == rank[b] {
            rank[a] += 1;
        }
    }
}

fn topology(mesh: &Mesh, limits: Limits) -> Result<BTreeMap<Key, Edge>, Error> {
    budget(mesh.positions.len(), mesh.faces.len(), limits)?;
    if mesh.faces.is_empty() || mesh.positions.is_empty() {
        return Err(Error::Empty);
    }
    if mesh.positions.iter().any(|&p| !coordinates(p)) {
        return Err(Error::Position);
    }
    let corners = mesh.faces.len() * 3;
    let mut parent: Vec<_> = (0..corners).collect();
    let mut rank = vec![0; corners];
    let mut unique = BTreeSet::new();
    let mut edges = BTreeMap::<Key, Edge>::new();
    for (i, face) in mesh.faces.iter().enumerate() {
        let vertices = face.vertices;
        if vertices.iter().any(|&v| v as usize >= mesh.positions.len()) {
            return Err(Error::Index);
        }
        let mut canonical = vertices;
        canonical.sort_unstable();
        if canonical[0] == canonical[1]
            || canonical[1] == canonical[2]
            || normal(&mesh.positions, vertices) == [0.0; 3]
        {
            return Err(Error::DegenerateFace);
        }
        if !unique.insert(canonical) {
            return Err(Error::DuplicateFace);
        }
        if face
            .uv
            .is_some_and(|uv| uv.into_iter().any(|t| !coordinates(t)))
        {
            return Err(Error::TexCoord);
        }
        for j in 0..3 {
            let k = (j + 1) % 3;
            let (a, b) = (vertices[j], vertices[k]);
            let (lo, hi) = if a < b { (j, k) } else { (k, j) };
            let current = Edge {
                ascending: a < b,
                low: i * 3 + lo,
                high: i * 3 + hi,
                paired: false,
            };
            match edges.entry(key(a, b)) {
                std::collections::btree_map::Entry::Vacant(slot) => {
                    slot.insert(current);
                }
                std::collections::btree_map::Entry::Occupied(mut slot) => {
                    let first = slot.get_mut();
                    if first.paired {
                        return Err(Error::NonManifoldEdge);
                    }
                    if first.ascending == current.ascending {
                        return Err(Error::InconsistentWinding);
                    }
                    union(&mut parent, &mut rank, first.low, current.low);
                    union(&mut parent, &mut rank, first.high, current.high);
                    first.paired = true;
                }
            }
        }
    }
    let mut fan = vec![None; mesh.positions.len()];
    for (i, face) in mesh.faces.iter().enumerate() {
        for (j, &v) in face.vertices.iter().enumerate() {
            let component = root(&mut parent, i * 3 + j);
            let slot = &mut fan[v as usize];
            if slot.is_some_and(|other| other != component) {
                return Err(Error::NonManifoldVertex);
            }
            *slot = Some(component);
        }
    }
    Ok(edges)
}

/// Rejects invalid indices, positions, UVs and non-oriented/non-manifold
/// topology. Open borders and isolated (unused) positions are allowed.
/// Geometric self-intersections between distinct faces are not checked.
pub fn validate(mesh: &Mesh, limits: Limits) -> Result<(), Error> {
    topology(mesh, limits).map(drop)
}

fn midpoint<const N: usize>(a: [f64; N], b: [f64; N]) -> [f64; N] {
    std::array::from_fn(|i| (a[i] + b[i]) * 0.5)
}

/// Every triangle becomes four, preserving winding and the original surface.
/// One midpoint is allocated per topological edge, with independent UVs on
/// either face. This is linear refinement, not Loop smoothing.
pub fn subdivide(mesh: &Mesh, levels: u32, limits: Limits) -> Result<Mesh, Error> {
    if levels > MAX_LEVELS {
        return Err(Error::Budget);
    }
    let mut edges = topology(mesh, limits)?;
    let (mut vertices, mut count_edges, mut faces) =
        (mesh.positions.len(), edges.len(), mesh.faces.len());
    for _ in 0..levels {
        vertices = vertices.checked_add(count_edges).ok_or(Error::Budget)?;
        count_edges = count_edges
            .checked_mul(2)
            .and_then(|n| faces.checked_mul(3).and_then(|m| n.checked_add(m)))
            .ok_or(Error::Budget)?;
        faces = faces.checked_mul(4).ok_or(Error::Budget)?;
        budget(vertices, faces, limits)?;
    }
    let mut out = mesh.clone();
    for level in 0..levels {
        let mut ids = BTreeMap::new();
        out.positions.reserve(edges.len());
        for &(a, b) in edges.keys() {
            let id = out.positions.len() as u32;
            ids.insert((a, b), id);
            out.positions.push(midpoint(
                out.positions[a as usize],
                out.positions[b as usize],
            ));
        }
        let mut next = Vec::with_capacity(out.faces.len() * 4);
        for face in &out.faces {
            let [a, b, c] = face.vertices;
            let [ab, bc, ca] = [ids[&key(a, b)], ids[&key(b, c)], ids[&key(c, a)]];
            let uvs = face.uv.map(|[a, b, c]| {
                let [ab, bc, ca] = [midpoint(a, b), midpoint(b, c), midpoint(c, a)];
                [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]
            });
            for (i, vertices) in [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]
                .into_iter()
                .enumerate()
            {
                next.push(Face {
                    vertices,
                    uv: uvs.map(|u| u[i]),
                    material: face.material,
                });
            }
        }
        out.faces = next;
        // Exact overflow/bounds and collapsed f64 midpoints are checked on output.
        if level + 1 < levels {
            edges = topology(&out, limits)?;
        } else {
            validate(&out, limits)?;
        }
    }
    Ok(out)
}

/// A displacement brush in object space with a smooth compact-support falloff.
/// The source is unchanged; publish (or keep for undo) the result on success.
/// Rejects collapsed faces and normal changes of 90° or greater; does not
/// promise absence of global self-intersections.
pub fn sculpt(mesh: &Mesh, brush: Brush, limits: Limits) -> Result<Mesh, Error> {
    if !coordinates(brush.center)
        || !coordinates(brush.displacement)
        || !(brush.radius > 0.0 && brush.radius <= MAX_COORD)
    {
        return Err(Error::InvalidBrush);
    }
    validate(mesh, limits)?;
    let mut out = mesh.clone();
    for p in &mut out.positions {
        let [x, y, z] = delta(*p, brush.center);
        let distance = x.hypot(y).hypot(z);
        if distance < brush.radius {
            let t = (1.0 - distance / brush.radius).clamp(0.0, 1.0);
            let weight = t * t * (3.0 - 2.0 * t);
            for (v, d) in p.iter_mut().zip(brush.displacement) {
                *v += weight * d;
            }
            if !coordinates(*p) {
                return Err(Error::Position);
            }
        }
    }
    for face in &out.faces {
        let before = normal(&mesh.positions, face.vertices);
        let after = normal(&out.positions, face.vertices);
        // Normalize before testing the sign so very small area products do not underflow.
        let scale = |p: Point| {
            let max = p.into_iter().map(f64::abs).fold(0.0, f64::max);
            p.map(|x| x / max)
        };
        if after == [0.0; 3] || dot(scale(before), scale(after)) <= 0.0 {
            return Err(Error::FoldedFace);
        }
    }
    Ok(out)
}

pub mod wire;
