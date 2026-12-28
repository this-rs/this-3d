//! A stand in one small file: what a page needs to draw it, and no more.
//!
//! `NADT`, how many trees, then for each: family, height, `size`, how many sprays, points and axes; then for each its sprays (26 bytes), its points (16 bytes)
//! and its axes: which one bears it and how many of the points it has (2 bytes each). An axis comes after what bears it, and the trunk is the first. Lengths are
//! in metres. Places are shares of `size`: x and z from its middle, y from 1/32 of it under the ground.
//!
//! Every spray and every point carries what gets to it, from 0 to 255, of the light that comes from eight places: six around at [`LOW`] above the horizon, the
//! zenith, and the whole sky. That is all that a page has to know of the shade that a crown gives itself, whatever the hour.

use crate::Dice;
use crate::grow::Tree;
use crate::light::{Canopy, directions};
use crate::mesh::Spray;
use glam::Vec3;

/// How high above the horizon the six directions are, in radians.
pub const LOW: f32 = 0.42;
/// Under the ground.
const UNDER: f32 = 1.0 / 32.0;
/// The thickest wood that there can be, in metres (radius), and the longest spray.
pub const THICK: f32 = 0.8;
pub const LONG: f32 = 0.6;

struct Shade {
    canopy: Canopy,
    six: [Vec3; 6],
    sky: Vec<Vec3>,
}
impl Shade {
    fn at(&self, p: Vec3) -> [u8; 8] {
        let byte = |t: f32| (255.0 * t.clamp(0.0, 1.0)).round() as u8;
        let mut out = [0; 8];
        for (o, d) in out.iter_mut().zip(&self.six) {
            *o = byte(self.canopy.through(p, *d));
        }
        out[6] = byte(self.canopy.through(p, Vec3::Y));
        let (mut sum, mut whole) = (0.0, 0.0);
        for d in &self.sky {
            let bright = 1.0 + 2.0 * d.y;
            sum += bright * self.canopy.through(p, *d);
            whole += bright;
        }
        // What a leaf stops of the sky it sends on for a third: less is lost on the way than what is seen of the sky from there.
        out[7] = byte((sum / whole).powf(0.7));
        out
    }
}

/// `trees`: a family and a tree each.
pub fn pack(trees: &[(usize, Tree)]) -> Vec<u8> {
    let mut head = b"NADT".to_vec();
    let mut body = vec![];
    head.extend((trees.len() as u32).to_le_bytes());
    for (family, tree) in trees {
        let mut sprays: Vec<Spray> = tree.sprays();
        sprays.retain(|s| s.foot.y > 0.12 && (s.foot + s.along).y > 0.02);
        // Shuffled: any number of them from the first on is a thinner tree of the same shape.
        let mut dice = Dice::new(sprays.len() as u64);
        for i in (1..sprays.len()).rev() {
            sprays.swap(i, (dice.draw() * (i + 1) as f32) as usize);
        }
        let wood = tree.wood();
        // Each axis of which something is drawn has a number, and says which other one bears it: what bears comes first.
        let mut number = vec![u16::MAX; tree.axes.len()];
        for k in (wood.iter().map(|w| w.axis)).chain(sprays.iter().map(|s| s.axis)) {
            number[k] = 0;
        }
        let mut axes: Vec<(u16, u16)> = vec![];
        for k in 0..tree.axes.len() {
            if number[k] == 0 {
                let mut b = tree.axes[k].on;
                while let Some((up, ..)) = b.filter(|b| number[b.0] == u16::MAX) {
                    b = tree.axes[up].on;
                }
                number[k] = axes.len() as u16;
                axes.push((b.map_or(0, |b| number[b.0]), 0));
            }
        }
        for w in &wood {
            axes[number[w.axis] as usize].1 = w.line.len() as u16;
        }
        let height = tree.height();
        let wide = (sprays.iter().map(|s| s.foot + s.along))
            .chain(wood.iter().flat_map(|w| &w.line).map(|p| p.0))
            .fold(0.0f32, |w, p| w.max(p.x.abs()).max(p.z.abs()));
        let size = (2.02 * wide).max(height / (1.0 - UNDER) * 1.01);
        let shade = Shade {
            canopy: Canopy::new(0.28, sprays.iter().map(|s| (s.centre(), area(s)))),
            six: std::array::from_fn(|k| {
                let (s, c) = (k as f32 * std::f32::consts::FRAC_PI_3).sin_cos();
                Vec3::new(c * LOW.cos(), LOW.sin(), s * LOW.cos())
            }),
            sky: directions(56).into_iter().filter(|d| d.y > 0.0).collect(),
        };
        let place = |p: Vec3| {
            [p.x / size + 0.5, p.y / size + UNDER, p.z / size + 0.5]
                .map(|v| (65535.0 * v.clamp(0.0, 1.0)).round() as u16)
        };
        let points: usize = wood.iter().map(|w| w.line.len()).sum();
        head.extend((*family as u32).to_le_bytes());
        head.extend(height.to_le_bytes());
        head.extend(size.to_le_bytes());
        for n in [sprays.len(), points, axes.len()] {
            head.extend((n as u32).to_le_bytes());
        }
        for s in &sprays {
            let l = s.along.length();
            body.extend(place(s.foot).into_iter().flat_map(u16::to_le_bytes));
            body.extend([(255.0 * s.beyond / LONG).round() as u8, 0]);
            for (v, long) in [(s.along, l / LONG), (s.across, s.across.length() / LONG)] {
                let d = v.normalize_or_zero() * 127.0;
                body.extend([d.x as i8 as u8, d.y as i8 as u8, d.z as i8 as u8]);
                body.push((255.0 * long.min(1.0)).round() as u8);
            }
            body.extend(shade.at(s.centre()));
            body.extend(number[s.axis].to_le_bytes());
        }
        for (p, r) in wood.iter().flat_map(|w| &w.line) {
            body.extend(place(*p).into_iter().flat_map(u16::to_le_bytes));
            body.extend(((65535.0 * (r / THICK).min(1.0)) as u16).to_le_bytes());
            body.extend(shade.at(*p));
        }
        for (bearer, points) in &axes {
            body.extend(bearer.to_le_bytes());
            body.extend(points.to_le_bytes());
        }
    }
    head.extend(body);
    head
}

/// The leaves of a spray, in square metres: two layers on what a drawing of it covers.
fn area(s: &Spray) -> f32 {
    2.0 * s.along.length() * s.across.length()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stand::{EACH, stand};

    fn word(b: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
    }

    /// What Nadir has is what this makes. (To the metre and a few hundredths of the sprays: the sine of one machine is not that of another.)
    #[test]
    fn nadir_has_this_stand() {
        let trees: Vec<_> = stand().iter().map(|i| (i.family, i.grown())).collect();
        let made = pack(&trees);
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../web/examples/descent/materials/trees.bin"
        );
        let has = std::fs::read(path).unwrap();
        assert_eq!((&has[..4], word(&has, 4)), (&b"NADT"[..], 3 * EACH as u32));
        let mut size = 8 + 24 * 3 * EACH;
        for k in 0..3 * EACH {
            let at = 8 + 24 * k;
            assert_eq!(word(&has, at), word(&made, at));
            let tall = |b: &[u8]| f32::from_bits(word(b, at + 4));
            assert!((tall(&has) - tall(&made)).abs() < 1.0);
            let (a, b) = (word(&has, at + 12) as f32, word(&made, at + 12) as f32);
            assert!(
                (a / b - 1.0).abs() < 0.08,
                "tree {k}: {a} sprays, and {b} now"
            );
            let [sprays, points, axes] = [12, 16, 20].map(|o| word(&has, at + o) as usize);
            size += 26 * sprays + 16 * points + 4 * axes;
        }
        assert_eq!(size, has.len());
    }
}
