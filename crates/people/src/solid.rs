//! Flesh as a solid: what it does between bones that move. It keeps its volume; its muscles are drawn along their fibres, by what stretches them and by what they pull with; nothing
//! else is said of any shape. A muscle whose ends come nearer has to go somewhere: it swells, and it is that which is seen under a skin.
//!
//! The body is cut in cubes. Each has the energy of a soft matter that hardly changes its volume (Neo-Hookean, in the stable form of Smith, de Goes and Kim, 2018), told at its middle,
//! with what keeps a cube from folding on itself without its middle knowing; and, where it is of a muscle, that of its fibres. The rest is found one point at a time, each where the cubes
//! around it leave it at rest while the others stand still (Chen, Hsu, Yuksel and others, "Vertex Block Descent", 2024): with one point alone moving the volume of a cube is linear, and
//! each of these steps has one answer.

use glam::{IVec3, Mat3, Vec3};
use std::collections::HashMap;

/// What a cube is made of.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Matter {
    /// How much it resists being sheared, and being pressed together (kilopascals).
    pub soft: f32,
    pub firm: f32,
    /// Which way its fibres go (nothing: none), and how much they resist being drawn longer.
    pub fibre: Vec3,
    pub cord: f32,
    /// Which muscle it is of: what that one pulls with is told apart.
    pub muscle: Option<u8>,
    /// Skin is never slack: cut, it draws back. How long it would be of itself, against how long it is, all along it (1: it is not skin); `fibre` is then the way it looks.
    pub skin: f32,
    /// How much of the cube is flesh (0 to 1).
    pub full: f32,
}

/// What a muscle does: how long its fibres are of themselves, against how long they were (a muscle at work is not a shorter one that is pressed: its fibres slide into one another, and
/// it is as thick as its volume asks for, with nothing to press it), and what they pull with besides (kilopascals).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Does {
    pub long: f32,
    pub pull: f32,
}
impl Does {
    pub const NOTHING: Self = Self {
        long: 1.0,
        pull: 0.0,
    };
}

/// Two places that may not go through one another: how much each point of the solid is of one (over 0) and of the other (under 0), and which way they are kept apart.
#[derive(Debug, Clone)]
pub struct Touch {
    pub of: Vec<(u32, f32)>,
    pub way: Vec3,
    /// How far apart they are kept (metres).
    pub apart: f32,
}

pub struct Solid {
    pub size: f32,
    /// Where each point is when nothing pulls.
    pub rest: Vec<Vec3>,
    pub cells: Vec<[u32; 8]>,
    pub matter: Vec<Matter>,
    index: HashMap<IVec3, u32>,
    corner: IVec3,
    /// The cubes around each point, and which corner of each it is.
    first: Vec<u32>,
    around: Vec<(u32, u8)>,
}

/// The corners of a cube, from its middle.
const CORNERS: [[f32; 3]; 8] = [
    [-1.0, -1.0, -1.0],
    [1.0, -1.0, -1.0],
    [-1.0, 1.0, -1.0],
    [1.0, 1.0, -1.0],
    [-1.0, -1.0, 1.0],
    [1.0, -1.0, 1.0],
    [-1.0, 1.0, 1.0],
    [1.0, 1.0, 1.0],
];
/// The four ways a cube folds that its middle does not see.
fn folds(c: usize) -> [f32; 4] {
    let [x, y, z] = CORNERS[c];
    [x * y, y * z, z * x, x * y * z]
}

impl Solid {
    /// Cubes of this size, those where `of` says what there is.
    pub fn new(
        size: f32,
        low: Vec3,
        high: Vec3,
        of: impl Fn(Vec3) -> Option<Matter> + Sync,
    ) -> Self {
        let corner = (low / size).floor().as_ivec3();
        let many = (high / size).ceil().as_ivec3() - corner;
        let all = (many.x * many.y * many.z) as usize;
        let cube = |k: usize| {
            let k = k as i32;
            IVec3::new(k % many.x, k / many.x % many.y, k / many.x / many.y)
        };
        let found = crate::rays::each(all, |k| {
            of(((corner + cube(k)).as_vec3() + Vec3::splat(0.5)) * size)
        });
        let mut me = Self {
            size,
            rest: Vec::new(),
            cells: Vec::new(),
            matter: Vec::new(),
            index: HashMap::new(),
            corner,
            first: Vec::new(),
            around: Vec::new(),
        };
        let mut ranks: HashMap<IVec3, u32> = HashMap::new();
        for (k, m) in found.into_iter().enumerate() {
            let Some(m) = m else { continue };
            let c = cube(k);
            let cell = std::array::from_fn(|i| {
                let at = c + IVec3::new(i as i32 & 1, i as i32 >> 1 & 1, i as i32 >> 2);
                *ranks.entry(at).or_insert_with(|| {
                    me.rest.push((corner + at).as_vec3() * size);
                    me.rest.len() as u32 - 1
                })
            });
            me.index.insert(c, me.cells.len() as u32);
            me.cells.push(cell);
            me.matter.push(m);
        }
        let mut of_point = vec![Vec::new(); me.rest.len()];
        for (k, c) in me.cells.iter().enumerate() {
            for (j, i) in c.iter().enumerate() {
                of_point[*i as usize].push((k as u32, j as u8));
            }
        }
        me.first.push(0);
        for a in of_point {
            me.around.extend(a);
            me.first.push(me.around.len() as u32);
        }
        me
    }

    /// Which points of it a place goes with, and how much with each: those of the cube it is in, or of the nearest one.
    pub fn holds(&self, q: Vec3) -> Option<[(u32, f32); 8]> {
        let c = (q / self.size).floor().as_ivec3() - self.corner;
        let far = |k: IVec3| {
            let middle = ((self.corner + k).as_vec3() + Vec3::splat(0.5)) * self.size;
            (q - middle).abs().max_element()
        };
        let (_, k) = (0..125)
            .filter_map(|d| {
                let k = c + IVec3::new(d % 5 - 2, d / 5 % 5 - 2, d / 25 - 2);
                self.index.get(&k).map(|_| (far(k), k))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))?;
        let t = q / self.size - (self.corner + k).as_vec3();
        let cell = &self.cells[self.index[&k] as usize];
        Some(std::array::from_fn(|i| {
            let w = |k: usize, t: f32| if i >> k & 1 == 1 { t } else { 1.0 - t };
            (cell[i], w(0, t.x) * w(1, t.y) * w(2, t.z))
        }))
    }

    /// Lets it come to rest: `x`, where its points are; `held`, those that are bone; `muscles`, what each does ([`Does`]). `turns`: how many times over
    /// all its points, there and back. How far the last one moved a point, on average (metres).
    ///
    /// What the last turns did says where they are going (Anderson, 1965): flesh that hardly changes its volume comes to rest slowly, and this goes there in a few strides.
    pub fn settle(
        &self,
        x: &mut Vec<Vec3>,
        held: &[bool],
        muscles: &[Does],
        touches: &[Touch],
        turns: usize,
    ) -> f32 {
        const KEPT: usize = 8;
        // (Where it was sent from, by how much, and the same of the turns before.)
        let mut was: Vec<(Vec<Vec3>, Vec<Vec3>)> = Vec::new();
        let (mut last, mut far) = (f32::MAX, 0.0);
        for _ in 0..turns {
            let from = x.clone();
            self.sweep(x, held, muscles, touches);
            let by: Vec<Vec3> = x.iter().zip(&from).map(|(a, b)| *a - *b).collect();
            far = (by.iter().map(|d| d.length_squared()).sum::<f32>() / by.len() as f32).sqrt();
            if far > 1.5 * last {
                was.clear();
            }
            last = far;
            was.push((from, by));
            if was.len() > KEPT {
                was.remove(0);
            }
            let n = was.len() - 1;
            if n == 0 {
                continue;
            }
            // The mix of the last turns that would have moved the least.
            let (now, new) = (&was[n].0, &was[n].1);
            let differs: Vec<Vec<Vec3>> = (0..n)
                .map(|k| was[k].1.iter().zip(new).map(|(a, b)| *a - *b).collect())
                .collect();
            let dot = |a: &[Vec3], b: &[Vec3]| -> f64 {
                a.iter().zip(b).map(|(a, b)| f64::from(a.dot(*b))).sum()
            };
            let mut m = vec![vec![0.0f64; n + 1]; n];
            for a in 0..n {
                for b in 0..n {
                    m[a][b] = dot(&differs[a], &differs[b]);
                }
                m[a][a] *= 1.0 + 1e-6;
                m[a][n] = -dot(&differs[a], new);
            }
            let Some(shares) = solved(m) else {
                was.clear();
                continue;
            };
            if shares.iter().any(|s| s.abs() > 8.0) {
                was.clear();
                continue;
            }
            for (i, x) in x.iter_mut().enumerate() {
                if held[i] {
                    continue;
                }
                let mut to = Vec3::ZERO;
                for (k, s) in shares.iter().enumerate() {
                    to += (was[k].0[i] - now[i] + differs[k][i]) * *s as f32;
                }
                *x += to.clamp_length_max(self.size);
            }
        }
        far
    }
    /// All its points once, there and back.
    fn sweep(&self, x: &mut [Vec3], held: &[bool], muscles: &[Does], touches: &[Touch]) {
        // (A cube tells of itself by its middle: how it is stretched and turned there, and how it is folded.)
        let slope = 1.0 / (4.0 * self.size);
        let told = |c: &[u32; 8], x: &[Vec3]| -> (Mat3, [Vec3; 4]) {
            let (mut f, mut q) = ([Vec3::ZERO; 3], [Vec3::ZERO; 4]);
            for (j, i) in c.iter().enumerate() {
                let p = x[*i as usize] * slope;
                for (f, s) in f.iter_mut().zip(CORNERS[j]) {
                    *f += p * s;
                }
                for (q, s) in q.iter_mut().zip(folds(j)) {
                    *q += p * s;
                }
            }
            (Mat3::from_cols(f[0], f[1], f[2]), q)
        };
        let mut state: Vec<(Mat3, [Vec3; 4])> = self.cells.iter().map(|c| told(c, x)).collect();
        let mut near: HashMap<u32, Vec<(u32, f32)>> = HashMap::new();
        for (k, t) in touches.iter().enumerate() {
            for (i, w) in &t.of {
                near.entry(*i).or_default().push((k as u32, *w));
            }
        }
        for sweep in 0..2 {
            for step in 0..x.len() {
                // (There and back, so that nothing is pushed one way.)
                let i = if sweep == 0 { step } else { x.len() - 1 - step };
                if held[i] {
                    continue;
                }
                let (mut g, mut h) = (Vec3::ZERO, Mat3::ZERO);
                let cubes = &self.around[self.first[i] as usize..self.first[i + 1] as usize];
                for (k, j) in cubes {
                    let (m, (f, q)) = (&self.matter[*k as usize], &state[*k as usize]);
                    let s = Vec3::from(CORNERS[*j as usize]) * slope;
                    let cof = Mat3::from_cols(
                        f.y_axis.cross(f.z_axis),
                        f.z_axis.cross(f.x_axis),
                        f.x_axis.cross(f.y_axis),
                    );
                    let volume = f.x_axis.dot(cof.x_axis);
                    let n = cof * s;
                    let does = m.muscle.map_or(Does::NOTHING, |k| muscles[usize::from(k)]);
                    // (Told from how its fibres are of themselves: shorter, and thicker by as much.)
                    let own_shape = |v: Vec3| {
                        let along = m.fibre * m.fibre.dot(v);
                        if m.skin < 1.0 {
                            let k = m.skin * m.skin;
                            along * (k * k) + (v - along) / k
                        } else {
                            along / (does.long * does.long) + (v - along) * does.long
                        }
                    };
                    let mut own =
                        *f * own_shape(s) * m.soft + n * (m.firm * (volume - 1.0) - m.soft);
                    let mut stiff = m.soft * s.dot(own_shape(s));
                    let mut push = outer(n) * m.firm;
                    let bends = 0.6 * m.soft;
                    for (q, s) in q.iter().zip(folds(*j as usize)) {
                        own += *q * (bends * s * slope);
                    }
                    stiff += bends * 4.0 * slope * slope;
                    if m.fibre != Vec3::ZERO && m.skin >= 1.0 {
                        let a = *f * m.fibre;
                        let l = a.length().max(1e-3);
                        let (a, c) = (a / l, m.fibre.dot(s));
                        let drawn = (l / does.long - 1.0).max(0.0);
                        // (A cord is slack until it is drawn, then harder and harder.)
                        let pull = does.pull + m.cord * drawn * (1.0 + 6.0 * drawn);
                        let harder =
                            m.cord * (f32::from(u8::from(drawn > 0.0)) + 12.0 * drawn) / does.long;
                        own += a * (pull * c);
                        push += outer(a) * (c * c * (harder - pull / l));
                        stiff += c * c * pull / l;
                    }
                    g += own * m.full;
                    h += (push + Mat3::from_diagonal(Vec3::splat(stiff))) * m.full;
                }
                for (k, w) in near.get(&(i as u32)).into_iter().flatten() {
                    let t = &touches[*k as usize];
                    let gap =
                        t.of.iter()
                            .map(|(i, w)| x[*i as usize].dot(t.way) * w)
                            .sum::<f32>()
                            - t.apart;
                    if gap < 0.0 {
                        // (As firm as flesh over the side of a cube.)
                        let firm = 60.0 / self.size / self.size;
                        g += t.way * (firm * w * gap);
                        h += outer(t.way) * (firm * w * w);
                    }
                }
                let by = -(h.inverse() * g);
                if !by.is_finite() {
                    continue;
                }
                let by = by.clamp_length_max(0.5 * self.size);
                x[i] += by;
                for (k, j) in cubes {
                    let (f, q) = &mut state[*k as usize];
                    let [a, b, c] = CORNERS[*j as usize];
                    let p = by * slope;
                    f.x_axis += p * a;
                    f.y_axis += p * b;
                    f.z_axis += p * c;
                    for (q, s) in q.iter_mut().zip(folds(*j as usize)) {
                        *q += p * s;
                    }
                }
            }
        }
    }
    /// How many times its volume each cube has.
    pub fn volumes(&self, x: &[Vec3]) -> Vec<f32> {
        self.cells
            .iter()
            .map(|c| {
                let mut f = [Vec3::ZERO; 3];
                for (j, i) in c.iter().enumerate() {
                    for (f, s) in f.iter_mut().zip(CORNERS[j]) {
                        *f += x[*i as usize] * (s / (4.0 * self.size));
                    }
                }
                f[0].dot(f[1].cross(f[2]))
            })
            .collect()
    }
}

/// The answer of so many equations (their last number: what each comes to).
fn solved(mut m: Vec<Vec<f64>>) -> Option<Vec<f64>> {
    let n = m.len();
    for k in 0..n {
        let best = (k..n).max_by(|a, b| m[*a][k].abs().total_cmp(&m[*b][k].abs()))?;
        m.swap(k, best);
        if m[k][k].abs() < 1e-30 {
            return None;
        }
        let row = m[k].clone();
        for (i, to) in m.iter_mut().enumerate() {
            if i != k {
                let much = to[k] / row[k];
                for (a, b) in to.iter_mut().zip(&row) {
                    *a -= b * much;
                }
            }
        }
    }
    Some((0..n).map(|k| m[k][n] / m[k][k]).collect())
}
fn outer(v: Vec3) -> Mat3 {
    Mat3::from_cols(v * v.x, v * v.y, v * v.z)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FLESH: Matter = Matter {
        soft: 4.0,
        firm: 200.0,
        fibre: Vec3::ZERO,
        cord: 0.0,
        muscle: None,
        skin: 1.0,
        full: 1.0,
    };

    /// A bar of flesh that is drawn to one and a half times its length is thinner by as much as it is longer; a muscle that pulls between two bones that do not move swells in its
    /// middle, and is as large as it was.
    #[test]
    fn flesh_keeps_its_volume_and_a_muscle_that_pulls_swells() {
        let bar = |m: Matter| {
            Solid::new(0.01, Vec3::ZERO, Vec3::new(0.12, 0.04, 0.04), move |_| {
                Some(m)
            })
        };
        let ends = |s: &Solid| -> Vec<bool> {
            s.rest.iter().map(|q| q.x < 0.001 || q.x > 0.119).collect()
        };
        let across = |s: &Solid, x: &[Vec3], at: f32| {
            let here: Vec<Vec3> = s
                .rest
                .iter()
                .zip(x)
                .filter(|(q, _)| (q.x - at).abs() < 1e-4)
                .map(|(_, x)| *x)
                .collect();
            let wide = |k: usize| {
                here.iter().map(|q| q[k]).fold(f32::MIN, f32::max)
                    - here.iter().map(|q| q[k]).fold(f32::MAX, f32::min)
            };
            wide(1) * wide(2)
        };
        let s = bar(FLESH);
        let mut x: Vec<Vec3> = s
            .rest
            .iter()
            .map(|q| Vec3::new(q.x * 1.5, q.y, q.z))
            .collect();
        let last = s.settle(&mut x, &ends(&s), &[], &[], 100);
        assert!(last < 5e-6, "{last}");
        let whole = |v: Vec<f32>| v.iter().sum::<f32>() / v.len() as f32;
        assert!(
            (whole(s.volumes(&x)) - 1.0).abs() < 0.03,
            "{}",
            whole(s.volumes(&x))
        );
        let thin = across(&s, &x, 0.06) / across(&s, &s.rest, 0.06);
        assert!((thin - 1.0 / 1.5).abs() < 0.05, "{thin}");
        // At rest it stays where it is.
        let mut x = s.rest.clone();
        s.settle(&mut x, &ends(&s), &[], &[], 10);
        assert!(x.iter().zip(&s.rest).all(|(a, b)| a.distance(*b) < 2e-4));
        // A muscle, whose tendons at both ends do not pull.
        let m = Matter {
            fibre: Vec3::X,
            cord: 40.0,
            muscle: Some(0),
            ..FLESH
        };
        let s = Solid::new(0.01, Vec3::ZERO, Vec3::new(0.12, 0.04, 0.04), |q| {
            Some(if (0.03..0.09).contains(&q.x) {
                m
            } else {
                Matter { muscle: None, ..m }
            })
        });
        let mut x = s.rest.clone();
        s.settle(
            &mut x,
            &ends(&s),
            &[Does {
                long: 1.0,
                pull: 30.0,
            }],
            &[],
            150,
        );
        let (belly, tendon) = (
            across(&s, &x, 0.06) / across(&s, &s.rest, 0.06),
            across(&s, &x, 0.01) / across(&s, &s.rest, 0.01),
        );
        assert!(belly > 1.10 && tendon < 1.0, "{belly} {tendon}");
        assert!((whole(s.volumes(&x)) - 1.0).abs() < 0.03);
        // One that has shortened with its bones is thicker by as much, all along, and nothing in it is pressed.
        let s = bar(m);
        let short = |k: f32| -> Vec<Vec3> {
            s.rest
                .iter()
                .map(|q| Vec3::new(q.x * k, q.y, q.z))
                .collect()
        };
        let mut x = short(0.7);
        let ends = s
            .rest
            .iter()
            .map(|q| q.x < 0.001 || q.x > 0.119)
            .collect::<Vec<_>>();
        s.settle(
            &mut x,
            &ends,
            &[Does {
                long: 0.7,
                pull: 0.0,
            }],
            &[],
            100,
        );
        let thick = across(&s, &x, 0.06) / across(&s, &s.rest, 0.06);
        assert!((thick - 1.0 / 0.7).abs() < 0.08, "{thick}");
    }
}
