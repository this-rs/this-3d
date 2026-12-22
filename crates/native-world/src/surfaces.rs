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
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Surface {
    Mesh {
        id: String,
        vertices: Vec<f64>,
        triangles: Vec<usize>,
    },
    Heights {
        id: String,
        heights: Vec<f64>,
        cells: [usize; 2],
        size: [f64; 2],
    },
}
impl Surface {
    fn id(&self) -> &str {
        match self {
            Self::Mesh { id, .. } | Self::Heights { id, .. } => id,
        }
    }
}

fn corners(vertices: &[f64]) -> Vec<V> {
    vertices
        .chunks_exact(3)
        .map(|v| [v[0], v[1], v[2]])
        .collect()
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
        let id = surface.id();
        let bad = |why: &str| invalid(format!("Invalid native surface {id}: {why}"));
        let faces = match surface {
            Surface::Mesh {
                vertices,
                triangles,
                ..
            } => {
                if !listed(vertices, triangles, MAX_TRIANGLES) {
                    return Err(bad("expected triangles by the numbers of their vertices"));
                }
                sheet(&corners(vertices), triangles)
            }
            Surface::Heights {
                heights,
                cells: [nx, nz],
                size: [x, z],
                ..
            } => {
                let (nx, nz) = (*nx, *nz);
                if !(1..=MAX_CELLS).contains(&nx)
                    || !(1..=MAX_CELLS).contains(&nz)
                    || !within([*x, *z], 0.01, 2. * REACH)
                    || heights.len() != (nx + 1) * (nz + 1)
                    || !within(heights.iter().copied(), -REACH, REACH)
                {
                    return Err(bad("expected heights over a grid of cells"));
                }
                // Each cell is cut from its corner of least x and greatest z.
                let at = |i: usize, j: usize| {
                    [
                        (i as f64 / nx as f64 - 0.5) * x,
                        f64::from(heights[i * (nz + 1) + j] as f32),
                        (j as f64 / nz as f64 - 0.5) * z,
                    ]
                };
                (0..nx)
                    .flat_map(|i| (0..nz).map(move |j| (i, j)))
                    .flat_map(|(i, j)| {
                        [
                            [at(i, j), at(i, j + 1), at(i + 1, j)],
                            [at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)],
                        ]
                    })
                    .collect()
            }
        };
        if matches!(surface, Surface::Mesh { .. }) && faces.iter().copied().any(flat) {
            return Err(bad("a triangle has no area"));
        }
        if !valid_id(id) || known.insert(id, (surface, faces)).is_some() {
            return Err(bad("it needs an identifier of its own"));
        }
    }
    Ok(known)
}
fn sheet(corners: &[V], triangles: &[usize]) -> Vec<Face> {
    triangles
        .chunks_exact(3)
        .map(|t| [t[0], t[1], t[2]].map(|i| single(corners[i])))
        .collect()
}
/// The triangles of a sheet that was put somewhere.
pub fn laid(faces: &[Face], position: V, rotation: [f64; 4]) -> Vec<Face> {
    faces
        .iter()
        .map(|face| face.map(|corner| plus(position, turned(rotation, corner))))
        .collect()
}
fn collider(vertices: &[f64], triangles: &[usize]) -> Result<ColliderBuilder, Error> {
    ColliderBuilder::trimesh_with_flags(
        corners(vertices).into_iter().map(vec3).collect(),
        triangles
            .chunks_exact(3)
            .map(|t| [t[0], t[1], t[2]].map(|i| i as u32))
            .collect(),
        TriMeshFlags::FIX_INTERNAL_EDGES,
    )
    .map_err(|e| invalid(format!("Could not construct native surface: {e}")))
}
impl Surface {
    pub fn collider(&self) -> Result<ColliderBuilder, Error> {
        match self {
            Self::Mesh {
                vertices,
                triangles,
                ..
            } => collider(vertices, triangles),
            Self::Heights {
                heights,
                cells: [nx, nz],
                size: [x, z],
                ..
            } => Ok(ColliderBuilder::heightfield_with_flags(
                Array2::new(
                    nz + 1,
                    nx + 1,
                    heights.iter().map(|&height| height as f32).collect(),
                ),
                vec3([*x, 1., *z]),
                HeightFieldFlags::FIX_INTERNAL_EDGES,
            )),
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
            collider(&self.vertices, &self.triangles)?,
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
            && triangles.chunks_exact(3).all(|t| {
                (0..3).all(|k| {
                    let side = (t[k], t[(k + 1) % 3]);
                    side.0 != side.1 && sides.insert(side)
                })
            })
            && sides.iter().all(|&(a, b)| sides.contains(&(b, a)));
        read.then(|| {
            let corners = corners(vertices);
            triangles
                .chunks_exact(3)
                .map(|t| [t[0], t[1], t[2]].map(|i| corners[i]))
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

const BOX_FACES: [[usize; 3]; 12] = [
    [0, 4, 6],
    [0, 6, 2],
    [1, 3, 7],
    [1, 7, 5],
    [0, 1, 5],
    [0, 5, 4],
    [2, 6, 7],
    [2, 7, 3],
    [0, 2, 3],
    [0, 3, 1],
    [4, 5, 7],
    [4, 7, 6],
];
fn box_corners([x, y, z]: V) -> [V; 8] {
    std::array::from_fn(|i| {
        [
            if i & 1 == 0 { -x } else { x },
            if i & 2 == 0 { -y } else { y },
            if i & 4 == 0 { -z } else { z },
        ]
    })
}
/// A box as twelve triangles whose shared edges do not catch what slides over
/// them, corner for corner and face for face as the web world builds it.
pub fn mesh_box(half: V) -> Result<ColliderBuilder, Error> {
    ColliderBuilder::trimesh_with_flags(
        box_corners(half).map(vec3).to_vec(),
        BOX_FACES.map(|face| face.map(|i| i as u32)).to_vec(),
        TriMeshFlags::FIX_INTERNAL_EDGES,
    )
    .map_err(|e| invalid(format!("Could not construct native ground: {e}")))
}
/// The flat ground as what it is for a query: a surface.
pub fn slab() -> Vec<Face> {
    let corners = box_corners(FLAT_GROUND).map(|[x, y, z]| [x, y - FLAT_GROUND[1], z]);
    BOX_FACES.map(|face| face.map(|i| corners[i])).to_vec()
}
