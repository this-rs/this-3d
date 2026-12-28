//! What the walk through a field of boulders costs a graphics processor, natively: the same scene, the same frames and the same
//! programs as `web/examples/billion`. `cargo run --release --example field_cost -- folder [steps] [words]`: of all ways of walking
//! there, those whose name has one of these words, that a `|` parts.
use serde_json::Value;
use std::{fs, path::Path, time::Instant};
use this_3d_clusters_gpu::{Drawing, Environment, Lamp, Rooms, Thing, View, read, wait};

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
        before: None,
        eye,
        focal: tall * height as f32 / 2.,
        near,
        fast: true,
        fine: true,
        shadow: true,
        steady: false,
        bounced: false,
        reflections: false,
        whole: false,
        cut: false,
        show: 0,
        sun: [0.42, 0.62, 0.66, 0.],
        sunlight: [1.15, 1.02, 0.84, 0.],
        above: [0.30, 0.38, 0.52, 0.],
        below: [0.13, 0.11, 0.09, 0.],
        behind: [0.30, 0.38, 0.52, 0.],
        environment: Environment::default(),
    }
}

/// One way of walking through it.
#[derive(Clone, Copy)]
struct Asked {
    name: &'static str,
    size: [u32; 2],
    share: f64,
    error: f32,
    seconds: f32,
    shadow: bool,
    steady: bool,
    lamps: usize,
    bounced: bool,
}
impl Asked {
    /// What is seen from there. With lamps it is night, as in `web/examples/billion/main.js`.
    fn view(&self, eye: P, at: P) -> View {
        let mut view = view(eye, at, self.size[0], self.size[1]);
        view.focal /= self.error;
        view.shadow = self.shadow;
        view.steady = self.steady;
        view.bounced = self.bounced;
        if self.lamps > 0 {
            view.sun = [-0.88, 0.385, -0.275, 0.00465];
            view.sunlight = [0.012, 0.016, 0.03, 0.];
            view.above = [0.006, 0.009, 0.018, 0.];
            view.below = [0.002, 0.002, 0.003, 0.];
            view.behind = view.above;
        }
        view
    }
}
/// The lamps along the walk that the page has there.
fn lamps_of(walk: &[P], many: usize) -> Vec<Lamp> {
    let mut seed = 7_u64;
    let mut chance = |a: f64, b: f64| {
        seed = seed * 48271 % 2_147_483_647;
        a + (b - a) * seed as f64 / 2_147_483_647.
    };
    let colours = [
        [1., 0.6, 0.28],
        [1., 0.72, 0.42],
        [0.45, 0.68, 1.],
        [1., 0.35, 0.2],
        [0.5, 1., 0.75],
    ];
    (0..many)
        .map(|k| {
            let at = (k as f64 + chance(0., 1.)) / many as f64 * (walk.len() - 1) as f64;
            let place = walk[at as usize];
            let color = colours[chance(0., 5.) as usize];
            let off = [chance(-9., 9.), chance(0., 1.9) - 1.2, chance(-1., 1.)];
            let position = [0, 1, 2].map(|i| place[i] + off[i] as f32);
            // Where in its swing it is, which only the page asks for.
            chance(0., 1.);
            Lamp {
                position,
                color,
                intensity: chance(6., 14.) as f32,
                distance: chance(5., 8.) as f32,
                radius: 0.03,
                casts_shadow: true,
                ..Lamp::default()
            }
        })
        .collect()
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

fn screen_of(
    device: &wgpu::Device,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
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
    })
}
/// Until what was given last is done, or something before it.
fn wait_for(device: &wgpu::Device, what: Option<wgpu::SubmissionIndex>) {
    let poll = what.map_or(wgpu::PollType::wait_indefinitely(), |index| {
        wgpu::PollType::Wait {
            submission_index: Some(index),
            timeout: None,
        }
    });
    device
        .poll(poll)
        .expect("a graphics processor that answers");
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
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| u32::from_le_bytes(*b))
                .collect()
        })
        .collect();
    let loaded = began.elapsed();
    let began = Instant::now();
    let list: Vec<&[u32]> = surfaces.iter().map(Vec::as_slice).collect();
    let format = wgpu::TextureFormat::Bgra8Unorm;
    let rooms = Rooms {
        near: 1 << 13,
        ..Rooms::default()
    };
    let mut drawing = Drawing::new(&device, &queue, &list, format, rooms).expect("surfaces");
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
                bones: None,
            }
        })
        .collect();
    drawing.stand(&device, &queue, &things);
    queue.submit([]);
    wait_for(&device, None);
    println!("read in {loaded:.0?}, ready in {:.0?}", began.elapsed());
    let walk: Vec<P> = field["walk"]
        .as_array()
        .expect("a walk")
        .iter()
        .map(|p| numbers(p).try_into().expect("a place"))
        .collect();
    let names: Vec<String> = drawing.passes().into_iter().map(String::from).collect();
    // The whole walk takes a minute as one walks. In six seconds, ten times as much comes into sight from one frame to the next.
    let walked = Asked {
        name: "1280 × 720",
        size: [1280, 720],
        share: 1.,
        error: 1.,
        seconds: 60.,
        shadow: true,
        steady: false,
        lamps: 0,
        bounced: false,
    };
    let large = Asked {
        name: "1920 × 1080",
        size: [1920, 1080],
        ..walked
    };
    let vast = Asked {
        name: "3840 × 2160",
        size: [3840, 2160],
        ..walked
    };
    let asked = [
        walked,
        Asked {
            name: "1280 × 720, no shadow",
            shadow: false,
            ..walked
        },
        Asked {
            name: "1280 × 720, from many frames",
            steady: true,
            ..walked
        },
        Asked {
            name: "1280 × 720, by 256 lamps",
            lamps: 256,
            ..walked
        },
        Asked {
            name: "1280 × 720, by 256 lamps, from many frames",
            lamps: 256,
            steady: true,
            ..walked
        },
        Asked {
            name: "1280 × 720, light goes on",
            bounced: true,
            ..walked
        },
        Asked {
            name: "1280 × 720, light goes on, from many frames",
            bounced: true,
            steady: true,
            ..walked
        },
        Asked {
            name: "1280 × 720, ten times as fast",
            seconds: 6.,
            ..walked
        },
        Asked {
            name: "1280 × 720, half a pixel off",
            error: 0.5,
            ..walked
        },
        large,
        Asked {
            name: "1920 × 1080, from many frames",
            steady: true,
            ..large
        },
        Asked {
            name: "1920 × 1080, light goes on, from many frames",
            bounced: true,
            steady: true,
            ..large
        },
        Asked {
            name: "1920 × 1080, a quarter drawn",
            steady: true,
            share: 0.5,
            ..large
        },
        vast,
        Asked {
            name: "3840 × 2160, a quarter drawn",
            steady: true,
            share: 0.5,
            ..vast
        },
    ];
    let words = args.get(2).map(|own| own.split('|').collect::<Vec<_>>());
    let named = |own: &&Asked| {
        (words.as_ref()).is_none_or(|words| words.iter().any(|word| own.name.contains(word)))
    };
    let asked: Vec<Asked> = asked.iter().filter(named).copied().collect();
    // All of them again and again: what else the machine does falls on each alike, and the quickest was the least disturbed.
    let mut all = vec![Vec::new(); asked.len()];
    for (k, own) in (0..3).flat_map(|_| asked.iter().enumerate()) {
        let Asked {
            size: [width, height],
            share: part,
            seconds,
            lamps,
            ..
        } = *own;
        drawing.resize(&device, width, height, part);
        drawing.shine(&queue, &lamps_of(&walk, lamps));
        let screen = screen_of(&device, width, height, format);
        let target = screen.create_view(&wgpu::TextureViewDescriptor::default());
        let frame = |k: usize| {
            let (eye, at) = step(&walk, 0.3 + k as f32 / (60. * seconds));
            own.view(eye, at)
        };
        let start = Instant::now();
        let mut last = None;
        for k in 0..steps {
            let own = frame(k);
            let mut encoder =
                device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            drawing.draw(&device, &queue, &mut encoder, &own, &target, |_| None);
            let done = queue.submit([encoder.finish()]);
            // Two on the way at any time.
            let before = std::mem::replace(&mut last, done);
            if before.is_some() {
                wait_for(&device, before);
            }
        }
        wait_for(&device, None);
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
        let (mut short, mut pages, mut near) = (Vec::new(), Vec::new(), Vec::new());
        for k in 0..steps {
            let own = frame(k);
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
            wait_for(&device, None);
            alone.push(start.elapsed().as_secs_f64() * 1000.);
            if set.is_some() {
                let bytes = read(&device, &queue, &resolved);
                let ticks: Vec<u64> = bytes
                    .as_chunks::<8>()
                    .0
                    .iter()
                    .map(|b| u64::from_le_bytes(*b))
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
            near.push(told.near);
            short.extend(told.short);
        }
        let share = |list: &[f64], p: f64| {
            let mut list = list.to_vec();
            list.sort_by(f64::total_cmp);
            list.get(((list.len() as f64 * p) as usize).min(list.len().max(1) - 1))
                .copied()
                .unwrap_or(f64::NAN)
        };
        let mean = |list: &[u32]| list.iter().map(|x| *x as usize).sum::<usize>() / steps;
        all[k].push([through, share(&alone, 0.5), share(&alone, 0.95)]);
        println!(
            "{}: {through:.2} ms a frame, two on the way; one at a time {:.2} in the middle, {:.2} at 95 %, {:.2} at worst; {} triangles in {} clusters, {} pages of the shadow, {} clusters for light that goes on{}",
            own.name,
            share(&alone, 0.5),
            share(&alone, 0.95),
            share(&alone, 1.),
            mean(&triangles),
            mean(&visible),
            mean(&pages),
            mean(&near),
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
    println!("\n| | ms a frame, two on the way | ms, one at a time |\n| --- | --- | --- |");
    for (own, told) in asked.iter().zip(&all) {
        let span = |i: usize| {
            let (mut least, mut most) = (f64::MAX, 0_f64);
            for one in told {
                (least, most) = (least.min(one[i]), most.max(one[i]));
            }
            format!("{least:.1} to {most:.1}")
        };
        println!("| {} | {} | {} |", own.name, span(0), span(1));
    }
    // What each pass takes, where the graphics processor does not tell: how much longer a frame is with it than without it and all
    // that come after.
    println!(
        "\n| | {} |\n| --- |{}",
        names.join(" | "),
        " --- |".repeat(names.len())
    );
    let each = [
        "1280 × 720",
        "1280 × 720, by 256 lamps, from many frames",
        "1280 × 720, light goes on",
        "1920 × 1080, from many frames",
        "1920 × 1080, light goes on, from many frames",
        "3840 × 2160, a quarter drawn",
    ];
    for own in asked.iter().filter(|own| each.contains(&own.name)) {
        let Asked {
            size: [width, height],
            share: part,
            lamps,
            ..
        } = *own;
        drawing.resize(&device, width, height, part);
        drawing.shine(&queue, &lamps_of(&walk, lamps));
        let screen = screen_of(&device, width, height, format);
        let target = screen.create_view(&wgpu::TextureViewDescriptor::default());
        let mut least = vec![f64::MAX; names.len() + 1];
        for _ in 0..3 {
            for (until, least) in least.iter_mut().enumerate() {
                drawing.only(until);
                let start = Instant::now();
                let mut last = None;
                for k in 0..steps {
                    let (eye, at) = step(&walk, 0.3 + k as f32 / 3600.);
                    let view = own.view(eye, at);
                    let mut encoder =
                        device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
                    drawing.draw(&device, &queue, &mut encoder, &view, &target, |_| None);
                    let done = queue.submit([encoder.finish()]);
                    let before = std::mem::replace(&mut last, done);
                    if before.is_some() {
                        wait_for(&device, before);
                    }
                }
                wait_for(&device, None);
                *least = least.min(start.elapsed().as_secs_f64() * 1000. / steps as f64);
            }
        }
        drawing.only(usize::MAX);
        let each: Vec<String> = (least.windows(2))
            .map(|two| format!("{:.2}", two[1] - two[0]))
            .collect();
        println!("| {} | {} |", own.name, each.join(" | "));
    }
}
