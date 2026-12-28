//! Numbers drawn from a seed, and soft noises: the same everywhere for the same arguments.

use glam::Vec3;

#[inline]
pub fn hash(x: i32, y: i32, seed: u32) -> u32 {
    let mut h = (x as u32).wrapping_mul(0x9E37_79B1)
        ^ (y as u32).wrapping_mul(0x85EB_CA77)
        ^ seed.wrapping_mul(0xC2B2_AE3D);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^ (h >> 15)
}
/// A number of [0, 1) from a hash.
#[inline]
pub fn unit(h: u32) -> f32 {
    (h >> 8) as f32 / 16_777_216.0
}
pub fn smoothstep(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
fn faded(t: f32) -> f32 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}
/// A noise of values in space, from 0 to 1.
pub fn value3(p: [f32; 3], seed: u32) -> f32 {
    let i = p.map(f32::floor);
    let f = [faded(p[0] - i[0]), faded(p[1] - i[1]), faded(p[2] - i[2])];
    let c = |a: i32, b: i32, d: i32| {
        unit(hash(
            i[0] as i32 + a,
            i[1] as i32 + b,
            seed ^ ((i[2] as i32 + d) as u32).wrapping_mul(0x27D4_EB2F),
        ))
    };
    let plane = |d: i32| {
        let (a, b) = (
            c(0, 0, d) + (c(1, 0, d) - c(0, 0, d)) * f[0],
            c(0, 1, d) + (c(1, 1, d) - c(0, 1, d)) * f[0],
        );
        a + (b - a) * f[1]
    };
    plane(0) + (plane(1) - plane(0)) * f[2]
}
/// A soft noise from −1 to 1, for rust, grain and folds.
pub fn blur(p: Vec3) -> f32 {
    let corner = |i: Vec3| {
        let h = (i.x as i32).wrapping_mul(374_761_393)
            ^ (i.y as i32).wrapping_mul(668_265_263)
            ^ (i.z as i32).wrapping_mul(1_274_126_177);
        let h = (h ^ (h >> 13)).wrapping_mul(1_103_515_245);
        ((h ^ (h >> 16)) & 0xffff) as f32 / 32_767.5 - 1.0
    };
    let (b, f) = (p.floor(), p - p.floor());
    let f = f * f * (Vec3::splat(3.0) - 2.0 * f);
    let x = |y: f32, z: f32| {
        let (a, c) = (
            corner(b + Vec3::new(0.0, y, z)),
            corner(b + Vec3::new(1.0, y, z)),
        );
        a + (c - a) * f.x
    };
    let y = |z: f32| x(0.0, z) + (x(1.0, z) - x(0.0, z)) * f.y;
    y(0.0) + (y(1.0) - y(0.0)) * f.z
}

/// A run of draws that can be drawn again.
#[derive(Clone)]
pub struct Dice(u64);
impl Dice {
    pub fn new(seed: u64) -> Self {
        Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03)
    }
    /// From 0 to 1.
    pub fn draw(&mut self) -> f32 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) >> 40) as f32 / 16_777_216.0
    }
    pub fn between(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.draw()
    }
    /// From −1 to 1.
    pub fn sign(&mut self) -> f32 {
        self.draw() * 2.0 - 1.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_come_back_and_noises_keep_their_bounds() {
        let (mut a, mut b) = (Dice::new(7), Dice::new(7));
        assert!((0..100).all(|_| {
            let x = a.draw();
            x == b.draw() && (0.0..1.0).contains(&x)
        }));
        for k in 0..200 {
            let t = k as f32 / 31.0;
            assert!(
                (0.0..=1.0).contains(&value3([t * 9.0, -t * 4.0, t], 2))
                    && blur(Vec3::new(t * 3.0, -t, t * 7.0)).abs() <= 1.0
            );
        }
    }
}
