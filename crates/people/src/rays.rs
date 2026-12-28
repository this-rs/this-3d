//! What each point of a person sees of the outside, and how much flesh lies behind it: rays cast once, when the person is made. The bottom of an ear, the shadow of
//! a lid on an eye, the depth of a mouth are finer than what an engine measures on its picture.

use glam::Vec3;

struct Node {
    low: Vec3,
    high: Vec3,
    first: u32,
    many: u32,
    next: u32,
}

/// Triangles in boxes, to know quickly what a ray meets.
pub struct Tree {
    nodes: Vec<Node>,
    triangles: Vec<[Vec3; 3]>,
}

impl Tree {
    pub fn new(mut triangles: Vec<[Vec3; 3]>) -> Self {
        let mut nodes = Vec::new();
        let n = triangles.len();
        if n > 0 {
            sort(&mut nodes, &mut triangles, 0, n);
        }
        Self { nodes, triangles }
    }

    /// How far the first triangle met is, if it is nearer than `far`.
    pub fn hit(&self, o: Vec3, d: Vec3, far: f32) -> Option<f32> {
        if self.nodes.is_empty() {
            return None;
        }
        let inv = d.recip();
        let (mut stack, mut top, mut near, mut met) = ([0u32; 64], 1usize, far, None);
        while top > 0 {
            top -= 1;
            let q = &self.nodes[stack[top] as usize];
            let (a, b) = ((q.low - o) * inv, (q.high - o) * inv);
            let (enters, leaves) = (
                a.min(b).max_element().max(0.0),
                a.max(b).min_element().min(near),
            );
            if enters > leaves {
                continue;
            }
            if q.many == 0 {
                let here = stack[top];
                stack[top] = q.next;
                stack[top + 1] = here + 1;
                top += 2;
                continue;
            }
            for [p, q, r] in &self.triangles[q.first as usize..(q.first + q.many) as usize] {
                let (e, f) = (*q - *p, *r - *p);
                let h = d.cross(f);
                let det = e.dot(h);
                if det.abs() < 1e-14 {
                    continue;
                }
                let s = (o - *p) / det;
                let u = s.dot(h);
                let k = s.cross(e);
                let v = d.dot(k);
                let t = f.dot(k);
                if u >= 0.0 && v >= 0.0 && u + v <= 1.0 && t > 1e-6 && t < near {
                    near = t;
                    met = Some(t);
                }
            }
        }
        met
    }
}

fn sort(nodes: &mut Vec<Node>, t: &mut [[Vec3; 3]], first: usize, many: usize) {
    let me = nodes.len();
    let (low, high) = t
        .iter()
        .flatten()
        .fold((Vec3::MAX, Vec3::MIN), |(a, b), p| (a.min(*p), b.max(*p)));
    nodes.push(Node {
        low,
        high,
        first: first as u32,
        many: many as u32,
        next: 0,
    });
    if many <= 4 {
        return;
    }
    let e = high - low;
    let axis = if e.x > e.y && e.x > e.z {
        0
    } else if e.y > e.z {
        1
    } else {
        2
    };
    let half = many / 2;
    t.select_nth_unstable_by(half, |a, b| {
        (a[0][axis] + a[1][axis] + a[2][axis]).total_cmp(&(b[0][axis] + b[1][axis] + b[2][axis]))
    });
    let (l, r) = t.split_at_mut(half);
    nodes[me].many = 0;
    sort(nodes, l, first, half);
    nodes[me].next = nodes.len() as u32;
    sort(nodes, r, first + half, many - half);
}

/// The same work for each of `n`, shared between the cores of the machine.
pub fn each<T: Send + Clone + Default>(n: usize, f: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let mut s = vec![T::default(); n];
    // (By small shares: a corner of a picture may cost far more than another.)
    let share = (n / 256).max(1);
    let next = std::sync::Mutex::new(s.chunks_mut(share).enumerate());
    // (A `while let` would hold the lock while it works.)
    #[allow(clippy::while_let_loop)]
    std::thread::scope(|t| {
        for _ in 0..std::thread::available_parallelism().map_or(2, |c| c.get()) {
            t.spawn(|| {
                loop {
                    let Some((k, part)) = next.lock().ok().and_then(|mut n| n.next()) else {
                        break;
                    };
                    for (i, x) in part.iter_mut().enumerate() {
                        *x = f(k * share + i);
                    }
                }
            });
        }
    });
    s
}

fn frame(n: Vec3) -> (Vec3, Vec3) {
    let a = if n.y.abs() < 0.9 { Vec3::Y } else { Vec3::X };
    let t = a.cross(n).normalize();
    (t, n.cross(t))
}

/// From this point, turned towards `n`: the part of the outside that it sees (1: nothing hides it), and the mean direction of what it sees.
pub fn sky(a: &Tree, p: Vec3, n: Vec3, rays: usize, reach: f32, turn: f32) -> (f32, Vec3) {
    let (t, b) = frame(n);
    let (mut seen, mut towards) = (0.0, Vec3::ZERO);
    for i in 0..rays {
        let u = (i as f32 + 0.5) / rays as f32;
        let (s, c) = (i as f32 * 2.399_963 + turn).sin_cos();
        let d = (t * c + b * s) * u.sqrt() + n * (1.0 - u).sqrt();
        // (What is far hides less: the air between is lit.)
        let v = a
            .hit(p + n * 0.000_25, d, reach)
            .map_or(1.0, |x| (x / reach).powi(2));
        seen += v;
        towards += d * v;
    }
    (seen / rays as f32, towards.normalize_or(n))
}

/// How much flesh there is behind this point, in metres.
pub fn flesh(a: &Tree, p: Vec3, n: Vec3, far: f32) -> f32 {
    let (t, b) = frame(n);
    const K: usize = 12;
    let sum: f32 = (0..K)
        .map(|i| {
            let r = ((i as f32 + 0.5) / K as f32).sqrt() * 0.6;
            let (s, c) = (i as f32 * 2.399_963).sin_cos();
            a.hit(p - n * 0.000_25, ((t * c + b * s) * r - n).normalize(), far)
                .map_or(far, |x| x + 0.000_25)
        })
        .map(|d| 1.0 / d.max(1e-4))
        .sum();
    K as f32 / sum
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wall(z: f32, half: f32) -> Vec<[Vec3; 3]> {
        let p = |x: f32, y: f32| Vec3::new(x * half, y * half, z);
        vec![
            [p(-1.0, -1.0), p(1.0, -1.0), p(1.0, 1.0)],
            [p(-1.0, -1.0), p(1.0, 1.0), p(-1.0, 1.0)],
        ]
    }

    #[test]
    fn a_ray_meets_what_is_nearest() {
        let a = Tree::new([wall(1.0, 1.0), wall(2.0, 1.0), wall(3.0, 9.0)].concat());
        assert!(
            (a.hit(Vec3::ZERO, Vec3::Z, 10.0).unwrap() - 1.0).abs() < 1e-5
                && (a.hit(Vec3::X * 4.0, Vec3::Z, 10.0).unwrap() - 3.0).abs() < 1e-5
        );
        assert!(
            a.hit(Vec3::ZERO, Vec3::NEG_Z, 10.0).is_none()
                && a.hit(Vec3::ZERO, Vec3::Z, 0.5).is_none()
        );
    }

    #[test]
    fn a_leaf_of_flesh_is_thin_and_a_point_under_an_awning_sees_low() {
        let e = flesh(
            &Tree::new([wall(0.0, 1.0), wall(-0.003, 1.0)].concat()),
            Vec3::ZERO,
            Vec3::Z,
            0.03,
        );
        assert!((0.003..0.0042).contains(&e), "{e}");
        let awning = vec![[
            Vec3::new(-1.0, 0.01, 0.0),
            Vec3::new(1.0, 0.01, 0.0),
            Vec3::new(0.0, 0.01, 1.0),
        ]];
        let (seen, towards) = sky(&Tree::new(awning), Vec3::ZERO, Vec3::Z, 256, 1000.0, 0.0);
        assert!(
            (0.4..0.65).contains(&seen) && towards.y < -0.25,
            "{seen} {towards}"
        );
    }
}
