//! A tree that is far.
//!
//! From where a twig is a few pixels, a tree cannot have ten thousand of them, and a few large ones in their place would look as what they are: leaves as long as an arm.
//! So what it has there is its own portrait: its leaves and its twigs as they are seen from two sides ([`Tree::portrait`]), around the stem and the limbs of its model.

use crate::grow::Tree;
use crate::mesh::{Spray, Wood};
use crate::model::{Mesh, card, straight};
use crate::twig::{TALL, WIDE};
use glam::{Vec2, Vec3};

/// How many texels each of the two sides of a portrait has: from the south, and from the east.
pub const PORTRAIT: [usize; 2] = [256, 512];
/// How far its cards are from the middle of its stem at most, in metres.
const BESIDE: f32 = 0.10;
/// The radius of the thickest wood that is on it, in metres. What is thicker is left to a model without leaves.
pub const THIN: f32 = 0.05;

/// What is seen of a tree, row after row from its lower left corner.
pub struct Picture {
    pub wide: usize,
    pub tall: usize,
    /// Four bytes a texel, as the picture of a twig has them ([`crate::twig::Twig::picture`]): which way it looks, its tissue, how much of it is covered.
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

impl Tree {
    /// Its leaves and its thin wood from the south and from the east, one picture beside the other ([`PORTRAIT`]), and the two cards that they go on. `twig` is the picture of
    /// a twig of its family.
    pub fn portrait(&self, family: usize, twig: &[u8]) -> (Picture, Mesh) {
        let (sprays, mut wood) = (self.sprays(), self.wood());
        for w in &mut wood {
            // One point more, so that it starts inside what is left out.
            let thick = w.line.iter().take_while(|p| p.1 > THIN).count();
            w.line.drain(..thick.saturating_sub(1));
        }
        let sky = crate::model::sky(&sprays);
        let core = sprays.iter().map(|s| s.centre()).sum::<Vec3>() / sprays.len().max(1) as f32;
        let reach = |d: Vec3| {
            let ends = sprays.iter().flat_map(|s| [s.foot, s.foot + s.along]);
            ends.fold((-0.3f32, 0.3f32), |r, p| {
                (r.0.min(p.dot(d) - 0.15), r.1.max(p.dot(d) + 0.15))
            })
        };
        // As few points of the stem as leave it where it is, each over the last one, and one at the height of its last leaves.
        let long = reach(Vec3::Y).1;
        let line: Vec<_> = self.axes[0].points.iter().map(|p| (*p, 1.0)).collect();
        let line = straight(&line, BESIDE);
        let mut stem = vec![Vec3::ZERO];
        for (p, _) in &line {
            if p.y > stem[stem.len() - 1].y + 0.05 && p.y < long - 0.05 {
                stem.push(*p);
            }
        }
        // Where the stem is at that height, or its tip where that is lower.
        let over = line.windows(2).find(|w| w[1].0.y >= long);
        stem.push(over.map_or(line[line.len() - 1].0.with_y(long), |w| {
            let (a, b) = (w[0].0, w[1].0);
            a.lerp(b, (long - a.y) / (b.y - a.y).max(1e-6)).with_y(long)
        }));
        let mut mesh = Mesh::default();
        let seen = [Vec3::X, -Vec3::Z].map(|side| {
            let (low, high) = reach(side);
            let view = View {
                corner: low * side,
                side,
                to: Vec3::Y,
                up: side.cross(Vec3::Y),
                wide: high - low,
                long,
            };
            // As deep everywhere as the stem is at that height: from the side too, its crown is around it.
            let first = mesh.at.len() as u32;
            for (row, middle) in stem.iter().enumerate() {
                let t = middle.y / long;
                let deep = view.up * middle.dot(view.up);
                for x in [0.0, 1.0] {
                    let p = view.corner + x * view.wide * side + middle.y * Vec3::Y + deep;
                    let away = (p - core).normalize_or(Vec3::Y);
                    mesh.at.push(p);
                    mesh.normal.push((0.8 * away + 0.35 * Vec3::Y).normalize());
                    mesh.uv
                        .push(Vec2::new(if first > 0 { 0.5 } else { 0.0 } + 0.5 * x, t));
                    mesh.open.push(1.0);
                }
                if row > 0 {
                    let i = first + 2 * row as u32;
                    mesh.index.extend([i - 2, i - 1, i + 1, i - 2, i + 1, i]);
                }
            }
            look(&view, PORTRAIT, 3, &wood, &sprays, &sky, family, twig)
        });
        (beside(&seen), mesh)
    }
}

/// Pictures as tall as each other, one beside the other.
fn beside(all: &[Picture]) -> Picture {
    let (wide, tall) = (all.iter().map(|p| p.wide).sum(), all[0].tall);
    let rows =
        || (0..tall).flat_map(|j| all.iter().map(move |p| (p, j * p.wide..(j + 1) * p.wide)));
    Picture {
        wide,
        tall,
        texels: rows()
            .flat_map(|(p, r)| &p.texels[4 * r.start..4 * r.end])
            .copied()
            .collect(),
        open: rows().flat_map(|(p, r)| &p.open[r]).copied().collect(),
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
                    what[k] = [aside.x * round, aside.y * round, 0.05, open];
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

    /// The cards of a portrait go where its stem goes, also between two of their points.
    #[test]
    fn cards_that_bend_with_the_stem() {
        for which in 0..18 {
            let one = &stand()[which];
            let tree = one.grown();
            let small = crate::twig::leaves().map(|l| l.picture(64, 96));
            let twig = crate::twig::twig(one.family).picture(&small);
            let cards = tree.portrait(one.family, &twig).1;
            let half = cards.at.len() / 2;
            assert!(cards.index.len() / 3 < 80, "{which}: {}", cards.index.len());
            // How deep the first card is, and how far to the side the second one: where the stem is for both.
            let rows: Vec<Vec3> = (cards.at[..half].iter().step_by(2))
                .zip(cards.at[half..].iter().step_by(2))
                .map(|(south, east)| Vec3::new(east.x, south.y, south.z))
                .collect();
            assert!(rows.windows(2).all(|r| r[1].y > r[0].y));
            for p in self::along(&tree.axes[0].points) {
                let i = rows
                    .partition_point(|r| r.y <= p.y)
                    .clamp(1, rows.len() - 1);
                let (a, b) = (rows[i - 1], rows[i]);
                let at = a.lerp(b, ((p.y - a.y) / (b.y - a.y)).clamp(0.0, 1.0));
                let off = (at - p).with_y(0.0).length();
                assert!(off < 0.16, "{which}: {off} m beside the stem at {}", p.y);
            }
        }
    }
    fn along(points: &[Vec3]) -> Vec<Vec3> {
        let between = |w: &[Vec3]| [0.0, 0.25, 0.5, 0.75, 1.0].map(|t| w[0].lerp(w[1], t));
        points.windows(2).flat_map(between).collect()
    }
}
