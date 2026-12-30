//! A grown tree as triangles that any renderer can draw: its wood with its roots, and its twigs as pictures of what stands on them ([`crate::twig`]).
//!
//! Nadir makes its own from the lines and the sprays that [`crate::pack`] writes, for its shaders know more of a leaf than a common one does. What is here is for
//! everything else, including a file (with the `glb` feature), a game or an engine scene.

use crate::far::THIN;
use crate::grow::Tree;
use crate::light::Canopy;
use crate::mesh::Spray;
use crate::root::{BARK, flares};
use crate::twig::{BESIDE, CENTRE, END, HANG, SCALE, TALL, WIDE};
use glam::{Vec2, Vec3};
use std::f32::consts::TAU;

/// How much of a tree there is to be seen.
#[derive(Clone, Copy, Debug)]
pub struct Detail {
    /// How wide the triangles of its foot are, in radii of the stem. None: no roots, for one that is far away.
    pub foot: Option<f32>,
    /// How round its wood is: 1 is as round as beside it.
    pub round: f32,
    /// How thick what is drawn of its wood is at least, in metres (radius).
    pub least: f32,
    /// How far what is drawn of its wood may stray from it, in metres: a limb that is almost straight needs few points.
    pub strays: f32,
    /// How many of its sprays there are at most. Fewer of them are larger, and cover as much. With none, they are on its portrait.
    pub sprays: usize,
    /// Whether a spray hangs down to its sides, or is flat.
    pub folded: bool,
}
/// From beside it to the horizon. The last two have no leaves: those are on its portrait ([`Tree::portrait`]).
pub const DETAILS: [Detail; 4] = [
    Detail {
        foot: Some(0.24),
        round: 0.9,
        least: 0.009,
        strays: 0.003,
        sprays: 12000,
        folded: true,
    },
    Detail {
        foot: Some(0.45),
        round: 0.5,
        least: 0.030,
        strays: 0.015,
        sprays: 2200,
        folded: false,
    },
    Detail {
        foot: None,
        round: 0.35,
        least: THIN,
        strays: 0.06,
        sprays: 0,
        folded: false,
    },
    Detail {
        foot: None,
        round: 0.14,
        least: 0.12,
        strays: 0.30,
        sprays: 0,
        folded: false,
    },
];

#[derive(Clone, Debug, Default)]
pub struct Mesh {
    pub at: Vec<Vec3>,
    pub normal: Vec<Vec3>,
    /// On the wood: pictures of the bark around it, and up it. On the leaves: from the lower left corner of the picture of the twig, or of the bough.
    pub uv: Vec<Vec2>,
    /// How much of the sky gets there, from 0 to 1.
    pub open: Vec<f32>,
    pub index: Vec<u32>,
}
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub wood: Mesh,
    pub leaves: Mesh,
    /// How many numbers of `wood.index`, from the first on, are the triangles of its foot: on a slope that goes with the ground, and what is over it stands up.
    pub foot: usize,
}
impl Model {
    pub fn triangles(&self) -> usize {
        (self.wood.index.len() + self.leaves.index.len()) / 3
    }
}

/// Family by family (spruce, beech, pine): how much wider than its tuft of leaves the piece of the picture is that a stretch takes, and how much further along its outer
/// edge is than its middle, for a cut goes between two leaves and not through one.
const SPREAD: [f32; 3] = [1.28, 1.0, 1.30];
const RISE: [f32; 3] = [0.72, 0.72, 1.2];

/// How much of the sky gets to a place in a crown, from 0 to 1.
pub(crate) fn sky(sprays: &[Spray]) -> impl Fn(Vec3) -> f32 {
    let leaves = (sprays.iter()).map(|s| (s.centre(), 2.0 * s.along.length() * s.across.length()));
    let canopy = Canopy::new(0.4, leaves);
    move |p| {
        let six = (0..6).map(|k| {
            let turn = k as f32 * TAU / 6.0;
            Vec3::new(turn.cos(), 0.6, turn.sin()).normalize()
        });
        (0.4 * canopy.through(p, Vec3::Y) + 0.1 * six.map(|d| canopy.through(p, d)).sum::<f32>())
            .powf(0.7)
    }
}

/// Invariant: 0 <= wanted <= remaining. Each call consumes one candidate,
/// and selecting consumes exactly one unit of budget. No draw when the
/// decision is forced; at remaining == 0, wanted must be 0.
struct SpraySelection {
    remaining: usize,
    wanted: usize,
    dice: crate::Dice,
}
impl SpraySelection {
    fn new(total: usize, cap: usize, seed: u64) -> Self {
        Self {
            remaining: total,
            wanted: cap.min(total),
            dice: crate::Dice::new(seed),
        }
    }

    fn next(&mut self) -> bool {
        if self.remaining == 0 {
            return false;
        }
        let take = self.wanted != 0
            && (self.wanted == self.remaining || self.dice.below(self.remaining) < self.wanted);
        self.remaining -= 1;
        if take {
            self.wanted -= 1;
        }
        take
    }
}

impl Tree {
    /// `family`: that of its twig ([`crate::twig::twig`]). `seed`: that of its roots.
    pub fn model(&self, family: usize, seed: u64, detail: &Detail) -> Model {
        let sprays = self.sprays();
        let sky = sky(&sprays);
        let mut out = Model::default();
        out.foot = self.timber(&mut out.wood, seed, detail, &sky);

        // The middle of the crown, that its leaves look away from: lit, it is one thing and not ten thousand cards.
        let core = sprays.iter().map(|s| s.centre()).sum::<Vec3>() / sprays.len().max(1) as f32;
        let count = detail.sprays.min(sprays.len());
        if count == 0 {
            return out;
        }
        let grown = (count as f32 / sprays.len() as f32).sqrt().recip();
        let mut chosen = SpraySelection::new(sprays.len(), count, seed ^ 0x5147);
        // Algorithm S, without replacement. Forced decisions are integer
        // invariants, not probabilistic endpoints rounded to f32.
        for s in &sprays {
            if !chosen.next() {
                if chosen.wanted == 0 {
                    break;
                }
                continue;
            }
            let open = sky(s.centre());
            card(&mut out.leaves, s, family, grown, detail.folded, core, open);
        }
        debug_assert_eq!(chosen.wanted, 0);
        out
    }

    /// Says how many corners the foot has.
    fn timber(
        &self,
        mesh: &mut Mesh,
        seed: u64,
        detail: &Detail,
        sky: &dyn Fn(Vec3) -> f32,
    ) -> usize {
        let foot = self.foot(seed);
        let mut top = f32::MIN;
        if let Some(cell) = detail.foot {
            let skin = foot.skin(cell * foot.thick(), 0.25);
            top = foot.top();
            let light = sky(Vec3::Y * 0.5 * top);
            // Here a place has one bark: that of which there is more on its triangle.
            let mut twin = std::collections::HashMap::new();
            for t in skin.index.chunks(3) {
                let of = (t.iter().map(|&i| skin.blend[i as usize]).sum::<f32>() > 1.5) as usize;
                for &i in t {
                    mesh.index.push(*twin.entry((i, of)).or_insert_with(|| {
                        let k = i as usize;
                        mesh.at.push(skin.at[k]);
                        mesh.normal.push(skin.normal[k]);
                        mesh.uv.push(skin.bark[k][of]);
                        mesh.open.push(skin.open[k] * light);
                        mesh.at.len() as u32 - 1
                    }));
                }
            }
        }
        let corners = mesh.index.len();
        let stem = self.axes[0].radius(0);
        for wood in self.wood() {
            let trunk = wood.axis == 0;
            let base = wood.line[0].1;
            if base < detail.least || wood.line.len() < 2 {
                continue;
            }
            let mut line = wood.line.clone();
            if trunk {
                // Its foot is there already, and it goes on from inside of that; or it goes into the ground.
                let from = if detail.foot.is_some() {
                    top - 0.3 * stem
                } else {
                    -0.3
                };
                let k = line
                    .partition_point(|p| p.0.y <= from)
                    .clamp(1, line.len() - 1);
                let (a, b) = (line[k - 1], line[k]);
                let t = (from - a.0.y) / (b.0.y - a.0.y).max(1e-3);
                line.splice(..k, [(a.0.lerp(b.0, t), a.1 + (b.1 - a.1) * t.max(0.0))]);
                if detail.foot.is_none() {
                    line.insert(1, (Vec3::Y * 0.02, stem));
                    line.insert(2, (Vec3::Y * 1.2 * stem, stem));
                    line.dedup_by(|b, a| b.0.y <= a.0.y);
                }
                line.iter_mut().for_each(|p| {
                    p.1 *= flares(p.0.y, stem)
                        * if detail.foot.is_none() {
                            1.0 + 0.5 * (-p.0.y.max(0.0) / (0.6 * stem)).exp()
                        } else {
                            1.0
                        }
                });
            }
            let line = straight(&line, detail.strays);
            let sides = ((detail.round * (2.4 + (base * 900.0).sqrt())).round() as u32)
                .clamp(3, if trunk { 24 } else { 9 });
            let around = tiles(base);
            let mut side = Vec3::X;
            let mut run = if trunk {
                line[0].0.y * foot.tiles().1 / BARK.y
            } else {
                0.0
            };
            for (k, &(p, r)) in line.iter().enumerate() {
                let (a, b) = (
                    line[k.saturating_sub(1)].0,
                    line[(k + 1).min(line.len() - 1)].0,
                );
                let d = (b - a).normalize_or(Vec3::Y);
                side = side
                    .reject_from_normalized(d)
                    .normalize_or(d.any_orthonormal_vector());
                let up = d.cross(side);
                if k > 0 {
                    // Bark is as much finer as what it is on is thinner: along as it is around, so that it is never drawn out.
                    let r = 0.5 * (r + line[k - 1].1);
                    run +=
                        p.distance(line[k - 1].0) * around * BARK.x / (TAU * r.max(1e-3)) / BARK.y;
                }
                let light = sky(p);
                let ring = mesh.at.len() as u32;
                for i in 0..=sides {
                    let (s, c) = (TAU * i as f32 / sides as f32).sin_cos();
                    let mut n = side * c + up * s;
                    if trunk {
                        // No stem is a cylinder: it is as thick on each side as its foot says, and looks the way that this makes it.
                        let (angle, e) = (TAU * i as f32 / sides as f32, 0.02);
                        let at = |a: f32, y: f32| foot.girth(a, y);
                        let turn = (at(angle + e, p.y) - at(angle - e, p.y)) / (2.0 * e);
                        let rise = (at(angle, p.y + e) - at(angle, p.y - e)) / (2.0 * e) * r;
                        let out = n;
                        n = (out * at(angle, p.y) - (up * c - side * s) * turn - d * rise)
                            .normalize_or(out);
                        mesh.at.push(p + out * (r * at(angle, p.y)));
                    } else {
                        mesh.at.push(p + n * r);
                    }
                    mesh.normal.push(n);
                    mesh.uv
                        .push(Vec2::new(i as f32 / sides as f32 * around, run));
                    mesh.open.push(light);
                    if k > 0 && i < sides {
                        let (q, o) = (ring + i, ring + i - sides - 1);
                        mesh.index.extend([o, o + 1, q, o + 1, q + 1, q]);
                    }
                }
            }
        }
        corners
    }
}

/// A spray as a picture of its twig, `grown` times as large as it is, that looks away from `core`.
pub(crate) fn card(
    mesh: &mut Mesh,
    s: &Spray,
    family: usize,
    grown: f32,
    folds: bool,
    core: Vec3,
    open: f32,
) {
    let (l, w) = (s.along.length(), s.across.length());
    let (to, side) = (
        s.along.normalize_or(Vec3::Y),
        s.across.normalize_or(Vec3::X),
    );
    let up = side.cross(to).normalize_or(Vec3::Y);
    let up = if up.y < 0.0 { -up } else { up };
    let ahead = (TALL as f32 - 2.0 - END) / SCALE;
    // One that stands for many is around the middle of what it stands for, and not further out than any of them.
    let from = s.foot - to * (0.5 * l * (grown - 1.0) * ((grown - 1.4) / 1.6).clamp(0.0, 1.0));
    // Needles stand all around: two cuts through them. A twig of a spruce is another thing from its side.
    for cut in 0..if family == 1 { 1 } else { 2 } {
        let flank = cut == 1 && family == 0;
        let (across, off) = if cut == 0 { (side, up) } else { (up, side) };
        let wide = if flank {
            (62.0 / SCALE).min(w)
        } else {
            (SPREAD[family] * w).min((CENTRE - 2.0) / SCALE)
        };
        let first = mesh.at.len() as u32;
        let folded = folds && !flank;
        let columns: &[f32] = if folded {
            &[-1.0, 0.0, 1.0]
        } else {
            &[-1.0, 1.0]
        };
        for far in [false, true] {
            for &x in columns {
                let step = if flank {
                    0.0
                } else {
                    RISE[family] * wide * x.abs() * if folded { 1.0 } else { 0.6 }
                };
                let ahead = if s.beyond > 0.0 {
                    step.min(s.beyond)
                } else {
                    ahead
                };
                let t = if far { l + ahead } else { step.min(l) };
                let drop = if flank {
                    0.0
                } else {
                    -HANG[family] * wide * x.abs()
                };
                let p = from + grown * (to * t + across * (wide * x) + off * drop);
                let away = (p - core).normalize_or(Vec3::Y);
                let face = if off.dot(away) < 0.0 { -off } else { off };
                mesh.at.push(p);
                mesh.normal
                    .push((0.62 * away + 0.45 * face + 0.15 * Vec3::Y).normalize_or(Vec3::Y));
                let middle = if flank { BESIDE } else { CENTRE };
                mesh.uv.push(Vec2::new(
                    (middle + wide * x * SCALE) / WIDE as f32,
                    (END - (s.beyond + l - t) * SCALE) / TALL as f32,
                ));
                mesh.open.push(open);
            }
        }
        let n = columns.len() as u32;
        for i in first..first + n - 1 {
            mesh.index
                .extend([i, i + 1, i + n, i + 1, i + n + 1, i + n]);
        }
    }
}

/// As few of the points of a line as leave it within `strays` of where it was, and as thick (Ramer, 1972; Douglas and Peucker, 1973).
pub(crate) fn straight(line: &[(Vec3, f32)], strays: f32) -> Vec<(Vec3, f32)> {
    let mut keep = vec![false; line.len()];
    keep[0] = true;
    keep[line.len() - 1] = true;
    let mut todo = vec![(0, line.len() - 1)];
    while let Some((from, to)) = todo.pop() {
        let (a, b) = (line[from], line[to]);
        let d = b.0 - a.0;
        let (far, k) = (from + 1..to)
            .map(|k| {
                let (p, r) = line[k];
                let t = ((p - a.0).dot(d) / d.length_squared().max(1e-9)).clamp(0.0, 1.0);
                let off = (p - a.0 - d * t).length() + 2.0 * (r - a.1 - (b.1 - a.1) * t).abs();
                (off, k)
            })
            .fold((0.0, from), |m, x| if x.0 > m.0 { x } else { m });
        if far > strays {
            keep[k] = true;
            todo.extend([(from, k), (k, to)]);
        }
    }
    line.iter()
        .zip(keep)
        .filter(|(_, k)| *k)
        .map(|(p, _)| *p)
        .collect()
}

/// How many pictures of the bark go around something that thick.
fn tiles(r: f32) -> f32 {
    (TAU * r / BARK.x).round().max(1.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::far::fill;
    use crate::stand::stand;

    /// How many square metres of what is behind it a crown hides from who looks from the south and from the east.
    fn hides(wood: &Mesh, leaves: &Mesh, texels: &[u8], [wide, tall]: [usize; 2]) -> [f32; 2] {
        const N: usize = 1024;
        const TEXEL: f32 = 0.04;
        [0, 2].map(|side| {
            let mut hidden = vec![false; N * N];
            for mesh in [wood, leaves] {
                for t in mesh.index.chunks(3) {
                    let t = [t[0], t[1], t[2]].map(|i| i as usize);
                    let p = t.map(|i| {
                        let (x, y) = (mesh.at[i][side], mesh.at[i].y);
                        Vec3::new(x, y, 0.0) / (TEXEL * N as f32) + Vec3::new(0.5, 0.0, 0.0)
                    });
                    fill([N, N], p, |x, y, w| {
                        let q: Vec2 = (0..3).map(|k| w[k] * mesh.uv[t[k]]).sum();
                        let at = |v: f32, n: usize| ((v * n as f32).max(0.0) as usize).min(n - 1);
                        let k = 4 * (at(q.y, tall) * wide + at(q.x, wide)) + 3;
                        if std::ptr::eq(mesh, wood) || texels[k] > 127 {
                            hidden[y * N + x] = true;
                        }
                    });
                }
            }
            TEXEL * TEXEL * hidden.iter().filter(|h| **h).count() as f32
        })
    }

    /// Whatever it is made of, a crown hides as much of what is behind it, is as tall and as wide, and is much lighter the further it is.
    #[test]
    fn a_tree_that_goes_away() {
        for which in [3, 10, 16] {
            let one = &stand()[which];
            let tree = one.grown();
            let small = crate::twig::leaves().map(|l| l.picture(64, 96));
            let twig = crate::twig::twig(one.family).picture(&small);
            let (portrait, cards) = tree.portrait(one.family, &twig);
            let mut last = usize::MAX;
            let (mut size, mut near) = (Vec2::ZERO, [0.0f32; 2]);
            for (level, detail) in DETAILS.iter().enumerate() {
                let model = tree.model(one.family, one.seed, detail);
                let wood = &model.wood;
                let (mesh, texels, sides) = if detail.sprays > 0 {
                    (&model.leaves, &twig, [WIDE, TALL])
                } else {
                    (&cards, &portrait.texels, [portrait.wide, portrait.tall])
                };
                let triangles = (wood.index.len() + mesh.index.len()) / 3;
                assert!(
                    triangles * 2 < last,
                    "level {level}: {triangles} triangles after {last}"
                );
                last = triangles;
                let hidden = hides(wood, mesh, texels, sides);
                let tall = mesh.at.iter().map(|p| p.y).fold(0.0, f32::max);
                let wide = (mesh.at.iter()).map(|p| p.x.hypot(p.z)).fold(0.0, f32::max);
                if level == 0 {
                    (size, near) = (Vec2::new(tall, wide), hidden);
                }
                for (now, near) in hidden.iter().zip(near) {
                    assert!(
                        (0.80..1.20).contains(&(now / near)),
                        "{which}, level {level}: it hides {now} m², and {near} beside it"
                    );
                }
                assert!(
                    (tall / size.x - 1.0).abs() < 0.10 && (wide / size.y - 1.0).abs() < 0.15,
                    "{which}, level {level}: {tall} by {wide}, and {size}"
                );
            }
            assert!(last < 150, "{last} triangles on the horizon");
        }
    }

    /// Exhaust the selector independently of meshes and floating-point sizes.
    #[test]
    fn selection_is_exact_and_deterministic() {
        for total in [0usize, 1, 7, 100, 20_000] {
            for cap in [
                0,
                1,
                7,
                10,
                12_000,
                total / 3,
                total.saturating_sub(1),
                total,
                total + 5,
            ] {
                for seed in 0..12 {
                    let trace = || {
                        let mut selection = SpraySelection::new(total, cap, seed ^ 0x5147);
                        (0..total).filter(|_| selection.next()).collect::<Vec<_>>()
                    };
                    let selected = trace();
                    assert_eq!(selected.len(), total.min(cap), "{total}/{cap}/{seed}");
                    assert_eq!(selected, trace());
                }
            }
        }
        // A prefix-only implementation would pass the cardinality checks.
        let mut sample = SpraySelection::new(100, 10, 0x5147);
        let picked: Vec<_> = (0..100).filter(|_| sample.next()).collect();
        assert!(picked[9] > 9);
        // Forced decisions must also hold beyond f32's integer precision.
        let total = (1usize << 24) + 3;
        let mut all = SpraySelection::new(total, total, 0);
        assert!(all.next());
        assert_eq!(all.wanted, total - 1);
        let mut none = SpraySelection::new(total, 0, 0);
        assert!(!none.next());
        assert_eq!(none.wanted, 0);
    }

    /// Check the real cards, including their different per-spray topology.
    #[test]
    fn as_many_sprays_as_asked_for() {
        for which in [0, 6, 12] {
            let one = &stand()[which];
            let tree = one.grown();
            let all = tree.sprays().len();
            for asked in [0, 1, 7, all / 3, all.saturating_sub(1), all, all + 5] {
                for seed in 0..12 {
                    let folded = seed % 2 == 1;
                    // Needles have two cuts. The spruce's flank is always flat.
                    let indices = if folded { [18, 12, 24] } else { [12, 6, 12] }[one.family];
                    let detail = Detail {
                        sprays: asked,
                        folded,
                        foot: None,
                        ..DETAILS[1]
                    };
                    let leaves = tree.model(one.family, seed, &detail).leaves;
                    assert_eq!(
                        leaves.index.len(),
                        indices * asked.min(all),
                        "{which}/{seed}"
                    );
                    assert!(leaves.at.iter().all(|p| p.is_finite()));
                    assert!(leaves.uv.iter().all(|p| p.is_finite()));
                }
            }
        }
    }

    /// Every level is a sound mesh.
    #[test]
    fn meshes_that_hold_together() {
        for which in [3, 10, 16] {
            let one = &stand()[which];
            let tree = one.grown();
            for (level, detail) in DETAILS.iter().enumerate() {
                let model = tree.model(one.family, one.seed, detail);
                // The foot comes first, and nothing else of the wood reaches the ground where there is one.
                assert_eq!(model.foot > 0, detail.foot.is_some());
                assert!(model.foot < model.wood.index.len());
                let over = model.wood.index[model.foot..].iter();
                let low = over
                    .map(|&i| model.wood.at[i as usize].y)
                    .fold(9.0, f32::min);
                assert_eq!(low > 0.05, detail.foot.is_some(), "level {level}: {low}");
                for mesh in [&model.wood, &model.leaves] {
                    let n = mesh.at.len();
                    assert!(
                        (n > 0 || detail.sprays == 0)
                            && [mesh.normal.len(), mesh.uv.len(), mesh.open.len()] == [n; 3]
                    );
                    assert!(mesh.index.iter().all(|&i| (i as usize) < n));
                    assert!(mesh.normal.iter().all(|v| (v.length() - 1.0).abs() < 1e-3));
                    assert!(mesh.open.iter().all(|o| (0.0..=1.0).contains(o)));
                }
                let uv = &model.leaves.uv;
                assert!((uv.iter()).all(|v| v.min_element() > -1e-3 && v.max_element() < 1.001));
            }
        }
    }

    /// What is left out of a line was no further from it than is said.
    #[test]
    fn a_line_with_fewer_points() {
        let line: Vec<_> = (0..200)
            .map(|k| {
                let t = k as f32 / 199.0;
                (
                    Vec3::new((9.0 * t).sin(), 8.0 * t, 0.3 * (31.0 * t).cos()),
                    0.3 - 0.2 * t,
                )
            })
            .collect();
        let mut last = line.len() + 1;
        for strays in [0.0, 0.01, 0.1, 0.5] {
            let few = straight(&line, strays);
            assert!(few.len() < last && few[0] == line[0] && few.last() == line.last());
            last = few.len();
            for (p, _) in &line {
                let off = few.windows(2).map(|w| {
                    let d = w[1].0 - w[0].0;
                    let t = ((*p - w[0].0).dot(d) / d.length_squared()).clamp(0.0, 1.0);
                    p.distance(w[0].0 + d * t)
                });
                let off = off.fold(9.0, f32::min);
                assert!(
                    off <= strays + 1e-4,
                    "{off} m from it, and {strays} allowed"
                );
            }
        }
    }

    /// Triangles of the wood look out of it.
    #[test]
    fn the_wood_looks_outwards() {
        let one = &stand()[11];
        let wood = one.grown().model(one.family, one.seed, &DETAILS[1]).wood;
        let wrong = (wood.index.chunks(3))
            .filter(|t| {
                let [a, b, c] = [t[0], t[1], t[2]].map(|i| wood.at[i as usize]);
                let n = wood.normal[t[0] as usize]
                    + wood.normal[t[1] as usize]
                    + wood.normal[t[2] as usize];
                (b - a).cross(c - a).dot(n) < 0.0
            })
            .count();
        assert!(
            wrong * 100 < wood.index.len() / 3,
            "{wrong} of {}",
            wood.index.len() / 3
        );
    }
}
