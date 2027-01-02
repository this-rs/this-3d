//! A skin that is asked to pass elsewhere at a few of its places goes there the smoothest way it can: held where nothing changes, it bends as little as it may in between. It is
//! the thin plate of mechanics, solved for on the triangles of the body themselves (its bending, the square of the Laplacian of how far each point goes, is least), and not a
//! push that fades by a rule: such a push always leaves a step where it ends.

use glam::Vec3;

/// The points that are around each.
pub fn around(many: usize, triangles: &[[u32; 3]]) -> Vec<Vec<u32>> {
    let mut near: Vec<Vec<u32>> = vec![Vec::new(); many];
    for t in triangles {
        for k in 0..3 {
            near[t[k] as usize].extend([t[(k + 1) % 3], t[(k + 2) % 3]]);
        }
    }
    for n in &mut near {
        n.sort_unstable();
        n.dedup();
    }
    near
}

/// How far each point goes, when those of `asked` are asked to go so far (each with how much it matters), and those that are not `free` do not move.
pub fn bent(near: &[Vec<u32>], free: &[bool], asked: &[(u32, Vec3, f32)]) -> Vec<Vec3> {
    let n = near.len();
    // (A point that is held is at zero, but its own bending counts: what leaves it leaves it level.)
    let mean = |u: &[Vec3], out: &mut [Vec3]| {
        for (i, o) in out.iter_mut().enumerate() {
            *o = if near[i].is_empty() {
                Vec3::ZERO
            } else {
                u[i] - near[i].iter().map(|j| u[*j as usize]).sum::<Vec3>() / near[i].len() as f32
            };
        }
    };
    let back = |v: &[Vec3], out: &mut [Vec3]| {
        out.copy_from_slice(v);
        for (i, near) in near.iter().enumerate() {
            let part = v[i] / near.len().max(1) as f32;
            for j in near {
                out[*j as usize] -= part;
            }
        }
    };
    let mut pull = vec![0.0f32; n];
    let mut right = vec![Vec3::ZERO; n];
    for (i, to, much) in asked {
        pull[*i as usize] += much;
        right[*i as usize] += *to * *much;
    }
    let mut middle = vec![Vec3::ZERO; n];
    let mut apply = |u: &[Vec3], out: &mut [Vec3]| {
        mean(u, &mut middle);
        back(&middle, out);
        for i in 0..n {
            out[i] = if free[i] {
                out[i] + u[i] * pull[i]
            } else {
                Vec3::ZERO
            };
        }
    };
    let dot = |a: &[Vec3], b: &[Vec3]| -> Vec3 {
        a.iter()
            .zip(b)
            .fold(glam::DVec3::ZERO, |s, (a, b)| s + (*a * *b).as_dvec3())
            .as_vec3()
    };
    // (Conjugate gradients, each axis for itself.)
    let mut u = vec![Vec3::ZERO; n];
    let mut r: Vec<Vec3> = (0..n)
        .map(|i| if free[i] { right[i] } else { Vec3::ZERO })
        .collect();
    let mut p = r.clone();
    let mut q = vec![Vec3::ZERO; n];
    let mut was = dot(&r, &r);
    let first = was.max(Vec3::splat(1e-24));
    let over = |a: Vec3, b: Vec3| {
        Vec3::select(
            b.abs().cmpgt(Vec3::splat(1e-30)),
            a / b.max(Vec3::splat(1e-30)),
            Vec3::ZERO,
        )
    };
    for _ in 0..1500 {
        if (was / first).max_element() < 1e-9 {
            break;
        }
        apply(&p, &mut q);
        let a = over(was, dot(&p, &q));
        for i in 0..n {
            u[i] += p[i] * a;
            r[i] -= q[i] * a;
        }
        let now = dot(&r, &r);
        let b = over(now, was);
        for i in 0..n {
            p[i] = r[i] + p[i] * b;
        }
        was = now;
    }
    u
}

/// Takes what is finer than a few points out of a surface, and leaves its breadth: a step in, and a step out (Taubin, 1995). `much`: how much of it, at each point.
pub fn faired(places: &mut [Vec3], near: &[Vec<u32>], much: &[f32], turns: usize) {
    for _ in 0..turns {
        for step in [0.50f32, -0.53] {
            let was = places.to_vec();
            for (i, q) in places.iter_mut().enumerate() {
                if much[i] > 0.0 && !near[i].is_empty() {
                    let m = near[i].iter().map(|j| was[*j as usize]).sum::<Vec3>()
                        / near[i].len() as f32;
                    *q += (m - was[i]) * (step * much[i]);
                }
            }
        }
    }
}

/// How far a skin is closed on itself at each of its points: 0 where its triangles look the same way, 1 where one of them looks aside, or back.
pub fn shut(places: &[Vec3], triangles: &[[u32; 3]]) -> Vec<f32> {
    let is = crate::body::normals(places, triangles);
    let mut flat = vec![1.0f32; is.len()];
    for t in triangles {
        let [a, b, c] = t.map(|i| places[i as usize]);
        let n = (b - a).cross(c - a).normalize_or_zero();
        for i in t {
            let i = *i as usize;
            flat[i] = flat[i].min(is[i].dot(n));
        }
    }
    flat.iter()
        .map(|x| crate::genes::lisse(0.55, 0.15, *x))
        .collect()
}
/// Opens the folds of a skin whose two sides are one behind the other, where it `may`: what is there goes among its neighbours until each has a round bottom.
pub fn unfolded(
    places: &mut [Vec3],
    triangles: &[[u32; 3]],
    near: &[Vec<u32>],
    may: &[f32],
    turns: usize,
) {
    for _ in 0..turns {
        let shut = shut(places, triangles);
        let folded: Vec<usize> = (0..shut.len())
            .filter(|i| shut[*i] > 0.35 && may[*i] > 0.0)
            .collect();
        if folded.is_empty() {
            return;
        }
        let mut goes = vec![false; shut.len()];
        for i in folded {
            goes[i] = true;
            near[i].iter().for_each(|j| goes[*j as usize] = true);
        }
        let was = places.to_vec();
        for i in (0..goes.len()).filter(|i| goes[*i]) {
            let m = near[i].iter().map(|j| was[*j as usize]).sum::<Vec3>();
            places[i] = was[i].lerp(m / near[i].len().max(1) as f32, 0.5);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A square sheet held at its edge and lifted at its middle: it goes there, level at its edge, and nowhere steeper than a plate would be.
    #[test]
    fn a_plate_goes_where_it_is_asked_and_leaves_no_step() {
        const N: usize = 41;
        let at = |i: usize, j: usize| (j * N + i) as u32;
        let mut t = Vec::new();
        for j in 0..N - 1 {
            for i in 0..N - 1 {
                t.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)]);
                t.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
            }
        }
        let near = around(N * N, &t);
        let free: Vec<bool> = (0..N * N)
            .map(|k| (1..N - 1).contains(&(k % N)) && (1..N - 1).contains(&(k / N)))
            .collect();
        let u = bent(&near, &free, &[(at(20, 20), Vec3::Y, 10.0)]);
        let line: Vec<f32> = (0..N).map(|i| u[at(i, 20) as usize].y).collect();
        assert!((line[20] - 1.0).abs() < 0.05, "{line:.3?}");
        assert!(line[1] < 0.02 && line[2] < 0.05, "{line:.3?}");
        let steep = line
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0.0, f32::max);
        assert!(steep < 0.09, "{steep}");
    }

    /// A sheet that is folded back on itself: once it is opened its triangles look the same way as their neighbours, and what was not folded has not moved.
    #[test]
    fn a_fold_is_opened_and_the_rest_stays() {
        const N: usize = 21;
        let at = |i: usize, j: usize| (j * N + i) as u32;
        let mut t = Vec::new();
        for j in 0..N - 1 {
            for i in 0..N - 1 {
                t.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)]);
                t.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
            }
        }
        // (A row of its middle was drawn over the next.)
        let mut p: Vec<Vec3> = (0..N * N)
            .map(|k| {
                let (i, j) = (k % N, k / N);
                let over = if i == 10 { 2.4 } else { 0.0 };
                Vec3::new(i as f32 + over, j as f32, 0.0) * 0.01
            })
            .collect();
        let first = p.clone();
        assert!(shut(&p, &t).iter().any(|s| *s > 0.9));
        unfolded(&mut p, &t, &around(N * N, &t), &[1.0; N * N], 60);
        assert!(shut(&p, &t).iter().all(|s| *s <= 0.35));
        for k in (0..N * N).filter(|k| k % N < 4 || k % N > 18) {
            assert_eq!(p[k], first[k]);
        }
    }
}
