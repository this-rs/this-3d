//! Points, spheres, and how far one is from a triangle.

pub type P = [f32; 3];
/// How much is left at a place of the red, the green, the blue and the roughness of its matter.
pub type Tint = [f32; 4];

pub fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn add(a: P, b: P) -> P {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub fn by(a: P, k: f32) -> P {
    [a[0] * k, a[1] * k, a[2] * k]
}
pub fn dot(a: P, b: P) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross(a: P, b: P) -> P {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
pub fn length(a: P) -> f32 {
    dot(a, a).sqrt()
}
pub fn unit(a: P) -> P {
    let long = length(a);
    if long > 0. { by(a, 1. / long) } else { [0.; 3] }
}

/// A ball that holds something.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sphere {
    pub center: P,
    pub radius: f32,
}

impl Sphere {
    /// Of points, by Ritter's way: at most a few per cent larger than it could be.
    pub fn around(points: impl Iterator<Item = P> + Clone) -> Self {
        let far = |from: P| {
            points.clone().fold((from, -1.), |(best, most), p| {
                let d = dot(sub(p, from), sub(p, from));
                if d > most { (p, d) } else { (best, most) }
            })
        };
        let Some(any) = points.clone().next() else {
            return Self {
                center: [0.; 3],
                radius: 0.,
            };
        };
        let (a, _) = far(any);
        let (b, _) = far(a);
        let mut out = Self {
            center: by(add(a, b), 0.5),
            radius: length(sub(a, b)) * 0.5,
        };
        for p in points {
            let d = length(sub(p, out.center));
            if d > out.radius {
                let radius = (out.radius + d) * 0.5;
                out.center = add(out.center, by(sub(p, out.center), (d - radius) / d));
                out.radius = radius;
            }
        }
        // What was rounded on the way is not to leave a point out.
        out.radius *= 1. + 1e-6;
        out
    }

    /// The least that holds both.
    pub fn with(self, other: Self) -> Self {
        let apart = sub(other.center, self.center);
        let d = length(apart);
        if d + other.radius <= self.radius {
            return self;
        }
        if d + self.radius <= other.radius {
            return other;
        }
        let radius = (d + self.radius + other.radius) * 0.5;
        Self {
            center: add(self.center, by(apart, (radius - self.radius) / d)),
            radius: radius * (1. + 1e-6),
        }
    }
}

/// The place of the triangle `[a, b, c]` that is nearest to `p`, as the share that each corner has of it.
pub fn nearest(p: P, [a, b, c]: [P; 3]) -> ([f32; 3], f32) {
    let (ab, ac, ap) = (sub(b, a), sub(c, a), sub(p, a));
    let told = |u: f32, v: f32, w: f32| {
        let at = [
            a[0] * u + b[0] * v + c[0] * w,
            a[1] * u + b[1] * v + c[1] * w,
            a[2] * u + b[2] * v + c[2] * w,
        ];
        let d = sub(p, at);
        ([u, v, w], dot(d, d))
    };
    let (d1, d2) = (dot(ab, ap), dot(ac, ap));
    if d1 <= 0. && d2 <= 0. {
        return told(1., 0., 0.);
    }
    let bp = sub(p, b);
    let (d3, d4) = (dot(ab, bp), dot(ac, bp));
    if d3 >= 0. && d4 <= d3 {
        return told(0., 1., 0.);
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0. && d1 >= 0. && d3 <= 0. {
        let v = d1 / (d1 - d3);
        return told(1. - v, v, 0.);
    }
    let cp = sub(p, c);
    let (d5, d6) = (dot(ab, cp), dot(ac, cp));
    if d6 >= 0. && d5 <= d6 {
        return told(0., 0., 1.);
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0. && d2 >= 0. && d6 <= 0. {
        let w = d2 / (d2 - d6);
        return told(1. - w, 0., w);
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0. && d4 - d3 >= 0. && d5 - d6 >= 0. {
        let w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return told(0., 1. - w, w);
    }
    let whole = va + vb + vc;
    if whole == 0. || !whole.is_finite() {
        return told(1., 0., 0.);
    }
    let (v, w) = (vb / whole, vc / whole);
    told(1. - v - w, v, w)
}

/// A box along the axes.
#[derive(Clone, Copy, Debug)]
pub struct Box3 {
    pub low: P,
    pub high: P,
}
impl Box3 {
    pub const NONE: Self = Self {
        low: [f32::INFINITY; 3],
        high: [f32::NEG_INFINITY; 3],
    };
    pub fn and(mut self, other: &Self) -> Self {
        for k in 0..3 {
            self.low[k] = self.low[k].min(other.low[k]);
            self.high[k] = self.high[k].max(other.high[k]);
        }
        self
    }
    pub fn point(self, p: P) -> Self {
        self.and(&Self { low: p, high: p })
    }
    /// Its middle, and how far it goes from there. Nothing stands out of it for having been rounded.
    pub fn middle(&self) -> (P, P) {
        let center = [0, 1, 2].map(|k| (self.low[k] + self.high[k]) * 0.5);
        let half = [0, 1, 2].map(|k| {
            let half = (self.high[k] - center[k]).max(center[k] - self.low[k]);
            half.next_up()
        });
        (center, half)
    }
    /// What makes its longest side as long as 21 bits can tell.
    pub fn scale(&self) -> f32 {
        let across = (0..3).fold(0_f32, |m, k| m.max(self.high[k] - self.low[k]));
        if across > 0. { 2_097_151. / across } else { 0. }
    }
}
