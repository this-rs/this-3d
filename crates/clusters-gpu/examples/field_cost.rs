//! What the walk through a field of boulders costs a graphics processor, natively: the same scene, the same frames and the same
//! programs as `web/examples/billion`. `cargo run --release --example field_cost -- folder [steps]`
use serde_json::Value;
use std::{fs, path::Path, time::Instant};
use this_3d_clusters_gpu::{Drawing, Rooms, Thing, View, read, wait};

type P = [f32; 3];
fn dot(a: P, b: P) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: P, b: P) -> P {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: P) -> P {
    let long = dot(a, a).sqrt();
    a.map(|x| x / long)
}

fn view(eye: P, at: P, width: u32, height: u32) -> View {
    let back = unit([0, 1, 2].map(|k| eye[k] - at[k]));
    let right = unit(cross([0., 1., 0.], back));
    let top = cross(back, right);
    let (tall, near) = (1. / 25_f32.to_radians().tan(), 0.05);
    let wide = tall * height as f32 / width as f32;
    let row = |v: P, k: f32| [v[0] * k, v[1] * k, v[2] * k, -dot(v, eye) * k];
    let rows = [
        row(right, wide),
        row(top, tall),
        [0., 0., 0., near],
        row(back, -1.),
    ];
    let clip = std::array::from_fn(|k| rows[k % 4][k / 4]);
    View {
        clip,
        before: clip,
        eye,
        focal: tall * height as f32 / 2.,
        near,
        fast: true,
        fine: true,
        shadow: true,
        show: 0,
        sun: [0.42, 0.62, 0.66, 0.],
        sunlight: [1.15, 1.02, 0.84, 0.],
        above: [0.30, 0.38, 0.52, 0.],
        below: [0.13, 0.11, 0.09, 0.],
        behind: [0.30, 0.38, 0.52, 0.],
    }
}

fn step(walk: &[P], share: f32) -> (P, P) {
    let place = |share: f32| -> P {
        let at = share.clamp(0., 0.99999) * (walk.len() - 1) as f32;
        let (k, t) = (at.floor(), at.fract());
        let p = |i: i32| walk[((k as i32 + i).max(0) as usize).min(walk.len() - 1)];
        let (a, b, c, d) = (p(-1), p(0), p(1), p(2));
        [0, 1, 2].map(|i| {
            0.5 * (2. * b[i]
                + (c[i] - a[i]) * t
                + (2. * a[i] - 5. * b[i] + 4. * c[i] - d[i]) * t * t
                + (3. * b[i] - a[i] - 3. * c[i] + d[i]) * t * t * t)
        })
    };
    let (eye, at) = (place(share), place(share + 0.03));
    let k = (share * 9.).sin() * 0.5;
    (
        eye,
        [
            at[0] + k * (at[2] - eye[2]),
            eye[1] + (at[1] - eye[1]) * 0.5 - 0.15,
            at[2],
        ],
    )
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let folder = Path::new(args.first().expect("the folder of a field"));
    let steps: usize = args
        .get(1)
        .map_or(180, |s| s.parse().expect("how many steps"));
    let began = Instant::now();
    let field: Value =
        serde_json::from_slice(&fs::read(folder.join("field.json")).expect("a field"))
            .expect("JSON");
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = wait(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("a graphics processor");
    let info = adapter.get_info();
    let limits = adapter.limits();
    println!(
        "{} ({:?}, {}): {} storage buffers, {} bytes at once",
        info.name,
        info.backend,
        info.driver_info,
        limits.max_storage_buffers_per_shader_stage,
        limits.max_storage_buffer_binding_size
    );
    let timed = adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
        required_features: if timed {
            wgpu::Features::TIMESTAMP_QUERY
        } else {
            wgpu::Features::empty()
        },
        required_limits: limits,
        ..Default::default()
    }))
    .expect("a device");
    let surfaces: Vec<Vec<u32>> = field["files"]
        .as_array()
        .expect("files")
        .iter()
        .map(|file| {
            let bytes =
                fs::read(folder.join(file.as_str().expect("a name"))).expect("a file of clusters");
            bytes
                .chunks_exact(4)
                .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect()
        })
        .collect();
    let loaded = began.elapsed();
    let began = Instant::now();
    let list: Vec<&[u32]> = surfaces.iter().map(Vec::as_slice).collect();
    let format = wgpu::TextureFormat::Bgra8Unorm;
    let mut drawing =
        Drawing::new(&device, &queue, &list, format, Rooms::default()).expect("surfaces");
    let numbers = |from: &Value| -> Vec<f32> {
        from.as_array()
            .expect("numbers")
            .iter()
            .map(|x| x.as_f64().expect("a number") as f32)
            .collect()
    };
    let things: Vec<Thing> = field["things"]
        .as_array()
        .expect("things")
        .iter()
        .map(|thing| {
            let rows = numbers(&thing["rows"]).try_into().expect("three rows");
            Thing {
                surface: thing["surface"].as_u64().expect("a surface") as u32,
                rows,
                before: None,
                scale: thing["scale"].as_f64().expect("a scale") as f32,
                matter: 0,
            }
        })
        .collect();
    drawing.stand(&device, &queue, &things);
    queue.submit([]);
    device
        .poll(wgpu::PollType::wait_indefinitely())
        .expect("a graphics processor that answers");
    println!("read in {loaded:.0?}, ready in {:.0?}", began.elapsed());
    let walk: Vec<P> = field["walk"]
        .as_array()
        .expect("a walk")
        .iter()
        .map(|p| numbers(p).try_into().expect("a place"))
        .collect();
    let names: Vec<String> = drawing.passes().into_iter().map(String::from).collect();
    // The whole walk takes a minute as one walks. In six seconds, ten times as much comes into sight from one frame to the next.
    for (width, height, error, seconds, shadow) in [
        (1280, 720, 1., 60., true),
        (1280, 720, 1., 60., false),
        (1280, 720, 1., 6., true),
        (1280, 720, 0.5, 60., true),
        (1920, 1080, 1., 60., true),
        (3840, 2160, 1., 60., true),
    ] {
        drawing.resize(&device, width, height);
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
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let target = screen.create_view(&wgpu::TextureViewDescriptor::default());
        let frame = |k: usize, before: &mut Option<[f32; 16]>| {
            let (eye, at) = step(&walk, 0.3 + k as f32 / (60. * seconds));
            let mut own = view(eye, at, width, height);
            own.focal /= error;
            own.shadow = shadow;
            own.before = before.replace(own.clip).unwrap_or(own.clip);
            own
        };
        let mut before = None;
        let start = Instant::now();
        let mut last = None;
        for k in 0..steps {
            let own = frame(k, &mut before);
            let mut encoder =
                device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            drawing.draw(&device, &queue, &mut encoder, &own, &target, |_| None);
            let done = queue.submit([encoder.finish()]);
            // Two on the way at any time.
            if let Some(last) = last.replace(done) {
                device
                    .poll(wgpu::PollType::Wait {
                        submission_index: last,
                        timeout: None,
                    })
                    .expect("a graphics processor that answers");
            }
        }
        device
            .poll(wgpu::PollType::wait_indefinitely())
            .expect("a graphics processor that answers");
        let through = start.elapsed().as_secs_f64() * 1000. / steps as f64;
        // One after the other, with what each pass takes.
        let set = timed.then(|| {
            device.create_query_set(&wgpu::QuerySetDescriptor {
                label: None,
                ty: wgpu::QueryType::Timestamp,
                count: 2 * names.len() as u32,
            })
        });
        let resolved = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: 16 * names.len() as u64,
            usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let (mut alone, mut passes, mut triangles, mut visible) = (
            Vec::new(),
            vec![Vec::new(); names.len()],
            Vec::new(),
            Vec::new(),
        );
        let (mut short, mut pages) = (Vec::new(), Vec::new());
        for k in 0..steps {
            let own = frame(k, &mut before);
            let mut encoder =
                device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            drawing.draw(&device, &queue, &mut encoder, &own, &target, |name| {
                let at = names.iter().position(|n| n == name)? as u32;
                set.as_ref().map(|set| (set, 2 * at))
            });
            if let Some(set) = &set {
                encoder.resolve_query_set(set, 0..2 * names.len() as u32, &resolved, 0);
            }
            let start = Instant::now();
            queue.submit([encoder.finish()]);
            device
                .poll(wgpu::PollType::wait_indefinitely())
                .expect("a graphics processor that answers");
            alone.push(start.elapsed().as_secs_f64() * 1000.);
            if set.is_some() {
                let bytes = read(&device, &queue, &resolved);
                let ticks: Vec<u64> = bytes
                    .chunks_exact(8)
                    .map(|b| u64::from_le_bytes(b.try_into().expect("eight")))
                    .collect();
                for (i, pass) in passes.iter_mut().enumerate() {
                    let took = ticks[2 * i + 1].saturating_sub(ticks[2 * i]);
                    pass.push(took as f64 * f64::from(queue.get_timestamp_period()) / 1e6);
                }
            }
            let told = drawing.tell(&device, &queue);
            triangles.push(told.triangles[0] + told.triangles[1]);
            visible.push(told.visible[0] + told.visible[1]);
            pages.push(told.shadow[0]);
            short.extend(told.short);
        }
        let share = |list: &[f64], p: f64| {
            let mut list = list.to_vec();
            list.sort_by(f64::total_cmp);
            list.get(((list.len() as f64 * p) as usize).min(list.len().max(1) - 1))
                .copied()
                .unwrap_or(f64::NAN)
        };
        println!(
            "{width} × {height}, {error} of a pixel off, the walk in {seconds} s{}: {through:.2} ms a frame when none waits; alone {:.2} in the middle, {:.2} at 95 %, {:.2} at worst; {} triangles in {} clusters and {} pages of the shadow on the average{}",
            if shadow { "" } else { ", no shadow" },
            share(&alone, 0.5),
            share(&alone, 0.95),
            share(&alone, 1.),
            triangles.iter().sum::<u32>() as usize / steps,
            visible.iter().sum::<u32>() as usize / steps,
            pages.iter().sum::<u32>() as usize / steps,
            if short.is_empty() {
                String::new()
            } else {
                format!("; no room for all: {short:?}")
            }
        );
        if set.is_some() {
            let list: Vec<String> = names
                .iter()
                .zip(&passes)
                .map(|(name, p)| format!("{name} {:.2}", share(p, 0.5)))
                .collect();
            println!(
                "  of the graphics processor's own time, in ms: {}",
                list.join(", ")
            );
        }
    }
}
