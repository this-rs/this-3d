//! The light of a lamp that clear bodies gather and spread behind them.
//!
//! The lamp's light is cut into thin beams on a square grid across its
//! direction, one grid for each clear body that casts. The corners of a beam
//! are followed through the body as any ray is: bent where they come in
//! (Snell), some sent back (Fresnel), some kept on the way (Beer-Lambert),
//! bent again where they leave. A beam that comes out narrower than it went in
//! is brighter by as much: the light it holds does not change, only the
//! surface it falls on. A point is lit by all the beams that hold it.
//!
//! The faces are taken as smooth, the light that is sent back by a face is
//! left out, and the body stands in air: what a second one does to the light
//! of the first is not followed.
use crate::scene::{Object, Scene};
use crate::trace::{BIAS, Contact, Ray, dielectric};
use glam::{DVec2, DVec3 as V};

/// Beams along the longer side of a body, as the lamp sees it.
pub(crate) const ACROSS: f64 = 256.;
/// Total reflections followed inside a body before a corner is given up.
const TURNS: usize = 3;

/// A corner of a beam from where it starts, by its depth along the light.
#[derive(Clone, Copy, Default)]
struct Corner {
    /// Across the light, at the depth that the sheet is measured from.
    at: DVec2,
    /// What it moves across for each metre of depth.
    slope: DVec2,
    from: f64,
    until: f64,
    light: V,
    /// How `at` and `slope` change from one corner to the next, along and
    /// across the grid: how wide the beams are here, whatever the depth.
    grows: [[DVec2; 2]; 2],
}
/// What the corners of a square of beams have in common.
#[derive(Clone, Copy)]
struct Reach {
    at: [DVec2; 2],
    slope: [DVec2; 2],
}
const NOWHERE: Reach = Reach {
    at: [DVec2::INFINITY, DVec2::NEG_INFINITY],
    slope: [DVec2::INFINITY, DVec2::NEG_INFINITY],
};
impl Reach {
    fn with(self, b: Self) -> Self {
        Self {
            at: [self.at[0].min(b.at[0]), self.at[1].max(b.at[1])],
            slope: [self.slope[0].min(b.slope[0]), self.slope[1].max(b.slope[1])],
        }
    }
    fn holds(&self, p: DVec2, depth: f64) -> bool {
        let (a, b) = (self.slope[0] * depth, self.slope[1] * depth);
        let (lo, hi) = (self.at[0] + a.min(b), self.at[1] + a.max(b));
        p.cmpge(lo).all() && p.cmple(hi).all()
    }
}

/// Corners on a grid, and squares of squares of beams above them.
struct Sheet {
    depth: f64,
    cols: usize,
    corners: Vec<Option<Corner>>,
    /// The beams whose four corners are of one piece.
    whole: Vec<bool>,
    levels: Vec<(usize, usize, Vec<Reach>)>,
}
impl Sheet {
    fn new(
        cols: usize,
        rows: usize,
        depth: f64,
        corners: Vec<Option<Corner>>,
        whole: Vec<bool>,
    ) -> Self {
        let mut sheet = Self {
            depth,
            cols,
            corners,
            whole,
            levels: Vec::new(),
        };
        sheet.grow(rows);
        let squares = (0..cols * rows)
            .map(|k| sheet.reach(k % cols, k / cols))
            .collect();
        let (mut wide, mut high) = (cols, rows);
        sheet.levels.push((wide, high, squares));
        while wide * high > 1 {
            let below = &sheet.levels[sheet.levels.len() - 1].2;
            let (w, h) = (wide.div_ceil(2), high.div_ceil(2));
            let mut squares = vec![NOWHERE; w * h];
            for (k, square) in below.iter().enumerate() {
                let above = &mut squares[k / wide / 2 * w + k % wide / 2];
                *above = above.with(*square);
            }
            (wide, high) = (w, h);
            sheet.levels.push((wide, high, squares));
        }
        sheet
    }
    fn square(&self, i: usize, j: usize) -> [Option<Corner>; 4] {
        let k = j * (self.cols + 1) + i;
        [k, k + 1, k + self.cols + 1, k + self.cols + 2].map(|k| self.corners[k])
    }
    /// Where the beams of a square can fall. One that is not whole is as wide as its corners say, each for its own quarter.
    fn reach(&self, i: usize, j: usize) -> Reach {
        let whole = self.whole[j * self.cols + i];
        self.square(i, j)
            .into_iter()
            .flatten()
            .fold(NOWHERE, |all, c| {
                let [at, slope] = [0, 1].map(|k| {
                    if whole {
                        DVec2::ZERO
                    } else {
                        (c.grows[0][k].abs() + c.grows[1][k].abs()) * 0.5
                    }
                });
                all.with(Reach {
                    at: [c.at - at, c.at + at],
                    slope: [c.slope - slope, c.slope + slope],
                })
            })
    }
    /// What each corner differs by from its neighbours, those of one piece with it.
    fn grow(&mut self, rows: usize) {
        let (cols, wide) = (self.cols as isize, self.cols as isize + 1);
        let whole = |i: isize, j: isize| {
            (0..cols).contains(&i)
                && (0..rows as isize).contains(&j)
                && self.whole[(j * cols + i) as usize]
        };
        let grown = (0..self.corners.len() as isize).map(|k| {
            let (i, j) = (k % wide, k / wide);
            // A step is walked along the side of a square that is whole.
            let step = |di: isize, dj: isize| -> Option<[DVec2; 2]> {
                let (a, b) = (i + di.min(0), j + dj.min(0));
                (whole(a, b) || whole(a - dj.abs(), b - di.abs())).then_some(())?;
                let own = self.corners[k as usize]?;
                let next = self.corners[(k + di + dj * wide) as usize]?;
                let sign = (di + dj) as f64;
                Some([(next.at - own.at) * sign, (next.slope - own.slope) * sign])
            };
            [(1, 0), (0, 1)].map(|(di, dj)| match (step(di, dj), step(-di, -dj)) {
                (Some(a), Some(b)) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5],
                (one, other) => one.or(other).unwrap_or_default(),
            })
        });
        let grown: Vec<_> = grown.collect();
        for (corner, grows) in self.corners.iter_mut().zip(grown) {
            if let Some(corner) = corner {
                corner.grows = grows;
            }
        }
    }
    /// Every part of a beam that holds the point: three corners, the share of each there, and how wide a whole beam is.
    fn visit(&self, p: DVec2, depth: f64, mut found: impl FnMut([&Corner; 3], [f64; 3], f64)) {
        let depth = depth - self.depth;
        let mut stack = vec![(self.levels.len() - 1, 0, 0)];
        while let Some((level, i, j)) = stack.pop() {
            let (wide, high, squares) = &self.levels[level];
            if i >= *wide || j >= *high || !squares[j * wide + i].holds(p, depth) {
                continue;
            }
            if level > 0 {
                stack.extend([0, 1, 2, 3].map(|k| (level - 1, 2 * i + k % 2, 2 * j + k / 2)));
                continue;
            }
            let four = self.square(i, j);
            if !self.whole[j * self.cols + i] {
                // Each corner answers for the quarter that is next to it.
                for (k, corner) in four.iter().enumerate() {
                    let Some(c) = corner else { continue };
                    let [along, across] = c.grows.map(|g| g[0] + g[1] * depth);
                    let (from, wide) = (p - c.at - c.slope * depth, along.perp_dot(across));
                    let (a, b) = (from.perp_dot(across) / wide, along.perp_dot(from) / wide);
                    let inwards =
                        |v: f64, last: bool| (0. ..0.5).contains(&if last { -v } else { v });
                    if wide != 0. && inwards(a, k % 2 == 1) && inwards(b, k / 2 == 1) {
                        found([c; 3], [1., 0., 0.], wide.abs());
                    }
                }
                continue;
            }
            for three in [[0, 1, 2], [2, 1, 3]] {
                let [Some(a), Some(b), Some(c)] = three.map(|k| four[k].as_ref()) else {
                    continue;
                };
                let [q, r, s] = [a, b, c].map(|c| c.at + c.slope * depth - p);
                let shares = [r.perp_dot(s), s.perp_dot(q), q.perp_dot(r)];
                let twice = shares[0] + shares[1] + shares[2];
                if twice != 0. && shares.iter().all(|&v| v * twice > 0.) {
                    let shares = shares.map(|v| v / twice);
                    let [along, across] = [0, 1].map(|k| {
                        let part = |c: &Corner| c.grows[k][0] + c.grows[k][1] * depth;
                        part(a) * shares[0] + part(b) * shares[1] + part(c) * shares[2]
                    });
                    // Where the light folds over, that goes through nothing between two corners: no place in a beam is more than
                    // twice as bright as the whole of it.
                    let wide = along.perp_dot(across).abs().max(0.5 * twice.abs());
                    found([a, b, c], shares, wide);
                }
            }
        }
    }
}

/// What a clear body does to the light of the lamp.
struct Body {
    object: usize,
    inside: Sheet,
    behind: Sheet,
    /// The side of each beam before it comes to the body.
    side: f64,
}
/// All the beams of a lamp.
pub(crate) struct Beams {
    /// Two directions across the light. It comes from `toward`.
    across: [V; 2],
    toward: V,
    bodies: Vec<Body>,
}

/// One corner followed through a body.
struct Passed {
    entry: V,
    bent: V,
    entered: V,
    first: f64,
    /// Where it leaves, which way, and what is left of it.
    out: Option<(V, V, V)>,
    /// The faces it came through and how often it turned back inside: two corners that differ are of two pieces.
    faces: [V; 2],
    turns: usize,
}
fn passes(object: &Object, ray: Ray) -> Option<Passed> {
    let m = &object.surface;
    let facing = |d: V, shading: V, face: V| if d.dot(shading) < 0. { shading } else { face };
    let met = object.intersect(ray, 0., f64::INFINITY)?;
    let Contact {
        t,
        outward: face,
        shading,
        ..
    } = met;
    if ray.direction.dot(face) >= 0. {
        return None;
    }
    let entry = ray.origin + ray.direction * t;
    let (r, bent) = dielectric(
        ray.direction,
        facing(ray.direction, shading, face),
        1.,
        m.ior,
    );
    let bent = bent.filter(|b| b.dot(face) < 0.)?;
    let entered = m.color * ((1. - r) * m.transmit);
    let mut passed = Passed {
        entry,
        bent,
        entered,
        first: 0.,
        out: None,
        faces: [shading, V::ZERO],
        turns: 0,
    };
    let (mut at, mut d, mut light, mut side) = (entry, bent, entered, -face);
    for turn in 0..=TURNS {
        let from = Ray {
            origin: at + side * BIAS,
            direction: d,
        };
        let met = object.intersect(from, BIAS, f64::INFINITY)?;
        let Contact {
            t: s,
            outward: face,
            shading,
            ..
        } = met;
        if d.dot(face) <= 0. {
            return None;
        }
        at = from.origin + d * s;
        light *= (-s * m.absorption).exp();
        if turn == 0 {
            passed.first = s;
        }
        let normal = facing(d, -shading, -face);
        let (r, leaving) = dielectric(d, normal, m.ior, 1.);
        if let Some(leaving) = leaving.filter(|e| e.dot(face) > 0.) {
            passed.faces[1] = shading;
            passed.turns = turn;
            passed.out = Some((at, leaving, light * (1. - r)));
            break;
        }
        d -= 2. * d.dot(normal) * normal;
        side = -face;
    }
    Some(passed)
}

impl Beams {
    /// The beams of every clear body that casts, as a lamp that shines from `toward` sees them.
    pub fn cast(scene: &Scene, toward: V, fine: f64) -> Self {
        let (u, v) = toward.any_orthonormal_pair();
        let mut beams = Self {
            across: [u, v],
            toward,
            bodies: Vec::new(),
        };
        for (index, object) in scene.objects.iter().enumerate() {
            if !object.casts || object.surface.transmit == 0. {
                continue;
            }
            let centre = beams.across.map(|k| object.position.dot(k));
            // The box around the body, as wide as it is seen from the lamp.
            let wide = |k: V| {
                let axes = [
                    V::X * object.half.x,
                    V::Y * object.half.y,
                    V::Z * object.half.z,
                ];
                axes.iter()
                    .map(|&a| (object.rotation * a).dot(k).abs())
                    .sum::<f64>()
                    * (1. + 1e-6)
            };
            let half = beams.across.map(wide);
            let step = 2. * half[0].max(half[1]) / fine;
            let [cols, rows] = half.map(|h| (2. * h / step).ceil().max(1.) as usize);
            let top = object.position.dot(toward) + wide(toward) + BIAS;
            let mut through = Vec::with_capacity((cols + 1) * (rows + 1));
            for j in 0..=rows {
                for i in 0..=cols {
                    let [a, b] =
                        [(i, 0), (j, 1)].map(|(n, k)| centre[k] - half[k] + n as f64 * step);
                    let ray = Ray {
                        origin: u * a + v * b + toward * top,
                        direction: -toward,
                    };
                    let mut passed = passes(object, ray);
                    if let Some(p) = &mut passed
                        && scene.hidden(p.entry, toward, f64::INFINITY)
                    {
                        p.entered = V::ZERO;
                        p.out = p.out.map(|(at, d, _)| (at, d, V::ZERO));
                    }
                    through.push(passed);
                }
            }
            beams.bodies.push(Body {
                object: index,
                inside: beams.sheet(cols, rows, &through, |p| {
                    Some((p.entry, p.bent, p.entered, p.first))
                }),
                behind: beams.sheet(cols, rows, &through, |p| {
                    p.out.map(|(at, d, light)| (at, d, light, f64::INFINITY))
                }),
                side: step,
            });
        }
        beams
    }

    /// The corners of one stretch of the way: where it starts, which way it goes, the light there and how far it is followed.
    fn sheet(
        &self,
        cols: usize,
        rows: usize,
        through: &[Option<Passed>],
        stretch: impl Fn(&Passed) -> Option<(V, V, V, f64)>,
    ) -> Sheet {
        let depth = |p: V| -p.dot(self.toward);
        let starts = through.iter().flatten().filter_map(&stretch);
        let (sum, count) = starts.fold((0., 0.), |(sum, n), (at, ..)| (sum + depth(at), n + 1.));
        let level = if count > 0. { sum / count } else { 0. };
        let corners: Vec<Option<Corner>> = through
            .iter()
            .map(|p| {
                let (at, d, light, far) = stretch(p.as_ref()?)?;
                let down = -d.dot(self.toward);
                // Sideways or back up, it lights nothing that the lamp could.
                if down < 1e-3 {
                    return None;
                }
                let from = depth(at);
                let [slope, at] =
                    [d / down, at].map(|x| DVec2::from(self.across.map(|k| x.dot(k))));
                Some(Corner {
                    at: at - slope * (from - level),
                    slope,
                    from,
                    until: from + far * down,
                    light,
                    grows: Default::default(),
                })
            })
            .collect();
        // Corners that came through different faces are of two pieces: nothing is said of what is between them.
        let one = |a: &Passed, b: &Passed| {
            let near = |k: usize| a.faces[k].dot(b.faces[k]) > 0.94 || a.faces[k] == b.faces[k];
            a.turns == b.turns && near(0) && near(1)
        };
        let whole = (0..cols * rows)
            .map(|k| {
                let at = k / cols * (cols + 1) + k % cols;
                let four = [at, at + 1, at + cols + 1, at + cols + 2];
                four.iter().all(|&k| {
                    corners[k].is_some()
                        && through[k]
                            .as_ref()
                            .zip(through[at].as_ref())
                            .is_some_and(|(a, b)| one(a, b))
                })
            })
            .collect();
        Sheet::new(cols, rows, level, corners, whole)
    }

    /// Whether the straight way from `p` to the lamp goes through one of the bodies: its light comes bent.
    pub fn shades(&self, scene: &Scene, ray: Ray) -> bool {
        self.bodies.iter().any(|b| {
            let object = &scene.objects[b.object];
            object.contains(ray.origin) || object.intersect(ray, BIAS, f64::INFINITY).is_some()
        })
    }

    /// What the beams bring to a face of normal `n` at `p`, for each unit of the lamp's light: cosine, colour and gathering.
    pub fn bring(&self, scene: &Scene, p: V, n: V) -> V {
        let [u, v] = self.across;
        let (flat, depth) = (DVec2::new(p.dot(u), p.dot(v)), -p.dot(self.toward));
        let across = DVec2::new(n.dot(u), n.dot(v));
        let mut sum = V::ZERO;
        for body in &self.bodies {
            let within = scene.objects[body.object].contains(p);
            let sheet = if within { &body.inside } else { &body.behind };
            // Off every seam of the grid, whatever the scene is lined up with.
            let flat = flat + DVec2::new(1.3e-7, 2.9e-7) * body.side;
            sheet.visit(flat, depth, |corners, shares, wide| {
                let of = |get: fn(&Corner) -> f64| -> f64 {
                    corners.iter().zip(shares).map(|(c, w)| get(c) * w).sum()
                };
                let from = of(|c| c.from);
                if depth < from || (within && depth > of(|c| c.until)) {
                    return;
                }
                let slope = DVec2::new(of(|c| c.slope.x), of(|c| c.slope.y));
                let falls = n.dot(self.toward) - slope.dot(across);
                if falls <= 0. {
                    return;
                }
                let back = self.toward - u * slope.x - v * slope.y;
                let long = back.length();
                if !within && scene.hidden(p, back / long, (depth - from) * long) {
                    return;
                }
                let mut light = V::new(of(|c| c.light.x), of(|c| c.light.y), of(|c| c.light.z));
                if within {
                    // It is still on its way through the body, which keeps some of it.
                    let kept = scene.objects[body.object].surface.absorption;
                    light *= (-(depth - from) * long * kept).exp();
                }
                // At a fold the beams are of no width: as bright as it gets.
                let narrow = 1e-4 * body.side * body.side;
                sum += light * (body.side * body.side / wide.max(narrow) * falls);
            });
        }
        sum
    }
}
