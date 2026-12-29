//! What flesh does when a joint turns. Bones carry skin, each for its part: what is between two of them is their mean, and a mean of two turns is thinner than either. A shoulder
//! that comes down hollows its armpit, a knee that bends loses its point, a wrist that twists is wrung like a cloth. How far the skin of people is from that mean was measured,
//! pose after pose, on a model learnt from scans; what is kept of it, joint by joint, is a few shapes and how much of each there is for a turn: a polynomial of it.

use crate::body::on_triangle;
use crate::frame::{Follows, Frame, JOINTS, limb};
use crate::live::{Bend, NONE, TERMS, bends_from, bends_to, link};
use crate::rays::each;
use glam::{IVec3, Quat, Vec3};
use std::collections::HashMap;
use std::sync::OnceLock;

/// What is left out of a shape (metres).
pub const LEAST: f32 = 0.000_12;

/// That of the ordinary body, told on its points as they are arms out, before any bone moves them.
pub fn shipped() -> &'static [Bend] {
    static ONE: OnceLock<Vec<Bend>> = OnceLock::new();
    ONE.get_or_init(|| {
        let mut b = read(include_bytes!("../data/flesh.bin")).expect("the flesh that ships reads");
        let points = Frame::shipped().mean.len() as u32;
        assert!(
            b.iter()
                .all(|b| b.joint < JOINTS.len()
                    && b.shapes.iter().flatten().all(|(i, _)| *i < points))
        );
        soft(&mut b, Frame::shipped());
        b
    })
}
/// What was measured pose after pose has the noise of a measure: from one point to the next, a millimetre or two that no flesh does, and that a light shows as facets where a shoulder
/// or a hip opens. There, each point goes a little as those around it do. (A knee and an elbow fold: what they do from one point to the next is what they do.)
fn soft(bends: &mut [Bend], f: &Frame) {
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); f.mean.len()];
    for t in &f.triangles {
        for k in 0..3 {
            around[t[k] as usize].push(t[(k + 1) % 3]);
        }
    }
    let round = bends.iter_mut().filter(|b| b.hinge == [0.0; 3]);
    for s in round.flat_map(|b| &mut b.shapes) {
        let mut by = vec![Vec3::ZERO; f.mean.len()];
        for (i, d) in s.iter() {
            by[*i as usize] = Vec3::from(*d);
        }
        for _ in 0..3 {
            by = (0..by.len())
                .map(|i| {
                    let a = &around[i];
                    if a.is_empty() {
                        return by[i];
                    }
                    let m = a.iter().map(|k| by[*k as usize]).sum::<Vec3>() / a.len() as f32;
                    by[i].lerp(m, 0.5)
                })
                .collect();
        }
        *s = by
            .iter()
            .enumerate()
            .filter(|(_, d)| d.length_squared() > 1e-12)
            .map(|(i, d)| (i as u32, d.to_array()))
            .collect();
    }
}
const MAGIC: &[u8; 8] = b"THISFLX1";
pub fn write(bends: &[Bend]) -> Vec<u8> {
    let o = bends_to(bends);
    let mut file = MAGIC.to_vec();
    file.extend((o.len() as u32).to_le_bytes());
    file.extend(miniz_oxide::deflate::compress_to_vec(&o, 9));
    file
}
pub fn read(file: &[u8]) -> Result<Vec<Bend>, String> {
    if file.len() < 12 || &file[..8] != MAGIC {
        return Err("not the flesh of this edition".into());
    }
    let size = u32::from_le_bytes([file[8], file[9], file[10], file[11]]) as usize;
    let o = miniz_oxide::inflate::decompress_to_vec_with_limit(&file[12..], size.min(1 << 26))
        .map_err(|e| format!("the flesh does not unpack: {e}"))?;
    bends_from(&o)
}

/// The skin of a body, arms out, with what its flesh does once its joints have turned so: what the bones are then given to carry.
pub fn told(rest: &[Vec3], turns: &[(usize, Quat)]) -> Vec<Vec3> {
    let mut by = vec![[0.0f32; 3]; rest.len()];
    for b in shipped() {
        let mut own = turns.iter().filter(|t| t.0 == b.joint).peekable();
        if own.peek().is_some() {
            b.add(own.fold(Quat::IDENTITY, |q, t| t.1 * q).to_array(), &mut by);
        }
    }
    rest.iter()
        .zip(by)
        .map(|(q, d)| *q + Vec3::from(d))
        .collect()
}

/// Which three points of a body each of these goes with, and how much with each (`live::link`): those of the triangle that is nearest to it, among what is borne by the same bones:
/// where an arm lies against a chest, its sleeve goes with the arm. What is further than `most` (metres) goes with none.
pub fn links(
    on: &[Vec3],
    triangles: &[[u32; 3]],
    bears: &[Follows],
    what: (&[Vec3], &[Follows]),
    most: f32,
) -> Vec<[u16; 4]> {
    upon(on, triangles, bears, what, most)
        .into_iter()
        .map(|on| {
            on.map_or([NONE, 0, 0, 0], |(t, k)| {
                link(t.map(|i| i as u16), [k.x, k.y])
            })
        })
        .collect()
}
/// The same, of any triangles: the three points of the one that each is on, and how much of each.
pub fn upon(
    on: &[Vec3],
    triangles: &[[u32; 3]],
    bears: &[Follows],
    (places, follows): (&[Vec3], &[Follows]),
    most: f32,
) -> Vec<Option<([u32; 3], Vec3)>> {
    const CELL: f32 = 0.025;
    // (How far a bone that is not the same is worth.)
    const OTHER: f32 = 0.06;
    let cell = |q: Vec3| (q / CELL).floor().as_ivec3();
    let mut grid: HashMap<IVec3, Vec<u32>> = HashMap::new();
    for (i, q) in on.iter().enumerate() {
        grid.entry(cell(*q)).or_default().push(i as u32);
    }
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); on.len()];
    for (k, t) in triangles.iter().enumerate() {
        for i in t {
            around[*i as usize].push(k as u32);
        }
    }
    let apart = |a: &Follows, b: &Follows| -> f32 {
        1.0 - a
            .iter()
            .map(|(j, w)| {
                b.iter()
                    // (Two bones inside one limb are one limb.)
                    .filter(|x| limb(x.0) == limb(j))
                    .map(|x| x.1)
                    .sum::<f32>()
                    .min(w)
            })
            .sum::<f32>()
    };
    each(places.len(), |i| {
        let (q, w) = (places[i], &follows[i]);
        let at = cell(q);
        let mut best = (f32::MAX, 0);
        for far in 1..=(most / CELL).ceil() as i32 {
            for x in -far..=far {
                for y in -far..=far {
                    for z in -far..=far {
                        for c in grid.get(&(at + IVec3::new(x, y, z))).into_iter().flatten() {
                            let d = on[*c as usize].distance_squared(q);
                            if d < best.0 {
                                let d = d + (OTHER * apart(w, &bears[*c as usize])).powi(2);
                                if d < best.0 {
                                    best = (d, *c);
                                }
                            }
                        }
                    }
                }
            }
            // (Nothing further can be nearer.)
            if best.0 < (far as f32 * CELL).powi(2) {
                break;
            }
        }
        if best.0 == f32::MAX || on[best.1 as usize].distance(q) > most {
            return None;
        }
        // (The nearest point is not always one of the triangle that it is on, where what bears them changes fast: those a little further are asked too, and what bears each triangle where it
        // is nearest.)
        let reach = best.0.sqrt() + 0.012;
        let far = (reach / CELL).ceil() as i32;
        let mut there = (f32::MAX, [best.1; 3], Vec3::X);
        for n in 0..(2 * far + 1).pow(3) {
            let side = 2 * far + 1;
            let c = at + IVec3::new(n % side - far, n / side % side - far, n / side / side - far);
            for c in grid.get(&c).into_iter().flatten() {
                if on[*c as usize].distance_squared(q) > reach * reach {
                    continue;
                }
                for t in &around[*c as usize] {
                    let t = triangles[*t as usize];
                    let [a, b, c] = t.map(|i| on[i as usize]);
                    let k = on_triangle(q, a, b, c);
                    let d = (a * k.x + b * k.y + c * k.z).distance_squared(q);
                    if d >= there.0 {
                        continue;
                    }
                    let of = Follows::between([
                        (&bears[t[0] as usize], k.x),
                        (&bears[t[1] as usize], k.y),
                        (&bears[t[2] as usize], k.z),
                    ]);
                    let d = d + (OTHER * apart(w, &of)).powi(2);
                    if d < there.0 {
                        there = (d, t, k);
                    }
                }
            }
        }
        Some((there.1, there.2))
    })
}

/// The shapes that tell best a set of fields, each a sum of `TERMS` of them. `fields`: for each product of a turn, what it does to each point; `turns`: the products of the
/// turns that are looked at. Keeps as many as leave out less than `lost` of the whole.
pub fn few(
    fields: &[Vec<Vec3>],
    turns: &[[f32; TERMS]],
    lost: f64,
) -> (Vec<Vec<Vec3>>, Vec<[f32; TERMS]>) {
    // (The parts that count are those of the turns that are done: the products, each against each, over them.)
    let n = TERMS;
    let mut own = vec![vec![0.0f64; n]; n];
    for (i, row) in own.iter_mut().enumerate() {
        for (j, x) in row.iter_mut().enumerate() {
            *x = turns
                .iter()
                .map(|t| f64::from(t[i]) * f64::from(t[j]))
                .sum::<f64>()
                / turns.len() as f64;
        }
    }
    for (i, row) in own.iter_mut().enumerate() {
        row[i] += 1e-12;
    }
    // own = L Lᵀ; the fields, seen through L, have orthogonal shapes: the eigenvectors of Lᵀ F Fᵀ L.
    let l = cholesky(&own);
    let gram: Vec<Vec<f64>> = each(n, |i| {
        (0..n)
            .map(|j| {
                fields[i]
                    .iter()
                    .zip(&fields[j])
                    .map(|(a, b)| f64::from(a.dot(*b)))
                    .sum()
            })
            .collect()
    });
    let mid = |a: &[Vec<f64>], b: &[Vec<f64>]| -> Vec<Vec<f64>> {
        (0..n)
            .map(|i| {
                (0..n)
                    .map(|j| (0..n).map(|k| a[i][k] * b[k][j]).sum())
                    .collect()
            })
            .collect()
    };
    let turned: Vec<Vec<f64>> = (0..n).map(|i| (0..n).map(|j| l[j][i]).collect()).collect();
    let (values, vectors) = eigen(mid(&mid(&turned, &gram), &l));
    let whole: f64 = values.iter().map(|v| v.max(0.0)).sum();
    let mut rank: Vec<usize> = (0..n).collect();
    rank.sort_by(|a, b| values[*b].total_cmp(&values[*a]));
    let mut kept = Vec::new();
    let mut left = whole;
    for k in rank {
        if left <= lost * whole || values[k] <= 0.0 {
            break;
        }
        left -= values[k];
        kept.push(k);
    }
    // A shape is what an eigenvector makes of the fields; how much of it, what is left of the products.
    let shapes: Vec<Vec<Vec3>> = each(kept.len(), |k| {
        let v: Vec<f32> = (0..n)
            .map(|i| (0..n).map(|j| l[i][j] * vectors[j][kept[k]]).sum::<f64>() as f32)
            .collect();
        (0..fields[0].len())
            .map(|p| (0..n).map(|i| fields[i][p] * v[i]).sum())
            .collect()
    });
    // (Least squares of the fields on the shapes, that are orthogonal.)
    let by = shapes
        .iter()
        .map(|s| {
            let size: f64 = s.iter().map(|d| f64::from(d.length_squared())).sum();
            std::array::from_fn(|i| {
                (s.iter()
                    .zip(&fields[i])
                    .map(|(a, b)| f64::from(a.dot(*b)))
                    .sum::<f64>()
                    / size.max(1e-30)) as f32
            })
        })
        .collect();
    (shapes, by)
}

pub fn cholesky(a: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let n = a.len();
    let mut l = vec![vec![0.0; n]; n];
    for i in 0..n {
        for j in 0..=i {
            let s: f64 = a[i][j] - (0..j).map(|k| l[i][k] * l[j][k]).sum::<f64>();
            l[i][j] = if i == j {
                s.max(1e-18).sqrt()
            } else {
                s / l[j][j]
            };
        }
    }
    l
}

/// The eigenvalues of a symmetric matrix and its eigenvectors, by columns (Jacobi's turns).
fn eigen(mut a: Vec<Vec<f64>>) -> (Vec<f64>, Vec<Vec<f64>>) {
    let n = a.len();
    let mut v: Vec<Vec<f64>> = (0..n)
        .map(|i| (0..n).map(|j| f64::from(u8::from(i == j))).collect())
        .collect();
    for _ in 0..60 {
        let off: f64 = (0..n)
            .flat_map(|i| (0..i).map(move |j| (i, j)))
            .map(|(i, j)| a[i][j] * a[i][j])
            .sum();
        let on: f64 = (0..n).map(|i| a[i][i] * a[i][i]).sum();
        if off <= 1e-22 * on {
            break;
        }
        for p in 0..n {
            for q in p + 1..n {
                if a[p][q].abs() < 1e-300 {
                    continue;
                }
                let t = {
                    let h = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
                    h.signum() / (h.abs() + (h * h + 1.0).sqrt())
                };
                let c = 1.0 / (t * t + 1.0).sqrt();
                let s = t * c;
                for r in a.iter_mut() {
                    let (x, y) = (r[p], r[q]);
                    (r[p], r[q]) = (c * x - s * y, s * x + c * y);
                }
                // (`p` is before `q`.)
                let (before, after) = a.split_at_mut(q);
                for (x, y) in before[p].iter_mut().zip(after[0].iter_mut()) {
                    (*x, *y) = (c * *x - s * *y, s * *x + c * *y);
                }
                for r in v.iter_mut() {
                    let (x, y) = (r[p], r[q]);
                    (r[p], r[q]) = (c * x - s * y, s * x + c * y);
                }
            }
        }
    }
    ((0..n).map(|i| a[i][i]).collect(), v)
}

/// The fields that tell best what was seen: for each product of a turn, what it does to each point (least squares, held to small numbers). `seen[k]`: what the points do at the
/// turn `k`.
pub fn learnt(turns: &[[f32; TERMS]], seen: &[Vec<Vec3>], held: f64) -> Vec<Vec<Vec3>> {
    let (n, many) = (TERMS, turns.len() as f64);
    let size: Vec<f64> = (0..n)
        .map(|i| (turns.iter().map(|t| f64::from(t[i]).powi(2)).sum::<f64>() / many).sqrt() + 1e-6)
        .collect();
    let mut a = vec![vec![0.0f64; n]; n];
    for (i, row) in a.iter_mut().enumerate() {
        for (j, x) in row.iter_mut().enumerate() {
            *x = turns
                .iter()
                .map(|t| f64::from(t[i]) / size[i] * f64::from(t[j]) / size[j])
                .sum::<f64>()
                / many;
        }
        row[i] += held;
    }
    let l = cholesky(&a);
    // (What each turn seen weighs in each field: the same for every point.)
    let weigh: Vec<Vec<f32>> = each(turns.len(), |k| {
        let mut x: Vec<f64> = (0..n)
            .map(|i| f64::from(turns[k][i]) / size[i] / many)
            .collect();
        for i in 0..n {
            x[i] = (x[i] - (0..i).map(|j| l[i][j] * x[j]).sum::<f64>()) / l[i][i];
        }
        for i in (0..n).rev() {
            x[i] = (x[i] - (i + 1..n).map(|j| l[j][i] * x[j]).sum::<f64>()) / l[i][i];
        }
        x.iter().zip(&size).map(|(x, s)| (x / s) as f32).collect()
    });
    each(n, |i| {
        let mut f = vec![Vec3::ZERO; seen[0].len()];
        for (w, s) in weigh.iter().zip(seen) {
            for (f, d) in f.iter_mut().zip(s) {
                *f += *d * w[i];
            }
        }
        f
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live::terms;

    #[test]
    fn a_sleeve_goes_with_the_arm_that_lies_against_a_chest() {
        let on = |j: u8| Follows {
            who: [j, 0, 0, 0],
            much: [1.0, 0.0, 0.0, 0.0],
        };
        // Two skins a centimetre apart: a chest (joint 3), an arm (joint 9).
        let sheet = |x: f32| {
            [[0.0, 0.0], [0.03, 0.0], [0.0, 0.03], [0.03, 0.03]].map(|[y, z]| Vec3::new(x, y, z))
        };
        let places: Vec<Vec3> = sheet(0.0).into_iter().chain(sheet(0.01)).collect();
        let bears: Vec<Follows> = (0..8).map(|i| on(if i < 4 { 3 } else { 9 })).collect();
        let triangles = [[0, 1, 2], [1, 3, 2], [4, 5, 6], [5, 7, 6]];
        // A thread between the two, nearer to the chest.
        let q = Vec3::new(0.004, 0.012, 0.010);
        let l = links(
            &places,
            &triangles,
            &bears,
            (&[q, q, Vec3::splat(5.0)], &[on(9), on(3), on(3)]),
            0.05,
        );
        assert!(
            l[0][..3].iter().all(|i| *i >= 4) && l[1][..3].iter().all(|i| *i < 4),
            "{l:?}"
        );
        assert_eq!(l[2][0], NONE);
        // It is where its shares say it is, but for how far it is off the skin.
        let moved: Vec<[f32; 6]> = places
            .iter()
            .map(|p| [p.x, p.y, p.z, 0.0, 0.0, 0.0])
            .collect();
        let at = crate::live::linked(l[0], &moved);
        assert!(
            (at[0] - 0.01).abs() < 1e-6 && (at[1] - q.y).abs() < 2e-4 && (at[2] - q.z).abs() < 2e-4,
            "{at:?}"
        );
    }

    #[test]
    fn a_few_shapes_tell_again_what_was_seen() {
        // Points that move as a polynomial of the turn says, of two shapes only.
        let mut d = crate::genes::Dice(3);
        let turn = |d: &mut crate::genes::Dice| {
            Quat::from_scaled_axis(Vec3::new(d.both(), d.both(), 0.5 * d.both()) * 1.2)
        };
        let made: [Vec<Vec3>; 2] = std::array::from_fn(|_| {
            (0..50)
                .map(|_| Vec3::new(d.both(), d.both(), d.both()) * 0.01)
                .collect()
        });
        let law = |t: &[f32; TERMS]| [t[0] - 2.0 * t[4], t[2] + 0.5 * t[12] + t[30]];
        let of = |q: Quat| -> Vec<Vec3> {
            let p = law(&terms(q.to_array()));
            (0..50)
                .map(|i| made[0][i] * p[0] + made[1][i] * p[1])
                .collect()
        };
        let turns: Vec<Quat> = (0..160).map(|_| turn(&mut d)).collect();
        let t: Vec<[f32; TERMS]> = turns.iter().map(|q| terms(q.to_array())).collect();
        let seen: Vec<Vec<Vec3>> = turns.iter().map(|q| of(*q)).collect();
        let (shapes, by) = few(&learnt(&t, &seen, 1e-9), &t, 1e-6);
        assert_eq!(shapes.len(), 2);
        let bend = Bend {
            joint: 9,
            shapes: shapes
                .iter()
                .map(|s| {
                    s.iter()
                        .enumerate()
                        .map(|(i, d)| (i as u32, d.to_array()))
                        .collect()
                })
                .collect(),
            by,
            ..Bend::default()
        };
        let bend = Bend {
            seen: turns.iter().map(|q| q.to_array()).collect(),
            ..bend
        };
        for _ in 0..20 {
            let q = turn(&mut d);
            let mut to = vec![[0.0; 3]; 50];
            bend.add(q.to_array(), &mut to);
            for (a, b) in to.iter().zip(of(q)) {
                assert!(Vec3::from(*a).distance(b) < 0.000_2, "{a:?} {b}");
            }
        }
        // It is read as it was written, to a hundredth of a millimetre.
        let again = read(&write(std::slice::from_ref(&bend))).unwrap();
        assert_eq!((again[0].joint, &again[0].by), (9, &bend.by));
        for (a, b) in again[0].shapes.iter().zip(&bend.shapes) {
            assert!(
                a.iter()
                    .zip(b)
                    .all(|(a, b)| a.0 == b.0 && Vec3::from(a.1).distance(b.1.into()) < 0.000_01)
            );
        }
        assert!(read(b"THISFLX1\0\0").is_err());
    }
}
