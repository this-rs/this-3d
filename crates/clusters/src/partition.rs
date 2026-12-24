//! A graph cut into parts of a bounded size, through as little of it as can be: first made coarser, cut there, then refined on the
//! way back. The same input always gives the same parts.
use std::collections::BinaryHeap;

/// The neighbours of node `n` are `to[first[n]..first[n + 1]]`, and `weight` says what it costs to part them.
#[derive(Clone, Debug, Default)]
pub struct Graph {
    pub first: Vec<u32>,
    pub to: Vec<u32>,
    pub weight: Vec<u32>,
    /// What each node counts for in the size of its part.
    pub size: Vec<u32>,
}

impl Graph {
    /// From edges told once each, in any order; those told twice weigh together.
    pub fn from_edges(sizes: Vec<u32>, mut edges: Vec<(u32, u32, u32)>) -> Self {
        for edge in &mut edges {
            if edge.0 > edge.1 {
                *edge = (edge.1, edge.0, edge.2);
            }
        }
        edges.retain(|&(a, b, _)| a != b);
        edges.sort_unstable();
        edges.dedup_by(|next, kept| {
            let same = (next.0, next.1) == (kept.0, kept.1);
            if same {
                kept.2 += next.2;
            }
            same
        });
        let mut first = vec![0_u32; sizes.len() + 1];
        for &(a, b, _) in &edges {
            first[a as usize + 1] += 1;
            first[b as usize + 1] += 1;
        }
        for n in 0..sizes.len() {
            first[n + 1] += first[n];
        }
        let mut at = first.clone();
        let (mut to, mut weight) = (vec![0; 2 * edges.len()], vec![0; 2 * edges.len()]);
        for (a, b, w) in edges {
            for (from, other) in [(a, b), (b, a)] {
                let k = at[from as usize] as usize;
                to[k] = other;
                weight[k] = w;
                at[from as usize] += 1;
            }
        }
        Self {
            first,
            to,
            weight,
            size: sizes,
        }
    }

    pub fn nodes(&self) -> usize {
        self.size.len()
    }

    fn around(&self, node: u32) -> impl Iterator<Item = (u32, u32)> + '_ {
        let span = self.first[node as usize] as usize..self.first[node as usize + 1] as usize;
        self.to[span.clone()]
            .iter()
            .copied()
            .zip(self.weight[span].iter().copied())
    }

    /// The nodes of `kept` alone, numbered in their order; `place` is a table as long as the graph, for scratch.
    fn only(&self, kept: &[u32], place: &mut [u32]) -> Self {
        for (k, &node) in kept.iter().enumerate() {
            place[node as usize] = k as u32;
        }
        let mut out = Self {
            first: Vec::with_capacity(kept.len() + 1),
            size: kept.iter().map(|&n| self.size[n as usize]).collect(),
            ..Self::default()
        };
        out.first.push(0);
        for &node in kept {
            for (other, weight) in self.around(node) {
                let there = place[other as usize];
                if there != u32::MAX {
                    out.to.push(there);
                    out.weight.push(weight);
                }
            }
            out.first.push(out.to.len() as u32);
        }
        for &node in kept {
            place[node as usize] = u32::MAX;
        }
        out
    }
}

/// How many nodes a graph is brought down to before it is first cut.
const COARSE: usize = 80;
/// How full parts are to be on the average, and how full those may be that are still to be cut: without room left over, the last
/// cuts would have no choice, and go through anything.
const FULL: f64 = 0.94;
const STILL: f64 = 0.96;
/// From how many places the first cut is tried.
const SEEDS: usize = 8;
/// How many moves in a row may bring nothing before a refinement goes back to the best that it met.
const PATIENCE: usize = 64;

/// The part of each node, from 0 on, and how many there are. No part is larger than `most`, unless one node alone is.
pub fn split(graph: &Graph, most: u32) -> (Vec<u32>, u32) {
    let whole: u32 = graph.size.iter().sum();
    let parts = (f64::from(whole) / (FULL * f64::from(most))).ceil().max(1.) as u32;
    let mut out = vec![0; graph.nodes()];
    let all: Vec<u32> = (0..graph.nodes() as u32).collect();
    let mut next = 0;
    let mut place = vec![u32::MAX; graph.nodes()];
    halve(graph, &all, parts, most, &mut out, &mut next, &mut place);
    polish(graph, &mut out, next, most);
    (out, next)
}

/// Nodes go from one part to another that they hold to more, whichever cut it was that parted them.
fn polish(graph: &Graph, part: &mut [u32], many: u32, most: u32) {
    let mut held = vec![0_u32; many as usize];
    for (&p, &size) in part.iter().zip(&graph.size) {
        held[p as usize] += size;
    }
    let mut ties: Vec<(u32, u32)> = Vec::new();
    for _ in 0..8 {
        let mut moved = 0;
        for node in 0..graph.nodes() as u32 {
            let own = part[node as usize];
            ties.clear();
            let mut inside = 0;
            for (other, weight) in graph.around(node) {
                let there = part[other as usize];
                if there == own {
                    inside += weight;
                } else if let Some(tie) = ties.iter_mut().find(|tie| tie.0 == there) {
                    tie.1 += weight;
                } else {
                    ties.push((there, weight));
                }
            }
            let size = graph.size[node as usize];
            let Some(&(to, weight)) = ties
                .iter()
                .filter(|tie| held[tie.0 as usize] + size <= most)
                .max_by_key(|tie| (tie.1, std::cmp::Reverse(held[tie.0 as usize])))
            else {
                continue;
            };
            if weight > inside || (weight == inside && held[to as usize] + size < held[own as usize]) {
                part[node as usize] = to;
                held[own as usize] -= size;
                held[to as usize] += size;
                moved += 1;
            }
        }
        if moved == 0 {
            break;
        }
    }
}

fn halve(
    graph: &Graph,
    nodes: &[u32],
    parts: u32,
    most: u32,
    out: &mut [u32],
    next: &mut u32,
    place: &mut [u32],
) {
    let here = graph.only(nodes, place);
    let whole: u32 = here.size.iter().sum();
    if nodes.len() <= 1 || (parts <= 1 && whole <= most) {
        for &node in nodes {
            out[node as usize] = *next;
        }
        *next += 1;
        return;
    }
    let parts = parts.max(2);
    let left = parts / 2;
    let side = bisect(&here, whole, left, parts - left, most);
    let mut sides = [Vec::new(), Vec::new()];
    for (&node, &s) in nodes.iter().zip(&side) {
        sides[usize::from(s)].push(node);
    }
    // A graph that cannot be cut where it was asked, for its nodes are too large, is cut anywhere.
    if sides.iter().any(Vec::is_empty) {
        let half = nodes.len() / 2;
        sides = [nodes[..half].to_vec(), nodes[half..].to_vec()];
    }
    let [a, b] = sides;
    drop(here);
    halve(graph, &a, left, most, out, next, place);
    halve(graph, &b, parts - left, most, out, next, place);
}

/// Two sides, of at most `left` and `right` times `most`.
fn bisect(graph: &Graph, whole: u32, left: u32, right: u32, most: u32) -> Vec<bool> {
    let share = |parts: u32| u64::from(whole) * u64::from(parts) / u64::from(left + right);
    let caps = [left, right].map(|parts| {
        if parts == 1 {
            most
        } else {
            ((f64::from(parts * most) * STILL) as u32).max(share(parts) as u32 + 1)
        }
    });
    let aim = share(left) as u32;
    // Coarser and coarser, each with where the nodes of the one before went.
    let mut ladder: Vec<(Graph, Vec<u32>)> = Vec::new();
    loop {
        let top = ladder.last().map_or(graph, |(g, _)| g);
        if top.nodes() <= COARSE {
            break;
        }
        let (coarser, home) = coarsen(top, (whole / 12).max(1));
        if coarser.nodes() * 20 > top.nodes() * 19 {
            break;
        }
        ladder.push((coarser, home));
    }
    let top = ladder.last().map_or(graph, |(g, _)| g);
    let mut side = first_cut(top, aim, caps);
    while let Some((_, home)) = ladder.pop() {
        let finer = ladder.last().map_or(graph, |(g, _)| g);
        side = home.iter().map(|&h| side[h as usize]).collect();
        refine(finer, &mut side, caps);
    }
    side
}

/// Each node with the neighbour that it holds to most, if that one is still alone.
fn coarsen(graph: &Graph, largest: u32) -> (Graph, Vec<u32>) {
    let n = graph.nodes();
    let mut home = vec![u32::MAX; n];
    let mut size = Vec::with_capacity(n / 2 + 1);
    // Those with few neighbours first: they have the least choice.
    let mut order: Vec<u32> = (0..n as u32).collect();
    order.sort_by_key(|&k| {
        (
            graph.first[k as usize + 1] - graph.first[k as usize],
            k.wrapping_mul(0x9e37_79b9).rotate_left(11),
        )
    });
    for node in order {
        if home[node as usize] != u32::MAX {
            continue;
        }
        let own = graph.size[node as usize];
        let mate = graph
            .around(node)
            .filter(|&(other, _)| {
                home[other as usize] == u32::MAX && own + graph.size[other as usize] <= largest
            })
            .max_by_key(|&(other, w)| (w, std::cmp::Reverse(graph.size[other as usize]), other));
        let to = size.len() as u32;
        home[node as usize] = to;
        size.push(own);
        if let Some((other, _)) = mate {
            home[other as usize] = to;
            size[to as usize] += graph.size[other as usize];
        }
    }
    let many = size.len();
    let mut members = vec![[u32::MAX; 2]; many];
    for (node, &h) in home.iter().enumerate() {
        let pair = &mut members[h as usize];
        pair[usize::from(pair[0] != u32::MAX)] = node as u32;
    }
    let mut out = Graph {
        first: Vec::with_capacity(many + 1),
        to: Vec::with_capacity(graph.to.len() / 2),
        weight: Vec::with_capacity(graph.to.len() / 2),
        size,
    };
    out.first.push(0);
    let mut seen = vec![u32::MAX; many];
    for (coarse, pair) in members.iter().enumerate() {
        let start = out.to.len();
        for &node in pair.iter().filter(|&&node| node != u32::MAX) {
            for (other, weight) in graph.around(node) {
                let there = home[other as usize];
                if there as usize == coarse {
                    continue;
                }
                let at = seen[there as usize];
                if at != u32::MAX && at as usize >= start {
                    out.weight[at as usize] += weight;
                } else {
                    seen[there as usize] = out.to.len() as u32;
                    out.to.push(there);
                    out.weight.push(weight);
                }
            }
        }
        out.first.push(out.to.len() as u32);
    }
    (out, home)
}

fn cut_of(graph: &Graph, side: &[bool]) -> u64 {
    (0..graph.nodes() as u32)
        .flat_map(|node| {
            graph
                .around(node)
                .filter(move |&(other, _)| {
                    node < other && side[node as usize] != side[other as usize]
                })
                .map(|(_, weight)| u64::from(weight))
        })
        .sum()
}

/// Grown from several places until it has its size, then refined: the best of them.
fn first_cut(graph: &Graph, aim: u32, caps: [u32; 2]) -> Vec<bool> {
    let n = graph.nodes();
    let mut best: Option<(u64, u64, Vec<bool>)> = None;
    for k in 0..n.min(SEEDS) {
        let seed = (k * n / n.min(SEEDS)) as u32;
        // `true` is the right side; the left one is grown.
        let mut side = vec![true; n];
        let mut gain = vec![0_i64; n];
        let mut heap = BinaryHeap::from([(i64::MAX, seed)]);
        let mut held = 0;
        let mut fresh = 0;
        while held < aim {
            let Some((told, node)) = heap.pop() else {
                // Another piece of a graph that is not of one piece.
                while fresh < n && !side[fresh] {
                    fresh += 1;
                }
                if fresh == n {
                    break;
                }
                heap.push((i64::MAX, fresh as u32));
                fresh += 1;
                continue;
            };
            if !side[node as usize] || (told != i64::MAX && told != gain[node as usize]) {
                continue;
            }
            let own = graph.size[node as usize];
            if held + own > caps[0] {
                continue;
            }
            side[node as usize] = false;
            held += own;
            for (other, weight) in graph.around(node) {
                if side[other as usize] {
                    gain[other as usize] += i64::from(weight);
                    heap.push((gain[other as usize], other));
                }
            }
        }
        refine(graph, &mut side, caps);
        let over = excess(graph, &side, caps);
        let cut = cut_of(graph, &side);
        if best
            .as_ref()
            .is_none_or(|&(o, c, _)| (over, cut) < (o, c))
        {
            best = Some((over, cut, side));
        }
    }
    best.map_or_else(|| vec![false; n], |(_, _, side)| side)
}

fn sizes(graph: &Graph, side: &[bool]) -> [u32; 2] {
    let mut held = [0; 2];
    for (&s, &size) in side.iter().zip(&graph.size) {
        held[usize::from(s)] += size;
    }
    held
}

fn excess(graph: &Graph, side: &[bool], caps: [u32; 2]) -> u64 {
    let held = sizes(graph, side);
    (0..2)
        .map(|s| u64::from(held[s].saturating_sub(caps[s])))
        .sum()
}

/// Nodes go over one after the other, the one that mends the cut most first, even where it costs something; what is kept is the
/// best that was met on the way.
fn refine(graph: &Graph, side: &mut [bool], caps: [u32; 2]) {
    let n = graph.nodes();
    let mut gain = vec![0_i64; n];
    let mut held = sizes(graph, side);
    let mut moved = vec![false; n];
    for _ in 0..6 {
        let over = held[0] > caps[0] || held[1] > caps[1];
        let mut heap = BinaryHeap::new();
        for node in 0..n as u32 {
            let mut outside = false;
            let mut sum = 0;
            for (other, weight) in graph.around(node) {
                if side[other as usize] == side[node as usize] {
                    sum -= i64::from(weight);
                } else {
                    sum += i64::from(weight);
                    outside = true;
                }
            }
            gain[node as usize] = sum;
            if outside || over {
                heap.push((sum, 0_u32, node));
            }
        }
        moved.fill(false);
        let (mut trail, mut now, mut best, mut kept) = (Vec::new(), 0_i64, 0_i64, 0);
        let mut spare = held;
        let over_at = |held: [u32; 2]| {
            held[0].saturating_sub(caps[0]) + held[1].saturating_sub(caps[1])
        };
        let mut best_over = over_at(held);
        while let Some((told, _, node)) = heap.pop() {
            let k = node as usize;
            if moved[k] || told != gain[k] {
                continue;
            }
            let (from, to) = (usize::from(side[k]), usize::from(!side[k]));
            let own = graph.size[k];
            // It goes where there is room, or out of a side that has too much.
            if spare[to] + own > caps[to] && spare[from] <= caps[from] {
                continue;
            }
            moved[k] = true;
            side[k] = !side[k];
            spare[from] -= own;
            spare[to] += own;
            now += told;
            trail.push(node);
            for (other, weight) in graph.around(node) {
                let o = other as usize;
                if moved[o] {
                    continue;
                }
                let by = 2 * i64::from(weight);
                gain[o] += if side[o] == side[k] { -by } else { by };
                heap.push((gain[o], trail.len() as u32, other));
            }
            let over = over_at(spare);
            if over < best_over || (over == best_over && now > best) {
                (best, best_over, kept) = (now, over, trail.len());
            } else if trail.len() - kept > PATIENCE {
                break;
            }
        }
        for &node in &trail[kept..] {
            side[node as usize] = !side[node as usize];
        }
        held = sizes(graph, side);
        if kept == 0 {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn held(part: &[u32], many: u32) -> Vec<u32> {
        let mut held = vec![0; many as usize];
        for &p in part {
            held[p as usize] += 1;
        }
        held
    }

    #[test]
    fn a_sheet_is_cut_into_parts_that_are_full_and_round() {
        // Each triangle is beside the other of its square, and beside one of the square after it and one of that below.
        let n = 128_u32;
        let mut edges = Vec::new();
        for y in 0..n {
            for x in 0..n {
                let q = 2 * (y * n + x);
                edges.push((q, q + 1, 16));
                if x + 1 < n {
                    edges.push((q + 1, q + 2, 16));
                }
                if y + 1 < n {
                    edges.push((q + 1, q + 2 * n, 16));
                }
            }
        }
        let graph = Graph::from_edges(vec![1; (2 * n * n) as usize], edges);
        let (part, many) = split(&graph, 128);
        let held = held(&part, many);
        assert!(held.iter().all(|&h| (1..=128).contains(&h)));
        assert!(2 * n * n >= many * 118, "{many} parts");
        let border = (0..graph.nodes() as u32)
            .flat_map(|a| graph.around(a).map(move |(b, _)| (a, b)))
            .filter(|&(a, b)| part[a as usize] != part[b as usize])
            .count();
        // A square of 128 triangles has 32 edges around it, the roundest that there can be 28.
        let each = border as f64 / f64::from(many);
        assert!(each < 36., "{each} edges around each");
    }

    #[test]
    fn what_is_not_of_one_piece_is_cut_all_the_same() {
        // A hundred pairs, and a node alone.
        let pairs = (0..100).map(|k| (2 * k, 2 * k + 1, 5)).collect();
        let graph = Graph::from_edges(vec![1; 201], pairs);
        let (part, many) = split(&graph, 10);
        assert!(held(&part, many).iter().all(|&h| (1..=10).contains(&h)));
        let torn = (0..100).filter(|&k| part[2 * k] != part[2 * k + 1]).count();
        assert!(torn <= 5, "{torn} pairs torn");
    }
}
