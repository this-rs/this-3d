//! A tree that is far.
//!
//! From where a twig is a few pixels, a tree cannot have ten thousand of them, and a few large ones in their place would look as what they are: leaves as long as an arm.
//! So what it has there is its own portrait: its leaves and its twigs as they are seen from two sides ([`Tree::portrait`]), around the stem and the limbs of its model.

use crate::grow::Tree;
use crate::mesh::{Spray, Wood};
use crate::model::{Mesh, card};
use crate::twig::{TALL, WIDE};
use glam::{Vec2, Vec3};

/// How many texels each of the two sides of a portrait has: from the south, and from the east.
pub const PORTRAIT: [usize; 2] = [256, 512];
/// Maximum horizontal distance at the same height from the stem to the cards' intersection, in metres, for an ascending stem.
const BESIDE: f64 = 0.10;
/// The radius of the thickest wood that is on it, in metres. What is thicker is left to a model without leaves.
pub const THIN: f32 = 0.05;

/// Two perpendicular views per bake. Draw one pair at a time: drawing both
/// makes the canopy too dense. The camera azimuth is in tree-local radians,
/// with screen right (cos(azimuth), 0, sin(azimuth)).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PortraitAxes {
    Cardinal,
    Diagonal,
}

impl PortraitAxes {
    /// Pick the nearest pair, up to 22.5 degrees away. Both opposite views
    /// share a two-sided card. No allocation, re-baking or mesh rotation.
    pub fn nearest(azimuth: f32) -> Self {
        let (s, c) = azimuth.sin_cos();
        // Ties (22.5 degrees, etc.) use the cheaper cardinal geometry.
        if (2.0 * s * c).abs() > std::f32::consts::FRAC_1_SQRT_2 + 8.0 * f32::EPSILON {
            Self::Diagonal
        } else {
            Self::Cardinal
        }
    }

    /// Hysteresis for a moving camera. Keep the previous pair within two
    /// degrees of a sector boundary so small camera jitter cannot toggle it.
    pub fn follow(self, azimuth: f32) -> Self {
        let alignment = (2.0 * azimuth).sin().abs();
        if alignment > 49_f32.to_radians().sin() {
            Self::Diagonal
        } else if alignment < 41_f32.to_radians().sin() {
            Self::Cardinal
        } else {
            self
        }
    }

    fn sides(self) -> [Vec3; 2] {
        match self {
            Self::Cardinal => [Vec3::X, -Vec3::Z],
            Self::Diagonal => {
                [Vec3::X + Vec3::Z, Vec3::X - Vec3::Z].map(|v| v * std::f32::consts::FRAC_1_SQRT_2)
            }
        }
    }
}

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

/// Keep the endpoints and split at the worst horizontal error *at the same height*.
/// On a strictly ascending polyline, on each original segment both the source
/// and the approximation are affine in y. Their difference is affine too:
/// its Euclidean norm is convex, hence checking every original vertex bounds
/// the entire segment, not just a set of sampled heights.
/// A folded/non-ascending stem has no single centre at a given height; keep
/// its original path rather than silently dropping the fold. Such a portrait
/// may overlap itself and has no single-valued silhouette guarantee.
fn stem_rows(points: &[Vec3], long: f32) -> Vec<Vec3> {
    let mut line = Vec::with_capacity(points.len() + 1);
    line.extend_from_slice(points);
    if line.is_empty() {
        line.push(Vec3::ZERO);
    }
    line.dedup();
    let tip_index = line.len() - 1;
    let tip = line[tip_index];
    // The caller includes the maximum stem height in long. Preserve the actual
    // tip even when it is arbitrarily close to the last row of the picture.
    if tip.y < long {
        line.push(tip.with_y(long));
    }
    if line.len() < 3 || !line.windows(2).all(|w| w[0].y < w[1].y) {
        return line;
    }

    let mut keep = vec![false; line.len()];
    let last = line.len() - 1;
    keep[0] = true;
    keep[last] = true;
    keep[tip_index] = true;
    let mut todo = vec![(0, tip_index)];
    while let Some((from, to)) = todo.pop() {
        let (a, b) = (line[from].as_dvec3(), line[to].as_dvec3());
        let delta = b - a;
        let mut worst = 0.0;
        let mut split = from;
        for (i, p) in line.iter().enumerate().take(to).skip(from + 1) {
            let p = p.as_dvec3();
            let t = (p.y - a.y) / delta.y;
            let off = p - (a + t * delta);
            // f64 evaluation; leave a conservative roundoff allowance scaled
            // by the horizontal coordinates before accepting the interval.
            let roundoff = 64.0
                * f64::EPSILON
                * (1.0 + a.x.abs() + a.z.abs() + b.x.abs() + b.z.abs() + p.x.abs() + p.z.abs());
            let error = off.x.hypot(off.z) + roundoff;
            if error > worst {
                worst = error;
                split = i;
            }
        }
        if worst > BESIDE {
            keep[split] = true;
            todo.extend([(from, split), (split, to)]);
        }
    }
    line.into_iter()
        .zip(keep)
        .filter_map(|(p, keep)| keep.then_some(p))
        .collect()
}

impl Tree {
    /// Its leaves and its thin wood from the south and from the east, one picture beside the other ([`PORTRAIT`]), and the two cards that they go on. `twig` is the picture of
    /// a twig of its family.
    pub fn portrait(&self, family: usize, twig: &[u8]) -> (Picture, Mesh) {
        self.portrait_on(family, twig, PortraitAxes::Cardinal)
    }

    /// Bake a pair from the actual limbs and sprays in the given directions.
    /// For moving cameras cache both pairs per distinct tree and use
    /// [`PortraitAxes::follow`] to select the mesh *and* its matching picture.
    /// For a fixed view only the selected pair needs to be baked.
    pub fn portrait_on(&self, family: usize, twig: &[u8], axes: PortraitAxes) -> (Picture, Mesh) {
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
        let points = &self.axes[0].points;
        // Include the complete stem even if there are no sprays near its tip.
        let long = points.iter().map(|p| p.y).fold(reach(Vec3::Y).1, f32::max);
        let stem = stem_rows(points, long);
        // A tie can occur in V itself or only in the GLB coordinate 1 - V.
        // Leave distinct pairs untouched. Below the midpoint the flipped
        // coordinate has the coarser spacing (at most half an epsilon).
        let mut v: Vec<_> = stem.iter().map(|p| p.y / long).collect();
        if stem.windows(2).all(|w| w[0].y < w[1].y) {
            for i in 1..v.len() {
                let previous = v[i - 1];
                v[i] = v[i].max(previous.next_up());
                if 1.0 - v[i] == 1.0 - previous {
                    v[i] = previous + f32::EPSILON;
                }
            }
            // Reserve room for the tip. Here V is the coarser coordinate.
            let mut ceiling = 1.0;
            for t in v.iter_mut().rev() {
                *t = t.min(ceiling);
                ceiling = t.next_down();
            }
        }
        let mut mesh = Mesh::default();
        let seen = axes.sides().map(|side| {
            // The orthogonal strips must physically intersect even if a bare
            // part of the stem lies outside the foliage's projected extent.
            let (low, high) = stem.iter().fold(reach(side), |(low, high), p| {
                let x = p.dot(side);
                (low.min(x), high.max(x))
            });
            // The centre column of a diagonal strip needs a distinct U even
            // when a bare part of the stem defines a lateral extremum.
            let (low, high) = if axes == PortraitAxes::Diagonal {
                let pad = (high - low).max(1.0) * 1.0e-5;
                (low - pad, high + pad)
            } else {
                (low, high)
            };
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
            let columns = if axes == PortraitAxes::Diagonal { 3 } else { 2 };
            for (row, (middle, &t)) in stem.iter().zip(&v).enumerate() {
                let deep = view.up * middle.dot(view.up);
                for column in 0..columns {
                    // In a rotated basis projecting and unprojecting the centre
                    // rounds it twice. Put the original point on BOTH strips,
                    // so their common edge is exactly the certified polyline.
                    let (p, x) = if columns == 3 && column == 1 {
                        (*middle, (middle.dot(side) - low) / view.wide)
                    } else {
                        let (across, x) = if column == 0 { (low, 0.0) } else { (high, 1.0) };
                        (across * side + middle.y * Vec3::Y + deep, x)
                    };
                    let away = (p - core).normalize_or(Vec3::Y);
                    mesh.at.push(p);
                    mesh.normal
                        .push((0.8 * away + 0.35 * Vec3::Y).normalize_or(Vec3::Y));
                    mesh.uv
                        .push(Vec2::new(if first > 0 { 0.5 } else { 0.0 } + 0.5 * x, t));
                    mesh.open.push(1.0);
                }
                if row > 0 {
                    for column in 0..columns - 1 {
                        let i = first + columns * row as u32 + column;
                        let j = i - columns;
                        mesh.index.extend([j, j + 1, i + 1, j, i + 1, i]);
                    }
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

    // Independent reference: interpolate a pair by height in f64 and check
    // both endpoints and interior points of every original segment.
    fn certify(points: &[Vec3], rows: &[Vec3]) -> f64 {
        let mut worst = 0.0f64;
        for w in points.windows(2) {
            for j in 0..=32 {
                let p = w[0].as_dvec3().lerp(w[1].as_dvec3(), f64::from(j) / 32.0);
                let i = rows
                    .partition_point(|r| f64::from(r.y) <= p.y)
                    .clamp(1, rows.len() - 1);
                let [a, b] = [rows[i - 1], rows[i]].map(|r| r.as_dvec3());
                let t = (p.y - a.y) / (b.y - a.y);
                let dx = p.x - ((1.0 - t) * a.x + t * b.x);
                let dz = p.z - ((1.0 - t) * a.z + t * b.z);
                worst = worst.max(dx.hypot(dz));
            }
        }
        assert!(worst <= 0.10 + 1e-8, "{worst} m");
        worst
    }

    #[test]
    fn adaptive_rows_certify_review_witnesses() {
        let bent = [
            Vec3::ZERO,
            Vec3::new(0.6, 1.5, 0.3),
            Vec3::new(0.3, 3.0, 0.15),
            Vec3::new(1.2, 9.0, 0.5),
            Vec3::new(1.7, 18.0, 0.9),
        ];
        let uniform = bent[0].lerp(bent[2], 0.5);
        assert!(((bent[1] - uniform).length() - 0.503115).abs() < 1e-6);
        for long in [18.0, 18.01, 18.15] {
            let rows = stem_rows(&bent, long);
            assert!(rows.contains(&bent[1]));
            assert!(rows.contains(&bent[4]));
            assert!(certify(&bent, &rows) < 1e-12);
        }
        // Both components are under 10 cm; their radial sum is not.
        let diagonal = [Vec3::ZERO, Vec3::new(0.08, 2.0, 0.08), Vec3::Y * 4.0];
        assert_eq!(stem_rows(&diagonal, 4.0), diagonal);
        let leaning = [Vec3::ZERO, Vec3::new(0.18, 18.0, 0.18)];
        for long in [18.0, 18.01, 18.15] {
            let rows = stem_rows(&leaning, long);
            assert!(rows.contains(&leaning[1]));
            assert_eq!(rows.last().unwrap().y, long);
            certify(&leaning, &rows);
        }
        // A genuine straight stem needs only the endpoints.
        let straight: Vec<_> = (0..100)
            .map(|i| Vec3::new(0.01, 1.0, 0.02) * i as f32)
            .collect();
        assert_eq!(stem_rows(&straight, 99.0).len(), 2);
    }

    #[test]
    fn short_segments_duplicates_and_folds_are_not_dropped() {
        let points = [
            Vec3::ZERO,
            Vec3::ZERO,
            Vec3::new(0.3, 0.001, 0.2),
            Vec3::new(0.0, 0.002, 0.0),
            Vec3::Y,
        ];
        let rows = stem_rows(&points, 1.0);
        assert!(rows.contains(&points[2]));
        certify(&points[1..], &rows);
        let fold = [Vec3::ZERO, Vec3::Y, Vec3::new(0.5, 0.5, 0.0), Vec3::Y * 2.0];
        assert_eq!(stem_rows(&fold, 2.0), fold);
    }

    #[test]
    fn adjacent_heights_keep_distinct_texture_rows() {
        let mut tree = crate::grow(&crate::species::beech(3), crate::Site::Among(5.0), 1);
        tree.axes.truncate(1);
        tree.axes[0].shoots.clear();
        // Division ties at 9 m. At 1 m only the GLB conversion (1 - V) ties.
        for y in [9.0_f32, 1.0] {
            tree.axes[0].points = vec![
                Vec3::ZERO,
                Vec3::new(0.3, y, 0.0),
                Vec3::new(-0.3, y.next_up(), 0.0),
                Vec3::Y * 17.0,
            ];
            let (lo, hi) = (y / 17.0, y.next_up() / 17.0);
            assert_eq!(lo == hi, y == 9.0);
            assert_eq!(1.0 - lo, 1.0 - hi);
            let cards = tree.portrait(1, &[]).1;
            assert_eq!(cards.at.len(), 16);
            for side in cards.uv.as_chunks::<8>().0 {
                assert_eq!(side[0].y, 0.0);
                assert!(side[2].y < side[4].y);
                assert!(1.0 - side[2].y > 1.0 - side[4].y, "GLB at {y} m");
                assert_eq!(side[6].y, 1.0);
            }
        }
    }

    #[test]
    fn view_sectors_are_symmetric_and_stable() {
        use PortraitAxes::{Cardinal as c, Diagonal as d};
        for k in -4..=4 {
            let at = |a: f32| (90.0 * k as f32 + a).to_radians();
            for a in [-22.5, 0.0, 22.5] {
                assert_eq!(PortraitAxes::nearest(at(a)), c);
            }
            for a in [-45.0, 30.0, 45.0, 60.0] {
                assert_eq!(PortraitAxes::nearest(at(a)), d);
            }
            for a in [21.0, 22.5, 24.0] {
                assert_eq!(c.follow(at(a)), c);
                assert_eq!(d.follow(at(a)), d);
            }
            assert_eq!(c.follow(at(25.0)), d);
            assert_eq!(d.follow(at(20.0)), c);
        }
    }

    #[test]
    fn diagonal_strips_share_the_certified_edge() {
        let small = crate::twig::leaves().map(|l| l.picture(64, 96));
        let twigs = [0, 1, 2].map(|i| crate::twig::twig(i).picture(&small));
        for one in stand() {
            let tree = one.grown();
            let (p, mesh) =
                tree.portrait_on(one.family, &twigs[one.family], PortraitAxes::Diagonal);
            assert_eq!([p.wide, p.tall], [2 * PORTRAIT[0], PORTRAIT[1]]);
            let half = mesh.at.len() / 2;
            let rows: Vec<_> = mesh.at[..half]
                .as_chunks::<3>()
                .0
                .iter()
                .map(|row| row[1])
                .collect();
            assert_eq!(mesh.index.len(), 24 * (rows.len() - 1));
            certify(&tree.axes[0].points, &rows);
            for (j, group) in mesh.at.chunks(half).enumerate() {
                let side = PortraitAxes::Diagonal.sides()[j];
                for (i, row) in group.as_chunks::<3>().0.iter().enumerate() {
                    assert_eq!(row[1], rows[i]);
                    let v = row[2] - row[0];
                    assert!(v.normalize().dot(side) > 0.99999);
                    assert!(v.x.abs() > 0.1 && v.z.abs() > 0.1);
                }
            }
            for ids in mesh.index.as_chunks::<3>().0 {
                let [a, b, c] = ids.map(|i| {
                    let uv = mesh.uv[i as usize];
                    let left = (i as usize / half) as f32 * 0.5;
                    assert!((left..=left + 0.5).contains(&uv.x));
                    assert!((0.0..=1.0).contains(&uv.y));
                    Vec2::new(uv.x, 1.0 - uv.y)
                });
                assert!((b - a).perp_dot(c - a) < 0.0);
            }
        }
    }

    /// The cards of a portrait go where its stem goes, also between two of their points.
    #[test]
    fn cards_that_bend_with_the_stem() {
        let small = crate::twig::leaves().map(|l| l.picture(64, 96));
        let twigs = [0, 1, 2].map(|family| crate::twig::twig(family).picture(&small));
        for (which, one) in stand().iter().enumerate() {
            let tree = one.grown();
            let cards = tree.portrait(one.family, &twigs[one.family]).1;
            let half = cards.at.len() / 2;
            assert!(cards.index.len() / 3 < 80, "{which}: {}", cards.index.len());
            // How deep the first card is, and how far to the side the second one: where the stem is for both.
            let rows: Vec<Vec3> = (cards.at[..half].iter().step_by(2))
                .zip(cards.at[half..].iter().step_by(2))
                .map(|(south, east)| Vec3::new(east.x, south.y, south.z))
                .collect();
            assert!(rows.windows(2).all(|r| r[1].y > r[0].y));
            assert_eq!(cards.index.len(), 12 * (rows.len() - 1));
            for triangle in cards.index.as_chunks::<3>().0 {
                let indices = triangle.map(|i| i as usize);
                assert!(indices.iter().all(|i| i / half == indices[0] / half));
                let [a, b, c] = indices.map(|i| cards.uv[i]);
                assert!((b - a).perp_dot(c - a) > 0.0, "tree {which}: UV winding");
            }
            certify(&tree.axes[0].points, &rows);
            assert!(rows.last().unwrap().y >= tree.axes[0].points.last().unwrap().y);
            for (side, group) in [0, 1].into_iter().zip([0..half, half..cards.at.len()]) {
                let u0 = side as f32 * 0.5;
                let top = rows.last().unwrap().y;
                for (j, i) in group.enumerate() {
                    let uv = cards.uv[i];
                    assert_eq!(uv.x, u0 + 0.5 * (j % 2) as f32);
                    assert!((uv.y - cards.at[i].y / top).abs() < 1e-6);
                    assert!(cards.normal[i].is_finite());
                    assert!((0.0..=1.0).contains(&uv.y));
                }
            }
            for (i, row) in rows.iter().enumerate() {
                let south = &cards.at[2 * i..2 * i + 2];
                let east = &cards.at[half + 2 * i..half + 2 * i + 2];
                assert!(south.iter().all(|p| p.y == row.y && p.z == row.z));
                assert!(east.iter().all(|p| p.y == row.y && p.x == row.x));
                assert!((south[0].x..=south[1].x).contains(&row.x));
                assert!((east[1].z..=east[0].z).contains(&row.z));
            }
        }
    }
}
