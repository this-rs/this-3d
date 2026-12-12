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
        let scene = Scene::parse(source)?;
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
        send(
            "uView",
            Vec4(&[self.width as f32 * 0.5, cy as f32, (cy / c.tan) as f32, 0.]),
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
                0.,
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
}
