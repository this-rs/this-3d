//! Skin over a joint that turns. Carried by its bones alone, each of its points goes to a mean of the places they would take it to: a shoulder swells to the side, an armpit breaks.
//! Skin and the flesh under it are drawn out and pushed together instead, as little as they can be, and as evenly. That is what is solved for here: around each point, the shape it
//! had with the arm out is turned, not deformed, as far as its neighbours let it (as rigid as possible, Sorkine and Alexa 2007). What lies on one bone goes with it and is not asked.

use crate::rays::each;
use glam::{Mat3, Quat, Vec3};

/// A part of a skin that is free, and what holds it.
pub struct Sheet {
    /// The free points, and for each its neighbours, with how much each of them counts.
    free: Vec<usize>,
    around: Vec<Vec<(usize, f32)>>,
}

impl Sheet {
    /// `rest`: the shape that is kept; `is_free`: which points are asked where they go.
    pub fn new(rest: &[Vec3], triangles: &[[u32; 3]], is_free: impl Fn(usize) -> bool) -> Self {
        let mut around: Vec<Vec<(usize, f32)>> = vec![Vec::new(); rest.len()];
        for t in triangles {
            for k in 0..3 {
                let [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]].map(|i| i as usize);
                // (What a side counts for is told by the angles that face it.)
                let (u, v) = (rest[a] - rest[c], rest[b] - rest[c]);
                let w = (0.5 * u.dot(v) / u.cross(v).length().max(1e-9)).clamp(0.02, 3.0);
                for (i, j) in [(a, b), (b, a)] {
                    match around[i].iter_mut().find(|n| n.0 == j) {
                        Some(n) => n.1 += w,
                        None => around[i].push((j, w)),
                    }
                }
            }
        }
        let free: Vec<usize> = (0..rest.len())
            .filter(|i| is_free(*i) && !around[*i].is_empty())
            .collect();
        Self { free, around }
    }

    /// Where its points settle, from where they are (`p`): those that are not free do not move.
    pub fn settle(&self, rest: &[Vec3], p: &mut [Vec3], turns: usize) {
        // (Each point that is free, and each that one of them holds to, turns with what is around it.)
        let mut asked: Vec<usize> = self
            .free
            .iter()
            .flat_map(|i| self.around[*i].iter().map(|n| n.0).chain([*i]))
            .collect();
        asked.sort_unstable();
        asked.dedup();
        let mut turn = vec![Quat::IDENTITY; rest.len()];
        for _ in 0..turns {
            let now: Vec<Quat> = each(asked.len(), |k| {
                let i = asked[k];
                let mut m = Mat3::ZERO;
                for (j, w) in &self.around[i] {
                    let (a, b) = (rest[*j] - rest[i], p[*j] - p[i]);
                    let b = b * *w;
                    m += Mat3::from_cols(b * a.x, b * a.y, b * a.z);
                }
                turned(m, turn[i])
            });
            for (i, q) in asked.iter().zip(now) {
                turn[*i] = q;
            }
            let to: Vec<(Vec3, f32)> = each(self.free.len(), |k| {
                let i = self.free[k];
                self.around[i]
                    .iter()
                    .fold((Vec3::ZERO, 0.0), |(s, m), (j, w)| {
                        let e = rest[i] - rest[*j];
                        (s + (turn[i] * e + turn[*j] * e) * (0.5 * w), m + w)
                    })
            });
            // (Gauss and Seidel, a little beyond each time.)
            for _ in 0..12 {
                for (k, i) in self.free.iter().enumerate() {
                    let s: Vec3 = self.around[*i].iter().map(|(j, w)| p[*j] * *w).sum();
                    let next = (s + to[k].0) / to[k].1;
                    p[*i] = p[*i].lerp(next, 1.5);
                }
            }
        }
    }
}

/// The turn that is nearest to this matrix, from one that is near (Müller and others, 2016).
fn turned(m: Mat3, mut q: Quat) -> Quat {
    for _ in 0..12 {
        let r = Mat3::from_quat(q);
        let w = (r.x_axis.cross(m.x_axis) + r.y_axis.cross(m.y_axis) + r.z_axis.cross(m.z_axis))
            / ((r.x_axis.dot(m.x_axis) + r.y_axis.dot(m.y_axis) + r.z_axis.dot(m.z_axis)).abs()
                + 1e-12);
        let a = w.length();
        if a < 1e-6 {
            break;
        }
        q = (Quat::from_axis_angle(w / a, a) * q).normalize();
    }
    q
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tube of sixteen sides, bent by a right angle: it keeps its breadth, where carried by its two halves it would lose a third.
    #[test]
    fn a_bent_tube_keeps_its_breadth() {
        const N: usize = 16;
        const L: usize = 41;
        let rest: Vec<Vec3> = (0..L * N)
            .map(|k| {
                let a = (k % N) as f32 / N as f32 * std::f32::consts::TAU;
                Vec3::new((k / N) as f32 * 0.1 - 2.0, a.cos() * 0.5, a.sin() * 0.5)
            })
            .collect();
        let mut t = Vec::new();
        for i in 0..L - 1 {
            for k in 0..N {
                let [a, b] = [i * N + k, i * N + (k + 1) % N].map(|x| x as u32);
                t.extend([[a, b, a + N as u32], [b, b + N as u32, a + N as u32]]);
            }
        }
        let q = Quat::from_rotation_z(-std::f32::consts::FRAC_PI_2);
        let mut p: Vec<Vec3> = rest
            .iter()
            .map(|v| {
                let w = (0.5 + v.x / 1.6).clamp(0.0, 1.0);
                v.lerp(q * *v, w)
            })
            .collect();
        let long = |p: &[Vec3]| {
            // How much the sides of its triangles differ from what they were.
            t.iter()
                .flat_map(|t| [(t[0], t[1]), (t[1], t[2])])
                .map(|(a, b)| {
                    let (a, b) = (a as usize, b as usize);
                    (p[a].distance(p[b]) / rest[a].distance(rest[b]))
                        .ln()
                        .powi(2)
                })
                .sum::<f32>()
        };
        let before = long(&p);
        Sheet::new(&rest, &t, |i| rest[i].x.abs() < 1.2).settle(&rest, &mut p, 60);
        let after = long(&p);
        assert!(after < 0.5 * before, "{before} then {after}");
    }
}
