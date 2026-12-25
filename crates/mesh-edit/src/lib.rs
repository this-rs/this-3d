//! Bounded geometry editing. Faces index topological positions; UVs are per
//! corner, so texture seams do not split topology. What a figure's points carry,
//! the weights of its bones and the displacements of its shapes, goes with them
//! ([`poly::attrs`]). No collider data are consumed or produced.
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
    InvalidCrease,
    /// A stack operation parameter is missing, unknown or out of range.
    Parameter,
    /// A selector designates nothing, or not what the operation needs.
    Selection,
    /// A closed volume was expected.
    NotClosed,
    /// A boolean could not produce a watertight volume.
    Boolean,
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

use poly::geo::{moins as delta, scalaire as dot};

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
    opposite: u32,
    second_opposite: Option<u32>,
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
                opposite: vertices[(j + 2) % 3],
                second_opposite: None,
            };
            match edges.entry(key(a, b)) {
                std::collections::btree_map::Entry::Vacant(slot) => {
                    slot.insert(current);
                }
                std::collections::btree_map::Entry::Occupied(mut slot) => {
                    let first = slot.get_mut();
                    if first.second_opposite.is_some() {
                        return Err(Error::NonManifoldEdge);
                    }
                    if first.ascending == current.ascending {
                        return Err(Error::InconsistentWinding);
                    }
                    union(&mut parent, &mut rank, first.low, current.low);
                    union(&mut parent, &mut rank, first.high, current.high);
                    first.second_opposite = Some(current.opposite);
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
    refine(
        mesh,
        levels,
        limits,
        Scheme::Middle,
        BTreeSet::new(),
        |_| (),
    )
    .map(|(mesh, _)| mesh)
}

/// Loop geometry refinement. Open borders are implicit creases. Explicit
/// creases are undirected input edges and are returned as their refined
/// child edges in canonical order so a host can resume an edit. UVs are
/// refined linearly per corner; no shading normals or colliders are inferred.
pub fn subdivide_loop(
    mesh: &Mesh,
    levels: u32,
    creases: &[[u32; 2]],
    limits: Limits,
) -> Result<LoopResult, Error> {
    if creases.len() > mesh.faces.len().min(MAX_FACES) * 3 {
        return Err(Error::InvalidCrease);
    }
    let edges: BTreeSet<_> = creases.iter().map(|&[a, b]| key(a, b)).collect();
    if edges.len() != creases.len() {
        return Err(Error::InvalidCrease);
    }
    let (mesh, creases) = refine(mesh, levels, limits, Scheme::Loop, edges, |_| ())?;
    Ok(LoopResult {
        mesh,
        creases: creases.into_iter().map(|(a, b)| [a, b]).collect(),
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct LoopResult {
    pub mesh: Mesh,
    pub creases: Vec<[u32; 2]>,
}

/// Where a refinement puts its points.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Scheme {
    /// Old points stay, new ones are in the middle of their edge.
    Middle,
    /// All are smoothed, but across creases and open borders.
    Loop,
}

/// One level of a refinement: what each of its points takes from those before it, first the ones that were there and then one
/// for each edge in canonical order.
pub(crate) struct Level<'a> {
    edges: &'a BTreeMap<Key, Edge>,
    scheme: Scheme,
    sharp: &'a BTreeSet<Key>,
}

impl poly::attrs::Rule for Level<'_> {
    fn carry<const N: usize>(&self, values: &[[f64; N]]) -> Vec<[f64; N]> {
        let mut out = match self.scheme {
            Scheme::Loop => loop_vertices(values, self.edges, self.sharp),
            Scheme::Middle => values.to_vec(),
        };
        out.reserve_exact(self.edges.len());
        for (&(a, b), edge) in self.edges {
            let [left, right] = [a, b].map(|i| values[i as usize]);
            out.push(match (self.scheme, edge.second_opposite) {
                (Scheme::Loop, Some(d)) if !self.sharp.contains(&(a, b)) => {
                    let [c, d] = [edge.opposite, d].map(|i| values[i as usize]);
                    std::array::from_fn(|i| {
                        (left[i] + right[i]) * (3.0 / 8.0) + (c[i] + d[i]) * (1.0 / 8.0)
                    })
                }
                _ => midpoint(left, right),
            });
        }
        out
    }
}

/// Cuts each triangle in four, `levels` times. Sharp edges are cut in two that are sharp. `each` is told the rule of every level,
/// for whatever else the points carry.
pub(crate) fn refine(
    mesh: &Mesh,
    levels: u32,
    limits: Limits,
    scheme: Scheme,
    mut sharp: BTreeSet<Key>,
    mut each: impl FnMut(&Level),
) -> Result<(Mesh, BTreeSet<Key>), Error> {
    if levels > MAX_LEVELS {
        return Err(Error::Budget);
    }
    let mut edges = topology(mesh, limits)?;
    if sharp.iter().any(|e| !edges.contains_key(e)) {
        return Err(Error::InvalidCrease);
    }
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
        let mut children = BTreeSet::new();
        for (id, &(a, b)) in (out.positions.len() as u32..).zip(edges.keys()) {
            ids.insert((a, b), id);
            if sharp.contains(&(a, b)) {
                children.insert(key(a, id));
                children.insert(key(b, id));
            }
        }
        let rule = Level {
            edges: &edges,
            scheme,
            sharp: &sharp,
        };
        each(&rule);
        out.positions = poly::attrs::Rule::carry(&rule, &out.positions);
        sharp = children;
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
    Ok((out, sharp))
}

fn loop_vertices<const N: usize>(
    positions: &[[f64; N]],
    edges: &BTreeMap<Key, Edge>,
    creases: &BTreeSet<Key>,
) -> Vec<[f64; N]> {
    #[derive(Clone, Copy)]
    struct Ring<const N: usize> {
        sum: [f64; N],
        sharp_sum: [f64; N],
        count: usize,
        sharp_count: usize,
    }
    let alone = Ring {
        sum: [0.0; N],
        sharp_sum: [0.0; N],
        count: 0,
        sharp_count: 0,
    };
    let mut rings = vec![alone; positions.len()];
    for (&(a, b), edge) in edges {
        let sharp = edge.second_opposite.is_none() || creases.contains(&(a, b));
        for (center, adjacent) in [(a, b), (b, a)] {
            let ring = &mut rings[center as usize];
            ring.count += 1;
            for (sum, p) in ring.sum.iter_mut().zip(positions[adjacent as usize]) {
                *sum += p;
            }
            if sharp {
                ring.sharp_count += 1;
                for (sum, p) in ring.sharp_sum.iter_mut().zip(positions[adjacent as usize]) {
                    *sum += p;
                }
            }
        }
    }
    positions
        .iter()
        .zip(rings)
        .map(|(&p, ring)| match (ring.count, ring.sharp_count) {
            (0, _) | (_, 3..) => p,
            (_, 2) => std::array::from_fn(|i| (3.0 * p[i] + ring.sharp_sum[i] * 0.5) * 0.25),
            (valence, _) => {
                let n = valence as f64;
                let b = (5.0 / 8.0
                    - (3.0 / 8.0 + (std::f64::consts::TAU / n).cos() * 0.25).powi(2))
                    / n;
                std::array::from_fn(|i| (1.0 - n * b) * p[i] + b * ring.sum[i])
            }
        })
        .collect()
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
            // Même courbe que les brosses de la pile (`poly::sculpt::Falloff::Smooth`).
            let weight = poly::sculpt::Falloff::Smooth.weight(distance / brush.radius, 1.0);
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

pub mod measure;
pub mod mechanical_fit;
pub mod poly;
pub mod revolute_clearance;
pub mod section;
pub mod stack;
pub mod surface_clearance;
pub mod wire;
