//! Surface venous collectors, in millimetres. Bones define the longitudinal
//! coordinate, transverse sections wrap around them. Side, region and seed
//! select the connections. The same knots feed a trunk and its tributaries.
//! The field describes visible vessels, not intravascular pressure or flow.
use super::vascular::Bed;
use crate::frame::{Frame, joint};
use crate::genes::{Dice, Genes, lisse};
use glam::{Vec2, Vec3};

struct Growth {
    d: Dice,
    bend: f32,
    scale: f32,
}

impl Growth {
    fn new(g: &Genes, side: usize, region: u64) -> Self {
        let d = Dice(g.seed ^ [0xb989_3205_d3be_25ff, 0x346b_90ec_5648_0ad1][side] ^ region);
        let bend = 0.76 + 0.46 * lisse(20., 86., g.age) + 0.09 * g.build.muscle;
        let scale = (1.74 / g.build.height).clamp(0.82, 1.18) * (1. + 0.08 * g.build.weight);
        Self { d, bend, scale }
    }

    // Grow along a drainage corridor. Re-use actual points on the trunk for
    // confluences. The branch order and the side of entry vary independently.
    fn grow(&mut self, bed: &mut Bed, corridor: &[[f32; 3]], radius: f32, buds: usize) {
        let mut points = Vec::new();
        let width = radius * self.scale * self.d.within(0.91, 1.12);
        for pair in corridor.windows(2) {
            let [[ax, ay, a], [bx, by, b]] = [pair[0], pair[1]];
            let p = Vec2::new(ax, ay);
            let dir = Vec2::new(bx, by) - p;
            let unit = dir.normalize_or_zero().perp();
            let n = (dir.length() / self.d.within(26., 44.)).ceil().max(1.) as usize;
            for k in 0..n {
                let t = k as f32 / n as f32;
                let drift = if k == 0 {
                    0.
                } else {
                    self.d.both() * width * 1.35 * self.bend
                };
                points.push((p + dir * t + unit * drift, a + (b - a) * t));
            }
        }
        let [x, y, a] = *corridor.last().unwrap();
        points.push((Vec2::new(x, y), a));
        bed.vein(&points, width);
        if buds == 0 || points.len() < 4 {
            return;
        }
        let count = (self.d.within(0.55, 1.45) * buds as f32).round() as usize;
        let mut previous = 0;
        for i in 0..count {
            let at = 1
                + (((i as f32 + self.d.within(0.17, 0.83)) / count as f32)
                    * (points.len() - 2) as f32) as usize;
            if at == previous {
                continue;
            }
            previous = at;
            let (node, power) = points[at];
            let u = (points[at + 1].0 - points[at - 1].0).normalize_or_zero();
            let v = if self.d.one() < 0.5 {
                u.perp()
            } else {
                -u.perp()
            };
            let length = width * self.d.within(7., 15.);
            let root =
                node + length * (v * self.d.within(0.46, 0.91) - u * self.d.within(0.32, 1.14));
            let mid = root.lerp(node, 0.64) + v * width * self.d.both();
            let branch = self.d.within(0.32, 0.56) * power;
            bed.vein(
                &[(root, 0.), (mid, branch), (node, 0.8 * power)],
                width * 0.68,
            );
        }
    }
}

fn opacity(g: &Genes) -> f32 {
    (0.81 + 0.17 * lisse(20., 83., g.age) + 0.09 * g.build.muscle - 0.18 * g.build.weight)
        .clamp(0.30, 1.18)
}

// One continuous angular chart through chin, jugular, temporal and
// supraclavicular regions. Both head materials and the body query it in
// the same fitted head frame, even where the two meshes overlap.
pub(crate) struct Cranial {
    channels: [Bed; 2],
    gain: f32,
}
impl Cranial {
    pub(crate) fn new(g: &Genes) -> Self {
        let channels = [0, 1].map(|s| {
            let mut growth = Growth::new(g, s, 0xa613);
            let mut b = Bed::default();
            let jaw = growth.d.within(61., 78.);
            let stem = growth.d.within(65., 88.);
            let temple = growth.d.within(47., 61.);
            let flank = growth.d.within(78., 94.);
            let rise = growth.d.within(24., 41.);
            let junction = [-16., jaw, 0.33];
            let fork = [rise, temple, 0.30];
            growth.grow(
                &mut b,
                &[
                    [-193., 36., 0.],
                    [-159., 51., 0.22],
                    [-126., stem, 0.39],
                    [-72., flank, 0.33],
                    junction,
                    [8., temple + 6., 0.36],
                    fork,
                    [67., temple + 4., 0.24],
                    [113., 74., 0.],
                ],
                2.28,
                5,
            );
            let frontal = growth.d.within(12., 35.);
            growth.grow(
                &mut b,
                &[
                    fork,
                    [rise + 14., frontal, 0.21],
                    [76., frontal - 4., 0.13],
                    [98., frontal + 1., 0.],
                ],
                1.48,
                2,
            );
            let cheek = growth.d.within(28., 38.);
            growth.grow(
                &mut b,
                &[
                    [-68., jaw + 2., 0.],
                    [-46., cheek, 0.21],
                    [-28., cheek - 6., 0.18],
                    [-9., 13., 0.12],
                    [13., 9., 0.],
                ],
                1.55,
                2,
            );
            growth.grow(
                &mut b,
                &[
                    junction,
                    [-10., 43., 0.23],
                    [-4., 30., 0.16],
                    [-6., 19., 0.],
                ],
                1.24,
                1,
            );
            let rear = growth.d.within(110., 145.);
            growth.grow(
                &mut b,
                &[
                    [-179., 158., 0.],
                    [-116., 137., 0.22],
                    [-54., rear, 0.23],
                    [4., 115., 0.2],
                    [61., 128., 0.],
                ],
                2.34,
                4,
            );
            if growth.d.one() < 0.65 {
                growth.grow(
                    &mut b,
                    &[junction, [6., 98., 0.18], [31., 102., 0.]],
                    1.65,
                    1,
                );
            }
            b
        });
        Self {
            channels,
            gain: opacity(g),
        }
    }
    pub(crate) fn at(&self, p: Vec3, flesh: f32) -> f32 {
        if p.y < -0.194 || p.y > 0.115 {
            return 0.;
        }
        let x = p.x.abs();
        let azimuth = x.atan2(p.z + 0.018) * 60.;
        let value = self.channels[usize::from(p.x < 0.)].at(Vec2::new(p.y * 1000., azimuth));
        value * self.gain * lisse(0.002, 0.012, x) * (1. - 0.42 * flesh)
    }
}

pub(super) struct Surface {
    arm: Bed,
    foot: Bed,
    leg: Bed,
    trunk: Bed,
    shoulder: Vec3,
    elbow: Vec3,
    distal: Vec3,
    volar: Vec3,
    ankle: Vec3,
    knee: Vec3,
    hip: Vec3,
    gain: f32,
}

impl Surface {
    pub(super) fn new(g: &Genes, side: usize, outlets: [Vec2; 2]) -> Self {
        // Use the ordinary, unposed chart. The inverse skinning map
        // transports it with each person's measured proportions.
        let joints = &Frame::shipped().joints;
        let [shoulder, elbow, ankle, knee, hip] =
            ["l_uparm", "l_lowarm", "l_foot", "l_lowleg", "l_upleg"]
                .map(|name| joints[joint(name)]);
        let hand = super::Hand::of("l_");
        let distal = (elbow - hand.wrist).normalize();
        let volar = -hand.back;
        let mut a = Growth::new(g, side, 0x1199);
        let mut arm = Bed::default();
        let length = elbow.distance(shoulder) * 1000.;
        let forearm = elbow.distance(joints[joint("l_wrist")]) * 1000.;
        let cubital = a.d.within(-12., 22.);
        let lateral = [cubital, a.d.within(14., 25.), 0.55];
        let medial = [cubital - 24., a.d.within(-27., -12.), 0.49];
        for (i, node) in [lateral, medial].into_iter().enumerate() {
            let join = outlets[i] * 1000.;
            let s = if i == 0 { 1. } else { -1. };
            let y = a.d.within(17., 29.) * s;
            a.grow(
                &mut arm,
                &[
                    [-forearm - join.x - 28., join.y, 0.],
                    [-forearm - join.x, join.y, 0.39],
                    node,
                    [0.35 * length, y, 0.44],
                    [0.68 * length, y * 1.16, 0.37],
                    [0.87 * length, s * 11., 0.24],
                    [length, 6., 0.],
                ],
                3.18,
                5,
            );
        }
        if a.d.one() < 0.79 {
            let mid = a.d.within(-33., 4.);
            a.grow(&mut arm, &[medial, [mid, -1., 0.41], lateral], 2.65, 1);
        }
        let mut l = Growth::new(g, side, 0x2244);
        let mut leg = Bed::default();
        let mut foot = Bed::default();
        let k = knee.y * 1000.;
        let y = ankle.y * 1000.;
        let h = hip.y * 1000.;
        let thigh = l.d.within(-64., -37.);
        let calf = l.d.within(-100., -72.);
        let bend = l.d.within(-91., -76.);
        // Around the tibia and femur, angle zero points anteriorly.
        // Great saphenous anterior to medial malleolus, posterior at knee.
        l.grow(
            &mut leg,
            &[
                [y - 34., -31., 0.],
                [y + 11., -50., 0.54],
                [y + 89., -65., 0.52],
                [k * 0.61, calf, 0.46],
                [k, bend, 0.39],
                [k + 115., thigh, 0.37],
                [h - 89., -41., 0.27],
                [h + 3., -23., 0.],
            ],
            3.43,
            11,
        );
        let popliteal = l.d.within(131., 159.);
        l.grow(
            &mut leg,
            &[
                [y - 39., 39., 0.],
                [y + 8., 96., 0.46],
                [y + 124., 129., 0.41],
                [k - 142., popliteal, 0.36],
                [k - 33., 147., 0.22],
                [k + 9., 142., 0.],
            ],
            3.21,
            6,
        );
        let sidepath = l.d.within(29., 64.);
        l.grow(
            &mut leg,
            &[
                [k - 127., 43., 0.],
                [k - 24., sidepath, 0.29],
                [k + 72., 50., 0.34],
                [h - 154., 24., 0.23],
                [h - 71., 6., 0.],
            ],
            2.75,
            6,
        );
        let arch = l.d.within(15., 43.);
        l.grow(
            &mut foot,
            &[
                [-75., -33., 0.],
                [-18., -27., 0.44],
                [arch, -21., 0.46],
                [arch + 13., 7., 0.35],
                [arch, 37., 0.42],
                [-12., 36., 0.32],
                [-59., 25., 0.],
            ],
            2.81,
            4,
        );
        let mut t = Growth::new(g, side, 0x3355);
        let mut trunk = Bed::default();
        let costal = t.d.within(83., 123.);
        let branch = [t.d.within(1090., 1195.), costal, 0.36];
        let origin = t.d.within(40., 70.);
        // Thoracoepigastric collector with abdominal and costal tributaries.
        t.grow(
            &mut trunk,
            &[
                [891., origin, 0.],
                [966., origin + 13., 0.21],
                [1034., costal - 23., 0.25],
                branch,
                [1246., costal + 14., 0.29],
                [1335., 131., 0.33],
                [1416., 116., 0.],
            ],
            3.78,
            10,
        );
        let arm_entry = t.d.within(106., 130.);
        t.grow(
            &mut trunk,
            &[
                [1213., 39., 0.],
                [1280., 51., 0.23],
                [1311., 74., 0.25],
                [1376., arm_entry, 0.34],
                [1417., 93., 0.21],
                [1451., 58., 0.],
            ],
            3.10,
            5,
        );
        let lumbar = t.d.within(216., 254.);
        t.grow(
            &mut trunk,
            &[
                [842., 216., 0.],
                [1010., lumbar, 0.17],
                [1153., 218., 0.22],
                [1245., 240., 0.23],
                [1364., 207., 0.2],
                [1432., 196., 0.],
            ],
            3.94,
            8,
        );
        let low = t.d.within(1021., 1119.);
        t.grow(
            &mut trunk,
            &[[low, 17., 0.], [low + 19., 43., 0.17], branch],
            2.77,
            3,
        );
        Self {
            arm,
            foot,
            leg,
            trunk,
            shoulder,
            elbow,
            distal,
            volar,
            ankle,
            knee,
            hip,
            gain: opacity(g),
        }
    }

    pub(super) fn at(&self, point: Vec3, normal: Vec3, flesh: f32) -> f32 {
        let p = Vec3::new(point.x.abs(), point.y, point.z);
        let y = p.y * 1000.;
        let mut signal = 0f32;
        if p.x > 0.15 && p.y > 1.0 {
            let local = p - self.elbow;
            // Rotate the forearm chart onto the cubital fossa. At the
            // distal end, the axes match the hand's two outlet coordinates.
            let proximal = (self.shoulder - self.elbow).normalize();
            let t = lisse(-0.034, 0.038, local.dot(self.distal + proximal) * 0.5);
            let axis = self.distal.lerp(proximal, t).normalize();
            let anterior = self.volar.lerp(Vec3::Z, t).normalize();
            let axial = local.dot(axis);
            let across = axis.cross(anterior).normalize();
            let lateral = local.dot(across);
            let radial = local - axis * axial;
            // Keep the medial and lateral collectors on the anterior arm.
            if radial.length_squared() < 0.105 * 0.105 {
                let exposure = lisse(-0.02, 0.022, radial.dot(anterior));
                signal = self.arm.at(Vec2::new(axial, lateral) * 1000.) * exposure;
            }
        }
        if y < 938. {
            let (a, b) = if p.y > self.knee.y {
                (self.knee, self.hip)
            } else {
                (self.ankle, self.knee)
            };
            let center = a.lerp(b, ((p.y - a.y) / (b.y - a.y)).clamp(0., 1.));
            let mut angle = (p.x - center.x).atan2(p.z - center.z);
            // Put the polar cut between the medial and posterior beds.
            if angle < -2.58 {
                angle += std::f32::consts::TAU;
            }
            signal = signal.max(self.leg.at(Vec2::new(y, angle * 46.)) * lisse(24., 63., y));
            if y < 128. {
                signal = signal.max(
                    self.foot.at(Vec2::new(p.z, p.x - self.ankle.x) * 1000.)
                        * lisse(0.02, 0.69, normal.y)
                        * lisse(114., 62., y),
                );
            }
        }
        if (812.0..1470.).contains(&y) && p.x < 0.233 {
            let angle = p.x.atan2(p.z + 0.013);
            signal =
                signal.max(self.trunk.at(Vec2::new(y, angle * 91.)) * lisse(0.225, 0.166, p.x));
        }
        signal * self.gain * (1. - 0.51 * flesh) * lisse(0., 0.015, p.x)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::limbs::{Hand, vascular::Drainage};

    #[test]
    fn both_sides_cover_the_body_even_under_long_sleeves_and_shoes() {
        let f = Frame::shipped();
        let normals = crate::body::normals(&f.mean, &f.triangles);
        let g = Genes::drawn(137, -0.6, 58., 0.36);
        for side in 0..2 {
            let hand = Hand::of(["l_", "r_"][side]);
            let lower = f.joints[joint(["l_lowarm", "r_lowarm"][side])];
            let outlets = Drainage::new(&hand, lower, &g, side).outlets;
            let surface = Surface::new(&g, side, outlets);
            let mut other = g.clone();
            other.seed += 101;
            let alt = Surface::new(&other, side, outlets);
            let mut count = [0; 7];
            let mut difference = [0; 7];
            let mut maximum = [0f32; 7];
            for tri in &f.triangles {
                let [a, b, c] = tri.map(|k| k as usize);
                let n = (normals[a] + normals[b] + normals[c]).normalize_or_zero();
                let p = (f.mean[a] + f.mean[b] + f.mean[c]) / 3.;
                if (p.x < 0.) != (side == 1) {
                    continue;
                }
                let area = if p.y < 0.073 {
                    0
                } else if p.y < 0.47 {
                    1
                } else if p.y < 0.81 {
                    2
                } else if p.x.abs() > 0.224 && p.x.abs() < 0.31 && p.y > 1.17 {
                    3
                } else if p.x.abs() < 0.17 && p.y > 1. && p.y < 1.38 && p.z < 0. {
                    4
                } else if p.x.abs() < 0.17 && p.y > 1. && p.y < 1.2 && p.z > 0. {
                    5
                } else if p.x.abs() < 0.17 && p.y >= 1.2 && p.y < 1.4 && p.z > 0. {
                    6
                } else {
                    continue;
                };
                let value = surface.at(p, n, 0.);
                assert!((0.0..=1.0).contains(&value));
                assert!(surface.at(p, n, 1.) <= value);
                maximum[area] = maximum[area].max(value);
                if value > 0.045 {
                    count[area] += 1;
                }
                if (value - alt.at(p, n, 0.)).abs() > 0.025 {
                    difference[area] += 1;
                }
            }
            eprintln!(
                "side={side} skin peaks={maximum:?} carrier={count:?} variation={difference:?}"
            );
            assert!(count.into_iter().all(|n| n > 0));
            assert!(difference.into_iter().all(|n| n > 0));
        }
    }

    #[test]
    fn anatomy_and_cervical_continuity_are_independent_of_uv_and_material() {
        let mut g = Genes::drawn(31, -0.8, 26., 0.3);
        let a = Cranial::new(&g);
        let b = Cranial::new(&g);
        g.build.weight += 0.99;
        g.build.muscle -= 0.5;
        let c = Cranial::new(&g);
        let mut count = [0; 6];
        let mut delta = [0; 6];
        for &p in &crate::model::Model::shipped().neutral {
            let i = usize::from(p.x < 0.) * 3
                + if p.y < -0.084 {
                    0
                } else if p.y > 0.027 {
                    1
                } else {
                    2
                };
            let v = a.at(p, 0.41);
            assert_eq!(v, b.at(p, 0.41));
            if v > 0.04 {
                count[i] += 1;
            }
            if (v - c.at(p, 0.41)).abs() > 0.003 {
                delta[i] += 1;
            }
        }
        eprintln!("head and neck carrier={count:?} body type variation={delta:?}");
        assert!(count.into_iter().all(|n| n > 0));
        assert!(delta.into_iter().all(|n| n > 0));
    }
}
