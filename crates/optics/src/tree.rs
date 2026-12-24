//! A bounding-volume hierarchy over boxes: of the triangles of a mesh, in its
//! own frame, or of the objects of a scene for a graphics processor.
//!
//! Only `+ - * /` and comparisons are used here, in a fixed order: the build
//! gives the same bits natively and on wasm32.
use glam::DVec3 as V;

const BINS: usize = 16;
/// Boxes are padded so that a rounded slab test never rejects what lies on a
/// face of one.
const PAD: f64 = 1e-9;

#[derive(Clone)]
pub(crate) struct Node {
    pub lo: V,
    pub hi: V,
    /// Leaf: first item. Inner node: right child (the left one follows).
    pub start: u32,
    /// Zero for an inner node.
    pub count: u32,
    pub axis: u32,
}

/// `leaf` items at most in a leaf, and boxes halved by count from the depth
/// `even` on, which bounds the height for any input. The order of the items
/// comes with the nodes.
pub(crate) fn build(bounds: &[(V, V)], leaf: usize, even: usize) -> (Vec<Node>, Vec<u32>) {
    let mut order: Vec<u32> = (0..bounds.len() as u32).collect();
    let mut nodes = Vec::with_capacity(bounds.len());
    if !bounds.is_empty() {
        let all = [0, bounds.len()];
        split(&mut nodes, bounds, &mut order, all, 0, [leaf, even]);
    }
    (nodes, order)
}
/// The same, no leaf further than `deep` from the root.
#[cfg(feature = "gpu")]
pub(crate) fn shallow(bounds: &[(V, V)], leaf: usize, deep: usize) -> (Vec<Node>, Vec<u32>) {
    let halvings = bounds.len().div_ceil(leaf).next_power_of_two().ilog2() as usize;
    build(bounds, leaf, deep.saturating_sub(halvings))
}
/// How far the furthest leaf is from the root.
#[cfg(feature = "gpu")]
pub(crate) fn height(nodes: &[Node]) -> usize {
    let (mut most, mut jobs) = (0, vec![(0, 0)]);
    while let Some((k, deep)) = jobs.pop() {
        most = most.max(deep);
        if nodes[k].count == 0 {
            jobs.extend([(k + 1, deep + 1), (nodes[k].start as usize, deep + 1)]);
        }
    }
    most
}

fn area(lo: V, hi: V) -> f64 {
    let v = hi - lo;
    v.x * (v.y + v.z) + v.y * v.z
}

fn split(
    nodes: &mut Vec<Node>,
    bounds: &[(V, V)],
    order: &mut [u32],
    [start, end]: [usize; 2],
    depth: usize,
    [leaf, even]: [usize; 2],
) {
    let here = nodes.len();
    let (mut lo, mut hi) = (V::splat(f64::INFINITY), V::splat(f64::NEG_INFINITY));
    let (mut clo, mut chi) = (lo, hi);
    for &i in &order[start..end] {
        let (a, b) = bounds[i as usize];
        (lo, hi) = (lo.min(a), hi.max(b));
        (clo, chi) = (clo.min(a + b), chi.max(a + b));
    }
    nodes.push(Node {
        lo: lo - PAD,
        hi: hi + PAD,
        start: start as u32,
        count: (end - start) as u32,
        axis: 0,
    });
    let n = end - start;
    if n <= leaf {
        return;
    }
    // Twice the centroid, binned along each axis.
    let bin = |i: u32, k: usize| {
        let (a, b) = bounds[i as usize];
        let scale = BINS as f64 / (chi[k] - clo[k]);
        (((a[k] + b[k] - clo[k]) * scale) as usize).min(BINS - 1)
    };
    let mut best = (f64::INFINITY, 0, 0);
    if depth < even {
        for k in 0..3 {
            if chi[k] <= clo[k] {
                continue;
            }
            let mut count = [0usize; BINS];
            let mut boxes = [(V::splat(f64::INFINITY), V::splat(f64::NEG_INFINITY)); BINS];
            for &i in &order[start..end] {
                let b = bin(i, k);
                let (a, c) = bounds[i as usize];
                count[b] += 1;
                boxes[b] = (boxes[b].0.min(a), boxes[b].1.max(c));
            }
            // Cost of the items at or after each bin, then a forward sweep.
            let mut right = [(0., 0usize); BINS];
            let mut acc = (V::splat(f64::INFINITY), V::splat(f64::NEG_INFINITY));
            let mut total = 0;
            for b in (1..BINS).rev() {
                acc = (acc.0.min(boxes[b].0), acc.1.max(boxes[b].1));
                total += count[b];
                if total > 0 {
                    right[b] = (area(acc.0, acc.1) * total as f64, total);
                }
            }
            acc = (V::splat(f64::INFINITY), V::splat(f64::NEG_INFINITY));
            total = 0;
            for b in 0..BINS - 1 {
                acc = (acc.0.min(boxes[b].0), acc.1.max(boxes[b].1));
                total += count[b];
                if total == 0 || right[b + 1].1 == 0 {
                    continue;
                }
                let cost = area(acc.0, acc.1) * total as f64 + right[b + 1].0;
                if cost < best.0 {
                    best = (cost, k, b + 1);
                }
            }
        }
    }
    let (mut mid, mut axis) = (start, best.1);
    if best.0.is_finite() {
        let (_, k, cut) = best;
        for j in start..end {
            if bin(order[j], k) < cut {
                order.swap(mid, j);
                mid += 1;
            }
        }
    }
    if mid == start || mid == end {
        // Coincident centroids or a very deep branch: halve by count.
        let extent = chi - clo;
        axis = if extent.x >= extent.y && extent.x >= extent.z {
            0
        } else if extent.y >= extent.z {
            1
        } else {
            2
        };
        let centre = |i: u32| bounds[i as usize].0[axis] + bounds[i as usize].1[axis];
        order[start..end]
            .sort_unstable_by(|&a, &b| centre(a).total_cmp(&centre(b)).then(a.cmp(&b)));
        mid = start + n / 2;
    }
    split(nodes, bounds, order, [start, mid], depth + 1, [leaf, even]);
    let right = nodes.len();
    split(nodes, bounds, order, [mid, end], depth + 1, [leaf, even]);
    nodes[here].start = right as u32;
    nodes[here].count = 0;
    nodes[here].axis = axis as u32;
}
