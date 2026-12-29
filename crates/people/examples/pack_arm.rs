//! `cargo run --release -p this-3d-people --example pack_arm -- data/flesh.bin [size] [poses] [kept]`: what the flesh of a shoulder and of an elbow does, found by a solver of bones and muscles
//! (`arm`, `solid`) in a few hundred poses over all that an arm can do, and packed as `flesh` reads it, in the place of what that file said of them (`pack_flesh`, learnt from scans) but where an arm hangs. `size`: that of its cubes, in metres.
//! It needs nothing but the body that ships with this crate. With a fourth word, the file where what was found is kept: it is learnt from again without being looked for.
use glam::{Mat3, Quat, Vec3};
use this_3d_people::arm::{Arm, Held, rhythm};
use this_3d_people::flesh::{self, LEAST};
use this_3d_people::frame::{Frame, joint};
use this_3d_people::genes::Dice;
use this_3d_people::live::{Bend, TERMS, terms};
use this_3d_people::rays::each;

fn lisse(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// A turn of an arm that people do: from hanging to upright, from behind the back to across the chest, and about itself.
fn drawn(d: &mut Dice, rest: Vec3, highest: f32) -> Quat {
    // (The ends of what it can do are looked at more than the middle.)
    let wide = |d: &mut Dice, a: f32, b: f32| {
        let x = d.one();
        let x = if d.one() < 0.35 {
            lisse(0.0, 1.0, x)
        } else {
            x
        };
        a + (b - a) * x
    };
    let high = wide(d, 6.0, highest);
    let (least, most) = (
        -100.0
            + 38.0 * lisse(42.0, 62.0, high)
            + 30.0 * lisse(55.0, 95.0, high)
            + 25.0 * lisse(110.0, 160.0, high),
        92.0 + 40.0 * lisse(35.0, 65.0, high) * lisse(140.0, 100.0, high),
    );
    let round = wide(d, least, most).to_radians();
    // (About itself: a hand goes from beside the ear to the small of the back.)
    let about = wide(d, -105.0, 72.0);
    let (s, c) = high.to_radians().sin_cos();
    let to = Vec3::new(s * round.cos(), -c, s * round.sin());
    Quat::from_axis_angle(to, about.to_radians()) * Quat::from_rotation_arc(rest, to)
}

type Seen = (Quat, Vec<Vec3>);

/// What was found, as it is kept: how many, then for each its turn and what each point lacks.
fn kept(file: &str, find: impl FnOnce() -> Vec<Seen>) -> Vec<Seen> {
    let real = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
    let points = Frame::shipped().mean.len();
    if let Ok(b) = std::fs::read(file) {
        return b
            .chunks_exact(4 * (4 + 3 * points))
            .map(|b| {
                let v: Vec<f32> = b.chunks_exact(4).map(real).collect();
                (
                    Quat::from_xyzw(v[0], v[1], v[2], v[3]),
                    v[4..].chunks_exact(3).map(Vec3::from_slice).collect(),
                )
            })
            .collect();
    }
    let found = find();
    let mut b = Vec::new();
    for (q, d) in &found {
        b.extend(q.to_array().iter().flat_map(|x| x.to_le_bytes()));
        b.extend(
            d.iter()
                .flat_map(|d| d.to_array())
                .flat_map(f32::to_le_bytes),
        );
    }
    if !file.is_empty() {
        std::fs::write(file, b).unwrap();
    }
    found
}

/// The shapes that tell what was seen; how far off they are on what they did not learn from.
fn learnt(k: usize, hinge: [f32; 3], seen: &[Seen], held_out: usize, lost: f64) -> Bend {
    let t: Vec<[f32; TERMS]> = seen.iter().map(|s| terms(s.0.to_array())).collect();
    let learn = seen.len() - held_out;
    let fields: Vec<Vec<Vec3>> = seen[..learn].iter().map(|s| s.1.clone()).collect();
    let (shapes, by) = flesh::few(
        &flesh::learnt(&t[..learn], &fields, 1e-4),
        &t[..learn],
        lost,
    );
    let shapes = shapes
        .iter()
        .zip(&by)
        .map(|(s, by)| {
            let most = t
                .iter()
                .map(|t| by.iter().zip(t).map(|(a, b)| a * b).sum::<f32>().abs())
                .fold(0.0, f32::max);
            s.iter()
                .enumerate()
                .filter(|(_, d)| d.length() * most > LEAST)
                .map(|(i, d)| (i as u32, d.to_array()))
                .collect()
        })
        .collect();
    let turns: Vec<[f32; 4]> = seen.iter().map(|s| s.0.to_array()).collect();
    let bend = Bend {
        joint: k,
        hinge,
        shapes,
        by,
        seen: turns.clone(),
        ..Bend::default()
    }
    .bounded(&turns);
    let (mut was, mut is) = (Vec::new(), Vec::new());
    for (q, d) in &seen[learn..] {
        let mut to = vec![[0.0f32; 3]; d.len()];
        bend.add(q.to_array(), &mut to);
        for (a, b) in to.iter().zip(d) {
            if b.length() > 0.001 {
                was.push(b.length());
                is.push(b.distance(Vec3::from(*a)));
            }
        }
    }
    let at = |v: &mut Vec<f32>, x: f32| {
        v.sort_by(f32::total_cmp);
        1000.0 * v[((v.len() - 1) as f32 * x) as usize]
    };
    println!(
        "{:<9} {:>2} shapes; off by (mm, half, 95 %, 99 %): {:.1} {:.1} {:.1} without, {:.1} {:.1} {:.1} with",
        this_3d_people::frame::JOINTS[k].0,
        bend.shapes.len(),
        at(&mut was, 0.5),
        at(&mut was, 0.95),
        at(&mut was, 0.99),
        at(&mut is, 0.5),
        at(&mut is, 0.95),
        at(&mut is, 0.99)
    );
    bend
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let size: f32 = a.get(2).map_or(0.007, |s| s.parse().expect("a size"));
    let many: usize = a.get(3).map_or(600, |s| s.parse().expect("how many poses"));
    let f = Frame::shipped();
    let at = |n: &str| f.joints[joint(n)];
    let (root, shoulder, elbow, wrist) = (
        at("l_clavicle"),
        at("l_uparm"),
        at("l_lowarm"),
        at("l_wrist"),
    );
    let rest = (elbow - shoulder).normalize();
    let hinge = rest.cross((wrist - elbow).normalize()).normalize();
    let arm = Arm::new(size);
    println!("{:?} points and cubes", arm.size());
    let mut all = flesh::read(&std::fs::read(&a[1]).unwrap()).unwrap();
    // (What a collarbone does by itself stays what was learnt: what is found here goes on top of it.)
    let collars: Vec<Bend> = all
        .iter()
        .filter(|b| b.joint == joint("l_clavicle"))
        .cloned()
        .collect();
    // (Fades where the solid ends: past there, bones say all.)
    let whole: Vec<f32> = f
        .mean
        .iter()
        .map(|q| {
            let along = (*q - elbow).dot((wrist - elbow).normalize()) / elbow.distance(wrist);
            lisse(0.012, 0.030, q.x)
                * lisse(1.462, 1.445, q.y)
                * lisse(1.06, 1.09, q.y)
                * lisse(0.92, 0.80, along)
        })
        .collect();
    // What the bones lack of the skin, before they carry it.
    let lacks = |h: &Held,
                 own: &(dyn Fn(&mut [[f32; 3]]) + Sync),
                 skin: &[Vec3],
                 still: &[Vec3]|
     -> Vec<Vec3> {
        let to = |q: Quat, c: Vec3, from: Vec3| (Mat3::from_quat(q), c - q * from);
        let trunk = (Mat3::IDENTITY, Vec3::ZERO);
        let collar = to(h.collar, root, root);
        let s = h.collar * (shoulder - root) + root;
        let upper = h.collar * h.arm;
        let e = s + upper * (elbow - shoulder);
        let low = upper * h.elbow;
        let bones: Vec<(Mat3, Vec3)> = (0..f.joints.len())
            .map(|j| {
                let name = this_3d_people::frame::JOINTS[j].0;
                let Some(n) = name.strip_prefix("l_") else {
                    return trunk;
                };
                match n {
                    "clavicle" => collar,
                    "uparm" => to(upper, s, shoulder),
                    "upleg" | "lowleg" | "foot" | "ball" => trunk,
                    _ => to(low, e, elbow),
                }
            })
            .collect();
        let mut already = vec![[0.0f32; 3]; f.mean.len()];
        own(&mut already);
        let mut out = vec![Vec3::ZERO; f.mean.len()];
        for ((i, _), (is, was)) in arm.skin.iter().zip(skin.iter().zip(still)) {
            let i = *i as usize;
            if whole[i] <= 0.0 {
                continue;
            }
            let (mut m, mut t) = (Mat3::ZERO, Vec3::ZERO);
            for (b, much) in f.follows[i].iter() {
                m += bones[b].0 * much;
                t += bones[b].1 * much;
            }
            // (From how it is at rest, that the skin draws together a little.)
            let miss = (*is - *was) + f.mean[i] - (m * f.mean[i] + t);
            let back = m.transpose() * m + Mat3::from_diagonal(Vec3::splat(1e-3));
            out[i] = (back.inverse() * (m.transpose() * miss) - Vec3::from(already[i])) * whole[i];
        }
        out
    };
    let from = arm.rest();
    let calm = arm.moved((&Held::REST, &from), &Held::REST, 48);
    let still = arm.outside(&calm);
    let mut d = Dice(0xA2);
    let turns: Vec<Quat> = (0..many).map(|_| drawn(&mut d, rest, 172.0)).collect();
    let t = std::time::Instant::now();
    let keep = |n: &str| a.get(4).map_or(String::new(), |k| format!("{k}.{n}"));
    let seen: Vec<Seen> = kept(&keep("arm"), || {
        each(turns.len(), |k| {
            let h = Held::raised(turns[k]);
            let x = arm.moved((&Held::REST, &calm), &h, 40);
            let own =
                |to: &mut [[f32; 3]]| collars.iter().for_each(|b| b.add(h.collar.to_array(), to));
            let q = if h.arm.w < 0.0 { -h.arm } else { h.arm };
            (q, lacks(&h, &own, &arm.outside(&x), &still))
        })
    });
    println!(
        "{} poses in {:?}; the collarbone rises by {:.0} degrees at the most",
        seen.len(),
        t.elapsed(),
        turns
            .iter()
            .map(|t| rhythm(*t).to_axis_angle().1.to_degrees())
            .fold(0.0, f32::max)
    );
    // (People were scanned with their arms down, and how a chest and a shoulder are then is known better than any solver finds it: that stays, and gives way as the arm goes out. So whoever
    // stands is as they were.)
    let scanned: Vec<Bend> = all
        .iter()
        .filter(|b| b.joint == joint("l_uparm"))
        .cloned()
        .collect();
    let mut seen: Vec<Seen> = each(seen.len(), |k| {
        let (q, found) = &seen[k];
        let to = turns[k] * rest;
        let high = (-to.y).clamp(-1.0, 1.0).acos().to_degrees();
        let much = lisse(18.0, 62.0, high);
        let mut known = vec![[0.0f32; 3]; found.len()];
        scanned.iter().for_each(|b| b.add(q.to_array(), &mut known));
        let d = known
            .iter()
            .zip(found)
            .map(|(a, b)| Vec3::from(*a).lerp(*b, much))
            .collect();
        (*q, d)
    });
    // (Nearly all that anyone sees of an arm is one that hangs and swings: it is looked at as often as all the rest.)
    seen.extend((0..many / 2).map(|_| {
        let turn = drawn(&mut d, rest, 18.0);
        let q = rhythm(turn).conjugate() * turn;
        let q = if q.w < 0.0 { -q } else { q };
        let mut known = vec![[0.0f32; 3]; f.mean.len()];
        scanned.iter().for_each(|b| b.add(q.to_array(), &mut known));
        (q, known.into_iter().map(Vec3::from).collect())
    }));
    let nothing = |_: &mut [[f32; 3]]| ();
    let bent: Vec<Seen> = kept(&keep("elbow"), || {
        each(40, |k| {
            // (From held straight to a hand on its shoulder.)
            let q = Quat::from_axis_angle(hinge, (-26.0 + 146.0 * k as f32 / 39.0).to_radians());
            let h = Held {
                elbow: q,
                ..Held::REST
            };
            let x = arm.moved((&Held::REST, &calm), &h, 40);
            (
                if q.w < 0.0 { -q } else { q },
                lacks(&h, &nothing, &arm.outside(&x), &still),
            )
        })
    });
    // The right side is the left one in a mirror.
    let other: Vec<u32> = each(f.mean.len(), |i| {
        let q = f.mean[i] * Vec3::new(-1.0, 1.0, 1.0);
        let (d, j) = f
            .mean
            .iter()
            .enumerate()
            .map(|(j, p)| (p.distance_squared(q), j as u32))
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .unwrap();
        assert!(
            d < 0.004f32.powi(2),
            "a body that is not the same on both sides: {} mm",
            d.sqrt() * 1000.0
        );
        j
    });
    let mirrored = |s: &[Seen]| -> Vec<Seen> {
        s.iter()
            .map(|(q, d)| {
                let d = other
                    .iter()
                    .map(|j| d[*j as usize] * Vec3::new(-1.0, 1.0, 1.0))
                    .collect();
                (Quat::from_xyzw(q.x, -q.y, -q.z, q.w), d)
            })
            .collect()
    };
    // (Mixed, so that those that judge are of every kind.)
    let mixed = |s: Vec<Seen>| -> Vec<Seen> {
        let n = s.len();
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by_key(|k| (k * 7919) % n);
        order.into_iter().map(|k| s[k].clone()).collect()
    };
    let (seen, bent) = (mixed(seen), mixed(bent));
    let mut made = Vec::new();
    for (name, s, hinge, lost) in [
        ("uparm", &seen, Vec3::ZERO, 0.001),
        ("lowarm", &bent, hinge, 0.001),
    ] {
        let held_out = s.len() / 6;
        made.push(learnt(
            joint(&format!("l_{name}")),
            hinge.to_array(),
            s,
            held_out,
            lost,
        ));
        let axis = Vec3::new(hinge.x, -hinge.y, -hinge.z);
        made.push(learnt(
            joint(&format!("r_{name}")),
            axis.to_array(),
            &mirrored(s),
            held_out,
            lost,
        ));
    }
    for m in made {
        for b in all.iter_mut().filter(|b| b.joint == m.joint) {
            *b = m.clone();
        }
    }
    let o = flesh::write(&all);
    println!("{} KB", o.len() / 1024);
    std::fs::write(&a[1], o).unwrap();
}
