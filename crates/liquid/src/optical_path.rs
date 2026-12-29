//! Smooth source-interface transport, distinct from an opaque material and from
//! a closed air/film/air slab. A geometry provider owns the ray intersections;
//! this only evaluates a single crossing and a named straight chord in a medium.
//! No missing hit is converted to a fabricated depth or an opaque fallback.

use crate::scene::{fresnel_reflectance, refracted_cosine};

pub const OPTICAL_PATH_VERSION: u32 = 1;
pub type Direction = [f64; 3];

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RefusalV1 {
    InvalidMaterial,
    InvalidUnitVector,
    InvalidEndpoint,
    UnboundPath,
    InvalidInterface,
}

/// The outside and inside indices and the medium's linear absorption per metre.
/// Absorption is not albedo or alpha; actual source coefficients are required.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InterfaceV1 {
    outside_ior: f64,
    inside_ior: f64,
    absorption_per_m: [f64; 3],
}

fn dot(a: Direction, b: Direction) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
fn finite(a: Direction) -> bool {
    a.iter().all(|v| v.is_finite())
}
fn unit(a: Direction) -> bool {
    finite(a) && (dot(a, a) - 1.).abs() <= 1e-10
}
fn norm(a: Direction) -> Direction {
    let len = dot(a, a).sqrt();
    a.map(|v| v / len)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum SideV1 {
    Entering,
    Leaving,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CrossingV1 {
    pub side: SideV1,
    pub reflected: Direction,
    pub transmitted: Option<Direction>,
    pub incidence_cosine: f64,
    pub refracted_cosine: Option<f64>,
    /// Fraction of incoming power reflected at the interface, unpolarized.
    pub reflectance: f64,
}

/// Geometry must separately prove that the endpoint is the first opaque bed hit,
/// with no intervening boundary or opaque surface. A ray that exits the region
/// or hits nothing is open and must not be interpreted as bed depth.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum EndV1 {
    OpaqueBed { point_m: Direction },
    AnotherInterface,
    Obstructed,
    OpenOrMissing,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BedTransportV1 {
    pub chord_m: f64,
    pub reflected: f64,
    /// Medium-only Beer–Lambert factor, channel by channel.
    pub crossing: [f64; 3],
    /// Incident power reaching an opaque bed, before its own shading.
    pub reaches_bed: [f64; 3],
    pub absorbed: [f64; 3],
}

impl InterfaceV1 {
    pub fn new(
        outside_ior: f64,
        inside_ior: f64,
        absorption_per_m: [f64; 3],
    ) -> Result<Self, RefusalV1> {
        if !(1. ..=10.).contains(&outside_ior)
            || !(1. ..=10.).contains(&inside_ior)
            || absorption_per_m.iter().any(|&v| !v.is_finite() || v < 0.)
        {
            return Err(RefusalV1::InvalidMaterial);
        }
        Ok(Self {
            outside_ior,
            inside_ior,
            absorption_per_m,
        })
    }

    /// `incident` points along the ray; `outside_normal` points from the medium
    /// to the outside. This uses the existing liquid Snell and exact Fresnel
    /// routines. Tangency has no unambiguous side; refuse it rather than guess.
    pub fn cross(
        self,
        incident: Direction,
        outside_normal: Direction,
    ) -> Result<CrossingV1, RefusalV1> {
        if !unit(incident) || !unit(outside_normal) {
            return Err(RefusalV1::InvalidUnitVector);
        }
        let d = dot(incident, outside_normal);
        if d.abs() <= 1e-12 {
            return Err(RefusalV1::InvalidInterface);
        }
        let (side, from, to, n) = if d < 0. {
            (
                SideV1::Entering,
                self.outside_ior,
                self.inside_ior,
                outside_normal,
            )
        } else {
            (
                SideV1::Leaving,
                self.inside_ior,
                self.outside_ior,
                outside_normal.map(|v| -v),
            )
        };
        let ci = (-dot(incident, n)).clamp(0., 1.);
        let ct = refracted_cosine(ci, from, to).map_err(|_| RefusalV1::InvalidInterface)?;
        let rf = fresnel_reflectance(ci, from, to).map_err(|_| RefusalV1::InvalidInterface)?;
        let reflected = norm(std::array::from_fn(|i| incident[i] + 2. * ci * n[i]));
        let transmitted = ct.map(|ct| {
            let eta = from / to;
            norm(std::array::from_fn(|i| {
                eta * incident[i] + (eta * ci - ct) * n[i]
            }))
        });
        Ok(CrossingV1 {
            side,
            reflected,
            transmitted,
            incidence_cosine: ci,
            refracted_cosine: ct,
            reflectance: rf,
        })
    }

    /// One interface followed by the actual ray chord to an opaque bed. No
    /// second interface is added: the endpoint is a different opaque material.
    /// The caller must pass the first-hit result, not a projected primary depth.
    pub fn to_opaque_bed(
        self,
        incident: Direction,
        outside_normal: Direction,
        entry_m: Direction,
        end: EndV1,
    ) -> Result<BedTransportV1, RefusalV1> {
        let c = self.cross(incident, outside_normal)?;
        let EndV1::OpaqueBed { point_m } = end else {
            return Err(RefusalV1::UnboundPath);
        };
        if c.side != SideV1::Entering || !finite(entry_m) || !finite(point_m) {
            return Err(RefusalV1::InvalidEndpoint);
        }
        let Some(direction) = c.transmitted else {
            return Err(RefusalV1::UnboundPath);
        };
        let delta: Direction = std::array::from_fn(|i| point_m[i] - entry_m[i]);
        let chord_m = dot(delta, direction);
        let error: Direction = std::array::from_fn(|i| delta[i] - chord_m * direction[i]);
        if !chord_m.is_finite()
            || chord_m <= 0.
            || dot(error, error).sqrt() > 1e-9 * chord_m.max(1.)
        {
            return Err(RefusalV1::InvalidEndpoint);
        };
        let crossing = self.absorption_per_m.map(|v| (-v * chord_m).exp());
        let reaches_bed = crossing.map(|v| (1. - c.reflectance) * v);
        let absorbed = crossing.map(|v| (1. - c.reflectance) * (1. - v));
        Ok(BedTransportV1 {
            chord_m,
            reflected: c.reflectance,
            crossing,
            reaches_bed,
            absorbed,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn water() -> InterfaceV1 {
        InterfaceV1::new(1., 1.333, [0.36, 0.096, 0.112]).unwrap()
    }
    #[test]
    fn exact_head_on_and_oblique_snell_and_energy() {
        let w = water();
        let normal = [0., 1., 0.];
        let head = [0., -1., 0.];
        let c = w.cross(head, normal).unwrap();
        let f0 = ((1. - 1.333_f64) / (1. + 1.333)).powi(2);
        assert!((c.reflectance - f0).abs() < 1e-15);
        assert_eq!(c.transmitted, Some(head));
        let incident = [0.6, -0.8, 0.];
        let b = w.cross(incident, normal).unwrap();
        let t = b.transmitted.unwrap();
        assert!((t[0] * 1.333 - 0.6).abs() < 1e-14);
        for l in [0.05, 1., 10., 100.] {
            let p = w
                .to_opaque_bed(
                    incident,
                    normal,
                    [0.; 3],
                    EndV1::OpaqueBed {
                        point_m: t.map(|d| l * d),
                    },
                )
                .unwrap();
            for k in 0..3 {
                assert!((p.crossing[k] - (-w.absorption_per_m[k] * l).exp()).abs() < 1e-14);
                assert!((p.reflected + p.reaches_bed[k] + p.absorbed[k] - 1.).abs() < 1e-14);
            }
        }
        assert!(
            w.cross([0.999999995, -0.0001, 0.], normal)
                .unwrap()
                .reflectance
                > 0.999
        );
    }
    #[test]
    fn internal_reflection_and_open_or_misaligned_path_are_not_bed() {
        let w = water();
        let n = [0., 1., 0.];
        let r = w.cross([0.8, 0.6, 0.], n).unwrap();
        assert_eq!(r.side, SideV1::Leaving);
        assert_eq!(r.transmitted, None);
        assert_eq!(r.reflectance, 1.);
        for end in [
            EndV1::AnotherInterface,
            EndV1::Obstructed,
            EndV1::OpenOrMissing,
        ] {
            assert_eq!(
                w.to_opaque_bed([0., -1., 0.], n, [0.; 3], end),
                Err(RefusalV1::UnboundPath)
            );
        }
        for p in [
            [0., 1., 0.],
            [1., -1., 0.],
            [0., 0., 0.],
            [f64::NAN, -1., 0.],
        ] {
            assert_eq!(
                w.to_opaque_bed([0., -1., 0.], n, [0.; 3], EndV1::OpaqueBed { point_m: p }),
                Err(RefusalV1::InvalidEndpoint)
            );
        }
        assert_eq!(w.cross([1., 0., 0.], n), Err(RefusalV1::InvalidInterface));
        assert_eq!(w.cross([0., -2., 0.], n), Err(RefusalV1::InvalidUnitVector));
        assert_eq!(
            InterfaceV1::new(1., f64::NAN, [0.; 3]),
            Err(RefusalV1::InvalidMaterial)
        );
        assert_eq!(
            InterfaceV1::new(1., 1.333, [-0.1, 0., 0.]),
            Err(RefusalV1::InvalidMaterial)
        );
    }
}
