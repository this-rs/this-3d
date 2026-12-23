//! Typed scene input for the shared WebGL 2 ray shader. No browser dependency.
use crate::{
    scene::{Light, Scene, Shape},
    validate_canvas,
};
use glam::DVec3;

const OBJECTS: usize = 24;
const LIGHTS: usize = 8;

/// Embedded at build time. Browser module users import the very same literal.
pub fn fragment_shader() -> &'static str {
    let source = include_str!("../../../web/src/optics-shader.js");
    source
        .split_once("String.raw`")
        .and_then(|(_, s)| s.trim_end().strip_suffix("`;"))
        .expect("optics shader template")
}

pub struct GpuScene {
    scene: Scene,
    width: u32,
    height: u32,
    samples: u32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Uniform<'a> {
    Int(i32),
    Vec2([f32; 2]),
    Vec3([f32; 3]),
    Vec4(&'a [f32]),
}

impl GpuScene {
    /// Validate through the Rust parser before limiting the WebGL uniform budget.
    pub fn parse(source: &str, width: u32, height: u32, samples: u32) -> Result<Self, String> {
        validate_canvas(width, height)?;
        if !matches!(samples, 1 | 4) {
            return Err("samples must be 1 or 4".into());
        }
        let mut scene = Scene::parse(source)?;
        // It samples no image: a texture is its mean there.
        for object in &mut scene.objects {
            if let Some(skin) = object.surface.skin.take() {
                object.surface = scene.skins[usize::from(skin)].flat(&object.surface);
            }
        }
        scene.unrendered.append(&mut scene.unsampled);
        // Nor is it lit by a sky: neither by what is around, nor by the sun of it, which is the last lamp.
        if scene.around.take().is_some() && scene.air.sky.sun().is_some() {
            scene.lights.pop();
        }
        // The shader knows ambient, directional and point lights and opaque
        // or refractive surfaces. What it leaves out is reported, not drawn.
        let lights = scene.lights.len();
        scene
            .lights
            .retain(|l| !matches!(l, Light::Spot { .. } | Light::Hemisphere { .. }));
        if scene.lights.len() < lights {
            scene
                .unrendered
                .push("lights: spot and hemisphere lights are not rendered by WebGL optics".into());
        }
        if scene.objects.iter().any(|o| o.surface.opacity < 1.) {
            scene
                .unrendered
                .push("materials: opacity is not rendered by WebGL optics".into());
        }
        let gathers = |l: &Light| matches!(l, Light::Directional { caustics: true, .. });
        if scene.lights.iter().any(gathers) {
            scene
                .unrendered
                .push("lights: caustics are not rendered by WebGL optics".into());
        }
        if scene
            .media
            .iter()
            .any(|&i| scene.objects[i].surface.rough())
        {
            scene.unrendered.push(
                "materials: a rough clear body is rendered as a smooth one by WebGL optics".into(),
            );
        }
        if scene.objects.iter().any(|o| o.shape == Shape::Mesh) {
            // The shader has analytic kernels only. A bounding box in place
            // of the triangles would be a wrong image, not an approximation.
            return Err("WebGL optics does not trace triangle meshes; use the CPU tracer".into());
        }
        if scene
            .media
            .iter()
            .any(|&i| scene.objects[i].shape == Shape::Arrow)
        {
            // The shader finds the far side of the glass from outside, which
            // takes a convex volume.
            return Err("WebGL optics needs a convex glass volume; use the CPU tracer".into());
        }
        if scene.objects.len() > OBJECTS || scene.lights.len() > LIGHTS || scene.media.len() > 1 {
            return Err(
                "WebGL optics supports 24 visible objects, 8 lights and 1 glass volume".into(),
            );
        }
        Ok(Self {
            scene,
            width,
            height,
            samples,
        })
    }

    /// Authored fields the WebGL path does not draw: the list of
    /// [`crate::unrendered`] and what the shader itself leaves out.
    pub fn unrendered(&self) -> &[String] {
        &self.scene.unrendered
    }

    /// Lines the host puts before [`fragment_shader`] for this scene: the
    /// kernels of capsules and arrows are compiled only where they are needed.
    pub fn defines(&self) -> &'static str {
        let round = |o: &crate::scene::Object| matches!(o.shape, Shape::Capsule(_) | Shape::Arrow);
        if self.scene.objects.iter().any(round) {
            "#define CAPSULE_ARROW\n"
        } else {
            ""
        }
    }

    /// The caller can only supply the last successfully presented frame on this canvas.
    pub fn regions(&self, previous: Option<&Self>) -> Vec<[i32; 4]> {
        if let Some(old) = previous
            && (old.width, old.height, old.samples) == (self.width, self.height, self.samples)
        {
            return crate::scissor::regions(&old.scene, &self.scene, self.width, self.height);
        }
        vec![[0, 0, self.width as i32, self.height as i32]]
    }

    /// Pack flat vec4 arrays on the stack, with no JS scene graph or per-object calls.
    pub fn uniforms(&self, mut send: impl FnMut(&'static str, Uniform<'_>)) {
        use Uniform::*;
        let s = &self.scene;
        let c = &s.camera;
        let cy = f64::from(self.height) * 0.5;
        send("uEye", Vec3(c.eye.as_vec3().to_array()));
        send("uFront", Vec3(c.forward.as_vec3().to_array()));
        send("uRight", Vec3(c.right.as_vec3().to_array()));
        send("uUp", Vec3(c.up.as_vec3().to_array()));
        // uView.w is world units per pixel for parallel rays, 0 in perspective.
        let unit = c
            .ortho
            .map_or(0., |[_, half]| half * c.fit(self.width, self.height) / cy);
        send(
            "uView",
            Vec4(&[
                self.width as f32 * 0.5,
                cy as f32,
                (cy / c.tan) as f32,
                unit as f32,
            ]),
        );
        send("uClip", Vec2([c.near as f32, c.far as f32]));
        send("uSamples", Int(self.samples as i32));
        send("uGlass", Int(s.media.first().map_or(-1, |&i| i as i32)));
        send("uCount", Int(s.objects.len() as i32));
        send("uLights", Int(s.lights.len() as i32));

        let row = |v: DVec3, w: f64| v.extend(w).as_vec4().to_array();
        let mut objects = [[[0_f32; 4]; OBJECTS]; 7];
        for (i, o) in s.objects.iter().enumerate() {
            let m = &o.surface;
            let kind = match o.shape {
                Shape::Sphere => 0.,
                Shape::Box => 1.,
                Shape::Plane => 2.,
                Shape::Cylinder => 3.,
                Shape::Capsule(_) => 4.,
                Shape::Arrow => 5.,
                Shape::Mesh => unreachable!("refused by parse"),
            };
            let cap = match o.shape {
                Shape::Capsule(cap) => cap,
                _ => 0.,
            };
            objects[0][i] = row(o.position, kind);
            objects[1][i] = row(o.half, f64::from(m.two_sided));
            objects[2][i] = o.rotation.to_array().map(|x| x as f32);
            objects[3][i] = row(m.color, m.metal);
            objects[4][i] = row(m.emission, m.roughness);
            objects[5][i] = row(m.absorption.min(DVec3::splat(1e20)), m.ior);
            objects[6][i] = [
                m.transmit as f32,
                f32::from(o.casts),
                f32::from(o.receives),
                cap as f32,
            ];
        }
        let names = [
            "uCenter",
            "uSize",
            "uRotation",
            "uBase",
            "uEmission",
            "uAbsorption",
            "uProperties",
        ];
        for (name, data) in names.into_iter().zip(&objects) {
            send(name, Vec4(data[..s.objects.len().max(1)].as_flattened()));
        }

        let mut lights = [[[0_f32; 4]; LIGHTS]; 3];
        for (i, l) in s.lights.iter().enumerate() {
            match *l {
                Light::Ambient(power) => lights[1][i] = row(power, 0.),
                Light::Directional {
                    toward,
                    power,
                    shadow,
                    ..
                } => {
                    lights[0][i] = row(toward, 1.);
                    lights[1][i] = row(power, f64::from(shadow));
                }
                Light::Point {
                    position,
                    power,
                    distance,
                    decay,
                } => {
                    lights[0][i] = row(position, 2.);
                    lights[1][i] = row(power, 0.);
                    lights[2][i] = [distance as f32, decay as f32, 0., 0.];
                }
                Light::Spot { .. } | Light::Hemisphere { .. } => unreachable!("removed by parse"),
            }
        }
        for (name, data) in ["uLight", "uPower", "uFalloff"].into_iter().zip(&lights) {
            send(name, Vec4(data[..s.lights.len().max(1)].as_flattened()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const DEMO: &str = include_str!("../../../web/examples/optics/scene.json");
    #[test]
    fn bindings_match_shared_source_and_layout_changes_redraw() {
        let shader = fragment_shader();
        assert!(shader.contains(&format!("uCenter[{OBJECTS}]")));
        assert!(shader.contains(&format!("uLight[{LIGHTS}]")));
        assert!(!shader.contains("${"));
        let scene = GpuScene::parse(DEMO, 600, 400, 4).unwrap();
        let mut count = 0;
        scene.uniforms(|name, value| {
            assert!(shader.contains(name));
            match name {
                "uGlass" => assert_eq!(value, Uniform::Int(2)),
                "uView" => assert!(matches!(value, Uniform::Vec4([300., 200., _, 0.]))),
                "uSamples" => assert_eq!(value, Uniform::Int(4)),
                _ => {}
            }
            count += 1;
        });
        assert_eq!(count, 20);
        assert_eq!(scene.regions(None), [[0, 0, 600, 400]]);
        assert!(scene.regions(Some(&scene)).is_empty());
        let old = GpuScene::parse(DEMO, 600, 400, 1).unwrap();
        assert_eq!(scene.regions(Some(&old)), [[0, 0, 600, 400]]);
        assert!(GpuScene::parse(DEMO, 600, 400, 3).is_err());
    }

    #[test]
    fn a_capsule_carries_its_caps_and_a_glass_arrow_is_refused() {
        let doc = |material: &str, primitive: &str| {
            format!(
                r#"{{"version":"2","materials":[{{"id":"m"{material}}}],
                "nodes":[{{"id":"a","material":"m","primitive":{primitive}}}]}}"#
            )
        };
        let packed = |primitive: &str| {
            let mut rows = Vec::new();
            let scene = GpuScene::parse(&doc("", primitive), 64, 48, 1).unwrap();
            assert!(scene.unrendered().is_empty());
            scene.uniforms(|name, value| {
                if matches!(name, "uCenter" | "uSize" | "uProperties")
                    && let Uniform::Vec4(row) = value
                {
                    rows.push(row.to_vec());
                }
            });
            rows
        };
        let capsule = packed(r#"{"kind":"capsule","radius":0.25,"halfHeight":0.75}"#);
        assert_eq!(capsule[0][3], 4.);
        assert_eq!(capsule[1][..3], [0.25, 1., 0.25]);
        assert_eq!(capsule[2][3], 0.25);
        let arrow = packed(r#"{"kind":"arrow","length":4,"radius":0.5}"#);
        assert_eq!(arrow[0][3], 5.);
        assert_eq!(arrow[1][..3], [1.3, 2., 1.3]);
        let defines = |primitive: &str| {
            GpuScene::parse(&doc("", primitive), 64, 48, 1)
                .unwrap()
                .defines()
        };
        assert!(fragment_shader().contains("#ifdef CAPSULE_ARROW"));
        assert_eq!(defines(r#"{"kind":"arrow"}"#), "#define CAPSULE_ARROW\n");
        assert_eq!(defines(r#"{"kind":"capsule"}"#), "#define CAPSULE_ARROW\n");
        assert_eq!(defines(r#"{"kind":"cylinder"}"#), "");
        let glass = r#","transmission":1"#;
        assert!(GpuScene::parse(&doc(glass, r#"{"kind":"capsule"}"#), 64, 48, 1).is_ok());
        let arrow = doc(glass, r#"{"kind":"arrow"}"#);
        let why = GpuScene::parse(&arrow, 64, 48, 1).err().unwrap();
        assert!(why.contains("convex glass volume"), "{why}");
        // The CPU tracer draws it.
        crate::render_json(&arrow, 64, 48).unwrap();
    }

    #[test]
    fn meshes_are_refused_and_untraced_lights_and_opacity_are_reported() {
        let mesh = r#"{"version":"2","nodes":[{"id":"m",
            "mesh":{"positions":[0,0,0,1,0,0,0,1,0],"indices":[0,1,2]}}]}"#;
        let why = GpuScene::parse(mesh, 64, 48, 1).err().unwrap();
        assert!(why.contains("triangle meshes"), "{why}");
        let lit = r#"{"version":"2","lights":[{"kind":"ambient"},
            {"kind":"spot","direction":[0,-1,0]},{"kind":"hemisphere"}],
            "materials":[{"id":"veil","opacity":0.5}],
            "nodes":[{"id":"a","primitive":{"kind":"box"},"material":"veil"}]}"#;
        let scene = GpuScene::parse(lit, 64, 48, 1).unwrap();
        scene.uniforms(|name, value| {
            if name == "uLights" {
                assert_eq!(value, Uniform::Int(1));
            }
        });
        let notes = scene.unrendered();
        assert_eq!(notes.len(), 2, "{notes:?}");
        assert!(notes[0].starts_with("lights: spot and hemisphere"));
        assert!(notes[1].starts_with("materials: opacity"));
        assert!(crate::unrendered(lit).unwrap().is_empty());
    }

    #[test]
    fn a_texture_is_its_mean_and_what_lies_over_a_surface_is_reported() {
        let doc = r##"{"version":"2",
            "textures":[{"id":"grain","kind":"procedural","procedural":{"type":"noise","cutout":true,"colorA":"#000","colorB":"#fff"}}],
            "materials":[{"id":"coat","clearcoat":1,"sheen":0.5,"baseColorTexture":"grain","roughnessTexture":"grain",
                "roughness":1,"normalTexture":"grain","mapping":"triplanar"},{"id":"bare","clearcoat":0}],
            "nodes":[{"id":"a","material":"coat","primitive":{"kind":"capsule"}}]}"##;
        let scene = GpuScene::parse(doc, 8, 8, 1).unwrap();
        let surface = scene.scene.objects[0].surface;
        assert!((surface.color - DVec3::splat(0.5)).length() < 1e-9 && surface.skin.is_none());
        assert!((surface.roughness - 0.5).abs() < 1e-9);
        let skipped = "accepted by the format, not rendered by this path";
        assert_eq!(
            scene.unrendered(),
            [
                format!("textures.grain.procedural.cutout: {skipped}"),
                "materials.coat.baseColorTexture: reduced to its mean colour".into(),
                format!("materials.coat.clearcoat: {skipped}"),
                format!("materials.coat.mapping: {skipped}"),
                format!("materials.coat.normalTexture: {skipped}"),
                "materials.coat.roughnessTexture: reduced to its mean value".into(),
                format!("materials.coat.sheen: {skipped}"),
            ]
        );
        // The CPU draws them all.
        assert!(crate::unrendered(doc).unwrap().is_empty());
    }

    #[test]
    fn a_sky_a_fog_and_a_tone_are_reported_and_the_sun_of_a_sky_is_no_lamp_here() {
        let doc = r##"{"version":"2","lights":[{"kind":"ambient"}],
            "environment":{"sky":{"mode":"procedural"},"fog":{"mode":"exp2"},"exposure":2,"toneMapping":"aces",
                "environmentLighting":{"source":"sky"}},
            "nodes":[{"id":"a","primitive":{"kind":"sphere"}}]}"##;
        let scene = GpuScene::parse(doc, 8, 8, 1).unwrap();
        let skipped = "accepted by the format, not rendered by this path";
        let left = "environmentLighting exposure fog sky toneMapping".split(' ');
        let left: Vec<_> = left
            .map(|k| format!("environment.{k}: {skipped}"))
            .collect();
        assert_eq!(scene.unrendered(), left);
        assert_eq!(scene.scene.lights.len(), 1);
        // The CPU draws them all, by the light of that sun too.
        assert!(crate::unrendered(doc).unwrap().is_empty());
        assert_eq!(Scene::parse(doc).unwrap().lights.len(), 2);
    }

    #[test]
    fn gathered_light_and_the_facets_of_a_clear_body_are_reported() {
        let doc = |caustics: bool, roughness: f64| {
            format!(
                r#"{{"version":"2","lights":[{{"kind":"directional","direction":[0,-1,0],"castsShadow":true,"shadow":{{"caustics":{caustics}}}}}],
                "materials":[{{"id":"g","transmission":1,"roughness":{roughness}}}],
                "nodes":[{{"id":"a","primitive":{{"kind":"box"}},"material":"g","castsShadow":true}}]}}"#
            )
        };
        let notes = |caustics, roughness| {
            GpuScene::parse(&doc(caustics, roughness), 64, 48, 1)
                .unwrap()
                .unrendered()
                .to_vec()
        };
        assert_eq!(notes(false, 0.03), [""; 0]);
        let [light] = &notes(true, 0.03)[..] else {
            panic!("one note")
        };
        assert!(light.starts_with("lights: caustics"), "{light}");
        let [body] = &notes(false, 0.5)[..] else {
            panic!("one note")
        };
        assert!(body.starts_with("materials: a rough clear body"), "{body}");
        // The tracer on the processor does both.
        assert!(crate::unrendered(&doc(true, 0.5)).unwrap().is_empty());
    }
}
