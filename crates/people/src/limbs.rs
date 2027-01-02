//! The skin of a body, and above all of its hands: what is seen of someone who is dressed. The bones of a hand show at its knuckles and its tendons, its veins stand out, the skin
//! folds where fingers bend, the palm has its lines and hardly any pigment, and each finger has its nail.

use crate::frame::{Frame, joint};
use crate::genes::{Genes, lisse};
use crate::noise::{cells, cloud, spots};
use crate::skin::{Flat, Maps, Texel, pictures, tone};
use crate::years::{Aged, SUN, Years};
use glam::{Vec2, Vec3};

/// A finger of the ordinary hand: its knuckles, its tip, the way its nail faces, and how thick it is.
struct Finger {
    at: [Vec3; 4],
    up: Vec3,
    thick: f32,
}
/// A hand of the ordinary body: its wrist, the way its back faces, the way from its last finger to its first, its fingers from the thumb.
struct Hand {
    wrist: Vec3,
    back: Vec3,
    first: Vec3,
    along: Vec3,
    long: f32,
    fingers: [Finger; 5],
}

/// Where a point of a hand is on it.
#[derive(Default, Clone, Copy)]
struct Spot {
    /// How much it is of a hand at all, and of its back (1) or its palm (0).
    hand: f32,
    back: f32,
    /// The finger it is on, how far along it (metres from its first knuckle), how far from its tip, how far around it (0 at the middle of its back, ±π at its pad).
    finger: Option<usize>,
    far: f32,
    tip: f32,
    around: f32,
    /// On the palm or the back of the hand: how far from the wrist to the knuckles, and across, from the last finger (−1) to the first (1).
    along: f32,
    across: f32,
}

impl Hand {
    fn of(side: &str) -> Self {
        let f = Frame::shipped();
        let at = |n: &str| f.joints[joint(&format!("{side}{n}"))];
        let wrist = at("wrist");
        let (i, p) = (at("index1"), at("pinky1"));
        let middle = at("middle1");
        let along = (middle - wrist).normalize();
        let first = {
            let v = i - p;
            (v - along * v.dot(along)).normalize()
        };
        let back = {
            let n = along.cross(first);
            if n.y > 0.0 { n } else { -n }
        };
        let fingers = std::array::from_fn(|k| {
            let name = ["thumb", "index", "middle", "ring", "pinky"][k];
            let j: [Vec3; 3] = std::array::from_fn(|i| at(&format!("{name}{}", i + 1)));
            let last = joint(&format!("{side}{name}3"));
            let way = (j[2] - j[1]).normalize();
            let end = f
                .mean
                .iter()
                .zip(&f.follows)
                .filter(|(_, w)| w.iter().any(|(q, m)| q == last && m > 0.5))
                .map(|(q, _)| (*q - j[2]).dot(way))
                .fold(0.0f32, f32::max);
            let up = if k == 0 {
                back * 0.42 + first * 0.9
            } else {
                back
            };
            let up = (up - way * up.dot(way)).normalize();
            Finger {
                at: [j[0], j[1], j[2], j[2] + way * end],
                up,
                thick: [0.0098, 0.0082, 0.0085, 0.0079, 0.0068][k],
            }
        });
        Self {
            wrist,
            back,
            first,
            along,
            long: (middle - wrist).length(),
            fingers,
        }
    }

    fn spot(&self, p: Vec3, n: Vec3) -> Spot {
        let d = p - self.wrist;
        let along = d.dot(self.along) / self.long;
        let mut s = Spot {
            hand: lisse(-0.25, 0.1, along),
            back: 0.5 + 0.5 * lisse(-0.5, 0.5, n.dot(self.back))
                - 0.5 * lisse(0.5, -0.5, n.dot(self.back)),
            along,
            across: d.dot(self.first) / 0.040,
            ..Spot::default()
        };
        if s.hand <= 0.0 {
            return s;
        }
        let mut best = f32::MAX;
        for (k, f) in self.fingers.iter().enumerate() {
            let mut gone = 0.0;
            for w in f.at.windows(2) {
                let e = w[1] - w[0];
                let l = e.length();
                let t = (p - w[0]).dot(e) / (l * l);
                let (c, r) = (t.clamp(if gone == 0.0 { 0.12 } else { 0.0 }, 1.0), e / l);
                let o = p - (w[0] + e * c);
                let far = o.length() / f.thick;
                if far < best && far < 1.75 {
                    best = far;
                    let o = o - r * o.dot(r);
                    let u = (f.up - r * f.up.dot(r)).normalize();
                    let whole: f32 = f.at.windows(2).map(|w| w[0].distance(w[1])).sum();
                    let along = gone + t.clamp(0.0, 1.2) * l;
                    s.finger = Some(k);
                    s.far = along;
                    s.tip = whole - along;
                    s.around = o.dot(r.cross(u)).atan2(o.dot(u));
                }
                gone += l;
            }
        }
        if s.finger.is_some() {
            s.back = lisse(1.75, 1.35, s.around.abs());
        }
        s
    }
}

fn line(x: f32, wide: f32) -> f32 {
    (-(x / wide).powi(2)).exp()
}
/// How near a point of the palm is to one of its lines, told by points of it.
fn crease(p: Vec2, points: &[[f32; 2]], wide: f32) -> f32 {
    let mut best = (f32::MAX, 0.0);
    let n = (points.len() - 1) as f32;
    for (i, w) in points.windows(2).enumerate() {
        let (a, b) = (Vec2::from(w[0]), Vec2::from(w[1]));
        let e = b - a;
        let t = ((p - a).dot(e) / e.length_squared()).clamp(0.0, 1.0);
        let d = p.distance(a + e * t);
        if d < best.0 {
            best = (d, (i as f32 + t) / n);
        }
    }
    line(best.0, wide) * lisse(1.02, 0.8, best.1)
}

/// The nail under a point of a finger: how far it is on it (0 off, 1 on), its height, how much of it is its free edge, its half moon, and the groove around it.
fn nail(s: &Spot, k: usize) -> (f32, f32, f32, f32, f32) {
    let half = [1.02f32, 0.98, 1.0, 0.98, 0.95][k];
    let (long, start) = ([0.0140f32, 0.0112, 0.0118, 0.0110, 0.0092][k], 0.0006);
    let (a, b) = (s.around / half, (s.tip - start) / long);
    // (Its bed ends in an arc.)
    let end = 1.0 - 0.22 * a * a;
    // How far inside its edge, in metres.
    let r = [0.0098f32, 0.0082, 0.0085, 0.0079, 0.0068][k];
    let inside = ((1.0 - a.abs()) * half * r).min((end - b) * long);
    let on = lisse(-0.0001, 0.0002, inside) * lisse(-0.0016, -0.0010, s.tip - start);
    let groove = line(inside + 0.0002, 0.00032) * lisse(0.0, 0.0015, s.tip);
    (
        on,
        0.000_16 + 0.000_10 * (1.0 - a * a),
        lisse(0.13, 0.09, b + 0.03 * a * a),
        lisse(0.80, 0.88, b + 0.10 * a * a) * lisse(0.7, 0.3, a.abs()),
        groove,
    )
}

/// The skin to paint: its points, where each is on the ordinary body and how it looks there, its triangles, and where it is on its picture.
pub struct Skin<'a> {
    pub places: &'a [Vec3],
    pub mean: &'a [Vec3],
    pub looks: &'a [Vec3],
    pub triangles: &'a [[u32; 3]],
    pub uv: &'a [Vec2],
}
/// The colour and the relief of the body's skin, on its own picture, `side` pixels wide. `seen` and `flesh`: what each point sees of the outside, and how deep the flesh under it is.
/// How much more blood is seen in a skin than its dermis has on average: it is nearest the surface, in the loops under the epidermis.
pub const MORE: f32 = 0.6;

pub fn paint(g: &Genes, s: &Skin, seen: &[f32], flesh: &[f32], side: usize) -> Maps {
    let flat = Flat::laid(
        &mut s
            .triangles
            .iter()
            .map(|t| (*t, t.map(|i| s.uv[i as usize]))),
        side,
    );
    let hands = [Hand::of("l_"), Hand::of("r_")];

    let grain = crate::skin::grain(g);
    let own = (g.seed as u32).wrapping_mul(977) & 0xffff;
    // How worn it is, place by place, and what of that the sun did. (A neck goes on with that of its head.)
    let (worn, burnt): (Vec<f32>, Vec<f32>) = {
        let (years, head) = (Years::body(g), Years::head(g));
        let neck = head.at(Vec3::new(0.0, -0.150, 0.030), 0.0);
        s.mean
            .iter()
            .map(|p| {
                let a = years.at(*p, 0.0);
                let of = lisse(1.33, 1.42, p.y) * lisse(0.20, 0.12, p.x.abs());
                let w = |a: &Aged| [a.worn(), a.worn() * a.lot[SUN]];
                let ([x, y], [u, v]) = (w(&a), w(&neck));
                (x + (u - x) * of, y + (v - y) * of)
            })
            .unzip()
    };
    let fair = 1.0 - lisse(0.1, 0.55, g.melanin);
    let man = lisse(-0.3, 0.5, g.sex);
    // (The years of the whole of it: how lean it got, and how its veins stand out.)
    let whole = ((g.age - 25.0) / 45.0).clamp(0.0, 1.2);
    let lean = (0.75 - 0.35 * g.build.weight + 0.25 * man + 0.35 * whole).clamp(0.2, 1.5);
    let veins = crate::veins::Veins::of(g.seed);
    let stands = ((0.42 - 0.26 * g.build.weight + 0.10 * g.build.muscle.max(-1.0))
        * (0.55 + 0.45 * man)
        + 0.35 * whole)
        .clamp(0.08, 1.15);
    let bones = &Frame::shipped().joints;
    let [knee, ankle, shoulder, hip] =
        ["l_lowleg", "l_foot", "l_uparm", "l_upleg"].map(|k| bones[joint(k)]);
    let elbows = [joint("l_lowarm"), joint("r_lowarm")].map(|k| Frame::shipped().joints[k]);
    pictures(&flat, s.places, tone(g.melanin, g.blood), |i| {
        let (q, p, n) = (
            flat.read(i, s.places),
            flat.read(i, s.mean),
            flat.read(i, s.looks).normalize_or(Vec3::Y),
        );
        let (seen, flesh) = (
            flat.read(i, seen).clamp(0.0, 1.0),
            flat.read(i, flesh).clamp(0.0, 1.0),
        );
        let (old, burnt) = (flat.read(i, &worn), flat.read(i, &burnt));
        let h = &hands[usize::from(p.x < 0.0)];
        let z = if p.x.abs() > 0.46 {
            h.spot(p, n)
        } else {
            Spot::default()
        };
        let palm = z.hand * (1.0 - z.back);
        let back = z.hand * z.back;
        let deep = 0.25 + g.melanin;
        // Its pigment, as on a face: clouds of every size, spots the sun left, none in a palm.
        let sun = lisse(0.30, 0.46, p.x.abs()) * (1.0 - palm);
        let side = Vec3::new(p.x.abs(), p.y, p.z);
        // (What a summer in a shirt left: arms, the top of the chest and the lower legs are darker than what cloth covered.)
        let shirt =
            lisse(shoulder.y - 0.10, shoulder.y + 0.02, p.y) * lisse(0.0, 0.5, n.z.max(n.y));
        let calf = lisse(knee.y + 0.12, knee.y - 0.10, p.y) * lisse(0.02, 0.10, p.y);
        // (A neck goes on with the skin of its head, which knows nothing of all this.)
        let own_part = 1.0 - lisse(1.33, 1.42, p.y) * lisse(0.20, 0.12, side.x);
        let out = sun.max(0.7 * shirt * own_part).max(0.6 * calf);
        let hidden =
            lisse(hip.y + 0.12, hip.y + 0.02, p.y) * lisse(hip.y - 0.22, hip.y - 0.10, p.y);
        let mut m = g.melanin + deep * (0.16 * out - 0.05 * (1.0 - out) - 0.10 * hidden);
        let [dm, db, dw] = crate::matched::varies(q, 0.25, own);
        m += (0.7 * dm * (deep / 0.31).min(1.5) + 0.018 * deep * cloud(q, 0.03, own + 4))
            * (1.0 - 0.6 * palm);
        m += g.freckles
            * fair
            * sun
            * 0.35
            * spots(
                q,
                0.0042,
                0.7 * g.freckles.sqrt(),
                [0.000_5, 0.001_5],
                own + 10,
            );
        m += sun
            * (0.09 * spots(q, 0.0040, 0.05 + 0.05 * old, [0.000_3, 0.000_9], own + 20)
                + burnt * 0.20 * spots(q, 0.013, 0.03 + 0.26 * burnt, [0.001, 0.0036], own + 30));
        // (Some tens of moles, more where the sun goes, few that are large.)
        let mole = spots(q, 0.012, 0.030 + 0.045 * out, [0.000_7, 0.001_3], own + 40).max(spots(
            q,
            0.030,
            0.035 + 0.03 * out,
            [0.001_3, 0.002_4],
            own + 41,
        )) * (1.0 - palm)
            * (0.35 + 0.65 * fair);
        // (Where skin rubs or folds it is darker: under an arm, on a knee; where the sun never goes, inside an arm, it is paler.)
        let under = line(
            side.distance(shoulder + Vec3::new(0.017, -0.105, 0.017)),
            0.036,
        );
        let kneecap = line(side.distance(knee + Vec3::new(0.0, 0.0, 0.055)), 0.040);
        let inside = lisse(0.2, -0.7, n.y) * lisse(0.20, 0.28, p.x.abs()) * (1.0 - z.hand);
        m += deep * (0.16 * under + 0.10 * kneecap - 0.09 * inside);
        m *= 1.0 - 0.55 * palm * lisse(0.12, 0.5, g.melanin);
        // Its blood. It is near the surface where a joint is under little flesh, and at the ends of the limbs, where it goes slowly; there is less of it over a belly and a flank.
        let near = |at: Vec3, wide: f32| (-(side.distance(at) / wide).powi(2)).exp();
        let cap = near(knee + Vec3::new(0.0, 0.0, 0.055), 0.062);
        let far = lisse(0.42, 0.64, p.x.abs()).max(lisse(ankle.y + 0.16, ankle.y - 0.02, p.y));
        let tops = near(shoulder + Vec3::new(0.02, 0.06, 0.0), 0.085);
        let belly = lisse(hip.y, hip.y + 0.10, p.y)
            * lisse(shoulder.y - 0.10, shoulder.y - 0.25, p.y)
            * lisse(0.20, 0.12, p.x.abs());
        let mut b = g.blood + MORE - 0.22 + 0.38 * z.hand + 0.70 * palm;
        b += 0.95 * cap + 0.45 * far + 0.45 * tops * own_part - 0.18 * belly + 0.18 * calf;
        b += (0.8 - 0.2 * own_part) * db
            + 0.18 * own_part * cloud(q, 0.055, own + 53)
            + 0.20 * cloud(q, 0.018, own + 52);
        // (A net of small vessels, seen through a fair skin: paler in its meshes.)
        let mesh = {
            let e = q + Vec3::splat(cloud(q, 0.02, own + 57)) * 0.006;
            let (a, d, _) = cells(e, 0.024, own + 58);
            line((d - a) / 0.35, 1.0)
        };
        b += 0.22 * own_part * mesh * (0.4 + 0.6 * far.max(calf)) * (0.3 + 0.7 * fair);
        // (Seen from near no skin is one colour: blood comes and goes in it by a few millimetres, around the pores the hairs come out of.)
        let pores = spots(q, 0.0034, 0.55, [0.000_35, 0.000_8], own + 59);
        let hairy = (0.35 + 0.65 * man) * (1.0 - palm) * (1.0 - 0.7 * back);
        b += (1.0 - palm)
            * (0.26 * cloud(q, 0.0042, own + 60)
                + 0.20 * cloud(q, 0.0100, own + 61)
                + 0.42 * pores * hairy);
        m += (1.0 - palm) * deep * 0.045 * cloud(q, 0.0030, own + 62);
        // (A palm is mottled: blood comes and goes in it.)
        b += palm * (0.35 * cloud(q, 0.0032, own + 55) + 0.30 * cloud(q, 0.009, own + 56));
        // The relief: the fine net of lines, longer across the fingers and the wrist, a few pores, the slack of age.
        // (The same chance as on the head it bears: `skin::grain`.)
        let q = q + grain;
        let net = |size: f32, s: u32| {
            let (a, b, _) = cells(
                q + Vec3::splat(cloud(q, size * 3.0, s + 9) * size * 0.3),
                size,
                s,
            );
            line((b - a) / 0.16, 1.0)
        };
        let mut high = -(0.000_018 + 0.000_026 * old + 0.000_016 * back)
            * (1.0 - palm)
            * (0.6 + 0.4 * cloud(q, 0.005, 309))
            * net(0.001_25 + 0.000_5 * back, 311)
            - 0.000_008 * net(0.000_6, 321)
            + (0.000_016 + 0.000_05 * old) * cloud(q, 0.0032, 330) * (1.0 - palm);
        let mut rough = 0.58 + 0.05 * cloud(q, 0.002, 880) - 0.05 * palm;
        let mut c_nail = 0.0;
        let mut nails = Vec3::ZERO;
        let mut fold = 0.0f32;
        if let Some(k) = z.finger {
            let f = &h.fingers[k];
            let (a1, a2) = (
                f.at[0].distance(f.at[1]),
                f.at[0].distance(f.at[1]) + f.at[1].distance(f.at[2]),
            );
            // Where it bends: on its back, a stack of short folds over each joint; on its pad, one or two deep ones.
            let wander = 0.0007 * cloud(q, 0.004, own + 100) + 0.0003 * cloud(q, 0.0014, own + 101);
            let half = lisse(1.15, 0.65, z.around.abs());
            for (at, lines, wide) in [
                (
                    a1,
                    &[
                        -0.0062f32, -0.0040, -0.0021, -0.0002, 0.0019, 0.0041, 0.0060,
                    ][..],
                    0.00042f32,
                ),
                (a2, &[-0.0021, -0.0003, 0.0015][..], 0.00034),
            ] {
                if (k == 0) && at == a2 {
                    continue;
                }
                for (j, o) in lines.iter().enumerate() {
                    let bow = o * (1.0 + 0.35 * z.around * z.around);
                    let d = z.far - at - bow - wander * (1.0 + 0.3 * j as f32);
                    fold += half
                        * line(d, wide)
                        * (0.55 + 0.45 * cloud(q, 0.003, own + 110 + j as u32));
                }
                // (The skin over it is loose: it gathers there.)
                high += 0.000_35 * half * line(z.far - at, 0.0050);
                b += 0.45 * half * line(z.far - at, 0.0060) * (0.5 + 0.5 * fair);
                m += deep * 0.10 * half * line(z.far - at, 0.0055);
            }
            let pad = lisse(1.5, 2.2, z.around.abs());
            for (at, wide, much) in [
                (a1 - 0.0008, 0.00050f32, 1.0f32),
                (a1 + 0.0014, 0.00042, 0.6),
                (a2, 0.00045, 1.0),
                (0.021 - 0.004 * f32::from(u8::from(k == 4)), 0.00055, 1.0),
                (0.0235 - 0.004 * f32::from(u8::from(k == 4)), 0.00040, 0.6),
            ] {
                if k == 0 && at < 0.024 && at > 0.018 {
                    continue;
                }
                fold += 1.5 * much * pad * line(z.far - at - 0.6 * wander, wide);
            }
            b += 0.45 * lisse(0.016, 0.004, z.tip) * (0.4 + 0.6 * pad);
            // The ridges of its pad.
            if pad > 0.0 && z.tip < 0.022 {
                let r = ((z.around.abs() - std::f32::consts::PI) * f.thick).hypot(z.tip - 0.009)
                    + 0.0008 * cloud(q, 0.004, own + 120);
                high += 0.000_012 * pad * (r / 0.000_48 * std::f32::consts::TAU).sin();
            }
            let (on, up, free, moon, groove) = nail(&z, k);
            if z.tip < 0.022 && z.around.abs() < 1.5 {
                c_nail = on;
                high = high * (1.0 - on)
                    + on * (up
                        + 0.000_006 * cloud(Vec3::new(z.around * 9.0, 0.0, 0.0), 0.35, own + 130))
                    - 0.000_30 * groove
                    + 0.000_16
                        * line(
                            ((z.around.abs() - 1.02) * f.thick).max(0.0) + (0.0004 - 0.0004 * on),
                            0.0008,
                        )
                        * (1.0 - on);
                let bed = tone(
                    (g.melanin * 0.55).min(0.6),
                    1.55 + 0.3 * cloud(q, 0.003, own + 131),
                )
                .lerp(Vec3::new(0.56, 0.36, 0.30), 0.35);
                nails = bed
                    .lerp(bed.lerp(Vec3::new(0.66, 0.52, 0.45), 0.6), moon)
                    .lerp(Vec3::new(0.62, 0.55, 0.45), free * 0.85);
                b += 0.5 * groove;
                rough = rough * (1.0 - on) + 0.27 * on;
            }
        } else if z.hand > 0.0 {
            // The back of the hand: a tendon to each finger, and veins between them.
            for f in &h.fingers[1..] {
                let e = f.at[0] - h.wrist;
                let start = h.wrist + e * 0.18;
                let e = f.at[0] - start;
                let t = ((p - start).dot(e) / e.length_squared()).clamp(0.0, 1.0);
                let d = p - (start + e * t);
                let d = (d - h.back * d.dot(h.back)).length();
                high += 0.000_60 * back * lean.min(1.2) * line(d, 0.0024) * lisse(0.0, 0.35, t);
                // (Over a knuckle the skin is drawn, pale, and folds.)
                let k = p.distance(f.at[0]);
                b += 0.80 * back * line(k, 0.010);
                fold += 0.30 * back * line(k, 0.010) * net(0.0021, 341);
            }
            // The palm's own lines: around the thumb, across, and under the fingers.
            let at = Vec2::new(z.along, z.across);
            let at = at
                + Vec2::new(cloud(q, 0.012, own + 140), cloud(q, 0.011, own + 141)) * 0.035
                + Vec2::new(cloud(q, 0.004, own + 142), cloud(q, 0.0035, own + 143)) * 0.012;
            let lines = crease(
                at,
                &[
                    [0.86, 0.95],
                    [0.74, 0.55],
                    [0.52, 0.18],
                    [0.24, 0.02],
                    [0.05, 0.04],
                ],
                0.0095,
            )
            .max(crease(
                at,
                &[[0.84, 0.98], [0.72, 0.42], [0.56, -0.25], [0.44, -0.85]],
                0.0085,
            ))
            .max(crease(
                at,
                &[[0.70, -1.05], [0.80, -0.60], [0.88, 0.0], [0.99, 0.40]],
                0.0085,
            ));
            fold += palm * (2.0 * lines + 0.35 * net(0.0052, 351) + 0.20 * net(0.0026, 352));
            // (The ball of the thumb and the edge of the hand are full of blood.)
            b += 0.35 * palm * lisse(0.35, 0.9, z.across.abs());
        }
        // Its veins: they stand out on who is lean, on who works, on a man more, and with the years; and one sees them blue through a fair skin.
        let [vein, blue] = veins.at(p);
        let vein = vein * stands * (1.0 - palm);
        let blue = blue * (0.45 + 0.55 * stands.min(1.0)) * (1.0 - palm);
        high += 0.000_95 * vein;
        // An elbow folds and darkens.
        let elbow = elbows
            .iter()
            .map(|e| line(p.distance(*e + Vec3::new(0.0, 0.012, -0.040)), 0.026))
            .fold(0.0f32, f32::max);
        fold += 0.55 * elbow * net(0.0030, 361);
        m += deep * 0.14 * elbow;
        b += 1.0 * elbow;
        // The feet: toes that are red at their tips and fold over their joints, their nails, a sole as thick and as pale as a palm.
        let t = crate::feet::spot(p, n);
        fold += 0.8 * t.fold + 0.9 * t.between;
        b += 0.5 * t.tip + 0.45 * t.sole + 0.5 * t.groove;
        m -= 0.10 * deep * t.sole;
        if t.nail > 0.0 || t.groove > 0.0 {
            c_nail = c_nail.max(t.nail);
            high = high * (1.0 - t.nail) + t.nail * t.high - 0.000_30 * t.groove;
            rough = rough * (1.0 - t.nail) + 0.33 * t.nail;
            if t.nail > 0.0 {
                let bed =
                    tone((g.melanin * 0.55).min(0.6), 1.35).lerp(Vec3::new(0.56, 0.36, 0.30), 0.35);
                nails = bed.lerp(Vec3::new(0.60, 0.53, 0.43), t.free * 0.8);
            }
        }
        // A man's nipples: darker, and finely creased.
        if man > 0.5 && p.y > 1.2 && p.y < 1.36 && n.z > 0.0 {
            let d = Vec2::new(
                p.x.abs() - crate::atlas::NIPPLE[0],
                p.y - crate::atlas::NIPPLE[1],
            )
            .length();
            let on = lisse(0.0130, 0.0095, d + 0.0014 * cloud(q, 0.004, own + 150));
            m += on * deep * (0.42 + 0.12 * cloud(q, 0.0016, own + 151));
            b += on * 1.0;
            high += on * 0.000_06 * cloud(q, 0.0011, own + 152);
        }
        fold = fold.min(1.6);
        high -= (0.000_16 + 0.000_10 * old) * fold;
        m += deep * 0.05 * fold * (1.0 - palm);
        let mut c = tone(m.clamp(0.0, 1.0), b - 0.12 * old + 0.30 * fold) * (dw - 0.07).exp();
        c *= Vec3::ONE.lerp(
            Vec3::new(0.975, 0.962, 0.915),
            (0.55 * burnt + 0.15 * old).min(1.0) * (1.0 - palm),
        );
        c *= Vec3::ONE.lerp(
            Vec3::new(0.80, 0.93, 0.98),
            (0.95 * blue * (0.25 + 0.75 * fair)).min(0.9),
        );
        c *= 1.0 - 0.12 * fold.min(1.0);
        c = c.lerp(tone((g.melanin * 0.55 + 0.52).min(1.0), 1.0), 0.8 * mole);
        c = c.lerp(nails, c_nail);
        Texel {
            colour: c,
            high,
            seen: seen * (1.0 - 0.25 * fold.min(1.0)),
            rough,
            flesh,
            grain: (0.72 - 0.3 * palm) * (1.0 - c_nail),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_nail_is_on_the_back_of_a_finger_tip_and_a_palm_is_not_a_back() {
        let f = Frame::shipped();
        let n = crate::body::normals(&f.mean, &f.triangles);
        for (side, s) in [("l_", 1.0f32), ("r_", -1.0)] {
            let h = Hand::of(side);
            for (k, g) in h.fingers.iter().enumerate() {
                // The point of the skin over the last bone, on the side of the nail: a nail's; the one under it: none.
                let over = |up: Vec3| {
                    let c = g.at[2].lerp(g.at[3], 0.62);
                    (0..f.mean.len())
                        .filter(|i| f.mean[*i].distance(c) < 0.016)
                        .max_by(|a, b| {
                            (f.mean[*a] - c)
                                .normalize()
                                .dot(up)
                                .total_cmp(&(f.mean[*b] - c).normalize().dot(up))
                        })
                        .unwrap()
                };
                let (a, b) = (over(g.up), over(-g.up));
                let (a, b) = (h.spot(f.mean[a], n[a]), h.spot(f.mean[b], n[b]));
                assert_eq!((a.finger, b.finger), (Some(k), Some(k)), "{side}{k}");
                assert!(
                    nail(&a, k).0 > 0.9,
                    "{side}{k}: {} around {} from the tip",
                    a.around,
                    a.tip
                );
                assert!(nail(&b, k).0 < 0.1 && b.back < 0.1);
            }
            let palm = (0..f.mean.len())
                .filter(|i| f.mean[*i].distance(h.wrist + h.along * 0.05 - h.back * 0.014) < 0.012)
                .min_by(|a, b| n[*a].dot(h.back).total_cmp(&n[*b].dot(h.back)))
                .unwrap();
            assert!(h.spot(f.mean[palm], n[palm]).back < 0.1 && f.mean[palm].x * s > 0.4);
        }
    }
}
