//! Draws the views of a scene that is told in JSON, natively, and writes what came of each: the picture, who is seen at each
//! pixel, which clusters were drawn, and what was counted. `cargo run --release --example frames -- scene.json folder`.
use serde_json::{Value, json};
use std::{fs, path::Path};
use this_3d_clusters_gpu::{
    Album, Cone, Drawing, Environment, Fog, Lamp, Matter, Pages, Rooms, Row, Sky, Stone, Thing,
    Tone, View, pixels, read, wait,
};

fn numbers<const N: usize>(from: &Value) -> [f32; N] {
    let list = from.as_array().expect("a list of numbers");
    std::array::from_fn(|k| list[k].as_f64().expect("a number") as f32)
}

fn stone(value: &Value) -> Result<Option<Stone>, &'static str> {
    if value.is_null() {
        return Ok(None);
    }
    let size = value["size"]
        .as_f64()
        .ok_or("stone.size must be a number")?;
    let relief = value
        .get("relief")
        .map_or(Some(0.5), Value::as_f64)
        .ok_or("stone.relief must be a number")?;
    let world = value
        .get("world")
        .map_or(Some(false), Value::as_bool)
        .ok_or("stone.world must be a boolean")?;
    Stone::new(size, relief, world).map(Some)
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
            Some("linear") => Tone::Linear,
            Some("reinhard") => Tone::Reinhard,
            Some("aces") => Tone::Aces,
            Some("neutral") => Tone::Neutral,
            Some("agx") => Tone::Agx,
            _ => Tone::None,
        },
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (from, to) = (Path::new(&args[0]), Path::new(&args[1]));
    let scene: Value = serde_json::from_slice(&fs::read(from).expect("a scene")).expect("JSON");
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
    let matters_of = |told: &Value| -> Vec<(Matter, Option<Stone>)> {
        told.as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(|own| {
                let one = |name: &str, none: f32| own[name].as_f64().map_or(none, |x| x as f32);
                let none = Matter::default();
                let matter = Matter {
                    base_color: own.get("baseColor").map_or(none.base_color, numbers),
                    roughness: one("roughness", none.roughness),
                    metallic: one("metallic", none.metallic),
                    ior: one("ior", none.ior),
                    emissive: own.get("emissive").map_or(none.emissive, numbers),
                    picture: own["picture"].as_u64().map(|k| k as u32),
                };
                (matter, stone(&own["stone"]).expect("valid stone settings"))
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
        drawing.make_with_stone(&device, &queue, &matters);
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
            drawing.make_with_stone(&device, &queue, &matters_of(&view["matters"]));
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
        told.push(
            json!({"nodes": counted.nodes, "clusters": counted.clusters, "late": counted.late,
            "visible": counted.visible, "triangles": counted.triangles, "shadow": counted.shadow, "waiting": counted.waiting, "coarser": counted.shadow_coarser, "pictures": counted.pictures, "frames": frames, "near": counted.near, "short": counted.short}),
        );
    }
    let told = json!({"name": name, "views": told});
    fs::write(to.join("told.json"), told.to_string()).expect("a place to write");
}

#[test]
fn stone_defaults_apply_only_to_missing_properties() {
    assert_eq!(stone(&Value::Null), Ok(None));
    assert_eq!(
        stone(&json!({"size": 0.3})),
        Stone::new(0.3, 0.5, false).map(Some)
    );
    assert_eq!(
        stone(&json!({"size": 2, "relief": 0, "world": true})),
        Stone::new(2., 0., true).map(Some)
    );
    for bad in [
        json!({}),
        json!({"size": 0}),
        json!({"size": "2"}),
        json!({"size": 2, "relief": null}),
        json!({"size": 2, "world": 1}),
    ] {
        assert!(stone(&bad).is_err());
    }
}
