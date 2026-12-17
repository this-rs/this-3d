//! Fields the tracer used to validate and then ignore: spot and hemisphere
//! lights and opacity are now drawn; everything else is reported.
use serde_json::{Value, json};
use this_3d_optics::{Renderer, unrendered};

fn centre(scene: &Value) -> [f32; 3] {
    let mut r = Renderer::default();
    r.render(&scene.to_string(), 1, 1, 0., false).unwrap();
    r.guides().unwrap().color[0]
}
fn near(a: [f32; 3], b: [f64; 3]) {
    for k in 0..3 {
        assert!((f64::from(a[k]) - b[k]).abs() < 1e-5, "{a:?} vs {b:?}");
    }
}

#[test]
fn a_spot_light_is_a_point_light_inside_a_cone_with_a_smooth_edge() {
    // White matte floor seen from above at `x`; the lamp hangs 2 m over the
    // origin and points down. With intensity 4 pi the axis reads exactly 1.
    let view = |x: f64, penumbra: f64| {
        centre(&json!({"version":"2",
            "camera":{"position":[x,10,0],"target":[x,0,0],"up":[0,0,-1]},
            "lights":[{"kind":"spot","position":[0,2,0],"direction":[0,-3,0],"angle":30,
                "penumbra":penumbra,"intensity":4. * std::f64::consts::PI}],
            "materials":[{"id":"matte","baseColor":[1,1,1],"roughness":1}],
            "nodes":[{"id":"floor","material":"matte","primitive":{"kind":"plane","width":50,"depth":50}}]}))
    };
    let expected = |x: f64, penumbra: f64| {
        let cos = 2. / (x * x + 4.).sqrt();
        let (cone, inner) = (
            30f64.to_radians().cos(),
            (30. * (1. - penumbra)).to_radians().cos(),
        );
        let spot = if cos <= cone {
            0.
        } else if inner > cone {
            let s = ((cos - cone) / (inner - cone)).min(1.);
            s * s * (3. - 2. * s)
        } else {
            1.
        };
        // Lambert under 4 pi candela: cos / distance^2, with distance 2 / cos.
        [spot * cos * cos * cos; 3]
    };
    near(view(0., 0.), [1.; 3]);
    for penumbra in [0., 0.5, 1.] {
        for x in [0.3, 0.6, 0.9, 1.1, 1.2, 2.] {
            near(view(x, penumbra), expected(x, penumbra));
        }
    }
    // 2 tan(30 deg) = 1.155: a hard edge without penumbra, dark beyond.
    assert!(view(1.1, 0.)[0] > 0.5);
    assert_eq!(view(1.2, 0.), [0.; 3]);
    assert!(view(0.9, 1.)[0] < view(0.9, 0.)[0]);
}

#[test]
fn a_hemisphere_light_fades_from_sky_to_ground_with_the_normal() {
    let view = |eye: [f64; 3], up: [f64; 3]| {
        centre(
            &json!({"version":"2","camera":{"position":eye,"target":[0,0,0],"up":up},
            "lights":[{"kind":"hemisphere","skyColor":[1,0.5,0.25],"groundColor":[0.2,0.1,0],
                "intensity":std::f64::consts::PI}],
            "materials":[{"id":"matte","baseColor":[1,1,1],"roughness":1}],
            "nodes":[{"id":"box","material":"matte","primitive":{"kind":"box"}}]}),
        )
    };
    near(view([0., 5., 0.], [0., 0., -1.]), [1., 0.5, 0.25]);
    near(view([0., -5., 0.], [0., 0., 1.]), [0.2, 0.1, 0.]);
    near(view([0., 0., 5.], [0., 1., 0.]), [0.6, 0.3, 0.125]);
    // The defaults of the browser path: white above, #444 below.
    let grey = centre(
        &json!({"version":"2","camera":{"position":[0,-5,0],"target":[0,0,0],"up":[0,0,1]},
        "lights":[{"kind":"hemisphere"}],
        "materials":[{"id":"matte","baseColor":[1,1,1],"roughness":1}],
        "nodes":[{"id":"box","material":"matte","primitive":{"kind":"box"}}]}),
    );
    let linear = ((f64::from(0x44) / 255. + 0.055) / 1.055).powf(2.4) / std::f64::consts::PI;
    near(grey, [linear; 3]);
}

#[test]
fn opacity_blends_a_surface_with_what_lies_straight_behind_it() {
    let view = |material: Value| {
        centre(
            &json!({"version":"2","camera":{"position":[0,0,5],"target":[0,0,0]},"lights":[],
            "materials":[material,{"id":"white","emissive":"#fff"}],
            "nodes":[
                {"id":"veil","material":"veil","primitive":{"kind":"box"}},
                {"id":"screen","material":"white","position":[0,0,-3],
                 "primitive":{"kind":"box","width":6,"height":6}}]}),
        )
    };
    let black = |more: Value| {
        let mut m = json!({"id":"veil","baseColor":[0,0,0]});
        m.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        m
    };
    assert_eq!(view(black(json!({}))), [0.; 3]);
    // Single-sided: the back face of the box is culled, one layer remains.
    near(view(black(json!({"opacity":0.25}))), [0.75; 3]);
    near(
        view(black(json!({"opacity":0.25,"alphaMode":"blend"}))),
        [0.75; 3],
    );
    near(
        view(black(json!({"opacity":0.25,"doubleSided":true}))),
        [0.5625; 3],
    );
    // The surface keeps its own light in proportion.
    near(
        view(json!({"id":"veil","baseColor":[0,0,0],"emissive":[1,0,0],"opacity":0.5})),
        [1., 0.5, 0.5],
    );
    // Without a mode, a surface fainter than its cutoff is discarded.
    near(
        view(black(json!({"opacity":0.25,"alphaCutoff":0.5}))),
        [1.; 3],
    );
    near(
        view(black(json!({"opacity":0.75,"alphaCutoff":0.5}))),
        [0.25; 3],
    );
    near(view(black(json!({"opacity":0}))), [1.; 3]);
}

#[test]
fn every_field_that_is_not_drawn_is_named_for_the_host() {
    let plain = json!({"version":"2",
        "lights":[{"kind":"ambient"},{"kind":"spot","direction":[0,-1,0]},{"kind":"hemisphere"},
            {"kind":"point"},{"kind":"directional","direction":[0,-1,0],"castsShadow":true,
             "shadowExtent":20,"shadow":{"mapSize":1024,"bias":0.001,"cascades":2}}],
        "materials":[{"id":"m","opacity":0.5,"doubleSided":true,"roughness":0.2,"metallic":0.5}],
        "nodes":[{"id":"a","material":"m","primitive":{"kind":"sphere"}},
            {"id":"t","mesh":{"positions":[0,0,0,1,0,0,0,1,0],"indices":[0,1,2]}}]});
    assert_eq!(unrendered(&plain.to_string()).unwrap(), [""; 0]);

    let skipped = "accepted by the format, not rendered by this path";
    let full = json!({"version":"2",
        "environment":{"sky":{"mode":"gradient"},"fog":{"mode":"exp","density":0.1},"exposure":1.2},
        "post":{"bloom":{"strength":1},"vignette":{"strength":0.3}},
        "effects":[{"id":"e1","kind":"volume"},{"id":"e2","kind":"decals","size":[1,1]},
            {"id":"e3","kind":"volume","enabled":false}],
        "lights":[{"kind":"directional","direction":[0,-1,0],"castsShadow":true,"shadow":{"softness":2}}],
        "textures":[{"id":"grain","kind":"procedural","procedural":{"type":"noise","cutout":true}}],
        "materials":[
            {"id":"coat","clearcoat":1,"sheen":0.5,"baseColorTexture":"grain","roughnessTexture":"grain",
             "normalTexture":"grain","mapping":"triplanar"},
            {"id":"paint","vertexColors":true,"clearcoat":0}],
        "nodes":[
            {"id":"a","material":"coat","primitive":{"kind":"capsule"},"label":"A"},
            {"id":"b","primitive":{"kind":"arrow"}},
            {"id":"c","material":"paint","instances":[{},{"position":[3,0,0]}],
             "mesh":{"positions":[0,0,0,1,0,0,0,1,0],"colors":[1,0,0,0,1,0,0,0,1],
                     "indices":[0,1,2,0,1,1]}}]});
    let expected = [
        format!("environment.exposure: {skipped}"),
        format!("environment.fog: {skipped}"),
        format!("environment.sky: {skipped}"),
        format!("post.bloom: {skipped}"),
        format!("post.vignette: {skipped}"),
        format!("effects (2: decals, volume): {skipped}"),
        format!("lights[0].shadow.softness: {skipped}"),
        format!("textures.grain.procedural.cutout: {skipped}"),
        "materials.coat.baseColorTexture: reduced to its mean colour".into(),
        format!("materials.coat.clearcoat: {skipped}"),
        format!("materials.coat.mapping: {skipped}"),
        format!("materials.coat.normalTexture: {skipped}"),
        "materials.coat.roughnessTexture: reduced to its mean value".into(),
        format!("materials.coat.sheen: {skipped}"),
        format!("materials.paint.vertexColors: {skipped}"),
        format!("nodes.a.label: {skipped}"),
        "nodes.a.primitive: capsule traced as the cylinder of equal volume".into(),
        "nodes.b.primitive: arrow traced as its shaft, without the head".into(),
        "nodes.c.mesh: 1 triangles without area left out".into(),
    ];
    let source = full.to_string();
    assert_eq!(unrendered(&source).unwrap(), expected);
    // The same list for the scene a renderer last drew; none before, and an
    // invalid scene is an error rather than an empty list.
    let mut r = Renderer::default();
    assert!(r.unrendered().is_empty());
    r.render(&source, 4, 4, 0., false).unwrap();
    assert_eq!(r.unrendered(), expected);
    let mut c = this_3d_optics::ColorRenderer::default();
    c.render(&source, 4, 4).unwrap();
    assert_eq!(c.unrendered(), expected);
    assert!(unrendered("{}").is_err());
}
