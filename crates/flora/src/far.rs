//! A tree that is far.
//!
//! From where a twig is a few pixels, a tree is not made of twigs any more. A few large twigs in their place would look as what they are: leaves as long as an arm. So
//! its own limbs are what it is made of there, each with the picture of one that was looked at from above ([`Tree::bough`]). On the horizon it is its own portrait
//! ([`Tree::portrait`]).

use crate::grow::Tree;
use crate::mesh::{Spray, Wood};
use crate::model::{Mesh, card};
use crate::twig::{TALL, WIDE};
use glam::{Vec2, Vec3};

/// How many texels the picture of a bough has on each side, and how many metres of a limb there are on it at most.
pub const SIDE: usize = 512;
pub const LONG: f32 = 2.4;
/// How many texels each of the three sides of a portrait has: from the south, from the east, from above.
pub const PORTRAIT: [usize; 2] = [128, 256];

/// What is seen of a tree, row after row from its lower left corner.
pub struct Picture {
    pub wide: usize,
    pub tall: usize,
    /// Four bytes a texel, as the picture of a twig has them ([`crate::twig::Twig::picture`]): which way it looks, its tissue, how much of it is covered. The bark of a limb or a
    /// stem has a tissue of 0, and a twig one of 0.05.
    pub texels: Vec<u8>,
    /// How much of the sky gets there.
    pub open: Vec<u8>,
}
impl Picture {
    /// That of a twig, which nothing is over.
    pub fn twig(texels: Vec<u8>) -> Self {
        Self {
            wide: WIDE,
            tall: TALL,
            texels,
            open: vec![255; WIDE * TALL],
        }
    }
}

/// From where it is looked at: the lower left corner of the picture, its side, its height, what comes nearer, and how many metres there are on it.
#[derive(Clone, Copy, Debug)]
struct View {
    corner: Vec3,
    side: Vec3,
    to: Vec3,
    up: Vec3,
    wide: f32,
    long: f32,
}
impl View {
    fn place(&self, p: Vec3) -> Vec3 {
        let d = p - self.corner;
        Vec3::new(
            d.dot(self.side) / self.wide,
            d.dot(self.to) / self.long,
            d.dot(self.up),
        )
    }
    fn holds(&self, s: &Spray) -> bool {
        let q = self.place(s.centre());
        (0.0..1.0).contains(&q.x) && (0.0..1.0).contains(&q.y)
    }
}

/// The texels of a triangle on a picture that is 1 wide and 1 tall, and how much of each corner there is in each.
pub(crate) fn fill(
    [wide, tall]: [usize; 2],
    p: [Vec3; 3],
    mut of: impl FnMut(usize, usize, [f32; 3]),
) {
    let size = Vec2::new(wide as f32, tall as f32);
    let q = p.map(|p| Vec2::new(p.x, p.y) * size);
    let (low, high) = (q[0].min(q[1]).min(q[2]), q[0].max(q[1]).max(q[2]));
    let whole = (q[1] - q[0]).perp_dot(q[2] - q[0]);
    if whole.abs() < 1e-6 || high.min_element() < 0.0 {
        return;
    }
    let (low, high) = (low.max(Vec2::ZERO), high.min(size - 1.0));
    for y in low.y as usize..=high.y as usize {
        for x in low.x as usize..=high.x as usize {
            let c = Vec2::new(x as f32 + 0.5, y as f32 + 0.5);
            let a = (q[1] - c).perp_dot(q[2] - c) / whole;
            let b = (q[2] - c).perp_dot(q[0] - c) / whole;
            if a >= 0.0 && b >= 0.0 && a + b <= 1.0 {
                of(x, y, [a, b, 1.0 - a - b]);
            }
        }
    }
}

/// A part of a limb, or a whole one, with all that it bears.
pub(crate) struct Bough {
    pub centre: Vec3,
    /// Its side, where it goes, and what is over it.
    pub axes: [Vec3; 3],
    /// How far it reaches along each of them.
    pub size: Vec3,
    /// How many square metres its sprays are, each as long as it is and half as wide.
    pub leaves: f32,
}
/// What of a place is hidden by leaves that lie anywhere in it (Beer and Lambert).
pub(crate) fn hidden(leaves: f32, place: f32) -> f32 {
    1.0 - (-leaves / place).exp()
}
/// Family by family (spruce, beech, pine): what a spray hides of its length by half its breadth.
const HIDES: [f32; 3] = [0.80, 0.75, 0.85];

impl Tree {
    /// Its crown in boughs, as short as `many` of them allow.
    pub(crate) fn boughs(&self, sprays: &[Spray], many: usize) -> Vec<Bough> {
        let mut long = 0.8;
        loop {
            let of = self.cut(sprays, long);
            let mut ids: Vec<_> = of.clone();
            ids.sort_unstable();
            ids.dedup();
            if ids.len() <= many || long > 40.0 {
                let own = |id| (of.iter().zip(sprays)).filter(move |p| *p.0 == id);
                let shape = |id: &(usize, usize)| self.shape(id.0, own(*id).map(|p| p.1));
                return ids.iter().map(shape).collect();
            }
            long *= 1.12;
        }
    }

    /// Which bough each spray is on, when none is much longer than `long`: an axis, and how many lengths from its end. A short axis is a part of what bears it, but a
    /// limb is never one of the stem.
    fn cut(&self, sprays: &[Spray], long: f32) -> Vec<(usize, usize)> {
        let ahead: Vec<Vec<f32>> = (self.axes.iter())
            .map(|a| {
                let mut left: f32 = a.points.windows(2).map(|p| p[0].distance(p[1])).sum();
                let mut of = vec![left];
                for p in a.points.windows(2) {
                    left -= p[0].distance(p[1]);
                    of.push(left.max(0.0));
                }
                of
            })
            .collect();
        (sprays.iter())
            .map(|s| {
                let mut k = s.axis;
                let points = &self.axes[k].points;
                let far = |i: &usize| points[*i].distance_squared(s.centre());
                let near = (0..points.len())
                    .min_by(|a, b| far(a).total_cmp(&far(b)))
                    .unwrap();
                let mut left = ahead[k][near];
                while let Some((on, shoot, _)) = self.axes[k].on {
                    if on == 0 || ahead[k][0] > 0.5 * long {
                        break;
                    }
                    left = ahead[on][(shoot + 1).min(ahead[on].len() - 1)];
                    k = on;
                }
                (k, (left / long) as usize)
            })
            .collect()
    }

    /// How a bough lies that is on this axis and bears these.
    fn shape<'a>(&self, axis: usize, own: impl Iterator<Item = &'a Spray>) -> Bough {
        let own: Vec<&Spray> = own.collect();
        let n = own.len() as f32;
        let mean = own.iter().map(|s| s.centre()).sum::<Vec3>() / n;
        let points = &self.axes[axis].points;
        let near = |p: &&Vec3| p.distance_squared(mean);
        let i = (0..points.len())
            .min_by(|a, b| near(&&points[*a]).total_cmp(&near(&&points[*b])))
            .unwrap();
        let (before, after) = (i.saturating_sub(2), (i + 2).min(points.len() - 1));
        let to = (points[after] - points[before]).normalize_or(Vec3::Y);
        // It lies as its leaves do, which is flatter than its wood.
        let faces = own.iter().map(|s| {
            let n = s.across.cross(s.along);
            if n.y < 0.0 { -n } else { n }
        });
        let up = faces.sum::<Vec3>().normalize_or(Vec3::Y);
        let side = to.cross(up).normalize_or(to.any_orthonormal_vector());
        let axes = [side, up.cross(side), up];
        // Its middle and its reach, but for the few that stand out furthest.
        let spans = axes.map(|d| {
            let mut at: Vec<f32> = own
                .iter()
                .flat_map(|s| [s.foot.dot(d), (s.foot + s.along).dot(d)])
                .collect();
            at.sort_by(f32::total_cmp);
            let few = at.len() / 25;
            let (low, high) = (at[few], at[at.len() - 1 - few]);
            (0.5 * (low + high), high - low + 0.10)
        });
        Bough {
            centre: (0..3).map(|k| axes[k] * spans[k].0).sum(),
            axes,
            size: Vec3::from(spans.map(|s| s.1)),
            leaves: (own.iter().map(|s| s.along.length() * s.across.length())).sum(),
        }
    }

    /// Which limb of the stem bears each axis, if one does.
    fn limbs(&self) -> Vec<Option<usize>> {
        (0..self.axes.len())
            .map(|mut k| {
                while let Some((on, ..)) = self.axes[k].on {
                    if on == 0 {
                        return Some(k);
                    }
                    k = on;
                }
                None
            })
            .collect()
    }

    /// The limb that has most on its last metres, and those metres from above.
    fn limb(&self, sprays: &[Spray], limbs: &[Option<usize>]) -> (usize, View) {
        let ends = self.axes.iter().enumerate().filter(|(_, a)| {
            a.on.is_some_and(|on| on.0 == 0) && a.alive() && !a.gone && a.points.len() > 2
        });
        let views = ends.map(|(axis, a)| {
            let end = *a.points.last().unwrap();
            let mut back = a.points.iter().rev();
            let from = *back
                .find(|p| p.distance(end) > 0.92 * LONG)
                .unwrap_or(&a.points[0]);
            let long = (from.distance(end) / 0.92).min(LONG);
            let to = (end - from).normalize_or(Vec3::X);
            let side = to.cross(Vec3::Y).normalize_or(Vec3::X);
            let view = View {
                corner: end - 0.94 * long * to - 0.5 * long * side,
                side,
                to,
                up: side.cross(to),
                wide: long,
                long,
            };
            (axis, view)
        });
        let on = |axis: usize| (sprays.iter()).filter(move |s| limbs[s.axis] == Some(axis));
        let (axis, mut view) = views
            .filter(|(_, v)| v.long > 0.5 * LONG)
            .max_by_key(|(axis, v)| on(*axis).filter(|s| v.holds(s)).count())
            .expect("a tree without a limb");
        // No wider than what is on it, but for the few that stand out furthest.
        let middle = view.corner + 0.5 * view.wide * view.side;
        let mut aside: Vec<f32> = on(axis)
            .filter(|s| view.holds(s))
            .map(|s| (s.foot + s.along - middle).dot(view.side).abs())
            .collect();
        aside.sort_by(f32::total_cmp);
        view.wide = (2.0 * aside[aside.len() * 24 / 25] + 0.10).clamp(0.4 * view.long, view.long);
        view.corner = middle - 0.5 * view.wide * view.side;
        (axis, view)
    }

    /// Its crown in about so many boughs. Each is two cuts through it with the picture of a bough of its family on both: one lies as it does, and one stands. One that hides
    /// less of its place than the picture does of its own is smaller.
    pub fn crown(&self, family: usize, bough: &Picture, many: usize) -> Mesh {
        let sprays = self.sprays();
        let sky = crate::model::sky(&sprays);
        let core = sprays.iter().map(|s| s.centre()).sum::<Vec3>() / sprays.len().max(1) as f32;
        let full = bough.texels.chunks(4).filter(|t| t[3] > 127).count() as f32
            / (bough.wide * bough.tall) as f32;
        let mut mesh = Mesh::default();
        for bough in self.boughs(&sprays, many) {
            let [side, to, up] = bough.axes;
            let (wide, long, thick) = (bough.size.x, bough.size.y, bough.size.z);
            let open = sky(bough.centre);
            // Its leaves lie more than they stand.
            for (across, wide, over, seen) in [(side, wide, up, 1.0), (up, thick, side, 0.7)] {
                let hides = hidden(seen * HIDES[family] * bough.leaves, wide * long);
                let less = (hides / full).min(1.8).sqrt();
                let first = mesh.at.len() as u32;
                for (x, t) in [(0.0f32, 0.0f32), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)] {
                    let p = bough.centre
                        + less * (across * (wide * (x - 0.5)) + to * (long * (t - 0.5)));
                    let away = (p - core).normalize_or(Vec3::Y);
                    let face = if over.dot(away) < 0.0 { -over } else { over };
                    mesh.at.push(p);
                    mesh.normal
                        .push((0.72 * away + 0.35 * face + 0.15 * Vec3::Y).normalize_or(Vec3::Y));
                    mesh.uv.push(Vec2::new(x, t));
                    mesh.open.push(open);
                }
                mesh.index.extend([0, 1, 2, 0, 2, 3].map(|i| first + i));
            }
        }
        mesh
    }

    /// The end of its fullest limb from above, [`SIDE`] by [`SIDE`]. `twig` is the picture of a twig of its family.
    pub fn bough(&self, family: usize, twig: &[u8]) -> Picture {
        let sprays = self.sprays();
        let limbs = self.limbs();
        let (axis, view) = self.limb(&sprays, &limbs);
        let own = |on: usize| limbs[on] == Some(axis);
        let wood: Vec<Wood> = self.wood().into_iter().filter(|w| own(w.axis)).collect();
        let sprays: Vec<Spray> = (sprays.into_iter())
            .filter(|s| own(s.axis) && view.holds(s))
            .collect();
        look(&view, [SIDE; 2], 2, &wood, &sprays, &|_| 1.0, family, twig)
    }

    /// All of it from the south, from the east and from above, one picture beside the other ([`PORTRAIT`]), and the three cards that they go on.
    pub fn portrait(&self, family: usize, twig: &[u8]) -> (Picture, Mesh) {
        let (sprays, wood) = (self.sprays(), self.wood());
        let sky = crate::model::sky(&sprays);
        let core = sprays.iter().map(|s| s.centre()).sum::<Vec3>() / sprays.len().max(1) as f32;
        let reach = |d: Vec3| {
            let ends = sprays.iter().flat_map(|s| [s.foot, s.foot + s.along]);
            ends.fold((-0.3f32, 0.3f32), |r, p| {
                (r.0.min(p.dot(d) - 0.15), r.1.max(p.dot(d) + 0.15))
            })
        };
        let [wide, tall] = PORTRAIT;
        let mut all = Picture {
            wide: 3 * wide,
            tall,
            texels: vec![0; 3 * wide * tall * 4],
            open: vec![0; 3 * wide * tall],
        };
        let mut mesh = Mesh::default();
        for (k, [side, to]) in [[Vec3::X, Vec3::Y], [-Vec3::Z, Vec3::Y], [Vec3::X, -Vec3::Z]]
            .into_iter()
            .enumerate()
        {
            let up = side.cross(to);
            let (across, along) = (reach(side), reach(to));
            let low = if k < 2 { 0.0 } else { along.0 };
            let view = View {
                corner: across.0 * side + low * to + if k < 2 { 0.0 } else { core.y } * up,
                side,
                to,
                up,
                wide: across.1 - across.0,
                long: along.1 - low,
            };
            let one = look(&view, PORTRAIT, 3, &wood, &sprays, &sky, family, twig);
            for row in 0..tall {
                let at = row * 3 * wide + k * wide;
                let own = row * wide..(row + 1) * wide;
                all.open[at..at + wide].copy_from_slice(&one.open[own.clone()]);
                all.texels[4 * at..4 * (at + wide)]
                    .copy_from_slice(&one.texels[4 * own.start..4 * own.end]);
            }
            let first = mesh.at.len() as u32;
            for (x, t) in [(0.0f32, 0.0f32), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)] {
                let p = view.corner + x * view.wide * side + t * view.long * to;
                let away = (p - core).normalize_or(Vec3::Y);
                mesh.at.push(p);
                mesh.normal.push((0.8 * away + 0.35 * Vec3::Y).normalize());
                mesh.uv.push(Vec2::new((k as f32 + x) / 3.0, t));
                mesh.open.push(1.0);
            }
            mesh.index.extend([0, 1, 2, 0, 2, 3].map(|i| first + i));
        }
        (all, mesh)
    }
}

/// What is seen of this wood and of these sprays, `finer` times finer than it is written.
#[allow(clippy::too_many_arguments)]
fn look(
    view: &View,
    size: [usize; 2],
    finer: usize,
    wood: &[Wood],
    sprays: &[Spray],
    sky: &dyn Fn(Vec3) -> f32,
    family: usize,
    twig: &[u8],
) -> Picture {
    let fine = size.map(|n| n * finer);
    // How near what is seen there is, which way it looks (to the side, along), its tissue, and how open it is.
    let mut deep = vec![f32::MIN; fine[0] * fine[1]];
    let mut what = vec![[0.0f32; 4]; fine[0] * fine[1]];
    let metres = Vec2::new(view.wide, view.long);
    // Nothing is thinner than what can be seen of it.
    let least = 0.7 * (metres.y / fine[1] as f32).max(0.005);
    for pair in wood.iter().flat_map(|w| w.line.windows(2)) {
        let (a, b) = (view.place(pair[0].0), view.place(pair[1].0));
        let d = (Vec2::new(b.x - a.x, b.y - a.y) * metres).normalize_or(Vec2::Y);
        let aside = Vec3::new(d.y, -d.x, 0.0);
        let half = [pair[0].1, pair[1].1].map(|r| {
            let r = r.max(least);
            Vec3::new(aside.x * r / metres.x, aside.y * r / metres.y, 0.0)
        });
        let quad = [a - half[0], a + half[0], b + half[1], b - half[1]];
        let tissue = if pair[0].1 > 0.012 { 0.0 } else { 0.05 };
        let open = sky(0.5 * (pair[0].0 + pair[1].0));
        for (t, over) in [
            ([0, 1, 2], [-1.0, 1.0, 1.0]),
            ([0, 2, 3], [-1.0, 1.0, -1.0]),
        ] {
            let p = t.map(|k: usize| quad[k]);
            fill(fine, p, |x, y, w| {
                let round: f32 = (0..3).map(|k| 0.8 * w[k] * over[k]).sum();
                let z: f32 = (0..3).map(|k| w[k] * p[k].z).sum::<f32>() + pair[0].1;
                let k = y * fine[0] + x;
                if z > deep[k] {
                    deep[k] = z;
                    what[k] = [aside.x * round, aside.y * round, tissue, open];
                }
            });
        }
    }
    let mut mesh = Mesh::default();
    for s in sprays {
        card(&mut mesh, s, family, 1.0, true, Vec3::ZERO, sky(s.centre()));
    }
    for t in mesh.index.chunks(3) {
        let t = [t[0], t[1], t[2]].map(|i| i as usize);
        let (at, uv) = (t.map(|i| mesh.at[i]), t.map(|i| mesh.uv[i]));
        // Where the picture of the twig goes on that triangle.
        let (e, f) = (at[1] - at[0], at[2] - at[0]);
        let (g, h) = (uv[1] - uv[0], uv[2] - uv[0]);
        let whole = g.perp_dot(h);
        if whole.abs() < 1e-9 {
            continue;
        }
        let across = ((e * h.y - f * g.y) / whole).normalize_or(view.side);
        let along = ((f * g.x - e * h.x) / whole).normalize_or(view.to);
        let mut face = across.cross(along);
        if face.dot(view.up) < 0.0 {
            face = -face;
        }
        let p = at.map(|p| view.place(p));
        fill(fine, p, |x, y, w| {
            let q: Vec2 = (0..3).map(|k| w[k] * uv[k]).sum();
            let (i, j) = ((q.x * WIDE as f32) as usize, (q.y * TALL as f32) as usize);
            let from = 4 * (j.min(TALL - 1) * WIDE + i.min(WIDE - 1));
            let cover = twig[from + 3] as f32;
            let z: f32 = (0..3).map(|k| w[k] * p[k].z).sum();
            let k = y * fine[0] + x;
            if cover < 110.0 || z < deep[k] {
                return;
            }
            let of = |c: usize| twig[from + c] as f32 / cover;
            let lean = (2.0 * of(0) - 1.0, 2.0 * of(1) - 1.0);
            let over = (1.0 - lean.0 * lean.0 - lean.1 * lean.1).max(0.05).sqrt();
            let n = (across * lean.0 + along * lean.1 + face * over).normalize_or(face);
            deep[k] = z;
            what[k] = [n.dot(view.side), n.dot(view.to), of(2), mesh.open[t[0]]];
        });
    }
    let share = 1.0 / (finer * finer) as f32;
    let mut out = Picture {
        wide: size[0],
        tall: size[1],
        texels: Vec::with_capacity(4 * size[0] * size[1]),
        open: Vec::with_capacity(size[0] * size[1]),
    };
    for k in 0..size[0] * size[1] {
        let mut sum = [0.0f32; 5];
        for c in 0..finer * finer {
            let x = (k % size[0]) * finer + c % finer;
            let m = ((k / size[0]) * finer + c / finer) * fine[0] + x;
            if deep[m] > f32::MIN {
                let [x, y, tissue, open] = what[m];
                let own = [0.5 + 0.5 * x, 0.5 + 0.5 * y, tissue, 1.0, open];
                (sum.iter_mut().zip(own)).for_each(|(s, v)| *s += share * v);
            }
        }
        out.open
            .push((255.0 * sum[4] / sum[3].max(1e-3)).min(255.0).round() as u8);
        (out.texels).extend([0, 1, 2, 3].map(|c| (255.0 * sum[c]).round() as u8));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stand::stand;
    use crate::twig;

    /// It is a limb: wood comes in at its foot, it bears more in its middle than at its end, and it is neither bare nor a sheet.
    #[test]
    fn a_limb_from_above() {
        let leaves = twig::leaves().map(|l| l.picture(64, 96));
        for which in [4usize, 10, 16] {
            let one = &stand()[which];
            let twig = twig::twig(one.family).picture(&leaves);
            let texels = one.grown().bough(one.family, &twig).texels;
            let covered = |rows: std::ops::Range<usize>| {
                let n = rows.len() * SIDE;
                let of = texels[4 * SIDE * rows.start..4 * SIDE * rows.end].chunks(4);
                of.filter(|t| t[3] > 127).count() as f32 / n as f32
            };
            let all = covered(0..SIDE);
            assert!((0.10..0.85).contains(&all), "{which}: {all} of it");
            let (end, middle) = (
                covered(SIDE * 96 / 100..SIDE),
                covered(SIDE * 3 / 10..SIDE * 7 / 10),
            );
            assert!(end < 0.6 * middle, "{which}: {end} after {middle}");
            let wood = |t: &[u8]| t[3] > 200 && (t[2] as f32) < 0.09 * t[3] as f32;
            assert!(texels[..4 * SIDE * SIDE / 3].chunks(4).any(wood));
            // What looks to the side is as much on one as on the other.
            let lean: f32 = (texels.chunks(4))
                .map(|t| t[0] as f32 - 0.5 * t[3] as f32)
                .sum();
            let sum: f32 = texels.chunks(4).map(|t| t[3] as f32).sum();
            assert!(lean.abs() < 0.12 * sum, "{which}: {}", lean / sum);
        }
    }
}
