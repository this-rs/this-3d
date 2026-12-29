//! `cargo run --release -p this-3d-people --example pack_flesh -- <folder> data/flesh.bin`: learns what flesh does when a joint turns. The folder holds the arrays of `rig.npz` and
//! of `lod1.npz` of Momentum Human Rig, unzipped (https://github.com/facebookresearch/MHR, Apache 2.0), as `pack_body` reads them; its eight weights a point, its joints that share a
//! twist and its corrections, learnt from scans, are what our joints are brought to.
use glam::{DMat3, DQuat, DVec3, EulerRot, Quat, Vec3};
use std::path::Path;
#[path = "common/arrays.rs"]
mod arrays;
use arrays::array;
use this_3d_people::flesh::{self, LEAST};
use this_3d_people::frame::{Frame, JOINTS, joint, rolls};
use this_3d_people::genes::Dice;
use this_3d_people::live::{Bend, TERMS, terms};
use this_3d_people::rays::each;
use this_3d_people::sheet;

struct Rig {
    names: Vec<String>,
    turns: Vec<String>,
    parents: Vec<i32>,
    offsets: Vec<DVec3>,
    pre: Vec<DQuat>,
    /// For each number that poses it, what it adds to: a joint, one of its seven numbers, how much.
    does: Vec<Vec<(usize, usize, f64)>>,
    /// The inverse of its bind: a move, a turn, a scale.
    bind: Vec<(DVec3, DQuat, f64)>,
    /// From the turns of the joints to what is hidden, and from there to the points that are kept.
    hears: Vec<(u32, u32, f32)>,
    says: Vec<Vec<Vec3>>,
    base: Vec<DVec3>,
    follows: Vec<Vec<(usize, f64)>>,
}
type Joints = (Vec<[f64; 7]>, Vec<DMat3>, Vec<DVec3>, Vec<f64>);

impl Rig {
    fn read(dir: &Path, ours: &[Vec3]) -> Self {
        let read = |n: &str| array(&dir.join(format!("{n}.npy")));
        let three = |v: Vec<f64>| -> Vec<DVec3> {
            v.as_chunks::<3>()
                .0
                .iter()
                .map(|p| DVec3::new(p[0], p[1], p[2]))
                .collect()
        };
        let all = three(read("base_shape").1);
        // Which of its points each of ours is.
        let kept: Vec<usize> = {
            let mut of = std::collections::HashMap::new();
            let key = |p: DVec3| (p * 200.0).round().as_ivec3();
            for (i, p) in all.iter().enumerate() {
                of.entry(key(*p)).or_insert_with(Vec::new).push(i);
            }
            ours.iter()
                .map(|q| {
                    let q = q.as_dvec3() * 100.0;
                    let k = key(q);
                    (-1..=1)
                        .flat_map(|x| {
                            (-1..=1)
                                .flat_map(move |y| (-1..=1).map(move |z| glam::IVec3::new(x, y, z)))
                        })
                        .flat_map(|d| of.get(&(k + d)).into_iter().flatten())
                        .copied()
                        .min_by(|a, b| {
                            all[*a]
                                .distance_squared(q)
                                .total_cmp(&all[*b].distance_squared(q))
                        })
                        .filter(|i| all[*i].distance(q) < 0.01)
                        .expect("a point of ours that is none of theirs")
                })
                .collect()
        };
        let (shape, does, _) = read("parameter_transform");
        let turns = read("parameter_names").2;
        let does = (0..shape[1])
            .map(|p| {
                (0..shape[0])
                    .filter(|r| does[r * shape[1] + p] != 0.0)
                    .map(|r| (r / 7, r % 7, does[r * shape[1] + p]))
                    .collect()
            })
            .collect();
        let (hears, much) = (read("0.sparse_indices"), read("0.sparse_weight").1);
        let n = much.len();
        let (_, who, _) = read("skin_indices");
        let (_, w, _) = read("skin_weights");
        let says = {
            use std::io::{Read, Seek, SeekFrom};
            let mut f = std::fs::File::open(dir.join("corrective_blendshapes.npy")).unwrap();
            let mut head = [0u8; 10];
            f.read_exact(&mut head).unwrap();
            f.seek(SeekFrom::Start(
                10 + u64::from(u16::from_le_bytes([head[8], head[9]])),
            ))
            .unwrap();
            let mut row = vec![0u8; all.len() * 12];
            (0..3000)
                .map(|_| {
                    f.read_exact(&mut row).unwrap();
                    let of =
                        |i: usize| f32::from_le_bytes([row[i], row[i + 1], row[i + 2], row[i + 3]]);
                    kept.iter()
                        .map(|i| Vec3::new(of(12 * i), of(12 * i + 4), of(12 * i + 8)))
                        .collect()
                })
                .collect()
        };
        Self {
            names: read("joint_names").2,
            turns,
            parents: read("joint_parents").1.iter().map(|x| *x as i32).collect(),
            offsets: three(read("joint_offsets").1),
            pre: read("joint_prerotations")
                .1
                .as_chunks::<4>()
                .0
                .iter()
                .map(|q| DQuat::from_xyzw(q[0], q[1], q[2], q[3]))
                .collect(),
            does,
            bind: read("inverse_bind_pose")
                .1
                .as_chunks::<8>()
                .0
                .iter()
                .map(|t| {
                    (
                        DVec3::new(t[0], t[1], t[2]),
                        DQuat::from_xyzw(t[3], t[4], t[5], t[6]),
                        t[7],
                    )
                })
                .collect(),
            hears: (0..n)
                .map(|k| (hears.1[k] as u32, hears.1[n + k] as u32, much[k] as f32))
                .collect(),
            says,
            base: kept.iter().map(|i| all[*i]).collect(),
            follows: kept
                .iter()
                .map(|i| {
                    (0..8)
                        .filter(|k| w[i * 8 + k] > 0.0)
                        .map(|k| (who[i * 8 + k] as usize, w[i * 8 + k]))
                        .collect()
                })
                .collect(),
        }
    }
    fn joints(&self, pose: &[(&str, f64)]) -> Joints {
        let mut p = vec![[0.0f64; 7]; self.names.len()];
        for (name, x) in pose {
            let k = self
                .turns
                .iter()
                .position(|n| n == name)
                .unwrap_or_else(|| panic!("no {name}"));
            for (j, r, w) in &self.does[k] {
                p[*j][*r] += w * x;
            }
        }
        let (mut turn, mut at, mut size): (Vec<DMat3>, Vec<DVec3>, Vec<f64>) = Default::default();
        for (j, q) in p.iter().enumerate() {
            // (Turns about x, then y, then z, that stay where they are.)
            let own =
                DMat3::from_quat(self.pre[j] * DQuat::from_euler(EulerRot::ZYX, q[5], q[4], q[3]));
            let to = DVec3::new(q[0], q[1], q[2]) + self.offsets[j];
            let s = q[6].exp2();
            if self.parents[j] < 0 {
                turn.push(own);
                at.push(to);
                size.push(s);
            } else {
                let a = self.parents[j] as usize;
                at.push(at[a] + turn[a] * to * size[a]);
                turn.push(turn[a] * own);
                size.push(size[a] * s);
            }
        }
        (p, turn, at, size)
    }
    /// Where its skin is, in metres.
    /// (`flesh`: with what it learnt from scans; without, its bones alone.)
    fn skin(&self, (p, turn, at, size): &Joints, flesh: bool) -> Vec<DVec3> {
        let mut f = Vec::with_capacity(6 * p.len());
        for q in &p[2..] {
            let ((sx, cx), (sy, cy), (sz, cz)) = (q[3].sin_cos(), q[4].sin_cos(), q[5].sin_cos());
            f.extend([
                cy * cz - 1.0,
                -cx * sz + sx * sy * cz,
                sx * sz + cx * sy * cz,
                cy * sz,
                cx * cz + sx * sy * sz - 1.0,
                -sx * cz + cx * sy * sz,
            ]);
        }
        let mut hidden = vec![0.0f32; self.says.len()];
        for (to, from, w) in &self.hears {
            hidden[*to as usize] += w * f[*from as usize] as f32;
        }
        let mut skin: Vec<Vec3> = self.base.iter().map(|p| p.as_vec3()).collect();
        for (h, s) in hidden.iter().zip(&self.says) {
            if flesh && *h > 1e-6 {
                for (p, d) in skin.iter_mut().zip(s) {
                    *p += *d * *h;
                }
            }
        }
        let bones: Vec<(DMat3, DVec3)> = (0..p.len())
            .map(|j| {
                let (t, q, s) = self.bind[j];
                (
                    turn[j] * DMat3::from_quat(q) * (size[j] * s),
                    at[j] + turn[j] * t * size[j],
                )
            })
            .collect();
        skin.iter()
            .zip(&self.follows)
            .map(|(p, w)| {
                w.iter()
                    .map(|(j, m)| (bones[*j].0 * p.as_dvec3() + bones[*j].1) * *m)
                    .sum::<DVec3>()
                    * 0.01
            })
            .collect()
    }
}

/// A pose that people take: numbers for one joint and what shares its twist; `None` where a limb would go through the body, or further than it does.
fn drawn(of: &str, side: &str, d: &mut Dice, rig: &Rig) -> Option<Vec<(String, f64)>> {
    // (As often a little as a lot, for a limb is most often near where it hangs; and, one time in two, far one way and not the others.)
    let much = 0.15 + 0.85 * f64::from(d.one());
    let apart = d.one() < 0.5;
    let mut within = |a: f64, b: f64| {
        let much = if apart {
            0.15 + 0.85 * f64::from(d.one())
        } else {
            much
        };
        (a + (b - a) * f64::from(d.one())) * much
    };
    let own = |n: &str| format!("{side}{n}");
    let pose: Vec<(String, f64)> = match of {
        "clavicle" => vec![
            (own("clavicle_rz"), within(-0.35, 0.35)),
            (own("clavicle_ry"), within(-0.15, 0.55)),
            (own("clavicle_rx"), within(-0.15, 0.15)),
        ],
        "uparm" => vec![
            (own("uparm_ry"), within(-1.25, 1.45)),
            (own("uparm_rz"), within(-1.2, 2.1)),
            (own("uparm_twist"), within(-1.6, 1.8)),
        ],
        "lowarm" => vec![(own("elbow_bend"), within(-0.1, 2.5))],
        "wrist" => vec![
            (own("wrist_ry"), within(-0.7, 0.7)),
            (own("wrist_rz"), within(-1.2, 1.2)),
            (own("lowarm_twist"), within(-2.0, 1.4)),
        ],
        "upleg" => vec![
            (own("upleg_ry"), within(-2.2, 2.2)),
            (own("upleg_rz"), within(-2.2, 2.2)),
            (own("upleg_twist"), within(-1.2, 0.8)),
        ],
        "lowleg" => vec![(own("knee_bend"), within(-0.1, 2.4))],
        "foot" => vec![
            (own("foot_bend"), within(-0.9, 0.8)),
            (own("foot_lean0"), within(-0.3, 0.3)),
            (own("foot_lean1"), within(-0.3, 0.3)),
            (own("lowleg_twist"), within(-0.6, 0.6)),
        ],
        "ball" => vec![(own("ball_bend"), within(-1.2, 0.6))],
        spine => vec![
            (format!("{spine}_rx_flexible"), within(-0.35, 0.35)),
            (format!("{spine}_ry_flexible"), within(-0.35, 0.35)),
            (format!("{spine}_rz_flexible"), within(-0.35, 0.45)),
        ],
    };
    let far = match of {
        "uparm" => Some("lowarm"),
        "upleg" => Some("lowleg"),
        _ => None,
    };
    if let Some(end) = far {
        let j = rig.joints(
            &pose
                .iter()
                .map(|(n, x)| (n.as_str(), *x))
                .collect::<Vec<_>>(),
        );
        let at = |n: &str| j.2[rig.names.iter().position(|x| *x == own(n)).unwrap()];
        let mut v = (at(end) - at(of)).normalize();
        v.x *= if side == "l_" { 1.0 } else { -1.0 };
        let not = if of == "uparm" {
            v.x < -0.55 * v.z.max(0.0) - 0.05 || v.z < -0.75 || (v.y > 0.2 && v.z < -0.35)
        } else {
            v.y > 0.45 || v.x < -0.35 || v.z < -0.55 || v.x > 0.85
        };
        if not {
            return None;
        }
    }
    Some(pose)
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let f = Frame::shipped();
    let rig = Rig::read(Path::new(&a[0]), &f.mean);
    // Which joint of theirs turns as each of ours does: the last of those that are one here.
    let theirs: Vec<usize> = JOINTS
        .iter()
        .map(|(n, _)| {
            let n = match *n {
                "hips" => "root".to_owned(),
                "neck" | "head" | "spine0" | "spine1" | "spine2" | "spine3" => format!("c_{n}"),
                "l_foot" | "r_foot" => format!("{}transversetarsal", &n[..2]),
                // (Those inside a limb are turned by what turns ours.)
                n if n.contains("_roll") => "root".to_owned(),
                n => n.to_owned(),
            };
            rig.names.iter().position(|x| *x == n).unwrap()
        })
        .collect();
    let rest = rig.joints(&[]);
    let off = rig
        .skin(&rest, true)
        .iter()
        .zip(&f.mean)
        .map(|(a, b)| a.distance(b.as_dvec3()))
        .fold(0.0, f64::max);
    assert!(off < 5e-5, "their body at rest is {off} m from ours");
    let inside = rolls(&f.joints);
    let near = sheet::around(f.mean.len(), &f.triangles);
    let mut bends = Vec::new();
    for (of, many) in [
        ("spine1", 500),
        ("spine2", 500),
        ("spine3", 500),
        ("clavicle", 500),
        ("uparm", 900),
        ("lowarm", 80),
        ("wrist", 600),
        ("upleg", 700),
        ("lowleg", 80),
        ("foot", 700),
        ("ball", 80),
    ] {
        let sides: &[&str] = if of.starts_with("spine") {
            &[""]
        } else {
            &["l_", "r_"]
        };
        for side in sides {
            let k = joint(&format!("{side}{of}"));
            // Where an arm, or a thigh, folds the skin of a trunk.
            let folds: Vec<f32> = f
                .mean
                .iter()
                .map(|q| {
                    let far = q.distance(f.joints[k]);
                    f32::from(u8::from(match of {
                        "uparm" | "upleg" => far < 0.20,
                        _ => false,
                    }))
                })
                .collect();
            let mut d = Dice(0xF1E5 + k as u64);
            let mut poses = Vec::new();
            while poses.len() < many {
                poses.extend(drawn(of, side, &mut d, &rig));
            }
            // For each: how the joint turned, what our bones make of our skin, and what theirs is.
            type Seen = (Quat, Vec<Vec3>, f64, Vec<(DMat3, DVec3)>);
            let seen: Vec<Seen> = each(poses.len(), |i| {
                let pose: Vec<(&str, f64)> =
                    poses[i].iter().map(|(n, x)| (n.as_str(), *x)).collect();
                let j = rig.joints(&pose);
                let mut turn: Vec<DMat3> = theirs
                    .iter()
                    .map(|t| j.1[*t] * rest.1[*t].transpose())
                    .collect();
                for r in &inside {
                    let of = turn[JOINTS[r.of].1].transpose() * turn[r.of];
                    let q = r.turn(DQuat::from_mat3(&of).as_quat().to_array());
                    turn[r.joint] =
                        turn[JOINTS[r.joint].1] * DMat3::from_quat(Quat::from_array(q).as_dquat());
                }
                let mut at = vec![j.2[theirs[0]] * 0.01];
                for (b, (_, p)) in JOINTS.iter().enumerate().skip(1) {
                    at.push(at[*p] + turn[*p] * (f.joints[b] - f.joints[*p]).as_dvec3());
                }
                let (mut skin, bones) = (rig.skin(&j, true), rig.skin(&j, false));
                // (Between an arm and a chest, or a neck, two skins that touch are one behind the other in what was learnt: a fold has a round bottom.)
                if folds.iter().any(|m| *m > 0.0) {
                    let mut p: Vec<Vec3> = skin.iter().map(|q| q.as_vec3()).collect();
                    let was = p.clone();
                    sheet::unfolded(&mut p, &f.triangles, &near, &folds, 40);
                    for (q, (a, b)) in skin.iter_mut().zip(p.iter().zip(&was)) {
                        *q += (*a - *b).as_dvec3();
                    }
                }
                let mut worst = 0.0f64;
                let mut lacks = Vec::with_capacity(skin.len());
                let mut moves = Vec::with_capacity(skin.len());
                for ((p, w), (to, bare)) in
                    f.mean.iter().zip(&f.follows).zip(skin.iter().zip(&bones))
                {
                    let (mut m, mut t) = (DMat3::ZERO, DVec3::ZERO);
                    for (b, much) in w.iter() {
                        let much = f64::from(much);
                        m += turn[b] * much;
                        t += (at[b] - turn[b] * f.joints[b].as_dvec3()) * much;
                    }
                    let miss = *to - (m * p.as_dvec3() + t);
                    worst = worst.max((*bare - (m * p.as_dvec3() + t)).length());
                    // (Told before the bones move it. Where two turns cancel each other there is no before: the least that answers is taken.)
                    let own = m.transpose() * m + DMat3::from_diagonal(DVec3::splat(1e-3));
                    lacks.push((own.inverse() * (m.transpose() * miss)).as_vec3());
                    moves.push((m, miss));
                }
                let p = JOINTS[k].1;
                let q = DQuat::from_mat3(&(turn[p].transpose() * turn[k])).as_quat();
                (if q.w < 0.0 { -q } else { q }, lacks, worst, moves)
            });
            // Four in five are learnt from, the others judge.
            let learn = many * 4 / 5;
            let t: Vec<[f32; TERMS]> = seen.iter().map(|s| terms(s.0.to_array())).collect();
            let fields = flesh::learnt(
                &t[..learn],
                &seen[..learn]
                    .iter()
                    .map(|s| s.1.clone())
                    .collect::<Vec<_>>(),
                1e-4,
            );
            let (shapes, by) = flesh::few(&fields, &t[..learn], 0.004);
            // (What bends one way only: about what, by the furthest it was seen to.)
            let most = seen
                .iter()
                .map(|s| Vec3::new(s.0.x, s.0.y, s.0.z))
                .max_by(|a, b| a.length().total_cmp(&b.length()))
                .unwrap();
            let one = ["lowarm", "lowleg", "ball"].contains(&of);
            let bend = Bend {
                joint: k,
                hinge: if one {
                    most.normalize().to_array()
                } else {
                    [0.0; 3]
                },
                ..Bend::default()
            };
            let bend = Bend {
                shapes: shapes
                    .iter()
                    .zip(&by)
                    .map(|(s, by)| {
                        // (How much there is of it, at most: what is under a tenth of a millimetre then is nothing.)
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
                    .collect(),
                by,
                seen: seen.iter().map(|s| s.0.to_array()).collect(),
                ..bend
            };
            let turns = bend.seen.clone();
            let bend = bend.bounded(&turns);
            let (mut was, mut is) = (Vec::new(), Vec::new());
            for s in &seen[learn..] {
                let mut to = vec![[0.0f32; 3]; f.mean.len()];
                bend.add(s.0.to_array(), &mut to);
                for (d, (m, miss)) in to.iter().zip(&s.3) {
                    if miss.length() > 0.001 {
                        was.push(miss.length());
                        is.push((*miss - *m * Vec3::from(*d).as_dvec3()).length());
                    }
                }
            }
            let at = |v: &mut Vec<f64>, x: f64| {
                v.sort_by(f64::total_cmp);
                1000.0 * v[((v.len() - 1) as f64 * x) as usize]
            };
            // (Ours are their bones: what is left is what flesh does.)
            println!(
                "{:<11} bones alone, off by {:.2} mm at the most",
                JOINTS[k].0,
                1000.0 * seen.iter().map(|s| s.2).fold(0.0, f64::max)
            );
            println!(
                "{:<11} {:>2} shapes, {:>6} moves; off by (mm, half, 95 %, 99 %): {:.1} {:.1} {:.1} without, {:.1} {:.1} {:.1} with",
                JOINTS[k].0,
                bend.shapes.len(),
                bend.shapes.iter().map(Vec::len).sum::<usize>(),
                at(&mut was, 0.5),
                at(&mut was, 0.95),
                at(&mut was, 0.99),
                at(&mut is, 0.5),
                at(&mut is, 0.95),
                at(&mut is, 0.99)
            );
            bends.push(bend);
        }
    }
    let o = flesh::write(&bends);
    println!("{} KB", o.len() / 1024);
    std::fs::write(&a[1], o).unwrap();
}
