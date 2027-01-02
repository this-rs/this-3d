//! What a skin does over what is under it, when a joint has turned. Bones go first; muscles go between them, and keep their volume (`arm`); fat is over these, as thick as it was; and the
//! skin is on that, and invents nothing. So, of the skin that people were seen to have in a pose (`flesh`), carried to this person's bones:
//!
//! 1. where what is under it has gone further out than it has, it goes with it (`Zone::laid`): a shoulder is as thick over its bone when its arm is up as when it hangs;
//! 2. where it is gathered, it slides: what stood out of it as it hung is not there any more (`Zone::slid`);
//! 3. where it is drawn, it is smooth (`Zone::drawn`);
//! 4. where two sides of a fold meet, they press on one another, and none goes through (`Zone::pressed`).

use crate::arm::Under;
use crate::genes::lisse;
use crate::rays::each;
use crate::sheet;
use glam::Vec3;

/// The skin around a joint.
pub struct Zone {
    /// Its points, among those of the body.
    pub who: Vec<usize>,
    /// Its triangles, told by the ranks of these; and which points are beside each.
    pub triangles: Vec<[u32; 3]>,
    pub beside: Vec<Vec<u32>>,
    /// Where they are as the body stands, and how much skin is around each.
    still: Vec<Vec3>,
    wide: Vec<f32>,
    /// Which of them may go anywhere (from 0 to 1).
    pub may: Vec<f32>,
}

fn wide(p: &[Vec3], triangles: &[[u32; 3]]) -> Vec<f32> {
    let mut all = vec![1e-9; p.len()];
    for t in triangles {
        let [a, b, c] = t.map(|i| p[i as usize]);
        let area = (b - a).cross(c - a).length();
        for i in t {
            all[*i as usize] += area;
        }
    }
    all
}

/// What a skin lies on: the bones and the muscles; how one goes from the file to where they are told; and how large the file is there.
#[derive(Clone, Copy)]
pub struct Lies<'a> {
    pub under: &'a Under,
    pub at: &'a dyn Fn(Vec3) -> Vec3,
    pub size: f32,
}

impl Zone {
    pub fn new(who: Vec<usize>, places: &[Vec3], triangles: &[[u32; 3]], may: Vec<f32>) -> Self {
        let mut rank = vec![u32::MAX; places.len()];
        for (r, i) in who.iter().enumerate() {
            rank[*i] = r as u32;
        }
        let triangles: Vec<[u32; 3]> = triangles
            .iter()
            .map(|t| t.map(|i| rank[i as usize]))
            .filter(|t| t.iter().all(|r| *r != u32::MAX))
            .collect();
        let still: Vec<Vec3> = who.iter().map(|i| places[*i]).collect();
        Self {
            beside: sheet::around(who.len(), &triangles),
            wide: wide(&still, &triangles),
            who,
            triangles,
            still,
            may,
        }
    }
    /// The same for each point and those around it, so many times, each time by so much.
    pub fn evened(&self, x: &mut [f32], times: usize, much: f32) {
        for _ in 0..times {
            let was = x.to_vec();
            for (x, a) in x.iter_mut().zip(&self.beside) {
                let sum: f32 = a.iter().map(|j| was[*j as usize]).sum();
                *x += much * (sum / a.len().max(1) as f32 - *x);
            }
        }
    }
    /// How far each is from what is under it (`at`: where that is told, from the file): as it stands, that is its fat.
    pub fn fat(&self, under: &Under, at: &(dyn Fn(Vec3) -> Vec3 + Sync)) -> Vec<f32> {
        each(self.who.len(), |r| under.far(at(self.still[r])))
    }
    /// It keeps that fat: where bones and muscles have gone further out than it has, it goes with them. (`deep`: how much fat there is on this one, more or less; `on`: how far each point is one of theirs; `size`: how large the file is where they
    /// are told.)
    pub fn laid(
        &self,
        to: &mut [Vec3],
        fat: &[f32],
        deep: f32,
        on: &dyn Fn(Vec3) -> f32,
        l: &Lies,
    ) {
        let Lies { under, at, size } = *l;
        let looks = crate::body::normals(to, &self.triangles);
        let mut out: Vec<f32> = (0..to.len())
            .map(|r| {
                // (What is far from any of them is not on them: a belly, the other side of a chest.)
                let on =
                    lisse(0.030 + deep, 0.014 + deep, fat[r]) * self.may[r] * on(self.still[r]);
                if on <= 0.0 {
                    return 0.0;
                }
                let mut by = 0.0f32;
                for _ in 0..4 {
                    by += (fat[r] - under.far(at(to[r] + looks[r] * by))) * size;
                    by = by.clamp(0.0, 0.045);
                }
                by * on
            })
            .collect();
        self.evened(&mut out, 7, 0.6);
        for (r, q) in to.iter_mut().enumerate() {
            *q += looks[r] * out[r] * self.may[r];
        }
    }
    /// A skin slides over what is under it. Where it is gathered, as on top of a shoulder whose arm is up, what stood out of it as it hung is not there any more: carried along and pressed
    /// together, the edge of a bone would be a heap of folds.
    pub fn slid(&self, to: &mut [Vec3]) {
        let mut gathered: Vec<f32> = wide(to, &self.triangles)
            .iter()
            .zip(&self.wide)
            .zip(&self.may)
            .map(|((is, was), may)| lisse(0.92, 0.55, is / was) * may)
            .collect();
        self.evened(&mut gathered, 2, 0.5);
        for _ in 0..20 {
            let was = to.to_vec();
            for (r, q) in to.iter_mut().enumerate() {
                let a = &self.beside[r];
                if gathered[r] > 0.01 && !a.is_empty() {
                    let sum: Vec3 = a.iter().map(|j| was[*j as usize]).sum();
                    *q = q.lerp(sum / a.len() as f32, 0.6 * gathered[r]);
                }
            }
        }
    }
    /// A skin that is drawn is smooth: what was a crease as it hung — an armpit, once its arm is up — is not there any more. (So many times one way, then a little more the other: what is
    /// narrow goes, and the limb under it stays as thick as it is.)
    pub fn drawn(&self, to: &mut [Vec3]) {
        let mut much: Vec<f32> = wide(to, &self.triangles)
            .iter()
            .zip(&self.wide)
            .zip(&self.may)
            .map(|((is, was), may)| lisse(1.02, 1.35, is / was) * may)
            .collect();
        // (It draws on what is around it: the end of a crease goes with it.)
        for _ in 0..3 {
            let was = much.clone();
            for (m, a) in much.iter_mut().zip(&self.beside) {
                *m = a.iter().map(|j| was[*j as usize]).fold(*m, f32::max);
            }
        }
        self.evened(&mut much, 3, 0.5);
        for (m, may) in much.iter_mut().zip(&self.may) {
            *m *= may;
        }
        for by in [0.5, -0.53].repeat(12) {
            let was = to.to_vec();
            for (r, q) in to.iter_mut().enumerate() {
                let a = &self.beside[r];
                if much[r] > 0.01 && !a.is_empty() {
                    let sum: Vec3 = a.iter().map(|j| was[*j as usize]).sum();
                    *q += (sum / a.len() as f32 - was[r]) * (by * much[r]);
                }
            }
        }
    }
    /// A limb that is folded: its two parts press on one another half-way between their bones, and none goes through the other. (`hinge`: where it folds; `ways`: where its two bones go from
    /// there; `second`: how far each point goes with the second.)
    pub fn pressed(&self, to: &mut [Vec3], hinge: Vec3, ways: [Vec3; 2], second: &[f32]) {
        let [u, f] = ways.map(|w| w.normalize_or(Vec3::Y));
        // (One that is hardly bent has nothing that touches.)
        if u.dot(f) < -0.35 {
            return;
        }
        let (inwards, across) = ((u + f).normalize_or(u), (u - f).normalize_or(u));
        let aside = across.cross(inwards);
        for turn in 0..4 {
            let out: Vec<f32> = to
                .iter()
                .zip(second)
                .zip(&self.may)
                .map(|((q, w), may)| {
                    let side = 1.0 - 2.0 * w;
                    let d = *q - hinge;
                    if d.dot(inwards) < 0.0 {
                        return 0.0;
                    }
                    let high = d.dot(across) * side.signum();
                    (0.000_6 - high).clamp(0.0, 0.05) * lisse(0.0, 0.25, side.abs()) * may
                })
                .collect();
            for ((q, by), w) in to.iter_mut().zip(&out).zip(second) {
                // (What is pressed there has to go somewhere: a little of it goes to the sides.)
                let wide = (*q - hinge).dot(aside);
                let more = (wide.clamp(-0.02, 0.02) * by * 8.0).clamp(-0.004, 0.004);
                *q += across * ((1.0 - 2.0 * w).signum() * by) + aside * more;
            }
            if turn == 3 {
                break;
            }
            // (And around the bottom of the fold it gives as one.)
            let mut near = out;
            self.evened(&mut near, 2, 0.5);
            let was = to.to_vec();
            for (r, q) in to.iter_mut().enumerate() {
                let a = &self.beside[r];
                if near[r] > 0.000_1 && !a.is_empty() {
                    let sum: Vec3 = a.iter().map(|j| was[*j as usize]).sum();
                    *q = q.lerp(
                        sum / a.len() as f32,
                        0.5 * lisse(0.0, 0.002, near[r]) * self.may[r],
                    );
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A sheet of points a centimetre apart, flat, and another that folds back over it.
    fn folded() -> (Vec<Vec3>, Vec<[u32; 3]>) {
        let (n, m) = (21usize, 9usize);
        let mut p = Vec::new();
        for i in 0..n {
            for j in 0..m {
                p.push(Vec3::new(0.01 * i as f32, 0.0, 0.01 * j as f32));
            }
        }
        let mut t = Vec::new();
        for i in 0..n - 1 {
            for j in 0..m - 1 {
                let k = (i * m + j) as u32;
                let l = k + m as u32;
                t.push([k, k + 1, l]);
                t.push([l, k + 1, l + 1]);
            }
        }
        (p, t)
    }

    /// Two parts of a limb that would go through one another stop at the plane between them, and what does not touch stays where it is.
    #[test]
    fn two_sides_of_a_fold_press_and_do_not_cross() {
        let (p, t) = folded();
        let z = Zone::new((0..p.len()).collect(), &p, &t, vec![1.0; p.len()]);
        // (The first half stays; the second has turned about the middle, too far: it is a centimetre and a half through the first.)
        let second: Vec<f32> = p.iter().map(|q| f32::from(u8::from(q.x > 0.1))).collect();
        let mut to: Vec<Vec3> = p
            .iter()
            .map(|q| {
                if q.x > 0.1 {
                    Vec3::new(0.2 - q.x, -0.015, q.z)
                } else {
                    *q
                }
            })
            .collect();
        let hinge = Vec3::new(0.1, 0.0, 0.04);
        let ways = [Vec3::new(-1.0, -0.2, 0.0), Vec3::new(-1.0, 0.2, 0.0)];
        z.pressed(&mut to, hinge, ways, &second);
        let across = (ways[0].normalize() - ways[1].normalize()).normalize();
        for (q, w) in to.iter().zip(&second).filter(|(q, _)| q.x < 0.095) {
            let high = (*q - hinge).dot(across) * (1.0 - 2.0 * w);
            assert!(high > -1e-4, "{q} is {high} through");
        }
        // One that is straight.
        let mut same = p.clone();
        z.pressed(&mut same, hinge, [Vec3::NEG_X, Vec3::X], &second);
        assert_eq!(same, p);
    }

    /// What was a crease of a skin is gone once it is drawn, and a limb keeps its thickness.
    #[test]
    fn a_drawn_skin_is_smooth() {
        let (mut p, t) = folded();
        for q in p.iter_mut().filter(|q| (q.x - 0.10).abs() < 0.001) {
            q.y = 0.006;
        }
        let z = Zone::new((0..p.len()).collect(), &p, &t, vec![1.0; p.len()]);
        let high = |p: &[Vec3]| p[10 * 9 + 4].y - 0.5 * (p[9 * 9 + 4].y + p[11 * 9 + 4].y);
        let mut same = p.clone();
        z.drawn(&mut same);
        assert!((high(&same) - 0.006).abs() < 1e-6, "{}", high(&same));
        let mut more: Vec<Vec3> = p.iter().map(|q| Vec3::new(1.7 * q.x, q.y, q.z)).collect();
        z.drawn(&mut more);
        assert!(high(&more) < 0.001, "{}", high(&more));
        // (A tube that is drawn out is as wide as it was.)
        let (rings, round) = (24usize, 16usize);
        let tube: Vec<Vec3> = (0..rings * round)
            .map(|i| {
                let a = std::f32::consts::TAU * (i % round) as f32 / round as f32;
                Vec3::new(0.012 * (i / round) as f32, 0.04 * a.cos(), 0.04 * a.sin())
            })
            .collect();
        let t: Vec<[u32; 3]> = (0..(rings - 1) * round)
            .flat_map(|i| {
                let (a, b) = (i as u32, (i / round * round + (i + 1) % round) as u32);
                let n = round as u32;
                [[a, b, a + n], [b, b + n, a + n]]
            })
            .collect();
        let z = Zone::new((0..tube.len()).collect(), &tube, &t, vec![1.0; tube.len()]);
        let mut long: Vec<Vec3> = tube
            .iter()
            .map(|q| Vec3::new(1.7 * q.x, q.y, q.z))
            .collect();
        z.drawn(&mut long);
        let middle = &long[11 * round..13 * round];
        let wide = middle.iter().map(|q| q.y.hypot(q.z)).sum::<f32>() / middle.len() as f32;
        assert!((wide / 0.04 - 1.0).abs() < 0.03, "{wide}");
    }

    /// What stands out of a skin goes away where it is gathered, and stays where it is not.
    #[test]
    fn a_gathered_skin_is_smooth() {
        let (mut p, t) = folded();
        let bump = |p: &mut Vec<Vec3>| p[10 * 9 + 4].y = 0.004;
        bump(&mut p);
        let z = Zone::new((0..p.len()).collect(), &p, &t, vec![1.0; p.len()]);
        let mut same = p.clone();
        z.slid(&mut same);
        assert!((same[10 * 9 + 4].y - 0.004).abs() < 1e-6);
        let mut less: Vec<Vec3> = p.iter().map(|q| Vec3::new(0.4 * q.x, q.y, q.z)).collect();
        z.slid(&mut less);
        assert!(less[10 * 9 + 4].y < 0.001, "{}", less[10 * 9 + 4].y);
    }
}
