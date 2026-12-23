//! The light of a sky on what stands under it, from all around: what a
//! surface of each roughness gathers of it.
//!
//! As in the page, whose graphics processor makes the same maps (Three's
//! `PMREMGenerator`): for each way one looks, the sky as the facets of a
//! surface that faces that way would send it back, on the six faces of a cube,
//! at six degrees of roughness, the last of which is the light that falls on a
//! face that scatters it. Here a texel is worked out when a ray first asks for
//! it: rough surfaces ask for few, and none asks for what no one looks at.
use crate::air::Sky;
use glam::{DVec3 as V, Vec3};
use std::f64::consts::PI;
use std::sync::OnceLock;

const LEVELS: usize = 6;
/// Texels along a face of the sky as it is first looked at.
const SOURCE: usize = 256;
/// Facets that a smooth level looks through at each texel.
const FACETS: u32 = 256;
/// The levels that look at all of the sky instead, and at which of its halvings.
const ROUGH: usize = 3;
const WHOLE: usize = 4;

pub(crate) struct Around {
    sky: Sky,
    /// Made when a surface first asks for them.
    maps: OnceLock<Maps>,
}
struct Maps {
    /// The sky, the same at half the size, at half of that, and so on.
    source: Vec<Cube>,
    pieces: Vec<Piece>,
    levels: Vec<Level>,
}
/// What a level is made of: its roughness, or the facets that it has.
struct Level {
    side: usize,
    a2: f64,
    facets: Vec<Facet>,
    texels: Vec<OnceLock<Vec3>>,
}
impl Maps {
    fn new(sky: &Sky) -> Self {
        let mut source = vec![Cube::new(SOURCE, |d| sky.even(d))];
        while source.last().is_some_and(|cube| cube.side > 1) {
            source.push(source[source.len() - 1].halved());
        }
        let level = |k: usize| {
            let roughness = 1. - (1. - k as f64 / (LEVELS - 1) as f64).sqrt();
            let side = SOURCE >> k;
            Level {
                side,
                a2: roughness.powi(4),
                facets: if k < ROUGH {
                    facets(roughness)
                } else {
                    Vec::new()
                },
                texels: vec![OnceLock::new(); 6 * side * side],
            }
        };
        Self {
            pieces: source[WHOLE].pieces(),
            source,
            levels: (1..LEVELS).map(level).collect(),
        }
    }
    fn level(&self, k: usize, way: V) -> V {
        let level = &self.levels[k - 1];
        between(level.side, way, |at| {
            let made = || {
                let n = middle(level.side, at).normalize();
                let light = if level.facets.is_empty() {
                    gathered(&self.pieces, n, level.a2)
                } else {
                    through(&self.source, n, &level.facets)
                };
                light.as_vec3()
            };
            *level.texels[at].get_or_init(made)
        })
    }
}
impl Around {
    pub fn new(sky: Sky) -> Self {
        Self {
            sky,
            maps: OnceLock::new(),
        }
    }
    pub fn is(&self, sky: &Sky) -> bool {
        self.sky == *sky
    }
    fn level(&self, k: usize, way: V) -> V {
        let maps = self.maps.get_or_init(|| Maps::new(&self.sky));
        maps.level(k, way)
    }
    /// What comes from that way to facets of that roughness.
    pub fn light(&self, way: V, roughness: f64) -> V {
        let last = (LEVELS - 1) as f64;
        let r = roughness.clamp(0., 1.);
        let place = (last * r * (2. - r)).min(last);
        let k = (place as usize).min(LEVELS - 2);
        let near = if k == 0 {
            self.sky.even(way)
        } else {
            self.level(k, way)
        };
        near.lerp(self.level(k + 1, way), place - k as f64)
    }
    /// What falls on a face that looks that way, over pi.
    pub fn even(&self, normal: V) -> V {
        self.level(LEVELS - 1, normal)
    }
}

/// A way that the facets of a surface seen from straight above send light from, how much of it, and how large a part of the
/// sky is seen that way: how many times halved the sky is that has texels of that size.
struct Facet {
    way: V,
    weight: f64,
    step: f64,
}
fn facets(roughness: f64) -> Vec<Facet> {
    let a2 = roughness.powi(4);
    let wide = (SOURCE as f64).log2() + 0.5 * (6. / (f64::from(FACETS) * a2)).log2() + 0.5;
    let facet = |k: u32| {
        let u = f64::from(k) / f64::from(FACETS);
        let share = 1. / (1. - u + a2 * u);
        let cos = (1. - u - a2 * u) * share;
        let sin = 2. * roughness.powi(2) * (u * (1. - u)).sqrt() * share;
        let turn = 2. * PI * f64::from(k.reverse_bits()) / 4_294_967_296.;
        (cos > 0.).then(|| Facet {
            way: V::new(sin * turn.cos(), sin * turn.sin(), cos),
            weight: cos,
            step: ((a2 * share).log2() + wide).max(0.),
        })
    };
    (0..FACETS).filter_map(facet).collect()
}
fn through(source: &[Cube], n: V, facets: &[Facet]) -> V {
    // The way that they are turned to is that of the page.
    let up = if n.z.abs() < 0.999 { V::Z } else { V::X };
    let across = up.cross(n).normalize();
    let along = n.cross(across);
    let (mut sum, mut whole) = (V::ZERO, 0.);
    for f in facets {
        let way = across * f.way.x + along * f.way.y + n * f.way.z;
        let k = (f.step as usize).min(source.len() - 2);
        let light = if f.step == 0. {
            source[0].at(way)
        } else {
            source[k]
                .at(way)
                .lerp(source[k + 1].at(way), f.step - k as f64)
        };
        sum += light * f.weight;
        whole += f.weight;
    }
    sum / whole
}
/// A piece of the sky: the way to it, how much of the sky it is, and its light.
struct Piece {
    way: V,
    size: f64,
    light: V,
}
fn gathered(pieces: &[Piece], n: V, a2: f64) -> V {
    let (mut sum, mut whole) = (V::ZERO, 0.);
    for piece in pieces {
        let cos = n.dot(piece.way);
        if cos > 0. {
            let weight = cos * piece.size / (1. + a2 + (a2 - 1.) * cos).powi(2);
            sum += piece.light * weight;
            whole += weight;
        }
    }
    sum / whole
}

/// Light by the way it comes from, on the faces of a cube.
struct Cube {
    side: usize,
    texels: Vec<Vec3>,
}
impl Cube {
    fn new(side: usize, light: impl Fn(V) -> V) -> Self {
        let texels = (0..6 * side * side).map(|at| light(middle(side, at).normalize()).as_vec3());
        Self {
            side,
            texels: texels.collect(),
        }
    }
    /// The mean of each four texels.
    fn halved(&self) -> Self {
        let side = self.side / 2;
        let texels = (0..6 * side * side).map(|at| {
            let (face, k) = (at / (side * side), at % (side * side));
            let first = (face * self.side + 2 * (k / side)) * self.side + 2 * (k % side);
            let row = |at: usize| self.texels[at] + self.texels[at + 1];
            (row(first) + row(first + self.side)) * 0.25
        });
        Self {
            side,
            texels: texels.collect(),
        }
    }
    fn pieces(&self) -> Vec<Piece> {
        let piece = |(at, light): (usize, &Vec3)| {
            let through = middle(self.side, at);
            let near = through.length_recip();
            Piece {
                way: through * near,
                size: near.powi(3),
                light: light.as_dvec3(),
            }
        };
        self.texels.iter().enumerate().map(piece).collect()
    }
    fn at(&self, d: V) -> V {
        between(self.side, d, |at| self.texels[at])
    }
}
/// The way through the middle of a texel, as long as the cube is far there.
fn middle(side: usize, at: usize) -> V {
    let (face, k) = (at / (side * side), at % (side * side));
    let place = |k: usize| 2. * (k as f64 + 0.5) / side as f64 - 1.;
    way(face, place(k % side), place(k / side))
}
/// Between the four texels around a way, those of the next face where it is near an edge.
fn between(side: usize, d: V, texel: impl Fn(usize) -> Vec3) -> V {
    let (face, u, v) = place(d);
    let half = 0.5 * side as f64;
    let (x, y) = ((u + 1.) * half - 0.5, (v + 1.) * half - 0.5);
    let (i, j) = (x.floor(), y.floor());
    let last = side as f64 - 1.;
    let [a, b, c, e] = if i >= 0. && j >= 0. && i < last && j < last {
        let first = (face * side + j as usize) * side + i as usize;
        [first, first + 1, first + side, first + side + 1].map(texel)
    } else {
        [(0., 0.), (1., 0.), (0., 1.), (1., 1.)].map(|(di, dj)| {
            let beyond = |k: f64| (k + 0.5) / half - 1.;
            let (face, u, v) =
                if (0. ..=last).contains(&(i + di)) && (0. ..=last).contains(&(j + dj)) {
                    (face, beyond(i + di), beyond(j + dj))
                } else {
                    place(way(face, beyond(i + di), beyond(j + dj)))
                };
            let inside = |v: f64| ((v + 1.) * half - 0.5).round().clamp(0., last) as usize;
            texel((face * side + inside(v)) * side + inside(u))
        })
    };
    let (s, t) = ((x - i) as f32, (y - j) as f32);
    a.lerp(b, s).lerp(c.lerp(e, s), t).as_dvec3()
}
/// The way through a place of a face, from the middle of the cube: +x, -x, +y, -y, +z, -z.
fn way(face: usize, u: f64, v: f64) -> V {
    let side = if face.is_multiple_of(2) { 1. } else { -1. };
    match face / 2 {
        0 => V::new(side, u, v),
        1 => V::new(u, side, v),
        _ => V::new(u, v, side),
    }
}
fn place(d: V) -> (usize, f64, f64) {
    let a = d.abs();
    let (axis, u, v, far) = if a.x >= a.y && a.x >= a.z {
        (0, d.y, d.z, d.x)
    } else if a.y >= a.z {
        (1, d.x, d.z, d.y)
    } else {
        (2, d.x, d.y, d.z)
    };
    (
        2 * axis + usize::from(far < 0.),
        u / far.abs(),
        v / far.abs(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slanted() -> Sky {
        Sky::Gradient {
            zenith: V::new(0.2, 0.5, 1.),
            horizon: V::new(1., 0.9, 0.7),
            ground: V::new(0.1, 0.05, 0.02),
        }
    }

    #[test]
    fn an_even_sky_is_the_same_from_everywhere() {
        let light = V::new(0.3, 0.6, 0.9);
        let around = Around::new(Sky::Plain(light));
        for d in [
            V::X,
            V::NEG_Y,
            V::ONE.normalize(),
            V::new(-1., 0.99, 0.2).normalize(),
        ] {
            for roughness in [0., 0.05, 0.3, 0.7, 1.] {
                assert!((around.light(d, roughness) - light).length() < 1e-6);
            }
            assert!((around.even(d) - light).length() < 1e-6);
        }
    }

    #[test]
    fn a_face_that_scatters_gathers_the_sky_by_the_cosine_of_its_slant() {
        let (sky, around) = (slanted(), Around::new(slanted()));
        let slants = [V::new(1., 1., 0.4), V::new(-0.3, -0.5, 0.8)].map(V::normalize);
        for n in [V::Y, V::NEG_Y, V::X, slants[0], slants[1]] {
            // The sum over the sky, by the midpoint rule.
            let (mut sum, steps) = (V::ZERO, 400);
            for i in 0..steps {
                let y = 2. * (f64::from(i) + 0.5) / f64::from(steps) - 1.;
                let flat = (1. - y * y).sqrt();
                for j in 0..steps {
                    let turn = 2. * PI * (f64::from(j) + 0.5) / f64::from(steps);
                    let d = V::new(flat * turn.cos(), y, flat * turn.sin());
                    sum += sky.even(d) * n.dot(d).max(0.);
                }
            }
            let told = sum * (4. / f64::from(steps * steps));
            let made = around.even(n);
            // Eight texels a side, of a sky in 1,536 pieces, as the page has: a hundredth aside at the poles, where it peaks.
            assert!(
                (made - told).abs().max_element() < 0.01,
                "{n}: {made} for {told}"
            );
        }
    }

    #[test]
    fn a_smooth_surface_shows_the_sky_and_a_rough_one_blurs_it() {
        let (sky, around) = (slanted(), Around::new(slanted()));
        let up = V::new(0.2, 0.6, 0.7).normalize();
        assert_eq!(around.light(up, 0.), sky.even(up));
        // Across the horizon, the rougher, the less of a step.
        let step = |roughness: f64| {
            let at = |y: f64| around.light(V::new(1., y, 0.).normalize(), roughness);
            (at(0.2) - at(-0.2)).length()
        };
        let steps = [0., 0.2, 0.5, 1.].map(step);
        assert!(steps.windows(2).all(|w| w[0] > w[1]), "{steps:?}");
    }
}
