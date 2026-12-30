//! Opt-in, local spectral interface arithmetic for the existing CPU optics.
//! This is not a spectral scene renderer or a geometry admission proof.
//! A geometry provider owns incident side, region identity, topology, true
//! intersections, and metric chords. Never infer those from a material ID.
use glam::DVec3 as V;
use std::num::NonZeroU64;
pub mod image;

/// Finite numerical domain, deliberately not a statement of which materials
/// exist in nature. Keeps squared complex indices and index ratios representable.
const MIN_INDEX: f64 = 1e-6;
const MAX_INDEX: f64 = 1e6;
const MIN_OPAQUE_K: f64 = 1e-12;
const ROUND: f64 = 1e-12;
const UNIT: f64 = 1e-10;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    InvalidWavelength,
    InvalidIndex,
    InvalidCoefficient,
    UnsupportedNumerics,
    InvalidSource,
    InvalidMaterial,
    EmptySpectrum,
    UnorderedBands,
    MixedLaws,
    UnknownBand,
    BandMismatch,
    WrongLaw,
    InvalidRay,
    InvalidLength,
    NonFiniteResult,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WavelengthNm(f64);
impl WavelengthNm {
    pub fn new(v: f64) -> Result<Self, Refusal> {
        if v.is_finite() && v > 0. {
            Ok(Self(v))
        } else {
            Err(Refusal::InvalidWavelength)
        }
    }
    pub fn value(self) -> f64 {
        self.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RefractiveIndex(f64);
impl RefractiveIndex {
    pub fn new(v: f64) -> Result<Self, Refusal> {
        if !v.is_finite() || v <= 0. {
            return Err(Refusal::InvalidIndex);
        }
        if !(MIN_INDEX..=MAX_INDEX).contains(&v) {
            return Err(Refusal::UnsupportedNumerics);
        }
        Ok(Self(v))
    }
    pub fn value(self) -> f64 {
        self.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PerMetre(f64);
impl PerMetre {
    pub fn new(v: f64) -> Result<Self, Refusal> {
        if v.is_finite() && v >= 0. {
            Ok(Self(v))
        } else {
            Err(Refusal::InvalidCoefficient)
        }
    }
    pub fn value(self) -> f64 {
        self.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Metres(f64);
impl Metres {
    pub fn new(v: f64) -> Result<Self, Refusal> {
        if v.is_finite() && v >= 0. {
            Ok(Self(v))
        } else {
            Err(Refusal::InvalidLength)
        }
    }
    pub fn value(self) -> f64 {
        self.0
    }
}

/// A nonzero source registry identity, not proof by itself that its data are
/// measured. The external registry must retain source edition, material state,
/// wavelength range, units, uncertainty and provenance.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SourceRef {
    id: NonZeroU64,
    kind: SourceKind,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SourceKind {
    MeasuredCatalog,
    Hypothesis,
}
impl SourceRef {
    pub fn new(id: u64, kind: SourceKind) -> Result<Self, Refusal> {
        Ok(Self {
            id: NonZeroU64::new(id).ok_or(Refusal::InvalidSource)?,
            kind,
        })
    }
    pub fn id(self) -> u64 {
        self.id.get()
    }
    pub fn kind(self) -> SourceKind {
        self.kind
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Attenuation {
    /// Independently qualified true absorption, no scattering in this pilot.
    AbsorptionOnly(PerMetre),
    /// Ballistic extinction from a transmission measurement alone. Do not
    /// assign the removed energy to heat or scattering without evidence.
    EffectiveExtinctionOnly(PerMetre),
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Law {
    /// Real index at the interface, then attenuation along a straight chord.
    /// This explicitly selects a weak-loss smooth-interface approximation.
    Dielectric {
        index: RefractiveIndex,
        attenuation: Attenuation,
    },
    /// Homogeneous absorbing metal half-space. NOT an arbitrary finite film.
    Conductor { index: RefractiveIndex, k: f64 },
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LawKind {
    WeakLossDielectric,
    OpaqueConductor,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BandSample {
    wavelength: WavelengthNm,
    law: Law,
}
impl BandSample {
    pub fn dielectric(
        wavelength: WavelengthNm,
        index: RefractiveIndex,
        attenuation: Attenuation,
    ) -> Self {
        Self {
            wavelength,
            law: Law::Dielectric { index, attenuation },
        }
    }
    /// The caller explicitly selects an optically thick half-space model.
    /// Finite transmission, interference and a lossless medium are not this law.
    pub fn opaque_conductor(
        wavelength: WavelengthNm,
        index: RefractiveIndex,
        k: f64,
    ) -> Result<Self, Refusal> {
        if !k.is_finite() || k <= 0. {
            return Err(Refusal::InvalidCoefficient);
        }
        if !(MIN_OPAQUE_K..=MAX_INDEX).contains(&k) {
            return Err(Refusal::UnsupportedNumerics);
        }
        Ok(Self {
            wavelength,
            law: Law::Conductor { index, k },
        })
    }
    pub fn wavelength(self) -> WavelengthNm {
        self.wavelength
    }
    pub fn kind(self) -> LawKind {
        match self.law {
            Law::Dielectric { .. } => LawKind::WeakLossDielectric,
            Law::Conductor { .. } => LawKind::OpaqueConductor,
        }
    }
    pub fn index(self) -> RefractiveIndex {
        match self.law {
            Law::Dielectric { index, .. } | Law::Conductor { index, .. } => index,
        }
    }
}

/// Material identity and measured/hypothesized spectrum only. No spatial
/// region, geometry topology, or ray admission is implied. Exact-band lookup
/// deliberately refuses unknown wavelengths, with no silent extrapolation.
#[derive(Debug, Clone)]
pub struct SpectralMedium {
    material: NonZeroU64,
    source: SourceRef,
    bands: Vec<BandSample>,
}
impl SpectralMedium {
    pub fn new(material: u64, source: SourceRef, bands: Vec<BandSample>) -> Result<Self, Refusal> {
        let material = NonZeroU64::new(material).ok_or(Refusal::InvalidMaterial)?;
        let first = bands.first().ok_or(Refusal::EmptySpectrum)?;
        if bands
            .windows(2)
            .any(|p| p[0].wavelength.0 >= p[1].wavelength.0)
        {
            return Err(Refusal::UnorderedBands);
        }
        if bands.iter().any(|b| b.kind() != first.kind()) {
            return Err(Refusal::MixedLaws);
        }
        Ok(Self {
            material,
            source,
            bands,
        })
    }
    pub fn material(&self) -> u64 {
        self.material.get()
    }
    pub fn source(&self) -> SourceRef {
        self.source
    }
    pub fn bands(&self) -> &[BandSample] {
        &self.bands
    }
    pub fn exact_band(&self, wavelength: WavelengthNm) -> Result<BandSample, Refusal> {
        self.bands
            .binary_search_by(|b| b.wavelength.0.total_cmp(&wavelength.0))
            .map(|i| self.bands[i])
            .map_err(|_| Refusal::UnknownBand)
    }
}

/// Directions are normalized, after checking the caller's claimed unit length.
/// Both the incident vector and normal belong to the geometric provider.
/// Normal points into the incident medium. A wrong side is explicitly refused.
fn incident(i: [f64; 3], normal: [f64; 3]) -> Result<(V, V, f64), Refusal> {
    let checked = |v: [f64; 3]| {
        let v = V::from_array(v);
        let len2 = v.length_squared();
        if v.is_finite() && (len2 - 1.).abs() <= UNIT {
            Ok(v / len2.sqrt())
        } else {
            Err(Refusal::InvalidRay)
        }
    };
    let i = checked(i)?;
    let normal = checked(normal)?;
    let cos = -i.dot(normal);
    if cos < -ROUND {
        return Err(Refusal::InvalidRay);
    }
    Ok((i, normal, cos.clamp(0., 1.)))
}

fn passive(v: f64) -> Result<f64, Refusal> {
    if v.is_finite() && (-ROUND..=1. + ROUND).contains(&v) {
        Ok(v.clamp(0., 1.))
    } else {
        Err(Refusal::NonFiniteResult)
    }
}

fn reflection(i: V, n: V) -> [f64; 3] {
    (i - 2. * i.dot(n) * n).to_array()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DielectricBoundary {
    pub wavelength: WavelengthNm,
    pub reflected_direction: [f64; 3],
    pub transmitted_direction: Option<[f64; 3]>,
    /// Normalized incident power; not radiance and not an eta² multiplier.
    pub reflected: f64,
    pub transmitted: f64,
}

/// Reuse the existing tracer's exact smooth dielectric Snell/Fresnel, once
/// per chosen band. The caller must intersect each transmitted ray and obtain
/// the actual region/chord; this result admits no geometry by itself.
pub fn dielectric_boundary(
    from: BandSample,
    to: BandSample,
    direction: [f64; 3],
    normal: [f64; 3],
) -> Result<DielectricBoundary, Refusal> {
    if from.wavelength != to.wavelength {
        return Err(Refusal::BandMismatch);
    }
    let (
        Law::Dielectric {
            index: exterior, ..
        },
        Law::Dielectric {
            index: interior, ..
        },
    ) = (from.law, to.law)
    else {
        return Err(Refusal::WrongLaw);
    };
    dielectric_at_indices(from.wavelength, exterior, interior, direction, normal)
}

fn dielectric_at_indices(
    wavelength: WavelengthNm,
    exterior: RefractiveIndex,
    interior: RefractiveIndex,
    direction: [f64; 3],
    normal: [f64; 3],
) -> Result<DielectricBoundary, Refusal> {
    let (i, n, _) = incident(direction, normal)?;
    let (r, through) = crate::trace::dielectric(i, n, exterior.0, interior.0);
    let r = passive(r)?;
    if through.is_none() && r != 1. {
        return Err(Refusal::NonFiniteResult);
    }
    if through.is_some_and(|t| !t.is_finite() || (t.length_squared() - 1.).abs() > UNIT) {
        return Err(Refusal::NonFiniteResult);
    }
    Ok(DielectricBoundary {
        wavelength,
        reflected_direction: reflection(i, n),
        transmitted_direction: through.map(|v| v.to_array()),
        reflected: r,
        transmitted: 1. - r,
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BallisticChord {
    pub wavelength: WavelengthNm,
    /// Remaining direct power, normalized to the power that entered this chord.
    pub direct: f64,
    pub absorbed: f64,
    /// Unpartitioned removal when the source gives effective extinction only.
    pub removed_unknown: f64,
}

/// Pure absorption or explicitly unresolved extinction. No scattering event,
/// phase law, re-injection or secondary transport is fabricated.
pub fn ballistic_chord(sample: BandSample, length: Metres) -> Result<BallisticChord, Refusal> {
    let Law::Dielectric { attenuation, .. } = sample.law else {
        return Err(Refusal::WrongLaw);
    };
    let coeff = match attenuation {
        Attenuation::AbsorptionOnly(v) | Attenuation::EffectiveExtinctionOnly(v) => v.0,
    };
    // Finite admitted inputs may give infinite optical depth; that is the
    // well-defined zero direct-power limit, not a NaN.
    let direct = passive((-coeff * length.0).exp())?;
    let removed = 1. - direct;
    let (absorbed, removed_unknown) = match attenuation {
        Attenuation::AbsorptionOnly(_) => (removed, 0.),
        Attenuation::EffectiveExtinctionOnly(_) => (0., removed),
    };
    Ok(BallisticChord {
        wavelength: sample.wavelength,
        direct,
        absorbed,
        removed_unknown,
    })
}

#[derive(Clone, Copy)]
struct Complex {
    re: f64,
    im: f64,
}
impl Complex {
    fn new(re: f64, im: f64) -> Self {
        Self { re, im }
    }
    fn add(self, b: Self) -> Self {
        Self::new(self.re + b.re, self.im + b.im)
    }
    fn sub(self, b: Self) -> Self {
        Self::new(self.re - b.re, self.im - b.im)
    }
    fn mul(self, b: Self) -> Self {
        Self::new(
            self.re * b.re - self.im * b.im,
            self.re * b.im + self.im * b.re,
        )
    }
    fn scale(self, k: f64) -> Self {
        Self::new(self.re * k, self.im * k)
    }
    fn magnitude2(self) -> f64 {
        self.re * self.re + self.im * self.im
    }
    fn ratio_power(self, b: Self) -> f64 {
        self.magnitude2() / b.magnitude2()
    }
    /// Physical decaying square-root branch for the positive-imaginary
    /// convention. Compute the larger component directly; avoid cancellation
    /// of the smaller component near the real axis.
    fn passive_sqrt(self) -> Self {
        let m = self.re.hypot(self.im);
        if self.re >= 0. {
            let re = ((m + self.re) * 0.5).sqrt();
            Self::new(re, if re == 0. { 0. } else { self.im / (2. * re) })
        } else {
            let im = ((m - self.re) * 0.5).sqrt();
            let re = self.im / (2. * im);
            Self::new(re, im)
        }
    }
}

fn conductor_power(
    exterior: RefractiveIndex,
    index: RefractiveIndex,
    k: f64,
    cos: f64,
) -> Result<(f64, f64), Refusal> {
    let relative = Complex::new(index.0 / exterior.0, k / exterior.0);
    let n2 = relative.mul(relative);
    let q = n2.sub(Complex::new(1. - cos * cos, 0.)).passive_sqrt();
    let ci = Complex::new(cos, 0.);
    let p = n2.scale(cos);
    let rs = passive(ci.sub(q).ratio_power(ci.add(q)))?;
    let rp = passive(p.sub(q).ratio_power(p.add(q)))?;
    Ok((rs, rp))
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OpaqueConductorBoundary {
    pub wavelength: WavelengthNm,
    pub reflected_direction: [f64; 3],
    pub reflected_s: f64,
    pub reflected_p: f64,
    pub reflected: f64,
    /// Ultimately deposited power in the assumed homogeneous absorbing half-space.
    /// Not surface-local heat, not finite-film transmission.
    pub absorbed_half_space: f64,
}

/// Local half-space law only. An actual finite mesh requires an independently
/// established optical-thickness/half-space assumption before selecting it.
/// No outgoing transmission ray is constructed for this branch.
pub fn conductor_half_space_boundary(
    from: BandSample,
    sample: BandSample,
    direction: [f64; 3],
    normal: [f64; 3],
) -> Result<OpaqueConductorBoundary, Refusal> {
    if from.wavelength != sample.wavelength {
        return Err(Refusal::BandMismatch);
    }
    let Law::Dielectric {
        index: exterior, ..
    } = from.law
    else {
        return Err(Refusal::WrongLaw);
    };
    let Law::Conductor { index, k } = sample.law else {
        return Err(Refusal::WrongLaw);
    };
    let (i, n, cos) = incident(direction, normal)?;
    let (rs, rp) = conductor_power(exterior, index, k, cos)?;
    let r = passive((rs + rp) * 0.5)?;
    Ok(OpaqueConductorBoundary {
        wavelength: sample.wavelength,
        reflected_direction: reflection(i, n),
        reflected_s: rs,
        reflected_p: rp,
        reflected: r,
        absorbed_half_space: 1. - r,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{scene::Scene, trace::Ray};

    fn n(value: f64) -> RefractiveIndex {
        RefractiveIndex::new(value).unwrap()
    }
    fn nm(value: f64) -> WavelengthNm {
        WavelengthNm::new(value).unwrap()
    }
    fn metre(value: f64) -> Metres {
        Metres::new(value).unwrap()
    }
    fn air(w: WavelengthNm) -> BandSample {
        BandSample::dielectric(
            w,
            n(1.),
            Attenuation::AbsorptionOnly(PerMetre::new(0.).unwrap()),
        )
    }
    fn bk7(wavelength_nm: f64) -> f64 {
        // SCHOTT N-BK7, datasheet dated 01-Dec-2023, λ in μm:
        // https://media.schott.com/api/public/content/41e799d0bf874807a0bb8e702fbb75b5?v=54856406
        let l2 = (wavelength_nm * 0.001).powi(2);
        let b = [1.039612120, 0.231792344, 1.010469450];
        let c = [0.006000699, 0.0200179144, 103.560653];
        (1. + b
            .into_iter()
            .zip(c)
            .map(|(b, c)| b * l2 / (l2 - c))
            .sum::<f64>())
        .sqrt()
    }
    fn ray_at(angle: f64) -> [f64; 3] {
        let t = angle.to_radians();
        [t.sin(), -t.cos(), 0.]
    }
    fn dielectric(w: f64, tau25: f64) -> BandSample {
        // Internal transmission is an effective coefficient, not proof
        // of a true absorption/scattering partition.
        BandSample::dielectric(
            nm(w),
            n(bk7(w)),
            Attenuation::EffectiveExtinctionOnly(PerMetre::new(-tau25.ln() / 0.025).unwrap()),
        )
    }

    #[test]
    fn exact_bands_and_negative_domain_controls() {
        let source = SourceRef::new(17, SourceKind::Hypothesis).unwrap();
        let a = dielectric(436., 0.992);
        let b = dielectric(660., 0.994);
        let medium = SpectralMedium::new(8, source, vec![a, b]).unwrap();
        assert_eq!(medium.source(), source);
        assert_eq!(medium.material(), 8);
        assert_eq!(medium.exact_band(nm(436.)).unwrap(), a);
        assert_eq!(medium.exact_band(nm(500.)), Err(Refusal::UnknownBand));
        assert_eq!(medium.exact_band(nm(350.)), Err(Refusal::UnknownBand));
        assert!(matches!(
            SpectralMedium::new(0, source, vec![a]),
            Err(Refusal::InvalidMaterial)
        ));
        assert!(matches!(
            SpectralMedium::new(8, source, vec![]),
            Err(Refusal::EmptySpectrum)
        ));
        assert!(matches!(
            SpectralMedium::new(8, source, vec![b, a]),
            Err(Refusal::UnorderedBands)
        ));
        assert!(matches!(
            SpectralMedium::new(8, source, vec![a, a]),
            Err(Refusal::UnorderedBands)
        ));
        let conductor = BandSample::opaque_conductor(nm(546.), n(0.82), 5.99).unwrap();
        assert!(matches!(
            SpectralMedium::new(8, source, vec![a, conductor]),
            Err(Refusal::MixedLaws)
        ));
        assert_eq!(
            SourceRef::new(0, SourceKind::Hypothesis),
            Err(Refusal::InvalidSource)
        );
        assert_eq!(WavelengthNm::new(0.), Err(Refusal::InvalidWavelength));
        assert_eq!(RefractiveIndex::new(f64::NAN), Err(Refusal::InvalidIndex));
        assert_eq!(PerMetre::new(-1.), Err(Refusal::InvalidCoefficient));
        assert_eq!(Metres::new(-1.), Err(Refusal::InvalidLength));
        assert_eq!(
            BandSample::opaque_conductor(nm(546.), n(0.82), 0.),
            Err(Refusal::InvalidCoefficient)
        );
        assert_eq!(
            BandSample::opaque_conductor(nm(546.), n(0.82), -1.),
            Err(Refusal::InvalidCoefficient)
        );
        assert_eq!(
            ballistic_chord(conductor, metre(1.)),
            Err(Refusal::WrongLaw)
        );
        assert_eq!(
            dielectric_boundary(air(a.wavelength()), a, [1., 1., 0.], [0., 1., 0.]),
            Err(Refusal::InvalidRay)
        );
        assert_eq!(
            dielectric_boundary(air(a.wavelength()), a, [0., 1., 0.], [0., 1., 0.]),
            Err(Refusal::InvalidRay)
        );
        assert_eq!(
            dielectric_boundary(a, b, [0., -1., 0.], [0., 1., 0.]),
            Err(Refusal::BandMismatch)
        );
        assert_eq!(
            conductor_half_space_boundary(
                air(a.wavelength()),
                conductor,
                [0., -1., 0.],
                [0., 1., 0.]
            ),
            Err(Refusal::BandMismatch)
        );
        let pure = BandSample::dielectric(
            nm(546.),
            n(1.5),
            Attenuation::AbsorptionOnly(PerMetre::new(0.).unwrap()),
        );
        assert_eq!(
            ballistic_chord(pure, metre(1.)).unwrap(),
            BallisticChord {
                wavelength: pure.wavelength(),
                direct: 1.,
                absorbed: 0.,
                removed_unknown: 0.
            }
        );
        assert_eq!(
            ballistic_chord(a, metre(0.)).unwrap(),
            BallisticChord {
                wavelength: a.wavelength(),
                direct: 1.,
                absorbed: 0.,
                removed_unknown: 0.
            }
        );
    }

    #[test]
    fn measured_glass_and_actual_existing_geometry_hits() {
        assert!((bk7(435.8) - 1.52668).abs() < 9e-6);
        for (w, expected) in [
            (486.1, 1.52238),
            (546.1, 1.51872),
            (587.6, 1.51680),
            (656.3, 1.51432),
        ] {
            assert!((bk7(w) - expected).abs() < 2e-6);
        }
        // Real closed SceneV2 box and actual existing CPU ray intersection.
        // Its scalar IOR is irrelevant to geometric hit finding. The spectral
        // boundary and subsequent hit are explicitly selected for this test,
        // not an already-wired spectral renderer.
        let scene=Scene::parse(r#"{"version":"2","materials":[{"id":"g","transmission":1,"ior":1.5}],"nodes":[{"id":"plate","material":"g","primitive":{"kind":"box","width":1,"height":0.01,"depth":1}}]}"#).unwrap();
        let i = V::from_array(ray_at(45.));
        let ray = Ray {
            origin: V::new(-0.1, 0.1, 0.),
            direction: i,
        };
        let entry = scene.hit(ray, 0., 1.).unwrap();
        assert!((entry.point.y - 0.005).abs() < 1e-10);
        let mut x = Vec::new();
        for (w, t10, t25) in [
            (436., 0.997, 0.992),
            (546., 0.998, 0.996),
            (660., 0.998, 0.994),
        ] {
            let sample = dielectric(w, t25);
            let one = dielectric_boundary(
                air(sample.wavelength()),
                sample,
                i.to_array(),
                entry.geometric_normal().to_array(),
            )
            .unwrap();
            assert_eq!(one.wavelength, sample.wavelength());
            let bent = V::from_array(one.transmitted_direction.unwrap());
            let expected_angle = (45f64.to_radians().sin() / sample.index().0).asin();
            assert!((bent.x - expected_angle.sin()).abs() < 1e-13);
            let exit = scene
                .hit(
                    Ray {
                        origin: entry.point + bent * 1e-8,
                        direction: bent,
                    },
                    0.,
                    1.,
                )
                .unwrap();
            assert_eq!(entry.object, exit.object);
            assert!((exit.point.y + 0.005).abs() < 1e-10);
            let chord = (exit.point - entry.point).length();
            assert!((chord - 0.01 / expected_angle.cos()).abs() < 1e-10);
            let two = dielectric_boundary(
                sample,
                air(sample.wavelength()),
                bent.to_array(),
                (-exit.geometric_normal()).to_array(),
            )
            .unwrap();
            assert!((V::from_array(two.transmitted_direction.unwrap()) - i).length() < 1e-12);
            let through = ballistic_chord(sample, metre(chord)).unwrap();
            assert_eq!(through.absorbed, 0.);
            assert!((through.direct + through.removed_unknown - 1.).abs() < 1e-15);
            assert!((ballistic_chord(sample, metre(0.01)).unwrap().direct - t10).abs() < 0.000405);
            x.push(exit.point.x);
        }
        assert!((x[2] - x[0] - 0.000054938474097294).abs() < 1e-10);
    }

    #[test]
    fn opaque_measured_conductor_angular_and_lossless_boundary_checks() {
        // Hass & Waylonis, JOSA 51, 719 (1961), Table I, evaporated Al.
        // https://opg.optica.org/josa/abstract.cfm?uri=josa-51-7-719
        for (w, ni, k, measured, r80) in [
            (436., 0.47, 4.84, 0.923, 0.9037440427483374),
            (546., 0.82, 5.99, 0.916, 0.8705399183249019),
            (650., 1.30, 7.11, 0.905, 0.8400172406664126),
        ] {
            let sample = BandSample::opaque_conductor(nm(w), n(ni), k).unwrap();
            let normal = conductor_half_space_boundary(
                air(sample.wavelength()),
                sample,
                ray_at(0.),
                [0., 1., 0.],
            )
            .unwrap();
            let closed = ((ni - 1.).powi(2) + k * k) / ((ni + 1.).powi(2) + k * k);
            assert!((normal.reflected - closed).abs() < 1e-14);
            assert!((normal.reflected - measured).abs() < 0.00353);
            let oblique = conductor_half_space_boundary(
                air(sample.wavelength()),
                sample,
                ray_at(80.),
                [0., 1., 0.],
            )
            .unwrap();
            assert!((oblique.reflected - r80).abs() < 1e-13);
            let schlick = normal.reflected
                + (1. - normal.reflected) * (1. - 80f64.to_radians().cos()).powi(5);
            assert!(schlick - oblique.reflected > 0.05);
            assert!((oblique.reflected + oblique.absorbed_half_space - 1.).abs() < 1e-15);
        }
        // k=0 is an analytic cross-check, not an admitted opaque conductor.
        // Include n<1 and total internal reflection on the same complex law.
        let mut many = 0;
        for index in [0.7, 1.3, 1.5, 2.1] {
            for j in 0..360 {
                let a = j as f64 * 0.25;
                let (rs, rp) = conductor_power(n(1.), n(index), 0., a.to_radians().cos()).unwrap();
                let real =
                    dielectric_at_indices(nm(546.), n(1.), n(index), ray_at(a), [0., 1., 0.])
                        .unwrap();
                assert!(((rs + rp) * 0.5 - real.reflected).abs() < 2e-12);
                many += 1;
            }
        }
        assert_eq!(many, 1440);
    }

    #[test]
    fn independent_absorption_and_reciprocity_not_only_a_ledger_remainder() {
        let tir = dielectric_at_indices(nm(546.), n(bk7(546.)), n(1.), ray_at(45.), [0., 1., 0.])
            .unwrap();
        assert_eq!(tir.reflected, 1.);
        assert_eq!(tir.transmitted_direction, None);
        let same =
            dielectric_at_indices(nm(546.), n(1.5), n(1.5), [1., 0., 0.], [0., 1., 0.]).unwrap();
        assert_eq!(same.reflected, 0.);
        assert_eq!(same.transmitted_direction, Some([1., 0., 0.]));
        let mut many = 0;
        for w in (400..=700).step_by(5) {
            let index = n(bk7(w as f64));
            for j in 0..360 {
                let i = V::from_array(ray_at(j as f64 * 0.25));
                let at = dielectric_at_indices(nm(546.), n(1.), index, i.to_array(), [0., 1., 0.])
                    .unwrap();
                let bent = V::from_array(at.transmitted_direction.unwrap());
                let back = dielectric_at_indices(
                    nm(546.),
                    index,
                    n(1.),
                    (-bent).to_array(),
                    [0., -1., 0.],
                )
                .unwrap();
                assert!((at.reflected - back.reflected).abs() < 5e-12);
                // Analytic incoherent parallel plate. A_ind sums absorbed
                // traversal powers independently, NOT 1−R−T.
                let r = at.reflected;
                let a = (-0.4 * 0.02 / (-bent.y)).exp();
                let denom = 1. - (r * a).powi(2);
                let transmitted = (1. - r).powi(2) * a / denom;
                let reflected = r + (1. - r).powi(2) * r * a * a / denom;
                let absorbed = (1. - r) * (1. - a) / (1. - r * a);
                assert!((0. ..=1.).contains(&transmitted));
                assert!((0. ..=1.).contains(&reflected));
                assert!((0. ..=1.).contains(&absorbed));
                assert!((transmitted + reflected + absorbed - 1.).abs() < 2e-12);
                many += 1;
            }
        }
        assert_eq!(many, 21960);
    }
}
