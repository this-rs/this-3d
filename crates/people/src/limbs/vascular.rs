//! Superficial venous drainage in the material frame. A field in the
//! undeformed skin chart survives both retargeting and UV seam splits.
//! The skeleton supplies the web spaces, wrist and elbow. The seed picks
//! the confluences, branches and tortuosity independently for each arm.
use super::{Hand, lisse};
use crate::genes::{Dice, Genes};
use glam::{Vec2, Vec3};

struct Reach {
    origin: Vec2,
    along: Vec2,
    inv: f32,
    start: f32,
    gain: f32,
    radius2: f32,
    low: f32,
    high: f32,
}

#[derive(Default)]
pub(super) struct Bed(Vec<Reach>);

impl Bed {
    // Smooth interpolating curves with shared endpoints. The width is an
    // optical support in metres, including the overlying tissue.
    pub(super) fn vein(&mut self, knots: &[(Vec2, f32)], width: f32) {
        for i in 1..knots.len() {
            let (a, u) = knots[i - 1];
            let (b, v) = knots[i];
            let m = (b - knots[i.saturating_sub(2)].0) * 0.5;
            let n = (knots[(i + 1).min(knots.len() - 1)].0 - a) * 0.5;
            let mut last = a;
            for step in 1..=4 {
                let t = step as f32 * 0.25;
                let end = a.lerp(b, t * t * (3. - 2. * t)) + t * (1. - t) * ((1. - t) * m - t * n);
                let d = end - last;
                let start = u + (v - u) * (t - 0.25);
                let radius = width * (0.78 + 0.35 * start);
                self.0.push(Reach {
                    origin: last,
                    along: d,
                    inv: 1. / d.length_squared().max(1e-12),
                    start,
                    gain: (v - u) * 0.25,
                    radius2: radius * radius,
                    low: last.x.min(end.x) - radius * 2.7,
                    high: last.x.max(end.x) + radius * 2.7,
                });
                last = end;
            }
        }
    }

    pub(super) fn at(&self, p: Vec2) -> f32 {
        let mut value = 0f32;
        for r in &self.0 {
            if p.x < r.low || p.x > r.high {
                continue;
            }
            let delta = p - r.origin;
            let t = (delta.dot(r.along) * r.inv).clamp(0., 1.);
            let d2 = (delta - r.along * t).length_squared() / r.radius2;
            if d2 < 7.3 {
                value = value.max((r.start + t * r.gain) * (-d2).exp());
            }
        }
        value
    }
}

pub(super) struct Drainage {
    dorsal: Bed,
    inner: Bed,
    to_elbow: Vec3,
    across: Vec3,
    length: f32,
    opacity: f32,
    pub(super) outlets: [Vec2; 2],
}

impl Drainage {
    pub(super) fn new(h: &Hand, elbow: Vec3, g: &Genes, side: usize) -> Self {
        let mut dice = Dice(g.seed ^ [0x9b25_f2c4_03e7_6641, 0x68a1_30c7_d69f_1435][side]);
        let mut dorsal = Bed::default();
        let mut inner = Bed::default();
        let to_elbow = (elbow - h.wrist).normalize();
        let length = h.wrist.distance(elbow);
        let across = (h.first - to_elbow * h.first.dot(to_elbow)).normalize();
        let project = |p: Vec3| Vec2::new((p - h.wrist).dot(h.along), (p - h.wrist).dot(h.first));
        let joints = h.fingers[1..]
            .iter()
            .map(|f| project(f.at[0]))
            .collect::<Vec<_>>();
        let spread = (joints[0].y - joints[3].y).abs();
        let wrist = spread * dice.within(0.20, 0.31);
        let branch = dice.within(0.42, 0.66) * h.long;
        let y = spread * dice.within(-0.085, 0.085);
        let radial = (
            Vec2::new(branch, spread * dice.within(0.16, 0.33) + y),
            0.77,
        );
        let ulnar = (
            Vec2::new(
                branch * dice.within(0.78, 1.10),
                -spread * dice.within(0.17, 0.34) + y,
            ),
            0.68,
        );
        let central = if dice.one() < 0.5 { radial } else { ulnar };
        let age = lisse(20., 81., g.age);
        let radius = dice.within(0.00155, 0.00225) * (1. + age * 0.14);
        // Three stems between extensor tendons. A short anastomosis
        // links the two collectors without tracing a cellular pattern.
        for (pair, collector) in joints.windows(2).zip([radial, central, ulnar]) {
            let web = pair[0].lerp(pair[1], dice.within(0.43, 0.57));
            let join = web.lerp(collector.0, 0.48) + Vec2::Y * dice.both() * 0.0032;
            dorsal.vein(
                &[
                    (web + Vec2::X * 0.008, 0.),
                    (web, 0.28),
                    (join, dice.within(0.46, 0.68)),
                    collector,
                ],
                radius * 0.81,
            );
        }
        let bridge = radial.0.lerp(ulnar.0, 0.5) + Vec2::X * dice.both() * 0.009;
        dorsal.vein(&[radial, (bridge, 0.33), ulnar], radius * 0.79);
        let mut outlets = [Vec2::ZERO; 2];
        for (k, (collector, sign)) in [(radial, 1.), (ulnar, -1.)].into_iter().enumerate() {
            let wrist_at = Vec2::new(0., sign * wrist + dice.both() * 0.003);
            let start = collector.0.lerp(wrist_at, 0.5) + Vec2::Y * dice.both() * 0.0037;
            let root = Vec2::new(
                -length * dice.within(0.28, 0.39),
                sign * dice.within(0.017, 0.026),
            );
            let outlet = Vec2::new(
                -length * dice.within(0.77, 0.89),
                sign * dice.within(0.022, 0.031),
            );
            outlets[k] = outlet;
            dorsal.vein(
                &[
                    collector,
                    (start, 0.69),
                    (wrist_at, 0.75),
                    (root, 0.58),
                    (
                        root.lerp(outlet, 0.55) + Vec2::Y * dice.both() * 0.006,
                        0.31,
                    ),
                    (outlet, 0.),
                ],
                radius * 1.22,
            );
        }
        // The median antebrachial branch may join either collector at
        // the elbow. Do not copy the dorsal arch onto the palmar surface.
        let join = usize::from(dice.one() > 0.45);
        let bend = Vec2::new(-length * dice.within(0.59, 0.71), dice.both() * 0.009);
        inner.vein(
            &[
                (Vec2::new(0.008, dice.both() * 0.013), 0.),
                (Vec2::new(-length * 0.13, dice.both() * 0.009), 0.37),
                (Vec2::new(-length * 0.32, dice.both() * 0.011), 0.44),
                (bend, 0.53),
                (outlets[join], 0.42),
                (outlets[join] - Vec2::X * 0.047, 0.),
            ],
            radius * 1.24,
        );
        if dice.one() < 0.71 {
            inner.vein(
                &[
                    (bend, 0.53),
                    (outlets[1 - join], 0.33),
                    (outlets[1 - join] - Vec2::X * 0.044, 0.),
                ],
                radius * 1.16,
            );
        }
        let opacity =
            (0.73 + 0.2 * age + 0.08 * g.build.muscle - 0.14 * g.build.weight).clamp(0.27, 1.05);
        Self {
            dorsal,
            inner,
            to_elbow,
            across,
            length,
            opacity,
            outlets,
        }
    }

    pub(super) fn sample(&self, h: &Hand, p: Vec3, n: Vec3, flesh: f32) -> f32 {
        let d = p - h.wrist;
        let t = d.dot(self.to_elbow);
        if t > self.length + 0.06 || t < -h.long * 1.5 || d.length_squared() > 0.45 * 0.45 {
            return 0.;
        }
        let uv = Vec2::new(d.dot(h.along), d.dot(h.first))
            .lerp(Vec2::new(-t, d.dot(self.across)), lisse(-0.023, 0.023, t));
        let front = n.dot(h.back);
        let signal = if front > 0. {
            self.dorsal.at(uv) * lisse(0., 0.58, front)
        } else {
            self.inner.at(uv) * lisse(0., 0.63, -front)
        };
        (signal * self.opacity * (1. - 0.28 * flesh)).clamp(0., 1.)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frame::{Frame, joint};

    #[test]
    fn drainage_stays_on_its_side_and_attenuates_with_cover() {
        for side in 0..2 {
            let h = Hand::of(["l_", "r_"][side]);
            let elbow = Frame::shipped().joints[joint(["l_lowarm", "r_lowarm"][side])];
            let g = Genes::drawn(411, -0.5, 46., 0.3);
            let make = |s| Drainage::new(&h, elbow, &g, s);
            let chart = |net: Drainage| {
                (-32..32)
                    .flat_map(|i| (1..18).map(move |j| (i, j)))
                    .map(|(i, j)| {
                        let p =
                            h.wrist + h.first * (i as f32 * 0.001) + h.along * (j as f32 * 0.005);
                        let value = net.sample(&h, p, h.back, 0.);
                        assert!(net.sample(&h, p, h.back, 1.) <= value);
                        assert!(net.sample(&h, p, -h.back, 0.) < 0.08);
                        value
                    })
                    .collect::<Vec<_>>()
            };
            let a = chart(make(side));
            assert_eq!(a, chart(make(side)));
            assert!(a.iter().copied().fold(0., f32::max) > 0.26);
            assert_ne!(a, chart(make(1 - side)));
            assert_ne!(
                a,
                chart(Drainage::new(
                    &h,
                    elbow,
                    &Genes::drawn(412, -0.5, 46., 0.3),
                    side
                ))
            );
        }
    }
}
