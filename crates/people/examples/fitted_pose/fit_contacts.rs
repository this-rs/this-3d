use std::collections::{HashMap, HashSet};
type V = [f64; 3];
type Tri = [V; 3];
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn scale(a: V, b: f64) -> V {
    a.map(|x| x * b)
}
fn dot(a: V, b: V) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn length(a: V) -> f64 {
    dot(a, a).sqrt()
}
fn bounds(t: Tri) -> (V, V) {
    (
        std::array::from_fn(|i| t[0][i].min(t[1][i]).min(t[2][i])),
        std::array::from_fn(|i| t[0][i].max(t[1][i]).max(t[2][i])),
    )
}
fn overlap(a: (V, V), b: (V, V)) -> bool {
    (0..3).all(|i| a.0[i] <= b.1[i] && b.0[i] <= a.1[i])
}
fn cells(lo: V, hi: V, mut apply: impl FnMut((i32, i32, i32))) {
    let lo = lo.map(|x| (x / 0.01).floor() as i32);
    let hi = hi.map(|x| (x / 0.01).floor() as i32);
    for x in lo[0]..=hi[0] {
        for y in lo[1]..=hi[1] {
            for z in lo[2]..=hi[2] {
                apply((x, y, z));
            }
        }
    }
}
fn segment(a: V, b: V, t: Tri) -> bool {
    let d = sub(b, a);
    let e1 = sub(t[1], t[0]);
    let e2 = sub(t[2], t[0]);
    let p = cross(d, e2);
    let det = dot(e1, p);
    if det.abs() < 1e-14 {
        return false;
    }
    let r = sub(a, t[0]);
    let u = dot(r, p) / det;
    let q = cross(r, e1);
    let v = dot(d, q) / det;
    let z = dot(e2, q) / det;
    let e = 1e-5;
    u > e && v > e && u + v < 1. - e && z > e && z < 1. - e
}
fn positive(a: Tri, b: Tri) -> bool {
    (0..3).any(|i| segment(a[i], a[(i + 1) % 3], b) || segment(b[i], b[(i + 1) % 3], a))
}
pub fn contacts(
    p: &[V],
    idx: &[[usize; 3]],
    q: &[V],
    jdx: &[[usize; 3]],
) -> (HashSet<(usize, usize)>, usize) {
    let mut grid: HashMap<(i32, i32, i32), Vec<usize>> = HashMap::new();
    let triangles = idx.iter().map(|t| t.map(|i| p[i])).collect::<Vec<_>>();
    let boxes = triangles.iter().map(|t| bounds(*t)).collect::<Vec<_>>();
    for (i, (lo, hi)) in boxes.iter().enumerate() {
        cells(*lo, *hi, |c| grid.entry(c).or_default().push(i));
    }
    let mut out = HashSet::new();
    let mut oracle = 0;
    for (j, t) in jdx.iter().enumerate() {
        let t = t.map(|i| q[i]);
        let bb = bounds(t);
        let mut candidates = HashSet::new();
        cells(bb.0, bb.1, |c| {
            if let Some(v) = grid.get(&c) {
                candidates.extend(v.iter().copied())
            }
        });
        let hit: HashSet<_> = candidates
            .into_iter()
            .filter(|&i| overlap(boxes[i], bb) && positive(triangles[i], t))
            .collect();
        if j % 997 == 0 {
            let truth: HashSet<_> = triangles
                .iter()
                .enumerate()
                .filter(|(i, a)| overlap(boxes[*i], bb) && positive(**a, t))
                .map(|(i, _)| i)
                .collect();
            assert_eq!(hit, truth);
            oracle += 1;
        }
        for i in hit {
            out.insert((i, j));
        }
    }
    (out, oracle)
}
pub fn ratio(a: Tri, b: Tri) -> Option<(f64, f64, f64)> {
    let e = sub(a[1], a[0]);
    let f = sub(a[2], a[0]);
    let u = length(e);
    if u < 1e-12 {
        return None;
    }
    let v = dot(f, e) / u;
    let w2 = dot(f, f) - v * v;
    if w2 < 1e-20 {
        return None;
    }
    let w = w2.sqrt();
    let ei = sub(b[1], b[0]);
    let fi = sub(b[2], b[0]);
    let x = scale(ei, 1. / u);
    let y = scale(sub(fi, scale(x, v)), 1. / w);
    let g00 = dot(x, x);
    let g11 = dot(y, y);
    let g01 = dot(x, y);
    let disc = ((g00 - g11).powi(2) + 4. * g01 * g01).sqrt();
    Some((
        ((g00 + g11 - disc) * 0.5).max(0.).sqrt(),
        ((g00 + g11 + disc) * 0.5).sqrt(),
        length(cross(ei, fi)) / (u * w),
    ))
}
pub fn quant(v: &mut [f64], q: f64) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    v.sort_by(f64::total_cmp);
    v[((v.len() - 1) as f64 * q).round() as usize]
}
