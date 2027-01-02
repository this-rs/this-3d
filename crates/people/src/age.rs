//! What age does to the volumes of a face. No jowl and no bag is drawn: fat goes from a temple and from under a cheekbone, elastic fibres are cut, and flesh that was firm comes down
//! under its own weight until something holds it (`this_3d_surface::hang`, with what `years` says of each place). A cheek gathers over the line where a mouth holds its skin; a jowl,
//! behind the ligament that sews it to the jaw; a bag, over the rim of the orbit; a brow comes down on its lid, a chin on its neck. (The finer folds are those of the skin: `wear`.)

use crate::eyes::Life;
use crate::genes::{Genes, lisse};
use crate::model::{Model, Part};
use crate::years::{BORNE, DERMIS, FLESH, GIVES, HELD, LOSES, Years};
use glam::Vec3;
use this_3d_surface::{Hung, hang, outwards};

/// What a cubic metre of flesh weighs, for someone who stands (newtons).
const HEAVY: Vec3 = Vec3::new(0.0, -10_000.0, 0.0);
/// How hard old skin pulls, for a millimetre of dermis (newtons per metre). (Little: past its first tenth it is as stiff as leather, but what the years add to it is that very tenth.)
const PULLS: f32 = 0.8;

/// How far each point of the model has come from where it was at twenty: `rest`, this person's points at that age.
pub fn come_down(g: &Genes, rest: &[Vec3]) -> Vec<Vec3> {
    let m = Model::shipped();
    let mut moved = vec![Vec3::ZERO; rest.len()];
    if g.age <= 20.0 {
        return moved;
    }
    // The skin, and what lines a mouth and an orbit: a lip that comes down takes its inner side along.
    let mut rank = vec![u32::MAX; m.neutral.len()];
    let mut who: Vec<u32> = Vec::new();
    let mut inside: Vec<bool> = Vec::new();
    let mut triangles: Vec<[u32; 3]> = Vec::new();
    let mut outer: Vec<[u32; 3]> = Vec::new();
    for q in &m.quads {
        if !matches!(
            q.part,
            Part::Face | Part::Scalp | Part::Mouth | Part::Socket
        ) {
            continue;
        }
        let lines = matches!(q.part, Part::Mouth | Part::Socket);
        let of = q.at.map(|a| {
            let r = &mut rank[a as usize];
            if *r == u32::MAX {
                *r = who.len() as u32;
                who.push(a);
                inside.push(lines);
            }
            inside[*r as usize] &= lines;
            *r
        });
        for t in [[of[0], of[1], of[2]], [of[0], of[2], of[3]]] {
            if t[0] != t[1] && t[1] != t[2] && t[0] != t[2] {
                triangles.push(t);
                if !lines {
                    outer.push(t);
                }
            }
        }
    }
    let places: Vec<Vec3> = who.iter().map(|i| rest[*i as usize]).collect();
    // (What bears a lip is its teeth, not what lines it.)
    let own = outwards(&places, &triangles, 0);
    let out: Vec<Vec3> = outwards(&places, &outer, 8)
        .iter()
        .zip(own)
        .map(|(o, own)| if *o == Vec3::ZERO { own } else { *o })
        .collect();
    // (What goes, goes towards what is under it: the bone, and behind lips the arch of the teeth, wherever a lip rolls.)
    let mut bone = outwards(&places, &outer, 40);
    for (b, i) in bone.iter_mut().zip(&who) {
        let p = m.neutral[*i as usize];
        let far =
            (Vec3::new(p.x, p.y + 0.034, p.z - 0.108) / Vec3::new(0.032, 0.017, 0.032)).length();
        let teeth = Vec3::new(p.x, 0.0, p.z - 0.080).normalize_or(Vec3::Z);
        *b = b.lerp(teeth, lisse(1.0, 0.7, far)).normalize_or(teeth);
    }
    let years = Years::head(g);
    let aged: Vec<_> = who
        .iter()
        .map(|i| years.at(m.neutral[*i as usize], 0.0))
        .collect();
    // (A heavy face has more to hold.)
    let full = 1.0 + 0.14 * g.build.weight.clamp(-1.4, 2.5);
    let thick: Vec<f32> = aged.iter().map(|a| a.lot[FLESH] * 0.001 * full).collect();
    let gives: Vec<f32> = aged.iter().map(|a| a.lot[GIVES]).collect();
    let fall = |firm: &dyn Fn(usize) -> f32| {
        let held: Vec<[f32; 2]> = aged
            .iter()
            .enumerate()
            .map(|(k, a)| {
                let k_in = if inside[k] { 60.0 } else { a.lot[HELD] };
                [k_in, a.lot[BORNE].max(k_in)].map(|h| h * 1e4 * firm(k))
            })
            .collect();
        let pulls: Vec<f32> = aged
            .iter()
            .enumerate()
            .map(|(k, a)| PULLS * a.lot[DERMIS].max(0.3) * firm(k))
            .collect();
        hang(&Hung {
            places: &places,
            triangles: &triangles,
            out: &out,
            thick: &thick,
            held: &held,
            pulls: &pulls,
            gives: &gives,
            weight: HEAVY,
        })
    };
    // (At twenty it hung already: that is the face one was measured with.)
    let (then, now) = (fall(&|_| 10.0), fall(&|k| aged[k].firm()));
    for (k, i) in who.iter().enumerate() {
        let gone = if inside[k] {
            0.0
        } else {
            aged[k].lot[LOSES] * 0.001 * lisse(0.05, 1.15, aged[k].worn())
        };
        moved[*i as usize] = now[k] - then[k] - bone[k] * gone;
    }
    // An eye goes back in its orbit, and what lies on it with it.
    let sinks = Life::of(g).sinks;
    for i in &who {
        let i = *i as usize;
        moved[i].z -= sinks * follows_eye(m.neutral[i]);
    }
    for i in m.eyes() {
        moved[i].z = -sinks;
    }
    moved
}

/// What of a sunk eye the skin around it follows, at a place of the neutral head: all of it at the edge of its lids, nothing on the bones of the orbit.
fn follows_eye(n: Vec3) -> f32 {
    let d = (Vec3::new(n.x.abs(), n.y, n.z) - Vec3::new(0.0320, 0.0350, 0.0905))
        / Vec3::new(0.027, 0.0165, 0.030);
    lisse(1.0, 0.55, d.length())
}

/// The cords of an old neck: the two edges of the flat muscle that goes from the jaw to the collarbones, that nothing hides any more. How much they raise the skin (metres), at a
/// place of the neutral head.
pub fn cords(g: &Genes, years: &Years, n: Vec3) -> f32 {
    if n.y > -0.080 || n.z < 0.0 {
        return 0.0;
    }
    let t = lisse(-0.082, -0.105, n.y) * lisse(-0.150, -0.132, n.y);
    if t <= 0.0 {
        return 0.0;
    }
    let shows =
        lisse(0.45, 1.25, years.at(n, 0.0).worn()) * (1.0 - 0.45 * g.build.weight).clamp(0.15, 1.4);
    let own = crate::noise::draw(glam::IVec3::new(g.seed as i32, 7, 0), 3);
    let far = (n.x.abs() - (0.0135 + 0.004 * own - 0.03 * (n.y + 0.08))) / 0.0036;
    0.0019 * shows * t * (-far * far).exp()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::LANDMARKS;

    /// The outer skin of the neutral head at this age, and how far each of its points came (millimetres, the left side turned on the right).
    fn moved(age: f32, seed: u64) -> Vec<(Vec3, Vec3)> {
        let m = Model::shipped();
        let mut skin = vec![false; m.neutral.len()];
        for q in m.quads.iter().filter(|q| q.part == Part::Face) {
            for a in q.at {
                skin[a as usize] = true;
            }
        }
        let u = come_down(&Genes::drawn(seed, -1.0, age, 0.1), &m.neutral);
        (0..skin.len())
            .filter(|i| skin[*i])
            .map(|i| {
                let one = |v: Vec3| Vec3::new(v.x * m.neutral[i].x.signum(), v.y, v.z);
                (one(m.neutral[i]) * 100.0, one(u[i]) * 1000.0)
            })
            .collect()
    }
    #[test]
    fn an_old_neck_is_a_little_too_large_all_along_and_has_no_roll() {
        let m = Model::shipped();
        let mut edges = std::collections::BTreeSet::new();
        for q in m.quads.iter().filter(|q| q.part == Part::Face) {
            for k in 0..4 {
                let (a, b) = (q.at[k], q.at[(k + 1) % 4]);
                // (From under the chin to where a body begins.)
                let p = m.neutral[a as usize];
                if a != b && p.y < -0.095 && p.z > -0.02 {
                    edges.insert((a.min(b) as usize, a.max(b) as usize));
                }
            }
        }
        for (seed, sex, weight) in [
            (11, -1.0, 0.0),
            (4, 1.0, 0.0),
            (8, 1.0, 1.5),
            (21, -1.0, -1.0),
        ] {
            for age in [60.0, 75.0, 90.0] {
                let mut g = Genes::drawn(seed, sex, age, 0.1);
                g.build.weight = weight;
                let u = come_down(&g, &m.neutral);
                let most = edges
                    .iter()
                    .map(|(a, b)| u[*a].distance(u[*b]) / m.neutral[*a].distance(m.neutral[*b]))
                    .fold(0.0f32, f32::max);
                assert!(most < 0.30, "{seed}, {age} years: a stretch gives {most}");
                // It did come down, and where it joins the body nothing moves.
                let at = |y: f32| {
                    let of: Vec<f32> = edges
                        .iter()
                        .map(|e| e.0)
                        .filter(|i| (m.neutral[*i].y - y).abs() < 0.006 && m.neutral[*i].z > 0.02)
                        .map(|i| -u[i].y * 1000.0)
                        .collect();
                    of.iter().sum::<f32>() / of.len() as f32
                };
                assert!(at(-0.105) > 0.9, "{seed}, {age} years: {}", at(-0.105));
                assert!(
                    at(-0.160).abs() < 0.25,
                    "{seed}, {age} years: {}",
                    at(-0.160)
                );
            }
        }
    }

    /// The mean of what moved within so many centimetres of a place.
    fn near(all: &[(Vec3, Vec3)], at: [f32; 3], wide: f32) -> Vec3 {
        let of: Vec<Vec3> = all
            .iter()
            .filter(|(p, _)| p.distance(Vec3::from(at)) < wide)
            .map(|(_, u)| *u)
            .collect();
        assert!(!of.is_empty(), "nothing at {at:?}");
        of.iter().sum::<Vec3>() / of.len() as f32
    }

    #[test]
    fn at_twenty_nothing_has_come_down_and_then_more_and_more() {
        let low = |age: f32| {
            (0..6)
                .map(|s| -near(&moved(age, s), [4.9, -2.0, 8.4], 0.8).y / 6.0)
                .sum::<f32>()
        };
        let all = [20.0, 35.0, 50.0, 65.0, 80.0].map(low);
        assert_eq!(all[0], 0.0);
        assert!(
            all[1] < 1.2,
            "at thirty-five a cheek is where it was: {all:?}"
        );
        assert!(all.windows(2).all(|w| w[1] > w[0]), "{all:?}");
        assert!((5.0..13.0).contains(&all[4]), "{all:?}");
    }

    #[test]
    fn it_gathers_above_what_holds_it() {
        // Outwards: away from the middle of the head.
        let mut out = [0.0f32; 4];
        let places = [
            ([4.6, -5.0, 7.6], 0.8),
            ([3.0, -5.8, 9.4], 0.5),
            ([3.1, 1.95, 9.5], 0.5),
            ([6.7, 5.0, 5.2], 1.0),
        ];
        for seed in 0..6 {
            let all = moved(78.0, seed);
            for (o, (at, wide)) in out.iter_mut().zip(places) {
                let away = Vec3::new(at[0], 0.0, at[2] - 2.0).normalize();
                *o += near(&all, at, wide).dot(away) / 6.0;
            }
        }
        let [jowl, ligament, bag, temple] = out;
        assert!(
            jowl > 1.0 && ligament < 0.3,
            "a jowl behind its ligament: {out:?}"
        );
        assert!(bag > 0.4, "a bag under the eye: {out:?}");
        assert!(temple < -1.0, "a temple goes hollow: {out:?}");
    }

    #[test]
    fn a_jowl_is_not_the_same_on_everyone() {
        let all: Vec<f32> = (0..12)
            .map(|s| -near(&moved(72.0, s), [4.6, -5.0, 7.6], 0.8).y)
            .collect();
        let (low, high) = (
            all.iter().copied().fold(f32::MAX, f32::min),
            all.iter().copied().fold(0.0, f32::max),
        );
        assert!(low > 0.5 && high > 1.6 * low, "{all:?}");
    }

    #[test]
    fn eyes_and_lips_stay_where_they_can_work() {
        let m = Model::shipped();
        for seed in 0..4 {
            let u = come_down(&Genes::drawn(seed, -1.0, 88.0, 0.1), &m.neutral);
            let at = |k: usize| u[LANDMARKS[k] as usize] * 1000.0;
            // The edges of the lids stay on the eye, that goes back; so do they.
            let eye = u[m.eyes()[0]] * 1000.0;
            assert!((-2.0..-0.5).contains(&eye.z) && eye.x == 0.0, "{eye}");
            for k in 36..48 {
                let d = at(k) - eye;
                assert!(
                    d.length() < 1.2,
                    "from the eye, the edge of a lid moved by {d}"
                );
            }
            // Shut lips stay shut: the two sides of a mouth go the same way.
            for (high, low) in [(61, 67), (62, 66), (63, 65)] {
                let d = at(high) - at(low);
                assert!(d.length() < 0.6 && at(high).length() < 5.0, "{high}: {d}");
            }
        }
    }
}
