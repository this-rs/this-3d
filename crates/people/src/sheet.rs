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
}
