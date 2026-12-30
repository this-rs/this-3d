//! Native bounded one-bounce optical witness, test-only. No media/device parameters,
//! no production renderer, no photoreal claim; source is unit radiance.
use super::*;
use crate::trace::Ray;

fn fixture(blocked: bool) -> String {
    let mut doc = serde_json::json!({"version":"2",
    "camera":{"kind":"perspective","position":[0.1,0,1],"target":[0,0,1],"near":0.001,"far":10,"fov":30},
    "lights":[],
    "materials":[{"id":"matte","baseColor":[1,1,1],"roughness":1},
                 {"id":"lamp","baseColor":[0,0,0],"emissive":[1,1,1],"roughness":1},
                 {"id":"black","baseColor":[0,0,0],"roughness":1}],
    "nodes":[
        {"id":"reflector","position":[1,0,0],"primitive":{"kind":"quad","width":1,"height":1},"material":"matte"},
        {"id":"receiver","position":[0,0,0.75],"rotation":[0,90,0],"primitive":{"kind":"quad","width":1,"height":1},"material":"matte"},
        {"id":"lamp","position":[1,0,0.7],"rotation":[0,180,0],"primitive":{"kind":"quad","width":0.8,"height":0.8},"material":"lamp"}
    ]});
    if blocked {
        doc["nodes"].as_array_mut().unwrap().push(serde_json::json!(
            {"id":"blocker","position":[0.25,0,0.65],"rotation":[0,-90,0],
             "primitive":{"kind":"quad","width":0.6,"height":1.2},"material":"black"}));
    }
    doc.to_string()
}
fn run(blocked: bool, dark: bool, z: f64, band: usize) -> (f64, f64, usize) {
    let source = |id| SourceRef::new(id, SourceKind::Hypothesis).unwrap();
    let mut bindings = BTreeMap::from([
        (
            "reflector".into(),
            LineSurface::Lambertian {
                source: source(1),
                reflectance: if dark {
                    vec![0.; 3]
                } else {
                    vec![0.1, 0.2, 0.7]
                },
            },
        ),
        (
            "receiver".into(),
            LineSurface::Lambertian {
                source: source(2),
                reflectance: vec![0.7; 3],
            },
        ),
        (
            "lamp".into(),
            LineSurface::SampledEmitter {
                source: source(3),
                radiance: vec![1.; 3],
            },
        ),
    ]);
    if blocked {
        bindings.insert("blocker".into(), LineSurface::Black);
    }
    let mut scene = Scene::parse(&fixture(blocked)).unwrap();
    configure(
        &mut scene,
        &bindings,
        band,
        WavelengthNm::new([450., 550., 650.][band]).unwrap(),
        3,
        SpectralQuality {
            area_samples: 256,
            facets: 1,
            area_cache_entries: 0,
        },
    )
    .unwrap();
    let reflector = scene
        .objects
        .iter()
        .position(|o| o.name == "reflector")
        .unwrap();
    let ray = Ray {
        origin: V::new(0.1, 0., z),
        direction: -V::X,
    };
    scene.spectral_one_bounce_witness(ray, &[reflector])
}
fn close(a: f64, b: f64) {
    assert!((a - b).abs() <= 2.5e-3 * b.abs() + 1e-12, "{a} != {b}")
}
#[test]
fn actual_first_hit_native_diffuse_transport_has_shadow_color_bleed_without_double_count() {
    // Independent 16-point product Gauss-Legendre; midpoint convergence separately.
    let shadow = [
        0.0010860293340973102,
        0.0021720586681946204,
        0.007602205338681171,
    ];
    let lit = [
        0.0015717751840239648,
        0.0031435503680479295,
        0.011002426288167753,
    ];
    for band in 0..3 {
        let (direct, one, count) = run(false, false, 1., band);
        println!("shadow band={band} direct={direct:.12e} bounce={one:.12e} first_hits={count}");
        assert_eq!(direct, 0.);
        assert_eq!(count, 256);
        close(one, shadow[band]);
        assert!((direct + one) <= 0.7);
        let (direct, one, count) = run(false, false, 0.4, band);
        println!("lit band={band} direct={direct:.12e} bounce={one:.12e} first_hits={count}");
        close(direct, 0.04085972367280518);
        close(one, lit[band]);
        assert_eq!(count, 256);
        assert!((direct + one) <= 0.7);
    }
    let (_, a, _) = run(false, false, 1., 0);
    let (_, b, _) = run(false, false, 1., 2);
    assert!((b / a - 7.).abs() < 1e-12);
    let (direct, one, count) = run(true, false, 1., 2);
    println!("blocked shadow direct={direct} bounce={one} first_hits={count}");
    assert_eq!((direct, one, count), (0., 0., 0));
    let (direct, one, count) = run(false, true, 1., 2);
    println!("dark reflector direct={direct} bounce={one} first_hits={count}");
    assert_eq!((direct, one, count), (0., 0., 256));
    // Dark reflector changes no direct source result in the lit receiver.
    let (direct, one, _) = run(false, true, 0.4, 2);
    close(direct, 0.04085972367280518);
    assert_eq!(one, 0.);
}
