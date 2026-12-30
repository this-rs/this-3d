//! Inert spectral image path, explicit wavelength quadrature, separated
//! optical solids, source radiance and Lambertian direct reflection. Shared
//! ordinary SceneV2 geometry, ray traversal and rectangular source visibility.
//! No RGB-to-spectrum inference, diffuse interreflection, caustic source
//! integration, volume scattering or polarization; native path cutoffs apply.
use super::*;
use crate::{
    Scene,
    air::Sky,
    scene::{Light, Shape},
};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicU64, Ordering},
};

/// Exact CIE 1931 2° values, from CIE 018:2019 Table 6, DOI
/// 10.25039/CIE.DS.xvudnb9b, CSV md5 17cca777db64b17170f06f67ce9d3ab7.
const LINES: [(f64, [f64; 3]); 3] = [
    (436., [0.3343513, 0.01800736, 1.6564048]),
    (546., [0.3740839, 0.9840924, 0.01230723]),
    (650., [0.2835, 0.107, 0.]),
];

#[derive(Clone, Debug)]
pub enum LineSurface {
    Black,
    /// Relative integrated radiance of each explicit line; no bandwidth or
    /// light spectrum is inferred from the legacy RGB authoring values.
    Emitter {
        source: SourceRef,
        radiance: [f64; 3],
    },
    /// Entries are integrated radiance at matching declared quadrature nodes.
    SampledEmitter {
        source: SourceRef,
        radiance: Vec<f64>,
    },
    /// Measured or explicitly hypothesized hemispherical diffuse reflectance
    /// on the declared grid. No specular lobe, transmission, or emission.
    Lambertian {
        source: SourceRef,
        reflectance: Vec<f64>,
    },
    SmoothDielectric(SpectralMedium),
    SmoothOpaqueConductor(SpectralMedium),
    /// Existing native visible-normal GGX sampler, exact Fresnel and single-
    /// scatter Smith masking. The unrepresented microfacet multiple scattering
    /// is not counted as heat; this is not a measured surface roughness model.
    SingleScatterRoughConductor(SpectralMedium),
}

pub struct LineImage {
    /// Linear CIE XYZ before gamut mapping; no per-pixel exposure normalization.
    pub xyz: Vec<[f64; 3]>,
    /// Linear sRGB with documented clipping at the display boundary only.
    pub rgba: Vec<u8>,
    pub clipped_pixels: usize,
    pub area_cache_hits: u64,
    pub area_cache_misses: u64,
}

/// Per-frame, bounded memoization of source visibility and area Jacobians.
/// Exact floating-point world hit identity only; no spatial epsilon or spectral
/// approximation. An uncached hit follows the exact same quadrature.
#[derive(Clone, Copy, Hash, Eq, PartialEq)]
pub(crate) struct AreaKey {
    object: usize,
    point: [u64; 3],
    normal: [u64; 3],
}
impl AreaKey {
    pub(crate) fn new(object: usize, point: V, normal: V) -> Self {
        Self {
            object,
            point: point.to_array().map(f64::to_bits),
            normal: normal.to_array().map(f64::to_bits),
        }
    }
}
pub(crate) struct AreaGeometryCache {
    limit: usize,
    entries: Mutex<HashMap<AreaKey, Vec<f64>>>,
    hits: AtomicU64,
    misses: AtomicU64,
}
impl AreaGeometryCache {
    fn new(limit: usize) -> Self {
        Self {
            limit,
            entries: Mutex::new(HashMap::new()),
            hits: AtomicU64::new(0),
            misses: AtomicU64::new(0),
        }
    }
    pub(crate) fn weights(&self, key: AreaKey, compute: impl FnOnce() -> Vec<f64>) -> Vec<f64> {
        if let Some(v) = self.entries.lock().unwrap().get(&key).cloned() {
            self.hits.fetch_add(1, Ordering::Relaxed);
            return v;
        }
        self.misses.fetch_add(1, Ordering::Relaxed);
        let v = compute();
        let mut entries = self.entries.lock().unwrap();
        if entries.len() < self.limit {
            entries.insert(key, v.clone());
        }
        v
    }
}

fn spectral_air(wavelength: WavelengthNm) -> BandSample {
    BandSample::dielectric(
        wavelength,
        RefractiveIndex::new(1.).unwrap(),
        Attenuation::AbsorptionOnly(PerMetre::new(0.).unwrap()),
    )
}

/// Called in the real native secondary-ray recursion. Refusal poisons the
/// result; the complete image is then rejected, never returned as black.
pub(crate) fn exact_conductor_power(sample: BandSample, d: V, n: V) -> f64 {
    conductor_half_space_boundary(
        spectral_air(sample.wavelength()),
        sample,
        d.to_array(),
        n.to_array(),
    )
    .map_or(f64::NAN, |b| b.reflected)
}

/// Smith separable single-scatter attenuation for a visible-normal GGX
/// sample. The sampling PDF cancels all but outgoing G1 and Fresnel.
pub(crate) fn smith_outgoing(cosine: f64, alpha: f64) -> f64 {
    if cosine <= 0. {
        return 0.;
    }
    2. * cosine / (cosine + (alpha * alpha + (1. - alpha * alpha) * cosine * cosine).sqrt())
}

/// Separable Smith single-scatter isotropic GGX BRDF, with exact complex
/// Fresnel at the microfacet. Direct area integration uses this same BRDF
/// as the complementary VNDF sampler and does not apply the RGB lobe.
pub(crate) fn rough_conductor_brdf(sample: BandSample, d: V, n: V, light: V, alpha: f64) -> f64 {
    let view = -d;
    let nv = view.dot(n);
    let nl = light.dot(n);
    if nv <= 0. || nl <= 0. {
        return 0.;
    }
    let Some(h) = (view + light).try_normalize() else {
        return 0.;
    };
    let nh = n.dot(h).clamp(0., 1.);
    let a2 = alpha * alpha;
    let distribution = a2 / (std::f64::consts::PI * (1. + nh * nh * (a2 - 1.)).powi(2));
    exact_conductor_power(sample, d, h)
        * distribution
        * smith_outgoing(nv, alpha)
        * smith_outgoing(nl, alpha)
        / (4. * nv * nl)
}

#[cfg(test)]
struct TestSpecimenMeshScope<'a> {
    assets: &'a crate::PreparedStaticAssets,
    names: BTreeSet<String>,
    // None is only the exact two-specimen constant spectrum witness.
    phase: Option<&'a TestPhaseTable>,
}

#[cfg(test)]
struct TestPhaseTable {
    name: String,
    // Actual native leaf order, with canonical ordinal and exact source slot.
    rows: Vec<(u32, usize)>,
    canonical_slots: Vec<usize>,
    rho: Vec<Vec<f64>>,
    layered: Option<TestLayeredTable>,
}
#[cfg(test)]
struct TestLayeredTable {
    eta: Vec<Vec<f64>>,
    // GGX slope alpha, not glTF perceptual roughness or measured Ra.
    alpha: f64,
}
#[cfg(test)]
#[derive(Clone, Copy)]
pub(crate) struct TestLayeredSample {
    pub(crate) rho: f64,
    pub(crate) eta: f64,
    pub(crate) alpha: f64,
}
#[cfg(test)]
impl TestLayeredSample {
    fn valid(self) -> bool {
        self.rho.is_finite()
            && (0.0..=1.0).contains(&self.rho)
            && self.eta.is_finite()
            && self.eta > 1.
            && self.eta <= 3.
            && self.alpha.is_finite()
            && self.alpha > 0.
            && self.alpha <= 1.
    }
    fn fresnel(&self, c: f64) -> (f64, f64) {
        let c = c.clamp(0., 1.);
        let ct = (1. - (1. - c * c) / (self.eta * self.eta)).max(0.).sqrt();
        let rs = ((c - self.eta * ct) / (c + self.eta * ct)).powi(2);
        let rp = ((self.eta * c - ct) / (self.eta * c + ct)).powi(2);
        (rs, rp)
    }
    fn bound(&self, mu: f64) -> f64 {
        let mu = mu.clamp(0., 1.);
        let c0 = mu / (2. * (1. + (1. - mu * mu).max(0.).sqrt())).sqrt();
        let (rs, rp) = self.fresnel(c0);
        0.5 * (rs + rp.max(self.fresnel(1.).1))
    }
    pub(crate) fn components(self, view: V, n: V, light: V) -> (f64, f64) {
        if !self.valid() || !view.is_finite() || !n.is_finite() || !light.is_finite() {
            return (f64::NAN, f64::NAN);
        }
        let nv = view.dot(n);
        let nl = light.dot(n);
        if nv <= 0. || nl <= 0. {
            return (0., 0.);
        }
        let Some(h) = (view + light).try_normalize() else {
            return (f64::NAN, f64::NAN);
        };
        let nh = n.dot(h).clamp(0., 1.);
        let (rs, rp) = self.fresnel(view.dot(h));
        let a2 = self.alpha * self.alpha;
        let distribution = a2 / (std::f64::consts::PI * (1. + nh * nh * (a2 - 1.)).powi(2));
        let fresnel = (rs + rp) * 0.5;
        let specular = distribution
            * smith_outgoing(nl, self.alpha)
            * smith_outgoing(nv, self.alpha)
            * fresnel
            / (4. * nl * nv);
        let diffuse =
            self.rho / std::f64::consts::PI * (1. - self.bound(nl)) * (1. - self.bound(nv));
        (diffuse, specular)
    }
}

fn configure(
    scene: &mut Scene,
    bindings: &BTreeMap<String, LineSurface>,
    band: usize,
    wave: WavelengthNm,
    band_count: usize,
    quality: SpectralQuality,
) -> Result<(), String> {
    configure_admitted(
        scene,
        bindings,
        band,
        wave,
        band_count,
        quality,
        #[cfg(test)]
        None,
    )
}

// Opt-in only in test builds. Normal builds retain the original analytic gate.
fn configure_admitted(
    scene: &mut Scene,
    bindings: &BTreeMap<String, LineSurface>,
    band: usize,
    wave: WavelengthNm,
    band_count: usize,
    quality: SpectralQuality,
    #[cfg(test)] scope: Option<&TestSpecimenMeshScope<'_>>,
) -> Result<(), String> {
    if scene
        .objects
        .iter()
        .map(|o| &o.name)
        .collect::<BTreeSet<_>>()
        .len()
        != bindings.len()
        || scene.objects.len() != bindings.len()
        || !scene
            .objects
            .iter()
            .all(|obj| bindings.contains_key(&obj.name))
    {
        return Err("every visible object needs one explicit spectral binding".into());
    }
    if !scene.effects.is_empty()
        || scene.post.draws()
        || !scene.unrendered.is_empty()
        || scene.around.is_some()
        || scene.air.fog.is_some()
        || scene
            .lights
            .iter()
            .any(|l| !matches!(l,Light::Ambient(v) if *v==V::ZERO))
    {
        return Err(
            "line pilot admits explicit black surroundings and emissive geometry only".into(),
        );
    }
    #[cfg(test)]
    if let Some(scope) = scope {
        let admitted = if let Some(phase) = scope.phase {
            scope.names.len() == 1 && scope.names.contains(&phase.name)
        } else {
            scope.names.len() == 2
                && scope.names.contains("usgs-limestone-cu02-11a-weathered")
                && scope.names.contains("usgs-marble-hs102-3b-dolomitic")
        };
        if !admitted {
            return Err("unrecognized exact specimen mesh witness scope".into());
        }
    }
    scene.air.sky = Sky::Plain(V::ZERO);
    scene.spectral_conductors = vec![None; scene.objects.len()];
    scene.spectral_diffuse = vec![None; scene.objects.len()];
    #[cfg(test)]
    {
        scene.spectral_test_phase_required = None;
        scene.spectral_test_phase_rho = None;
        scene.spectral_test_layered_required = false;
        scene.spectral_test_layered = None;
    }
    scene.facets = quality.facets;
    let mut optical = Vec::new();
    for (i, obj) in scene.objects.iter_mut().enumerate() {
        let surface = &mut obj.surface;
        let analytic =
            matches!(obj.shape, Shape::Sphere | Shape::Box | Shape::Plane) && obj.mesh.is_none();
        #[cfg(not(test))]
        let mesh_allowed = false;
        #[cfg(test)]
        let mesh_allowed = scope.is_some_and(|s| s.names.contains(&obj.name))
            && obj.shape == Shape::Mesh
            && matches!(&bindings[&obj.name], LineSurface::Lambertian { .. })
            && surface.metal == 0.
            && surface.transmit == 0.
            && surface.roughness == 1.
            && obj
                .mesh
                .as_ref()
                .is_some_and(|g| g.closed() && g.volume() > 0. && g.skipped == 0);
        if surface.skin.is_some()
            || surface.textured
            || surface.vertex_colors
            || surface.opacity != 1.
            || surface.triplanar
            || !(analytic || mesh_allowed)
        {
            return Err(
                "line pilot refuses nonanalytic, textured, coated or alpha surfaces".into(),
            );
        }
        surface.color = V::ZERO;
        surface.emission = V::ZERO;
        surface.absorption = V::ZERO;
        match &bindings[&obj.name] {
            LineSurface::Black => {
                if surface.transmit != 0. || surface.metal != 0. {
                    return Err("black topology mismatch".into());
                }
            }
            LineSurface::Emitter {
                source: _,
                radiance,
            } => {
                if band_count != 3
                    || surface.transmit != 0.
                    || surface.metal != 0.
                    || radiance
                        .iter()
                        .any(|v| !v.is_finite() || !(0.0..=1000.0).contains(v))
                {
                    return Err("invalid or nonopaque line emitter".into());
                }
                surface.emission = V::splat(radiance[band]);
            }
            LineSurface::SampledEmitter {
                source: _,
                radiance,
            } => {
                if radiance.len() != band_count
                    || surface.transmit != 0.
                    || surface.metal != 0.
                    || radiance
                        .iter()
                        .any(|v| !v.is_finite() || !(0.0..=1000.0).contains(v))
                {
                    return Err("invalid or unmatched sampled emitter".into());
                }
                surface.emission = V::splat(radiance[band]);
            }
            LineSurface::Lambertian {
                source: _,
                reflectance,
            } => {
                if reflectance.len() != band_count
                    || reflectance
                        .iter()
                        .any(|v| !v.is_finite() || !(0.0..=1.0).contains(v))
                    || surface.metal != 0.
                    || surface.transmit != 0.
                {
                    return Err("invalid diffuse reflectance or mixed legacy law".into());
                }
                #[cfg(test)]
                if let Some(phase) = scope
                    .and_then(|scope| scope.phase)
                    .filter(|phase| phase.name == obj.name)
                {
                    if !mesh_allowed || reflectance.iter().any(|&v| v != 0.) {
                        return Err("heterogeneous phase requires exact admitted mesh and no uniform fallback".into());
                    }
                    let g = obj.mesh.as_ref().ok_or("missing phase mesh")?;
                    if phase.rows.len() != g.triangles()
                        || phase.canonical_slots.len() != g.triangles()
                        || phase.rho.len() != 4
                        || phase.rho.iter().any(|r| {
                            r.len() != band_count
                                || r.iter().any(|v| !v.is_finite() || !(0.0..=1.0).contains(v))
                        })
                    {
                        return Err("incomplete or invalid measured phase table".into());
                    }
                    let mut values = Vec::with_capacity(g.triangles());
                    let mut layered_values = Vec::new();
                    if let Some(layer) = &phase.layered {
                        if layer.eta.len() != 4
                            || layer.eta.iter().any(|r| r.len() != band_count)
                            || !layer.alpha.is_finite()
                            || layer.alpha <= 0.
                            || layer.alpha > 1.
                        {
                            return Err("invalid layered phase parameters".into());
                        }
                        layered_values.reserve(g.triangles());
                    }
                    for (leaf, &(canonical, slot)) in phase.rows.iter().enumerate() {
                        let (actual, _) = g
                            .test_source_face(leaf)
                            .ok_or("missing actual native leaf")?;
                        if actual != canonical {
                            return Err("native face ordinal changed".into());
                        }
                        if phase.canonical_slots.get(canonical as usize) != Some(&slot) {
                            return Err("native face phase assignment changed".into());
                        }
                        let r = phase
                            .rho
                            .get(slot)
                            .and_then(|b| b.get(band))
                            .ok_or("missing measured phase slot")?;
                        if let Some(layer) = &phase.layered {
                            let eta = *layer
                                .eta
                                .get(slot)
                                .and_then(|r| r.get(band))
                                .ok_or("missing phase IOR")?;
                            let sample = TestLayeredSample {
                                rho: *r,
                                eta,
                                alpha: layer.alpha,
                            };
                            if !sample.valid() {
                                return Err("invalid layered spectral sample".into());
                            }
                            layered_values.push(sample);
                        } else {
                            values.push(*r);
                        }
                    }
                    scene.spectral_test_phase_required = Some(i);
                    if phase.layered.is_some() {
                        scene.spectral_test_layered_required = true;
                        scene.spectral_test_layered = Some((i, layered_values));
                    } else {
                        scene.spectral_test_phase_rho = Some((i, values));
                    }
                    continue;
                }
                scene.spectral_diffuse[i] = Some(reflectance[band]);
            }
            LineSurface::SmoothDielectric(m) => {
                if surface.transmit != 1.
                    || surface.roughness != 0.
                    || surface.metal != 0.
                    || obj.shape == Shape::Plane
                {
                    return Err(
                        "dielectric must be a smooth fully transmitting native closed solid".into(),
                    );
                }
                let s = m.exact_band(wave).map_err(|e| format!("{e:?}"))?;
                let Law::Dielectric { index, attenuation } = s.law else {
                    return Err("wrong medium law".into());
                };
                let a = match attenuation {
                    Attenuation::AbsorptionOnly(a) | Attenuation::EffectiveExtinctionOnly(a) => {
                        a.value()
                    }
                };
                // Match native metric Beer transport; extinction is not assigned
                // to heat. No scattering is returned to the direct paths.
                surface.ior = index.value();
                surface.absorption = V::splat(a);
                surface.color = V::ONE;
                optical.push(i);
            }
            LineSurface::SmoothOpaqueConductor(m) | LineSurface::SingleScatterRoughConductor(m) => {
                let rough = matches!(
                    &bindings[&obj.name],
                    LineSurface::SingleScatterRoughConductor(_)
                );
                if surface.metal != 1.
                    || surface.transmit != 0.
                    || obj.shape == Shape::Plane
                    || (rough && !surface.rough())
                    || (!rough && surface.roughness != 0.)
                {
                    return Err(
                        "conductor opacity, metallicity or roughness contract mismatch".into(),
                    );
                }
                let s = m.exact_band(wave).map_err(|e| format!("{e:?}"))?;
                if s.kind() != LawKind::OpaqueConductor {
                    return Err("wrong conductor law".into());
                }
                scene.spectral_conductors[i] = Some(s);
                optical.push(i);
            }
        }
    }
    #[cfg(test)]
    if let Some(phase) = scope.and_then(|scope| scope.phase) {
        let Some(i) = scene.spectral_test_phase_required else {
            return Err("required phase owner missing".into());
        };
        if scene.objects[i].name != phase.name
            || (if scene.spectral_test_layered_required {
                scene.spectral_test_layered.is_none()
            } else {
                scene.spectral_test_phase_rho.is_none()
            })
        {
            return Err("required phase table missing".into());
        }
    }
    let diffuse_present = scene.spectral_diffuse.iter().any(Option::is_some);
    #[cfg(test)]
    let diffuse_present = diffuse_present || scene.spectral_test_phase_required.is_some();
    if diffuse_present {
        let emitters: Vec<_> = scene
            .objects
            .iter()
            .enumerate()
            .filter(|(_, o)| {
                matches!(
                    &bindings[&o.name],
                    LineSurface::Emitter { .. } | LineSurface::SampledEmitter { .. }
                )
            })
            .map(|(i, _)| i)
            .collect();
        if emitters
            .iter()
            .any(|&i| scene.objects[i].shape != Shape::Plane)
        {
            return Err(
                "Lambertian direct source integration requires actual rectangular emitters".into(),
            );
        }
        scene.direct_emissive_samples = quality.area_samples;
        scene.direct_emissive_planes = Some(emitters);
    }
    // A conservative disjoint-bounds certificate makes air the exterior of
    // every optical solid and forbids ambiguous nested/crossing interfaces.
    for i in optical {
        let (lo, hi) = scene.objects[i].bounds();
        for (j, other) in scene.objects.iter().enumerate() {
            if i == j {
                continue;
            }
            let (a, b) = other.bounds();
            if !(0..3).any(|axis| hi[axis] < a[axis] - 1e-7 || b[axis] < lo[axis] - 1e-7) {
                return Err("optical object requires separated exterior-air bounds".into());
            }
        }
    }
    Ok(())
}

/// Three discrete line-radiance samples, CIE XYZ and D65 sRGB display matrix.
/// Native trace returns scalar replicated channels; discrepancies refuse.
pub fn render_lines(
    source: &str,
    bindings: &BTreeMap<String, LineSurface>,
    width: u32,
    height: u32,
    samples: u32,
) -> Result<LineImage, String> {
    let grid = LINES
        .iter()
        .map(|(w, c)| SpectralNode {
            wavelength: WavelengthNm::new(*w).unwrap(),
            observer_xyz: *c,
        })
        .collect::<Vec<_>>();
    render_sampled(source, bindings, &grid, width, height, samples)
}

/// The source registry must attest observer functions, quadrature weights and
/// material interpolation. This type carries real wavelength and matching
/// function values, not an RGB band guess.
#[derive(Clone, Copy, Debug)]
pub struct SpectralNode {
    pub wavelength: WavelengthNm,
    pub observer_xyz: [f64; 3],
}

/// All emitter samples already contain their radiance quadrature weights.
/// A grid cannot silently reinterpret a three-line emitter on other wavelengths.
pub fn render_sampled(
    source: &str,
    bindings: &BTreeMap<String, LineSurface>,
    grid: &[SpectralNode],
    width: u32,
    height: u32,
    samples: u32,
) -> Result<LineImage, String> {
    render_sampled_quality(
        source,
        bindings,
        grid,
        width,
        height,
        samples,
        SpectralQuality::default(),
    )
}

/// Deterministic area quadrature and visible-normal facet counts, both
/// explicit powers of two. No postprocessing or fictitious rough blur.
#[derive(Clone, Copy, Debug)]
pub struct SpectralQuality {
    pub area_samples: u32,
    pub facets: u32,
    pub area_cache_entries: usize,
}
impl Default for SpectralQuality {
    fn default() -> Self {
        Self {
            area_samples: 16,
            facets: 16,
            area_cache_entries: 262144,
        }
    }
}

pub fn render_sampled_quality(
    source: &str,
    bindings: &BTreeMap<String, LineSurface>,
    grid: &[SpectralNode],
    width: u32,
    height: u32,
    samples: u32,
    quality: SpectralQuality,
) -> Result<LineImage, String> {
    render_sampled_quality_admitted(
        source,
        bindings,
        grid,
        [width, height],
        samples,
        quality,
        #[cfg(test)]
        None,
    )
}

fn render_sampled_quality_admitted(
    source: &str,
    bindings: &BTreeMap<String, LineSurface>,
    grid: &[SpectralNode],
    extent: [u32; 2],
    samples: u32,
    quality: SpectralQuality,
    #[cfg(test)] scope: Option<&TestSpecimenMeshScope<'_>>,
) -> Result<LineImage, String> {
    let [width, height] = extent;
    if !quality.area_samples.is_power_of_two()
        || quality.area_samples > 1024
        || !quality.facets.is_power_of_two()
        || quality.facets > 1024
        || quality.area_cache_entries > 4194304
    {
        return Err(
            "explicit powers-of-two spectral quadrature quality must be at most 1024".into(),
        );
    }
    validate_spectral_grid(bindings, grid)?;
    crate::validate_canvas(width, height)?;
    if !matches!(samples, 1 | 4) {
        return Err("samples must be 1 or 4".into());
    }
    let doc: serde_json::Value = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if doc.get("environment").is_some() {
        return Err("line pilot disallows RGB environment".into());
    }
    let cache = Arc::new(AreaGeometryCache::new(quality.area_cache_entries));
    let n = (width * height) as usize;
    let mut xyz = vec![[0.; 3]; n];
    for (band, node) in grid.iter().enumerate() {
        let cmf = node.observer_xyz;
        #[cfg(not(test))]
        let mut scene = Scene::parse(source)?;
        #[cfg(test)]
        let mut scene = if let Some(scope) = scope {
            Scene::parse_with_assets(
                source,
                &mut crate::scene::MeshCache::default(),
                Some(scope.assets),
            )?
        } else {
            Scene::parse(source)?
        };
        #[cfg(not(test))]
        configure(
            &mut scene,
            bindings,
            band,
            node.wavelength,
            grid.len(),
            quality,
        )?;
        #[cfg(test)]
        configure_admitted(
            &mut scene,
            bindings,
            band,
            node.wavelength,
            grid.len(),
            quality,
            scope,
        )?;
        if quality.area_cache_entries != 0 && scene.direct_emissive_planes.is_some() {
            scene.spectral_area_cache = Some(Arc::clone(&cache));
        }
        let (frame, _) = scene.trace(width, height, None, samples, None, None)?;
        for (pixel, linear) in xyz.iter_mut().zip(frame.color) {
            if linear.iter().any(|v| !v.is_finite() || *v < 0.)
                || linear[0] != linear[1]
                || linear[1] != linear[2]
            {
                return Err("nonfinite or nonscalar contribution on native spectral path".into());
            }
            for k in 0..3 {
                pixel[k] += f64::from(linear[0]) * cmf[k];
            }
        }
    }
    let mut rgba = Vec::with_capacity(n * 4);
    let mut clipped_pixels = 0;
    for &[x, y, z] in &xyz {
        // IEC 61966-2-1 sRGB matrix (D65); gamut clipping only for display.
        let rgb = [
            3.2406 * x - 1.5372 * y - 0.4986 * z,
            -0.9689 * x + 1.8758 * y + 0.0415 * z,
            0.0557 * x - 0.2040 * y + 1.0570 * z,
        ];
        clipped_pixels += usize::from(rgb.iter().any(|v| !(0.0..=1.0).contains(v)));
        rgba.extend_from_slice(&crate::encode_pixel(rgb.map(|v| v.clamp(0., 1.) as f32)));
    }
    Ok(LineImage {
        xyz,
        rgba,
        clipped_pixels,
        area_cache_hits: cache.hits.load(Ordering::Relaxed),
        area_cache_misses: cache.misses.load(Ordering::Relaxed),
    })
}

fn validate_spectral_grid(
    bindings: &BTreeMap<String, LineSurface>,
    grid: &[SpectralNode],
) -> Result<(), String> {
    if grid.is_empty()
        || grid.len() > 471
        || grid
            .windows(2)
            .any(|p| p[0].wavelength.value() >= p[1].wavelength.value())
        || grid.iter().any(|n| {
            !(360.0..=830.0).contains(&n.wavelength.value())
                || n.observer_xyz
                    .iter()
                    .any(|c| !c.is_finite() || !(0.0..=2.0).contains(c))
        })
    {
        return Err("invalid ordered visible spectral quadrature".into());
    }
    if bindings
        .values()
        .any(|v| matches!(v, LineSurface::Emitter { .. }))
        && (grid.len() != 3
            || grid
                .iter()
                .zip(LINES)
                .any(|(a, (w, c))| a.wavelength.value() != w || a.observer_xyz != c))
    {
        return Err("three-line source requires exact original observer grid".into());
    }
    Ok(())
}

pub mod capture;

#[cfg(test)]
mod tests {
    use super::*;
    fn source(id: u64) -> SourceRef {
        SourceRef::new(id, SourceKind::Hypothesis).unwrap()
    }
    fn medium(metal: bool) -> SpectralMedium {
        let bands = LINES
            .iter()
            .enumerate()
            .map(|(i, (w, _))| {
                let wave = WavelengthNm::new(*w).unwrap();
                let index =
                    RefractiveIndex::new(if metal { [0.47, 0.82, 1.30][i] } else { 1.5 }).unwrap();
                if metal {
                    BandSample::opaque_conductor(wave, index, [4.84, 5.99, 7.11][i]).unwrap()
                } else {
                    BandSample::dielectric(
                        wave,
                        index,
                        Attenuation::AbsorptionOnly(PerMetre::new(0.2).unwrap()),
                    )
                }
            })
            .collect();
        SpectralMedium::new(1, source(1), bands).unwrap()
    }
    fn scene(metal: bool) -> String {
        serde_json::json!({"version":"2",
            "camera":{"kind":"perspective","position":[0,0,3],"target":[0,0,0],"near":0.1,"far":10,"fov":30},
            "lights":[],
            "materials":[{"id":"surface","baseColor":[1,1,1],"roughness":0,
                "metallic":if metal {1}else{0}, "transmission":if metal{0}else{1},"ior":1.5},
                {"id":"source","baseColor":[0,0,0],"emissive":[1,1,1],"roughness":1}],
            "nodes":[{"id":"surface","material":"surface","primitive":{"kind":"box","width":1,"height":1,"depth":0.1}},
              {"id":"source","material":"source","position":[0,0,if metal{4}else{-2}],"primitive":{"kind":"box","width":2,"height":2,"depth":0.1}}]
        }).to_string()
    }
    #[test]
    fn native_line_pixels_match_independent_normal_incidence_and_chord() {
        for metal in [true, false] {
            let m = medium(metal);
            let bindings = BTreeMap::from([
                (
                    "surface".into(),
                    if metal {
                        LineSurface::SmoothOpaqueConductor(m.clone())
                    } else {
                        LineSurface::SmoothDielectric(m.clone())
                    },
                ),
                (
                    "source".into(),
                    LineSurface::Emitter {
                        source: source(2),
                        radiance: [0.3, 0.5, 0.8],
                    },
                ),
            ]);
            let r = render_lines(&scene(metal), &bindings, 1, 1, 1).unwrap();
            let mut xyz = [0.; 3];
            for (i, (_, cmf)) in LINES.iter().enumerate() {
                let n = m.bands()[i].index().value();
                let power = if metal {
                    let k = [4.84_f64, 5.99, 7.11][i];
                    ((n - 1.).powi(2) + k * k) / ((n + 1.).powi(2) + k * k)
                } else {
                    let f = ((1. - n) / (1. + n)).powi(2);
                    let a = (-0.2_f64 * 0.1).exp();
                    (1. - f).powi(2) * a / (1. - f * f * a * a)
                };
                for k in 0..3 {
                    xyz[k] += [0.3, 0.5, 0.8][i] * power * cmf[k];
                }
            }
            for (a, b) in r.xyz[0].into_iter().zip(xyz) {
                assert!((a - b).abs() < 2e-5, "{metal} {a} {b}");
            }
            let mut malformed = bindings.clone();
            malformed.remove("source");
            assert!(render_lines(&scene(metal), &malformed, 1, 1, 1).is_err());
            let mut doc: serde_json::Value = serde_json::from_str(&scene(metal)).unwrap();
            doc["lights"] = serde_json::json!([{"kind":"ambient","intensity":1}]);
            assert!(render_lines(&doc.to_string(), &bindings, 1, 1, 1).is_err());
            doc["lights"] = serde_json::json!([]);
            doc["nodes"][1]["position"] = serde_json::json!([0, 0, 0]);
            assert!(render_lines(&doc.to_string(), &bindings, 1, 1, 1).is_err());
        }
    }
    #[test]
    fn actual_native_dispersion_changes_pixels_with_identical_line_sources() {
        let doc = serde_json::json!({"version":"2",
            "camera":{"kind":"orthographic","position":[0,0,3],"target":[0,0,0],"near":0.1,"far":10,"left":-1.0,"right":1.0,"bottom":-0.5,"top":0.5},
            "lights":[],
            "materials":[{"id":"glass","baseColor":[1,1,1],"roughness":0,"transmission":1,"ior":1.518726},
                {"id":"source","baseColor":[0,0,0],"emissive":[1,1,1],"roughness":1}],
            "nodes":[{"id":"glass","material":"glass","primitive":{"kind":"sphere","radius":0.45}},
                {"id":"source","material":"source","position":[0.24,0,-1.7],"primitive":{"kind":"box","width":0.07,"height":3,"depth":0.01}}]
        }).to_string();
        let make = |indices: [f64; 3]| {
            let bands = LINES
                .iter()
                .zip(indices)
                .map(|((w, _), n)| {
                    BandSample::dielectric(
                        WavelengthNm::new(*w).unwrap(),
                        RefractiveIndex::new(n).unwrap(),
                        Attenuation::AbsorptionOnly(PerMetre::new(0.).unwrap()),
                    )
                })
                .collect();
            BTreeMap::from([
                (
                    "glass".into(),
                    LineSurface::SmoothDielectric(
                        SpectralMedium::new(1, source(1), bands).unwrap(),
                    ),
                ),
                (
                    "source".into(),
                    LineSurface::Emitter {
                        source: source(2),
                        radiance: [0.3, 0.5, 0.8],
                    },
                ),
            ])
        };
        // Same emitter data, source, geometry, camera and energy conversion:
        // only physical refractive index varies across the three lines.
        let a = render_lines(&doc, &make([1.526668, 1.518726, 1.514514]), 256, 128, 1).unwrap();
        let b = render_lines(&doc, &make([1.518726; 3]), 256, 128, 1).unwrap();
        let mut changed = 0;
        let mut max_y = 0_f64;
        let mut max_xyz = 0_f64;
        for (lhs, rhs) in a.xyz.iter().zip(&b.xyz) {
            let off = lhs
                .iter()
                .zip(rhs)
                .map(|(x, y)| (x - y).abs())
                .fold(0., f64::max);
            changed += usize::from(off > 1e-5);
            max_xyz = max_xyz.max(off);
            max_y = max_y.max((lhs[1] - rhs[1]).abs());
        }
        println!(
            "native dispersion-only ablation: {changed}/{} changed XYZ pixels, max absolute XYZ {max_xyz}, max Y {max_y}",
            a.xyz.len()
        );
        assert!(changed > 100 && max_xyz > 0.1);
    }
    #[test]
    fn native_opaque_conductor_does_not_transmit_the_same_rear_source_as_glass() {
        let mut measured = [0.; 2];
        for (i, metal) in [true, false].into_iter().enumerate() {
            let m = medium(metal);
            let bindings = BTreeMap::from([
                (
                    "surface".into(),
                    if metal {
                        LineSurface::SmoothOpaqueConductor(m)
                    } else {
                        LineSurface::SmoothDielectric(m)
                    },
                ),
                (
                    "source".into(),
                    LineSurface::Emitter {
                        source: source(2),
                        radiance: [0.3, 0.5, 0.8],
                    },
                ),
            ]);
            let mut doc: serde_json::Value = serde_json::from_str(&scene(metal)).unwrap();
            doc["nodes"][1]["position"] = serde_json::json!([0, 0, -2]);
            let frame = render_lines(&doc.to_string(), &bindings, 1, 1, 1).unwrap();
            measured[i] = frame.xyz[0][1];
        }
        println!(
            "identical rear source Y: conductor {}, glass {}",
            measured[0], measured[1]
        );
        assert_eq!(measured[0], 0.);
        assert!(measured[1] > 0.5);
    }
    #[test]
    fn native_rough_conductor_matches_independent_single_scatter_hemisphere_integral() {
        let m = medium(true);
        let bindings = BTreeMap::from([
            (
                "surface".into(),
                LineSurface::SingleScatterRoughConductor(m.clone()),
            ),
            (
                "source".into(),
                LineSurface::Emitter {
                    source: source(2),
                    radiance: [0.3, 0.5, 0.8],
                },
            ),
        ]);
        let mut doc: serde_json::Value = serde_json::from_str(&scene(true)).unwrap();
        doc["camera"] = serde_json::json!({"kind":"orthographic","position":[0,0,3],"target":[0,0,0],"near":0.1,"far":10,"left":-0.2,"right":0.2,"bottom":-0.2,"top":0.2});
        doc["materials"][0]["roughness"] = serde_json::json!(0.6);
        doc["nodes"][1]["primitive"]["width"] = serde_json::json!(100.);
        doc["nodes"][1]["primitive"]["height"] = serde_json::json!(100.);
        let image = render_lines(&doc.to_string(), &bindings, 64, 64, 1).unwrap();
        let actual: [f64; 3] =
            [0, 1, 2].map(|i| image.xyz.iter().map(|p| p[i]).sum::<f64>() / image.xyz.len() as f64);
        let mut expected = [0.; 3];
        let alpha = 0.36_f64;
        for (i, (_, cmf)) in LINES.iter().enumerate() {
            let band = m.bands()[i];
            // Independent uniform cos(theta) integration of D*F*G2/(4 cos_i cos_o)
            // times cos_o, over the hemisphere at normal incidence. Native
            // solver samples VNDF instead. Finite emitter edge is excluded by a
            // small tolerance, not declared to be an infinite sky.
            let mut integral = 0.;
            for j in 0..20000 {
                let c = (f64::from(j) + 0.5) / 20000.;
                let ch = ((1. + c) / 2.).sqrt();
                let h = V::new((1. - ch * ch).sqrt(), 0., ch);
                let r = conductor_half_space_boundary(
                    spectral_air(band.wavelength()),
                    band,
                    [0., 0., -1.],
                    h.to_array(),
                )
                .unwrap()
                .reflected;
                let distribution = alpha * alpha
                    / (std::f64::consts::PI * (1. + ch * ch * (alpha * alpha - 1.)).powi(2));
                let g = 2. * c / (c + (alpha * alpha + (1. - alpha * alpha) * c * c).sqrt());
                integral += r * distribution * g * std::f64::consts::TAU / 4. / 20000.;
            }
            assert!((0.0..1.0).contains(&integral));
            for k in 0..3 {
                expected[k] += integral * [0.3, 0.5, 0.8][i] * cmf[k];
            }
        }
        println!(
            "rough conductor native mean XYZ {actual:?}; independent single-scatter integral {expected:?}"
        );
        for (a, b) in actual.into_iter().zip(expected) {
            assert!((a - b).abs() < 0.015, "{a} {b}");
        }
    }
    #[test]
    fn native_lambertian_area_source_agrees_independent_metric_integral_and_occlusion() {
        let grid = LINES
            .iter()
            .map(|(w, c)| SpectralNode {
                wavelength: WavelengthNm::new(*w).unwrap(),
                observer_xyz: *c,
            })
            .collect::<Vec<_>>();
        let mut doc = serde_json::json!({"version":"2",
            "camera":{"kind":"orthographic","position":[0,1,0],"target":[0,0,0],"up":[0,0,1],"near":0.1,"far":10,"left":-0.1,"right":0.1,"bottom":-0.1,"top":0.1},
            "lights":[],
            "materials":[{"id":"receiver","baseColor":[1,1,1],"roughness":1},{"id":"source","emissive":[1,1,1],"roughness":1},{"id":"black","baseColor":[0,0,0],"roughness":1}],
            "nodes":[{"id":"receiver","material":"receiver","primitive":{"kind":"plane","width":4,"depth":4}},
                {"id":"source","material":"source","position":[0,2.5,0],"rotation":[180,0,0],"primitive":{"kind":"plane","width":2,"depth":2}}]
        });
        let rho = [0.2, 0.5, 0.8];
        let power = [0.3, 0.5, 0.8];
        let bindings = BTreeMap::from([
            (
                "receiver".into(),
                LineSurface::Lambertian {
                    source: source(1),
                    reflectance: rho.to_vec(),
                },
            ),
            (
                "source".into(),
                LineSurface::SampledEmitter {
                    source: source(2),
                    radiance: power.to_vec(),
                },
            ),
        ]);
        let render = |doc: &serde_json::Value, bindings: &BTreeMap<_, _>, area| {
            render_sampled_quality(
                &doc.to_string(),
                bindings,
                &grid,
                1,
                1,
                1,
                SpectralQuality {
                    area_samples: area,
                    facets: 16,
                    area_cache_entries: 64,
                },
            )
        };
        let mut projected = 0.;
        let n = 512;
        for i in 0..n {
            for j in 0..n {
                let x = (f64::from(i) + 0.5) * 2. / f64::from(n) - 1.;
                let z = (f64::from(j) + 0.5) * 2. / f64::from(n) - 1.;
                projected += 6.25 / (6.25 + x * x + z * z).powi(2) * 4. / f64::from(n * n);
            }
        }
        let mut expected = [0.; 3];
        for (i, (_, cmf)) in LINES.iter().enumerate() {
            for k in 0..3 {
                expected[k] += rho[i] * power[i] * cmf[k] * projected / std::f64::consts::PI;
            }
        }
        let mut last_error = f64::INFINITY;
        for quality in [16, 64, 256, 1024] {
            let frame = render(&doc, &bindings, quality).unwrap();
            let error = frame.xyz[0]
                .into_iter()
                .zip(expected)
                .map(|(a, b)| (a - b).abs())
                .fold(0., f64::max);
            println!(
                "Lambertian direct area {quality}: native XYZ {:?}, error {error}, projected angle {projected}",
                frame.xyz[0]
            );
            assert!(error < last_error);
            last_error = error;
        }
        assert!(last_error < 0.0001);
        let mut zero_first = bindings.clone();
        zero_first.insert(
            "source".into(),
            LineSurface::SampledEmitter {
                source: source(2),
                radiance: vec![0., 0.5, 0.8],
            },
        );
        let cached = render(&doc, &zero_first, 64).unwrap();
        let uncached = render_sampled_quality(
            &doc.to_string(),
            &zero_first,
            &grid,
            1,
            1,
            1,
            SpectralQuality {
                area_samples: 64,
                facets: 16,
                area_cache_entries: 0,
            },
        )
        .unwrap();
        assert_eq!(cached.xyz, uncached.xyz);
        assert_eq!(cached.rgba, uncached.rgba);
        assert_eq!((cached.area_cache_hits, cached.area_cache_misses), (2, 1));
        assert!(cached.xyz[0][1] > 0.);
        // Full blocker above the orthographic camera, hence no primary hit mutation.
        doc["nodes"].as_array_mut().unwrap().push(serde_json::json!({"id":"blocker","material":"black","position":[0,1.8,0],"primitive":{"kind":"box","width":3,"height":0.1,"depth":3}}));
        let mut blocked = bindings.clone();
        blocked.insert("blocker".into(), LineSurface::Black);
        assert_eq!(render(&doc, &blocked, 64).unwrap().xyz[0], [0.; 3]);
        let mut invalid = bindings.clone();
        invalid.insert(
            "receiver".into(),
            LineSurface::Lambertian {
                source: source(1),
                reflectance: vec![0.2, 1.1, 0.8],
            },
        );
        doc["nodes"].as_array_mut().unwrap().pop();
        assert!(render(&doc, &invalid, 64).is_err());
    }
    #[test]
    fn native_rough_area_highlight_matches_independent_quadrature_without_double_count() {
        let grid = LINES
            .iter()
            .map(|(w, c)| SpectralNode {
                wavelength: WavelengthNm::new(*w).unwrap(),
                observer_xyz: *c,
            })
            .collect::<Vec<_>>();
        let m = medium(true);
        let powers = [0.3, 0.5, 0.8];
        let alpha = 0.36f64;
        let mut doc: serde_json::Value = serde_json::from_str(&scene(true)).unwrap();
        doc["materials"][0]["roughness"] = serde_json::json!(0.6);
        doc["nodes"][1] = serde_json::json!({"id":"source","material":"source","position":[0,0,4],
            "rotation":[0,180,0],"primitive":{"kind":"quad","width":4,"height":4}});
        doc["nodes"].as_array_mut().unwrap().push(serde_json::json!({"id":"dummy","material":"source","position":[20,0,0],"primitive":{"kind":"box","width":0.1,"height":0.1,"depth":0.1}}));
        let bindings = BTreeMap::from([
            (
                "surface".into(),
                LineSurface::SingleScatterRoughConductor(m.clone()),
            ),
            (
                "source".into(),
                LineSurface::SampledEmitter {
                    source: source(2),
                    radiance: powers.to_vec(),
                },
            ),
            (
                "dummy".into(),
                LineSurface::Lambertian {
                    source: source(3),
                    reflectance: vec![0.; 3],
                },
            ),
        ]);
        // Independent source-area integral: finite panel at z=4, surface z=.05.
        let z = 3.95_f64;
        let mut expected = [0.; 3];
        let resolution = 512;
        for (i, (_, cmf)) in LINES.iter().enumerate() {
            let band = m.bands()[i];
            let mut sum = 0.;
            for x in 0..resolution {
                for y in 0..resolution {
                    let u = (f64::from(x) + 0.5) * 4. / f64::from(resolution) - 2.;
                    let v = (f64::from(y) + 0.5) * 4. / f64::from(resolution) - 2.;
                    let r2 = u * u + v * v + z * z;
                    let c = z / r2.sqrt();
                    let ch = ((1. + c) / 2.).sqrt();
                    let h = V::new((1. - ch * ch).sqrt(), 0., ch);
                    let r = conductor_half_space_boundary(
                        spectral_air(band.wavelength()),
                        band,
                        [0., 0., -1.],
                        h.to_array(),
                    )
                    .unwrap()
                    .reflected;
                    let distribution = alpha * alpha
                        / (std::f64::consts::PI * (1. + ch * ch * (alpha * alpha - 1.)).powi(2));
                    let g = 2. * c / (c + (alpha * alpha + (1. - alpha * alpha) * c * c).sqrt());
                    let brdf = r * distribution * g / (4. * c);
                    sum += brdf * c * c / r2 * 16. / f64::from(resolution * resolution);
                }
            }
            for k in 0..3 {
                expected[k] += sum * powers[i] * cmf[k];
            }
        }
        let draw = |facets| {
            render_sampled_quality(
                &doc.to_string(),
                &bindings,
                &grid,
                1,
                1,
                1,
                SpectralQuality {
                    area_samples: 1024,
                    facets,
                    area_cache_entries: 64,
                },
            )
            .unwrap()
        };
        let a = draw(16);
        let b = draw(256);
        assert_eq!(
            a.xyz, b.xyz,
            "all direct-source hits must be excluded from VNDF complement"
        );
        println!(
            "rough direct rectangle native XYZ {:?} vs independent {expected:?}; facet 16/256 identical",
            a.xyz[0]
        );
        for (p, q) in a.xyz[0].into_iter().zip(expected) {
            assert!((p - q).abs() < 0.0002, "{p} {q}");
        }
    }
}

#[cfg(test)]
#[path = "usgs_measured_reflectance_witness.rs"]
mod usgs_measured_reflectance_witness;

#[cfg(test)]
#[path = "indirect_diffuse_witness_tests.rs"]
mod indirect_diffuse_witness_tests;
