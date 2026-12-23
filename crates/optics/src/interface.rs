//! How a surface sends light back: the law of `docs/render-contract.md`, the
//! one the Three scene draws with. A rough interface (GGX facets, Smith's
//! shadowing, Schlick's Fresnel) over a body that scatters what the interface
//! lets through (Lambert). What the facets send to one another comes out in
//! the end, so a white metal loses nothing. The two are mixed as glTF does,
//! which is right head-on and gives too much light at a slant (see the tests).
use crate::around::Around;
use crate::facets::SMOOTHEST;
use crate::scene::{Layers, Surface};
use glam::DVec3 as V;
use std::array;
use std::f64::consts::PI;
use std::sync::LazyLock;

/// Steps of the table below, for the roughness and for the cosine. Three keeps one of the same size and reads it alike.
const STEPS: usize = 16;
/// Of the light that falls along the view on facets that reflect it all: the
/// part that one bounce does not send back out, and the part of the rest that
/// Schlick's grazing term weighs. A sum over the facets, each by how many
/// there are of it.
fn bounced(roughness: f64, cos: f64) -> [f64; 2] {
    let (a2, view) = (roughness.powi(4), V::new((1. - cos * cos).sqrt(), 0., cos));
    let (across, around) = (96, 32);
    let (mut whole, mut grazing) = (0., 0.);
    for i in 0..across {
        let u = (f64::from(i) + 0.5) / f64::from(across);
        let c = ((1. - u) / (1. + (a2 - 1.) * u)).sqrt();
        let s = (1. - c * c).sqrt();
        for j in 0..around {
            // Half a turn: the other half is the same.
            let turn = PI * (f64::from(j) + 0.5) / f64::from(around);
            let vh = s * turn.cos() * view.x + c * view.z;
            let nl = 2. * vh * c - cos;
            if nl <= 0. || vh <= 0. {
                continue;
            }
            let reach = |a: f64, b: f64| a * (a2 + (1. - a2) * b * b).sqrt();
            let one = 2. * nl * vh / c / (reach(nl, cos) + reach(cos, nl));
            whole += one;
            grazing += one * (1. - vh).powi(5);
        }
    }
    let count = f64::from(across * around);
    [1. - whole / count, grazing / count]
}
/// The same between the steps of a table that is worked out once.
fn albedo(roughness: f64, cos: f64) -> (f64, f64) {
    static TABLE: LazyLock<[[[f64; 2]; STEPS]; STEPS]> = LazyLock::new(|| {
        let at = |k: usize| (k as f64 + 0.5) / STEPS as f64;
        array::from_fn(|i| array::from_fn(|k| bounced(at(i).max(SMOOTHEST), at(k))))
    });
    let place = |v: f64| {
        let v = (v * STEPS as f64 - 0.5).clamp(0., (STEPS - 1) as f64);
        let k = (v as usize).min(STEPS - 2);
        (k, v - k as f64)
    };
    let ((i, s), (k, t)) = (place(roughness), place(cos));
    let row = |i: usize, c: usize| TABLE[i][k][c] * (1. - t) + TABLE[i][k + 1][c] * t;
    let of = |c: usize| row(i, c) * (1. - s) + row(i + 1, c) * s;
    (of(0), of(1))
}
fn schlick(f0: V, cos: f64) -> V {
    f0 + (V::ONE - f0) * (1. - cos.clamp(0., 1.)).powi(5)
}

/// The facets of an interface of that roughness, squared: what they send from `light` to `view`, for a reflectance of one.
fn lobe(a2: f64, nl: f64, nv: f64, nh: f64) -> f64 {
    let facets = a2 / (PI * (nh * nh * (a2 - 1.) + 1.).powi(2));
    let reach = |a: f64, b: f64| a * (a2 + (1. - a2) * b * b).sqrt();
    facets * 0.5 / (reach(nl, nv) + reach(nv, nl)).max(1e-6)
}

/// A clear varnish over a surface: a second interface, of index 1.5, that the first one is seen through.
pub(crate) struct Coat {
    share: f64,
    roughness: f64,
    a2: f64,
    normal: V,
    view: V,
    seen: f64,
    /// What it leaves of all that is under it.
    pub keeps: f64,
}
impl Coat {
    const HEAD_ON: f64 = 0.04;
    fn fresnel(cos: f64) -> f64 {
        Self::HEAD_ON + (1. - Self::HEAD_ON) * (1. - cos.clamp(0., 1.)).powi(5)
    }
    /// It has no relief of its own: `normal` is that of the surface before any.
    pub fn new((share, roughness): (f64, f64), normal: V, view: V, bend: f64) -> Self {
        let seen = normal.dot(view).clamp(0., 1.);
        let roughness = (roughness.max(SMOOTHEST) + bend).min(1.);
        Self {
            share,
            roughness,
            a2: roughness.powi(4),
            normal,
            view,
            seen,
            keeps: 1. - share * Self::fresnel(seen),
        }
    }
    /// What it sends of the light that comes from `light`, its slant included.
    pub fn reflect(&self, light: V) -> f64 {
        let half = (light + self.view).normalize_or_zero();
        let nl = self.normal.dot(light).clamp(0., 1.);
        let nh = self.normal.dot(half).clamp(0., 1.);
        Self::fresnel(self.view.dot(half)) * lobe(self.a2, nl, self.seen, nh) * nl * self.share
    }
    /// What it sends of the light of the sky.
    pub fn around(&self, sky: &Around) -> V {
        let (lost, grazing) = albedo(self.roughness, self.seen);
        let share = Self::HEAD_ON * (1. - lost - grazing) + grazing;
        sky.light(
            mirrored(self.normal, self.view, self.roughness),
            self.roughness,
        ) * (share * self.share)
    }
}
/// The way that a rough surface gathers light from, to send it to `view`: between its mirror's and its own.
fn mirrored(normal: V, view: V, roughness: f64) -> V {
    let mirror = normal * (2. * normal.dot(view)) - view;
    mirror.lerp(normal, roughness.powi(4)).normalize_or(normal)
}

/// The fibres of a cloth, that catch the light at a slant (Estevez and Kulla, 2017; Neubelt and Pettineo, 2013).
struct Sheen {
    color: V,
    roughness: f64,
    /// Of even light, what the fibres send back at the slant of the view.
    seen: f64,
}
impl Sheen {
    /// Of light that comes from all around, or goes there, what the fibres take at a slant: the fit of Three.js.
    fn albedo(roughness: f64, cos: f64) -> f64 {
        let (r, inverse) = (roughness, 1. / (roughness + 0.1));
        let a = -1.9362 + 1.0678 * r + 0.4573 * r * r - 0.8469 * inverse;
        let b = -0.6014 + 0.5538 * r - 0.467 * r * r - 0.1255 * inverse;
        (a * cos + b).exp().clamp(0., 1.)
    }
    fn reflect(&self, nl: f64, nv: f64, nh: f64) -> V {
        let power = (self.roughness * self.roughness).recip();
        let sine2 = (1. - nh * nh).max(0.0078125);
        let fibres = (2. + power) * sine2.powf(power * 0.5) / (2. * PI);
        let open = (0.25 / (nl + nv - nl * nv).max(1e-300)).clamp(0., 1.);
        self.color * (fibres * open)
    }
}

/// A surface seen from one side, ready for each of its lights.
pub(crate) struct Interface {
    /// Colour of the body, over pi. Nothing on a metal.
    body: V,
    /// Reflectance head-on: of the interface alone, and with the metal's.
    clear: V,
    tinted: V,
    /// The light that bounces between facets comes out too, coloured by them.
    again: V,
    /// What even light from all around leaves to the body.
    pub ambient: V,
    /// Of light from all around: what one bounce does not send back out, and what the grazing term weighs of the rest.
    lost: f64,
    grazing: f64,
    /// The reflectance of a metal of this colour, how much of one it is, and how much of its shine a ray does not follow.
    base: V,
    metal: f64,
    shine: f64,
    roughness: f64,
    alpha: f64,
    sheen: Option<Sheen>,
    normal: V,
    view: V,
    seen: f64,
}
impl Interface {
    /// What goes through a clear body is not scattered by it. Seen from
    /// `inside` one, its interface has no lamp to show.
    #[cfg(test)]
    pub fn new(m: &Surface, normal: V, view: V, inside: bool) -> Self {
        Self::seen(m, &Layers::default(), normal, view, inside, 0.)
    }
    /// `bend` is what the surface turns by within a pixel: its highlights are as wide as that at least.
    pub fn seen(m: &Surface, layers: &Layers, normal: V, view: V, inside: bool, bend: f64) -> Self {
        let roughness = (m.roughness.max(SMOOTHEST) + bend).min(1.);
        let seen = normal.dot(view).clamp(0., 1.);
        let clear = V::splat(((m.ior - 1.) / (m.ior + 1.)).powi(2));
        let tinted = clear.lerp(m.color, m.metal);
        let body = m.color * ((1. - m.metal) * (1. - m.transmit) / PI);
        let (lost, grazing) = albedo(roughness, seen);
        let kept = 1. - lost;
        let once = clear * (kept - grazing) + V::splat(grazing);
        let mean = clear + (V::ONE - clear) / 21.;
        let more = once * mean / (V::ONE - lost * mean) * lost;
        let mut ambient = body * (V::ONE - once - more);
        let sheen = layers.sheen.map(|(color, roughness)| Sheen {
            color,
            roughness: roughness.max(1e-4),
            seen: Sheen::albedo(roughness.max(1e-4), seen),
        });
        if let Some(s) = &sheen {
            ambient *= 1. - s.color.max_element() * s.seen;
            ambient += s.color * (s.seen / PI);
        }
        Self {
            body,
            clear,
            tinted,
            again: if inside {
                V::ZERO
            } else {
                V::ONE + tinted * (lost / kept)
            },
            ambient,
            lost,
            grazing,
            base: m.color,
            metal: m.metal,
            shine: if inside { 0. } else { 1. - m.transmit },
            roughness,
            // Punctual lights would have no highlight on a perfect mirror.
            alpha: roughness * roughness,
            sheen,
            normal,
            view,
            seen,
        }
    }
    /// What one bounce sends back of light from all around, and all those that follow it.
    fn sent(&self, f0: V) -> (V, V) {
        let once = f0 * (1. - self.lost - self.grazing) + V::splat(self.grazing);
        let mean = f0 + (V::ONE - f0) / 21.;
        (once, once * mean / (V::ONE - self.lost * mean) * self.lost)
    }
    /// Radiance sent to the viewer of the light of the sky.
    pub fn around(&self, sky: &Around) -> V {
        let even = sky.even(self.normal);
        let shine = sky.light(
            mirrored(self.normal, self.view, self.roughness),
            self.roughness,
        );
        let ((once, more), (metal, again)) = (self.sent(self.clear), self.sent(self.base));
        let mut light = (shine * once.lerp(metal, self.metal)
            + even * more.lerp(again, self.metal))
            * self.shine
            + even * self.body * PI * (V::ONE - once - more);
        if let Some(s) = &self.sheen {
            light *= 1. - s.color.max_element() * s.seen;
            light += even * s.color * s.seen;
        }
        light
    }
    /// Radiance sent to the viewer for each unit that falls from `light`.
    pub fn reflect(&self, light: V) -> V {
        let half = (light + self.view).normalize_or_zero();
        let (nl, nh) = (
            self.normal.dot(light).clamp(0., 1.),
            self.normal.dot(half).clamp(0., 1.),
        );
        let vh = self.view.dot(half);
        let facets = lobe(self.alpha * self.alpha, nl, self.seen, nh);
        let under = schlick(self.tinted, vh) * self.again * facets
            + self.body * (V::ONE - schlick(self.clear, vh));
        let Some(s) = &self.sheen else {
            return under;
        };
        // What the fibres take, by the slant of the light or of the view, the worse of the two.
        let taken = s.color.max_element() * s.seen.max(Sheen::albedo(s.roughness, nl));
        under * (1. - taken) + s.reflect(nl, self.seen, nh)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn surface(roughness: f64, metal: f64, color: f64, ior: f64) -> Surface {
        Surface {
            color: V::splat(color),
            emission: V::ZERO,
            metal,
            roughness,
            transmit: 0.,
            ior,
            absorption: V::ZERO,
            two_sided: false,
            opacity: 1.,
            textured: false,
            triplanar: false,
            vertex_colors: false,
            skin: None,
        }
    }
    /// Light from every direction of the hemisphere, by the midpoint rule.
    fn around(steps: usize, mut of: impl FnMut(V, f64)) {
        for i in 0..steps {
            let cos = (i as f64 + 0.5) / steps as f64;
            let sin = (1. - cos * cos).sqrt();
            for j in 0..steps {
                let turn = 2. * PI * (j as f64 + 0.5) / steps as f64;
                of(
                    V::new(sin * turn.cos(), cos, sin * turn.sin()),
                    2. * PI * cos / (steps * steps) as f64,
                );
            }
        }
    }
    fn seen_at(cos: f64) -> V {
        V::new((1. - cos * cos).sqrt(), cos, 0.)
    }

    #[test]
    fn a_white_metal_sends_back_all_the_light_it_is_given() {
        // A furnace: the same light from all around. Whatever its roughness, a surface that absorbs
        // nothing disappears in it. This holds only if the lobe, what it loses and its correction agree;
        // the roughest seen head-on is beyond the last step of the table, and lacks two hundredths.
        for roughness in [0.3, 0.45, 0.6, 0.8, 0.95] {
            for cos in [0.25, 0.5, 0.75, 1.] {
                let (m, view) = (surface(roughness, 1., 1., 1.5), seen_at(cos));
                let interface = Interface::new(&m, V::Y, view, false);
                let mut sum = 0.;
                around(400, |light, weight| {
                    sum += interface.reflect(light).x * weight
                });
                assert!(
                    (sum - 1.).abs() < if roughness > 0.9 { 0.02 } else { 0.012 },
                    "roughness {roughness}, cosine {cos}: {sum}"
                );
            }
        }
    }

    #[test]
    fn a_white_body_under_an_interface_gives_back_what_it_gets_but_at_a_slant() {
        for roughness in [0.1, 0.3, 0.65, 0.95] {
            for cos in [0.1, 0.25, 0.4, 0.6, 1.] {
                let (m, view) = (surface(roughness, 0., 1., 1.5), seen_at(cos));
                let interface = Interface::new(&m, V::Y, view, false);
                let mut sum = 0.;
                around(300, |light, weight| {
                    sum += interface.reflect(light).x * weight
                });
                // The mix of glTF weighs the body by the angle to the half vector: at 84 degrees a
                // glossy white gives back a quarter more than it gets. Within 53 degrees, 1 % at most.
                let most = if cos < 0.6 { 1.28 } else { 1.01 };
                assert!(
                    sum > 0.96 && sum < most,
                    "roughness {roughness}, cosine {cos}: {sum}"
                );
                // What even light leaves to the body: what the interface keeps is missing, more so at a slant.
                let even = interface.ambient.x * PI;
                let least = if cos < 0.6 { 0.4 } else { 0.94 };
                assert!(
                    even < 0.99 && even > least,
                    "roughness {roughness}, cosine {cos}: {even}"
                );
            }
        }
    }

    #[test]
    fn the_table_is_the_integrals_it_stands_for() {
        // One bounce on facets that reflect everything, integrated over the light; the grazing part apart.
        for roughness in [0.25, 0.4, 0.55, 0.7, 0.85, 0.96] {
            for cos in [0.15, 0.35, 0.6, 0.9] {
                let view = seen_at(cos);
                let mut m = Interface::new(&surface(roughness, 1., 1., 1.5), V::Y, view, false);
                (m.again, m.clear, m.body) = (V::ONE, V::ZERO, V::ZERO);
                let (mut whole, mut grazing) = (0., 0.);
                around(500, |light, weight| {
                    let one = m.reflect(light).x * weight;
                    let vh = view.dot((light + view).normalize());
                    whole += one;
                    grazing += one * (1. - vh).powi(5);
                });
                let (lost, fit) = albedo(roughness, cos);
                assert!(
                    (1. - lost - whole).abs() < 0.008 && (fit - grazing).abs() < 0.008,
                    "roughness {roughness}, cosine {cos}: {} for {whole}, {fit} for {grazing}",
                    1. - lost
                );
            }
        }
    }

    #[test]
    fn the_shader_of_a_page_reads_the_same_table() {
        let source = include_str!("../../../web/src/optics-shader.js");
        let (_, rows) = source.split_once("= vec2[256](").expect("a table");
        let (rows, _) = rows.split_once(");").expect("its end");
        let told: Vec<f64> = rows
            .split(['(', ')', ','])
            .filter_map(|text| text.trim().parse().ok())
            .collect();
        assert_eq!(told.len(), 2 * STEPS * STEPS);
        for (k, pair) in told.as_chunks::<2>().0.iter().enumerate() {
            let at = |k: usize| (k as f64 + 0.5) / STEPS as f64;
            let made = bounced(at(k / STEPS).max(SMOOTHEST), at(k % STEPS));
            for c in 0..2 {
                assert!(
                    (pair[c] - made[c]).abs() < 1e-7,
                    "{k}: {pair:?} for {made:?}"
                );
            }
        }
    }

    #[test]
    fn the_highlight_is_where_the_mirror_would_send_it() {
        // Worked out by hand at the peak, where the half vector is the normal: D = 1/(pi a2) and
        // V = 1/(4 cos sqrt(a2 + (1 - a2) cos2)), with F at the angle of view.
        let (roughness, cos) = (0.4f64, 0.8f64);
        let m = surface(roughness, 1., 0.9, 1.5);
        let view = seen_at(cos);
        let interface = Interface::new(&m, V::Y, view, false);
        let mirror = V::new(-view.x, view.y, view.z);
        let a2 = roughness.powi(4);
        let fresnel = 0.9 + 0.1 * (1. - cos).powi(5);
        let expected = fresnel * interface.again.x
            / (PI * a2 * 4. * cos * (a2 + (1. - a2) * cos * cos).sqrt());
        let peak = interface.reflect(mirror).x;
        assert!(
            (peak / expected - 1.).abs() < 1e-12,
            "{peak} for {expected}"
        );
        for tilt in [-0.2, -0.05, 0.05, 0.2] {
            let turned = glam::DQuat::from_rotation_z(tilt) * mirror;
            assert!(interface.reflect(turned).x < peak);
        }
    }
}
