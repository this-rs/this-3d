//! Which stone goes where. A mason lays a wall by rules: no joint above another, no stone too short to hold nor too long to lift, at a corner a long one
//! above a short one, now and then one that takes two courses; and a floor by others: slabs of many sizes, no four of them at one point, no joint that
//! runs on and on. Each is easy to keep to by itself. Kept to all together, one stone after the other, they run into a corner sooner or later: what is laid
//! here is what the solver of `this-inert-generator` finds, that goes back on what it chose, and all of the rules hold everywhere.
//!
//! The surface is a sheet of squares, some of which are not there (an opening, what is beyond an arch). Between two squares there is a joint or not: these
//! are the unknowns. What they draw is made of whole rectangles as long as, at every corner of a square, no joint ends and none turns.

use crate::noise::Dice;
use this_inert_generator::cdcl_open::{Budget, Options, Solver, Witness};

/// What a mason keeps to, in squares.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rules {
    /// How long a stone may be, from what to what, and how high.
    pub long: [usize; 2],
    pub high: [usize; 2],
    /// How short one may be that ends at the border.
    pub last: usize,
    /// How far a joint is from those of the course below and above.
    pub over: usize,
    /// How long a joint may run straight on, along and across: a floor has such a rule, a wall in courses has none.
    pub run: Option<[usize; 2]>,
    /// No stone is as long and as high as this, both at once.
    pub slab: Option<[usize; 2]>,
    /// Of a hundred stones, how many the mason would like to take more than one course, where a course may be left.
    pub tall: f32,
}

/// A stone: from which square to which (that one left out), along and across.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stone {
    pub along: [usize; 2],
    pub across: [usize; 2],
}

/// What is between two squares: nothing that is of the sheet, its border, or a joint to be decided.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Edge {
    Out,
    Border,
    Joint(i32),
}

/// The sheet: `inside` says which squares are there (by row, then by column); `kept` which of them have a joint under them that stays; `ends` what the first and the
/// last stone of a row have to be, long or short.
pub struct Sheet<'a> {
    pub size: [usize; 2],
    pub inside: &'a dyn Fn(usize, usize) -> bool,
    pub kept: &'a dyn Fn(usize, usize) -> bool,
    pub ends: &'a dyn Fn(usize) -> [Option<bool>; 2],
}

struct Board<'a> {
    sheet: &'a Sheet<'a>,
    /// Of each square, the joint on its left, then the one under it.
    left: Vec<Edge>,
    under: Vec<Edge>,
    many: i32,
}
impl<'a> Board<'a> {
    fn new(sheet: &'a Sheet<'a>) -> Self {
        let [w, h] = sheet.size;
        let mut b = Board {
            sheet,
            left: vec![Edge::Out; (w + 1) * (h + 1)],
            under: vec![Edge::Out; (w + 1) * (h + 1)],
            many: 0,
        };
        for r in 0..=h {
            for c in 0..=w {
                let own = b.is(r, c);
                let k = r * (w + 1) + c;
                for down in [false, true] {
                    let other = if down {
                        r > 0 && b.is(r - 1, c)
                    } else {
                        c > 0 && b.is(r, c - 1)
                    };
                    let edge = match (own, other) {
                        (false, false) => Edge::Out,
                        (true, true) if down && (sheet.kept)(r, c) => Edge::Border,
                        (true, true) => {
                            b.many += 1;
                            Edge::Joint(b.many)
                        }
                        _ => Edge::Border,
                    };
                    *if down {
                        &mut b.under[k]
                    } else {
                        &mut b.left[k]
                    } = edge;
                }
            }
        }
        b
    }
    fn is(&self, r: usize, c: usize) -> bool {
        let [w, h] = self.sheet.size;
        r < h && c < w && (self.sheet.inside)(r, c)
    }
    fn left(&self, r: usize, c: usize) -> Edge {
        self.left[r * (self.sheet.size[0] + 1) + c]
    }
    fn under(&self, r: usize, c: usize) -> Edge {
        self.under[r * (self.sheet.size[0] + 1) + c]
    }

    /// All the rules, as clauses.
    fn rules(&self, rules: &Rules, add: &mut impl FnMut(&[i32])) {
        let [w, h] = self.sheet.size;
        // One of these is so. (A joint that is a border is always there; one that is out never tells anything.)
        let mut one = |of: &[(Edge, bool)]| {
            let mut clause = Vec::with_capacity(of.len());
            for (edge, there) in of {
                match (edge, there) {
                    (Edge::Border, true) | (Edge::Out, _) => return,
                    (Edge::Border, false) => {}
                    (Edge::Joint(v), there) => clause.push(if *there { *v } else { -*v }),
                }
            }
            add(&clause);
        };
        // At a corner of four squares: none ends, none turns, no four stones meet.
        for r in 1..h {
            for c in 1..w {
                let of = [
                    self.left(r - 1, c),
                    self.under(r, c),
                    self.left(r, c),
                    self.under(r, c - 1),
                ];
                let there =
                    [(r - 1, c - 1), (r - 1, c), (r, c), (r, c - 1)].map(|(r, c)| self.is(r, c));
                if there == [true; 4] {
                    for k in 0..4 {
                        let own = |i: usize| of[(k + i) % 4];
                        one(&[
                            (own(0), false),
                            (own(1), true),
                            (own(2), true),
                            (own(3), true),
                        ]);
                        one(&[
                            (own(0), false),
                            (own(1), false),
                            (own(2), true),
                            (own(3), true),
                        ]);
                    }
                    one(&of.map(|e| (e, false)));
                } else if there.iter().filter(|x| **x).count() == 3 {
                    let inner: Vec<(Edge, bool)> = of
                        .iter()
                        .filter(|e| matches!(e, Edge::Joint(_)))
                        .map(|e| (*e, true))
                        .collect();
                    // (Unless one of the two is a joint that stays.)
                    if inner.len() == 2 {
                        one(&inner);
                    }
                }
            }
        }
        // How long, how high.
        for r in 0..h {
            for c in 0..w {
                if !self.is(r, c) {
                    continue;
                }
                for down in [false, true] {
                    let [least, most] = if down { rules.high } else { rules.long };
                    let edge = |k: usize| {
                        if down {
                            self.under(r + k, c)
                        } else {
                            self.left(r, c + k)
                        }
                    };
                    let inside = |k: usize| {
                        if down {
                            self.is(r + k, c)
                        } else {
                            self.is(r, c + k)
                        }
                    };
                    if edge(0) != Edge::Out {
                        for k in 1..least {
                            if !inside(k - 1) {
                                break;
                            }
                            let ends = !down
                                && k >= rules.last
                                && (edge(0) == Edge::Border || edge(k) == Edge::Border);
                            if !ends && (edge(0), edge(k)) != (Edge::Border, Edge::Border) {
                                one(&[(edge(0), false), (edge(k), false)]);
                            }
                        }
                    }
                    if (1..=most).all(&inside) {
                        one(&(1..=most).map(|k| (edge(k), true)).collect::<Vec<_>>());
                    }
                    if let Some(run) = rules.run {
                        // The joint itself, that goes on along the row, or up the column.
                        let line = |k: usize| {
                            if down {
                                self.left(r + k, c)
                            } else {
                                self.under(r, c + k)
                            }
                        };
                        let run = run[usize::from(down)];
                        let l: Vec<(Edge, bool)> = (0..=run)
                            .filter(|k| inside(*k))
                            .map(|k| (line(k), false))
                            .collect();
                        if l.len() == run + 1 && l.iter().all(|e| matches!(e.0, Edge::Joint(_))) {
                            one(&l);
                        }
                    }
                }
                if let Some([long, high]) = rules.slab
                    && (1..long).all(|k| self.is(r, c + k))
                    && (1..high).all(|k| self.is(r + k, c))
                {
                    let l: Vec<(Edge, bool)> = (1..long)
                        .map(|k| (self.left(r, c + k), true))
                        .chain((1..high).map(|k| (self.under(r + k, c), true)))
                        .collect();
                    one(&l);
                }
                // No joint near one of the course below.
                if r > 0 {
                    for k in 1..rules.over {
                        one(&[(self.joint(r, c), false), (self.joint(r - 1, c + k), false)]);
                        if c >= k {
                            one(&[(self.joint(r, c), false), (self.joint(r - 1, c - k), false)]);
                        }
                    }
                }
            }
            // At a corner of the room, a long one above a short one.
            let row: Vec<usize> = (0..w).filter(|c| self.is(r, *c)).collect();
            let (Some(first), Some(last)) = (row.first(), row.last()) else {
                continue;
            };
            let middle = (rules.long[0] + rules.long[1]) / 2;
            if last - first < 3 * rules.long[1] {
                continue;
            }
            for (end, long) in (self.sheet.ends)(r).into_iter().enumerate() {
                let at = |k: usize| {
                    if end == 0 {
                        self.left(r, first + k)
                    } else {
                        self.left(r, last + 1 - k)
                    }
                };
                match long {
                    Some(true) => (1..middle).for_each(|k| one(&[(at(k), false)])),
                    Some(false) => one(&(1..middle).map(|k| (at(k), true)).collect::<Vec<_>>()),
                    None => {}
                }
            }
        }
    }
    /// A joint that may be moved, or nothing.
    fn joint(&self, r: usize, c: usize) -> Edge {
        match (c <= self.sheet.size[0]).then(|| self.left(r, c)) {
            Some(Edge::Joint(v)) => Edge::Joint(v),
            _ => Edge::Out,
        }
    }

    /// What the mason would lay without looking around: stones drawn one after the other. The solver begins there and mends it.
    fn wish(&self, rules: &Rules, a: &mut Dice) -> Vec<bool> {
        let [w, h] = self.sheet.size;
        let mut laid = vec![0_u32; w * h];
        let mut next = 0;
        for r in 0..h {
            for c in 0..w {
                if laid[r * w + c] != 0 || !self.is(r, c) {
                    continue;
                }
                let draw = |a: &mut Dice, [least, most]: [usize; 2]| {
                    least + ((a.draw() * (most - least + 1) as f32) as usize).min(most - least)
                };
                let long = draw(a, rules.long);
                let high = if rules.run.is_some() {
                    draw(a, rules.high)
                } else if a.draw() < rules.tall / 100.0 {
                    rules.high[1]
                } else {
                    rules.high[0]
                };
                next += 1;
                for y in r..(r + high).min(h) {
                    if y > r && (self.sheet.kept)(y, c) {
                        break;
                    }
                    for x in c..(c + long).min(w) {
                        if !self.is(y, x) || laid[y * w + x] != 0 {
                            break;
                        }
                        laid[y * w + x] = next;
                    }
                }
            }
        }
        let mut out = vec![false; self.many as usize];
        for r in 0..h {
            for c in 0..w {
                if let Edge::Joint(v) = self.left(r, c) {
                    out[v as usize - 1] = laid[r * w + c] != laid[r * w + c - 1];
                }
                if let Edge::Joint(v) = self.under(r, c) {
                    out[v as usize - 1] = laid[r * w + c] != laid[(r - 1) * w + c];
                }
            }
        }
        out
    }

    /// The stones that these joints draw.
    fn stones(&self, joints: &[bool]) -> Vec<Stone> {
        let [w, h] = self.sheet.size;
        let there = |e: Edge| match e {
            Edge::Joint(v) => joints[v as usize - 1],
            _ => true,
        };
        let mut out = Vec::new();
        for r in 0..h {
            for c in 0..w {
                if self.is(r, c) && there(self.left(r, c)) && there(self.under(r, c)) {
                    let right = (c + 1..=w).find(|x| there(self.left(r, *x))).unwrap_or(w);
                    let top = (r + 1..=h).find(|y| there(self.under(*y, c))).unwrap_or(h);
                    out.push(Stone {
                        along: [c, right],
                        across: [r, top],
                    });
                }
            }
        }
        out
    }
}

/// How many conflicts the solver may have on one sheet: the hardest wall of the examples has some hundreds.
const BUDGET: Budget = Budget {
    conflicts: 60_000,
    decisions: u64::MAX,
    propagations: 400_000_000,
    steps: u64::MAX,
};

/// Stones that cover the sheet and keep to all the rules, near to what chance would have laid; nothing where there are none such, or none was found.
pub fn bond(sheet: &Sheet, rules: &Rules, a: &mut Dice) -> Option<Vec<Stone>> {
    let board = Board::new(sheet);
    let mut solver = Solver::new(Options {
        seed: 1 + (a.draw() * 1e6) as u64,
        ..Options::default()
    });
    solver.reserve(board.many as usize).ok()?;
    let mut sound = true;
    board.rules(rules, &mut |clause| {
        sound &= solver.add_clause(clause).is_ok()
    });
    for (k, there) in board.wish(rules, a).into_iter().enumerate() {
        let v = k as i32 + 1;
        solver.prefer(if there { v } else { -v }).ok()?;
    }
    if !sound {
        return None;
    }
    match solver.solve(&[], BUDGET).ok()?.witness {
        Witness::Model(joints) => Some(board.stones(&joints)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WALL: Rules = Rules {
        long: [5, 11],
        high: [1, 2],
        last: 3,
        over: 2,
        run: None,
        slab: None,
        tall: 8.0,
    };
    const FLOOR: Rules = Rules {
        long: [2, 5],
        high: [2, 4],
        last: 2,
        over: 1,
        run: Some([14, 10]),
        slab: Some([5, 4]),
        tall: 0.0,
    };

    /// By how much the stones break the rules: how many are too long, too short, too high; joints that are too near one of the course below; points where
    /// four stones meet; joints that run on for too long.
    fn faults(sheet: &Sheet, rules: &Rules, l: &[Stone]) -> [usize; 4] {
        let [w, h] = sheet.size;
        let mut own = vec![usize::MAX; w * h];
        for (k, s) in l.iter().enumerate() {
            for y in s.across[0]..s.across[1] {
                for x in s.along[0]..s.along[1] {
                    assert!((sheet.inside)(y, x), "{s:?} goes out");
                    assert_eq!(own[y * w + x], usize::MAX, "{s:?} lies on another");
                    own[y * w + x] = k;
                }
            }
        }
        for y in 0..h {
            for x in 0..w {
                assert_eq!(
                    (sheet.inside)(y, x),
                    own[y * w + x] != usize::MAX,
                    "nothing lies at {x}, {y}"
                );
            }
        }
        let stone = |y: usize, x: usize| own[y * w + x];
        let is = |y: usize, x: usize| y < h && x < w && (sheet.inside)(y, x);
        // (A joint in this row, before this square, with a stone on either side.)
        let joint = |y: usize, x: usize| {
            x > 0 && is(y, x) && is(y, x - 1) && stone(y, x) != stone(y, x - 1)
        };
        let mut out = [0; 4];
        for s in l {
            let (long, high) = (s.along[1] - s.along[0], s.across[1] - s.across[0]);
            let ends = !(joint(s.across[0], s.along[0]) && joint(s.across[0], s.along[1]));
            let least = if ends { rules.last } else { rules.long[0] };
            out[0] += usize::from(long < least || long > rules.long[1] || high > rules.high[1]);
        }
        for y in 1..h {
            for x in 1..w {
                for k in 1..rules.over {
                    out[1] += usize::from(
                        joint(y, x) && joint(y - 1, x + k) || joint(y - 1, x) && joint(y, x + k),
                    );
                }
                if [(y, x), (y, x - 1), (y - 1, x), (y - 1, x - 1)]
                    .iter()
                    .all(|(y, x)| is(*y, *x))
                {
                    let mut four = [
                        stone(y, x),
                        stone(y, x - 1),
                        stone(y - 1, x),
                        stone(y - 1, x - 1),
                    ];
                    four.sort_unstable();
                    out[2] += usize::from(four.windows(2).all(|w| w[0] != w[1]));
                }
            }
        }
        if let Some([along, across]) = rules.run {
            let mut runs = |on: &dyn Fn(usize) -> bool, many: usize, most: usize| {
                let mut run = 0;
                for k in 0..many {
                    run = if on(k) { run + 1 } else { 0 };
                    out[3] += usize::from(run == most + 1);
                }
            };
            for y in 1..h {
                runs(&|x| stone(y, x) != stone(y - 1, x), w, along);
            }
            for x in 1..w {
                runs(&|y| stone(y, x) != stone(y, x - 1), h, across);
            }
        }
        out
    }

    /// A wall of 24 metres with an opening, and a floor of 24 by 16: their stones keep to every rule, everywhere. What chance lays has faults by the hundred: that
    /// is why these are not laid by chance.
    #[test]
    fn stones_keep_to_all_the_rules() {
        let wall = |r: usize, c: usize| !(r < 9 && (50..64).contains(&c));
        let sheets = [
            (
                Sheet {
                    size: [280, 26],
                    inside: &wall,
                    kept: &|r, _| r == 9,
                    ends: &|r| [Some(r.is_multiple_of(2)), Some(!r.is_multiple_of(2))],
                },
                WALL,
            ),
            (
                Sheet {
                    size: [118, 78],
                    inside: &|_, _| true,
                    kept: &|_, _| false,
                    ends: &|_| [None; 2],
                },
                FLOOR,
            ),
        ];
        for (sheet, rules) in &sheets {
            for seed in 0..3 {
                let l = bond(sheet, rules, &mut Dice::new(seed))
                    .expect("stones that keep to the rules");
                assert_eq!(faults(sheet, rules, &l), [0; 4], "seed {seed}");
                let long: std::collections::BTreeSet<usize> =
                    l.iter().map(|s| s.along[1] - s.along[0]).collect();
                assert!(long.len() > 3, "all as long: {long:?}");
                let board = Board::new(sheet);
                let by_chance = board.wish(rules, &mut Dice::new(seed));
                let mut broken = 0;
                board.rules(rules, &mut |clause| {
                    let kept = |l: &i32| by_chance[l.unsigned_abs() as usize - 1] == (*l > 0);
                    broken += usize::from(!clause.iter().any(kept));
                });
                assert!(broken > 100, "{broken} rules broken by chance");
                if rules.run.is_some() {
                    continue;
                }
                let tall = l.iter().filter(|s| s.across[1] - s.across[0] == 2).count();
                assert!(
                    (10..l.len() / 4).contains(&tall),
                    "{tall} of {} take two courses",
                    l.len()
                );
                assert!(
                    l.iter().all(|s| !(s.across[0] < 9 && s.across[1] > 9)),
                    "a joint that stays is gone"
                );
                // At the corner, a long one over a short one.
                for r in 0..26 {
                    let at = |x: usize| {
                        l.iter().find(|s| {
                            s.along.contains(&x) && (s.across[0]..s.across[1]).contains(&r)
                        })
                    };
                    let (first, last) =
                        (at(0).expect("a first stone"), at(280).expect("a last one"));
                    assert_eq!(
                        first.along[1] - first.along[0] >= 8,
                        r % 2 == 0,
                        "course {r}"
                    );
                    assert_eq!(
                        last.along[1] - last.along[0] >= 8,
                        !r.is_multiple_of(2),
                        "course {r}"
                    );
                }
            }
        }
    }
}
