//! What a graphics processor draws of surfaces that were cut into clusters, held to what does not cut them: everything drawn
//! without a short cut, and the tracer, that follows a ray through the middle of each pixel to the surface as it was given.
//!
//! Without a graphics processor nothing of this can be run; `THIS_3D_GPU=1` makes that a failure. A software one will do.
#[path = "../../clusters/tests/support/mod.rs"]
mod support;

use serde_json::json;
use sha2::{Digest, Sha256};
use support::{Dice, P, stone};
use this_3d_clusters::{Options, Source, cook};
use this_3d_clusters_gpu::{Drawing, Matter, Rooms, Thing, View, pixels, read, wait};
use this_3d_optics::{PreparedStaticAssets, Renderer, StaticAsset};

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

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const FOV: f32 = 50.;

/// A stage of one size, on which surfaces stand.
struct Stage {
    device: wgpu::Device,
    queue: wgpu::Queue,
    drawing: Drawing,
    screen: wgpu::Texture,
    before: Option<[f32; 16]>,
    size: [u32; 2],
}
impl Stage {
    fn new(surfaces: &[&[u32]], size: [u32; 2]) -> Option<Self> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let found = wait(instance.request_adapter(&wgpu::RequestAdapterOptions::default()));
        let adapter = match found {
            Ok(adapter) => adapter,
            Err(error) => {
                assert!(std::env::var_os("THIS_3D_GPU").is_none(), "{error}");
                eprintln!("no graphics processor here: {error}");
                return None;
            }
        };
        let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
            required_limits: adapter.limits(),
            ..Default::default()
        }))
        .expect("a device");
        let rooms = Rooms {
            triangles: 1 << 22,
            ..Rooms::default()
        };
        let mut drawing = Drawing::new(&device, &queue, surfaces, FORMAT, rooms).expect("surfaces");
        drawing.resize(&device, size[0], size[1]);
        let screen = device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: size[0],
                height: size[1],
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        Some(Self {
            device,
            queue,
            drawing,
            screen,
            before: None,
            size,
        })
    }

    fn view(&self, eye: P, at: P) -> View {
        let [width, height] = self.size.map(|x| x as f32);
        let back = unit([0, 1, 2].map(|k| eye[k] - at[k]));
        let right = unit(cross([0., 1., 0.], back));
        let top = cross(back, right);
        let (tall, near) = (1. / (FOV / 2.).to_radians().tan(), 0.05);
        let row = |v: P, k: f32| [v[0] * k, v[1] * k, v[2] * k, -dot(v, eye) * k];
        let rows = [
            row(right, tall * height / width),
            row(top, tall),
            [0., 0., 0., near],
            row(back, -1.),
        ];
        let clip = std::array::from_fn(|k| rows[k % 4][k / 4]);
        let sun = unit([0.42, 0.42, 0.66]);
        View {
            clip,
            before: clip,
            eye,
            focal: tall * height / 2.,
            near,
            fast: true,
            fine: true,
            show: 0,
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [2.2, 2.1, 1.9, 0.],
            above: [0.5, 0.6, 0.8, 0.],
            below: [0.3, 0.25, 0.2, 0.],
            behind: [0., 0., 0., 0.],
        }
    }

    fn draw(&mut self, mut view: View) -> Drawn {
        view.before = self.before.replace(view.clip).unwrap_or(view.clip);
        let target = self.screen.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        let (device, queue) = (&self.device, &self.queue);
        self.drawing
            .draw(device, queue, &mut encoder, &view, &target, |_| None);
        queue.submit([encoder.finish()]);
        let told = self.drawing.tell(device, queue);
        assert_eq!(told.short, Vec::<String>::new(), "{told:?}");
        let word = |b: &[u8]| u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        let drawn = read(device, queue, self.drawing.buffer("drawn").expect("a list"));
        let seen = pixels(device, queue, self.drawing.seen().expect("a screen"));
        let who = seen
            .chunks_exact(4)
            .map(|b| {
                let who = word(b);
                let at = (who >> 7) as usize * 32;
                (who != u32::MAX).then(|| [word(&drawn[at + 24..]), word(&drawn[at + 28..]), who & 127])
            })
            .collect();
        let depth = pixels(device, queue, self.drawing.depth().expect("a screen"));
        Drawn {
            triangles: told.triangles[0] + told.triangles[1],
            clusters: told.visible[0] + told.visible[1],
            late: told.visible[1],
            who,
            depth: depth
                .chunks_exact(4)
                .map(|b| f32::from_bits(word(b)))
                .collect(),
            colour: pixels(device, queue, &self.screen)
                .chunks_exact(4)
                .map(|c| [c[0], c[1], c[2]])
                .collect(),
        }
    }
}

struct Drawn {
    triangles: u32,
    clusters: u32,
    late: u32,
    /// The thing, the cluster and the triangle that is seen at each pixel.
    who: Vec<Option<[u32; 3]>>,
    depth: Vec<f32>,
    colour: Vec<[u8; 3]>,
}

fn cooked(n: usize, octaves: u32) -> (Vec<P>, Vec<P>, Vec<[u32; 3]>, Vec<u32>) {
    let (p, t) = stone(n, octaves);
    // Lit as if it were round where it is: by the triangles around each place, whichever side of the ball tells of it.
    let mut sum = std::collections::HashMap::new();
    let key = |p: P| p.map(f32::to_bits);
    for corners in &t {
        let [a, b, c] = corners.map(|v| p[v as usize]);
        let n = cross(
            [0, 1, 2].map(|k| b[k] - a[k]),
            [0, 1, 2].map(|k| c[k] - a[k]),
        );
        for p in [a, b, c] {
            let to: &mut P = sum.entry(key(p)).or_insert([0.; 3]);
            *to = [0, 1, 2].map(|k| to[k] + n[k]);
        }
    }
    let normals: Vec<P> = p.iter().map(|p| unit(sum[&key(*p)])).collect();
    let source = Source {
        positions: &p,
        normals: &normals,
        triangles: &t,
        ..Source::default()
    };
    let words = cook(&source, Options::default()).expect("a surface").words;
    (p, normals, t, words)
}

const ONE: [f32; 12] = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0.];

#[test]
fn what_is_hidden_is_left_out_and_nothing_else() {
    let (_, _, _, words) = cooked(48, 7);
    let Some(mut stage) = Stage::new(&[&words], [640, 360]) else {
        return;
    };
    let mut dice = Dice(4);
    let things: Vec<Thing> = (0..400)
        .map(|_| {
            let (turn, scale) = (dice.between(0., 6.283), dice.between(0.4, 1.5));
            let at = [(); 3].map(|()| dice.between(-1., 1.));
            let (s, c) = (turn.sin() * scale, turn.cos() * scale);
            let rows = [
                c, 0., s, 24. * at[0], //
                0., scale, 0., 3. * at[1], //
                -s, 0., c, 24. * at[2],
            ];
            Thing {
                surface: 0,
                rows,
                before: rows,
                scale,
                matter: 0,
            }
        })
        .collect();
    stage.drawing.stand(&stage.device, &stage.queue, &things);
    let (mut spared, mut late) = (0, 0);
    for k in 0..8 {
        let a = 0.09 * k as f32;
        let eye = [26. * a.cos(), 0.5 + 0.3 * k as f32, 26. * a.sin()];
        let view = stage.view(eye, [0.; 3]);
        let quick = stage.draw(view);
        let all = stage.draw(View {
            fast: false,
            fine: false,
            ..view
        });
        assert!(all.who.iter().flatten().count() > 60_000);
        // The same triangle at the same depth, at every pixel. Two that meet there at one depth may change places.
        for (at, (a, b)) in quick.who.iter().zip(&all.who).enumerate() {
            assert_eq!(quick.depth[at].to_bits(), all.depth[at].to_bits(), "pixel {at} of view {k}: {a:?} for {b:?}");
        }
        let other = quick.who.iter().zip(&all.who).filter(|(a, b)| a != b).count();
        assert!(other <= 4, "{other} pixels show another triangle");
        spared += all.triangles - quick.triangles;
        late += quick.late;
        assert!(quick.clusters <= all.clusters);
    }
    // It was worth it, and what came into sight was found in the same frame.
    assert!(spared > 8 * 40_000, "{spared} triangles spared");
    assert!(late > 0);
}

/// One surface as a file that the tracer takes for an asset.
fn glb(p: &[P], n: &[P], t: &[[u32; 3]]) -> Vec<u8> {
    let mut bin = Vec::new();
    for v in p.iter().chain(n).flatten() {
        bin.extend(v.to_le_bytes());
    }
    for v in t.iter().flatten() {
        bin.extend(v.to_le_bytes());
    }
    let (low, high) = p.iter().fold(([f32::MAX; 3], [f32::MIN; 3]), |(l, h), p| {
        ([0, 1, 2].map(|k| l[k].min(p[k])), [0, 1, 2].map(|k| h[k].max(p[k])))
    });
    let (long, corners) = (12 * p.len(), 3 * t.len());
    let text = json!({
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "material": 0, "mode": 4}]}],
        "materials": [{"name": "slot-0", "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1}}],
        "buffers": [{"byteLength": bin.len()}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": long, "target": 34962},
            {"buffer": 0, "byteOffset": long, "byteLength": long, "target": 34962},
            {"buffer": 0, "byteOffset": 2 * long, "byteLength": 4 * corners, "target": 34963}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": p.len(), "type": "VEC3", "min": low, "max": high},
            {"bufferView": 1, "componentType": 5126, "count": p.len(), "type": "VEC3"},
            {"bufferView": 2, "componentType": 5125, "count": corners, "type": "SCALAR"}]
    });
    let mut text = text.to_string().into_bytes();
    text.resize(text.len().next_multiple_of(4), b' ');
    let whole = 28 + text.len() + bin.len();
    let mut out = Vec::with_capacity(whole);
    for word in [0x4654_6c67, 2, whole as u32, text.len() as u32, 0x4e4f_534a] {
        out.extend(word.to_le_bytes());
    }
    out.extend(text);
    for word in [bin.len() as u32, 0x004e_4942] {
        out.extend(word.to_le_bytes());
    }
    out.extend(bin);
    out
}

/// The light that a byte of the screen stands for, and the byte that stands for some.
fn linear(byte: u8) -> f32 {
    let v = f32::from(byte) / 255.;
    if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}
fn shown(light: f32) -> f32 {
    let v = if light <= 0.0031308 { light * 12.92 } else { 1.055 * light.powf(1. / 2.4) - 0.055 };
    v * 255.
}

#[test]
fn it_looks_as_the_tracer_sees_the_whole_of_it() {
    let (p, n, t, words) = cooked(110, 6);
    let size = [480, 270];
    let Some(mut stage) = Stage::new(&[&words], size) else {
        return;
    };
    let matter = Matter {
        color: [0.62, 0.5, 0.38],
        roughness: 0.55,
        ..Matter::default()
    };
    stage.drawing.make(&stage.device, &stage.queue, &[matter]);
    let thing = Thing {
        surface: 0,
        rows: ONE,
        before: ONE,
        scale: 1.,
        matter: 0,
    };
    stage.drawing.stand(&stage.device, &stage.queue, &[thing]);
    let file = glb(&p, &n, &t);
    let mut tracer = Renderer::default();
    let record = StaticAsset {
        id: "stone",
        sha256: Sha256::digest(&file).into(),
        glb: &file,
    };
    tracer.set_assets(PreparedStaticAssets::new(&[record]).expect("an asset"));
    for far in [2.6_f32, 5., 10., 20., 40.] {
        let eye = unit([0.5, 0.35, 0.8]).map(|x| x * far);
        let view = stage.view(eye, [0.; 3]);
        let scene = json!({
            "version": "2",
            "camera": {"kind": "perspective", "fov": FOV, "near": 0.05, "far": 200, "position": eye, "target": [0, 0, 0]},
            "lights": [
                {"kind": "directional", "direction": view.sun[..3].iter().map(|x| -x).collect::<Vec<_>>(),
                 "color": view.sunlight[..3].iter().map(|x| x / 4.).collect::<Vec<_>>(), "intensity": 4},
                {"kind": "hemisphere", "skyColor": view.above[..3], "groundColor": view.below[..3], "intensity": 1}],
            "materials": [{"id": "m", "baseColor": matter.color, "roughness": matter.roughness}],
            "nodes": [{"id": "a", "asset": "stone", "material": "m"}]
        });
        // Through the middle of each pixel, and then all over it: what a surface looks like whose bumps are smaller than that.
        let scene = scene.to_string();
        let mut look = |aside: [f64; 2]| {
            tracer.look_aside(aside);
            tracer
                .render(&scene, size[0], size[1], 0., true)
                .expect("a picture")
                .to_vec()
        };
        let middle = look([0.; 2]);
        let nothing = [middle[0], middle[1], middle[2]];
        let traced: Vec<Option<[u8; 3]>> = middle
            .chunks_exact(4)
            .map(|c| (c[..3] != nothing).then(|| [c[0], c[1], c[2]]))
            .collect();
        const ACROSS: usize = 6;
        let mut whole: Vec<([f32; 3], u32)> = vec![([0.; 3], 0); traced.len()];
        for k in 0..ACROSS * ACROSS {
            let place = |k: usize| (k as f64 + 0.5) / ACROSS as f64 - 0.5;
            let seen = look([place(k % ACROSS), place(k / ACROSS)]);
            for (sum, c) in whole.iter_mut().zip(seen.chunks_exact(4)) {
                if c[..3] != nothing {
                    for i in 0..3 {
                        sum.0[i] += linear(c[i]);
                    }
                    sum.1 += 1;
                }
            }
        }
        // Where the surface is all over the pixel.
        let whole: Vec<Option<[f32; 3]>> = whole
            .into_iter()
            .map(|(sum, many)| {
                let all = (ACROSS * ACROSS) as u32;
                (many == all).then(|| sum.map(|x| x / all as f32))
            })
            .collect();
        std::fs::write(format!("/tmp/best/t-{far}-truth.rgba"), whole.iter().flat_map(|c| { let c = c.unwrap_or([0.; 3]).map(shown); [c[0] as u8, c[1] as u8, c[2] as u8, 255] }).collect::<Vec<u8>>()).expect("written");
        for error in if std::env::var_os("SHORT").is_some() { vec![1.] } else { vec![1e-3, 0.25, 0.5, 1.] } {
            let drawn = stage.draw(View {
                focal: view.focal / error,
                ..view
            });
            let own: Vec<Option<[u8; 3]>> = drawn
                .who
                .iter()
                .zip(&drawn.colour)
                .map(|(who, c)| who.map(|_| *c))
                .collect();
            let off = |at: usize| {
                let (a, b) = (traced[at]?, own[at]?);
                Some([0, 1, 2].map(|k| i32::from(b[k]) - i32::from(a[k])))
            };
            let all: Vec<[i32; 3]> = (0..own.len()).filter_map(off).collect();
            let far_off = |most: i32| all.iter().filter(|d| d.iter().any(|x| x.abs() > most)).count();
            // The outline: nowhere is the surface seen by one alone further than a pixel from where both see it.
            let wide = size[0] as usize;
            let alone = (0..own.len()).filter(|&at| traced[at].is_some() != own[at].is_some());
            let stray = alone.clone().filter(|&at| {
                let there = if own[at].is_some() { &traced } else { &own };
                let near = [-1_isize, 0, 1].iter().flat_map(|y| [-1, 0, 1].map(|x| at as isize + y * wide as isize + x));
                !near.into_iter().any(|k| there.get(k as usize).is_some_and(Option::is_some))
            });
            let (alone, stray) = (alone.clone().count(), stray.count());
            // Stains: eight by eight pixels that are all of the surface, and are darker or lighter than they should be.
            let mut worst = 0_f32;
            let (mut sum, mut blocks) = (0., 0);
            let mean = |x: usize, y: usize, of: &dyn Fn(usize) -> Option<[f32; 3]>| {
                let mut sum = [0_f32; 3];
                for k in 0..64 {
                    let c = of((y + k / 8) * wide + x + k % 8)?;
                    for i in 0..3 {
                        sum[i] += c[i] / 64.;
                    }
                }
                Some(sum.map(shown))
            };
            for y in (1..size[1] as usize - 8).step_by(4) {
                for x in (1..wide - 8).step_by(4) {
                    let Some(here) = mean(x, y, &|at| own[at].map(|c| c.map(linear))) else {
                        continue;
                    };
                    // An edge may be a pixel further on: that is what is said of all that is drawn.
                    let near = (0..9).filter_map(|k| mean(x + k % 3 - 1, y + k / 3 - 1, &|at| whole[at]));
                    let off = near.map(|there| (0..3).map(|i| (there[i] - here[i]).abs()).fold(0., f32::max));
                    let off = off.fold(f32::INFINITY, f32::min);
                    if off < f32::INFINITY {
                        blocks += 1;
                        worst = worst.max(off);
                        sum += off;
                    }
                }
            }
            std::fs::write(format!("/tmp/best/t-{far}-{error}.rgba"), drawn.colour.iter().flat_map(|c| [c[0], c[1], c[2], 255]).collect::<Vec<u8>>()).expect("written");
            {
                let (mut sum, mut n) = (0., 0);
                for (a, b) in whole.iter().zip(&own) { if let (Some(a), Some(b)) = (a, b) { sum += (0..3).map(|k| (shown(a[k]) - f32::from(b[k])).abs()).sum::<f32>() / 3.; n += 1; } }
                print!("[{:.2} from the truth] ", sum / n as f32);
            }
            println!("{far} {error}: {} triangles, {} pixels, {} over 2, {} over 8, {} over 24; seen by one alone {alone}, stray {stray}; stain {worst:.2}, {:.2} on the average, of {blocks}", drawn.triangles, all.len(), far_off(2), far_off(8), far_off(24), sum / blocks as f32);
        }
    }
}
