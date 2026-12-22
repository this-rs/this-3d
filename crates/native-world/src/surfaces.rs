//! Sheets of triangles: the terrain, the surfaces a document declares once and
//! fixed bodies share, and the closed meshes a query takes as its volume.
//! Admission as in `web/src/surfaces.js` and `web/src/world-document.js`.
use super::convex::{V, cross, dot, minus, plus, size, turned};
use super::{Error, invalid, valid_id, vec3, within};
use rapier3d::parry::shape::HeightFieldFlags;
use rapier3d::parry::utils::Array2;
use rapier3d::prelude::*;
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

const MAX_SURFACES: usize = 64;
const MAX_TRIANGLES: usize = 131_072;
const MAX_CELLS: usize = 256;
const MAX_APRON: usize = 8;
const REACH: f64 = 1000.;
const MAX_QUERY_TRIANGLES: usize = 1024;
const QUERY_LIMIT: f64 = 10_000.;
/// The flat ground of a world without terrain: a slab whose top is at zero.
pub const FLAT_GROUND: V = [12., 0.25, 12.];

/// A triangle, by its corners.
pub type Face = [V; 3];
/// The surfaces of a document by name, each with its triangles in its own frame.
pub type Surfaces<'a> = BTreeMap<&'a str, (&'a Surface, Vec<Face>)>;

/// Corners and, three by three, their numbers.
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mesh {
    vertices: Vec<f64>,
    triangles: Vec<usize>,
}
/// One that a birth brings with it has no name of its own.
#[derive(Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Surface {
    Mesh {
        #[serde(default)]
        id: String,
        vertices: Vec<f64>,
        triangles: Vec<usize>,
    },
    Heights {
        #[serde(default)]
        id: String,
        heights: Vec<f64>,
        cells: [usize; 2],
        size: [f64; 2],
        /// For so many more cells on every side `heights` go on: the first of
        /// its neighbours, for a field that is one tile of a ground.
        #[serde(default)]
        apron: usize,
    },
}

fn corners(vertices: &[f64]) -> Vec<V> {
    vertices.as_chunks::<3>().0.to_vec()
}
/// In the precision of the physics.
fn single(v: V) -> V {
    v.map(|v| f64::from(v as f32))
}
fn flat([a, b, c]: Face) -> bool {
    let (u, w) = (minus(b, a), minus(c, a));
    let area = size(cross(u, w));
    !matches!(
        area.partial_cmp(&(1e-6 * (size(u) * size(w)).max(1e-6))),
        Some(std::cmp::Ordering::Greater)
    )
}
fn listed(vertices: &[f64], triangles: &[usize], most: usize) -> bool {
    vertices.len() >= 9
        && vertices.len().is_multiple_of(3)
        && within(vertices.iter().copied(), -REACH, REACH)
        && !triangles.is_empty()
        && triangles.len().is_multiple_of(3)
        && triangles.len() <= 3 * most
        && triangles.iter().all(|&i| i < vertices.len() / 3)
}

pub fn read(surfaces: &[Surface]) -> Result<Surfaces<'_>, Error> {
    if surfaces.len() > MAX_SURFACES {
        return Err(invalid("Native surface limit exceeded (64)"));
    }
    let mut known = BTreeMap::new();
    for surface in surfaces {
        let (Surface::Mesh { id, .. } | Surface::Heights { id, .. }) = surface;
        let faces = surface.faces()?;
        if !valid_id(id) || known.insert(id.as_str(), (surface, faces)).is_some() {
            return Err(invalid(format!(
                "Invalid native surface {id}: it needs an identifier of its own"
            )));
        }
    }
    Ok(known)
}
fn sheet(corners: &[V], triangles: &[usize]) -> Vec<Face> {
    triangles
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| t.map(|i| single(corners[i])))
        .collect()
}
/// The triangles of a sheet that was put somewhere.
pub fn laid(faces: &[Face], position: V, rotation: [f64; 4]) -> Vec<Face> {
    faces
        .iter()
        .map(|face| face.map(|corner| plus(position, turned(rotation, corner))))
        .collect()
}
/// A sheet whose inner edges catch nothing, in the contacts (the first flag) nor
/// in Rapier's own sweep of fast bodies (the second).
fn collider(vertices: Vec<Vector>, triangles: Vec<[u32; 3]>) -> Result<ColliderBuilder, Error> {
    let flags = TriMeshFlags::FIX_INTERNAL_EDGES | TriMeshFlags::ORIENTED;
    ColliderBuilder::trimesh_with_flags(vertices, triangles, flags)
        .map_err(|e| invalid(format!("Could not construct native surface: {e}")))
}
fn listed_collider(vertices: &[f64], triangles: &[usize]) -> Result<ColliderBuilder, Error> {
    collider(
        corners(vertices).into_iter().map(vec3).collect(),
        triangles
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| t.map(|i| i as u32))
            .collect(),
    )
}
impl Surface {
    /// Its triangles in its own frame; an error for one that is refused.
    pub fn faces(&self) -> Result<Vec<Face>, Error> {
        let (Self::Mesh { id, .. } | Self::Heights { id, .. }) = self;
        let bad = |why: &str| invalid(format!("Invalid native surface {id}: {why}"));
        match self {
            Self::Mesh {
                vertices,
                triangles,
                ..
            } => {
                if !listed(vertices, triangles, MAX_TRIANGLES) {
                    return Err(bad("expected triangles by the numbers of their vertices"));
                }
                let faces = sheet(&corners(vertices), triangles);
                if faces.iter().copied().any(flat) {
                    return Err(bad("a triangle has no area"));
                }
                Ok(faces)
            }
            Self::Heights {
                heights,
                cells: [nx, nz],
                size: [x, z],
                apron,
                ..
            } => {
                let (nx, nz, apron) = (*nx, *nz, *apron);
                if !(1..=MAX_CELLS).contains(&nx)
                    || !(1..=MAX_CELLS).contains(&nz)
                    || apron > MAX_APRON
                    || !within([*x, *z], 0.01, 2. * REACH)
                    || heights.len() != (nx + 1 + 2 * apron) * (nz + 1 + 2 * apron)
                    || !within(heights.iter().copied(), -REACH, REACH)
                {
                    return Err(bad("expected heights over a grid of cells"));
                }
                // Each cell is cut from its corner of least x and greatest z.
                let row = nz + 1 + 2 * apron;
                let at = |i: usize, j: usize| {
                    [
                        (i as f64 / nx as f64 - 0.5) * x,
                        f64::from(heights[(i + apron) * row + j + apron] as f32),
                        (j as f64 / nz as f64 - 0.5) * z,
                    ]
                };
                Ok((0..nx)
                    .flat_map(|i| (0..nz).map(move |j| (i, j)))
                    .flat_map(|(i, j)| {
                        [
                            [at(i, j), at(i, j + 1), at(i + 1, j)],
                            [at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)],
                        ]
                    })
                    .collect())
            }
        }
    }
    /// For how many cells on every side its collider goes on past it.
    pub fn apron(&self) -> usize {
        match self {
            Self::Mesh { .. } => 0,
            Self::Heights { apron, .. } => *apron,
        }
    }
    pub fn collider(&self) -> Result<ColliderBuilder, Error> {
        match self {
            Self::Mesh {
                vertices,
                triangles,
                ..
            } => listed_collider(vertices, triangles),
            Self::Heights {
                heights,
                cells: [nx, nz],
                size: [x, z],
                apron,
                ..
            } => {
                let [columns, rows] = [nx, nz].map(|n| n + 2 * apron);
                Ok(ColliderBuilder::heightfield_with_flags(
                    Array2::new(
                        rows + 1,
                        columns + 1,
                        heights.iter().map(|&height| height as f32).collect(),
                    ),
                    vec3([
                        x * columns as f64 / *nx as f64,
                        1.,
                        z * rows as f64 / *nz as f64,
                    ]),
                    HeightFieldFlags::FIX_INTERNAL_EDGES,
                ))
            }
        }
    }
}
impl Mesh {
    pub fn terrain(&self) -> Result<(ColliderBuilder, Vec<Face>), Error> {
        if self.vertices.len() > 196_608 || !listed(&self.vertices, &self.triangles, MAX_TRIANGLES)
        {
            return Err(invalid("Invalid native terrain mesh"));
        }
        Ok((
            listed_collider(&self.vertices, &self.triangles)?,
            sheet(&corners(&self.vertices), &self.triangles),
        ))
    }
    /// A closed surface as a volume: every edge has a triangle on either side,
    /// facing the same way round.
    pub fn volume(&self) -> Option<Vec<Face>> {
        let Self {
            vertices,
            triangles,
        } = self;
        let mut sides = BTreeSet::new();
        let read = vertices.len() >= 12
            && vertices.len().is_multiple_of(3)
            && vertices.len() <= 3 * MAX_QUERY_TRIANGLES
            && within(vertices.iter().copied(), -QUERY_LIMIT, QUERY_LIMIT)
            && triangles.len() >= 12
            && triangles.len().is_multiple_of(3)
            && triangles.len() <= 3 * MAX_QUERY_TRIANGLES
            && triangles.iter().all(|&i| i < vertices.len() / 3)
            && triangles.as_chunks::<3>().0.iter().all(|t| {
                (0..3).all(|k| {
                    let side = (t[k], t[(k + 1) % 3]);
                    side.0 != side.1 && sides.insert(side)
                })
            })
            && sides.iter().all(|&(a, b)| sides.contains(&(b, a)));
        read.then(|| {
            let corners = corners(vertices);
            triangles
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| t.map(|i| corners[i]))
                .collect()
        })
    }
}
/// Whether a closed surface winds around a point, from the solid angle of each triangle.
pub fn holds(faces: &[Face], p: V) -> bool {
    let sum: f64 = faces
        .iter()
        .map(|face| {
            let [a, b, c] = face.map(|corner| minus(corner, p));
            let [x, y, z] = [a, b, c].map(size);
            2. * dot(a, cross(b, c))
                .atan2(x * y * z + dot(a, b) * z + dot(b, c) * x + dot(c, a) * y)
        })
        .sum();
    (sum / (4. * std::f64::consts::PI)).round() != 0.
}

/// The corners of each face of a box, counter-clockwise from outside.
const BOX_FACES: [[usize; 4]; 6] = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
];
/// How far from the edges of a face its inner rectangle stays, at most.
const RIM: f64 = 0.1;
fn box_corners([x, y, z]: V) -> [V; 8] {
    std::array::from_fn(|i| {
        [
            if i & 1 == 0 { -x } else { x },
            if i & 2 == 0 { -y } else { y },
            if i & 4 == 0 { -z } else { z },
        ]
    })
}
/// A box as triangles whose shared edges do not catch what slides over them,
/// corner for corner and face for face as the web world builds it
/// (`staticBox` in `web/src/physics.js`): a rectangle inside each face, all of
/// whose neighbours are in the plane of the face.
pub fn mesh_box(half: V) -> Result<ColliderBuilder, Error> {
    let inner = half.map(|v| v - RIM.min(v / 4.));
    let corners = box_corners(half);
    let mut vertices = corners.to_vec();
    let mut triangles = Vec::with_capacity(60);
    for (at, face) in BOX_FACES.iter().enumerate() {
        let (across, from) = (at / 2, vertices.len() as u32);
        vertices.extend(face.map(|i| -> V {
            std::array::from_fn(|k| {
                let v = corners[i][k];
                if k == across {
                    v
                } else {
                    v.signum() * inner[k]
                }
            })
        }));
        triangles.extend([[from, from + 1, from + 2], [from, from + 2, from + 3]]);
        for k in 0..4 {
            let next = (k + 1) % 4;
            let [this, that] = [k, next].map(|k| from + k as u32);
            triangles.push([face[k] as u32, face[next] as u32, that]);
            triangles.push([face[k] as u32, that, this]);
        }
    }
    collider(vertices.into_iter().map(vec3).collect(), triangles)
}
/// The flat ground as what it is for a query: a surface.
pub fn slab() -> Vec<Face> {
    let corners = box_corners(FLAT_GROUND).map(|[x, y, z]| [x, y - FLAT_GROUND[1], z]);
    BOX_FACES
        .iter()
        .flat_map(|&[a, b, c, d]| [[a, b, c], [a, c, d]])
        .map(|face| face.map(|i| corners[i]))
        .collect()
}
