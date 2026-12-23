//! Shapes cut out of a grid of rectangles: what share of each cell and of each
//! side is left, and where the rim goes. The twin of `web/src/plane-shapes.js`,
//! operation for operation.

use crate::math::{least, most};
use std::f64::consts::PI;
use this_3d_json::Value;
use this_3d_lattice::read::{finite, list, number, object};

pub type Point = [f64; 2];

/// A disc, or a polygon of 3 to 256 corners, in metres.
#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Disc { x: f64, y: f64, radius: f64 },
    Polygon(Vec<Point>),
}
/// A disc is a polygon of the same surface.
const SIDES: usize = 256;
fn disc(x: f64, y: f64, radius: f64) -> Vec<Point> {
    let mut ring: Vec<Point> = vec![[1., 0.], [0., 1.], [-1., 0.], [0., -1.]];
    while ring.len() < SIDES {
        let mut finer = Vec::with_capacity(2 * ring.len());
        for (i, &[a, b]) in ring.iter().enumerate() {
            let [c, d] = ring[(i + 1) % ring.len()];
            let (s, t) = (a + c, b + d);
            let long = (s * s + t * t).sqrt();
            finer.push([a, b]);
            finer.push([s / long, t / long]);
        }
        ring = finer;
    }
    let mut twice = 0.;
    for (i, &[a, b]) in ring.iter().enumerate() {
        let [c, d] = ring[(i + 1) % SIDES];
        twice += a * d - b * c;
    }
    let r = radius * (2. * PI / twice).sqrt();
    ring.iter().map(|&[a, b]| [x + r * a, y + r * b]).collect()
}
fn twice_area(points: &[Point]) -> f64 {
    let [x0, y0] = points[0];
    let mut sum = 0.;
    for (i, &[x, y]) in points.iter().enumerate() {
        let [p, q] = points[(i + 1) % points.len()];
        sum += (x - x0) * (q - y0) - (y - y0) * (p - x0);
    }
    sum
}
impl Shape {
    /// Reads `{x, y, radius}` or `{points}`; what is no number is told as none. Nothing when it is neither.
    pub fn read(source: &Value) -> Option<Shape> {
        let Value::Pairs(pairs) = source else {
            return None;
        };
        let mut keys: Vec<&str> = pairs.iter().map(|(key, _)| key.as_str()).collect();
        keys.sort_unstable();
        let of = |v: Option<&Value>| number(v, f64::MIN, f64::MAX).unwrap_or(f64::NAN);
        match keys[..] {
            ["radius", "x", "y"] => Some(Shape::Disc {
                x: of(source.get("x")),
                y: of(source.get("y")),
                radius: of(source.get("radius")),
            }),
            ["points"] => {
                let points = source.get("points")?.list()?;
                let read = |point: &Value| match point.list() {
                    Some([x, y]) => [of(Some(x)), of(Some(y))],
                    _ => [f64::NAN; 2],
                };
                Some(Shape::Polygon(points.iter().map(read).collect()))
            }
            _ => None,
        }
    }
    pub fn value(&self) -> Value {
        match self {
            Shape::Disc { x, y, radius } => object(vec![
                ("x", Value::Number(*x)),
                ("y", Value::Number(*y)),
                ("radius", Value::Number(*radius)),
            ]),
            Shape::Polygon(points) => object(vec![("points", polygon_value(points))]),
        }
    }
    /// The shape as a polygon that turns from x to y, on a rectangle `length` by `width`.
    ///
    /// # Errors
    ///
    /// What is wrong with it, `label` being what it is called.
    pub fn outline(&self, label: &str, length: f64, width: f64) -> Result<Vec<Point>, String> {
        let need = |good: bool, more: &str| {
            if good {
                Ok(())
            } else {
                Err(format!("{label}{more}"))
            }
        };
        match self {
            &Shape::Disc { x, y, radius } => {
                need(
                    finite(x, -1e4, 1e4) && finite(y, -1e4, 1e4) && finite(radius, 1e-6, 1e4),
                    "",
                )?;
                let inside = x - radius >= 0.
                    && x + radius <= length
                    && y - radius >= 0.
                    && y + radius <= width;
                need(inside, " over an edge")?;
                Ok(disc(x, y, radius))
            }
            Shape::Polygon(points) => {
                need((3..=256).contains(&points.len()), "")?;
                let on = |&[x, y]: &Point| finite(x, 0., length) && finite(y, 0., width);
                need(points.iter().all(on), " over an edge")?;
                let twice = twice_area(points);
                need(twice.abs() > 1e-12 * length * width, " without a surface")?;
                let mut points = points.clone();
                if twice <= 0. {
                    points.reverse();
                }
                Ok(points)
            }
        }
    }
}
pub(crate) fn polygon_value(points: &[Point]) -> Value {
    Value::List(points.iter().map(|&point| list(point)).collect())
}

/// What of a polygon is on one side of a line: `sign` times coordinate `k` at least `sign * at`.
fn clip(points: &[Point], k: usize, at: f64, sign: f64) -> Vec<Point> {
    let mut out = Vec::with_capacity(points.len() + 2);
    for (i, p) in points.iter().enumerate() {
        let q = &points[(i + 1) % points.len()];
        let (a, b) = (sign * (p[k] - at), sign * (q[k] - at));
        if a >= 0. {
            out.push(*p);
        }
        if (a > 0. && b < 0.) || (a < 0. && b > 0.) {
            let t = a / (a - b);
            let other = 1 - k;
            let mut r = [0.; 2];
            r[k] = at;
            r[other] = p[other] + t * (q[other] - p[other]);
            out.push(r);
        }
    }
    out
}

/// Where the rim of a shape crosses a cell.
#[derive(Clone, Debug, PartialEq)]
pub struct Rim {
    pub cell: usize,
    /// Of several shapes, which; of one, the cell beyond it: itself where it is covered in part, none where the grid ends.
    pub shape: usize,
    pub over: Option<usize>,
    pub length: f64,
    /// The way out, and the middle of it.
    pub out: Point,
    pub at: Point,
    /// How far that is from the middle of what the cell has.
    pub far: f64,
}

/// The mean, over what of the cell is before the rim, of the fourth root of how far it is from it; to the fourth. What
/// thins to nothing at a rim, as a film that runs over it does, goes as that root: this is where it is as thick as its mean.
pub fn thinning(rim: &Rim, nx: usize, dx: f64, dy: f64) -> f64 {
    let (at, out) = (rim.at, rim.out);
    let x0 = (rim.cell % nx) as f64 * dx;
    let y0 = (rim.cell / nx) as f64 * dy;
    let corner = |x: f64, y: f64| {
        [
            -(x - at[0]) * out[0] - (y - at[1]) * out[1],
            (x - at[0]) * out[1] - (y - at[1]) * out[0],
        ]
    };
    let part = clip(
        &[
            corner(x0, y0),
            corner(x0 + dx, y0),
            corner(x0 + dx, y0 + dy),
            corner(x0, y0 + dy),
        ],
        0,
        0.,
        1.,
    );
    let root = |d: f64| d.sqrt().sqrt();
    let (mut area, mut sum) = (0., 0.);
    for (i, &[d, t]) in part.iter().enumerate() {
        // ∮ d^p dt/p along each side, for p = 1 and for p = 5/4.
        let [e, u] = part[(i + 1) % part.len()];
        let (a, b, wide) = (most(0., d), most(0., e), u - t);
        area += wide * (a + b) / 2.;
        sum +=
            wide * (if (b - a).abs() > 1e-6 * dx {
                (b * b * root(b) - a * a * root(a)) / (2.25 * (b - a))
            } else {
                (a + b) / 2. * root((a + b) / 2.)
            }) / 1.25;
    }
    // A cell that is no number is none either.
    if area.abs() > 1e-9 * dx * dy {
        let mean: f64 = sum / area;
        most(mean * mean * mean * mean, 0.02 * least(dx, dy))
    } else {
        rim.far
    }
}
/// How much of the line `coordinate k = at`, from `low` to `high` along the other, is inside.
fn inside(points: &[Point], k: usize, at: f64, low: f64, high: f64) -> f64 {
    let other = 1 - k;
    let mut cuts = Vec::new();
    for (i, p) in points.iter().enumerate() {
        let q = &points[(i + 1) % points.len()];
        // Each end belongs to one of the two sides that meet there.
        if (p[k] < at) != (q[k] < at) {
            cuts.push(p[other] + (at - p[k]) / (q[k] - p[k]) * (q[other] - p[other]));
        }
    }
    cuts.sort_by(f64::total_cmp);
    let mut sum = 0.;
    for [enter, leave] in cuts.as_chunks::<2>().0 {
        sum += most(0., least(high, *leave) - most(low, *enter));
    }
    sum
}

/// Cells `nx` by `ny`, each `dx` by `dy` metres.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    pub nx: usize,
    pub ny: usize,
    pub dx: f64,
    pub dy: f64,
}
struct Reach {
    i0: usize,
    i1: usize,
    j0: usize,
    j1: usize,
}
/// The cells that a polygon may touch.
fn reach(points: &[Point], grid: Grid) -> Reach {
    let end = |k: usize, of: fn(f64, f64) -> f64| {
        points[1..]
            .iter()
            .fold(points[0][k], |all, p| of(all, p[k]))
    };
    let from = |low: f64, step: f64, count: usize| {
        most(0., least(count as f64 - 1., (low / step).floor())) as usize
    };
    Reach {
        i0: from(end(0, least), grid.dx, grid.nx),
        i1: from(end(0, most), grid.dx, grid.nx),
        j0: from(end(1, least), grid.dy, grid.ny),
        j1: from(end(1, most), grid.dy, grid.ny),
    }
}
struct Part {
    area: f64,
    mx: f64,
    my: f64,
}
/// What of a polygon is in the rectangle from (x0, y0) to (x1, y1): its surface and its moments about the middle.
fn covered(points: &[Point], [x0, x1]: Point, [y0, y1]: Point) -> Option<Part> {
    let part = clip(
        &clip(&clip(&clip(points, 0, x0, 1.), 0, x1, -1.), 1, y0, 1.),
        1,
        y1,
        -1.,
    );
    if part.len() < 3 {
        return None;
    }
    let (x, y) = ((x0 + x1) / 2., (y0 + y1) / 2.);
    let (mut mx, mut my) = (0., 0.);
    for k in 1..part.len() - 1 {
        let (a, b, d) = (part[0], part[k], part[k + 1]);
        let t = ((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])) / 2.;
        mx += t * ((a[0] + b[0] + d[0]) / 3. - x);
        my += t * ((a[1] + b[1] + d[1]) / 3. - y);
    }
    Some(Part {
        area: twice_area(&part) / 2.,
        mx,
        my,
    })
}
/// From where to where, and whether the end belongs to it.
type Span = (f64, f64, bool);
struct Within {
    length: f64,
    way: Point,
    at: Point,
}
/// The part of the side from p to q that is in that rectangle; what lies on its first edges is, what lies on its last is
/// not, unless there is nothing beyond them.
fn within(p: Point, q: Point, x: Span, y: Span) -> Option<Within> {
    let w = [q[0] - p[0], q[1] - p[1]];
    let (mut low, mut high) = (0., 1.);
    for (axis, (first, last, end)) in [(0, x), (1, y)] {
        if w[axis] == 0. {
            if p[axis] < first || p[axis] > last || (p[axis] == last && !end) {
                return None;
            }
            continue;
        }
        let (a, b) = ((first - p[axis]) / w[axis], (last - p[axis]) / w[axis]);
        low = most(low, least(a, b));
        high = least(high, most(a, b));
    }
    // Neither when one of them is no number.
    if high > low {
        let long = (w[0] * w[0] + w[1] * w[1]).sqrt();
        let middle = (low + high) / 2.;
        // The polygon turns from x to y, so what is inside it lies to the left: `way` goes in.
        Some(Within {
            length: (high - low) * long,
            way: [-w[1] / long, w[0] / long],
            at: [p[0] + middle * w[0], p[1] + middle * w[1]],
        })
    } else {
        None
    }
}
struct Piece {
    cell: usize,
    shape: usize,
    over: Option<usize>,
    length: f64,
    way: Point,
    at: Point,
}
/// One rim for each cell and shape and each way round, however many sides a polygon has there; `far` is still to be told.
fn gather(pieces: Vec<Piece>) -> Vec<Rim> {
    struct Sum {
        rim: Rim,
        size: f64,
    }
    let mut order: Vec<(usize, usize)> = Vec::new();
    let mut found: std::collections::HashMap<(usize, usize), Vec<Sum>> =
        std::collections::HashMap::new();
    for Piece {
        cell,
        shape,
        over,
        length,
        way,
        at,
    } in pieces
    {
        let key = (cell, shape);
        let list = found.entry(key).or_insert_with(|| {
            order.push(key);
            Vec::new()
        });
        let same = |sum: &Sum| sum.rim.out[0] * way[0] + sum.rim.out[1] * way[1] > 0.7 * sum.size;
        let own = list.iter().position(same).unwrap_or_else(|| {
            list.push(Sum {
                rim: Rim {
                    cell,
                    shape,
                    over,
                    length: 0.,
                    out: [0.; 2],
                    at: [0.; 2],
                    far: 0.,
                },
                size: 0.,
            });
            list.len() - 1
        });
        let Sum { rim, size } = &mut list[own];
        rim.length += length;
        for k in 0..2 {
            rim.out[k] += length * way[k];
            rim.at[k] += length * at[k];
        }
        *size = (rim.out[0] * rim.out[0] + rim.out[1] * rim.out[1]).sqrt();
    }
    let mut all = Vec::new();
    for key in order {
        for Sum { rim, size } in found.remove(&key).expect("one that was put there") {
            all.push(Rim {
                length: size,
                out: rim.out.map(|v| v / size),
                at: rim.at.map(|v| v / rim.length),
                ..rim
            });
        }
    }
    all
}
fn in_order(rims: &mut [Rim]) {
    rims.sort_by(|a, b| {
        (a.cell.cmp(&b.cell))
            .then(a.shape.cmp(&b.shape))
            .then(a.out[0].partial_cmp(&b.out[0]).expect("a way"))
            .then(a.out[1].partial_cmp(&b.out[1]).expect("a way"))
    });
}

/// What one shape covers of a grid.
pub struct Cover {
    /// The share of each cell, and the middle of what is covered of it, x then y.
    pub cover: Vec<f64>,
    pub middle: Vec<f64>,
    /// The share of each side, across x and across y.
    pub side_x: Vec<f64>,
    pub side_y: Vec<f64>,
    pub rims: Vec<Rim>,
}
fn bare_sides(open: &[f64], Grid { nx, ny, .. }: Grid, side_x: &mut [f64], side_y: &mut [f64]) {
    for j in 0..ny {
        for i in 0..nx {
            if open[j * nx + i] == 0. {
                side_x[j * (nx + 1) + i] = 0.;
                side_x[j * (nx + 1) + i + 1] = 0.;
                side_y[j * nx + i] = 0.;
                side_y[(j + 1) * nx + i] = 0.;
            }
        }
    }
}
/// What the polygon covers of the grid.
pub fn cover_grid(grid: Grid, points: &[Point]) -> Cover {
    let Grid { nx, ny, dx, dy } = grid;
    let cell = dx * dy;
    let (mut cover, mut mx, mut my) = (vec![0.; nx * ny], vec![0.; nx * ny], vec![0.; nx * ny]);
    let (mut side_x, mut side_y) = (vec![0.; (nx + 1) * ny], vec![0.; nx * (ny + 1)]);
    let mut pieces = Vec::new();
    let Reach { i0, i1, j0, j1 } = reach(points, grid);
    let tidy = |v: f64| {
        if v < 1e-9 {
            0.
        } else if v > 1. - 1e-12 {
            1.
        } else {
            v
        }
    };
    let place = |i: usize, step: f64| i as f64 * step;
    for j in j0..=j1 {
        for i in i0..=i1 {
            let part = covered(
                points,
                [place(i, dx), place(i + 1, dx)],
                [place(j, dy), place(j + 1, dy)],
            );
            if let Some(part) = part {
                let c = j * nx + i;
                cover[c] = tidy(part.area / cell);
                mx[c] = part.mx;
                my[c] = part.my;
            }
        }
    }
    for j in j0..=j1 {
        for i in i0..=i1 + 1 {
            let cut = inside(points, 0, place(i, dx), place(j, dy), place(j + 1, dy));
            side_x[j * (nx + 1) + i] = tidy(cut / dy);
        }
    }
    for j in j0..=j1 + 1 {
        for i in i0..=i1 {
            let cut = inside(points, 1, place(j, dy), place(i, dx), place(i + 1, dx));
            side_y[j * nx + i] = tidy(cut / dx);
        }
    }
    for j in j0..=j1 {
        for i in i0..=i1 {
            for (k, &p) in points.iter().enumerate() {
                let piece = within(
                    p,
                    points[(k + 1) % points.len()],
                    (place(i, dx), place(i + 1, dx), i == nx - 1),
                    (place(j, dy), place(j + 1, dy), j == ny - 1),
                );
                let Some(piece) = piece else { continue };
                let out = piece.way.map(|v| -v);
                let sideways = out[0].abs() >= out[1].abs();
                let ahead = if sideways { out[0] > 0. } else { out[1] > 0. };
                let beside = |on: bool| {
                    let step = |at: usize, count: usize| {
                        if on {
                            (at + 1 < count).then_some(at + 1)
                        } else {
                            at.checked_sub(1)
                        }
                    };
                    if sideways {
                        step(i, nx).map(|i| j * nx + i)
                    } else {
                        step(j, ny).map(|j| j * nx + i)
                    }
                };
                let mut c = j * nx + i;
                let mut over = Some(c);
                // A rim that lies on the side of a cell belongs to the one that is covered.
                if cover[c] == 0. {
                    match beside(!ahead) {
                        Some(near) if cover[near] != 0. => c = near,
                        _ => continue,
                    }
                } else if cover[c] == 1. {
                    over = beside(ahead);
                }
                pieces.push(Piece {
                    cell: c,
                    shape: 0,
                    over,
                    length: piece.length,
                    way: out,
                    at: piece.at,
                });
            }
        }
    }
    // Nothing goes through the side of a cell that is not covered.
    bare_sides(&cover, grid, &mut side_x, &mut side_y);
    let mut middle = vec![0.; 2 * nx * ny];
    for c in 0..nx * ny {
        let has = cover[c] * cell;
        middle[2 * c] = ((c % nx) as f64 + 0.5) * dx + if has > 0. { mx[c] / has } else { 0. };
        middle[2 * c + 1] = ((c / nx) as f64 + 0.5) * dy + if has > 0. { my[c] / has } else { 0. };
    }
    let mut rims = gather(pieces);
    for rim in &mut rims {
        let (c, at, out) = (rim.cell, rim.at, rim.out);
        rim.far = most(
            (at[0] - middle[2 * c]) * out[0] + (at[1] - middle[2 * c + 1]) * out[1],
            0.02 * least(dx, dy),
        );
    }
    in_order(&mut rims);
    Cover {
        cover,
        middle,
        side_x,
        side_y,
        rims,
    }
}

/// What several shapes leave of a grid.
pub struct Cut {
    pub open: Vec<f64>,
    pub side_x: Vec<f64>,
    pub side_y: Vec<f64>,
    pub rims: Vec<Rim>,
}
/// # Errors
///
/// When two of the shapes overlap.
pub fn cut_grid(grid: Grid, shapes: &[Vec<Point>]) -> Result<Cut, String> {
    let Grid { nx, ny, dx, dy } = grid;
    let cell = dx * dy;
    let (mut open, mut mx, mut my) = (vec![1.; nx * ny], vec![0.; nx * ny], vec![0.; nx * ny]);
    let (mut side_x, mut side_y) = (vec![1.; (nx + 1) * ny], vec![1.; nx * (ny + 1)]);
    let mut pieces = Vec::new();
    let place = |i: usize, step: f64| i as f64 * step;
    for (s, points) in shapes.iter().enumerate() {
        let Reach { i0, i1, j0, j1 } = reach(points, grid);
        for j in j0..=j1 {
            for i in i0..=i1 {
                let c = j * nx + i;
                let (x, y) = (
                    [place(i, dx), place(i + 1, dx)],
                    [place(j, dy), place(j + 1, dy)],
                );
                if let Some(part) = covered(points, x, y) {
                    open[c] -= part.area / cell;
                    mx[c] -= part.mx;
                    my[c] -= part.my;
                }
                for (k, &p) in points.iter().enumerate() {
                    let q = points[(k + 1) % points.len()];
                    if let Some(piece) = within(p, q, (x[0], x[1], false), (y[0], y[1], false)) {
                        pieces.push(Piece {
                            cell: c,
                            shape: s,
                            over: None,
                            length: piece.length,
                            way: piece.way,
                            at: piece.at,
                        });
                    }
                }
            }
        }
        for j in j0..=j1 {
            for i in i0..=nx.min(i1 + 1) {
                let cut = inside(points, 0, place(i, dx), place(j, dy), place(j + 1, dy));
                side_x[j * (nx + 1) + i] -= cut / dy;
            }
        }
        for j in j0..=ny.min(j1 + 1) {
            for i in i0..=i1 {
                let cut = inside(points, 1, place(j, dy), place(i, dx), place(i + 1, dx));
                side_y[j * nx + i] -= cut / dx;
            }
        }
    }
    for list in [&mut open, &mut side_x, &mut side_y] {
        for share in list {
            if *share <= -1e-9 {
                return Err("shapes that overlap".to_owned());
            }
            // A crumb of a cell is no cell.
            if *share < 1e-9 {
                *share = 0.;
            } else if *share > 1. - 1e-12 {
                *share = 1.;
            }
        }
    }
    let mut held = Vec::new();
    for piece in pieces {
        let way = piece.way;
        let sideways = way[0].abs() >= way[1].abs();
        let ahead = if sideways { way[0] > 0. } else { way[1] > 0. };
        let mut c = piece.cell;
        if open[c] == 0. {
            // A rim that lies on the side of a cell belongs to the one that is left.
            let step = |at: usize, count: usize| {
                if ahead {
                    at.checked_sub(1)
                } else {
                    (at + 1 < count).then_some(at + 1)
                }
            };
            let (i, j) = (c % nx, c / nx);
            let near = if sideways {
                step(i, nx).map(|i| j * nx + i)
            } else {
                step(j, ny).map(|j| j * nx + i)
            };
            match near {
                Some(near) if open[near] != 0. => c = near,
                _ => continue,
            }
        }
        held.push(Piece { cell: c, ..piece });
    }
    let mut rims = gather(held);
    for rim in &mut rims {
        let (c, at, out) = (rim.cell, rim.at, rim.out);
        let left = open[c] * cell;
        let middle = [
            ((c % nx) as f64 + 0.5) * dx + mx[c] / left,
            ((c / nx) as f64 + 0.5) * dy + my[c] / left,
        ];
        rim.far = most(
            (at[0] - middle[0]) * out[0] + (at[1] - middle[1]) * out[1],
            0.02 * least(dx, dy),
        );
    }
    in_order(&mut rims);
    // Nothing goes through the side of a cell that is not there.
    bare_sides(&open, grid, &mut side_x, &mut side_y);
    Ok(Cut {
        open,
        side_x,
        side_y,
        rims,
    })
}
