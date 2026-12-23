//! The facets of a rough clear body, and which of them a ray meets.
//!
//! The facets are those of `interface.rs` (GGX, `alpha = roughness²`), taken
//! in the proportion in which the ray sees them. Each splits the light as a
//! smooth face of its own slope would: Fresnel, Snell. What the facets hide
//! from one another on the way out leaves with the rest, so a body that
//! absorbs nothing gives back all the light it is given, however rough.
//!
//! A pixel looks through a small set of facets spread evenly (Sobol), the
//! same set everywhere but moved from one pixel to the next. Nothing here is
//! random: the same scene gives the same image.
use glam::DVec3 as V;
use std::f64::consts::TAU;

/// Smoother than this, a face is followed as a mirror and a clean cut.
pub(crate) const SMOOTHEST: f64 = 0.045;
/// Facets that a pixel looks through, unless it is told otherwise.
pub(crate) const FACETS: u32 = 16;

const DIRECTIONS: [[u32; 32]; 4] = {
    let mut v = [[0; 32]; 4];
    let mut i = 0;
    while i < 32 {
        v[0][i] = 1 << (31 - i);
        v[1][i] = if i == 0 {
            1 << 31
        } else {
            v[1][i - 1] ^ (v[1][i - 1] >> 1)
        };
        v[2][i] = match i {
            0 => 1 << 31,
            1 => 3 << 30,
            _ => v[2][i - 2] ^ (v[2][i - 2] >> 2) ^ v[2][i - 1],
        };
        v[3][i] = match i {
            0 => 1 << 31,
            1 => 3 << 30,
            2 => 1 << 29,
            _ => v[3][i - 3] ^ (v[3][i - 3] >> 3) ^ v[3][i - 2],
        };
        i += 1;
    }
    v
};
/// Point `i` of a set spread evenly in four dimensions, in parts of 2³².
pub(crate) fn even(i: u32) -> [u32; 4] {
    DIRECTIONS.map(|v| {
        (0..32)
            .filter(|bit| i >> bit & 1 == 1)
            .fold(0, |sum, bit| sum ^ v[bit as usize])
    })
}
/// The same number mixed so that neighbours have nothing in common.
fn mixed(mut h: u32) -> u32 {
    h = (h ^ (h >> 16)).wrapping_mul(0x7feb_352d);
    h = (h ^ (h >> 15)).wrapping_mul(0x846c_a68b);
    h ^ (h >> 16)
}

/// Which facets one ray meets on its way.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Way {
    pixel: u32,
    /// The point of the even set that it follows, once a rough face has shared it.
    point: Option<u32>,
    faces: u32,
}
impl From<[u32; 3]> for Way {
    fn from([x, y, sample]: [u32; 3]) -> Self {
        Self {
            pixel: mixed(x ^ mixed(y ^ mixed(sample))),
            point: None,
            faces: 0,
        }
    }
}
impl Way {
    /// The parts of a ray: as many as there are facets when it is whole, itself when it is one of them already.
    pub fn share(self, facets: u32) -> impl ExactSizeIterator<Item = Self> {
        let points = self.point.map_or(0..facets, |own| own..own + 1);
        points.map(move |point| Self {
            point: Some(point),
            ..self
        })
    }
    /// Where the facet of the next rough face is in the set, and the way from there. Two faces are spread together: from
    /// the third on, the light that is left has gone back and forth.
    pub fn draw(self) -> ([f64; 2], Self) {
        let at = even(self.point.unwrap_or(0));
        let first = 2 * (self.faces as usize % 2);
        let place = |k: usize| {
            let moved = mixed(self.pixel ^ mixed(2 * self.faces + k as u32));
            f64::from(at[first + k].wrapping_add(moved)) / 4_294_967_296.
        };
        (
            [place(0), place(1)],
            Self {
                faces: self.faces + 1,
                ..self
            },
        )
    }
}

/// Two directions across `n` (Duff and others, 2017). They swing round where
/// no face of a box or of a level liquid looks, so that the rasteriser, which
/// counts in single precision, takes the same ones.
fn across(n: V) -> (V, V) {
    let sign = if n.z + 0.3 * n.x + 0.17 * n.y < 0. {
        -1.
    } else {
        1.
    };
    let a = -1. / (sign + n.z);
    let b = n.x * n.y * a;
    (
        V::new(1. + sign * n.x * n.x * a, sign * b, -sign * n.x),
        V::new(b, sign + n.y * n.y * a, -n.y),
    )
}

/// Of the facets that a face of normal `n` shows towards `view`, the one at `u` (Dupuy and Benyoub, 2023).
pub(crate) fn facet(n: V, view: V, alpha: f64, u: [f64; 2]) -> V {
    let (x, y) = across(n);
    let seen = V::new(view.dot(x) * alpha, view.dot(y) * alpha, view.dot(n)).normalize();
    let turn = TAU * u[0];
    let up = (1. - u[1]) * (1. + seen.z) - seen.z;
    let across = (1. - up * up).max(0.).sqrt();
    let h = seen + V::new(across * turn.cos(), across * turn.sin(), up);
    (x * (h.x * alpha) + y * (h.y * alpha) + n * h.z.max(0.)).normalize()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_set_is_spread_evenly_over_each_face_and_over_both() {
        for (count, bits) in [(16u32, 2), (64, 3)] {
            let (mut face, mut other) = (vec![0; count as usize], vec![0; count as usize]);
            let mut halves = [0; 16];
            for p in (0..count).map(even) {
                let square =
                    |a: u32, b: u32| ((a >> (32 - bits)) << bits | b >> (32 - bits)) as usize;
                face[square(p[0], p[1])] += 1;
                other[square(p[2], p[3])] += 1;
                halves[p.iter().fold(0, |k, v| k << 1 | (v >> 31) as usize)] += 1;
            }
            // One in each square of either face, and as many for each of the sixteen ways to take a half of both.
            assert!(
                face.iter().chain(&other).all(|&n| n == 1),
                "{count}: {face:?} {other:?}"
            );
            assert!(
                halves.iter().all(|&n| n == count / 16),
                "{count}: {halves:?}"
            );
        }
    }

    #[test]
    fn facets_are_met_in_the_proportion_in_which_they_are_seen() {
        // Against the density written down, by the midpoint rule: D (h·v), over the facets turned towards the eye.
        let n = V::new(0.3, 0.9, -0.2).normalize();
        let (x, y) = across(n);
        for (alpha, slant) in [(0.09f64, 0.2f64), (0.25, 0.9), (0.6, 1.3)] {
            let view = n * slant.cos() + (x * 0.6 + y * 0.8) * slant.sin();
            let of = |h: V| [h.dot(n), h.dot(view), h.dot(x), h.dot(x) * h.dot(y)];
            let (mut told, mut whole) = ([0.; 4], 0.);
            let steps = 1500;
            for i in 0..steps {
                let (sin, cos) = ((f64::from(i) + 0.5) / f64::from(steps) * TAU / 4.).sin_cos();
                let density = (alpha / (cos * cos * (alpha * alpha - 1.) + 1.)).powi(2);
                for j in 0..steps / 3 {
                    let turn = TAU * (f64::from(j) + 0.5) / f64::from(steps / 3);
                    let h = n * cos + (x * turn.cos() + y * turn.sin()) * sin;
                    let weight = density * sin * h.dot(view).max(0.);
                    whole += weight;
                    for (sum, value) in told.iter_mut().zip(of(h)) {
                        *sum += weight * value;
                    }
                }
            }
            let mut drawn = [0.; 4];
            let count = 1 << 14;
            for i in 0..count {
                let p = even(i).map(|v| f64::from(v) / 4_294_967_296.);
                for (sum, value) in drawn
                    .iter_mut()
                    .zip(of(facet(n, view, alpha, [p[0], p[1]])))
                {
                    *sum += value / f64::from(count);
                }
            }
            for (a, b) in drawn.iter().zip(told.map(|sum| sum / whole)) {
                assert!(
                    (a - b).abs() < 2e-4,
                    "alpha {alpha}, slant {slant}: {a} for {b}"
                );
            }
        }
    }

    #[test]
    fn the_two_directions_across_a_face_are_square_to_it_and_to_each_other() {
        for i in 0..4096 {
            let p = even(i).map(|v| f64::from(v) / 2_147_483_648. - 1.);
            let n = V::new(p[0], p[1], p[2] + 1e-4).normalize();
            let (x, y) = across(n);
            let square = [
                x.dot(y),
                x.dot(n),
                y.dot(n),
                x.length() - 1.,
                y.length() - 1.,
            ];
            assert!(square.iter().all(|v| v.abs() < 1e-12), "{n}: {square:?}");
            assert!((x.cross(y) - n).length() < 1e-12);
        }
    }

    #[test]
    fn a_smooth_limit_gives_the_face_itself_and_no_facet_looks_away() {
        let n = V::Y;
        for slant in [0f64, 0.7, 1.5] {
            let view = V::new(slant.sin(), slant.cos(), 0.);
            for i in 0..64 {
                let p = even(i).map(|v| f64::from(v) / 4_294_967_296.);
                assert!(facet(n, view, 1e-9, [p[0], p[1]]).distance(n) < 1e-6);
                let rough = facet(n, view, 0.8, [p[2], p[3]]);
                assert!(rough.dot(n) >= 0. && rough.dot(view) > -1e-12);
            }
        }
    }
}
