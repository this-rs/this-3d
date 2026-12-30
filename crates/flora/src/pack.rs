//! A stand in one small file: what a page needs to draw it, and no more.
//!
//! `NADT`, how many trees, then for each: family, height, `size`, how many sprays, points and axes; then for each its sprays (26 bytes), its points (16 bytes)
//! and its axes: which one bears it and how many of the points it has (2 bytes each). An axis comes after what bears it, and the trunk is the first. Lengths are
//! in metres. Places are shares of `size`: x and z from its middle, y from 1/32 of it under the ground.
//!
//! Every spray and every point carries what gets to it, from 0 to 255, of the light that comes from eight places: six around at [`LOW`] above the horizon, the
//! zenith, and the whole sky. That is all that a page has to know of the shade that a crown gives itself, whatever the hour.

use crate::Dice;
use crate::bark::Relief;
use crate::grow::Tree;
use crate::leaf::Picture;
use crate::light::{Canopy, directions};
use crate::litter::Floor;
use crate::mesh::Spray;
use crate::root::Foot;
use crate::twig::{TALL, Twig, WIDE};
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

/// What the bark and the leaves of a stand look like, and the feet of its trees, to be made small by any packer of bytes.
///
/// `NADW`, how many trees, then how wide and tall the pictures of the bark are and how many there are, and the same of the leaves and of the twigs. For each picture of the bark:
/// how high 255 is, in texels; its heights; how old it is; and, half as wide and as tall, how much of the sky it sees. For each of the leaves: which way it looks
/// (to its side, to its tip), how much of a vein there is, and how much of the leaf.
///
/// Then the pictures of the twigs, one run of bytes after the other for each of their four numbers, and their shapes: how many points and corners, the places (in 1/40000 m),
/// the nodes, what they are, where on that and in which tone, where a broad leaf looks, and the corners.
///
/// Then for each tree half of how thick it is, how far up its foot goes, how much thicker it is than that on each side and at each height, and two skins of its foot, a fine and a coarse one: `size`, how many points and corners, then
/// the places of the points (x, y and z, shares of `size`), where their bark comes from (around and along, twice, in 1/4096 of its picture) and how much of the second, where they look, and how much of the
/// sky they see; then the corners. Each of these is a run of numbers of two bytes, or one: what is there is how much more each is than the one before it, first
/// all the low bytes and then the high ones.
///
/// At the end what lies on the ground: how many pictures of it and how wide they are, then for each how many metres that is, how high 255 is, its heights and its tones.
pub fn wood(
    bark: &[Relief],
    leaves: &[Picture],
    twigs: &[Twig],
    feet: &[Foot],
    floors: &[Floor],
) -> Vec<u8> {
    let mut out = b"NADW".to_vec();
    let sizes = [
        feet.len(),
        bark[0].wide,
        bark[0].tall,
        bark.len(),
        leaves[0].wide,
        leaves[0].tall,
        leaves.len(),
        WIDE,
        TALL,
        twigs.len(),
    ];
    out.extend(sizes.into_iter().flat_map(|n| (n as u32).to_le_bytes()));
    let sign = |v: f32| (127.5 + 127.5 * v.clamp(-1.0, 1.0)).round() as u8;
    let byte = |v: f32| (255.0 * v.clamp(0.0, 1.0)).round() as u8;
    for b in bark {
        let most = b.rise.iter().copied().fold(0.0, f32::max);
        out.extend((most / b.texel).to_le_bytes());
        out.extend(b.rise.iter().map(|r| byte(r / most)));
        out.extend(b.age.iter().map(|a| byte(*a)));
        for j in 0..b.tall / 2 {
            for i in 0..b.wide / 2 {
                let k = 2 * j * b.wide + 2 * i;
                out.push(byte(
                    0.25 * (b.open[k]
                        + b.open[k + 1]
                        + b.open[k + b.wide]
                        + b.open[k + b.wide + 1]),
                ));
            }
        }
    }
    for l in leaves {
        out.extend(l.lean.iter().map(|v| sign(v[0])));
        out.extend(l.lean.iter().map(|v| sign(v[1])));
        out.extend(l.vein.iter().map(|v| byte(*v)));
        out.extend(l.cover.iter().map(|v| byte(*v)));
    }
    for twig in twigs {
        let picture = twig.picture(leaves);
        (0..4).for_each(|c| out.extend(picture.iter().skip(c).step_by(4)));
    }
    for twig in twigs {
        let shape = twig.shape();
        assert!(shape.at.len() < 65536);
        out.extend(
            [shape.at.len(), shape.index.len()]
                .into_iter()
                .flat_map(|n| (n as u32).to_le_bytes()),
        );
        for a in 0..3 {
            run(
                &mut out,
                true,
                &mut shape.at.iter().map(|p| (p[a] * 40000.0).round() as i32),
            );
        }
        run(
            &mut out,
            true,
            &mut shape.node.iter().map(|n| (n * 40000.0).round() as i32),
        );
        for (c, by) in [1.0, 127.0, 255.0, 255.0].into_iter().enumerate() {
            run(
                &mut out,
                false,
                &mut shape.organ.iter().map(|o| (o[c] * by).round() as i32),
            );
        }
        for a in 0..3 {
            run(
                &mut out,
                false,
                &mut shape.normal.iter().map(|n| (n[a] * 127.0).round() as i32),
            );
        }
        run(&mut out, true, &mut shape.index.iter().map(|&i| i as i32));
    }
    for foot in feet {
        out.extend(
            [foot.thick(), foot.top()]
                .into_iter()
                .flat_map(f32::to_le_bytes),
        );
        // How much thicker it is than all around, from 0.6 to 1.4: a row for each height, that are further apart the higher they are.
        for j in 0..HEIGHTS {
            let y = 0.8 * foot.tall * (j as f32 / (HEIGHTS - 1) as f32).powf(1.6);
            out.extend((0..AROUND).map(|i| {
                byte((foot.girth(std::f32::consts::TAU * i as f32 / AROUND as f32, y) - 0.6) / 0.8)
            }));
        }
        for cell in [FINE, COARSE] {
            let skin = foot.skin(cell * foot.thick(), 0.03 * foot.tall);
            assert!(skin.at.len() < 65536);
            let size = skin
                .at
                .iter()
                .fold(0.0f32, |s, p| s.max(p.abs().max_element()));
            out.extend(size.to_le_bytes());
            out.extend(
                [skin.at.len(), skin.index.len()]
                    .into_iter()
                    .flat_map(|n| (n as u32).to_le_bytes()),
            );
            for a in 0..3 {
                run(
                    &mut out,
                    true,
                    &mut skin
                        .at
                        .iter()
                        .map(|p| (p[a] / size * 32767.0).round() as i32),
                );
            }
            for of in 0..2 {
                run(
                    &mut out,
                    true,
                    &mut skin.bark.iter().map(|b| (b[of].x * 4096.0).round() as i32),
                );
                run(
                    &mut out,
                    true,
                    &mut skin.bark.iter().map(|b| (b[of].y * 4096.0).round() as i32),
                );
            }
            run(
                &mut out,
                false,
                &mut skin.blend.iter().map(|b| byte(*b) as i32),
            );
            for a in 0..3 {
                run(
                    &mut out,
                    false,
                    &mut skin.normal.iter().map(|n| (n[a] * 127.0).round() as i32),
                );
            }
            run(
                &mut out,
                false,
                &mut skin.open.iter().map(|o| byte(*o) as i32),
            );
            run(&mut out, true, &mut skin.index.iter().map(|&i| i as i32));
        }
    }
    out.extend(
        [floors.len(), floors[0].side]
            .into_iter()
            .flat_map(|n| (n as u32).to_le_bytes()),
    );
    for floor in floors {
        let most = floor.rise.iter().copied().fold(0.0, f32::max);
        out.extend([floor.across, most].into_iter().flat_map(f32::to_le_bytes));
        out.extend(floor.rise.iter().map(|r| byte(r / most)));
        out.extend(floor.tone.iter().map(|t| byte(*t)));
    }
    out
}
/// How many places a footprint has on each side, and how much further than the roots the ground still comes up.
const SIDE: usize = 64;
const RIM: f32 = 1.2;

/// Where nothing else can stand: the foot of each tree on the ground with its roots, as a script that a page and its workers have before any file is read. `tall`: how tall
/// each of the trees is.
pub fn footprints(feet: &[Foot], tall: &[f32]) -> String {
    let mut text = format!(
        "// Written by the `pack` example of crates/flora. The foot of each tree of the stand:\n\
         // half of how thick it is, how tall the tree is, how far its roots go over the ground,\n\
         // and {SIDE} by {SIDE} places from there to there: how far each is from the bark, 0 as far\n\
         // in the wood and 255 as far from it as the roots go. Then how far the ground comes up\n\
         // there at most, in metres, and {SIDE} by {SIDE} places from {RIM} of that reach to there: how\n\
         // much of that there is, from 0 to 255.\n\
         export const side={SIDE},rim={RIM};\nexport const footprints=[\n"
    );
    for (foot, tall) in feet.iter().zip(tall) {
        let reach = foot.reach();
        let map: Vec<u8> = (foot.ground(SIDE, reach).iter())
            .map(|d| (127.5 + 127.5 * (d / reach).clamp(-1.0, 1.0)).round() as u8)
            .collect();
        let at = |i: usize| (2.0 * (i as f32 + 0.5) / SIDE as f32 - 1.0) * RIM * reach;
        let up: Vec<f32> = (0..SIDE * SIDE)
            .map(|c| foot.heave(glam::Vec2::new(at(c % SIDE), at(c / SIDE))))
            .collect();
        let most = up.iter().copied().fold(0.0, f32::max);
        let up: Vec<u8> = up
            .iter()
            .map(|u| (255.0 * u / most).round() as u8)
            .collect();
        text += &format!(
            "  [{:.4},{tall:.3},{reach:.3},'{}',{most:.4},'{}'],\n",
            foot.thick(),
            base64(&map),
            base64(&up)
        );
    }
    text + "];\n"
}
fn base64(bytes: &[u8]) -> String {
    let sign = |k: u32| {
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[k as usize & 63] as char
    };
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = c.iter().fold(0u32, |n, b| n << 8 | *b as u32) << (8 * (3 - c.len()));
        out.extend((0..4).map(|k| {
            if k <= c.len() {
                sign(n >> (18 - 6 * k))
            } else {
                '='
            }
        }));
    }
    out
}

/// Numbers of two bytes or of one: how much more each is than the last, first all the low bytes and then the high ones.
fn run(out: &mut Vec<u8>, two: bool, all: &mut dyn Iterator<Item = i32>) {
    let mut last = 0;
    let more: Vec<i32> = all.map(|v| v - std::mem::replace(&mut last, v)).collect();
    out.extend(more.iter().map(|m| *m as u8));
    if two {
        out.extend(more.iter().map(|m| (m >> 8) as u8));
    }
}
/// How many places around a stem, and how many heights of it, say how thick it is there.
const AROUND: usize = 48;
const HEIGHTS: usize = 96;
/// How wide the triangles of a foot are, in radii of the stem: beside it, and from a dozen metres on.
pub const FINE: f32 = 0.19;
pub const COARSE: f32 = 0.30;

/// The leaves of a spray, in square metres: two layers on what a drawing of it covers.
fn area(s: &Spray) -> f32 {
    2.0 * s.along.length() * s.across.length()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stand::{EACH, stand};
    use crate::twig::KINDS;

    fn word(b: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
    }

    /// What Nadir has of it, where that is in the checkout too: a crate that is used alone has nothing to be held against.
    fn nadir(file: &str) -> Option<Vec<u8>> {
        let home = concat!(env!("CARGO_MANIFEST_DIR"), "/../../web/examples/descent");
        if !std::path::Path::new(home).exists() {
            println!("no Nadir in this checkout");
            return None;
        }
        Some(std::fs::read(format!("{home}/{file}")).unwrap())
    }

    /// The feet that Nadir plants its trees by are those that this makes, and its bark and leaves come with as many points as they have now.
    #[test]
    fn nadir_has_these_feet() {
        let (Some(has), Some(file)) = (nadir("footprints.js"), nadir("materials/wood.bin")) else {
            return;
        };
        let has = String::from_utf8(has).unwrap();
        let feet: Vec<_> = stand()
            .iter()
            .map(|i| (i.grown(), i.seed))
            .map(|(t, seed)| (t.height(), t.foot(seed)))
            .collect();
        let (tall, feet): (Vec<_>, Vec<_>) = feet.into_iter().unzip();
        let made = footprints(&feet, &tall);
        let numbers = |text: &str| -> Vec<[f32; 3]> {
            let rows = text.lines().filter(|l| l.starts_with("  ["));
            rows.map(|l| {
                let mut n = l[3..].split(',').map(|v| v.parse().unwrap_or(0.0));
                std::array::from_fn(|_| n.next().unwrap())
            })
            .collect()
        };
        let (a, b) = (numbers(&has), numbers(&made));
        assert_eq!(
            (a.len(), has.lines().next()),
            (b.len(), made.lines().next())
        );
        // One machine and another do not have the same sine: a tree may be a few hands taller there.
        for (k, (a, b)) in a.iter().zip(&b).enumerate() {
            assert!(
                (a[0] / b[0] - 1.0).abs() < 0.08
                    && (a[1] - b[1]).abs() < 1.0
                    && (a[2] / b[2] - 1.0).abs() < 0.35,
                "tree {k}: {a:?}, and {b:?} now"
            );
        }
        let wood = miniz_oxide::inflate::decompress_to_vec_zlib(&file).unwrap();
        let heads: [usize; 10] = std::array::from_fn(|k| word(&wood, 4 + 4 * k) as usize);
        assert_eq!(
            (&wood[..4], heads),
            (
                &b"NADW"[..],
                [3 * EACH, 512, 1024, 3, 256, 384, KINDS, WIDE, TALL, 3]
            )
        );
    }

    /// What Nadir has is what this makes. (To the metre and a few hundredths of the sprays: the sine of one machine is not that of another.)
    #[test]
    fn nadir_has_this_stand() {
        let Some(has) = nadir("materials/trees.bin") else {
            return;
        };
        let trees: Vec<_> = stand().iter().map(|i| (i.family, i.grown())).collect();
        let made = pack(&trees);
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
