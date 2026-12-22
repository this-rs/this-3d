//! Distances and first touches between convex shapes, in double precision:
//! `web/src/convex-distance.js` and `web/src/convex-cast.js`, statement for
//! statement. What those files say of the method holds here.
pub type V = [f64; 3];
pub type Q = [f64; 4];

pub fn plus(a: V, b: V) -> V {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub fn minus(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn times(a: V, s: f64) -> V {
    [a[0] * s, a[1] * s, a[2] * s]
}
pub fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
/// `Math.hypot`: scaled by the greatest component, the rest of each sum carried over.
pub fn hypot(values: &[f64]) -> f64 {
    let most = values
        .iter()
        .fold(0., |most: f64, value| most.max(value.abs()));
    if most == 0. {
        return 0.;
    }
    let (mut sum, mut rest) = (0., 0.);
    for value in values {
        let share = value.abs() / most;
        let term = share * share - rest;
        let next = sum + term;
        rest = (next - sum) - term;
        sum = next;
    }
    f64::sqrt(sum) * most
}
pub fn size(a: V) -> f64 {
    hypot(&a)
}
pub fn turned([x, y, z, w]: Q, v: V) -> V {
    let axis = [x, y, z];
    let t = times(cross(axis, v), 2.);
    plus(plus(v, times(t, w)), cross(axis, t))
}
pub fn product([ax, ay, az, aw]: Q, [bx, by, bz, bw]: Q) -> Q {
    [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]
}
/// The three axes of a frame turned by a quaternion.
pub fn axes_of([x, y, z, w]: Q) -> [V; 3] {
    let n = hypot(&[x, y, z, w]);
    let (x, y, z, w) = (x / n, y / n, z / n, w / n);
    [
        [
            1. - 2. * (y * y + z * z),
            2. * (x * y + w * z),
            2. * (x * z - w * y),
        ],
        [
            2. * (x * y - w * z),
            1. - 2. * (x * x + z * z),
            2. * (y * z + w * x),
        ],
        [
            2. * (x * z + w * y),
            2. * (y * z - w * x),
            1. - 2. * (x * x + y * y),
        ],
    ]
}

/// A convex shape in its own frame.
#[derive(Clone, Debug)]
pub enum Form {
    Sphere(f64),
    Capsule { radius: f64, half_height: f64 },
    Box(V),
    Cylinder { radius: f64, half_height: f64 },
    Hull(Vec<V>),
}

#[derive(Clone, Debug)]
enum Core {
    Point,
    Segment(V),
    Box([V; 3], V),
    Cylinder([V; 3], f64, f64),
    /// In the world, not from the centre.
    Points(Vec<V>),
}

/// A shape where it stands: a core, grown by a radius.
#[derive(Clone, Debug)]
pub struct Placed {
    pub centre: V,
    pub radius: f64,
    core: Core,
}

impl Placed {
    pub fn new(form: &Form, position: V, rotation: Q) -> Self {
        let axes = axes_of(rotation);
        let place = |[a, b, c]: V| {
            std::array::from_fn(|k| position[k] + axes[0][k] * a + axes[1][k] * b + axes[2][k] * c)
        };
        let (radius, core) = match form {
            Form::Sphere(radius) => (*radius, Core::Point),
            Form::Capsule {
                radius,
                half_height,
            } => (*radius, Core::Segment(times(axes[1], *half_height))),
            Form::Box(half) => (0., Core::Box(axes, *half)),
            Form::Cylinder {
                radius,
                half_height,
            } => (0., Core::Cylinder(axes, *radius, *half_height)),
            Form::Hull(points) => (0., Core::Points(points.iter().map(|&p| place(p)).collect())),
        };
        Self {
            centre: position,
            radius,
            core,
        }
    }
    pub fn point(at: V) -> Self {
        Self::new(&Form::Sphere(0.), at, [0., 0., 0., 1.])
    }
    pub fn triangle(corners: [V; 3]) -> Self {
        let [a, b, c] = corners;
        Self {
            centre: times(plus(plus(a, b), c), 1. / 3.),
            radius: 0.,
            core: Core::Points(corners.to_vec()),
        }
    }
    /// The first corner of a triangle or a hull; the centre of any other shape.
    pub fn corner(&self) -> V {
        match &self.core {
            Core::Points(points) => points[0],
            _ => self.centre,
        }
    }
    fn curved(&self) -> bool {
        matches!(self.core, Core::Cylinder(..))
    }
    /// The point of the core furthest along `d`.
    fn support(&self, d: V) -> V {
        let c = self.centre;
        match &self.core {
            Core::Point => c,
            Core::Segment(up) => {
                if dot(d, *up) >= 0. {
                    plus(c, *up)
                } else {
                    minus(c, *up)
                }
            }
            Core::Box([x, y, z], [a, b, e]) => {
                let side = |axis: V, half: f64| if dot(d, axis) >= 0. { half } else { -half };
                let (a, b, e) = (side(*x, *a), side(*y, *b), side(*z, *e));
                std::array::from_fn(|k| c[k] + x[k] * a + y[k] * b + z[k] * e)
            }
            Core::Cylinder([x, y, z], radius, half) => {
                let (u, v, w) = (dot(d, *x), dot(d, *y), dot(d, *z));
                let side = hypot(&[u, w]);
                let out = if side > 0. { radius / side } else { 0. };
                let (a, b, e) = (u * out, if v >= 0. { *half } else { -*half }, w * out);
                std::array::from_fn(|k| c[k] + x[k] * a + y[k] * b + z[k] * e)
            }
            Core::Points(points) => {
                let (mut best, mut furthest) = (points[0], f64::NEG_INFINITY);
                for &point in points {
                    let along = dot(point, d);
                    if along > furthest {
                        furthest = along;
                        best = point;
                    }
                }
                best
            }
        }
    }
}

/// A shape somewhere else on its way.
struct Carried<'a> {
    shape: &'a Placed,
    by: V,
    turn: Option<(Q, V)>,
}
impl Carried<'_> {
    fn place(&self, p: V) -> V {
        match self.turn {
            None => plus(p, self.by),
            Some((turn, pivot)) => plus(plus(turned(turn, minus(p, pivot)), pivot), self.by),
        }
    }
    fn centre(&self) -> V {
        self.place(self.shape.centre)
    }
    fn support(&self, d: V) -> V {
        let d = match self.turn {
            None => d,
            Some(([x, y, z, w], _)) => turned([-x, -y, -z, w], d),
        };
        self.place(self.shape.support(d))
    }
}

#[derive(Clone, Copy)]
struct Corner {
    w: V,
    a: V,
    b: V,
}
#[derive(Clone)]
struct Near {
    corners: Vec<Corner>,
    weights: Vec<f64>,
}
fn mix(near: &Near, side: impl Fn(&Corner) -> V) -> V {
    near.corners
        .iter()
        .zip(&near.weights)
        .fold([0.; 3], |sum, (corner, &weight)| {
            plus(sum, times(side(corner), weight))
        })
}
fn on_segment(a: Corner, b: Corner) -> Near {
    let d = minus(b.w, a.w);
    let length = dot(d, d);
    let t = if length > 0. {
        -dot(a.w, d) / length
    } else {
        0.
    };
    let (corners, weights) = if t <= 0. {
        (vec![a], vec![1.])
    } else if t >= 1. {
        (vec![b], vec![1.])
    } else {
        (vec![a, b], vec![1. - t, t])
    };
    Near { corners, weights }
}
fn on_triangle(a: Corner, b: Corner, c: Corner) -> Near {
    let (ab, ac) = (minus(b.w, a.w), minus(c.w, a.w));
    let n = cross(ab, ac);
    let area = dot(n, n);
    if area > 1e-24 * dot(ab, ab) * dot(ac, ac) {
        let u = dot(cross(b.w, c.w), n) / area;
        let v = dot(cross(c.w, a.w), n) / area;
        let w = 1. - u - v;
        if u > 0. && v > 0. && w > 0. {
            return Near {
                corners: vec![a, b, c],
                weights: vec![u, v, w],
            };
        }
    }
    let mut best: Option<(Near, f64)> = None;
    for side in [on_segment(a, b), on_segment(b, c), on_segment(c, a)] {
        let at = mix(&side, |corner| corner.w);
        let distance = dot(at, at);
        if best.as_ref().is_none_or(|(_, least)| distance < *least) {
            best = Some((side, distance));
        }
    }
    best.expect("a triangle has three sides").0
}
/// The point of a simplex closest to the origin; none when it holds the origin.
fn closest(simplex: &[Corner]) -> Option<Near> {
    match *simplex {
        [a] => Some(Near {
            corners: vec![a],
            weights: vec![1.],
        }),
        [a, b] => Some(on_segment(a, b)),
        [a, b, c] => Some(on_triangle(a, b, c)),
        [a, b, c, d] => {
            let size = simplex
                .iter()
                .map(|corner| size(corner.w))
                .fold(0., f64::max);
            let volume = dot(cross(minus(b.w, a.w), minus(c.w, a.w)), minus(d.w, a.w));
            let flat = volume.abs() <= 1e-14 * size * size * size;
            let mut best: Option<(Near, f64)> = None;
            for (a, b, c, d) in [(a, b, c, d), (a, c, d, b), (a, d, b, c), (b, d, c, a)] {
                let n = cross(minus(b.w, a.w), minus(c.w, a.w));
                if !flat && dot(n, minus(d.w, a.w)) * -dot(n, a.w) > 0. {
                    continue;
                }
                let face = on_triangle(a, b, c);
                let at = mix(&face, |corner| corner.w);
                let distance = dot(at, at);
                if best.as_ref().is_none_or(|(_, least)| distance < *least) {
                    best = Some((face, distance));
                }
            }
            best.map(|(face, _)| face)
        }
        _ => None,
    }
}

/// How far apart two shapes are, the direction from the first to the second,
/// and the point of each that faces the other.
#[derive(Clone, Copy, Debug)]
pub struct Met {
    pub distance: f64,
    pub normal: V,
    pub points: [V; 2],
}

/// None when the cores of the two meet.
pub fn distance(first: &Placed, second: &Placed) -> Option<Met> {
    distance_from(
        &Carried {
            shape: first,
            by: [0.; 3],
            turn: None,
        },
        second,
        true,
    )
}
fn distance_from(first: &Carried<'_>, second: &Placed, at_rest: bool) -> Option<Met> {
    let reach = |d: V| {
        if at_rest {
            first.shape.support(d)
        } else {
            first.support(d)
        }
    };
    let centre = if at_rest {
        first.shape.centre
    } else {
        first.centre()
    };
    let mut towards = minus(second.centre, centre);
    if dot(towards, towards) == 0. {
        towards = [1., 0., 0.];
    }
    let corner = |d: V| {
        let a = reach(d);
        let b = second.support(times(d, -1.));
        Corner {
            w: minus(a, b),
            a,
            b,
        }
    };
    let mut near = Near {
        corners: vec![corner(towards)],
        weights: vec![1.],
    };
    let mut v = mix(&near, |corner| corner.w);
    let fine = if first.shape.curved() || second.curved() {
        1e-16
    } else {
        1e-13
    };
    for _ in 0..128 {
        let gap = dot(v, v);
        if gap < 1e-24 {
            return None;
        }
        let next = corner(times(v, -1.));
        if gap - dot(v, next.w) <= fine * gap
            || near.corners.iter().any(|corner| corner.w == next.w)
        {
            break;
        }
        let mut simplex = near.corners.clone();
        simplex.push(next);
        let found = closest(&simplex)?;
        let to = mix(&found, |corner| corner.w);
        // Not the same as `>=`: a distance that is no number ends the search as well.
        if !matches!(
            dot(to, to).partial_cmp(&gap),
            Some(std::cmp::Ordering::Less)
        ) {
            break;
        }
        near = found;
        v = to;
    }
    let cores = dot(v, v).sqrt();
    let normal = times(v, -1. / cores);
    Some(Met {
        distance: cores - first.shape.radius - second.radius,
        normal,
        points: [
            plus(
                mix(&near, |corner| corner.a),
                times(normal, first.shape.radius),
            ),
            minus(mix(&near, |corner| corner.b), times(normal, second.radius)),
        ],
    })
}

/// Two solids this near touch, in metres.
pub const TOUCH: f64 = 1e-9;
const LOOKS: usize = 512;

/// The unit quaternion of a rotation vector.
pub fn turn_of(vector: V) -> Q {
    let angle = size(vector);
    let s = if angle > 1e-9 {
        (angle / 2.).sin() / angle
    } else {
        0.5
    };
    [
        vector[0] * s,
        vector[1] * s,
        vector[2] * s,
        (angle / 2.).cos(),
    ]
}

/// Where a shape on its way first touches another.
#[derive(Clone, Copy, Debug)]
pub struct Hit {
    /// The share of the motion that was done.
    pub share: f64,
    /// They touched at the start: there is no normal then.
    pub initial: bool,
    pub normal: V,
    pub point: V,
}
const INITIAL: Hit = Hit {
    share: 0.,
    initial: true,
    normal: [0.; 3],
    point: [0.; 3],
};
fn arrived(share: f64, met: Option<Met>, last: Option<Met>, round: bool) -> Hit {
    let told = match (met, last) {
        (Some(met), last) if round || last.is_none() => Some(met),
        (_, last) => last,
    };
    Hit {
        share,
        initial: false,
        normal: told.map_or([0.; 3], |met| met.normal),
        point: told.map_or([0.; 3], |met| met.points[1]),
    }
}

/// The share of `motion`, up to `most`, at which `moving` first touches `still`.
pub fn cast_along(moving: &Placed, still: &Placed, motion: V, most: f64) -> Option<Hit> {
    let round = moving.radius + still.radius > 1e-6;
    let mut share = 0.;
    let mut last = None;
    for i in 0..LOOKS {
        let met = distance_from(
            &Carried {
                shape: moving,
                by: times(motion, share),
                turn: None,
            },
            still,
            i == 0,
        );
        let Some(apart) = met.filter(|met| met.distance > TOUCH) else {
            return Some(if i == 0 {
                INITIAL
            } else {
                arrived(share, met, last, round)
            });
        };
        let closing = dot(motion, apart.normal);
        if closing.is_nan() || closing <= 0. {
            return None;
        }
        share += apart.distance / closing;
        if share.is_nan() || share > most {
            return None;
        }
        last = Some(apart);
    }
    Some(arrived(share, None, last, round))
}

/// A motion that also turns the shape about `pivot`, by the rotation vector
/// `turn` over the whole of it. `reach` bounds its points from the pivot.
#[derive(Clone, Copy)]
pub struct Turning {
    pub motion: V,
    pub turn: V,
    pub pivot: V,
    pub reach: f64,
}
pub fn cast_turning(moving: &Placed, still: &Placed, path: &Turning, most: f64) -> Option<Hit> {
    let Turning {
        motion,
        turn,
        pivot,
        reach,
    } = *path;
    let round = moving.radius + still.radius > 1e-6;
    let bend = dot(turn, turn) * reach / 2.;
    let mut share = 0.;
    let mut last = None;
    for i in 0..LOOKS {
        let at = Carried {
            shape: moving,
            by: times(motion, share),
            turn: (i > 0).then(|| (turn_of(times(turn, share)), pivot)),
        };
        let met = distance_from(&at, still, i == 0);
        let Some(apart) = met.filter(|met| met.distance > TOUCH) else {
            return Some(if i == 0 {
                INITIAL
            } else {
                arrived(share, met, last, round)
            });
        };
        let (gap, normal) = (apart.distance, apart.normal);
        let hinge = plus(pivot, times(motion, share));
        let lever = cross(normal, turn);
        let closing = dot(normal, motion);
        let reaches = |direction: V| {
            let support = if i == 0 {
                moving.support(direction)
            } else {
                at.support(direction)
            };
            dot(direction, minus(support, hinge))
        };
        let here = reaches(normal);
        let gone =
            |h: f64| h * closing + reaches(plus(normal, times(lever, h))) - here + bend * h * h;
        let (mut low, mut high, mut before) = (0., most - share, 0.);
        let mut after = gone(high);
        if after <= gap {
            return None;
        }
        for _ in 0..24 {
            if high - low <= 1e-15 {
                break;
            }
            let chord = low + (gap - before) * (high - low) / (after - before);
            let told = gone(chord);
            if told <= gap && chord > low {
                low = chord;
                before = told;
            }
            if gap - before <= 1e-3 * gap {
                break;
            }
            let middle = (low + high) / 2.;
            let value = gone(middle);
            if value <= gap {
                low = middle;
                before = value;
            } else {
                high = middle;
                after = value;
            }
        }
        last = Some(apart);
        if low.is_nan() || low <= 0. {
            return Some(arrived(share, None, last, round));
        }
        share += low;
    }
    Some(arrived(share, None, last, round))
}

/// The least and the greatest corner of the box around a shape.
pub fn bounds(form: &Form, position: V, rotation: Q) -> [V; 2] {
    let axes = axes_of(rotation);
    let mut out = [position; 2];
    for k in 0..3 {
        let (mut low, mut high) = (0., 0.);
        if let Form::Hull(points) = form {
            low = f64::INFINITY;
            high = f64::NEG_INFINITY;
            for p in points {
                let along = axes[0][k] * p[0] + axes[1][k] * p[1] + axes[2][k] * p[2];
                low = low.min(along);
                high = high.max(along);
            }
        } else {
            let up = axes[1][k].abs();
            let half = match *form {
                Form::Sphere(radius) => radius,
                Form::Capsule {
                    radius,
                    half_height,
                } => up * half_height + radius,
                Form::Cylinder {
                    radius,
                    half_height,
                } => up * half_height + (1. - up * up).max(0.).sqrt() * radius,
                Form::Box(half) => {
                    axes[0][k].abs() * half[0] + up * half[1] + axes[2][k].abs() * half[2]
                }
                Form::Hull(_) => 0.,
            };
            low -= half;
            high += half;
        }
        out[0][k] += low;
        out[1][k] += high;
    }
    out
}
