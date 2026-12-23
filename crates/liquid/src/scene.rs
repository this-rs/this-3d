//! The simulated film handed to the renderers, and the optics of a film of that
//! thickness in closed form: the twin of `web/presentation/film-scene.js`.
//!
//! The volume is closed: the simulated thickness on top, the plane underneath,
//! walls where the film ends. The tracer (`this-3d-optics`) then crosses the
//! film along its true thickness.

use crate::math::power;
use std::f64::consts::{FRAC_PI_2, PI};
use std::fmt::Display;
use this_3d_json::Value;
use this_3d_lattice::read::{Error, count, finite, list, object, text};

fn fail(message: impl Display) -> Error {
    Error(format!("film scene: {message}"))
}
fn refuse<T>(message: impl Display) -> Result<T, Error> {
    Err(fail(message))
}

/// The thickness of a film, `i + nx * j`, and when it was that.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Field<'a> {
    pub nx: usize,
    pub ny: usize,
    pub dx: f64,
    pub dy: f64,
    pub thickness: &'a [f64],
    pub tick: Option<u32>,
}
/// A closed triangle mesh in the frame of the plane: x along it, y the thickness, z across.
#[derive(Clone, Debug, PartialEq)]
pub struct Volume {
    pub tick: Option<u32>,
    pub quads: usize,
    pub positions: Vec<f64>,
    /// The way each point looks. Empty when it was not asked for: the points are then shared by the faces that meet there.
    pub normals: Vec<f64>,
    pub indices: Vec<usize>,
}

struct Builder<'a> {
    field: Field<'a>,
    positions: Vec<f64>,
    top: Vec<Option<usize>>,
}
impl Builder<'_> {
    /// The upper of the two points of a cell; the lower one follows it. `split`: two of its own.
    fn vertex(&mut self, cell: usize, split: bool) -> usize {
        if let (false, Some(own)) = (split, self.top[cell]) {
            return own;
        }
        let Field { nx, dx, dy, .. } = self.field;
        let x = ((cell % nx) as f64 + 0.5) * dx;
        let z = ((cell / nx) as f64 + 0.5) * dy;
        let index = self.positions.len() / 3;
        let high = self.field.thickness[cell];
        self.positions.extend([x, high, z, x, 0., z]);
        if !split {
            self.top[cell] = Some(index);
        }
        index
    }
}
/// What a point of the top rises by to the next one and from the last one: along x, then along z.
type Rises = [Option<f64>; 4];
fn mean(p: Option<f64>, q: Option<f64>) -> f64 {
    match (p, q) {
        (Some(p), Some(q)) => 0.5 * (p + q),
        (one, other) => one.or(other).expect("a point of the top has neighbours"),
    }
}
/// The way each point looks. On top, across the slope of the surface there: from the neighbours on both sides, or the one
/// there is where the film ends. Underneath, straight down. The points of a wall are its own, added to the mesh.
fn ways(
    positions: &mut Vec<f64>,
    indices: &mut [usize],
    faces: &[(usize, [f64; 3])],
    dx: f64,
    dy: f64,
) -> Vec<f64> {
    let count = positions.len() / 3;
    let mut normals: Vec<f64> = (0..count)
        .flat_map(|k| if k % 2 == 1 { [0., -1., 0.] } else { [0.; 3] })
        .collect();
    let mut rises: Vec<Option<Rises>> = vec![None; count];
    let mut rise = |from: usize, to: usize, axis: usize, step: f64| {
        let slope = (positions[3 * to + 1] - positions[3 * from + 1]) / step;
        for (point, side) in [(from, 0), (to, 1)] {
            rises[point].get_or_insert_default()[2 * axis + side] = Some(slope);
        }
    };
    for &(start, [_, y, _]) in faces {
        if y != 0. {
            let [a, c, b] = [0, 1, 2].map(|k| indices[start + k]);
            let d = indices[start + 5];
            rise(a, b, 0, dx);
            rise(c, d, 0, dx);
            rise(a, c, 1, dy);
            rise(b, d, 1, dy);
        }
    }
    for &(start, looks) in faces.iter().filter(|(_, way)| way[1] == 0.) {
        let mut own: Vec<(usize, usize)> = Vec::with_capacity(4);
        for index in &mut indices[start..start + 6] {
            let shared = *index;
            *index = if let Some(&(_, mine)) = own.iter().find(|(old, _)| *old == shared) {
                mine
            } else {
                let mine = positions.len() / 3;
                positions.extend_from_within(3 * shared..3 * shared + 3);
                normals.extend(looks);
                own.push((shared, mine));
                mine
            };
        }
    }
    for (point, rises) in rises.into_iter().enumerate() {
        let Some([next, last, far, near]) = rises else {
            continue;
        };
        let (x, z) = (0. - mean(next, last), 0. - mean(far, near));
        let length = (x * x + 1. + z * z).sqrt();
        normals[3 * point..3 * point + 3].copy_from_slice(&[x / length, 1. / length, z / length]);
    }
    normals
}

/// The film as a volume: a quad of four neighbouring cells is part of it when all four hold at least `wet` metres.
/// Nothing when none does. With `normals`, it comes with the way each face looks, and a wall has points of its own: light
/// is then bent by the slope of the surface, up to where the film ends.
///
/// # Errors
///
/// When the field is not one.
pub fn film_volume(field: Field<'_>, wet: f64, normals: bool) -> Result<Option<Volume>, Error> {
    if !finite(wet, 1e-12, 1.) {
        return refuse("wet must be 1e-12 to 1 m");
    }
    let Field {
        nx,
        ny,
        dx,
        dy,
        thickness,
        tick,
    } = field;
    let sizes = 2..=512;
    if !sizes.contains(&nx)
        || !sizes.contains(&ny)
        || !finite(dx, 1e-9, 1e6)
        || !finite(dy, 1e-9, 1e6)
    {
        return refuse("a film volume needs at least 2 × 2 cells");
    }
    if thickness.len() != nx * ny {
        return refuse("one thickness per cell");
    }
    if let Some(c) = thickness.iter().position(|&h| !finite(h, 0., 1e3)) {
        return refuse(format!("invalid thickness in cell {c}"));
    }
    let is_wet = |i: isize, j: isize| {
        if i < 0 || j < 0 || i >= nx as isize - 1 || j >= ny as isize - 1 {
            return false;
        }
        let c = j as usize * nx + i as usize;
        [c, c + 1, c + nx, c + nx + 1]
            .iter()
            .all(|&c| thickness[c] >= wet)
    };
    let mut made = Builder {
        field,
        positions: Vec::new(),
        top: vec![None; nx * ny],
    };
    let mut indices = Vec::new();
    // Of each face, where its triangles start and the way it looks. The top looks its own way.
    let mut faces: Vec<(usize, [f64; 3])> = Vec::new();
    let mut quads = 0;
    for j in 0..ny - 1 {
        for i in 0..nx - 1 {
            let (x, y) = (i as isize, j as isize);
            if !is_wet(x, y) {
                continue;
            }
            quads += 1;
            let (north, south) = (is_wet(x, y - 1), is_wet(x, y + 1));
            let (west, east) = (is_wet(x - 1, y), is_wet(x + 1, y));
            // Two wet quads that meet at a corner alone share its place, not its points.
            let a = made.vertex(j * nx + i, !north && !west && is_wet(x - 1, y - 1));
            let b = made.vertex(j * nx + i + 1, !north && !east && is_wet(x + 1, y - 1));
            let c = made.vertex((j + 1) * nx + i, false);
            let d = made.vertex((j + 1) * nx + i + 1, false);
            // The top, counter-clockwise seen from +y; the bottom the other way.
            faces.push((indices.len(), [0., 1., 0.]));
            indices.extend([a, c, b, b, c, d, a + 1, b + 1, c + 1, b + 1, d + 1, c + 1]);
            // A wall on every side where the film ends, facing out.
            if !north {
                faces.push((indices.len(), [0., 0., -1.]));
                indices.extend([a, b, b + 1, a, b + 1, a + 1]);
            }
            if !south {
                faces.push((indices.len(), [0., 0., 1.]));
                indices.extend([c, d + 1, d, c, c + 1, d + 1]);
            }
            if !west {
                faces.push((indices.len(), [-1., 0., 0.]));
                indices.extend([a, c + 1, c, a, a + 1, c + 1]);
            }
            if !east {
                faces.push((indices.len(), [1., 0., 0.]));
                indices.extend([b, d, d + 1, b, d + 1, b + 1]);
            }
        }
    }
    let mut positions = made.positions;
    let normals = if normals {
        ways(&mut positions, &mut indices, &faces, dx, dy)
    } else {
        Vec::new()
    };
    Ok((quads > 0).then_some(Volume {
        tick,
        quads,
        positions,
        normals,
        indices,
    }))
}

/// What the liquid does to light, as a material of a SceneV2 document. `thickness` is for a renderer that takes one for the
/// whole mesh; one that follows rays goes by the true chord.
#[derive(Clone, Debug, PartialEq)]
pub struct Liquid {
    pub id: String,
    pub ior: f64,
    pub base_color: [f64; 3],
    /// What is left of each channel after `attenuation_distance` metres.
    pub attenuation_color: [f64; 3],
    pub attenuation_distance: f64,
    pub thickness: f64,
}
impl Default for Liquid {
    fn default() -> Self {
        Liquid {
            id: "film-liquid".to_owned(),
            ior: 1.333,
            base_color: [1.; 3],
            attenuation_color: [1.; 3],
            attenuation_distance: 1.,
            thickness: 1e-3,
        }
    }
}
impl Liquid {
    /// The material, as the web package writes it.
    ///
    /// # Errors
    ///
    /// When a number of it is out of its bounds.
    pub fn material(&self) -> Result<Value, Error> {
        let colour = |channels: &[f64; 3]| channels.iter().all(|&v| finite(v, 1e-6, 1.));
        if self.id.is_empty()
            || !finite(self.ior, 1., 2.333)
            || !colour(&self.base_color)
            || !colour(&self.attenuation_color)
            || !finite(self.attenuation_distance, 1e-6, 1e6)
            || !finite(self.thickness, 1e-9, 100.)
        {
            return refuse("invalid material");
        }
        Ok(object(vec![
            ("id", text(&self.id)),
            ("baseColor", list(self.base_color)),
            ("metallic", Value::Number(0.)),
            ("roughness", Value::Number(0.)),
            ("transmission", Value::Number(1.)),
            ("ior", Value::Number(self.ior)),
            ("thickness", Value::Number(self.thickness)),
            ("attenuationColor", list(self.attenuation_color)),
            (
                "attenuationDistance",
                Value::Number(self.attenuation_distance),
            ),
        ]))
    }
}

impl Volume {
    /// A node of a SceneV2 document: the film on a plane tilted by `slope` radians, +x downhill, its corner at `position`.
    ///
    /// # Errors
    ///
    /// When it is told to be nowhere.
    pub fn node(
        &self,
        id: &str,
        slope: f64,
        position: [f64; 3],
        material: Option<&str>,
    ) -> Result<Value, Error> {
        if id.is_empty()
            || !finite(slope, -FRAC_PI_2, FRAC_PI_2)
            || !position.iter().all(|&v| finite(v, -1e6, 1e6))
            || material.is_some_and(str::is_empty)
        {
            return refuse("invalid node options");
        }
        let mut mesh = vec![("positions", list(self.positions.iter().copied()))];
        if !self.normals.is_empty() {
            mesh.push(("normals", list(self.normals.iter().copied())));
        }
        let indices = self.indices.iter().map(|&i| count(i)).collect();
        mesh.push(("indices", Value::List(indices)));
        let mut node = vec![
            ("id", text(id)),
            ("position", list(position)),
            ("rotation", list([0., 0., -slope * 180. / PI])),
            ("mesh", object(mesh)),
        ];
        if let Some(material) = material {
            node.push(("material", text(material)));
        }
        Ok(object(node))
    }
}

/// The cosine of the refracted angle, by Snell's law; nothing beyond the critical angle.
///
/// # Errors
///
/// When the incidence or an index is out of its bounds.
pub fn refracted_cosine(incidence: f64, from: f64, to: f64) -> Result<Option<f64>, Error> {
    if !finite(incidence, 0., 1.) || !finite(from, 1., 10.) || !finite(to, 1., 10.) {
        return refuse("invalid incidence or index");
    }
    let ratio = from / to;
    let squared = 1. - ratio * ratio * (1. - incidence * incidence);
    Ok((squared > 0.).then(|| squared.sqrt()))
}
/// What a smooth interface sends back of light that is not polarised, by Fresnel; all of it beyond the critical angle.
///
/// # Errors
///
/// As [`refracted_cosine`].
pub fn fresnel_reflectance(incidence: f64, from: f64, to: f64) -> Result<f64, Error> {
    let Some(refracted) = refracted_cosine(incidence, from, to)? else {
        return Ok(1.);
    };
    let s = (from * incidence - to * refracted) / (from * incidence + to * refracted);
    let p = (to * incidence - from * refracted) / (to * incidence + from * refracted);
    Ok(0.5 * (s * s + p * p))
}
/// What a flat film between air and air does with light, channel by channel, all internal reflections summed.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Transmission {
    pub reflectance: f64,
    pub cos_refracted: f64,
    /// Metres that the light goes in the film.
    pub chord: f64,
    pub crossing: [f64; 3],
    pub transmitted: [f64; 3],
    pub reflected: [f64; 3],
}
/// Of a film `thickness` metres thick, lit at an angle of which `incidence` is the cosine.
///
/// # Errors
///
/// When a number is out of its bounds.
pub fn film_transmission(
    thickness: f64,
    incidence: f64,
    ior: f64,
    attenuation_color: [f64; 3],
    attenuation_distance: f64,
) -> Result<Transmission, Error> {
    if !finite(thickness, 0., 1e3)
        || !finite(incidence, 1e-6, 1.)
        || !finite(ior, 1., 10.)
        || !attenuation_color.iter().all(|&v| finite(v, 1e-12, 1.))
        || !finite(attenuation_distance, 1e-9, 1e9)
    {
        return refuse("invalid film");
    }
    let refracted = refracted_cosine(incidence, 1., ior)?.expect("air is the thinner of the two");
    let r = fresnel_reflectance(incidence, 1., ior)?;
    let chord = thickness / refracted;
    // What one crossing leaves, then the series: T = (1 − R)² a / (1 − R² a²), and what comes back up besides R.
    let crossing = attenuation_color.map(|v| power(v, chord / attenuation_distance));
    let through = (1. - r) * (1. - r);
    Ok(Transmission {
        reflectance: r,
        cos_refracted: refracted,
        chord,
        crossing,
        transmitted: crossing.map(|a| through * a / (1. - r * r * a * a)),
        reflected: crossing.map(|a| r + r * through * a * a / (1. - r * r * a * a)),
    })
}
