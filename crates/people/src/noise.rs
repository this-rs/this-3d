//! Chance that has a place: the same at the same point of a body, without a seam and without a grid that shows.

use crate::genes::lisse;
use glam::{IVec3, Vec3};

pub fn draw(q: IVec3, s: u32) -> f32 {
    let mut h = (q.x as u32).wrapping_mul(0x8da6_b343)
        ^ (q.y as u32).wrapping_mul(0xd816_3841)
        ^ (q.z as u32).wrapping_mul(0xcb1a_b31f)
        ^ s.wrapping_mul(0x9e37_79b9);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
    (h ^ (h >> 15)) as f32 / u32::MAX as f32
}

/// A cloud: between minus one and one, its patches of this size.
pub fn cloud(p: Vec3, size: f32, s: u32) -> f32 {
    let q = p / size;
    let c = q.floor();
    let f = q - c;
    let f = f * f * (Vec3::splat(3.0) - f * 2.0);
    let c = c.as_ivec3();
    let v = |x: i32, y: i32, z: i32| draw(c + IVec3::new(x, y, z), s);
    let l = |a: f32, b: f32, t: f32| a + (b - a) * t;
    l(
        l(
            l(v(0, 0, 0), v(1, 0, 0), f.x),
            l(v(0, 1, 0), v(1, 1, 0), f.x),
            f.y,
        ),
        l(
            l(v(0, 0, 1), v(1, 0, 1), f.x),
            l(v(0, 1, 1), v(1, 1, 1), f.x),
            f.y,
        ),
        f.z,
    ) * 2.0
        - 1.0
}

/// Spots sown by chance: one to a cell of this size at the most, with this chance, their radius between the two. The strongest one here.
pub fn spots(p: Vec3, cell: f32, chance: f32, radii: [f32; 2], s: u32) -> f32 {
    if chance <= 0.0 {
        return 0.0;
    }
    let q = (p / cell).floor().as_ivec3();
    let mut most = 0.0f32;
    for d in 0..27 {
        let c = q + IVec3::new(d % 3 - 1, d / 3 % 3 - 1, d / 9 - 1);
        if draw(c, s) > chance {
            continue;
        }
        let at = (c.as_vec3() + Vec3::new(draw(c, s + 1), draw(c, s + 2), draw(c, s + 3))) * cell;
        let r = radii[0] + (radii[1] - radii[0]) * draw(c, s + 4).powi(3);
        let near = p.distance(at) / r;
        if near > 1.8 {
            continue;
        }
        // (Neither round nor sharp.)
        most = most.max(
            lisse(1.15, 0.45, near / (1.0 + 0.35 * cloud(p, r * 0.9, s + 5)))
                * (0.45 + 0.55 * draw(c, s + 6)),
        );
    }
    most
}

/// The nearest and the second nearest of points strewn one to a cell of this size: how far each is, in cells, and what the nearest one drew.
pub fn cells(p: Vec3, size: f32, s: u32) -> (f32, f32, f32) {
    let q = p / size;
    let c = q.floor().as_ivec3();
    let (mut a, mut b, mut who) = (9.0f32, 9.0f32, 0.0);
    for d in 0..27 {
        let k = c + IVec3::new(d % 3 - 1, d / 3 % 3 - 1, d / 9 - 1);
        let l = (k.as_vec3() + Vec3::new(draw(k, s), draw(k, s + 1), draw(k, s + 2)))
            .distance_squared(q);
        if l < a {
            b = a;
            a = l;
            who = draw(k, s + 3);
        } else if l < b {
            b = l;
        }
    }
    (a.sqrt(), b.sqrt(), who)
}
