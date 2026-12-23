//! How a surface sends light back: the law of `docs/render-contract.md`, the
//! one the Three scene draws with. A rough interface (GGX facets, Smith's
//! shadowing, Schlick's Fresnel) over a body that scatters what the interface
//! lets through (Lambert). What the facets send to one another comes out in
//! the end, so a white metal loses nothing. The two are mixed as glTF does,
//! which is right head-on and gives too much light at a slant (see the tests).
use crate::facets::SMOOTHEST;
use crate::scene::Surface;
use glam::{DVec3 as V, DVec4};
use std::f64::consts::PI;

/// Domain of the two fits below: Three's own table stops there.
const EDGE: f64 = 1. / 32.;
/// Rows: powers of alpha; columns: powers of `t = cos / (cos + alpha)`.
const LOST: [[f64; 5]; 4] = [
    [0.141, -1.115, 4.956, -7.35, 3.371],
    [-0.522, 3.264, -8.05, 7.491, -1.938],
    [0.574, 3.426, -17.423, 41.38, -30.488],
    [-0.153, -3.044, 15.235, -32.954, 23.325],
];
/// Rows: powers of the roughness; columns: powers of `t`.
const GRAZING: [[f64; 4]; 4] = [
    [1.362, -1.817, 2.692, -1.253],
    [-4.646, 10.848, -12.748, 6.866],
    [5.617, -14.757, 2.923, 6.942],
    [-2.303, 5.81, 4.956, -2.208],
];

/// Of the light that falls along the view on facets that reflect it all: the
/// part that one bounce does not send back out, and the part of the rest that
/// Schlick's grazing term weighs. Fits of the integrals, to 0.004 and 0.005.
fn albedo(roughness: f64, cos: f64) -> (f64, f64) {
    let (r, cos) = (roughness.clamp(SMOOTHEST, 1. - EDGE), cos.clamp(EDGE, 1.));
    let alpha = r * r;
    let t = cos / (cos + alpha);
    let powers = |x: f64| DVec4::new(1., x, x * x, x * x * x);
    let (a, b, t3) = (powers(alpha), powers(r), powers(t));
    let row = |w: DVec4, k: usize, m: &dyn Fn(usize, usize) -> f64| {
        w.x * m(0, k) + w.y * m(1, k) + w.z * m(2, k) + w.w * m(3, k)
    };
    let (mut lost, mut grazing) = (row(a, 4, &|i, k| LOST[i][k]) * t3.w * t, 0.);
    for k in 0..4 {
        lost += row(a, k, &|i, k| LOST[i][k]) * t3[k];
        grazing += row(b, k, &|i, k| GRAZING[i][k]) * t3[k];
    }
    (lost.clamp(0., 0.9), (grazing * (1. - cos).powi(5)).max(0.))
}
fn schlick(f0: V, cos: f64) -> V {
    f0 + (V::ONE - f0) * (1. - cos.clamp(0., 1.)).powi(5)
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
    alpha: f64,
    normal: V,
    view: V,
    seen: f64,
}
impl Interface {
    /// What goes through a clear body is not scattered by it. Seen from
    /// `inside` one, its interface has no lamp to show.
    pub fn new(m: &Surface, normal: V, view: V, inside: bool) -> Self {
        let seen = normal.dot(view).clamp(0., 1.);
        let clear = V::splat(((m.ior - 1.) / (m.ior + 1.)).powi(2));
        let tinted = clear.lerp(m.color, m.metal);
        let body = m.color * ((1. - m.metal) * (1. - m.transmit) / PI);
        let (lost, grazing) = albedo(m.roughness, seen);
        let kept = 1. - lost;
        let once = clear * (kept - grazing) + V::splat(grazing);
        let mean = clear + (V::ONE - clear) / 21.;
        let more = once * mean / (V::ONE - lost * mean) * lost;
        Self {
            body,
            clear,
            tinted,
            again: if inside {
                V::ZERO
            } else {
                V::ONE + tinted * (lost / kept)
            },
            ambient: body * (V::ONE - once - more),
            // Punctual lights would have no highlight on a perfect mirror.
            alpha: m.roughness.clamp(SMOOTHEST, 1.).powi(2),
            normal,
            view,
            seen,
        }
    }
    /// Radiance sent to the viewer for each unit that falls from `light`.
    pub fn reflect(&self, light: V) -> V {
        let half = (light + self.view).normalize_or_zero();
        let (nl, nh) = (
            self.normal.dot(light).clamp(0., 1.),
            self.normal.dot(half).clamp(0., 1.),
        );
        let vh = self.view.dot(half);
        let a2 = self.alpha * self.alpha;
        let facets = a2 / (PI * (nh * nh * (a2 - 1.) + 1.).powi(2));
        let reach = |a: f64, b: f64| a * (a2 + (1. - a2) * b * b).sqrt();
        let open = 0.5 / (reach(nl, self.seen) + reach(self.seen, nl)).max(1e-6);
        schlick(self.tinted, vh) * self.again * (facets * open)
            + self.body * (V::ONE - schlick(self.clear, vh))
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
        // nothing disappears in it. This holds only if the lobe, what it loses and its correction agree.
        for roughness in [0.3, 0.45, 0.6, 0.8, 0.95] {
            for cos in [0.25, 0.5, 0.75, 1.] {
                let (m, view) = (surface(roughness, 1., 1., 1.5), seen_at(cos));
                let interface = Interface::new(&m, V::Y, view, false);
                let mut sum = 0.;
                around(400, |light, weight| {
                    sum += interface.reflect(light).x * weight
                });
                assert!(
                    (sum - 1.).abs() < 0.012,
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
                let least = if cos < 0.6 { 0.4 } else { 0.95 };
                assert!(
                    even < 0.99 && even > least,
                    "roughness {roughness}, cosine {cos}: {even}"
                );
            }
        }
    }

    #[test]
    fn the_fits_are_the_integrals_they_stand_for() {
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
