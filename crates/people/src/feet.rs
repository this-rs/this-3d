//! The toes. The body that was measured ends in a wedge, as if in a sock; here it gets its five toes: each a chain of round cones, along its bones, that melts into the foot. The skin
//! of the wedge is then let flow onto that shape: every point follows how far it is from it, and slides along it to stay even with its neighbours. Nothing is cut nor sewn: it is the
//! same skin, with the same picture on it.

use crate::frame::Frame;
use crate::genes::lisse;
use crate::rays::each;
use glam::{Vec2, Vec3};

/// A toe of the left foot of the ordinary body: its way from the ball to its tip, and how thick it is at each.
struct Toe {
    at: [[f32; 3]; 4],
    thick: [f32; 4],
}
const TOES: [Toe; 5] = [
    Toe {
        at: [
            [0.1735, 0.0235, 0.068],
            [0.1745, 0.0180, 0.092],
            [0.1760, 0.0140, 0.112],
            [0.1775, 0.0122, 0.1215],
        ],
        thick: [0.0145, 0.0106, 0.0118, 0.0098],
    },
    Toe {
        at: [
            [0.1925, 0.0225, 0.074],
            [0.1945, 0.0210, 0.097],
            [0.1960, 0.0165, 0.112],
            [0.1968, 0.0090, 0.1210],
        ],
        thick: [0.0092, 0.0067, 0.0070, 0.0074],
    },
    Toe {
        at: [
            [0.2075, 0.0205, 0.068],
            [0.2100, 0.0195, 0.090],
            [0.2115, 0.0155, 0.1035],
            [0.2122, 0.0086, 0.1115],
        ],
        thick: [0.0086, 0.0063, 0.0066, 0.0070],
    },
    Toe {
        at: [
            [0.2215, 0.0185, 0.060],
            [0.2245, 0.0175, 0.079],
            [0.2262, 0.0140, 0.0915],
            [0.2268, 0.0083, 0.0990],
        ],
        thick: [0.0084, 0.0061, 0.0064, 0.0068],
    },
    Toe {
        at: [
            [0.2370, 0.0165, 0.046],
            [0.2390, 0.0150, 0.064],
            [0.2408, 0.0120, 0.0755],
            [0.2412, 0.0084, 0.0820],
        ],
        thick: [0.0115, 0.0070, 0.0068, 0.0070],
    },
];
/// Behind this line, the foot is as it was measured.
const FROM: f32 = 0.030;

fn both(a: f32, b: f32, k: f32) -> f32 {
    let h = (k - (a - b).abs()).max(0.0) / k;
    a.min(b) - h * h * k * 0.25
}
fn along(q: Vec3, t: &Toe) -> f32 {
    let mut d = f32::MAX;
    for k in 0..3 {
        let (a, b) = (Vec3::from(t.at[k]), Vec3::from(t.at[k + 1]));
        let e = b - a;
        let h = ((q - a).dot(e) / e.length_squared()).clamp(0.0, 1.0);
        let r = t.thick[k] + (t.thick[k + 1] - t.thick[k]) * h;
        d = both(d, (q - a - e * h).length() - r, 0.004);
    }
    d
}
/// How far from the toes a place is, all five of them.
fn toes(q: Vec3) -> f32 {
    TOES.iter()
        .map(|t| along(q, t))
        .fold(f32::MAX, |a, b| both(a, b, 0.0009))
}

/// How far each place around the forefoot is from the wedge that was measured (under 0 inside it), on a grid.
struct Wedge {
    low: Vec3,
    many: [usize; 3],
    far: Vec<f32>,
}
const STEP: f32 = 0.002;
impl Wedge {
    fn of(p: &[Vec3], triangles: &[[u32; 3]]) -> Self {
        let t: Vec<[Vec3; 3]> = triangles
            .iter()
            .map(|t| t.map(|i| p[i as usize]))
            .filter(|t| {
                t.iter()
                    .any(|q| q.x > 0.0 && q.y < 0.12 && q.z > FROM - 0.04)
            })
            .collect();
        let low = Vec3::new(0.125, -0.02, FROM - 0.02);
        let many = [76, 46, 72];
        let far = each(many[0] * many[1] * many[2], |i| {
            let q = low
                + Vec3::new(
                    (i % many[0]) as f32,
                    (i / many[0] % many[1]) as f32,
                    (i / many[0] / many[1]) as f32,
                ) * STEP;
            let mut best = (f32::MAX, 0.0f32);
            for [a, b, c] in &t {
                let n = (*b - *a).cross(*c - *a).normalize_or(Vec3::Y);
                let near = nearest(q, *a, *b, *c);
                let d = q - near;
                let l = d.length();
                // (On an edge that two share, the one that faces it says on which side it is.)
                let s = d.dot(n) / l.max(1e-9);
                if l < best.0 - 1e-6 || (l < best.0 + 1e-6 && s.abs() > best.1.abs()) {
                    best = (l, s);
                }
            }
            best.0.copysign(best.1)
        });
        Self { low, many, far }
    }
    fn read(&self, q: Vec3) -> f32 {
        let g = (q - self.low) / STEP;
        let g = g.clamp(
            Vec3::ZERO,
            Vec3::new(
                self.many[0] as f32,
                self.many[1] as f32,
                self.many[2] as f32,
            ) - 1.001,
        );
        let (i, f) = (g.floor(), g - g.floor());
        let at = |x: usize, y: usize, z: usize| {
            self.far[(i.x as usize + x)
                + self.many[0] * ((i.y as usize + y) + self.many[1] * (i.z as usize + z))]
        };
        let mix = |a: f32, b: f32, t: f32| a + (b - a) * t;
        let y = |z: usize| {
            mix(
                mix(at(0, 0, z), at(1, 0, z), f.x),
                mix(at(0, 1, z), at(1, 1, z), f.x),
                f.y,
            )
        };
        mix(y(0), y(1), f.z)
    }
}
fn nearest(p: Vec3, a: Vec3, b: Vec3, c: Vec3) -> Vec3 {
    let (ab, ac, ap) = (b - a, c - a, p - a);
    let (d1, d2) = (ab.dot(ap), ac.dot(ap));
    if d1 <= 0.0 && d2 <= 0.0 {
        return a;
    }
    let bp = p - b;
    let (d3, d4) = (ab.dot(bp), ac.dot(bp));
    if d3 >= 0.0 && d4 <= d3 {
        return b;
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        return a + ab * (d1 / (d1 - d3));
    }
    let cp = p - c;
    let (d5, d6) = (ab.dot(cp), ac.dot(cp));
    if d6 >= 0.0 && d5 <= d6 {
        return c;
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        return a + ac * (d2 / (d2 - d6));
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
        return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
    }
    let k = 1.0 / (va + vb + vc);
    a + ab * (vb * k) + ac * (vc * k)
}

/// Whether a place of the ordinary body is of a forefoot: where points are needed closer.
pub fn fore(q: Vec3) -> bool {
    q.y < 0.09 && q.z > FROM && q.x.abs() > 0.1
}

/// How much each of these points of the ordinary body moves for it to have toes. `around`: the neighbours of each.
pub fn grown(mean: &[Vec3], around: &[Vec<u32>]) -> Vec<Vec3> {
    let f = Frame::shipped();
    let wedge = Wedge::of(&f.mean, &f.triangles);
    let mine: Vec<usize> = (0..mean.len()).filter(|i| fore(mean[*i])).collect();
    let side = |q: Vec3| Vec3::new(q.x.abs(), q.y, q.z);
    // The foot without the front of its wedge: it ends in an arc, where the toes part.
    let target = |q: Vec3| {
        let web = 0.084 - 2.5 * (q.x - 0.176).max(0.0).powi(2) - 0.2 * (q.x - 0.176).max(0.0);
        let front = q.z - web + 0.35 * (q.y - 0.012);
        let foot = -both(-wedge.read(q), -front, 0.012);
        both(foot, toes(q), 0.0045)
    };
    let mut at: Vec<Vec3> = mean.iter().map(|q| side(*q)).collect();
    const TURNS: usize = 220;
    for turn in 0..TURNS {
        let grow = lisse(0.0, 0.7 * TURNS as f32, turn as f32);
        let to = |q: Vec3| {
            let a = wedge.read(q);
            a + (target(q) - a) * grow
        };
        let was = at.clone();
        let next = each(mine.len(), |k| {
            let i = mine[k];
            let q = was[i];
            const E: f32 = 0.0006;
            let n = Vec3::new(
                to(q + Vec3::X * E) - to(q - Vec3::X * E),
                to(q + Vec3::Y * E) - to(q - Vec3::Y * E),
                to(q + Vec3::Z * E) - to(q - Vec3::Z * E),
            )
            .normalize_or(Vec3::Z);
            let middle = around[i].iter().map(|j| was[*j as usize]).sum::<Vec3>()
                / around[i].len().max(1) as f32;
            let slide = middle - q;
            let free = lisse(FROM + 0.002, FROM + 0.022, mean[i].z);
            q + ((slide - n * slide.dot(n)) * 0.55 - n * to(q).clamp(-0.0015, 0.0015) * 0.8) * free
        });
        for (i, q) in mine.iter().zip(next) {
            at[*i] = q;
        }
    }
    let mut out = vec![Vec3::ZERO; mean.len()];
    for i in mine {
        let d = at[i] - side(mean[i]);
        out[i] = Vec3::new(if mean[i].x < 0.0 { -d.x } else { d.x }, d.y, d.z);
    }
    out
}

/// Where a place of a foot that has its toes is on them.
#[derive(Debug, Clone, Copy, Default)]
pub struct Spot {
    /// How much of a nail it is on, how high it is there, how much it is of its free edge, and the groove around it.
    pub nail: f32,
    pub high: f32,
    pub free: f32,
    pub groove: f32,
    /// How near the tip of a toe (1 there), and how much on a fold over a joint.
    pub tip: f32,
    pub fold: f32,
    /// How much of the sole.
    pub sole: f32,
    /// How deep between two toes.
    pub between: f32,
}
pub fn spot(q: Vec3, n: Vec3) -> Spot {
    let q = Vec3::new(q.x.abs(), q.y, q.z);
    let mut s = Spot::default();
    if q.y > 0.09 || q.x < 0.1 {
        return s;
    }
    s.sole = lisse(-0.35, -0.75, n.y) * lisse(0.03, 0.015, q.y);
    let (k, far) = TOES
        .iter()
        .enumerate()
        .map(|(k, t)| (k, along(q, t)))
        .fold((0, f32::MAX), |a, b| if b.1 < a.1 { b } else { a });
    let next = TOES
        .iter()
        .enumerate()
        .filter(|(j, _)| *j != k)
        .map(|(_, t)| along(q, t))
        .fold(f32::MAX, f32::min);
    s.between =
        lisse(0.0035, 0.0008, next - far) * lisse(0.088, 0.098, q.z + 0.6 * (q.x - 0.186).max(0.0));
    let t = &TOES[k];
    let [_, a, b, c] = t.at.map(Vec3::from);
    if far > 0.004 || q.z < a.z - 0.012 {
        return s;
    }
    s.tip = lisse(0.020, 0.0, q.distance(c)) * lisse(0.004, 0.001, far);
    // Its nail lies over its last bone, from a little behind the tip.
    let way = (c - b).normalize();
    let up = (Vec3::Y - way * way.y).normalize();
    let across = way.cross(up);
    let d = q - c;
    let (long, wide) = if k == 0 {
        (0.0125, 0.0082)
    } else {
        (0.0068, 0.0042 - 0.0003 * k as f32)
    };
    let (u, v) = (
        d.dot(across) / wide,
        (t.thick[3] * if k == 0 { 0.62 } else { 0.42 } - d.dot(way)) / long,
    );
    if d.dot(up) > 0.0 {
        // (Round behind, nearly straight in front, a little in from the sides.)
        let e = Vec2::new(u, (v - 0.5) * 2.0);
        let r = (e.x.abs().powf(3.2) + e.y.abs().powf(3.0)).powf(1.0 / 3.1);
        let inside = (1.0 - r) * wide;
        s.nail = lisse(-0.0001, 0.0002, inside);
        s.high = 0.000_22 + 0.000_16 * (1.0 - u * u);
        s.free = lisse(0.12, 0.06, v);
        s.groove = (-((inside + 0.0002) / 0.000_38).powi(2)).exp();
    }
    for joint in [a, b] {
        let e = (q - joint).dot((c - a).normalize());
        for o in [-0.0016f32, 0.0, 0.0015] {
            s.fold += 0.5 * (-((e - o) / 0.000_4).powi(2)).exp() * lisse(0.2, 0.7, n.y);
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toes_are_apart_and_stand_on_the_ground() {
        // Between two tips, there is nothing; in each, there is flesh.
        for w in TOES.windows(2) {
            let (a, b) = (Vec3::from(w[0].at[3]), Vec3::from(w[1].at[3]));
            assert!(toes(a) < -0.005 && toes(b) < -0.005);
            assert!(toes(a.lerp(b, 0.5) + Vec3::Z * 0.006) > 0.0);
        }
        for t in &TOES {
            let low = t.at[3][1] - t.thick[3];
            assert!((0.0..0.0035).contains(&low), "{low}");
        }
        // The nail of the big toe is over it, not under.
        let c = Vec3::from(TOES[0].at[3]);
        assert!(spot(c + Vec3::new(0.0, 0.0098, -0.003), Vec3::Y).nail > 0.9);
        assert!(spot(c - Vec3::new(0.0, 0.0098, 0.003), Vec3::NEG_Y).nail < 0.1);
    }
}
