//! What comes after a picture of a document, each field of its `post`: the law
//! that a graphics processor has in `web/src/finish-shader.js`, pass by pass and
//! in the same order, for a processor.
//!
//! A picture is light and how far what shows is, in rows from the bottom, as a
//! graphics processor counts them: what turns or shifts from a pixel to the next
//! is the same in both.
use crate::air::Look;
use glam::{DVec2, DVec3 as V, IVec2};
use std::f64::consts::PI;

/// The share of a wide sky that gets to a surface past what stands near it.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Occlusion {
    pub radius: f64,
    pub intensity: f64,
    pub samples: i32,
}
/// How far things are sharp, how fast they blur away from there, and by how
/// much of the width of the picture at most.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Focus {
    pub far: f64,
    pub aperture: f64,
    pub most: f64,
}
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Bloom {
    pub strength: f64,
    pub radius: f64,
    pub threshold: f64,
}
/// What is done to the colours of the screen.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Last {
    /// The colour of a contour, and how wide it is in pixels, or nothing.
    pub outline: (V, f64),
    pub shift: V,
    pub contrast: f64,
    pub saturation: f64,
    pub dim: f64,
    pub grain: f64,
}
impl Default for Last {
    fn default() -> Self {
        Self {
            outline: (V::ZERO, 0.),
            shift: V::ZERO,
            contrast: 1.,
            saturation: 1.,
            dim: 0.,
            grain: 0.,
        }
    }
}
/// The finishes that a document asks for, in the order they are drawn.
#[derive(Clone, Copy, PartialEq, Default, Debug)]
pub(crate) struct Post {
    pub occlusion: Option<Occlusion>,
    pub focus: Option<Focus>,
    pub bloom: Option<Bloom>,
    /// How much stays of what was there.
    pub trail: Option<f64>,
    pub last: Option<Last>,
}

/// How a pixel sees: how far the nearest and the furthest are that show, how
/// many metres a pixel is at one metre, or anywhere where rays are level, and
/// whether they are.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Eye {
    pub near: f64,
    pub far: f64,
    pub unit: f64,
    pub level: bool,
}
impl Eye {
    /// How far something is as a rasteriser stores it: even along a plane, one
    /// where there is nothing.
    fn stored(&self, metres: f64) -> f64 {
        let (near, far) = (self.near, self.far);
        if metres <= 0. {
            1.
        } else if self.level {
            (metres - near) / (far - near)
        } else {
            far * (metres - near) / (metres * (far - near))
        }
    }
    fn metres(&self, stored: f64) -> f64 {
        let (near, far) = (self.near, self.far);
        if self.level {
            near + (far - near) * stored
        } else {
            near * far / (far - stored * (far - near))
        }
    }
}

#[derive(Clone)]
struct Image<T> {
    size: IVec2,
    texels: Vec<T>,
}
impl<T: Copy> Image<T> {
    fn filled(size: IVec2, by: impl Fn(IVec2) -> T) -> Self {
        let places = (0..size.y).flat_map(|y| (0..size.x).map(move |x| IVec2::new(x, y)));
        Self {
            size,
            texels: places.map(by).collect(),
        }
    }
    fn at(&self, at: IVec2) -> T {
        self.texels[(at.y * self.size.x + at.x) as usize]
    }
}
impl Image<V> {
    /// Between the middles of four texels, never beyond the edge: `at` goes from zero to one.
    fn between(&self, at: DVec2) -> V {
        let place = at * self.size.as_dvec2() - 0.5;
        let low = place.floor();
        let (part, low) = (place - low, low.as_ivec2());
        let texel = |x, y| self.at((low + IVec2::new(x, y)).clamp(IVec2::ZERO, self.size - 1));
        let row = |y| texel(0, y).lerp(texel(1, y), part.x);
        row(0).lerp(row(1), part.y)
    }
    fn middle(&self, at: IVec2) -> DVec2 {
        (at.as_dvec2() + 0.5) / self.size.as_dvec2()
    }
}

fn luma(c: V) -> f64 {
    c.dot(V::new(0.2126, 0.7152, 0.0722))
}
fn smooth(low: f64, high: f64, x: f64) -> f64 {
    let t = ((x - low) / (high - low)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

/// What the picture says of the places before the eye.
struct Deep {
    eye: Eye,
    stored: Image<f64>,
}
impl Deep {
    fn at(&self, at: IVec2) -> f64 {
        let inside = at.cmpge(IVec2::ZERO).all() && at.cmplt(self.stored.size).all();
        if inside { self.stored.at(at) } else { 1. }
    }
    fn place(&self, at: IVec2, stored: f64) -> V {
        let far = self.eye.metres(stored);
        let middle = at.as_dvec2() + 0.5 - 0.5 * self.stored.size.as_dvec2();
        let p = middle * self.eye.unit * if self.eye.level { 1. } else { far };
        p.extend(-far)
    }
    /// Which way a surface looks, by the places of the pixels beside: a side
    /// counts for as little as it is bent or torn.
    fn facing(&self, at: IVec2, p: V, stored: f64) -> V {
        let along = [IVec2::X, IVec2::Y].map(|next| {
            let side = |way: i32| {
                let a = self.at(at + way * next);
                let bent = 2. * a - self.at(at + 2 * way * next) - stored;
                (a < 1.).then(|| {
                    let to = (self.place(at + way * next, a) - p) * f64::from(way);
                    (to, bent * bent + 1e-20)
                })
            };
            match (side(-1), side(1)) {
                (None, None) => next.as_dvec2().extend(0.),
                (Some((to, _)), None) | (None, Some((to, _))) => to,
                (Some((a, left)), Some((b, right))) => (a * right + b * left) / (left + right),
            }
        });
        along[0].cross(along[1]).normalize()
    }

    /// The lines turn from a pixel to the next, by a magic square of five.
    fn open(&self, at: IVec2, o: &Occlusion) -> f64 {
        const TURNS: [i32; 25] = [
            9, 3, 22, 16, 15, 2, 21, 20, 14, 8, 25, 19, 13, 7, 1, 18, 12, 6, 5, 24, 11, 10, 4, 23,
            17,
        ];
        let d = self.at(at);
        if d >= 1. {
            return 1.;
        }
        let p = self.place(at, d);
        let n = self.facing(at, p, d);
        let level = self.eye.level;
        let eye = if level { V::Z } else { (-p).normalize() };
        let lines = if o.samples < 30 { 3 } else { 5 };
        let steps = (o.samples + lines - 1) / lines;
        let reach = o.radius / (self.eye.unit * if level { 1. } else { -p.z });
        let first = 2. * PI * f64::from(TURNS[(at.x % 5 + 5 * (at.y % 5)) as usize]) / 25.;
        let mut sum = 0.;
        for i in 0..lines {
            let turn = first + PI * f64::from(i) / f64::from(lines);
            let way = V::new(turn.cos(), turn.sin(), 0.);
            let across = way.cross(eye).normalize();
            let slant = across.cross(eye);
            let facing = (n - across * n.dot(across)).try_normalize().unwrap_or(eye);
            let rises = eye.dot(facing.cross(across));
            let mut high = [rises, -rises];
            for j in 1..=steps {
                for (k, side) in [1., -1.].into_iter().enumerate() {
                    let far = reach * f64::from(j) / f64::from(steps) * side;
                    let there = (at.as_dvec2() + 0.5 + way.truncate() * far).floor();
                    let there = there.as_ivec2();
                    let e = self.at(there);
                    if e >= 1. || there == at {
                        continue;
                    }
                    let to = self.place(there, e) - p;
                    // What is a metre before or behind stands somewhere else.
                    if to.z.abs() < 1. {
                        let higher = eye.dot(to.normalize()) - high[k];
                        high[k] += (higher * 2. / f64::from(j + 1)).max(0.);
                    }
                }
            }
            let [a, b] = high.map(|h| h.clamp(-1., 1.));
            let [wide, thin] = [a, b].map(|h| (1. - h * h).sqrt());
            sum += 0.5
                * (facing.dot(slant) * (b.acos() - a.acos() + wide * a - thin * b)
                    + facing.dot(eye) * (2. - a * a - b * b));
        }
        (sum / f64::from(lines)).clamp(0., 1.)
    }
    /// By the middle of that share over the square of five, on the plane of the pixel.
    fn shaded(&self, at: IVec2, open: &Image<f64>, o: &Occlusion) -> f64 {
        let d = self.at(at);
        if d >= 1. {
            return 1.;
        }
        let p = self.place(at, d);
        let n = self.facing(at, p, d);
        let (mut sum, mut whole) = (0., 0.);
        for y in -2..=2 {
            for x in -2..=2 {
                let there = at + IVec2::new(x, y);
                let e = self.at(there);
                if e < 1. {
                    let off = (self.place(there, e) - p).dot(n).abs();
                    let share = (1. - off / (0.1 * o.radius)).max(0.);
                    sum += share * open.at(there);
                    whole += share;
                }
            }
        }
        (1. + (sum / whole - 1.) * o.intensity).max(0.)
    }
}

/// Each pixel is the middle of forty-one places around it, as wide apart as it
/// is far from what is sharp.
fn focused(light: &Image<V>, deep: &Deep, f: &Focus) -> Image<V> {
    const EVEN: [[f64; 2]; 8] = [
        [0., 0.4],
        [0.29, 0.29],
        [0.4, 0.],
        [0.29, -0.29],
        [0., -0.4],
        [-0.29, -0.29],
        [-0.4, 0.],
        [-0.29, 0.29],
    ];
    const ODD: [[f64; 2]; 8] = [
        [0.15, 0.37],
        [0.37, 0.15],
        [0.37, -0.15],
        [0.15, -0.37],
        [-0.15, -0.37],
        [-0.37, -0.15],
        [-0.37, 0.15],
        [-0.15, 0.37],
    ];
    let shape = DVec2::new(1., f64::from(light.size.x) / f64::from(light.size.y));
    Image::filled(light.size, |at| {
        let far = deep.eye.metres(deep.at(at));
        let by = shape * ((f.far - far) * f.aperture).clamp(-f.most, f.most);
        let middle = light.middle(at);
        let mut sum = light.between(middle);
        for (places, scales) in [(&EVEN, &[1., 0.7, 0.4][..]), (&ODD, &[1., 0.9][..])] {
            for &place in places {
                for scale in scales {
                    sum += light.between(middle + DVec2::from(place) * *scale * by);
                }
            }
        }
        sum / 41.
    })
}

/// How many texels each of the five glows is spread by on a side.
pub(crate) const REACH: [i32; 5] = [6, 10, 14, 18, 22];
/// What is bright spreads, over pictures that are each half as large as the one before.
fn glows(light: &Image<V>, b: &Bloom) -> Image<V> {
    let halved = |size: IVec2| (size.as_dvec2() / 2.).round().as_ivec2().max(IVec2::ONE);
    let mut size = halved(light.size);
    let mut one = Image {
        size,
        texels: Vec::new(),
    };
    one = Image::filled(size, |at| {
        let c = light.between(one.middle(at));
        c * smooth(b.threshold, b.threshold + 0.01, luma(c))
    });
    let mut sum = light.clone();
    for (k, reach) in REACH.into_iter().enumerate() {
        for way in [DVec2::X, DVec2::Y] {
            let step = way / size.as_dvec2();
            one = Image::filled(size, |at| {
                let middle = (at.as_dvec2() + 0.5) / size.as_dvec2();
                let mut sum = one.between(middle);
                for k in 1..reach {
                    let (x, by) = (f64::from(k) / f64::from(reach), f64::from(k) * step);
                    let both = one.between(middle + by) + one.between(middle - by);
                    sum += (-4.5 * x * x).exp() * both;
                }
                // What the bell has beyond its reach is lost: half a hundredth.
                sum * (1.19682 / f64::from(reach))
            });
        }
        let share = 1. - 0.2 * k as f64;
        let share = 3. * b.strength * (share + (1.2 - 2. * share) * b.radius);
        sum = Image::filled(sum.size, |at| {
            sum.at(at) + share * one.between(sum.middle(at))
        });
        size = halved(size);
    }
    sum
}

/// The same hash as [`crate::facets`], by whole numbers.
fn mixed(mut h: u32) -> u32 {
    h = (h ^ (h >> 16)).wrapping_mul(0x7feb_352d);
    h = (h ^ (h >> 15)).wrapping_mul(0x846c_a68b);
    h ^ (h >> 16)
}
/// Which of its moments a grain is seen at: it changes 240 times a second, and comes back after one.
pub(crate) fn tick(seconds: f64) -> u32 {
    (seconds.rem_euclid(1.) * 240. + 1e-6).floor() as u32
}

/// The colours of the screen, from zero to one.
fn finished(shown: &Image<V>, l: &Last, tick: u32) -> Image<V> {
    let size = shown.size.as_dvec2();
    Image::filled(shown.size, |at| {
        let (mut c, place) = (shown.at(at), shown.middle(at));
        let (color, wide) = l.outline;
        if wide > 0. {
            let l = |x: f64, y: f64| luma(shown.between(place + DVec2::new(x, y) * wide / size));
            let row = |y: f64| l(1., y) - l(-1., y);
            let column = |x: f64| l(x, -1.) - l(x, 1.);
            let slope = DVec2::new(
                row(-1.) + 2. * row(0.) + row(1.),
                column(-1.) + 2. * column(0.) + column(1.),
            );
            c = c.lerp(color, smooth(0.15, 0.45, slope.length()));
        }
        c = (c + l.shift - 0.5) * l.contrast + 0.5;
        c = V::splat(luma(c)).lerp(c, l.saturation);
        c *= 1. - l.dim * smooth(0.25, 0.85, (place - 0.5).length() * 1.2);
        let h = mixed(at.x as u32 ^ mixed(at.y as u32 ^ mixed(tick)));
        c += (f64::from(h >> 8) / 16_777_216. - 0.5) * l.grain;
        c.clamp(V::ZERO, V::ONE)
    })
}

/// A value of the screen for light, both from zero to one.
pub(crate) fn transfer(v: f64) -> f64 {
    let v = v.clamp(0., 1.);
    if v <= 0.003_130_8 {
        v * 12.92
    } else {
        1.055 * v.powf(1. / 2.4) - 0.055
    }
}

/// A picture that is not finished yet, in rows from the top.
pub(crate) struct Picture<'a> {
    pub width: u32,
    pub height: u32,
    pub light: &'a [[f32; 3]],
    /// Metres along the axis of the camera, nothing where nothing shows.
    pub deep: &'a [f32],
    pub eye: Eye,
}

impl Post {
    pub fn draws(&self) -> bool {
        *self != Self::default()
    }

    /// The colours of the screen, from zero to one, in rows from the top.
    /// `trail` is kept from a picture to the next.
    pub fn finish(
        &self,
        picture: &Picture<'_>,
        look: &Look,
        seconds: f64,
        trail: &mut Vec<V>,
    ) -> Vec<[f64; 3]> {
        let size = IVec2::new(picture.width as i32, picture.height as i32);
        let row = |at: IVec2| ((size.y - 1 - at.y) * size.x + at.x) as usize;
        let mut light = Image::filled(size, |at| V::from(picture.light[row(at)].map(f64::from)));
        if self.occlusion.is_some() || self.focus.is_some() {
            let eye = picture.eye;
            let deep = Deep {
                eye,
                stored: Image::filled(size, |at| {
                    eye.stored(f64::from(picture.deep[row(at)])).min(1.)
                }),
            };
            if let Some(o) = &self.occlusion {
                let open = Image::filled(size, |at| deep.open(at, o));
                light = Image::filled(size, |at| light.at(at) * deep.shaded(at, &open, o));
            }
            if let Some(f) = &self.focus {
                light = focused(&light, &deep, f);
            }
        }
        if let Some(b) = &self.bloom {
            light = glows(&light, b);
        }
        if let Some(stays) = self.trail {
            if trail.len() == light.texels.len() {
                for (now, was) in light.texels.iter_mut().zip(&*trail) {
                    let bright = was.cmpgt(V::splat(0.1));
                    *now = now.max(V::select(bright, *was * stays, V::ZERO));
                }
            }
            trail.clone_from(&light.texels);
        } else {
            trail.clear();
        }
        let screen = |c: V| V::from(look.show(c).to_array().map(transfer));
        let mut shown = Image::filled(size, |at| screen(light.at(at)));
        if let Some(l) = &self.last {
            shown = finished(&shown, l, tick(seconds));
        }
        Image::filled(size, |at| {
            let from_top = IVec2::new(at.x, size.y - 1 - at.y);
            shown.at(from_top).to_array()
        })
        .texels
    }
}
