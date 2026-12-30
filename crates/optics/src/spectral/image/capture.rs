//! Opt-in native source admission and transport data; no renderer switch.
use super::*;

/// A source-admitted analytic spectral frame for the shared GPU transport.
/// These are native SceneV2 records, not an inverse of RGB or visibility pixels.
/// Each row is f64 until the host explicitly produces f32 high/low words.
/// The GPU host must verify its device limits and complete all tiles before
/// reporting a frame. This value does not claim that a GPU ran.
#[derive(Clone, Debug)]
pub struct PreparedAnalyticSpectralCapture {
    pub source_sha256: [u8; 32],
    pub extent: [u32; 2],
    pub quality: SpectralQuality,
    pub object_names: Vec<String>,
    /// Metric native position, extents, orientation and explicit law.
    pub objects: Vec<[f64; 16]>,
    /// Legacy optical columns zero: actual per-owner table is authoritative.
    pub bands: Vec<[f64; 8]>,
    /// Owner-major, wavelength-minor, matching GPU MaterialBand layout.
    pub materials: Vec<[f64; 8]>,
    /// Eye, forward, right, up; then tan, near, far, numerical ray bias.
    pub camera: [[f64; 4]; 5],
    /// Original provenance retained (not flattened to a color).
    pub bindings: BTreeMap<String, LineSurface>,
}

/// Explicit opt-in analytic transport only. Meshes, textures, animation,
/// unsupported quality, direct environment and partial CLUS hits are not
/// silently substituted. Legacy render_sampled_quality limits are unchanged.
pub fn prepare_analytic_gpu(
    source: &str,
    bindings: &BTreeMap<String, LineSurface>,
    grid: &[SpectralNode],
    extent: [u32; 2],
    samples: u32,
    quality: SpectralQuality,
) -> Result<PreparedAnalyticSpectralCapture, String> {
    prepare_gpu_admitted(
        source,
        bindings,
        grid,
        extent,
        samples,
        quality,
        #[cfg(test)]
        None,
    )
}
fn prepare_gpu_admitted(
    source: &str,
    bindings: &BTreeMap<String, LineSurface>,
    grid: &[SpectralNode],
    extent: [u32; 2],
    samples: u32,
    quality: SpectralQuality,
    #[cfg(test)] scope: Option<&TestSpecimenMeshScope<'_>>,
) -> Result<PreparedAnalyticSpectralCapture, String> {
    use sha2::{Digest, Sha256};
    let [width, height] = extent;
    if !(1..=4096).contains(&width)
        || !(1..=4096).contains(&height)
        || samples != 1
        || !matches!(quality.area_samples, 16 | 32 | 64)
        || !matches!(quality.facets, 16 | 32)
        || quality.area_cache_entries > 4194304
    {
        return Err("unsupported explicit spectral GPU extent or quality".into());
    }
    validate_spectral_grid(bindings, grid)?;
    if grid.len() > 64 {
        return Err("spectral GPU supports at most 64 admitted bands".into());
    }
    let doc: serde_json::Value = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if doc.get("environment").is_some() {
        return Err("spectral GPU disallows RGB environment".into());
    }
    let load = || {
        #[cfg(test)]
        if let Some(scope) = scope {
            return Scene::parse_with_assets(
                source,
                &mut crate::scene::MeshCache::default(),
                Some(scope.assets),
            );
        }
        Scene::parse(source)
    };
    let mut scene = load()?;
    if scene.objects.is_empty() || scene.objects.len() > 64 || scene.camera.ortho.is_some() {
        return Err("unsupported analytic GPU object count or camera".into());
    }
    let mut an_objects = Vec::new();
    let mut materials = vec![[0.; 8]; scene.objects.len() * grid.len()];
    let names = scene
        .objects
        .iter()
        .map(|o| o.name.clone())
        .collect::<Vec<_>>();
    for (band, node) in grid.iter().enumerate() {
        // The native CPU admission is shared. No second interpretation of
        // geometry, material topology, separated media or source bindings.
        scene = load()?;
        configure_admitted(
            &mut scene,
            bindings,
            band,
            node.wavelength,
            grid.len(),
            quality,
            #[cfg(test)]
            scope,
        )?;
        for (i, o) in scene.objects.iter().enumerate() {
            let shape = match o.shape {
                Shape::Sphere => 1.,
                Shape::Box => 2.,
                Shape::Plane => 3.,
                #[cfg(test)]
                Shape::Mesh if scope.is_some_and(|s| s.names.contains(&o.name)) => 6.,
                _ => return Err("unsupported spectral GPU shape".into()),
            };
            let (law, rho, eta, k, absorption, emission) = match &bindings[&o.name] {
                LineSurface::Black => (0., 0., 0., 0., 0., 0.),
                LineSurface::Emitter { .. } | LineSurface::SampledEmitter { .. } => {
                    // GPU direct source integration is qualified for planes.
                    if o.shape != Shape::Plane {
                        return Err("spectral GPU requires actual planar emitters".into());
                    }
                    (1., 0., 0., 0., 0., o.surface.emission.x)
                }
                LineSurface::SmoothDielectric(_) => {
                    (2., 0., o.surface.ior, 0., o.surface.absorption.x, 0.)
                }
                LineSurface::SmoothOpaqueConductor(_)
                | LineSurface::SingleScatterRoughConductor(_) => {
                    let Law::Conductor { index, k } = scene.spectral_conductors[i]
                        .ok_or("missing native conductor band")?
                        .law
                    else {
                        return Err("wrong native spectral conductor law".into());
                    };
                    let law = if matches!(
                        &bindings[&o.name],
                        LineSurface::SingleScatterRoughConductor(_)
                    ) {
                        4.
                    } else {
                        3.
                    };
                    (law, 0., index.value(), k, 0., 0.)
                }
                LineSurface::Lambertian { .. } => (
                    5.,
                    {
                        #[cfg(test)]
                        if scope
                            .and_then(|s| s.phase)
                            .is_some_and(|p| p.name == o.name)
                        {
                            // Explicit heterogeneous owner has no uniform spectrum; all
                            // material rows are bound to actual source face phase.
                            0.
                        } else {
                            scene.spectral_diffuse[i].ok_or("missing native diffuse band")?
                        }
                        #[cfg(not(test))]
                        scene.spectral_diffuse[i].ok_or("missing native diffuse band")?
                    },
                    0.,
                    0.,
                    0.,
                    0.,
                ),
            };
            let p = o.position;
            let h = o.half;
            let q = o.rotation;
            let min = if shape == 6. { 1e-6 } else { 0.005 };
            if h.to_array().iter().any(|v| !(min..=100.0).contains(v)) {
                return Err("unsupported analytic GPU half extent".into());
            }
            let object = [
                p.x,
                p.y,
                p.z,
                shape,
                h.x,
                h.y,
                h.z,
                law,
                q.x,
                q.y,
                q.z,
                q.w,
                0.,
                o.surface.roughness,
                0.,
                f64::from(u8::from(o.surface.two_sided)),
            ];
            if object
                .iter()
                .any(|v| !v.is_finite() || v.abs() > f64::from(f32::MAX))
            {
                return Err("nonfinite analytic GPU object".into());
            }
            if band == 0 {
                an_objects.push(object);
            } else if object != an_objects[i] {
                return Err("spectral law changes native geometry".into());
            }
            let row = [
                rho,
                eta,
                k,
                absorption,
                emission,
                // Only compensated dielectric transport consumes an eta residual.
                // The qualified conductor law explicitly accepts f32 n,k.
                if law == 2. {
                    eta - f64::from(eta as f32)
                } else {
                    0.
                },
                0.,
                0.,
            ];
            if row.iter().any(|v| !v.is_finite())
                || eta > 10.
                || k > 20.
                || absorption > 1e6
                || emission > 1e6
            {
                return Err("unsupported material bandwidth for GPU".into());
            }
            materials[i * grid.len() + band] = row;
        }
    }
    let c = &scene.camera;
    let vec4 = |v: V| [v.x, v.y, v.z, 0.];
    let camera = [
        vec4(c.eye),
        vec4(c.forward),
        vec4(c.right),
        vec4(c.up),
        [c.tan, c.near, c.far, crate::trace::BIAS],
    ];
    let bands = grid
        .iter()
        .map(|b| {
            [
                0.,
                0.,
                0.,
                0.,
                b.observer_xyz[0],
                b.observer_xyz[1],
                b.observer_xyz[2],
                b.wavelength.value(),
            ]
        })
        .collect();
    Ok(PreparedAnalyticSpectralCapture {
        source_sha256: Sha256::digest(source.as_bytes()).into(),
        extent,
        quality,
        object_names: names,
        objects: an_objects,
        bands,
        materials,
        camera,
        bindings: bindings.clone(),
    })
}

/// Deliberately test-only exact specimen admission. Not an arbitrary mesh
/// renderer: phase source, catalogue digest and real native leaf ordinal
/// must have been certified by the specimen witness before this is called.
/// The packed BVH is intentionally not manufactured here.
#[cfg(test)]
pub(super) struct MeasuredGeometryIdentity<'a> {
    pub asset_id: &'a str,
    pub expected_digest: [u8; 32],
    pub source_ordinals: &'a [u32],
    pub canonical_sources: &'a [u32],
}
#[cfg(test)]
pub(super) fn prepare_test_measured_gpu(
    source: &str,
    bindings: &BTreeMap<String, LineSurface>,
    grid: &[SpectralNode],
    extent: [u32; 2],
    quality: SpectralQuality,
    scope: &TestSpecimenMeshScope<'_>,
    identity: MeasuredGeometryIdentity<'_>,
) -> Result<serde_json::Value, String> {
    let MeasuredGeometryIdentity {
        asset_id,
        expected_digest,
        source_ordinals,
        canonical_sources,
    } = identity;
    let revisions = scope.assets.revisions().collect::<Vec<_>>();
    if revisions.len() != 1 || revisions[0].0 != asset_id || *revisions[0].1 != expected_digest {
        return Err("measured capture catalogue digest mismatch".into());
    }
    let phase = scope
        .phase
        .ok_or("measured capture needs exact phase table")?;
    let mut packet = prepare_gpu_admitted(source, bindings, grid, extent, 1, quality, Some(scope))?;
    if packet.objects.iter().any(|r| !matches!(r[7], 0. | 1. | 5.)) {
        return Err("measured mesh GPU profile refuses mixed specular transport".into());
    }
    let owner = packet
        .object_names
        .iter()
        .position(|o| o == &phase.name)
        .ok_or("missing measured owner")?;
    if packet.objects.iter().filter(|r| r[3] == 6.).count() != 1
        || packet.objects[owner][3] != 6.
        || source_ordinals.len() != phase.rows.len()
        || canonical_sources.len() != phase.rows.len()
    {
        return Err("measured mesh owner/source identity mismatch".into());
    }
    let mut map = Vec::with_capacity(phase.rows.len());
    let mut seen = BTreeSet::new();
    for (leaf, (&(canonical, slot), &source)) in phase.rows.iter().zip(source_ordinals).enumerate()
    {
        if canonical_sources.get(canonical as usize) != Some(&source) {
            return Err("authored source face changed".into());
        }
        if !seen.insert(source) {
            return Err("duplicate authored source face".into());
        }
        map.push([leaf as u32, canonical, source, slot as u32]);
    }
    for (slot, rho) in phase.rho.iter().enumerate() {
        for (i, &r) in rho.iter().enumerate() {
            let (eta, alpha) = phase
                .layered
                .as_ref()
                .map_or((0., 0.), |p| (p.eta[slot][i], p.alpha));
            packet
                .materials
                .push([r, eta, 0., 0., 0., 0., (owner + 1) as f64, alpha]);
        }
    }
    let hex = |a: &[u8; 32]| a.iter().map(|b| format!("{b:02x}")).collect::<String>();
    Ok(
        serde_json::json!({"sourceSHA256":hex(&packet.source_sha256),"assetID":asset_id,
        "assetSHA256":hex(&expected_digest),"extent":extent,"quality":{"areaSamples":quality.area_samples,"facets":quality.facets},
        "names":packet.object_names,"objects":packet.objects,"bands":packet.bands,"materials":packet.materials,
        "camera":packet.camera,"phaseOwner":owner,"phaseCount":phase.rho.len(),
        "nativeLeafCanonicalSourceSlot":map,"layered":phase.layered.is_some()}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_capture_refuses_instead_of_changing_extent_or_law() {
        let doc = serde_json::json!({"version":"2",
            "camera":{"kind":"perspective","position":[0,0,3],"target":[0,0,0],"near":0.1,"far":10,"fov":30},
            "lights":[],
            "materials":[{"id":"surface","baseColor":[1,1,1],"roughness":1},
                {"id":"source","baseColor":[0,0,0],"emissive":[1,1,1],"roughness":1}],
            "nodes":[{"id":"surface","material":"surface","primitive":{"kind":"box","width":1,"height":1,"depth":0.1}},
              {"id":"source","material":"source","position":[0,0,4],"rotation":[0,180,0],"primitive":{"kind":"quad","width":4,"height":4}}]
        });
        let src = SourceRef::new(1, SourceKind::Hypothesis).unwrap();
        let bindings = BTreeMap::from([
            (
                "surface".into(),
                LineSurface::Lambertian {
                    source: src,
                    reflectance: vec![0.2, 0.3, 0.4],
                },
            ),
            (
                "source".into(),
                LineSurface::Emitter {
                    source: src,
                    radiance: [0.3, 0.5, 0.8],
                },
            ),
        ]);
        let grid = LINES
            .iter()
            .map(|(w, c)| SpectralNode {
                wavelength: WavelengthNm::new(*w).unwrap(),
                observer_xyz: *c,
            })
            .collect::<Vec<_>>();
        let q = SpectralQuality::default();
        let source = doc.to_string();
        let capture = prepare_analytic_gpu(&source, &bindings, &grid, [1920, 1080], 1, q).unwrap();
        assert_eq!(capture.extent, [1920, 1080]);
        assert_eq!(
            capture.object_names,
            ["source".to_string(), "surface".to_string()]
        );
        assert_eq!(capture.materials[0], [0., 0., 0., 0., 0.3, 0., 0., 0.]);
        assert_eq!(capture.materials[3], [0.2, 0., 0., 0., 0., 0., 0., 0.]);
        assert_eq!(capture.bands[0][0..4], [0.; 4]);
        assert!(prepare_analytic_gpu(&source, &bindings, &grid, [4097, 1080], 1, q).is_err());
        assert!(prepare_analytic_gpu(&source, &bindings, &grid, [1920, 1080], 4, q).is_err());
        assert!(
            prepare_analytic_gpu(
                &source,
                &bindings,
                &grid,
                [1920, 1080],
                1,
                SpectralQuality {
                    area_samples: 128,
                    ..q
                }
            )
            .is_err()
        );
        let mut missing = bindings.clone();
        missing.remove("source");
        assert!(prepare_analytic_gpu(&source, &missing, &grid, [64, 36], 1, q).is_err());
        let mut bad = doc.clone();
        bad["environment"] = serde_json::json!({});
        assert!(prepare_analytic_gpu(&bad.to_string(), &bindings, &grid, [64, 36], 1, q).is_err());
        assert!(render_sampled_quality(&source, &bindings, &grid, 1920, 1080, 1, q).is_err());
    }
}
