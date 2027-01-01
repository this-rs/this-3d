//! Draws the views of a scene that is told in JSON, natively, and writes what came of each: the picture, who is seen at each
//! pixel, which clusters were drawn, and what was counted. `cargo run --release --example frames -- scene.json folder`.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};
use this_3d_clusters_gpu::{
    Album, Cone, Drawing, Environment, Fog, Lamp, Matter, Pages, Rooms, Row, Sky, Thing, Tone,
    View, pixels, read, wait,
};

fn numbers<const N: usize>(from: &Value) -> [f32; N] {
    let list = from.as_array().expect("a list of numbers");
    std::array::from_fn(|k| list[k].as_f64().expect("a number") as f32)
}

/// As a scene has it, with colours that are light as it is.
fn environment(told: &Value) -> Environment {
    let one = |from: &Value, none: f32| from.as_f64().map_or(none, |x| x as f32);
    if told.is_null() {
        return Environment::default();
    }
    let (sky, fog) = (&told["sky"], &told["fog"]);
    Environment {
        sky: match sky["mode"].as_str() {
            Some("gradient") => Sky::Gradient {
                zenith: numbers(&sky["zenith"]),
                horizon: numbers(&sky["horizon"]),
                ground: numbers(sky.get("ground").unwrap_or(&sky["horizon"])),
            },
            Some("procedural") => Sky::Day {
                sun_direction: numbers(&sky["sunDirection"]),
                sun_intensity: one(&sky["sunIntensity"], 1.),
                turbidity: one(&sky["turbidity"], 2.),
            },
            _ => Sky::Behind,
        },
        fog: match fog["mode"].as_str() {
            Some("linear") => Fog::Linear {
                color: numbers(&fog["color"]),
                near: one(&fog["near"], 0.),
                far: one(&fog["far"], 1.),
            },
            Some("exp2") => Fog::Dense {
                color: numbers(&fog["color"]),
                density: one(&fog["density"], 0.),
            },
            _ => Fog::None,
        },
        exposure: one(&told["exposure"], 1.),
        tone: match told["toneMapping"].as_str() {
            Some("photograph") => Tone::Photograph,
            Some("photograph-hdr") => Tone::PhotographHdr,
            Some("linear") => Tone::Linear,
            Some("reinhard") => Tone::Reinhard,
            Some("aces") => Tone::Aces,
            Some("neutral") => Tone::Neutral,
            Some("agx") => Tone::Agx,
            _ => Tone::None,
        },
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Read-only, opt-in measurement of the actual native photographic path.
fn photograph_receipt(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    drawing: &Drawing,
    output: &Path,
    frame: usize,
    final_frame: bool,
    scene_sha: &str,
) -> Value {
    let save = |kind: &str, bytes: Vec<u8>, layout: Value| {
        let file = format!("{frame}.{kind}.bin");
        fs::write(output.join(&file), &bytes).expect("photometric witness bytes");
        json!({"file":file,"sha256":hex(&Sha256::digest(&bytes)),"bytes":bytes.len(),"layout":layout})
    };
    let mut parts = serde_json::Map::new();
    for (name, bytes) in [("view", 384), ("eye", 921632)] {
        let buffer = drawing.buffer(name).expect("native photometric buffer");
        assert_eq!(buffer.size(), bytes);
        parts.insert(
            name.into(),
            save(
                name,
                read(device, queue, buffer),
                json!({"format":"words-le","wordBytes":4}),
            ),
        );
    }
    // Preserve the actual shader render target and the temporally resolved
    // target separately. Neither is display RGBA; alpha has different meaning.
    // Read only the final phase's full surfaces, bounding archive traffic.
    if final_frame {
        for name in ["light", "steady"] {
            let texture = drawing.texture(name).expect("native HDR texture");
            assert_eq!(texture.format(), wgpu::TextureFormat::Rgba16Float);
            assert!(texture.width() <= 1920 && texture.height() <= 1080);
            let bytes = pixels(device, queue, texture);
            assert_eq!(
                bytes.len(),
                (u64::from(texture.width()) * u64::from(texture.height()) * 8) as usize
            );
            parts.insert(name.into(), save(name, bytes, json!({"format":"rgba16float-le","width":texture.width(),"height":texture.height()})));
        }
        let depth = drawing.depth().expect("native depth texture");
        assert_eq!(depth.format(), wgpu::TextureFormat::Depth32Float);
        assert!(depth.width() <= 1920 && depth.height() <= 1080);
        let bytes = pixels(device, queue, depth);
        assert_eq!(
            bytes.len(),
            (u64::from(depth.width()) * u64::from(depth.height()) * 4) as usize
        );
        parts.insert(
            "depth".into(),
            save(
                "depth",
                bytes,
                json!({"format":"depth32float-le","width":depth.width(),"height":depth.height()}),
            ),
        );
    }
    json!({"kind":"native-photograph-readback-v1","frame":frame,"sceneSHA256":scene_sha,"parts":parts})
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (from, to) = (Path::new(&args[0]), Path::new(&args[1]));
    let photograph_witness = match std::env::var("THIS_3D_PHOTOMETRY_WITNESS") {
        Ok(value) => {
            assert_eq!(value, "1", "photometry witness expects 1");
            true
        }
        Err(std::env::VarError::NotPresent) => false,
        Err(error) => panic!("photometry witness: {error}"),
    };
    if photograph_witness && to.exists() {
        assert!(
            fs::read_dir(to).expect("output folder").next().is_none(),
            "photometry witness requires fresh output"
        );
    }
    let scene_bytes = fs::read(from).expect("a scene");
    let scene: Value = serde_json::from_slice(&scene_bytes).expect("JSON");
    let photograph_sha = photograph_witness.then(|| hex(&Sha256::digest(&scene_bytes)));
    if photograph_witness {
        assert!(
            scene["views"].as_array().expect("views").len() <= 64,
            "bounded photometry witness"
        );
    }
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = wait(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("a graphics processor");
    let info = adapter.get_info();
    let name = format!("{} ({:?})", info.name, info.backend);
    let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: adapter.limits(),
        required_features: adapter.features() & wgpu::Features::TEXTURE_COMPRESSION_BC,
        ..Default::default()
    }))
    .expect("a device");
    let folder = from.parent().unwrap_or(Path::new("."));
    let surfaces: Vec<Vec<u32>> = scene["files"]
        .as_array()
        .expect("files")
        .iter()
        .map(|file| {
            let bytes =
                fs::read(folder.join(file.as_str().expect("a name"))).expect("a file of clusters");
            bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| u32::from_le_bytes(*b))
                .collect()
        })
        .collect();
    let list: Vec<&[u32]> = surfaces.iter().map(Vec::as_slice).collect();
    let format = wgpu::TextureFormat::Rgba8Unorm;
    let none = Rooms::default();
    let room = |name: &str, none: u32| (scene["rooms"][name].as_u64()).map_or(none, |x| x as u32);
    // Every room a scene may size to what it holds, so that whoever draws on little memory is not held to the defaults of the rest.
    let rooms = Rooms {
        nodes: room("nodes", none.nodes),
        clusters: room("clusters", none.clusters),
        visible: room("visible", none.visible),
        triangles: room("triangles", none.triangles),
        pages: room("pages", none.pages),
        moving: room("moving", none.moving),
        casts: room("casts", none.casts),
        lamps: room("lamps", none.lamps),
        borne: room("borne", none.borne),
        near: room("near", none.near),
        leaves: room("leaves", none.leaves),
    };
    let mut drawing = Drawing::new(&device, &queue, &list, format, rooms).expect("surfaces");
    let size = |name: &str| scene[name].as_u64().expect("a size") as u32;
    let (width, height) = (size("width"), size("height"));
    let things: Vec<Thing> = scene["things"]
        .as_array()
        .expect("things")
        .iter()
        .map(|thing| Thing {
            surface: thing["surface"].as_u64().expect("a surface") as u32,
            rows: numbers(&thing["rows"]),
            before: thing.get("before").map(numbers),
            scale: thing["scale"].as_f64().unwrap_or(1.) as f32,
            matter: thing["matter"].as_u64().unwrap_or(0) as u32,
            bones: thing["bones"].as_u64().map(|k| k as u32),
        })
        .collect();
    let matters_of = |told: &Value| -> Vec<Matter> {
        told.as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(|own| {
                let one = |name: &str, none: f32| own[name].as_f64().map_or(none, |x| x as f32);
                let none = Matter::default();
                Matter {
                    base_color: numbers(&own["baseColor"]),
                    roughness: one("roughness", none.roughness),
                    metallic: one("metallic", none.metallic),
                    ior: one("ior", none.ior),
                    emissive: own.get("emissive").map_or(none.emissive, numbers),
                    picture: own["picture"].as_u64().map(|k| k as u32),
                }
            })
            .collect()
    };
    let matters = matters_of(&scene["matters"]);
    // A file of pictures, or several.
    let names = match &scene["pictures"] {
        Value::Array(names) => names.iter().filter_map(Value::as_str).collect(),
        own => own.as_str().into_iter().collect::<Vec<_>>(),
    };
    if !names.is_empty() {
        let open = |name: &&str| -> Box<dyn Pages> {
            Box::new(Album::open(folder.join(name)).expect("a file of pictures"))
        };
        drawing.dress(&device, &queue, Row::new(names.iter().map(open).collect()));
    }
    if !matters.is_empty() {
        drawing.make(&device, &queue, &matters);
    }
    let lamps: Vec<Lamp> = scene["lamps"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|own| {
            let one = |name: &str, none: f32| own[name].as_f64().map_or(none, |x| x as f32);
            let none = Lamp::default();
            Lamp {
                position: numbers(&own["position"]),
                color: own.get("color").map_or(none.color, numbers),
                intensity: one("intensity", none.intensity),
                distance: one("distance", none.distance),
                decay: one("decay", none.decay),
                cone: own.get("direction").map(|direction| Cone {
                    direction: numbers(direction),
                    angle: one("angle", 45.),
                    penumbra: one("penumbra", 0.),
                }),
                radius: one("radius", none.radius),
                casts_shadow: own["castsShadow"].as_bool().unwrap_or(none.casts_shadow),
            }
        })
        .collect();
    drawing.shine(&queue, &lamps);
    let screen = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("screen"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    let target = screen.create_view(&wgpu::TextureViewDescriptor::default());
    let mut told = Vec::new();
    fs::create_dir_all(to).expect("a folder");
    for (k, view) in scene["views"].as_array().expect("views").iter().enumerate() {
        let share = view.get("share").and_then(Value::as_f64).unwrap_or(1.);
        drawing.resize(&device, width, height, share);
        // What surfaces are made of may be otherwise from a view on.
        if view.get("matters").is_some() {
            drawing.make(&device, &queue, &matters_of(&view["matters"]));
        }
        // Those that bend are held otherwise in each view.
        let bones: Vec<[f32; 12]> = (view["bones"].as_array())
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(numbers)
            .collect();
        drawing.stand_so(&device, &queue, &things, &bones);
        let clip = numbers(&view["clip"]);
        let own = View {
            clip,
            before: None,
            eye: numbers(&view["eye"]),
            focal: view["focal"].as_f64().expect("a focal") as f32,
            near: view["near"].as_f64().expect("a near") as f32,
            fast: view.get("fast").and_then(Value::as_bool).unwrap_or(true),
            fine: view.get("fine").and_then(Value::as_bool).unwrap_or(true),
            shadow: view.get("shadow").and_then(Value::as_bool).unwrap_or(true),
            steady: view.get("steady").and_then(Value::as_bool).unwrap_or(false),
            bounced: view
                .get("bounced")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            reflections: view
                .get("reflections")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            whole: view.get("whole").and_then(Value::as_bool).unwrap_or(false),
            cut: view.get("cut").and_then(Value::as_bool).unwrap_or(false),
            show: view.get("show").and_then(Value::as_u64).unwrap_or(0) as u32,
            sun: numbers(&scene["light"]["sun"]),
            sunlight: numbers(&scene["light"]["sunlight"]),
            above: numbers(&scene["light"]["above"]),
            below: numbers(&scene["light"]["below"]),
            behind: numbers(&scene["light"]["behind"]),
            environment: environment(
                view.get("environment")
                    .unwrap_or(&scene["light"]["environment"]),
            ),
        };
        let draw = |drawing: &mut Drawing, whole: bool| {
            let own = View { whole, ..own };
            let mut encoder =
                device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            drawing.draw(&device, &queue, &mut encoder, &own, &target, |_| None);
            queue.submit([encoder.finish()]);
            drawing.tell(&device, &queue)
        };
        // Until each page of a picture hangs that it looks at: every pixel is asked, and what it says takes some frames to come back. What comes
        // after that is of no use here. How many frames that took is told: whoever draws the same after this has to draw as many, for what chance
        // has in a frame goes by its number.
        let mut frames = 0;
        if view["calm"] == true {
            let asks = drawing
                .passes()
                .iter()
                .position(|&own| own == "pictures, ask");
            drawing.only(1 + asks.expect("a pass that asks"));
            let mut calm = 0;
            while calm < 4 {
                frames += 1;
                calm = if draw(&mut drawing, true).pictures[1..] == [0, 0] {
                    calm + 1
                } else {
                    0
                };
            }
            drawing.only(usize::MAX);
        }
        let counted = draw(&mut drawing, own.whole);
        fs::write(
            to.join(format!("{k}.rgba")),
            pixels(&device, &queue, &screen),
        )
        .expect("a place to write");
        let seen = pixels(&device, &queue, drawing.seen().expect("a screen"));
        // Who is seen: the thing, the cluster and the triangle, whatever the order in which they were chosen.
        let drawn = read(&device, &queue, drawing.buffer("drawn").expect("a list"));
        let word = |at: usize| {
            u32::from_le_bytes([drawn[at], drawn[at + 1], drawn[at + 2], drawn[at + 3]])
        };
        let named: Vec<u8> = seen
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|b| {
                let who = u32::from_le_bytes(*b);
                let name = if who == u32::MAX {
                    [u32::MAX; 3]
                } else {
                    let at = (who >> 7) as usize * 64;
                    [word(at + 24), word(at + 28), who & 127]
                };
                name.into_iter().flat_map(u32::to_le_bytes)
            })
            .collect();
        fs::write(to.join(format!("{k}.seen")), named).expect("a place to write");
        let chosen = drawing.chosen(&device, &queue, &counted);
        let chosen: Vec<u8> = chosen
            .iter()
            .flatten()
            .flat_map(|x| x.to_le_bytes())
            .collect();
        fs::write(to.join(format!("{k}.drawn")), chosen).expect("a place to write");
        let mut told_view = json!({"nodes": counted.nodes, "clusters": counted.clusters, "late": counted.late,
            "visible": counted.visible, "triangles": counted.triangles, "shadow": counted.shadow, "waiting": counted.waiting, "coarser": counted.shadow_coarser, "pictures": counted.pictures, "frames": frames, "near": counted.near, "short": counted.short});
        if let Some(sha) = &photograph_sha {
            let final_frame = k + 1 == scene["views"].as_array().expect("views").len();
            if final_frame || matches!(k, 15 | 31) {
                assert!(
                    own.whole && own.show == 0 && own.environment.tone.is_photographic(),
                    "photometry needs whole ordinary photographic frames"
                );
                told_view["photometry"] =
                    photograph_receipt(&device, &queue, &drawing, to, k, final_frame, sha);
            }
        }
        told.push(told_view);
    }
    let told = json!({"name": name, "views": told});
    fs::write(to.join("told.json"), told.to_string()).expect("a place to write");
}

#[test]
fn photographic_modes_keep_the_default_and_the_unprocessed_measurement_distinct() {
    assert_eq!(environment(&Value::Null).tone, Tone::Photograph);
    assert_eq!(environment(&json!({})).tone, Tone::None);
    for (name, expected) in [
        ("photograph", Tone::Photograph),
        ("photograph-hdr", Tone::PhotographHdr),
    ] {
        let parsed = environment(&json!({"toneMapping": name, "exposure": 0.75}));
        assert_eq!(parsed.tone, expected);
        assert!(parsed.tone.is_photographic());
        assert_eq!(parsed.exposure, 0.75);
    }
}
