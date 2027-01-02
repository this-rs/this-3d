//! What it costs to make a whole person anew at each image, on a graphics processor: its joints turn, its flesh answers to them, its face speaks, it grows heavier and stronger as it
//! moves, and its hair goes with its skin. `cargo run --release --example life_cost -- person.glb [images]`: a file of `this-3d-people`, moved by `gpu::MOVE` and `live`.
//! Not the light on it: what is told here is what an engine does before it draws.
use serde_json::Value;
use std::time::Instant;
use this_3d_clusters_gpu::wait;
use this_3d_people::live::{Live, NONE};

struct File {
    text: Value,
    bytes: Vec<u8>,
}
impl File {
    fn view(&self, i: &Value) -> &[u8] {
        let v = &self.text["bufferViews"][i.as_u64().expect("a view") as usize];
        let at = v["byteOffset"].as_u64().unwrap_or(0) as usize;
        &self.bytes[at..at + v["byteLength"].as_u64().expect("a length") as usize]
    }
    fn reads(&self, i: &Value) -> &Value {
        &self.text["accessors"][i.as_u64().expect("an accessor") as usize]
    }
    fn many(&self, i: &Value) -> usize {
        self.reads(i)["count"].as_u64().expect("a count") as usize
    }
    fn bytes(&self, i: &Value) -> &[u8] {
        self.view(&self.reads(i)["bufferView"])
    }
    fn floats(&self, i: &Value) -> Vec<f32> {
        self.bytes(i)
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect()
    }
    /// What a shape adds: which points, and how much, in parts of `most`.
    fn few(&self, i: &Value, most: f32) -> (Vec<usize>, Vec<[f32; 3]>) {
        let r = self.reads(i);
        let s = &r["sparse"];
        if s.is_null() {
            return (Vec::new(), Vec::new());
        }
        let at = self.view(&s["indices"]["bufferView"]);
        let at = if s["indices"]["componentType"] == 5123 {
            at.as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_le_bytes(*b) as usize)
                .collect()
        } else {
            at.as_chunks::<4>()
                .0
                .iter()
                .map(|b| u32::from_le_bytes(*b) as usize)
                .collect()
        };
        let v = self.view(&s["values"]["bufferView"]);
        let v: Vec<f32> = if r["componentType"] == 5122 {
            v.as_chunks::<2>()
                .0
                .iter()
                .map(|b| f32::from(i16::from_le_bytes(*b)) / 32767. * most)
                .collect()
        } else {
            v.iter().map(|b| f32::from(*b as i8) / 127.).collect()
        };
        (at, v.as_chunks::<3>().0.to_vec())
    }
}
/// A number in half precision (those of a shape are small and never strange).
fn half(x: f32) -> u32 {
    let b = x.to_bits();
    let (sign, e, m) = (
        b >> 16 & 0x8000,
        (b >> 23 & 0xff) as i32 - 112,
        b & 0x7f_ffff,
    );
    match e {
        31.. => sign | 0x7bff,
        1..=30 => sign | (e as u32) << 10 | m >> 13,
        -9..=0 => sign | (m | 0x80_0000) >> (14 - e),
        _ => sign,
    }
}
fn ordered(mut v: Vec<f64>) -> [f64; 3] {
    v.sort_by(f64::total_cmp);
    [0.5, 0.95, 1.].map(|k| v[((v.len() - 1) as f64 * k) as usize])
}

struct Part {
    points: u32,
    groups: u32,
    hair: bool,
    bind: wgpu::BindGroup,
    shares: Option<(wgpu::Buffer, usize, bool)>,
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let file = std::fs::read(args.first().expect("the file of a person")).expect("that file");
    let images: usize = args
        .get(1)
        .map_or(600, |s| s.parse().expect("how many images"));
    let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
    let file = File {
        text: serde_json::from_slice(&file[20..20 + long]).expect("JSON"),
        bytes: file[28 + long..].to_vec(),
    };
    let live =
        Live::read(file.view(&file.text["extras"]["this"]["live"])).expect("a body that lives");
    let joints = file.text["skins"][0]["joints"]
        .as_array()
        .expect("joints")
        .len();

    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = wait(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("a graphics processor");
    let info = adapter.get_info();
    println!(
        "{} ({:?}, {:?}, {})",
        info.name, info.device_type, info.backend, info.driver_info
    );
    let timed = adapter.features().contains(wgpu::Features::TIMESTAMP_QUERY);
    let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
        required_features: if timed {
            wgpu::Features::TIMESTAMP_QUERY
        } else {
            wgpu::Features::empty()
        },
        required_limits: adapter.limits(),
        ..Default::default()
    }))
    .expect("a device");
    let settled = || {
        device
            .poll(wgpu::PollType::wait_indefinitely())
            .expect("a graphics processor that answers");
    };

    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: None,
        source: wgpu::ShaderSource::Wgsl(this_3d_people::gpu::MOVE.into()),
    });
    let programs = [
        ("skin", &[0u32, 1, 2, 3, 4, 5, 6, 7][..]),
        ("hairs", &[0, 2, 3, 4, 5]),
    ]
    .map(|(entry, bindings)| {
        let entries: Vec<_> = bindings
            .iter()
            .map(|binding| wgpu::BindGroupLayoutEntry {
                binding: *binding,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::Buffer {
                    ty: match *binding {
                        0 => wgpu::BufferBindingType::Uniform,
                        _ => wgpu::BufferBindingType::Storage {
                            read_only: *binding != 2,
                        },
                    },
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            })
            .collect();
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &entries,
        });
        let of = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: None,
            layout: Some(&of),
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            cache: None,
        });
        (layout, pipeline)
    });
    let buffer = |bytes: &[u8], usage: wgpu::BufferUsages| {
        let b = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: (bytes.len().max(16) as u64).next_multiple_of(16),
            usage: usage | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(&b, 0, bytes);
        b
    };
    let kept = wgpu::BufferUsages::STORAGE;
    let raw = |v: &[u32]| -> Vec<u8> { v.iter().flat_map(|x| x.to_le_bytes()).collect() };
    let reals = |v: &[f32]| -> Vec<u8> { v.iter().flat_map(|x| x.to_le_bytes()).collect() };
    let bound = |k: usize, list: &[(u32, &wgpu::Buffer)]| {
        let entries: Vec<_> = list
            .iter()
            .map(|(i, b)| wgpu::BindGroupEntry {
                binding: *i,
                resource: b.as_entire_binding(),
            })
            .collect();
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &programs[k].0,
            entries: &entries,
        })
    };
    let palette = buffer(&vec![0; joints * 48], kept);

    let (mut parts, mut skins, mut points, mut strands) = (Vec::new(), 0u64, 0u64, 0u64);
    let nodes = file.text["nodes"].as_array().expect("nodes");
    for node in nodes.iter().filter(|n| n.get("skin").is_some()) {
        let primitives =
            file.text["meshes"][node["mesh"].as_u64().expect("a mesh") as usize]["primitives"]
                .as_array()
                .expect("primitives");
        let mut skin_of: Vec<Option<(wgpu::Buffer, wgpu::Buffer, Vec<u32>)>> = Vec::new();
        for p in primitives {
            let a = &p["attributes"];
            let of = &p["extras"]["this"];
            if p["mode"].as_u64() == Some(0) {
                // Hair: a ribbon for each, that goes with the triangle it grows on.
                let on = &a["_TRIANGLE"];
                let on = if on.is_null() { &of["triangles"] } else { on };
                let nodes = of["noeuds"].as_u64().map_or(1, |n| n as usize);
                let each = if nodes > 1 { 2 * nodes } else { 8 };
                let Some((source, made, indices)) = of["sur"]
                    .as_u64()
                    .and_then(|k| skin_of[k as usize].as_ref())
                else {
                    continue;
                };
                let triangles: Vec<u32> = file
                    .bytes(on)
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|b| u32::from_le_bytes(*b))
                    .collect();
                let links: Vec<u32> = triangles
                    .iter()
                    .flat_map(|t| {
                        if *t == u32::MAX {
                            [0; 4]
                        } else {
                            let t = *t as usize * 3;
                            [indices[t], indices[t + 1], indices[t + 2], 0]
                        }
                    })
                    .collect();
                let many = triangles.len() * each;
                let counts = buffer(
                    &raw(&[triangles.len() as u32, 0, 0, 0]),
                    wgpu::BufferUsages::UNIFORM,
                );
                let to = buffer(&vec![0; triangles.len() * 48], kept);
                let links = buffer(&raw(&links), kept);
                points += many as u64;
                strands += triangles.len() as u64;
                parts.push(Part {
                    points: many as u32,
                    groups: (triangles.len() as u32).div_ceil(64),
                    hair: true,
                    bind: bound(
                        1,
                        &[(0, &counts), (2, &to), (3, &links), (4, source), (5, made)],
                    ),
                    shares: None,
                });
                continue;
            }
            if a["JOINTS_0"].is_null() {
                continue;
            }
            let many = file.many(&a["POSITION"]);
            let (places, normals) = (file.floats(&a["POSITION"]), file.floats(&a["NORMAL"]));
            let source: Vec<f32> = (0..many)
                .flat_map(|i| {
                    [
                        places[3 * i],
                        places[3 * i + 1],
                        places[3 * i + 2],
                        normals[3 * i],
                        normals[3 * i + 1],
                        normals[3 * i + 2],
                        1.,
                        1.,
                        1.,
                        1.,
                        0.,
                        0.,
                    ]
                })
                .collect();
            let (who, much) = (file.bytes(&a["JOINTS_0"]), file.bytes(&a["WEIGHTS_0"]));
            let mut links: Vec<u32> = (0..many)
                .flat_map(|i| {
                    let (j, w) = (
                        |k: usize| u32::from(who[4 * i + k]),
                        |k: usize| u32::from(much[4 * i + k]) * 257,
                    );
                    [
                        j(0) | j(1) << 16,
                        j(2) | j(3) << 16,
                        w(0) | w(1) << 16,
                        w(2) | w(3) << 16,
                    ]
                })
                .collect();
            let lives = !a["_LIVE"].is_null();
            // (A skin, and what is worn close, go with the flesh; what falls around it, with its bones too.)
            let of_material = &file.text["materials"][p["material"].as_u64().unwrap_or(0) as usize]
                ["extras"]["this"];
            let close = ["corps", "colle"]
                .iter()
                .any(|k| of_material[*k].as_bool() == Some(true));
            let kind = if lives { 1 + u32::from(close) } else { 0 };
            if lives {
                let l: Vec<u16> = file
                    .bytes(&a["_LIVE"])
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|b| u16::from_le_bytes(*b))
                    .collect();
                let mut l: Vec<u32> = l
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|[a, b]| u32::from(*a) | u32::from(*b) << 16)
                    .collect();
                l.resize(l.len().next_multiple_of(4), u32::from(NONE));
                links.extend(l);
                // (How far what is worn loosely goes with it.)
                if !close {
                    let mut held: Vec<u32> = if a["_HELD"].is_null() {
                        vec![0; many]
                    } else {
                        file.bytes(&a["_HELD"])
                            .as_chunks::<4>()
                            .0
                            .iter()
                            .map(|b| u32::from_le_bytes(*b))
                            .collect()
                    };
                    held.resize(many.next_multiple_of(4), 0);
                    links.extend(held);
                }
            }
            let shapes = p["targets"].as_array().map_or(0, Vec::len);
            let mut by: Vec<Vec<[u32; 4]>> = vec![Vec::new(); many];
            for (s, t) in p["targets"].as_array().into_iter().flatten().enumerate() {
                let ((at, d), (_, n)) =
                    (file.few(&t["POSITION"], 1000.), file.few(&t["NORMAL"], 1.));
                for (i, (d, n)) in at.into_iter().zip(d.iter().zip(&n)) {
                    by[i].push([
                        s as u32,
                        half(d[0]) | half(d[1]) << 16,
                        half(d[2]) | half(n[0]) << 16,
                        half(n[1]) | half(n[2]) << 16,
                    ]);
                }
            }
            let mut firsts = vec![0u32];
            for b in &by {
                firsts.push(firsts[firsts.len() - 1] + b.len() as u32);
            }
            let entries: Vec<u32> = by.into_iter().flatten().flatten().collect();
            let counts = buffer(
                &raw(&[many as u32, shapes as u32, 1, kind]),
                wgpu::BufferUsages::UNIFORM,
            );
            let source = buffer(&reals(&source), kept);
            let made = buffer(&vec![0; many * 48], kept);
            let (links, firsts, entries) = (
                buffer(&raw(&links), kept),
                buffer(&raw(&firsts), kept),
                buffer(&raw(&entries), kept),
            );
            let shares = buffer(&vec![0; 4 * (shapes + 13 * live.places.len())], kept);
            let bind = bound(
                0,
                &[
                    (0, &counts),
                    (1, &source),
                    (2, &made),
                    (3, &links),
                    (4, &palette),
                    (5, &firsts),
                    (6, &entries),
                    (7, &shares),
                ],
            );
            points += many as u64;
            skins += many as u64;
            let kind = if p["indices"].is_null() {
                0
            } else {
                file.reads(&p["indices"])["componentType"]
                    .as_u64()
                    .unwrap_or(0)
            };
            let bytes = if kind == 0 {
                &[][..]
            } else {
                file.bytes(&p["indices"])
            };
            let indices: Vec<u32> = match kind {
                5121 => bytes.iter().map(|b| u32::from(*b)).collect(),
                5123 => bytes
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|b| u32::from(u16::from_le_bytes(*b)))
                    .collect(),
                _ => bytes
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|b| u32::from_le_bytes(*b))
                    .collect(),
            };
            skin_of.push(Some((source, made, indices)));
            parts.push(Part {
                points: many as u32,
                groups: (many as u32).div_ceil(64),
                hair: false,
                bind,
                shares: Some((shares, shapes, lives)),
            });
        }
    }
    println!(
        "{} parts: {skins} points of skin and of what is worn; {strands} hairs, that are {} points; {} points that carry the flesh, {} joints, {} ways",
        parts.len(),
        points - skins,
        live.places.len(),
        joints,
        live.ways.len()
    );

    let clock = timed.then(|| {
        let set = device.create_query_set(&wgpu::QuerySetDescriptor {
            label: None,
            ty: wgpu::QueryType::Timestamp,
            count: 2,
        });
        let to = |usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: None,
                size: 16,
                usage,
                mapped_at_creation: false,
            })
        };
        (
            set,
            to(wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC),
            to(wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST),
        )
    });
    println!("milliseconds an image, over {images}: half of them, 95 in a hundred, the longest");
    for (what, name) in [
        (0, "nothing asked of the graphics processor"),
        (1, "its skin and what it wears"),
        (2, "its hair too"),
    ] {
        let (mut told, mut sent, mut drawn, mut whole) =
            (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        for k in 0..images + 20 {
            let t = k as f32 / 60.;
            let began = Instant::now();
            // Every joint turns, and it goes two ways at once.
            let turns: Vec<[f32; 4]> = (0..joints)
                .map(|j| {
                    let a = 0.35 * (t * 3. + j as f32).sin();
                    let (s, c) = (a * 0.5).sin_cos();
                    [s * 0.8, s * 0.36, s * 0.48, c]
                })
                .collect();
            let ways: Vec<f32> = (0..live.ways.len())
                .map(|w| 0.5 + 0.5 * (t * 0.7 + w as f32).sin())
                .collect();
            let bones: Vec<[[f32; 4]; 3]> = turns
                .iter()
                .map(|[x, y, z, w]| {
                    [
                        [
                            1. - 2. * (y * y + z * z),
                            2. * (x * y - w * z),
                            2. * (x * z + w * y),
                            0.,
                        ],
                        [
                            2. * (x * y + w * z),
                            1. - 2. * (x * x + z * z),
                            2. * (y * z - w * x),
                            0.,
                        ],
                        [
                            2. * (x * z - w * y),
                            2. * (y * z + w * x),
                            1. - 2. * (x * x + y * y),
                            0.,
                        ],
                    ]
                })
                .collect();
            let gone = live.moved(&turns, &ways);
            let flesh: Vec<u8> = gone
                .iter()
                .zip(live.held(&gone, &bones))
                .flat_map(|(d, n)| {
                    let [x, y, z, ..] = *d;
                    let ([a, b, c], [e, f, g], [q, r, s, t]) = (n.from, n.at, n.turn);
                    [x, y, z, a, b, c, e, f, g, q, r, s, t]
                })
                .flat_map(f32::to_le_bytes)
                .collect();
            told.push(began.elapsed().as_secs_f64() * 1e3);
            let rows: Vec<f32> = bones.iter().flatten().flatten().copied().collect();
            queue.write_buffer(&palette, 0, &reals(&rows));
            for (b, shapes, lives) in parts.iter().filter_map(|p| p.shares.as_ref()) {
                // (Someone who speaks uses a dozen of their expressions at a time.)
                let now: Vec<f32> = (0..*shapes)
                    .map(|s| {
                        if s % 5 == 0 {
                            0.5 + 0.5 * (t * 9. + s as f32).sin()
                        } else {
                            0.
                        }
                    })
                    .collect();
                queue.write_buffer(b, 0, &reals(&now));
                if *lives {
                    queue.write_buffer(b, 4 * *shapes as u64, &flesh);
                }
            }
            sent.push(began.elapsed().as_secs_f64() * 1e3);
            let mut encoder = device.create_command_encoder(&Default::default());
            {
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: None,
                    timestamp_writes: clock.as_ref().map(|(set, ..)| {
                        wgpu::ComputePassTimestampWrites {
                            query_set: set,
                            beginning_of_pass_write_index: Some(0),
                            end_of_pass_write_index: Some(1),
                        }
                    }),
                });
                for hair in [false, true].into_iter().take(what) {
                    pass.set_pipeline(&programs[usize::from(hair)].1);
                    for p in parts.iter().filter(|p| p.hair == hair && p.points > 0) {
                        pass.set_bind_group(0, &p.bind, &[]);
                        pass.dispatch_workgroups(p.groups, 1, 1);
                    }
                }
            }
            if let Some((set, all, read)) = &clock {
                encoder.resolve_query_set(set, 0..2, all, 0);
                encoder.copy_buffer_to_buffer(all, 0, read, 0, 16);
            }
            queue.submit([encoder.finish()]);
            settled();
            whole.push(began.elapsed().as_secs_f64() * 1e3);
            if let Some((_, _, read)) = &clock {
                read.slice(..)
                    .map_async(wgpu::MapMode::Read, |r| r.expect("the clock"));
                settled();
                {
                    let v = read.slice(..).get_mapped_range().expect("the clock");
                    let at = |i: usize| u64::from_le_bytes(v[i..i + 8].try_into().unwrap());
                    drawn.push(
                        at(8).saturating_sub(at(0)) as f64
                            * f64::from(queue.get_timestamp_period())
                            * 1e-6,
                    );
                }
                read.unmap();
            }
        }
        println!("{name}");
        for (name, v) in [
            ("the flesh told, on the processor", told),
            ("and sent", sent),
            ("the graphics processor, by its own clock", drawn),
            ("all of it, from the first to the last", whole),
        ] {
            if v.len() > 20 {
                let [a, b, c] = ordered(v[20..].to_vec());
                println!("  {name:<42} {a:>7.2} {b:>7.2} {c:>7.2}");
            }
        }
    }
    println!("sixty images a second leave 16.67 for all");
}
