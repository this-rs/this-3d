//! What is beyond the surfaces of a scene, between them and the eye, and on
//! the way from light to a picture: the skies, the fogs and the curves of
//! tones of the page (`web/src/sky.js`, `web/src/scene-environment.js`),
//! worked out for each ray.
use glam::DVec3 as V;
use std::f64::consts::{FRAC_2_PI, PI};

/// The empty background of a scene that asks for none: sRGB #101827.
pub(crate) const EMPTY: V = V::new(0.005182, 0.009134, 0.020289);

/// Everything that a document says of its `environment`.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Air {
    pub sky: Sky,
    pub fog: Option<Fog>,
    /// How much the sky lights, if it does.
    pub lights: Option<f64>,
    pub look: Look,
}
impl Default for Air {
    fn default() -> Self {
        Self {
            sky: Sky::Plain(EMPTY),
            fog: None,
            lights: None,
            look: Look {
                exposure: 1.,
                tone: Tone::None,
            },
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Sky {
    Plain(V),
    /// From the horizon up to the zenith, and down to the ground.
    Gradient {
        zenith: V,
        horizon: V,
        ground: V,
    },
    Day(Day),
}
impl Sky {
    /// The light that comes from there.
    pub fn light(&self, direction: V) -> V {
        match self {
            Self::Plain(light) => *light,
            Self::Gradient {
                zenith,
                horizon,
                ground,
            } => {
                let height = direction.y.clamp(-1., 1.).asin() * FRAC_2_PI;
                if height >= 0. {
                    horizon.lerp(*zenith, height.powf(0.6))
                } else {
                    horizon.lerp(*ground, (-height).powf(0.4))
                }
            }
            Self::Day(day) => day.light(direction, true),
        }
    }
    /// The same without the disc of the sun, which lights as a lamp does.
    pub fn even(&self, direction: V) -> V {
        match self {
            Self::Day(day) => day.light(direction, false),
            other => other.light(direction),
        }
    }
    /// The way to the sun, and what its disc sends to a surface that faces it.
    pub fn sun(&self) -> Option<(V, V)> {
        let Self::Day(day) = self else { return None };
        let disc = day.light(day.sun, true) - day.light(day.sun, false);
        Some((day.sun, disc * DISC))
    }
}

/// The light of the sun scattered by the air (Preetham, Shirley and Smits,
/// 1999), with a few clouds, as the page draws it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Day {
    /// The way to the sun.
    sun: V,
    /// What the air scatters by its molecules, and by its haze.
    molecules: V,
    haze: V,
    bright: f64,
}
/// The cosine of the edge of the disc, the slope of that edge, and the solid angle of the disc weighed by it.
const RIM: f64 = 0.999_956_676_946_448_4;
const EDGE: f64 = 50_000.;
const DISC: f64 = 2. * PI * (1. - RIM - 0.5 / EDGE);
/// How much of the sky the clouds cover, and how thick they are.
const COVER: f64 = 0.4;
const DEEP: f64 = 0.4;
impl Day {
    pub fn new(sun: V, strength: f64, turbidity: f64) -> Self {
        let sun = sun.normalize();
        // Past the horizon the earth is in the way.
        let below = (1.611_073_155_687_073_4 - sun.y.clamp(-1., 1.).acos()) / 1.5;
        Self {
            sun,
            molecules: V::new(
                5.804_542_996_261_093e-6,
                1.356_291_141_984_563_5e-5,
                3.026_590_246_882_487_6e-5,
            ) * strength.max(0.1),
            haze: V::new(
                1.839_991_851_443_397_8e14,
                2.779_802_391_966_052_8e14,
                4.079_047_954_386_109_4e14,
            ) * (0.434 * 0.2 * turbidity * 10e-18 * 0.005),
            bright: 1000. * (1. - (-below).exp()).max(0.),
        }
    }

    /// What a shader is told of it: the way to the sun, what the air scatters by its molecules and by its haze, how bright it is.
    #[cfg(feature = "gpu")]
    pub fn told(&self) -> (V, V, V, f64) {
        (self.sun, self.molecules, self.haze, self.bright)
    }

    fn light(&self, d: V, disc: bool) -> V {
        // The way through the air: longer towards the horizon.
        let zenith = d.y.clamp(0., 1.).acos();
        let long = 1. / (zenith.cos() + 0.15 * (93.885 - zenith.to_degrees()).powf(-1.253));
        let kept = (-(self.molecules * 8.4e3 * long + self.haze * 1.25e3 * long)).exp();
        let cos = d.dot(self.sun);
        let by_molecules = 3. / (16. * PI) * (1. + (cos * 0.5 + 0.5).powi(2));
        const LEAN: f64 = 0.8;
        let by_haze =
            (1. - LEAN * LEAN) / (4. * PI * (1. - 2. * LEAN * cos + LEAN * LEAN).powf(1.5));
        let all = self.molecules + self.haze;
        let scattered = (self.molecules * by_molecules + self.haze * by_haze) / all * self.bright;
        let low = (1. - self.sun.y).powi(5).clamp(0., 1.);
        let root = |v: V| V::new(v.x.sqrt(), v.y.sqrt(), v.z.sqrt());
        let glow =
            (scattered * (V::ONE - kept)).powf(1.5) * V::ONE.lerp(root(scattered * kept), low);
        const NIGHT: V = V::new(0., 0.0003, 0.00075);
        let mut light = (glow + kept * 0.1) * 0.04 + NIGHT;
        if disc {
            let share = ((cos - RIM) * EDGE).clamp(0., 1.);
            light += (kept * self.bright).min(V::splat(80.)) * (760. * share);
        }
        if d.y > 0. {
            light = self.clouds(d, cos, kept, glow, light);
        }
        light
    }

    fn clouds(&self, d: V, cos: f64, kept: V, glow: V, behind: V) -> V {
        let step = |from: f64, to: f64, v: f64| {
            let t = ((v - from) / (to - from)).clamp(0., 1.);
            t * t * (3. - 2. * t)
        };
        // Where the ray meets them, on a plane overhead.
        let at = [d.x, d.z].map(|v| v / (d.y * 0.55) * 0.0002);
        let mut noisy = 0.;
        let (mut p, mut loud) = (at.map(|v| v * 1000.), 1.);
        for _ in 0..4 {
            noisy += loud * noise(p);
            loud *= 0.5;
            p = p.map(|v| v * 2.);
        }
        let thick = (noisy * 0.7 + 0.5).clamp(0., 1.);
        let region = noise(at.map(|v| v * 300.)) * 0.37 + 0.5;
        let from = 1. - (COVER + (region - 0.5) * 0.6).clamp(0., 1.);
        let far = step(0., 0.06, d.y);
        let mask = step(from, from + 0.3, thick) * far;
        let day = step(-0.08, 0.3, self.sun.y);
        let sunlit = kept * (self.bright * 0.22 * 0.04);
        const NIGHT: V = V::new(0., 0.0003, 0.00075);
        let around = glow * 0.04 + NIGHT;
        let deep = (thick - from).max(0.);
        let beer = (deep * -4.).exp();
        let powder = 1. - beer * beer;
        let shade = 0.45 + 0.55 * (beer * powder * 2.6).clamp(0., 1.);
        let silver = (0.51 / (1.49 - cos * 1.4).powf(1.5)).clamp(0., 3.);
        let rim = mask * (1. - mask) * 4.;
        let cloud = (around + sunlit * shade + sunlit * (silver * rim * 0.6)) * day.max(0.03);
        let share = (1. - (deep * DEEP * -12.).exp()) * far;
        let behind = behind - kept * (0.1 * 0.04 * share);
        // Those that are far dissolve in the haze.
        let hazy = behind + (cloud - behind) * kept;
        behind.lerp(hazy, share)
    }
}
/// The slope of the noise at a corner of its lattice, in single precision as a graphics processor works it out.
fn slope(x: f32, y: f32) -> [f64; 2] {
    let fract = |v: f32| v - v.floor();
    let mut p = [fract(x * 0.1031), fract(y * 0.1030), fract(x * 0.0973)];
    let sum = p[0] * (p[1] + 33.33) + p[1] * (p[2] + 33.33) + p[2] * (p[0] + 33.33);
    p = p.map(|v| v + sum);
    [
        f64::from(fract((p[0] + p[1]) * p[2])) * 2. - 1.,
        f64::from(fract((p[0] + p[2]) * p[1])) * 2. - 1.,
    ]
}
fn noise([x, y]: [f64; 2]) -> f64 {
    let (ix, iy) = (x.floor(), y.floor());
    let (fx, fy) = (x - ix, y - iy);
    let fade = |f: f64| f * f * f * (f * (f * 6. - 15.) + 10.);
    let (ux, uy) = (fade(fx), fade(fy));
    let at = |i: f64, j: f64| {
        let [a, b] = slope((ix + i) as f32, (iy + j) as f32);
        a * (fx - i) + b * (fy - j)
    };
    let row = |j: f64| at(0., j) * (1. - ux) + at(1., j) * ux;
    (row(0.) * (1. - uy) + row(1.) * uy) * 1.6
}

/// Mixed over each surface by its distance along the axis of the camera.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Fog {
    pub color: V,
    pub by: Thickness,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Thickness {
    /// Nothing before the first distance, everything beyond the second.
    Between(f64, f64),
    /// By the square of the distance, of this density.
    Dense(f64),
}
impl Fog {
    pub fn over(&self, light: V, depth: f64) -> V {
        let share = match self.by {
            Thickness::Between(near, far) => {
                let t = ((depth - near) / (far - near)).clamp(0., 1.);
                t * t * (3. - 2. * t)
            }
            Thickness::Dense(density) => 1. - (-(density * depth).powi(2)).exp(),
        };
        light.lerp(self.color, share)
    }
}

/// How light becomes the colours of a screen.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Look {
    pub exposure: f64,
    pub tone: Tone,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Tone {
    /// As it is, whatever the exposure: so does the page.
    None,
    Linear,
    Reinhard,
    Aces,
    Neutral,
    Agx,
}
impl Tone {
    pub fn named(name: &str) -> Option<Self> {
        Some(match name {
            "none" => Self::None,
            "linear" => Self::Linear,
            "reinhard" => Self::Reinhard,
            "aces" => Self::Aces,
            "neutral" => Self::Neutral,
            "agx" => Self::Agx,
            _ => return None,
        })
    }
}
/// Rows of a matrix, against a colour.
fn rows(m: [[f64; 3]; 3], c: V) -> V {
    let row = |k: usize| V::from_array(m[k]).dot(c);
    V::new(row(0), row(1), row(2))
}
impl Look {
    /// Linear still, before the transfer of the screen, which stops at one.
    pub fn show(&self, light: V) -> V {
        let c = light * self.exposure;
        match self.tone {
            Tone::None => light,
            Tone::Linear => c,
            Tone::Reinhard => c / (V::ONE + c),
            Tone::Aces => aces(c),
            Tone::Neutral => neutral(c),
            Tone::Agx => agx(c),
        }
    }
}
/// Stephen Hill's fit of the reference rendering and output transforms, 1/0.6 brighter.
fn aces(c: V) -> V {
    let v = rows(
        [
            [0.59719, 0.35458, 0.04823],
            [0.07600, 0.90834, 0.01566],
            [0.02840, 0.13383, 0.83777],
        ],
        c / 0.6,
    );
    let a = v * (v + 0.0245786) - 0.000090537;
    let b = v * (0.983729 * v + 0.4329510) + 0.238081;
    rows(
        [
            [1.60475, -0.53108, -0.07367],
            [-0.10208, 1.10813, -0.00605],
            [-0.00327, -0.07276, 1.07602],
        ],
        a / b,
    )
}
/// The neutral curve of Khronos: what is under four fifths stays as it is.
fn neutral(c: V) -> V {
    const START: f64 = 0.8 - 0.04;
    let low = c.min_element();
    let c = c - if low < 0.08 {
        low - 6.25 * low * low
    } else {
        0.04
    };
    let peak = c.max_element();
    if peak < START {
        return c;
    }
    let left = 1. - START;
    let lower = 1. - left * left / (peak + left - START);
    let grey = 1. - 1. / (0.15 * (peak - lower) + 1.);
    (c * (lower / peak)).lerp(V::splat(lower), grey)
}
/// Troy Sobotka's AgX, by the polynomial of Benjamin Wrensch and the primaries of Rec. 2020.
fn agx(c: V) -> V {
    let wide = rows(
        [
            [0.6274, 0.3293, 0.0433],
            [0.0691, 0.9195, 0.0113],
            [0.0164, 0.0880, 0.8956],
        ],
        c,
    );
    let inset = rows(
        [
            [0.856627153315983, 0.0951212405381588, 0.0482516061458583],
            [0.137318972929847, 0.761241990602591, 0.101439036467562],
            [0.11189821299995, 0.0767994186031903, 0.811302368396859],
        ],
        wide,
    );
    const LEAST: f64 = -12.47393;
    const MOST: f64 = 4.026069;
    let x = inset.max(V::splat(1e-10));
    let x = (V::new(x.x.log2(), x.y.log2(), x.z.log2()) - LEAST) / (MOST - LEAST);
    let x = x.clamp(V::ZERO, V::ONE);
    let (x2, x4) = (x * x, x * x * x * x);
    let curve =
        15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x
            - 0.00232;
    let outset = rows(
        [
            [
                1.1271005818144368,
                -0.11060664309660323,
                -0.016493938717834573,
            ],
            [
                -0.1413297634984383,
                1.157823702216272,
                -0.016493938717834257,
            ],
            [
                -0.14132976349843826,
                -0.11060664309660294,
                1.2519364065950405,
            ],
        ],
        curve,
    );
    rows(
        [
            [1.6605, -0.5876, -0.0728],
            [-0.1246, 1.1329, -0.0083],
            [-0.0182, -0.1006, 1.1187],
        ],
        outset.max(V::ZERO).powf(2.2),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::Scene;
    use serde_json::{Value, json};

    /// Written by `web/examples/same-picture/generate.mjs`: what the page works out by itself of the same skies and tones.
    const PAGE: &str = include_str!("../tests/fixtures/air-reference.json");

    fn of(environment: Value) -> Air {
        let nodes = json!([{"id": "a", "primitive": {"kind": "sphere"}}]);
        let doc = json!({"version": "2", "environment": environment, "nodes": nodes});
        Scene::parse(&doc.to_string()).unwrap().air
    }
    fn triple(v: &Value) -> V {
        V::from_array([0, 1, 2].map(|k| v[k].as_f64().unwrap()))
    }
    fn near(a: V, b: V, about: &str) {
        let apart = (a - b).abs().max_element();
        assert!(apart <= 1e-7 * (1. + b.length()), "{about}: {a} for {b}");
    }

    #[test]
    fn the_skies_are_those_of_the_page() {
        let page: Value = serde_json::from_str(PAGE).unwrap();
        let skies = page["skies"].as_array().unwrap();
        assert!(skies.len() >= 5);
        let mut suns = 0;
        for told in skies {
            let sky = of(json!({"sky": told["sky"]})).sky;
            let about = told["sky"].to_string();
            for row in told["light"].as_array().unwrap() {
                let way = triple(&row[0]);
                near(sky.light(way), triple(&row[1]), &about);
                near(sky.even(way), triple(&row[2]), &about);
            }
            if let Some((toward, power)) = sky.sun() {
                near(toward, triple(&told["sun"]["toward"]), &about);
                near(power, triple(&told["sun"]["power"]), &about);
                suns += 1;
            } else {
                assert!(told["sun"].is_null(), "{about}");
            }
        }
        assert!(suns >= 3, "{suns} suns");
    }

    #[test]
    fn the_curves_of_tones_are_those_of_the_page() {
        let page: Value = serde_json::from_str(PAGE).unwrap();
        let tones = page["tones"].as_array().unwrap();
        assert_eq!(tones.len(), 6);
        for told in tones {
            let name = &told["toneMapping"];
            let look = of(json!({"toneMapping": name, "exposure": told["exposure"]})).look;
            for row in told["light"].as_array().unwrap() {
                near(
                    look.show(triple(&row[0])),
                    triple(&row[1]),
                    &name.to_string(),
                );
            }
        }
    }

    #[test]
    fn a_sun_as_a_lamp_gives_what_its_disc_gives() {
        // The disc, summed over the ways within it, against the lamp in its place.
        let sky = of(json!({"sky": {"mode": "procedural", "sunDirection": [0, 1, 0]}})).sky;
        let (toward, power) = sky.sun().unwrap();
        assert!((toward - V::Y).length() < 1e-12);
        let (mut sum, steps, widest) = (V::ZERO, 4000, 0.0125_f64);
        for i in 0..steps {
            let slant = widest * (f64::from(i) + 0.5) / f64::from(steps);
            let way = V::new(slant.sin(), slant.cos(), 0.);
            let ring = 2. * PI * slant.sin() * slant.cos() * widest / f64::from(steps);
            sum += (sky.light(way) - sky.even(way)) * ring;
        }
        assert!(
            (sum - power).abs().max_element() < 2e-3 * power.max_element(),
            "{sum} for {power}"
        );
        assert!(of(json!({"sky": {"mode": "gradient"}})).sky.sun().is_none());
    }
}
