//! What a graphics processor draws of surfaces that were cut into clusters, held to what does not cut them: everything drawn
//! without a short cut, and the tracer, that follows a ray through the middle of each pixel to the surface as it was given.
//!
//! Without a graphics processor nothing of this can be run; `THIS_3D_GPU=1` makes that a failure. A software one will do.
mod around;
#[path = "native_static_gi/source.rs"]
mod native_static_gi_source;
#[path = "../../clusters/tests/support/mod.rs"]
mod support;
#[path = "../../clusters/tests/support/arm.rs"]
mod the_arm;

use around::{
    Given, NONE, Part, Ways, World, block, closed, corridor, cross, dot, flat, room, stones, stood,
    unit,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use support::{Dice, P, stone};
use the_arm::{arm, pose};
use this_3d_clusters::{Bone, FACETS, Options, Skin, Source, Tint, cook, gpu::MODULES};
use this_3d_clusters_gpu::{
    Cone, Drawing, Environment, Fog, Lamp, Matter, Refused, Rooms, Sky, Stone, Thing, Tone, View,
    pixels, read, wait,
};
use this_3d_optics::{PreparedStaticAssets, Renderer, StaticAsset};

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const FOV: f32 = 50.;

/// A stage of one size, on which surfaces stand.
struct Stage {
    adapter_info: wgpu::AdapterInfo,
    device: wgpu::Device,
    queue: wgpu::Queue,
    drawing: Drawing,
    screen: wgpu::Texture,
    size: [u32; 2],
}
impl Stage {
    fn new(surfaces: &[&[u32]], size: [u32; 2], rooms: Rooms) -> Option<Self> {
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
        let mut drawing = Drawing::new(&device, &queue, surfaces, FORMAT, rooms).expect("surfaces");
        drawing.resize(&device, size[0], size[1], 1.);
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
            adapter_info: adapter.get_info(),
            device,
            queue,
            drawing,
            screen,
            size,
        })
    }

    /// A frame that lacks nothing.
    fn whole(&mut self, view: View) -> Drawn {
        let drawn = self.draw(view);
        assert_eq!(drawn.short, Vec::<String>::new());
        drawn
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
            before: None,
            eye,
            focal: tall * height / 2.,
            near,
            fast: true,
            fine: true,
            shadow: false,
            steady: false,
            bounced: false,
            reflections: false,
            whole: false,
            cut: false,
            show: 0,
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [2.2, 2.1, 1.9, 0.],
            above: [0.5, 0.6, 0.8, 0.],
            below: [0.3, 0.25, 0.2, 0.],
            behind: [0., 0., 0., 0.],
            environment: Environment::AS_IT_IS,
        }
    }

    fn draw(&mut self, view: View) -> Drawn {
        let target = self.screen.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        let (device, queue) = (&self.device, &self.queue);
        self.drawing
            .draw(device, queue, &mut encoder, &view, &target, |_| None);
        queue.submit([encoder.finish()]);
        let told = self.drawing.tell(device, queue);
        let word = |b: &[u8]| u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        let drawn = read(device, queue, self.drawing.buffer("drawn").expect("a list"));
        let seen = pixels(device, queue, self.drawing.seen().expect("a screen"));
        let who = seen
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| {
                let who = word(b);
                let at = (who >> 7) as usize * 64;
                (who != u32::MAX)
                    .then(|| [word(&drawn[at + 24..]), word(&drawn[at + 28..]), who & 127])
            })
            .collect();
        let depth = pixels(device, queue, self.drawing.depth().expect("a screen"));
        Drawn {
            short: told.short,
            triangles: told.triangles[0] + told.triangles[1],
            clusters: told.visible[0] + told.visible[1],
            late: told.visible[1],
            shadow: told.shadow,
            waiting: told.waiting,
            coarser: told.shadow_coarser,
            who,
            depth: depth
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| f32::from_bits(word(b)))
                .collect(),
            colour: pixels(device, queue, &self.screen)
                .as_chunks::<4>()
                .0
                .iter()
                .map(|c| [c[0], c[1], c[2]])
                .collect(),
        }
    }
}

struct Drawn {
    /// Of what there was no room for all.
    short: Vec<String>,
    triangles: u32,
    clusters: u32,
    late: u32,
    /// Pages of the shadow that were drawn, and clusters in them; and those that wait.
    shadow: [u32; 2],
    waiting: u32,
    /// By how many levels the shadow of the sun is coarser than it should be, and those of the lamps are.
    coarser: [f32; 2],
    /// The thing, the cluster and the triangle that is seen at each pixel.
    who: Vec<Option<[u32; 3]>>,
    depth: Vec<f32>,
    colour: Vec<[u8; 3]>,
}

/// Lit as if it were round where it is: by the triangles around each place, whichever vertex tells of it.
fn round((p, t): (Vec<P>, Vec<[u32; 3]>)) -> Given {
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
    let normals = p.iter().map(|p| unit(sum[&key(*p)])).collect();
    (p, normals, t)
}
fn cooked(given: &Given) -> Vec<u32> {
    cooked_on(given, 0.)
}
/// On a grid of that step, or, if it is 0, on one that is as fine as its edges are long.
fn cooked_on((p, n, t): &Given, step: f32) -> Vec<u32> {
    let source = Source {
        positions: p,
        normals: n,
        tangents: &[],
        triangles: t,
        ..Source::default()
    };
    let options = Options {
        step,
        ..Options::default()
    };
    cook(&source, options).expect("a surface").words
}

const ONE: [f32; 12] = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0.];

#[test]
fn what_is_hidden_is_left_out_and_nothing_else() {
    let words = cooked(&round(stone(48, 7)));
    let rooms = Rooms {
        triangles: 1 << 22,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&[&words], [640, 360], rooms) else {
        return;
    };
    let mut dice = Dice(4);
    let things: Vec<Thing> = (0..400)
        .map(|_| {
            let (turn, scale) = (dice.between(0., 6.), dice.between(0.4, 1.5));
            let at = [(); 3].map(|()| dice.between(-1., 1.));
            let (s, c) = (turn.sin() * scale, turn.cos() * scale);
            let rows = [
                c,
                0.,
                s,
                24. * at[0], //
                0.,
                scale,
                0.,
                3. * at[1], //
                -s,
                0.,
                c,
                24. * at[2],
            ];
            Thing {
                surface: 0,
                rows,
                before: None,
                scale,
                matter: 0,
                bones: None,
            }
        })
        .collect();
    stage.drawing.stand(&stage.device, &stage.queue, &things);
    let (mut spared, mut late) = (0, 0);
    for k in 0..8 {
        let a = 0.09 * k as f32;
        let eye = [26. * a.cos(), 0.5 + 0.3 * k as f32, 26. * a.sin()];
        let view = stage.view(eye, [0.; 3]);
        let quick = stage.whole(view);
        let all = stage.whole(View {
            fast: false,
            fine: false,
            ..view
        });
        assert!(all.who.iter().flatten().count() > 60_000);
        // The same triangle at the same depth, at every pixel. Two that meet there at one depth may change places.
        for (at, (a, b)) in quick.who.iter().zip(&all.who).enumerate() {
            assert_eq!(
                quick.depth[at].to_bits(),
                all.depth[at].to_bits(),
                "pixel {at} of view {k}: {a:?} for {b:?}"
            );
        }
        let other = quick
            .who
            .iter()
            .zip(&all.who)
            .filter(|(a, b)| a != b)
            .count();
        assert!(other <= 4, "{other} pixels show another triangle");
        spared += all.triangles - quick.triangles;
        late += quick.late;
        assert!(quick.clusters <= all.clusters);
    }
    // It was worth it, and what came into sight was found in the same frame.
    assert!(spared > 8 * 40_000, "{spared} triangles spared");
    assert!(late > 0);
}

/// What lies right behind something is found to be hidden there too: of stones that stick out of a floor what is under it, though it is nearer
/// to the floor than it is large. It is looked for in boxes that are no larger than a quarter of what is looked for.
#[test]
fn what_is_close_behind_something_is_hidden_as_well() {
    let floor = round(sheet(64, |x, z| {
        0.004 * (x as f32 / 3.).sin() * (z as f32 / 4.).cos()
    }));
    let files = [cooked(&floor), cooked(&round(stone(48, 6)))];
    let rooms = Rooms {
        triangles: 1 << 22,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&[&files[0], &files[1]], [960, 540], rooms) else {
        return;
    };
    let mut dice = Dice(9);
    let mut things = vec![Thing {
        surface: 0,
        rows: put_at(9., [0.; 3]),
        before: None,
        scale: 9.,
        matter: 0,
        bones: None,
    }];
    for _ in 0..260 {
        let scale = dice.between(0.25, 0.6);
        let [x, z] = [(); 2].map(|()| dice.between(-8., 8.));
        things.push(Thing {
            surface: 1,
            rows: put_at(scale, [x, -0.55 * scale, z]),
            scale,
            ..things[0]
        });
    }
    stage.drawing.stand(&stage.device, &stage.queue, &things);
    let (mut drawn, mut shown) = (0, 0);
    for k in 0..4 {
        let a = 0.7 * k as f32;
        let view = stage.view([7. * a.cos(), 2.6, 7. * a.sin()], [0.; 3]);
        // Another place first, and then the same again: by then it is known what hides what.
        stage.whole(view);
        let own = stage.whole(view);
        let seen: std::collections::HashSet<[u32; 2]> =
            (own.who.iter().flatten()).map(|w| [w[0], w[1]]).collect();
        drawn += own.clusters;
        shown += seen.len();
    }
    println!("{drawn} clusters are drawn, and {shown} of them are seen");
    assert!(shown > 4 * 500, "{shown}");
    assert!((drawn as f32) < 2.4 * shown as f32, "{drawn} for {shown}");
}

/// One surface as a file that the tracer takes for an asset.
fn glb((p, n, t): &Given) -> Vec<u8> {
    let mut bin = Vec::new();
    for v in p.iter().chain(n).flatten() {
        bin.extend(v.to_le_bytes());
    }
    for v in t.iter().flatten() {
        bin.extend(v.to_le_bytes());
    }
    let (low, high) = p.iter().fold(([f32::MAX; 3], [f32::MIN; 3]), |(l, h), p| {
        (
            [0, 1, 2].map(|k| l[k].min(p[k])),
            [0, 1, 2].map(|k| h[k].max(p[k])),
        )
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
    if v <= 0.04045 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}
fn shown(light: f32) -> f32 {
    let v = if light <= 0.0031308 {
        light * 12.92
    } else {
        1.055 * light.powf(1. / 2.4) - 0.055
    };
    v * 255.
}

/// A surface that stands alone: drawn from its clusters, and followed by the rays of the tracer as it was given.
struct Alone {
    stage: Stage,
    tracer: Renderer,
    matter: Matter,
}
impl Alone {
    fn new(given: &Given, size: [u32; 2], rooms: Rooms) -> Option<Self> {
        let mut stage = Stage::new(&[&cooked(given)], size, rooms)?;
        let thing = Thing {
            surface: 0,
            rows: ONE,
            before: None,
            scale: 1.,
            matter: 0,
            bones: None,
        };
        stage.drawing.stand(&stage.device, &stage.queue, &[thing]);
        let mut own = Self::on(stage);
        own.trace(given);
        Some(own)
    }
    fn on(stage: Stage) -> Self {
        let mut own = Self {
            stage,
            tracer: Renderer::default(),
            matter: Matter::default(),
        };
        own.make(Matter {
            base_color: [0.62, 0.5, 0.38],
            roughness: 0.55,
            ..Matter::default()
        });
        own
    }
    /// What the tracer sees from now on.
    fn trace(&mut self, given: &Given) {
        let file = glb(given);
        let record = StaticAsset {
            id: "given",
            sha256: Sha256::digest(&file).into(),
            glb: &file,
        };
        let assets = PreparedStaticAssets::new(&[record]).expect("an asset");
        self.tracer.set_assets(assets);
    }
    fn make(&mut self, matter: Matter) {
        let (device, queue) = (&self.stage.device, &self.stage.queue);
        self.stage.drawing.make(device, queue, &[matter]);
        self.matter = matter;
    }
    /// What the tracer sees in the light of `view`, from `eye` towards `at`.
    fn truth(&mut self, view: &View, eye: P, at: P) -> Truth {
        let scene = self.scene(view, eye, at);
        truth(&mut self.tracer, &scene, self.stage.size)
    }
    fn scene(&self, view: &View, eye: P, at: P) -> String {
        let matter = &self.matter;
        let mut scene = json!({
            "version": "2",
            "camera": {"kind": "perspective", "fov": FOV, "near": view.near, "far": 200, "position": eye, "target": at},
            "lights": [
                {"kind": "directional", "direction": view.sun[..3].iter().map(|x| -x).collect::<Vec<_>>(), "castsShadow": view.shadow,
                 "color": view.sunlight[..3].iter().map(|x| x / 4.).collect::<Vec<_>>(), "intensity": 4},
                {"kind": "hemisphere", "skyColor": view.above[..3], "groundColor": view.below[..3], "intensity": 1}],
            "materials": [{"id": "m", "baseColor": matter.base_color, "roughness": matter.roughness, "metallic": matter.metallic}],
            "nodes": [{"id": "a", "asset": "given", "material": "m", "castsShadow": true, "receivesShadow": true}]
        });
        // It looks for shadows no further than it is told to.
        if view.shadow {
            scene["lights"][0]["shadowExtent"] = json!(100);
        }
        scene.to_string()
    }
}

/// What the tracer sees of the whole surface: through the middle of each pixel, and as the mean of many rays all over it, that
/// is what a surface looks like whose bumps are smaller than a pixel. The second is there where the surface fills the pixel.
struct Truth {
    middle: Vec<Option<[u8; 3]>>,
    whole: Vec<Option<[f32; 3]>>,
}
fn truth(tracer: &mut Renderer, scene: &str, size: [u32; 2]) -> Truth {
    const ACROSS: usize = 6;
    let mut look = |aside: [f64; 2]| {
        tracer.look_aside(aside);
        let seen = tracer.render(scene, size[0], size[1], 0., true);
        seen.expect("a picture").to_vec()
    };
    let middle = look([0.; 2]);
    let nothing = [middle[0], middle[1], middle[2]];
    let mut sums = vec![([0_f32; 3], 0); middle.len() / 4];
    for k in 0..ACROSS * ACROSS {
        let place = |k: usize| (k as f64 + 0.5) / ACROSS as f64 - 0.5;
        let seen = look([place(k % ACROSS), place(k / ACROSS)]);
        for ((sum, many), c) in sums.iter_mut().zip(seen.as_chunks::<4>().0.iter()) {
            if c[..3] != nothing {
                *sum = [0, 1, 2].map(|i| sum[i] + linear(c[i]));
                *many += 1;
            }
        }
    }
    let all = ACROSS * ACROSS;
    let of = |c: &[u8; 4]| (c[..3] != nothing).then(|| [c[0], c[1], c[2]]);
    Truth {
        middle: middle.as_chunks::<4>().0.iter().map(of).collect(),
        whole: sums
            .into_iter()
            .map(|(sum, many)| (many == all).then(|| sum.map(|x| x / all as f32)))
            .collect(),
    }
}

/// How far what was drawn is from that.
#[derive(Debug)]
struct Off {
    triangles: u32,
    pixels: usize,
    /// Pixels that are more than 2 of 255 off what the tracer sees through their middle.
    other: usize,
    /// Pixels that only one of the two has, and that are further than one pixel from where both have the surface.
    stray: usize,
    /// How far a pixel is on the average from the mean of what is in it, of 255.
    noise: f32,
    /// The same for eight by eight pixels at once, that a bump does not explain: a surface that is darker or lighter there.
    stain: f32,
    blocks: usize,
}
fn off(drawn: &Drawn, truth: &Truth, size: [u32; 2]) -> Off {
    let wide = size[0] as usize;
    let own = |at: usize| {
        drawn
            .who
            .get(at)
            .copied()
            .flatten()
            .map(|_| drawn.colour[at])
    };
    let theirs = |at: usize| truth.middle.get(at).copied().flatten();
    let (mut pixels, mut other, mut stray) = (0, 0, 0);
    for at in 0..drawn.who.len() {
        match (theirs(at), own(at)) {
            (Some(a), Some(b)) => {
                pixels += 1;
                other += usize::from((0..3).any(|k| a[k].abs_diff(b[k]) > 2));
            }
            (None, None) => (),
            (a, _) => {
                let around = (0..9).map(|k| (at + (k / 3) * wide + k % 3).wrapping_sub(wide + 1));
                let there = |k: usize| if a.is_some() { own(k) } else { theirs(k) };
                stray += usize::from(!around.into_iter().any(|k| there(k).is_some()));
            }
        }
    }
    let (mut noise, mut many) = (0., 0);
    for (at, whole) in truth.whole.iter().enumerate() {
        if let (Some(a), Some(b)) = (whole, own(at)) {
            noise += (0..3)
                .map(|k| (shown(a[k]) - f32::from(b[k])).abs())
                .sum::<f32>()
                / 3.;
            many += 1;
        }
    }
    let mean = |x: usize, y: usize, of: &dyn Fn(usize) -> Option<[f32; 3]>| {
        let mut sum = [0_f32; 3];
        for k in 0..64 {
            let c = of((y + k / 8) * wide + x + k % 8)?;
            sum = [0, 1, 2].map(|i| sum[i] + c[i] / 64.);
        }
        Some(sum.map(shown))
    };
    let (mut stain, mut blocks) = (0., 0);
    for y in (1..size[1] as usize - 8).step_by(4) {
        for x in (1..wide - 8).step_by(4) {
            let Some(here) = mean(x, y, &|at| own(at).map(|c| c.map(linear))) else {
                continue;
            };
            // An edge may be a pixel further on: that is what is said of all that is drawn.
            let near =
                (0..9).filter_map(|k| mean(x + k % 3 - 1, y + k / 3 - 1, &|at| truth.whole[at]));
            let far = near.map(|there| {
                (0..3)
                    .map(|i| (there[i] - here[i]).abs())
                    .fold(0., f32::max)
            });
            let far = far.fold(f32::INFINITY, f32::min);
            if far < f32::INFINITY {
                blocks += 1;
                stain += far;
            }
        }
    }
    Off {
        triangles: drawn.triangles,
        pixels,
        other,
        stray,
        noise: noise / many as f32,
        stain: stain / blocks as f32,
        blocks,
    }
}

#[test]
fn it_looks_as_the_tracer_sees_the_whole_of_it() {
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&round(stone(110, 6)), size, Rooms::default()) else {
        return;
    };
    for far in [2.6_f32, 5., 10., 20., 40.] {
        let eye = unit([0.5, 0.35, 0.8]).map(|x| x * far);
        let view = alone.stage.view(eye, [0.; 3]);
        let truth = alone.truth(&view, eye, [0.; 3]);
        let mut at = |error: f32| {
            let view = View {
                focal: view.focal / error,
                ..view
            };
            let off = off(&alone.stage.whole(view), &truth, size);
            println!("{far} away, {error} of a pixel: {off:?}");
            // Never a pixel of the surface where there is none, nor a hole.
            assert_eq!(off.stray, 0, "{far} away, {error} of a pixel: {off:?}");
            off
        };
        // Every triangle that there is: the same picture, but for a triangle that is thinner than what either tells apart.
        let whole = at(1e-3);
        assert!(whole.other * 150 <= whole.pixels, "{far} away: {whole:?}");
        // Fewer, by what is said of how far they are off. A picture of every triangle is itself this far from the truth, one
        // ray a pixel being all that it has; what is left out may add that much to it, and stains nothing. From afar, where a
        // pixel has many triangles, fewer are nearer to the truth than all.
        let mut before = whole.triangles;
        for (error, more) in [(0.25, 0.05), (0.5, 0.4), (1., 1.4)] {
            let fewer = at(error);
            let most = if far < 20. {
                whole.noise + more
            } else {
                0.8 * whole.noise
            };
            assert!(
                fewer.noise <= most,
                "{far} away, {error} of a pixel: {fewer:?}"
            );
            assert!(
                fewer.stain < if fewer.blocks > 100 { 0.6 } else { 1. },
                "{far} away, {error} of a pixel: {fewer:?}"
            );
            assert!(
                fewer.triangles < before,
                "{far} away, {error} of a pixel: {fewer:?}"
            );
            before = fewer.triangles;
        }
        assert!(
            before as usize * 20 < 11 * whole.triangles as usize || far < 3.,
            "{far} away: {before} triangles"
        );
    }
}

#[test]
fn nobody_sees_that_another_level_was_taken() {
    let size = [480, 270];
    let Some(Alone { mut stage, .. }) = Alone::new(&round(stone(110, 6)), size, Rooms::default())
    else {
        return;
    };
    // The same walk towards it twice, with every triangle and with as few as may be. What changes from one picture to the next
    // is the walk, and with fewer triangles, those that others took the place of.
    let mut walk = |error: f32| {
        let mut last: Option<Drawn> = None;
        let (mut pixel, mut patch, mut steps) = (0., 0_f32, 0);
        for step in 0..120 {
            let eye = unit([0.5, 0.35, 0.8]).map(|x| x * 9. * 0.996_f32.powi(step));
            let view = stage.view(eye, [0.; 3]);
            let drawn = stage.whole(View {
                focal: view.focal / error,
                ..view
            });
            if let Some(last) = last {
                let both = |at: usize| {
                    let there = drawn.who[at].is_some() && last.who[at].is_some();
                    there.then(|| (last.colour[at], drawn.colour[at]))
                };
                let (mut sum, mut many) = (0., 0);
                for (a, b) in (0..drawn.who.len()).filter_map(both) {
                    sum += (0..3).map(|k| f32::from(a[k].abs_diff(b[k]))).sum::<f32>() / 3.;
                    many += 1;
                }
                pixel += sum / many as f32;
                steps += 1;
                // Eight by eight pixels at once: one of the clusters, that gives way to another.
                let wide = size[0] as usize;
                let mut worst = 0_f32;
                for y in (1..size[1] as usize - 8).step_by(4) {
                    for x in (1..wide - 8).step_by(4) {
                        let here: Vec<_> = (0..64)
                            .map_while(|k| both((y + k / 8) * wide + x + k % 8))
                            .collect();
                        if here.len() == 64 {
                            let by = |k: usize| {
                                here.iter()
                                    .map(|(a, b)| f32::from(b[k]) - f32::from(a[k]))
                                    .sum::<f32>()
                            };
                            worst = (0..3).fold(worst, |worst, k| worst.max((by(k) / 64.).abs()));
                        }
                    }
                }
                patch = patch.max(worst);
            }
            last = Some(drawn);
        }
        (pixel / steps as f32, patch)
    };
    let (every, few) = (walk(1e-3), walk(1.));

    // A picture of every triangle glitters as they pass under the middles of the pixels, and that of fewer does so less. No
    // patch of it changes at once by more than the walk itself changes some patch.
    assert!(few.0 < 0.85 * every.0, "{few:?} for {every:?}");
    assert!(few.1 < every.1 + 1.5, "{few:?} for {every:?}");
}

#[test]
fn what_there_is_no_room_for_is_named_and_the_rest_is_drawn() {
    let whole = Rooms::default();
    let cases = [
        (
            "triangles",
            Rooms {
                triangles: 3000,
                ..whole
            },
        ),
        (
            "visible",
            Rooms {
                visible: 90,
                ..whole
            },
        ),
        (
            "clusters",
            Rooms {
                clusters: 600,
                ..whole
            },
        ),
        ("nodes", Rooms { nodes: 7, ..whole }),
        ("pages", Rooms { pages: 5, ..whole }),
        ("casts", Rooms { casts: 20, ..whole }),
    ];
    let given = round(stone(110, 6));
    for (name, rooms) in cases {
        let Some(Alone { mut stage, .. }) = Alone::new(&given, [320, 180], rooms) else {
            return;
        };
        // A tree is gone down without any room but that for where one begins: what there is too little of is things.
        let things = [Thing {
            surface: 0,
            rows: ONE,
            before: None,
            scale: 1.,
            matter: 0,
            bones: None,
        }; 9];
        let many = if name == "nodes" { 9 } else { 1 };
        (stage.drawing).stand(&stage.device, &stage.queue, &things[..many]);
        let view = View {
            shadow: true,
            ..stage.view([1.4, 1., 2.2], [0.; 3])
        };
        // Twice: the second is chosen by what the first one drew.
        for _ in 0..2 {
            let drawn = stage.draw(view);
            // Of pages there is always enough in the end: the shadow gets coarser.
            if name != "pages" || !drawn.short.is_empty() {
                assert_eq!(drawn.short, [name], "{rooms:?}");
            }
            assert!(drawn.triangles <= 2 * rooms.triangles);
            assert!(
                drawn.who.iter().flatten().count() > 0,
                "{name}: nothing is drawn"
            );
            // A page that lacks something is no page to be kept.
            assert!(name != "casts" || drawn.shadow[0] > 0);
        }
        if name == "pages" {
            let last = (0..16).map(|_| stage.draw(view).short).last();
            assert_eq!(last, Some(Vec::new()), "pages in the end");
        }
    }
}

/// A sheet of `n` by `n` squares, four metres wide, that shows its face upwards.
fn sheet(n: u32, high: impl Fn(u32, u32) -> f32) -> (Vec<P>, Vec<[u32; 3]>) {
    let at = |k: u32| (k as f32 / n as f32 - 0.5) * 4.;
    let (mut p, mut t) = (Vec::new(), Vec::new());
    for z in 0..=n {
        for x in 0..=n {
            p.push([at(x), high(x, z), at(z)]);
            if x < n && z < n {
                let a = z * (n + 1) + x;
                t.push([a, a + n + 1, a + 1]);
                t.push([a + 1, a + n + 1, a + n + 2]);
            }
        }
    }
    (p, t)
}

#[test]
fn mineral_detail_follows_its_material_and_fades_below_a_pixel() {
    let plane = cooked(&round(sheet(1, |_, _| 0.)));
    let Some(mut stage) = Stage::new(&[&plane], [100, 80], Rooms::default()) else {
        return;
    };
    // Slide a flat tile across the same view. The whole frame stays on the tile.
    let view = stage.view([0., 1.5, 0.2], [0.; 3]);
    let mut draw = |x, stone| {
        let mut rows = ONE;
        rows[3] = x;
        let tile = Thing {
            surface: 0,
            bones: None,
            rows,
            before: None,
            scale: 1.,
            matter: 0,
        };
        stage.drawing.stand(&stage.device, &stage.queue, &[tile]);
        stage
            .drawing
            .make_with_stone(&stage.device, &stage.queue, &[(Matter::default(), stone)]);
        let image = stage.whole(view);
        assert!(image.who.iter().all(Option::is_some));
        image.colour
    };
    let delta = |a: &[[u8; 3]], b: &[[u8; 3]]| {
        a.iter()
            .flatten()
            .zip(b.iter().flatten())
            .map(|(&a, &b)| f32::from(a.abs_diff(b)))
            .sum::<f32>()
            / (3 * a.len()) as f32
    };
    let local = Some(Stone::new(0.55, 0.8, false).unwrap());
    let world = Some(Stone::new(0.55, 0.8, true).unwrap());
    let plain = draw(0., None);
    let start = draw(0., local);
    assert!(delta(&start, &plain) > 3.);
    assert!(delta(&start, &draw(0.45, local)) > 3.);
    assert!(delta(&start, &draw(0.45, world)) < 0.5);
    let tiny = Some(Stone::new(0.001, 1., false).unwrap());
    assert_eq!(draw(0., tiny), plain);
}

#[test]
fn a_triangle_as_large_as_the_screen_is_lit_as_the_tracer_lights_it() {
    // Two of them, from close by, whose corners are lit as if they leaned, each another way: none of them away from the eye, for
    // there the tracer goes by the triangle.
    let (p, t) = sheet(1, |_, _| 0.);
    let n = [
        [-0.1, 1., 0.3],
        [0.4, 1., 0.1],
        [-0.1, 1., -0.2],
        [0.4, 1., 0.3],
    ]
    .map(unit);
    let Some(mut alone) = Alone::new(&(p, n.to_vec(), t), [320, 180], Rooms::default()) else {
        return;
    };
    let (eye, at) = ([1.5, 0.9, 1.8], [-0.1, 0., 0.]);
    for (roughness, metallic) in [(0.9, 0.), (0.35, 0.), (0.9, 1.), (0.6, 1.)] {
        alone.make(Matter {
            base_color: [0.9, 0.55, 0.3],
            roughness,
            metallic,
            ..Matter::default()
        });
        let view = alone.stage.view(eye, at);
        let truth = alone.truth(&view, eye, at);
        let off = off(&alone.stage.whole(view), &truth, [320, 180]);
        assert!(off.pixels > 20_000 && off.triangles == 2 && off.stray == 0);
        assert!(
            off.other * 200 <= off.pixels,
            "{roughness} rough, {metallic} metal: {off:?}"
        );
    }
}

/// Where the places of a cluster take more bits than there are beside what else is told of a vertex, they go on behind it: small things that are far
/// from one another, on the finest grid that there can be.
#[test]
fn what_lies_far_apart_on_the_finest_grid_is_where_it_was_given() {
    let mut dice = Dice(12);
    let (mut p, mut n, mut t) = (Vec::new(), Vec::new(), Vec::new());
    for _ in 0..90 {
        let at = [2.4, 1.2, 2.4].map(|wide| dice.between(-wide, wide));
        let mut size = || dice.between(0.12, 0.3);
        let (a, b, c) = (size(), size(), size());
        let corners = [[0.; 3], [a, 0., 0.], [0., b, 0.], [0., 0., c]]
            .map(|own| [0, 1, 2].map(|k| own[k] + at[k]));
        for own in [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]] {
            let [a, b, c] = own.map(|k: usize| corners[k]);
            let from = p.len() as u32;
            let side = |to: P| [0, 1, 2].map(|k| to[k] - a[k]);
            p.extend([a, b, c]);
            n.extend([unit(cross(side(b), side(c))); 3]);
            t.push([from, from + 1, from + 2]);
        }
    }
    let given = (p, n, t);
    let words = cooked_on(&given, 5.4 / (1 << 20) as f32);
    let (first, many) = (words[4] as usize, words[5] as usize);
    for how in (0..many).map(|c| words[first + 20 * c + 12]) {
        let bits: u32 = [14, 19, 24].iter().map(|k| (how >> k) & 31).sum();
        assert!(bits > 48, "{bits} bits tell a place");
    }
    let size = [480, 270];
    let Some(mut stage) = Stage::new(&[&words], size, Rooms::default()) else {
        return;
    };
    let thing = Thing {
        surface: 0,
        rows: ONE,
        before: None,
        scale: 1.,
        matter: 0,
        bones: None,
    };
    stage.drawing.stand(&stage.device, &stage.queue, &[thing]);
    let mut alone = Alone::on(stage);
    alone.trace(&given);
    let eye = [3.1, 2.2, 3.6];
    let view = alone.stage.view(eye, [0.; 3]);
    let truth = alone.truth(&view, eye, [0.; 3]);
    let off = off(&alone.stage.whole(view), &truth, size);
    assert!(off.pixels > 10_000 && off.stray == 0, "{off:?}");
    assert!(off.other * 150 <= off.pixels, "{off:?}");
}

#[test]
fn bumps_that_are_too_small_to_be_drawn_are_lit_as_what_they_are() {
    // Points as high as they are apart, wherever chance put them: from afar, twenty of them to a pixel.
    let high = |x: u32, z: u32| {
        let h =
            (x.wrapping_mul(0x9e37_79b1) ^ z.wrapping_mul(0x85eb_ca77)).wrapping_mul(0xc2b2_ae3d);
        (h >> 16) as f32 / 65535. * 4. / 256.
    };
    let Some(mut alone) = Alone::new(&round(sheet(256, high)), [320, 180], Rooms::default()) else {
        return;
    };
    for (roughness, eye) in [
        (1., [6., 9., 12.]),
        (1., [14., 2.5, 3.]),
        (0.4, [6., 9., 12.]),
    ] {
        alone.make(Matter {
            base_color: [0.7, 0.6, 0.5],
            roughness,
            ..Matter::default()
        });
        // From a low sun, that one side of each bump sees and the other does not.
        let sun = unit([0.9, 0.18, 0.3]);
        let view = View {
            sun: [sun[0], sun[1], sun[2], 0.],
            above: [0.1, 0.12, 0.16, 0.],
            below: [0.06, 0.05, 0.04, 0.],
            ..alone.stage.view(eye, [0.; 3])
        };
        let truth = alone.truth(&view, eye, [0.; 3]);
        let drawn = alone.stage.whole(view);
        let mut sums = [[0_f32; 3]; 2];
        let mut many = 0;
        for (at, whole) in truth.whole.iter().enumerate() {
            if let (Some(whole), Some(_)) = (whole, drawn.who[at]) {
                let own = drawn.colour[at].map(linear);
                sums = [
                    [0, 1, 2].map(|k| sums[0][k] + whole[k]),
                    [0, 1, 2].map(|k| sums[1][k] + own[k]),
                ];
                many += 1;
            }
        }
        let [there, here] = sums.map(|sum| sum.map(|x| shown(x / many as f32)));
        println!("{roughness} rough from {eye:?}, {many} pixels: {here:?} for {there:?}");
        assert!(many > 400 && drawn.triangles < 131_072 / 40);
        let off = (0..3)
            .map(|k| (there[k] - here[k]).abs())
            .fold(0., f32::max);
        assert!(off < 5., "{here:?} for {there:?}");
    }
}

#[test]
fn the_shadow_of_the_sun_is_where_the_tracer_has_it() {
    // A stone over a ground with hills, one surface of two pieces.
    let (mut p, mut t) = sheet(96, |x, z| {
        0.12 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    });
    let (stone, faces) = stone(48, 5);
    let from = p.len() as u32;
    p.extend(
        stone
            .iter()
            .map(|p| [0.45 * p[0] + 0.2, 0.45 * p[1] + 0.75, 0.45 * p[2] - 0.1]),
    );
    t.extend(faces.iter().map(|t| t.map(|v| v + from)));
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&round((p, t)), size, Rooms::default()) else {
        return;
    };
    // How many of the pixels that no edge passes near may be otherwise: where the shadow of a bump is less than a pixel.
    for (sun, eye, most) in [
        ([0.5, 0.7, 0.3], [1.5, 1.6, 2.4], 0.003),
        ([0.8, 0.25, -0.3], [1.5, 1.6, 2.4], 0.003),
        ([-0.6, 0.5, -0.5], [0.4, 0.6, 1.4], 0.001),
        ([0.5, 0.6, 0.3], [9., 8., 14.], 0.03),
    ] {
        let sun = unit(sun);
        let view = View {
            sun: [sun[0], sun[1], sun[2], 0.],
            shadow: true,
            ..alone.stage.view(eye, [0., 0.2, 0.])
        };
        let mut look = |shadow: bool| {
            let scene = alone.scene(&View { shadow, ..view }, eye, [0., 0.2, 0.]);
            alone.tracer.look_aside([0.; 2]);
            let seen = alone
                .tracer
                .render(&scene, size[0], size[1], 0., true)
                .expect("a picture");
            seen.as_chunks::<4>()
                .0
                .iter()
                .map(|c| [c[0], c[1], c[2]])
                .collect::<Vec<_>>()
        };
        let (theirs, open) = (look(true), look(false));
        let drawn = alone.stage.whole(view);
        let wide = size[0] as usize;
        let far = |a: [u8; 3], b: [u8; 3]| (0..3).map(|k| a[k].abs_diff(b[k])).max().unwrap_or(0);
        let dark = |at: usize| far(theirs[at], open[at]) > 6;
        let (mut edge, mut inside, mut shade, mut wrong) = (0, 0, 0, 0);
        for y in 3..size[1] as usize - 3 {
            for x in 3..wide - 3 {
                let at = y * wide + x;
                if drawn.who[at].is_none() {
                    continue;
                }
                let around = |far: isize| {
                    (-far..=far).flat_map(move |v| {
                        (-far..=far).map(move |u| (at as isize + v * wide as isize + u) as usize)
                    })
                };
                // An edge of the shadow, or of what is seen, passes near here.
                if around(2).any(|k| dark(k) != dark(at) || drawn.who[k].is_none()) {
                    edge += 1;
                    continue;
                }
                inside += 1;
                shade += usize::from(dark(at));
                wrong += usize::from(far(theirs[at], drawn.colour[at]) > 12);
            }
        }
        println!(
            "{sun:?} from {eye:?}: {inside} pixels, {shade} of them in the shadow, {wrong} otherwise, and {edge} near an edge"
        );
        assert!(wrong as f32 <= most * inside as f32, "{wrong} of {inside}");
        assert!(shade > 1000 || eye[0] > 5., "{shade} pixels in the shadow");
    }
}

#[test]
fn a_shadow_goes_with_what_casts_it_and_is_drawn_again_nowhere_else() {
    let ground = round(sheet(64, |x, z| {
        0.1 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    }));
    let files = [cooked(&ground), cooked(&round(stone(40, 5)))];
    let files = [&files[0][..], &files[1][..]];
    let size = [480, 270];
    let place = |scale: f32, at: P| {
        [
            scale, 0., 0., at[0], 0., scale, 0., at[1], 0., 0., scale, at[2],
        ]
    };
    let things = |k: f32| {
        let thing = |surface, rows, scale| Thing {
            surface,
            rows,
            before: None,
            scale,
            matter: 0,
            bones: None,
        };
        [
            thing(0, place(3., [0.; 3]), 3.),
            thing(1, place(0.4, [-2. + 0.05 * k, 0.9, 0.3]), 0.4),
            thing(1, place(0.5, [2.2, 0.7, -1.2]), 0.5),
        ]
    };
    let Some(mut stage) = Stage::new(&files, size, Rooms::default()) else {
        return;
    };
    let low = unit([0.7, 0.45, 0.35]);
    let view = View {
        shadow: true,
        sun: [low[0], low[1], low[2], 0.],
        ..stage.view([1., 2.6, 5.5], [0., 0.2, 0.])
    };
    let stand =
        |stage: &mut Stage, k: f32| stage.drawing.stand(&stage.device, &stage.queue, &things(k));
    stand(&mut stage, 0.);
    let first = stage.whole(view);
    let still = stage.whole(view);
    assert!(first.shadow[0] > 30, "{:?}", first.shadow);
    // Nobody moved: nothing is drawn again.
    assert_eq!(still.shadow, [0; 2]);
    assert!(still.colour == first.colour);
    let mut again = 0;
    for k in 1..12 {
        stand(&mut stage, k as f32);
        let moved = stage.whole(view);
        again += moved.shadow[0];
        // As if it had always stood there.
        let mut other = Stage::new(&files, size, Rooms::default()).expect("the same device");
        stand(&mut other, k as f32);
        let anew = other.whole(view);
        let off = moved
            .colour
            .iter()
            .zip(&anew.colour)
            .filter(|(a, b)| a != b)
            .count();
        assert_eq!(off, 0, "{off} pixels keep something of before, at step {k}");
        assert!(
            moved.shadow[0] * 3 < anew.shadow[0],
            "{:?} for {:?}",
            moved.shadow,
            anew.shadow
        );
    }
    assert!(again > 11, "{again} pages");
    // From one place to another that has nothing of the first: it leaves none of its shadow here, and has all of it there.
    for k in [60., 25., 11.] {
        stand(&mut stage, k);
        let moved = stage.whole(view);
        let mut other = Stage::new(&files, size, Rooms::default()).expect("the same device");
        stand(&mut other, k);
        let anew = other.whole(view);
        assert!(moved.colour == anew.colour, "at {k}");
    }
    // It has come to rest, without anybody telling so.
    assert_eq!(stage.whole(view).shadow, [0; 2]);
    // The eye goes on, and has most of what it needs.
    let walked = stage.whole(View {
        shadow: true,
        sun: view.sun,
        ..stage.view([1.1, 2.6, 5.5], [0.1, 0.2, 0.])
    });
    println!(
        "{:?} at first, {again} in eleven steps, {:?} for an eye that walks",
        first.shadow, walked.shadow
    );
    assert!(
        walked.shadow[0] * 3 < first.shadow[0],
        "{:?}",
        walked.shadow
    );
    drop(stage);
    // Several declarations can precede one draw; use a separate stage so the camera witness above keeps its original history.
    let mut multiple = Stage::new(&files, size, Rooms::default()).expect("the same device");
    stand(&mut multiple, 11.);
    let mut previous = multiple.whole(view);
    for (middle, end) in [(60., 60.), (11., 25.)] {
        stand(&mut multiple, middle);
        stand(&mut multiple, end);
        let moved = multiple.whole(view);
        let mut other = Stage::new(&files, size, Rooms::default()).expect("the same device");
        stand(&mut other, end);
        let cold = other.whole(view);
        assert!(cold.colour != previous.colour, "the move must be visible");
        assert!(
            moved.colour == cold.colour,
            "after undrawn {middle}, at {end}"
        );
        previous = moved;
    }
    assert_eq!(multiple.whole(view).shadow, [0; 2]);
}

/// A frame that is cut short, for whoever measures what its passes take, comes to no shadow: what has moved meanwhile, things and lamps, is still
/// to be seen by the next whole one, however many such frames went by.
#[test]
fn what_moved_while_frames_were_cut_short_casts_its_shadow_where_it_is_now() {
    let ground = round(sheet(64, |x, z| {
        0.1 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    }));
    let files = [cooked(&ground), cooked(&round(stone(40, 5)))];
    let files = [&files[0][..], &files[1][..]];
    let size = [480, 270];
    let things = |k: f32| {
        let thing = |surface, scale: f32, at: P| Thing {
            surface,
            rows: [
                scale, 0., 0., at[0], 0., scale, 0., at[1], 0., 0., scale, at[2],
            ],
            before: None,
            scale,
            matter: 0,
            bones: None,
        };
        let mut things = vec![
            thing(0, 3., [0.; 3]),
            thing(1, 0.4, [-2. + 0.05 * k, 0.9, 0.3]),
            thing(1, 0.5, [2.2, 0.7, -1.2]),
        ];
        // At last one of them is gone, and all is another than before.
        if k == 40. {
            things.pop();
        }
        things
    };
    let lamps = |k: f32| {
        let mut lamps = lamps_about(6, 4., &mut Dice(9));
        lamps[0] = Lamp {
            position: [-1.6 + 0.05 * k, 2.2, 0.9],
            distance: 4.,
            cone: None,
            ..lamps[0]
        };
        lamps
    };
    let Some(mut stage) = Stage::new(&files, size, Rooms::default()) else {
        return;
    };
    let low = unit([0.7, 0.45, 0.35]);
    let view = View {
        shadow: true,
        sun: [low[0], low[1], low[2], 0.],
        ..stage.view([1., 2.6, 5.5], [0., 0.2, 0.])
    };
    let tell = |stage: &mut Stage, k: f32| {
        stage.drawing.stand(&stage.device, &stage.queue, &things(k));
        stage.drawing.shine(&stage.queue, &lamps(k));
    };
    tell(&mut stage, 0.);
    let mut before = stage.whole(view);
    let shadows = (stage.drawing.passes().iter()).position(|&own| own == "shadow, pages");
    let shadows = shadows.expect("shadows");
    for k in [60., 25., 40.] {
        tell(&mut stage, k);
        stage.drawing.only(shadows);
        // More than it takes for what has moved to be at rest.
        for _ in 0..12 {
            stage.draw(view);
        }
        stage.drawing.only(usize::MAX);
        let moved = stage.whole(view);
        let mut other = Stage::new(&files, size, Rooms::default()).expect("the same device");
        tell(&mut other, k);
        let anew = other.whole(view);
        assert!(anew.colour != before.colour, "the move must be seen");
        let off = (moved.colour.iter().zip(&anew.colour))
            .filter(|(a, b)| a != b)
            .count();
        assert_eq!(off, 0, "{off} pixels keep something of before, at {k}");
        before = moved;
    }
}

/// What goes by among many things that stand: only its own shadow is drawn again, frame after frame, and that of the others stays. The picture is
/// what it is where all of them have always stood there, to the last bit, while it goes, once it has come to rest, and for an eye that looked elsewhere
/// meanwhile; and where there is too little room for that, as soon as it rests.
#[test]
fn what_goes_by_leaves_the_shadow_of_what_stands_alone() {
    let ground = round(sheet(64, |x, z| {
        0.012 * (x as f32 / 6.).sin() * (z as f32 / 5.).cos()
    }));
    let files = [cooked(&ground), cooked(&round(stone(40, 5)))];
    let files = [&files[0][..], &files[1][..]];
    let size = [480, 270];
    let put = |surface, scale: f32, [x, y, z]: P| Thing {
        surface,
        rows: put_at(scale, [x, y, z]),
        before: None,
        scale,
        matter: 0,
        bones: None,
    };
    let mut dice = Dice(5);
    let mut stands = vec![put(0, 4., [0.; 3])];
    for _ in 0..60 {
        let scale = dice.between(0.12, 0.4);
        let [x, z] = [(); 2].map(|()| dice.between(-5., 5.));
        stands.push(put(1, scale, [x, 0.8 * scale, z]));
    }
    let things = |k: f32| {
        let mut all = stands.clone();
        all.push(put(1, 0.25, [-1.6 + 0.06 * k, 1.1, 0.4]));
        all
    };
    let lamps = [[-1.5, 2.2, 1.2], [1.8, 1.9, -0.6]].map(|position| Lamp {
        position,
        color: [1., 0.7, 0.4],
        intensity: 6.,
        distance: 7.,
        casts_shadow: true,
        ..Lamp::default()
    });
    let open = |rooms: Rooms, k: f32| {
        let mut stage = Stage::new(&files, size, rooms)?;
        stage.drawing.shine(&stage.queue, &lamps);
        (stage.drawing).stand(&stage.device, &stage.queue, &things(k));
        Some(stage)
    };
    let whole = Rooms::default();
    let Some(mut stage) = open(whole, 0.) else {
        return;
    };
    let low = unit([0.6, 0.6, 0.35]);
    let view = View {
        shadow: true,
        sun: [low[0], low[1], low[2], 0.],
        ..stage.view([0.6, 2.4, 5.2], [0., 0.2, 0.])
    };
    let aside = View {
        shadow: true,
        sun: view.sun,
        ..stage.view([0.6, 2.4, 5.2], [3., 1.6, 9.])
    };
    let go = |stage: &mut Stage, k: f32, view: View| {
        (stage.drawing).stand(&stage.device, &stage.queue, &things(k));
        stage.draw(view)
    };
    let is_the_same = |own: &Drawn, k: f32, view: View, when: &str| {
        let anew = open(whole, k).expect("the same device").whole(view);
        let off = (own.colour.iter().zip(&anew.colour)).filter(|(a, b)| a != b);
        assert_eq!(off.count(), 0, "pixels are otherwise {when}, at {k}");
    };
    let first = stage.whole(view).shadow;
    let begins = go(&mut stage, 1., view).shadow;
    // From the second one on nothing is drawn but what goes.
    let mut most = [0; 2];
    for k in 2..20 {
        let own = go(&mut stage, k as f32, view);
        assert!(own.short.is_empty() && own.waiting == 0, "{:?}", own.short);
        most = [0, 1].map(|i| most[i].max(own.shadow[i]));
        if k % 7 == 2 {
            is_the_same(&own, k as f32, view, "while it goes");
        }
    }
    println!(
        "{first:?} pages and clusters at first, {begins:?} as it begins to go, and {most:?} at the most while it goes"
    );
    assert!(most[1] * 25 < first[1] && most[1] > 0 && begins[1] > 4 * most[1]);
    // It rests: once more all is drawn that stands there, for now it is one of them.
    let rest: Vec<_> = (0..34).map(|_| stage.draw(view)).collect();
    is_the_same(&rest[5], 19., view, "as it rests");
    is_the_same(&rest[33], 19., view, "once it is one of those that stand");
    // At once it is elsewhere, more than two metres from there: no shadow is left where it stood.
    let leapt = go(&mut stage, 58., view);
    is_the_same(&leapt, 58., view, "as soon as it stands elsewhere");
    let again: Vec<_> = (rest.iter().enumerate())
        .filter(|(_, own)| own.shadow[0] > 0)
        .collect();
    assert_eq!(again.len(), 1, "it is drawn again once");
    assert!(
        again[0].0 == 29 && again[0].1.shadow[1] > 4 * most[1],
        "{}",
        again[0].0
    );
    // Nobody looks where it goes on, and then somebody does.
    for k in 20..30 {
        go(&mut stage, k as f32, aside);
    }
    let back = stage.whole(view);
    is_the_same(&back, 29., view, "for an eye that comes back");
    for _ in 0..40 {
        stage.draw(aside);
    }
    is_the_same(
        &stage.whole(view),
        29.,
        view,
        "for one that comes back later",
    );
    // With room for three pages of it in a frame.
    let small = Rooms { moving: 3, ..whole };
    let mut stage = open(small, 0.).expect("the same device");
    stage.whole(view);
    for k in 1..12 {
        assert_eq!(go(&mut stage, k as f32, view).short, ["moving"]);
    }
    // It stops: each page that had none has its turn, long before it is one of those that stand.
    for _ in 0..16 {
        stage.draw(view);
    }
    is_the_same(
        &stage.draw(view),
        11.,
        view,
        "once all had their turn, where there was too little room",
    );
    for _ in 0..34 {
        stage.draw(view);
    }
    let own = stage.whole(view);
    assert!(
        own.short.is_empty() && own.shadow == [0; 2],
        "{:?}",
        own.short
    );
    is_the_same(&own, 11., view, "where there was too little room");
}

#[test]
fn the_edge_of_a_shadow_is_as_soft_as_the_sun_is_wide() {
    // A stone and a slab over a level ground: far from what casts it an edge is wider.
    let (mut p, mut t) = sheet(8, |_, _| 0.);
    let (stone, faces) = stone(32, 4);
    let from = p.len() as u32;
    p.extend(
        stone
            .iter()
            .map(|p| [0.4 * p[0] - 0.7, 0.4 * p[1] + 0.42, 0.4 * p[2]]),
    );
    t.extend(faces.iter().map(|t| t.map(|v| v + from)));
    let from = p.len() as u32;
    let (slab, faces) = block([0.9, 1.48, 0.], [0.24, 0.02, 0.6]);
    p.extend(slab);
    t.extend(faces.iter().map(|t| t.map(|v| v + from)));
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&round((p, t)), size, Rooms::default()) else {
        return;
    };
    let toward = unit([-0.35, 0.8, 0.3]);
    let (eye, at) = ([0.6, 2.4, 3.2], [-0.2, 0., 0.]);
    let mut edges = Vec::new();
    for wide in [0.00465, 0.02, 0.06] {
        let view = View {
            sun: [toward[0], toward[1], toward[2], wide],
            shadow: true,
            ..alone.stage.view(eye, at)
        };
        // Hard shadows from all over the sun, and their mean.
        let right = unit(cross([0., 1., 0.], toward));
        let up = cross(toward, right);
        const MANY: usize = 64;
        let mut sums = vec![[0_f32; 3]; (size[0] * size[1]) as usize];
        for k in 0..MANY {
            let far = wide * ((k as f32 + 0.5) / MANY as f32).sqrt();
            let (y, x) = (2.399_963 * k as f32).sin_cos();
            let sun = unit([0, 1, 2].map(|i| toward[i] + far * (x * right[i] + y * up[i])));
            let scene = alone.scene(
                &View {
                    sun: [sun[0], sun[1], sun[2], 0.],
                    ..view
                },
                eye,
                at,
            );
            alone.tracer.look_aside([0.; 2]);
            let seen = alone
                .tracer
                .render(&scene, size[0], size[1], 0., true)
                .expect("a picture");
            for (sum, c) in sums.iter_mut().zip(seen.as_chunks::<4>().0.iter()) {
                *sum = [0, 1, 2].map(|i| sum[i] + linear(c[i]) / MANY as f32);
            }
        }
        let open = {
            let scene = alone.scene(
                &View {
                    shadow: false,
                    ..view
                },
                eye,
                at,
            );
            alone
                .tracer
                .render(&scene, size[0], size[1], 0., true)
                .expect("a picture")
                .to_vec()
        };
        let drawn = alone.stage.whole(view);
        let (mut many, mut sum, mut near) = (0, 0., 0);
        for (k, truth) in sums.iter().enumerate() {
            if drawn.who[k].is_none() {
                continue;
            }
            let full = linear(open[4 * k]);
            let (here, there) = (linear(drawn.colour[k][0]) / full, truth[0] / full);
            // Neither in the whole light nor in none of it.
            if there < 0.97 && there > 0.4 {
                many += 1;
                let off = (here - there).abs();
                sum += off;
                near += usize::from(off < 0.15);
            }
        }
        let mean = sum / many as f32;
        println!(
            "a sun of {wide}: {many} pixels of an edge, {mean:.3} of its light off on the average, {near} less than 0.15"
        );
        // One that is wider than a few pixels is told more closely.
        assert!(many > 250 && mean < if wide > 0.01 { 0.07 } else { 0.1 });
        assert!(near * 5 > many * 4);
        edges.push(many);
    }
    // Far from what casts it an edge is as much wider as the sun is, and next to it as sharp as ever.
    assert!(edges[2] > 5 * edges[0], "{edges:?}");
}

/// How far a picture is from what many rays see, edges and all: of 255 on the average, and how many of its pixels are off by a tenth
/// or more. Only pixels that `matters` holds to are looked at.
fn away(colour: &[[u8; 3]], truth: &[[f32; 3]], matters: impl Fn(usize) -> bool) -> (f32, f32) {
    let (mut sum, mut many, mut bad) = (0., 0, 0);
    for (at, (own, truth)) in colour.iter().zip(truth).enumerate() {
        if matters(at) {
            let off = [0, 1, 2].map(|k| (truth[k] - f32::from(own[k])).abs());
            let off = off.iter().sum::<f32>() / 3.;
            sum += off;
            many += 1;
            bad += usize::from(off > 25.);
        }
    }
    (sum / many as f32, bad as f32 / many as f32)
}

/// What is seen from there by 36 rays a pixel, as a screen shows it.
fn by_many_rays(alone: &mut Alone, view: &View, eye: P) -> Vec<[f32; 3]> {
    const ACROSS: usize = 6;
    let size = alone.stage.size;
    let scene = alone.scene(view, eye, [0.; 3]);
    let mut sums = vec![[0_f32; 3]; (size[0] * size[1]) as usize];
    for k in 0..ACROSS * ACROSS {
        let place = |k: usize| (k as f64 + 0.5) / ACROSS as f64 - 0.5;
        (alone.tracer).look_aside([place(k % ACROSS), place(k / ACROSS)]);
        let seen = (alone.tracer.render(&scene, size[0], size[1], 0., true)).expect("a picture");
        let nothing = [seen[0], seen[1], seen[2]];
        for (sum, c) in sums.iter_mut().zip(seen.as_chunks::<4>().0.iter()) {
            if c[..3] != nothing {
                *sum = [0, 1, 2].map(|i| sum[i] + linear(c[i]) / (ACROSS * ACROSS) as f32);
            }
        }
    }
    sums.iter().map(|c| c.map(shown)).collect()
}

/// Whether anything is seen at a pixel, or beside it.
fn near(drawn: &Drawn, wide: usize) -> impl Fn(usize) -> bool + '_ {
    move |at| {
        (0..9).any(|k| {
            let beside = (at + k / 3 * wide + k % 3).wrapping_sub(wide + 1);
            drawn.who.get(beside).is_some_and(Option::is_some)
        })
    }
}

/// Up to the horizon: there the shadows of bumps are smaller than a pixel, and one ray meets one of them or not. How much of the sun gets to
/// a pixel is what many rays say of it.
#[test]
fn up_to_the_horizon_the_shadow_of_the_sun_is_what_many_rays_see() {
    // A country of a hundred metres, with hills and boulders.
    let high = |x: f32, z: f32| 0.8 * (x / 9.).sin() * (z / 7.).cos();
    let (p, mut t) = sheet(110, |_, _| 0.);
    let wide = p.iter().map(|p| p[0]).fold(0., f32::max);
    let mut p: Vec<P> = (p.iter())
        .map(|p| [p[0] / wide * 50., p[2] / wide * 50.])
        .map(|[x, z]| [x, high(x, z), z])
        .collect();
    let mut dice = Dice(8);
    for _ in 0..30 {
        let size = dice.between(0.8, 3.);
        let [x, z] = [dice.between(-45., 45.), dice.between(-45., 45.)];
        let (rock, faces) = stone(9, 4);
        let from = p.len() as u32;
        p.extend((rock.iter()).map(|p| {
            [
                x + size * p[0],
                high(x, z) + size * (p[1] + 0.4),
                z + size * p[2],
            ]
        }));
        t.extend(faces.iter().map(|t| t.map(|v| v + from)));
    }
    let Some(mut alone) = Alone::new(&round((p, t)), [480, 270], Rooms::default()) else {
        return;
    };
    let (mut all, mut dark, mut otherwise) = (0, 0, 0);
    for (sun, eye) in [
        ([0.5, 0.6, 0.3], [0., 2.6, 49.]),
        ([0.8, 0.25, -0.3], [-30., 3., 40.]),
        ([-0.6, 0.3, 0.5], [48., 6., 10.]),
    ] {
        let sun = unit(sun);
        let view = View {
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [2.5; 4],
            above: [0.; 4],
            below: [0.; 4],
            ..alone.stage.view(eye, [0.; 3])
        };
        let both = [true, false].map(|shadow| {
            let view = View { shadow, ..view };
            let theirs = by_many_rays(&mut alone, &view, eye);
            (theirs, alone.stage.whole(view))
        });
        let of = |theirs: bool, at: usize| {
            let light = both.each_ref().map(|(rays, own)| {
                let c = if theirs {
                    rays[at][0]
                } else {
                    f32::from(own.colour[at][0])
                };
                linear(c.round() as u8)
            });
            (light[1] > 0.02).then(|| light[0] / light[1])
        };
        let (mut inside, mut shade, mut wrong) = (0, 0, 0);
        for y in 1..269 {
            for x in 1..479 {
                let at = y * 480 + x;
                let Some(there) = of(true, at) else { continue };
                // No edge of a shadow, however small, nor of what is seen, passes here or beside it.
                let same = |k: usize| {
                    of(true, at + k / 3 * 480 + k % 3 - 481)
                        .is_some_and(|x| (x - there).abs() < 0.02)
                };
                if both[1].1.who[at].is_none()
                    || (there > 0.02 && there < 0.98)
                    || !(0..9).all(same)
                {
                    continue;
                }
                inside += 1;
                shade += usize::from(there < 0.5);
                wrong += usize::from(of(false, at).is_none_or(|here| (here - there).abs() > 0.1));
            }
        }
        println!(
            "{sun:?} from {eye:?}: {inside} pixels away from edges, {shade} of them in the shadow, {wrong} otherwise"
        );
        all += inside;
        dark += shade;
        otherwise += wrong;
    }
    assert!(dark > 1000, "{dark} pixels in the shadow");
    assert!(
        otherwise as f32 <= 0.003 * all as f32,
        "{otherwise} of {all}"
    );
}

#[test]
fn after_a_while_a_picture_is_what_many_rays_see() {
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&round(stone(110, 6)), size, Rooms::default()) else {
        return;
    };
    for (from, frames) in [(3.2, 16), (8., 32)] {
        let eye = unit([0.5, 0.35, 0.8]).map(|x| x * from);
        let view = View {
            steady: true,
            ..alone.stage.view(eye, [0.; 3])
        };
        let truth = by_many_rays(&mut alone, &view, eye);
        let bare = View {
            steady: false,
            ..view
        };
        let first = alone.stage.whole(bare);
        let there = near(&first, 480);
        let once = away(&first.colour, &truth, &there);
        // What is left of what is wrong, on the average and of its worst pixels: of a picture that is drawn as large as the screen, and
        // of one with a quarter of its pixels, that is worth one look with all of them.
        for (share, mean, bad) in [(1., 0.75, 0.12), (0.5, 1.12, 1.)] {
            let stage = &mut alone.stage;
            (stage.drawing).resize(&stage.device, size[0], size[1], share);
            let begin = stage.whole(view);
            let begin = away(&begin.colour, &truth, &there);
            let mut last = stage.whole(view);
            for _ in 2..frames {
                last = stage.whole(view);
            }
            let after = away(&last.colour, &truth, &there);
            println!(
                "{from} away, {share} of it: {once:?}, at first {begin:?}, after {frames} frames {after:?}"
            );
            assert!(after.0 < mean * once.0, "{once:?} {after:?}");
            assert!(after.1 < bad * once.1, "{once:?} {after:?}");
            assert!(after.0 < 0.75 * begin.0, "{begin:?} {after:?}");
        }
        (alone.stage.drawing).resize(&alone.stage.device, size[0], size[1], 1.);
    }
}

#[test]
fn another_place_is_looked_at_anew() {
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&round(stone(60, 5)), size, Rooms::default()) else {
        return;
    };
    let stage = &mut alone.stage;
    let here = View {
        steady: true,
        ..stage.view([1.6, 1.1, 2.6], [0.; 3])
    };
    let there = View {
        steady: true,
        ..stage.view([-1.9, 0.4, -2.4], [0.; 3])
    };
    let once = stage.whole(View {
        steady: false,
        ..there
    });
    let once: Vec<_> = (once.colour.iter()).map(|c| c.map(f32::from)).collect();
    let mut after = |cut| {
        for _ in 0..8 {
            stage.whole(here);
        }
        // Where the eye was before is said to be here: so nothing tells that what was seen there is of another place, but `cut`.
        let before = Some(there.clip);
        let drawn = stage.whole(View {
            cut,
            before,
            ..there
        });
        away(&drawn.colour, &once, |_| true).0
    };
    let (kept, cut) = (after(false), after(true));
    println!("after another place {kept}, anew {cut}");
    assert!(cut < 2. && kept > 1.5 * cut, "{kept} {cut}");
}

#[test]
fn a_picture_shimmers_less_on_a_walk() {
    const SEEN: std::ops::Range<usize> = 16..20;
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&round(stone(110, 6)), size, Rooms::default()) else {
        return;
    };
    let begin = unit([0.5, 0.35, 0.8]).map(|x| x * 3.2);
    let eye = |k: usize| {
        let (sin, cos) = (0.004 * k as f32).sin_cos();
        let near = 1. - 0.002 * k as f32;
        [
            (begin[0] * cos - begin[2] * sin) * near,
            begin[1] * near,
            (begin[0] * sin + begin[2] * cos) * near,
        ]
    };
    let walked = [false, true].map(|steady| {
        let mut frames = (0..SEEN.end).map(|k| {
            let view = alone.stage.view(eye(k), [0.; 3]);
            alone.stage.whole(View { steady, ..view })
        });
        frames.by_ref().take(SEEN.start).for_each(drop);
        frames.collect::<Vec<_>>()
    });
    let truths: Vec<_> = SEEN
        .map(|k| {
            let view = alone.stage.view(eye(k), [0.; 3]);
            by_many_rays(&mut alone, &view, eye(k))
        })
        .collect();
    let [once, steady] = walked.map(|frames| {
        // What is wrong with each, and how much that changes from one to the next.
        let wrong: Vec<Vec<[f32; 3]>> = (frames.iter().zip(&truths))
            .map(|(drawn, truth)| {
                (drawn.colour.iter().zip(truth))
                    .map(|(own, truth)| [0, 1, 2].map(|k| f32::from(own[k]) - truth[k]))
                    .collect()
            })
            .collect();
        let mut changes = 0_f32;
        for k in 1..wrong.len() {
            let (mut sum, mut many) = (0., 0);
            for (at, (a, b)) in wrong[k - 1].iter().zip(&wrong[k]).enumerate() {
                if frames[k].who[at].is_some() {
                    sum += (0..3).map(|i| (a[i] - b[i]).abs()).sum::<f32>() / 3.;
                    many += 1;
                }
            }
            changes += sum / many as f32 / (wrong.len() - 1) as f32;
        }
        let last = frames.last().expect("a frame");
        let truth = truths.last().expect("a frame");
        (changes, away(&last.colour, truth, near(last, 480)))
    });
    println!("on a walk: {once:?}, steady {steady:?}");
    // What is wrong stays where it is, and there is less of it.
    assert!(steady.0 < 0.7 * once.0, "{once:?} {steady:?}");
    assert!(steady.1.0 < once.1.0, "{once:?} {steady:?}");
    assert!(steady.1.1 < 0.85 * once.1.1, "{once:?} {steady:?}");
}

/// Something goes over a ground, so many times eight centimetres in each frame, as `stand` puts both there at a moment: behind it, and behind its shadow,
/// nothing stays of it, a tenth off at no more than `most` of the pixels, and what glares of it glares less than by a single look. How far off it is
/// itself at each speed, by a single look and by many, and how much of it glares.
fn gone_by(
    files: &[&[u32]],
    speeds: &[f32],
    most: f32,
    stand: &dyn Fn(&mut Stage, f32),
) -> Option<Vec<[(f32, f32); 2]>> {
    let open = || {
        let mut stage = Stage::new(files, [480, 270], Rooms::default())?;
        stand(&mut stage, 0.);
        Some(stage)
    };
    let stage = open()?;
    let low = unit([0.7, 0.45, 0.35]);
    let view = View {
        shadow: true,
        steady: true,
        sun: [low[0], low[1], low[2], 0.],
        ..stage.view([1., 2.6, 5.5], [0., 0.2, 0.])
    };
    let bare = View {
        steady: false,
        ..view
    };
    let mut all = Vec::new();
    for &speed in speeds {
        let (mut other, mut third) = (open().expect("a stage"), open().expect("a stage"));
        let mut stage = open().expect("a stage");
        let mut frames = Vec::new();
        for k in 0..24 {
            for stage in [&mut stage, &mut other] {
                stand(stage, k as f32 * speed / 0.08);
            }
            frames.push([stage.whole(view), other.whole(bare)]);
        }
        // What it would be if it had long stood there.
        stand(&mut third, 23. * speed / 0.08);
        let mut settled = third.whole(view);
        for _ in 0..40 {
            settled = third.whole(view);
        }
        let settled: Vec<_> = (settled.colour.iter())
            .map(|c| [0, 1, 2].map(|k| f32::from(c[k])))
            .collect();
        let [steady, once] = frames.last().expect("a frame");
        for back in [1, 4, 23] {
            // Where it or its shadow was so many frames ago, and is no more, or is now, and was not.
            let earlier = &frames[23 - back][1];
            let other = |at: usize| {
                (0..3).any(|k| earlier.colour[at][k].abs_diff(once.colour[at][k]) > 40)
                    && once.who[at].is_none_or(|[thing, ..]| thing == 0)
            };
            let many = (0..once.who.len()).filter(|at| other(*at)).count();
            let single = away(&once.colour, &settled, other);
            let after = away(&steady.colour, &settled, other);
            println!("{speed} a frame, {back} ago: {many} pixels, {single:?}, steady {after:?}");
            assert!(many > 5, "{many}");
            assert!(after.0 < 12. && after.1 < most, "{after:?}");
        }
        let itself = |at: usize| once.who[at].is_some_and(|[thing, ..]| thing == 1);
        let single = away(&once.colour, &settled, itself);
        let after = away(&steady.colour, &settled, itself);
        println!("{speed} a frame, itself: {single:?}, steady {after:?}");
        assert!(after.0 < 12. && after.1 < single.1, "{single:?} {after:?}");
        all.push([single, after]);
    }
    Some(all)
}
fn hills() -> Vec<u32> {
    cooked(&round(sheet(64, |x, z| {
        0.1 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    })))
}
fn put_at(scale: f32, at: P) -> [f32; 12] {
    [
        scale, 0., 0., at[0], 0., scale, 0., at[1], 0., 0., scale, at[2],
    ]
}

#[test]
fn what_goes_by_leaves_nothing_behind() {
    let files = [hills(), cooked(&round(stone(40, 5)))];
    let stand = |stage: &mut Stage, k: f32| {
        let thing = |surface, rows, scale| Thing {
            surface,
            rows,
            before: None,
            scale,
            matter: 0,
            bones: None,
        };
        let things = [
            thing(0, put_at(3., [0.; 3]), 3.),
            thing(1, put_at(0.4, [-1.4 + 0.08 * k, 0.9, 0.3]), 0.4),
        ];
        (stage.drawing).stand(&stage.device, &stage.queue, &things);
    };
    let Some(all) = gone_by(&[&files[0], &files[1]], &[0.005, 0.02, 0.08], 0.08, &stand) else {
        return;
    };
    // It is seen better itself than by a single look. What glares is a dozen pixels of a frame: it is counted over the three.
    assert!(
        (all.iter()).all(|[single, after]| after.0 < single.0 && after.1 < 0.6 * single.1),
        "{all:?}"
    );
    let glaring = [0, 1].map(|k| all.iter().map(|own| own[k].1).sum::<f32>());
    assert!(glaring[1] < 0.35 * glaring[0], "{glaring:?}");
}

/// The same of an arm that swings as it goes, from one pose to another and back.
#[test]
fn what_bends_as_it_goes_by_leaves_nothing_behind() {
    let mut dice = Dice(33);
    let (ground, bent) = (hills(), Bent::new(&mut dice));
    let ends = [pose(&mut dice, 0.8), pose(&mut dice, 0.8)];
    let stand = |stage: &mut Stage, k: f32| {
        let t = 0.5 - 0.5 * (0.4 * k).cos();
        let bones: Vec<Bone> = (ends[0].iter().zip(&ends[1]))
            .map(|(a, b)| std::array::from_fn(|i| a[i] + t * (b[i] - a[i])))
            .collect();
        let ground = Thing {
            surface: 0,
            scale: 3.,
            bones: None,
            ..bending(put_at(3., [0.; 3]), 0)
        };
        let arm = Thing {
            surface: 1,
            ..bending(put_at(1., [-2. + 0.08 * k, 0.9, 0.3]), 0)
        };
        (stage.drawing).stand_so(&stage.device, &stage.queue, &[ground, arm], &bones);
    };
    gone_by(&[&ground, &bent.words], &[0.02, 0.08], 0.12, &stand);
}

/// A stone over a ground with hills, one surface of two pieces.
fn stone_over_hills() -> Given {
    let (mut p, mut t) = sheet(96, |x, z| {
        0.12 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    });
    let (stone, faces) = stone(48, 5);
    let from = p.len() as u32;
    p.extend((stone.iter()).map(|p| [0.45 * p[0] + 0.2, 0.45 * p[1] + 0.75, 0.45 * p[2] - 0.1]));
    t.extend(faces.iter().map(|t| t.map(|v| v + from)));
    round((p, t))
}

#[test]
fn a_lamp_lights_as_that_of_the_tracer() {
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&stone_over_hills(), size, Rooms::default()) else {
        return;
    };
    let near = Lamp {
        position: [1.1, 1.5, 0.9],
        color: [1., 0.8, 0.5],
        intensity: 6.,
        distance: 5.,
        ..Lamp::default()
    };
    let cone = Some(Cone {
        direction: [-0.4, -1., -0.3],
        angle: 35.,
        penumbra: 0.4,
    });
    let far = Lamp {
        position: [-1.5, 2.5, 0.4],
        color: [0.4, 0.6, 1.],
        intensity: 9.,
        decay: 1.,
        ..Lamp::default()
    };
    for (name, lamps) in [
        ("one that ends", vec![near]),
        ("one that goes on for ever", vec![far]),
        ("a cone", vec![Lamp { cone, ..near }]),
        ("all of them", vec![near, far, Lamp { cone, ..far }]),
    ] {
        let eye = [1.5, 1.6, 2.4];
        let view = View {
            sunlight: [0.; 4],
            above: [0.02, 0.02, 0.03, 0.],
            below: [0.01, 0.01, 0.01, 0.],
            ..alone.stage.view(eye, [0., 0.2, 0.])
        };
        let mut scene: Value =
            serde_json::from_str(&alone.scene(&view, eye, [0., 0.2, 0.])).expect("a scene");
        let list = scene["lights"].as_array_mut().expect("lights");
        list.remove(0);
        for lamp in &lamps {
            let mut told = json!({"kind": "point", "position": lamp.position, "color": lamp.color, "intensity": lamp.intensity,
                "distance": lamp.distance, "decay": lamp.decay});
            if let Some(cone) = lamp.cone {
                told["kind"] = "spot".into();
                told["direction"] = json!(cone.direction);
                told["angle"] = cone.angle.into();
                told["penumbra"] = cone.penumbra.into();
            }
            list.push(told);
        }
        let truth = truth(&mut alone.tracer, &scene.to_string(), size);
        alone.stage.drawing.shine(&alone.stage.queue, &lamps);
        let drawn = alone.stage.whole(view);
        let off = off(&drawn, &truth, size);
        println!("{name}: {off:?}");
        assert_eq!(
            off.stray, 0,
            "{name}: somewhere else than the tracer has it"
        );
        assert!(
            off.stain < 0.4,
            "{name}: {} of 255 off where it lights",
            off.stain
        );
        assert!(off.noise < 1., "{name}: {} of 255 off a pixel", off.noise);
    }
}

/// Where a pixel is in the world, from how deep it is.
fn place_of(view: &View, size: [u32; 2], at: usize, deep: f32) -> P {
    let axis = |k: usize| [0, 4, 8].map(|c| view.clip[c + k]);
    let (x, y, z) = (axis(0), axis(1), axis(3));
    let pixel = [at as u32 % size[0], at as u32 / size[0]].map(|k| k as f32 + 0.5);
    let [u, v] = [
        pixel[0] / size[0] as f32 * 2. - 1.,
        1. - pixel[1] / size[1] as f32 * 2.,
    ];
    let far = view.near / deep;
    [0, 1, 2].map(|k| view.eye[k] + far * (x[k] * u / dot(x, x) + y[k] * v / dot(y, y) + z[k]))
}

#[test]
fn the_shadow_of_a_lamp_is_where_no_way_leads_to_it() {
    let size = [480, 270];
    let given = stone_over_hills();
    let Some(mut alone) = Alone::new(&given, size, Rooms::default()) else {
        return;
    };
    let ways = Ways::new(&given.0, &given.2);
    let bare = Lamp {
        intensity: 8.,
        casts_shadow: true,
        ..Lamp::default()
    };
    for (name, position, eye) in [
        ("beside it", [1.1, 1.3, 0.9], [1.5, 1.6, 2.4]),
        ("close to the ground", [-1.2, 0.35, 0.9], [1.5, 1.6, 2.4]),
        ("over it", [0.2, 3., -0.1], [0.4, 0.6, 1.4]),
        (
            "behind it, and seen from far",
            [-0.9, 1.4, -1.2],
            [5., 4., 7.],
        ),
    ] {
        let view = View {
            sunlight: [0.; 4],
            above: [0.; 4],
            below: [0.; 4],
            shadow: true,
            ..alone.stage.view(eye, [0., 0.2, 0.])
        };
        let stage = &mut alone.stage;
        (stage.drawing).shine(&stage.queue, &[Lamp { position, ..bare }]);
        let open = stage.whole(View {
            shadow: false,
            ..view
        });
        let drawn = stage.whole(view);
        let share = |at: usize| {
            let light = |own: &Drawn| own.colour[at].iter().map(|c| linear(*c)).sum::<f32>();
            (light(&open) > 0.02).then(|| light(&drawn) / light(&open))
        };
        let free: Vec<Option<bool>> = (0..open.who.len())
            .map(|at| {
                share(at)?;
                let from = place_of(&view, size, at, open.depth[at]);
                Some(ways.free(from, position, 0.004))
            })
            .collect();
        let wide = size[0] as usize;
        let (mut edge, mut inside, mut dark, mut wrong) = (0, 0, 0, 0);
        for y in 2..size[1] as usize - 2 {
            for x in 2..wide - 2 {
                let at = y * wide + x;
                let (Some(own), Some(lit)) = (share(at), free[at]) else {
                    continue;
                };
                if (0..25).any(|k| free[at + (k / 5) * wide + k % 5 - 2 * wide - 2] != Some(lit)) {
                    edge += 1;
                    continue;
                }
                inside += 1;
                dark += usize::from(!lit);
                wrong += usize::from((own > 0.5) != lit);
            }
        }
        println!(
            "{name}: {inside} pixels, {dark} of them in the shadow, {wrong} otherwise, and {edge} near an edge; {:?}",
            drawn.shadow
        );
        assert!(
            wrong * 500 < inside && dark * 40 > inside,
            "{name}: {wrong} of {inside}, {dark} in the shadow"
        );
    }
}

/// So many lamps, here and there over a square of so many metres on each side.
fn lamps_about(many: usize, wide: f32, dice: &mut Dice) -> Vec<Lamp> {
    (0..many)
        .map(|k| {
            let mut at = |half: f32| dice.between(-half, half);
            Lamp {
                position: [at(wide), 0.9 + at(0.6), at(wide)],
                color: [0.6 + at(0.4), 0.6 + at(0.4), 0.6 + at(0.4)],
                intensity: 2.,
                distance: 1.6 + at(0.8),
                cone: (k % 3 == 0).then_some(Cone {
                    direction: [at(0.5), -1., at(0.5)],
                    angle: 40.,
                    penumbra: 0.3,
                }),
                casts_shadow: true,
                ..Lamp::default()
            }
        })
        .collect()
}

#[test]
fn no_lamp_that_reaches_a_place_is_left_out() {
    let ground = cooked(&round(sheet(64, |x, z| {
        0.1 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    })));
    let size = [480, 270];
    let Some(mut stage) = Stage::new(&[&ground], size, Rooms::default()) else {
        return;
    };
    let place = |x: f32, z: f32| Thing {
        surface: 0,
        rows: [8., 0., 0., x, 0., 8., 0., 0., 0., 0., 8., z],
        before: None,
        scale: 8.,
        matter: 0,
        bones: None,
    };
    let things = [
        place(-16., -16.),
        place(16., -16.),
        place(-16., 16.),
        place(16., 16.),
    ];
    stage.drawing.stand(&stage.device, &stage.queue, &things);
    let lamps = lamps_about(200, 30., &mut Dice(5));
    stage.drawing.shine(&stage.queue, &lamps);
    for (eye, at) in [
        ([0., 1.7, 28.], [0., 0., 0.]),
        ([3., 12., 3.], [0., 0., 0.]),
        ([-20., 0.6, -8.], [10., 0.9, 4.]),
    ] {
        let view = View {
            shadow: true,
            ..stage.view(eye, at)
        };
        let drawn = stage.whole(view);
        let told = read(
            &stage.device,
            &stage.queue,
            stage.drawing.buffer("lamps").expect("lamps"),
        );
        let word = |at: usize| {
            u32::from_le_bytes([
                told[4 * at],
                told[4 * at + 1],
                told[4 * at + 2],
                told[4 * at + 3],
            ])
        };
        let (room, parts) = (word(0) as usize, [16, 9]);
        assert_eq!([word(0), word(1)], [256, 200]);
        let (mut reached, mut asked, mut seen) = (0, 0, 0);
        for (at, deep) in drawn
            .depth
            .iter()
            .enumerate()
            .filter(|(_, deep)| **deep > 0.)
        {
            let from = place_of(&view, size, at, *deep);
            let pixel = [at as u32 % size[0], at as u32 / size[0]];
            let [x, y] = [0, 1].map(|k| (pixel[k] as f32 + 0.5) / size[k] as f32 * parts[k] as f32);
            let far = view.near / deep;
            let slice = ((far.max(0.25) * 4.).log2() * 2.).clamp(0., 23.) as usize;
            let begin = 16 + 16 * room + ((slice * 9 + y as usize) * 16 + x as usize) * (room / 32);
            seen += 1;
            for (k, lamp) in lamps.iter().enumerate() {
                let to = [0, 1, 2].map(|i| lamp.position[i] - from[i]);
                let there = dot(to, to).sqrt() < lamp.distance;
                let bit = word(begin + k / 32) >> (k % 32) & 1 == 1;
                assert!(bit || !there, "lamp {k} reaches {from:?}");
                reached += usize::from(there);
                asked += usize::from(bit);
            }
        }
        println!(
            "from {eye:?}: {:.2} lamps reach a pixel, {:.2} are asked for one; {:?}",
            reached as f32 / seen as f32,
            asked as f32 / seen as f32,
            drawn.shadow
        );
        // Those that are asked in vain are what this costs.
        assert!(asked < 4 * reached + 2 * seen);
        // In which order they are told changes nothing.
        let turned: Vec<Lamp> = lamps.iter().rev().copied().collect();
        stage.drawing.shine(&stage.queue, &turned);
        let other = stage.whole(view);
        let off = (drawn.colour.iter().zip(&other.colour))
            .filter(|(a, b)| (0..3).any(|k| a[k].abs_diff(b[k]) > 1));
        assert_eq!(off.count(), 0);
        stage.drawing.shine(&stage.queue, &lamps);
    }
}

#[test]
fn the_shadows_of_lamps_go_with_them_and_with_what_moves() {
    let ground = round(sheet(64, |x, z| {
        0.1 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    }));
    let files = [cooked(&ground), cooked(&round(stone(40, 5)))];
    let files = [&files[0][..], &files[1][..]];
    let size = [480, 270];
    let things = |k: f32| {
        let thing = |surface, scale: f32, at: P| Thing {
            surface,
            rows: [
                scale, 0., 0., at[0], 0., scale, 0., at[1], 0., 0., scale, at[2],
            ],
            before: None,
            scale,
            matter: 0,
            bones: None,
        };
        [
            thing(0, 3., [0.; 3]),
            thing(1, 0.4, [-2. + 0.05 * k, 0.9, 0.3]),
            thing(1, 0.5, [2.2, 0.7, -1.2]),
        ]
    };
    let lamps = |k: f32| {
        let mut lamps = lamps_about(24, 4., &mut Dice(9));
        lamps[3].position[0] += 0.04 * k;
        lamps[7].distance += 0.02 * k;
        // This one goes out, and another one takes its place.
        if k > 6. {
            lamps.remove(11);
        }
        // This one stands over the first of the stones, that leaves its shadow behind.
        lamps[0] = Lamp {
            position: [-1.6, 2.2, 0.9],
            distance: 4.,
            cone: None,
            ..lamps[0]
        };
        lamps
    };
    let Some(mut stage) = Stage::new(&files, size, Rooms::default()) else {
        return;
    };
    let view = View {
        shadow: true,
        sunlight: [0.1, 0.1, 0.1, 0.],
        ..stage.view([1., 2.6, 5.5], [0., 0.2, 0.])
    };
    let tell = |stage: &mut Stage, thing: f32, lamp: f32| {
        stage
            .drawing
            .stand(&stage.device, &stage.queue, &things(thing));
        stage.drawing.shine(&stage.queue, &lamps(lamp));
    };
    tell(&mut stage, 0., 0.);
    let first = stage.whole(view);
    let still = stage.whole(view);
    assert!(first.shadow[0] > 100, "{:?}", first.shadow);
    // Nobody moved: nothing is drawn again.
    assert_eq!(still.shadow, [0; 2]);
    assert!(still.colour == first.colour);
    for (thing, lamp) in [(1., 0.), (2., 1.), (3., 6.), (3., 7.), (40., 8.), (40., 3.)] {
        tell(&mut stage, thing, lamp);
        let moved = stage.whole(view);
        let mut other = Stage::new(&files, size, Rooms::default()).expect("the same device");
        tell(&mut other, thing, lamp);
        let anew = other.whole(view);
        let off = (moved.colour.iter().zip(&anew.colour))
            .filter(|(a, b)| a != b)
            .count();
        println!(
            "{thing} {lamp}: {:?} pages, {:?} anew, {off} pixels otherwise",
            moved.shadow, anew.shadow
        );
        assert_eq!(off, 0, "{off} pixels keep something of before");
        assert!(
            moved.shadow[0] < anew.shadow[0],
            "{:?} for {:?}",
            moved.shadow,
            anew.shadow
        );
        assert_eq!(stage.whole(view).shadow, [0; 2]);
    }
    // Do not move any lamp: the only change is the sequence of thing declarations.
    let mut previous = stage.whole(view);
    for (middle, end) in [(1., 1.), (40., 8.)] {
        stage
            .drawing
            .stand(&stage.device, &stage.queue, &things(middle));
        stage
            .drawing
            .stand(&stage.device, &stage.queue, &things(end));
        let moved = stage.whole(view);
        let mut other = Stage::new(&files, size, Rooms::default()).expect("the same device");
        tell(&mut other, end, 3.);
        let cold = other.whole(view);
        assert!(cold.colour != previous.colour, "the move must be visible");
        assert!(
            moved.colour == cold.colour,
            "after undrawn {middle}, at {end}"
        );
        previous = moved;
    }
    assert_eq!(stage.whole(view).shadow, [0; 2]);
}

/// Stones on the ground at night, by so many lamps that each have a shadow.
fn by_night(many: usize, size: [u32; 2]) -> Option<(Stage, Vec<Thing>, Vec<Lamp>, View)> {
    by_night_with(many, size, 2048)
}
/// The same with room for so many pages of shadows.
fn by_night_with(
    many: usize,
    size: [u32; 2],
    pages: u32,
) -> Option<(Stage, Vec<Thing>, Vec<Lamp>, View)> {
    let ground = cooked(&round(sheet(64, |x, z| {
        0.012 * (x as f32 / 6.).sin() * (z as f32 / 5.).cos()
    })));
    let rock = cooked(&round(stone(30, 4)));
    let rooms = Rooms {
        pages,
        moving: 1536,
        ..Rooms::default()
    };
    let mut stage = Stage::new(&[&ground, &rock], size, rooms)?;
    let mut dice = Dice(11);
    let put = |surface, scale: f32, [x, y, z]: P| Thing {
        surface,
        rows: [scale, 0., 0., x, 0., scale, 0., y, 0., 0., scale, z],
        before: None,
        scale,
        matter: 0,
        bones: None,
    };
    let mut things = vec![put(0, 9., [0.; 3])];
    for _ in 0..50 {
        let scale = dice.between(0.12, 0.6);
        let [x, z] = [(); 2].map(|()| dice.between(-8., 8.));
        things.push(put(1, scale, [x, scale * 0.8, z]));
    }
    let lamps = (0..many)
        .map(|k| Lamp {
            position: [
                dice.between(-8., 8.),
                dice.between(0.5, 2.4),
                dice.between(-8., 8.),
            ],
            color: [[1., 0.6, 0.28], [0.45, 0.68, 1.], [0.5, 1., 0.75]][k % 3],
            intensity: dice.between(0.6, 1.4),
            distance: dice.between(5., 8.),
            radius: 0.03,
            casts_shadow: true,
            ..Lamp::default()
        })
        .collect();
    let view = View {
        shadow: true,
        steady: true,
        sunlight: [0.012, 0.016, 0.03, 0.],
        above: [0.006, 0.009, 0.018, 0.],
        below: [0.002, 0.002, 0.003, 0.],
        ..stage.view([0.4, 1.7, 7.], [0., 0.4, 0.])
    };
    let matter = Matter {
        base_color: [0.5, 0.48, 0.45],
        roughness: 0.5,
        ..Matter::default()
    };
    stage.drawing.make(&stage.device, &stage.queue, &[matter]);
    (stage.drawing).stand(&stage.device, &stage.queue, &things);
    Some((stage, things, lamps, view))
}

/// In a picture told from many frames one pixel of sixteen says which pages of the shadows it looks at, and another one each time: after a while all are
/// there that any pixel looks at, and where each of them says so next to none comes on top.
#[test]
fn each_page_that_is_seen_is_there_after_some_frames() {
    let Some((mut stage, _, lamps, view)) = by_night(24, [480, 270]) else {
        return;
    };
    stage.drawing.shine(&stage.queue, &lamps);
    let drawn: u32 = (0..48).map(|_| stage.whole(view).shadow[0]).sum();
    let more = stage.whole(View {
        whole: true,
        ..view
    });
    println!("{drawn} pages in 48 frames, {} on top", more.shadow[0]);
    assert!(
        drawn > 400 && more.waiting == 0,
        "{drawn}, {}",
        more.waiting
    );
    assert!(more.shadow[0] * 50 < drawn, "{} on top", more.shadow[0]);
}

/// In a picture told from many frames a pixel looks for the shadow of one lamp in each of them, by chance: that comes to what it is if it looks
/// for all of them each time.
#[test]
fn one_look_a_frame_comes_to_the_shadows_of_all_lamps() {
    let size = [320, 180];
    let open = || by_night(96, size);
    let (Some((mut one, mut things, mut lamps, view)), Some((mut all, ..))) = (open(), open())
    else {
        return;
    };
    let each = View {
        whole: true,
        ..view
    };
    // How far the two are apart on the average, of 255, at how many of 1,000 pixels by more than eight, and by how much the one is brighter.
    let apart = |a: &Drawn, b: &Drawn| {
        let (mut mean, mut over, mut more) = (0., 0., 0.);
        for (a, b) in a.colour.iter().zip(&b.colour) {
            let off = [0, 1, 2].map(|k| f32::from(a[k]) - f32::from(b[k]));
            mean += off.iter().map(|x| x.abs()).sum::<f32>() / 3.;
            more += off.iter().sum::<f32>() / 3.;
            over += f32::from(u8::from(off.iter().any(|x| x.abs() > 8.)));
        }
        [mean, 1000. * over, more].map(|x| x / a.colour.len() as f32)
    };
    // Both look from there for so many frames, the first of which go on from nothing; and the last two frames of each.
    let mut frames =
        |many: usize, cut: usize, stood: (&[Thing], &[Lamp]), look: &dyn Fn(usize) -> P| {
            let mut last = Vec::new();
            for k in 0..many {
                let eye = look(k);
                for (stage, view) in [(&mut one, view), (&mut all, each)] {
                    (stage.drawing).stand(&stage.device, &stage.queue, stood.0);
                    stage.drawing.shine(&stage.queue, stood.1);
                    let from = stage.view(eye, [0., 0.4, eye[2] - 7.]);
                    let view = View {
                        clip: from.clip,
                        eye: from.eye,
                        cut: k < cut,
                        ..view
                    };
                    last.push(stage.draw(view));
                }
            }
            let last = last.split_off(last.len() - 4);
            let lacks: Vec<_> = (last.iter()).map(|own| (&own.short, own.waiting)).collect();
            assert!(
                lacks.iter().all(|own| own.0.is_empty() && own.1 == 0),
                "{lacks:?}"
            );
            last
        };
    let told = |name: &str, last: &[Drawn], most: [f32; 3]| {
        let off = apart(&last[2], &last[3]);
        println!(
            "{name}: {:.3} of 255 apart, more than 8 at {:.2} of 1,000, {:+.3} brighter",
            off[0], off[1], off[2]
        );
        assert!(
            off[0] < most[0] && off[1] < most[1] && off[2].abs() < most[2],
            "{name}: {off:?}"
        );
    };
    let still = |_: usize| [0.4, 1.7, 7.];
    // At first sight nothing is known yet: all of them are looked for.
    let last = frames(9, 9, (&things, &lamps), &still);
    assert_eq!(apart(&last[2], &last[3]), [0.; 3]);
    // All shadows are there before it begins.
    let last = frames(64, 9, (&things, &lamps), &still);
    told("at rest", &last, [0.5, 9., 0.12]);
    let (own, exact) = (apart(&last[0], &last[2]), apart(&last[1], &last[3]));
    println!(
        "it trembles by {:.3} of 255 a frame, and by {:.3} with a look for each",
        own[0], exact[0]
    );
    assert!(own[0] < 0.1, "{own:?}");
    // Two metres a second.
    let walk = |k: usize| [0.4, 1.7, 7. - 0.033 * (k + 1) as f32];
    let last = frames(24, 0, (&things, &lamps), &walk);
    told("on a walk", &last, [0.8, 18., 0.12]);
    let there = |_: usize| [0.4, 1.7, 7. - 0.033 * 24.];
    frames(32, 0, (&things, &lamps), &there);
    // Some of the stones go elsewhere, and some of the lamps, and one goes out.
    for thing in things.iter_mut().skip(1).step_by(7) {
        thing.rows[3] += 0.5;
    }
    for lamp in lamps.iter_mut().step_by(9) {
        lamp.position[0] += 0.7;
    }
    lamps[4].intensity = 0.;
    let last = frames(8, 0, (&things, &lamps), &there);
    let most = [0.85, 20., 0.2];
    told("8 frames after some of them went elsewhere", &last, most);
    let last = frames(24, 0, (&things, &lamps), &there);
    told("32 frames after", &last, [0.55, 9., 0.12]);
    // And while they go on, a metre and more a second, the pages that they stand in the light of are drawn again whoever looks at them.
    let mut last = last;
    for _ in 0..12 {
        for thing in things.iter_mut().skip(1).step_by(7) {
            thing.rows[3] -= 0.04;
        }
        last = frames(2, 0, (&things, &lamps), &there);
    }
    told("while they go about", &last, [0.85, 20., 0.2]);
}

/// Where there is too little room for the shadows of many lamps they get coarser, little by little, and that of the sun does not; and all is
/// as fine as it was when there is room again.
#[test]
fn what_lamps_ask_for_takes_nothing_from_the_sun() {
    let size = [320, 180];
    let (Some((mut few, things, lamps, night)), Some((mut all, ..))) =
        (by_night_with(40, size, 512), by_night_with(40, size, 2048))
    else {
        return;
    };
    let toward = unit([0.75, 0.3, 0.35]);
    let day = View {
        sun: [toward[0], toward[1], toward[2], 0.00465],
        sunlight: [3., 2.6, 2.1, 0.],
        above: [0.12, 0.16, 0.24, 0.],
        below: [0.06, 0.05, 0.04, 0.],
        ..night
    };
    for stage in [&mut few, &mut all] {
        (stage.drawing).stand(&stage.device, &stage.queue, &things);
    }
    // How far the picture is off, of 255, after so many frames, and what each of them told where there is little room.
    let mut look = |many: usize, lamps: &[Lamp], view: View| {
        let mut told = Vec::new();
        let mut off = 0.;
        for k in 0..many {
            let view = View {
                cut: k == 0,
                ..view
            };
            let [own, whole] = [&mut few, &mut all].map(|stage| {
                stage.drawing.shine(&stage.queue, lamps);
                stage.draw(view)
            });
            assert!(whole.short.is_empty() && whole.waiting == 0 && whole.coarser == [0.; 2]);
            let sum: f32 = (own.colour.iter().zip(&whole.colour))
                .map(|(a, b)| (0..3).map(|k| f32::from(a[k].abs_diff(b[k]))).sum::<f32>())
                .sum();
            off = sum / 3. / own.colour.len() as f32;
            told.push(own);
        }
        (off, told)
    };
    let is_calm = |told: &[Drawn]| {
        let last = &told[told.len() - 16..];
        assert!((last.iter()).all(|own| own.short.is_empty() && own.waiting == 0));
        // Hardly a page is drawn again where nothing moves: there is room for all that anybody looks at.
        let again: u32 = last.iter().map(|own| own.shadow[0]).sum();
        assert!(again <= 4, "{again} pages drawn again in 16 frames");
        last[15].coarser
    };
    // They shine too faintly to be seen, and have their shadows all the same: what is seen is that of the sun, which stands low.
    let faint: Vec<Lamp> = (lamps.iter())
        .map(|lamp| Lamp {
            intensity: lamp.intensity * 1e-5,
            ..*lamp
        })
        .collect();
    let (off, told) = look(64, &faint, day);
    let coarser = is_calm(&told);
    println!(
        "the shadow of the sun is {off:.4} of 255 off, those of the lamps are {coarser:?} levels coarser"
    );
    assert!(off < 0.01 && coarser[0] == 0. && coarser[1] > 0.5);
    let (off, told) = look(64, &lamps, night);
    let coarser = is_calm(&told);
    println!("by night all is {off:.3} of 255 off, {coarser:?} levels coarser");
    assert!(off < 1. && coarser[1] < 4., "{off} {coarser:?}");
    // They are out, and lit again one by one: there is room for the shadows of some.
    let (_, told) = look(96, &lamps[..6], night);
    assert_eq!(is_calm(&told), [0.; 2]);
    // No more is asked for what they were asked for before all got coarser: that would take the room, and all would get coarser still.
    let Some((mut few, things, lamps, night)) = by_night_with(24, [640, 360], 320) else {
        return;
    };
    (few.drawing).stand(&few.device, &few.queue, &things);
    few.drawing.shine(&few.queue, &lamps);
    let told: Vec<Drawn> = (0..64)
        .map(|k| {
            few.draw(View {
                cut: k == 0,
                ..night
            })
        })
        .collect();
    let coarser = is_calm(&told);
    println!("{coarser:?} levels coarser with room for 320");
    assert!(coarser[1] < 4.7, "{coarser:?}");
}

#[test]
fn a_floor_of_two_triangles_lies_all_around_a_lamp() {
    // From the lamp some of it is ahead on a face of its cube, and the rest behind; and its corners are a kilometre away.
    let blocks = [
        ([0., -0.5, 0.], [900., 0.5, 900.]),
        ([1.2, 0.5, 0.], [0.3, 0.5, 0.2]),
        ([-1., 1.2, 1.4], [0.25, 0.1, 0.4]),
        ([0.3, 0.25, -1.3], [0.2, 0.25, 0.6]),
        // So has a wall that is close to it, and behind which none of its light falls on the floor.
        ([-0.7, 0.5, 0.], [0.04, 0.5, 25.]),
    ]
    .map(|(middle, half)| round(block(middle, half)));
    let files = blocks.each_ref().map(|given| cooked_on(given, 0.002));
    let files: Vec<&[u32]> = files.iter().map(Vec::as_slice).collect();
    let size = [480, 270];
    let Some(mut stage) = Stage::new(&files, size, Rooms::default()) else {
        return;
    };
    let things = [0, 1, 2, 3, 4].map(|surface| Thing {
        surface,
        rows: ONE,
        before: None,
        scale: 1.,
        matter: 0,
        bones: None,
    });
    (stage.drawing).stand(&stage.device, &stage.queue, &things);
    let (mut p, mut t) = (Vec::new(), Vec::new());
    for (places, _, faces) in &blocks {
        t.extend(faces.iter().map(|t| t.map(|v| v + p.len() as u32)));
        p.extend(places);
    }
    let ways = Ways::new(&p, &t);
    let position = [0.1, 0.8, 0.35];
    for radius in [0., 0.05, 0.15] {
        let lamp = Lamp {
            position,
            intensity: 3.,
            radius,
            casts_shadow: true,
            ..Lamp::default()
        };
        stage.drawing.shine(&stage.queue, &[lamp]);
        let view = View {
            sunlight: [0.; 4],
            above: [0.; 4],
            below: [0.; 4],
            shadow: true,
            ..stage.view([0.4, 4.5, 3.2], [0., 0., 0.])
        };
        let open = stage.whole(View {
            shadow: false,
            ..view
        });
        let drawn = stage.whole(view);
        let light = |own: &Drawn, at: usize| own.colour[at].iter().map(|c| linear(*c)).sum::<f32>();
        const MANY: usize = 64;
        let truth: Vec<Option<f32>> = (0..open.who.len())
            .map(|at| {
                if light(&open, at) < 0.03 {
                    return None;
                }
                let from = place_of(&view, size, at, open.depth[at]);
                // From there the lamp is a disc: how much of it is in sight.
                let to = unit([0, 1, 2].map(|k| position[k] - from[k]));
                let aside = if to[1].abs() > 0.9 {
                    [1., 0., 0.]
                } else {
                    [0., 1., 0.]
                };
                let side = unit(cross(to, aside));
                let up = cross(side, to);
                let free = (0..MANY).filter(|k| {
                    let far = radius * ((*k as f32 + 0.5) / MANY as f32).sqrt();
                    let (sin, cos) = (*k as f32 * 2.399_963).sin_cos();
                    let place =
                        [0, 1, 2].map(|i| position[i] + far * (cos * side[i] + sin * up[i]));
                    ways.free(from, place, 0.01)
                });
                Some(free.count() as f32 / MANY as f32)
            })
            .collect();
        let (mut sum, mut edge, mut wrong, mut inside) = (0., 0, 0, 0);
        let wide = size[0] as usize;
        for at in wide + 1..truth.len() - wide - 1 {
            let Some(there) = truth[at] else {
                continue;
            };
            let own = light(&drawn, at) / light(&open, at);
            if there > 0. && there < 1. {
                edge += 1;
                sum += (own - there).abs();
            } else if (0..9).all(|k| truth[at + k / 3 * wide + k % 3 - wide - 1] == Some(there)) {
                inside += 1;
                wrong += usize::from((own - there).abs() > 0.5);
            }
        }
        println!(
            "half as wide as {radius}: {inside} pixels, {wrong} otherwise, {edge} at an edge and {:.3} of the light off there; {:?}",
            sum / edge as f32,
            drawn.shadow
        );
        assert!(wrong * 500 < inside, "{wrong} of {inside}");
        assert!(
            radius == 0. || edge > 1000 && sum < 0.1 * edge as f32,
            "{sum} of {edge}"
        );
    }
}

#[test]
fn what_is_beyond_and_before_things_is_as_the_tracer_has_it() {
    let size = [480, 270];
    let Some(mut alone) = Alone::new(&stone_over_hills(), size, Rooms::default()) else {
        return;
    };
    let hex = |c: [u8; 3]| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]);
    let (zenith, horizon, ground) = ([38, 74, 128], [196, 190, 172], [70, 60, 48]);
    let light = |c: [u8; 3]| c.map(linear);
    let slope = (
        Sky::Gradient {
            zenith: light(zenith),
            horizon: light(horizon),
            ground: light(ground),
        },
        json!({"mode": "gradient", "zenith": hex(zenith), "horizon": hex(horizon), "ground": hex(ground)}),
    );
    let day = |sun_direction: P, sun_intensity: f32, turbidity: f32| {
        (
            Sky::Day {
                sun_direction,
                sun_intensity,
                turbidity,
            },
            json!({"mode": "procedural", "sunDirection": sun_direction, "sunIntensity": sun_intensity, "turbidity": turbidity}),
        )
    };
    let haze = [168, 176, 190];
    let linear_fog = (
        Fog::Linear {
            color: light(haze),
            near: 1.5,
            far: 6.,
        },
        json!({"mode": "linear", "color": hex(haze), "near": 1.5, "far": 6}),
    );
    let dense = (
        Fog::Dense {
            color: light(haze),
            density: 0.25,
        },
        json!({"mode": "exp2", "color": hex(haze), "density": 0.25}),
    );
    let none = (Fog::None, json!({"mode": "none"}));
    let (ahead, up) = ([0., 0.2, 0.], [-1.5, 3.2, -4.]);
    for (name, at, (sky, sky_told), (fog, fog_told), tone, exposure) in [
        (
            "a slope",
            ahead,
            slope.clone(),
            none.clone(),
            Tone::None,
            1.,
        ),
        (
            "a slope in a fog",
            ahead,
            slope.clone(),
            linear_fog,
            Tone::Reinhard,
            1.4,
        ),
        (
            "noon",
            up,
            day([0.2, 0.8, -0.5], 1., 2.),
            none.clone(),
            Tone::Aces,
            0.6,
        ),
        (
            "evening",
            ahead,
            day([-0.5, 0.05, -0.8], 1.5, 6.),
            dense,
            Tone::Agx,
            1.,
        ),
        (
            "the sun itself",
            [-0.6, 1.8, -2.3],
            day([-0.42, 0.04, -0.91], 1., 3.),
            none,
            Tone::Neutral,
            0.4,
        ),
    ] {
        let eye = [1.5, 1.6, 2.4];
        let view = View {
            environment: Environment {
                sky,
                fog,
                exposure,
                tone,
            },
            ..alone.stage.view(eye, at)
        };
        let mut scene: Value = serde_json::from_str(&alone.scene(&view, eye, at)).expect("a scene");
        let curve = format!("{tone:?}").to_lowercase();
        scene["environment"] =
            json!({"sky": sky_told, "fog": fog_told, "exposure": exposure, "toneMapping": curve});
        alone.tracer.look_aside([0.; 2]);
        let theirs = (alone
            .tracer
            .render(&scene.to_string(), size[0], size[1], 0., true))
        .expect("a picture")
        .to_vec();
        let drawn = alone.stage.whole(view);
        let (mut most, mut bad, mut beyond) = (0, 0, 0);
        for (at, truth) in theirs.as_chunks::<4>().0.iter().enumerate() {
            let off = (0..3)
                .map(|k| truth[k].abs_diff(drawn.colour[at][k]))
                .max()
                .unwrap_or(0);
            // Where an outline passes the two may have another side of it.
            if !near(&drawn, size[0] as usize)(at) {
                beyond += 1;
                most = most.max(off);
            }
            bad += usize::from(off > 6);
        }
        println!(
            "{name}: {beyond} pixels of the sky, at most {most} of 255 off; {bad} pixels in all are more than 6 off"
        );
        assert!(beyond > 40_000 && most < 4, "{beyond} {most}");
        assert!(bad * 100 < drawn.who.len(), "{bad}");
    }
}

#[test]
fn what_is_too_much_for_a_frame_is_there_after_some() {
    let given = round(stone(110, 6));
    let lamps = lamps_about(12, 1.6, &mut Dice(3));
    let mut pictures = Vec::new();
    for casts in [1 << 16, 700] {
        let rooms = Rooms {
            casts,
            ..Rooms::default()
        };
        let Some(Alone { mut stage, .. }) = Alone::new(&given, [320, 180], rooms) else {
            return;
        };
        stage.drawing.shine(&stage.queue, &lamps);
        let view = View {
            shadow: true,
            ..stage.view([1.4, 1., 2.2], [0.; 3])
        };
        let told: Vec<_> = (0..40).map(|_| stage.draw(view)).collect();
        let asked: Vec<_> = told
            .iter()
            .map(|own| (own.shadow, own.waiting, own.short.len()))
            .collect();
        println!("{casts}: {asked:?}");
        let last = told.last().expect("a frame");
        // All of it is there in the end, and nothing is drawn any more.
        assert_eq!(
            (last.shadow, last.waiting, &last.short),
            ([0; 2], 0, &Vec::new())
        );
        pictures.push(last.colour.clone());
    }
    assert!(pictures[0] == pictures[1]);
}

/// Runs a program of the tests over the world that light meets: so many words in, so many out.
fn probe(stage: &Stage, code: &str, given: &[u32], out: u64) -> Vec<u32> {
    let modules = ["near.wgsl", "meet.wgsl"].map(|name| {
        let (_, code) = MODULES.iter().find(|m| m.0 == name).expect("a module");
        *code
    });
    let (device, queue) = (&stage.device, &stage.queue);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("probe"),
        source: wgpu::ShaderSource::Wgsl(format!("{}\n{code}", modules.join("\n")).into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("probe"),
        layout: None,
        module: &module,
        entry_point: Some("probe"),
        compilation_options: Default::default(),
        cache: None,
    });
    let make = |size: u64| {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size,
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_DST
                | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        })
    };
    let (ask, tell) = (make(4 * given.len() as u64), make(4 * out));
    let bytes: Vec<u8> = given.iter().flat_map(|w| w.to_le_bytes()).collect();
    queue.write_buffer(&ask, 0, &bytes);
    let near = stage.drawing.buffer("near").expect("a world");
    let entry = |binding, buffer: &wgpu::Buffer| (binding, buffer.clone());
    let held = [entry(0, near), entry(1, &ask), entry(2, &tell)];
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &held
            .each_ref()
            .map(|(binding, buffer)| wgpu::BindGroupEntry {
                binding: *binding,
                resource: buffer.as_entire_binding(),
            }),
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups((given.len() as u32 / 8).div_ceil(64), 1, 1);
    }
    queue.submit([encoder.finish()]);
    read(device, queue, &tell)
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| u32::from_le_bytes(*b))
        .collect()
}

#[test]
fn what_light_meets_on_its_way_is_what_stands_there() {
    // Stones here and there over a ground, some of them large, and a wall of two triangles that is longer than all.
    let ground = round(sheet(64, |x, z| {
        0.3 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    }));
    let (rock, wall) = (
        round(stone(24, 5)),
        round(block([0., 1., 0.], [30., 1.2, 0.05])),
    );
    let files = [
        cooked_on(&ground, 0.0002),
        cooked_on(&rock, 0.0002),
        cooked_on(&wall, 0.002),
    ];
    let files = files.each_ref().map(Vec::as_slice);
    let mut dice = Dice(5);
    let mut things = vec![(0, 6., [0.; 3], 0.), (2, 1., [0.5, 0., -7.], 0.6)];
    for _ in 0..120 {
        let at = [
            dice.between(-18., 18.),
            dice.between(-0.5, 2.),
            dice.between(-18., 18.),
        ];
        things.push((1, dice.between(0.2, 1.6), at, dice.between(0., 6.)));
    }
    let (mut p, mut t) = (Vec::new(), Vec::new());
    let things: Vec<Thing> = (things.iter())
        .map(|&(surface, scale, at, turn): &(u32, f32, P, f32)| {
            let (s, c) = turn.sin_cos();
            let rows = [
                scale * c,
                0.,
                scale * s,
                at[0],
                0.,
                scale,
                0.,
                at[1],
                -scale * s,
                0.,
                scale * c,
                at[2],
            ];
            let (places, _, faces) = [&ground, &rock, &wall][surface as usize];
            let from = p.len() as u32;
            p.extend(places.iter().map(|p| {
                [0, 1, 2].map(|k| {
                    rows[4 * k] * p[0]
                        + rows[4 * k + 1] * p[1]
                        + rows[4 * k + 2] * p[2]
                        + rows[4 * k + 3]
                })
            }));
            t.extend(faces.iter().map(|t| t.map(|v| v + from)));
            Thing {
                surface,
                rows,
                before: None,
                scale,
                matter: 0,
                bones: None,
            }
        })
        .collect();
    let ways = Ways::new(&p, &t);
    let rooms = Rooms {
        near: 1 << 13,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&files, [320, 180], rooms) else {
        return;
    };
    (stage.drawing).stand(&stage.device, &stage.queue, &things);
    let many = 4000;
    let mut asked = Vec::new();
    for _ in 0..many {
        let from = [
            dice.between(-12., 12.),
            dice.between(0.2, 6.),
            dice.between(-12., 12.),
        ];
        let to = unit([
            dice.between(-1., 1.),
            dice.between(-1., 0.6),
            dice.between(-1., 1.),
        ]);
        asked
            .extend([from[0], from[1], from[2], 0.001, to[0], to[1], to[2], 1e9].map(f32::to_bits));
    }
    for (off, slack) in [(1000., 0.01), (1., 0.2)] {
        let mut view = View {
            bounced: true,
            reflections: false,
            ..stage.view([3., 2.5, 9.], [0., 0.5, 0.])
        };
        view.focal *= off;
        stage.draw(view);
        let told = stage.drawing.tell(&stage.device, &stage.queue);
        let met = probe(&stage, include_str!("probe.wgsl"), &asked, 4 * many);
        let (mut hits, mut wrong, mut worst, mut steps) = (0, 0, 0_f32, 0);
        for (own, told) in asked.as_chunks::<8>().0.iter().zip(met.as_chunks::<4>().0) {
            let own = own.map(f32::from_bits);
            let truth = ways.first([own[0], own[1], own[2]], [own[4], own[5], own[6]], own[3]);
            steps += told[2];
            match (truth, told[1] != u32::MAX) {
                (Some((far, ..)), true) => {
                    hits += 1;
                    let away = (f32::from_bits(told[0]) - far).abs();
                    if away > slack * (1. + 0.05 * far) {
                        wrong += 1;
                        if wrong < 12 {
                            println!(
                                "{own:?}: {far} and not {}, front {}",
                                f32::from_bits(told[0]),
                                told[3]
                            );
                        }
                    } else {
                        worst = worst.max(away);
                    }
                }
                (None, false) => {}
                (truth, _) => {
                    wrong += 1;
                    if wrong < 12 {
                        println!("{own:?}: {truth:?} and not {}", f32::from_bits(told[0]));
                    }
                }
            }
        }
        println!(
            "{off}: {:?} clusters, {hits} of {many} meet something, {wrong} of them something else, the others up to {worst} m off; {:.1} steps each",
            told.near,
            steps as f32 / many as f32
        );
        assert!(
            wrong * if off > 1. { 200 } else { 20 } < hits,
            "{wrong} of {hits}"
        );
    }
}

/// Room for the world around the eye is not a frame that looks through it: until a view asks for light to go on, that world has
/// neither buffers nor programs, however much room it was given. The first view that asks has them made, and no later one remakes them.
#[test]
fn the_world_light_meets_comes_with_the_first_view_that_asks_for_it() {
    let file = cooked(&flat(block([0.; 3], [1.; 3])));
    let rooms = Rooms {
        near: 64,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&[&file], [64, 64], rooms) else {
        return;
    };
    let thing = Thing {
        surface: 0,
        rows: ONE,
        before: None,
        scale: 1.,
        matter: 0,
        bones: None,
    };
    stage.drawing.stand(&stage.device, &stage.queue, &[thing]);
    let held = |stage: &Stage| {
        ["near", "glow", "cells"].map(|name| stage.drawing.buffer(name).expect(name).size())
    };
    // The least a binding takes, and no more, before light is asked to go on.
    assert_eq!(held(&stage), [16; 3]);
    let view = stage.view([0., 1., 4.], [0.; 3]);
    stage.whole(view);
    assert_eq!(held(&stage), [16; 3]);
    let lit = View {
        bounced: true,
        ..view
    };
    stage.whole(lit);
    let made = held(&stage);
    assert!(made.iter().all(|&size| size > 16), "{made:?}");
    // Going back and forth neither drops nor remakes them.
    stage.whole(view);
    assert_eq!(held(&stage), made);
    stage.whole(lit);
    assert_eq!(held(&stage), made);
}

#[test]
fn a_stationary_surface_can_start_emitting_without_moving() {
    let file = cooked(&flat(block([0.; 3], [1.; 3])));
    let rooms = Rooms {
        near: 64,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&[&file], [64, 64], rooms) else {
        return;
    };
    let red = Matter {
        emissive: [1., 0., 0.],
        ..Matter::default()
    };
    stage
        .drawing
        .make(&stage.device, &stage.queue, &[Matter::default(), red]);
    let view = View {
        bounced: true,
        reflections: false,
        ..stage.view([0., 1., 4.], [0.; 3])
    };
    // The active buffer changes only after a complete rebuild. Warm both
    // buffers and wait until the scene is considered stationary.
    let mut draw = |matter, scale| {
        let thing = Thing {
            surface: 0,
            rows: ONE,
            before: None,
            scale,
            matter,
            bones: None,
        };
        stage.drawing.stand(&stage.device, &stage.queue, &[thing]);
        stage.whole(view);
        stage.drawing.buffer("near").unwrap().clone()
    };
    for _ in 0..24 {
        draw(0, 1.);
    }
    let dark = draw(0, 1.);
    assert_eq!(draw(0, 1.), dark);
    let bright = draw(1, 1.);
    assert_ne!(bright, dark);
    assert_eq!(draw(1, 1.), bright);
    let scaled = draw(1, 2.);
    assert_ne!(scaled, bright);
    assert_eq!(draw(1, 2.), scaled);
}

/// While something moves the world that light meets is told again a part in each frame, and until it is whole light meets the one before: in no
/// frame is there a hole in it. What stands still is always there, and what moves is where it was some frames ago.
#[test]
fn what_moves_is_where_it_was_some_frames_ago_and_nothing_is_missing() {
    let mut parts = room();
    let Some(mut own) = Lit::new(&parts, [0.1, 1., 0.25], [0., 1.6, 6.2], [0., 1.45, 0.]) else {
        return;
    };
    let mut dice = Dice(9);
    let many = 2000;
    let mut asked = Vec::new();
    for _ in 0..many {
        let from = [-1.9, 0.1, -1.9].map(|low: f32| dice.between(low, 1.9));
        let to = unit([(); 3].map(|()| dice.between(-1., 1.)));
        asked.extend([from[0], from[1], from[2], 0.001, to[0], to[1], to[2], 1e9]);
    }
    let bits: Vec<u32> = asked.iter().map(|x| x.to_bits()).collect();
    let truth = |world: &World| -> Vec<Option<f32>> {
        let ways = asked.as_chunks::<8>().0.iter();
        ways.map(|own| {
            let first =
                (world.ways).first([own[0], own[1], own[2]], [own[4], own[5], own[6]], own[3]);
            first.map(|(far, ..)| far)
        })
        .collect()
    };
    // Four parts of it come one after the other, so what is told may have begun eight frames ago.
    let (mut before, mut worst, mut late) = (Vec::new(), 0, 0);
    for k in 0..60 {
        // The higher of the two blocks goes to the right for a while, and then it stands.
        parts[6].1[0] = -0.7 + 0.02 * (k as f32 - 16.).clamp(0., 24.);
        own.stand(&parts);
        own.stage.whole(own.view);
        before.insert(0, truth(&own.world));
        before.truncate(9);
        let met = probe(&own.stage, include_str!("probe.wgsl"), &bits, 4 * many);
        let as_in = |world: &Vec<Option<f32>>| -> Vec<bool> {
            let both = world.iter().zip(met.as_chunks::<4>().0);
            both.map(|(far, told)| match (far, told[1] != u32::MAX) {
                (Some(far), true) => (f32::from_bits(told[0]) - far).abs() < 0.01 * (1. + far),
                (far, there) => far.is_none() && !there,
            })
            .collect()
        };
        let each: Vec<Vec<bool>> = before.iter().map(as_in).collect();
        let nowhere = (0..many as usize).filter(|&k| each.iter().all(|own| !own[k]));
        worst = worst.max(nowhere.count());
        let now = each[0].iter().filter(|own| !**own).count();
        late = late.max(now);
        if k == 59 {
            assert!(now < 10, "{now} are not where they stand at last");
        }
    }
    println!(
        "of {many} ways {worst} at the most meet what never stood there, and {late} what stands there no more"
    );
    assert!(worst < 10 && late > 10, "{worst} {late}");
}

/// A number in sixteen bits. No light is without end, and none is no number at all.
fn half(x: u32) -> f32 {
    assert!(x & 0x7c00 != 0x7c00, "{x:#06x} is no light");
    // With the steps of a number of thirty-two bits, and then as much less as those that it counts from are apart: that is exact, down to
    // the smallest.
    let own = f32::from_bits((x & 0x7fff) << 13) * 2_f32.powi(112);
    if x & 0x8000 == 0 { own } else { -own }
}

/// By what the bits stand for, one after the other.
#[test]
fn a_number_in_sixteen_bits_is_read_as_what_it_is() {
    for x in 0..1_u32 << 16 {
        let (high, low) = ((x >> 10 & 31) as i32, f64::from(x & 1023));
        if high == 31 {
            let read = std::panic::catch_unwind(|| half(x));
            assert!(read.is_err(), "{x:#06x}");
            continue;
        }
        let size = if high == 0 {
            low * 2_f64.powi(-24)
        } else {
            (1024. + low) * 2_f64.powi(high - 25)
        };
        let meant = if x >> 15 == 0 { size } else { -size };
        assert_eq!(f64::from(half(x)), meant, "{x:#06x}");
    }
}

/// A world of parts and what lights it, drawn and worked out: the light that goes from one to another is held to `World`.
struct Lit {
    stage: Stage,
    world: World,
    view: View,
}
/// What falls from all around on what a pixel shows: which one, by many ways from there, and how far off that may be.
type Asked = Vec<(usize, P, P)>;
impl Lit {
    fn new(parts: &[Part], sun: P, eye: P, at: P) -> Option<Self> {
        let files: Vec<Vec<u32>> = parts.iter().map(|part| cooked_on(&part.0, 0.002)).collect();
        let files: Vec<&[u32]> = files.iter().map(Vec::as_slice).collect();
        let rooms = Rooms {
            near: 1 << 12,
            ..Rooms::default()
        };
        let mut stage = Stage::new(&files, [1280, 720], rooms)?;
        let matters: Vec<Matter> = parts
            .iter()
            .map(|part| Matter {
                base_color: part.3,
                ..Matter::default()
            })
            .collect();
        stage.drawing.make(&stage.device, &stage.queue, &matters);
        let sun = unit(sun);
        let view = View {
            bounced: true,
            reflections: false,
            shadow: true,
            show: 4,
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [6., 5.6, 5., 0.],
            ..stage.view(eye, at)
        };
        let mut own = Self {
            stage,
            world: World::new(&[]),
            view,
        };
        own.stand(parts);
        Some(own)
    }
    /// Where all parts are now.
    fn stand(&mut self, parts: &[Part]) {
        let lamps = std::mem::take(&mut self.world.lamps);
        self.world = World {
            lamps,
            ..World::new(parts)
        };
        let things: Vec<Thing> = (self.world.rows.iter().enumerate())
            .map(|(k, rows)| Thing {
                surface: k as u32,
                rows: *rows,
                before: None,
                scale: 1.,
                matter: k as u32,
                bones: None,
            })
            .collect();
        (self.stage.drawing).stand(&self.stage.device, &self.stage.queue, &things);
    }
    fn shine(&mut self, lamps: Vec<Lamp>) {
        self.stage.drawing.shine(&self.stage.queue, &lamps);
        self.world.lamps = lamps;
    }
    fn look(&mut self, eye: P, at: P) {
        let view = self.stage.view(eye, at);
        self.view = View {
            clip: view.clip,
            eye: view.eye,
            focal: view.focal,
            ..self.view
        };
    }

    /// Every `apart`-th pixel across and down that shows something: which one, where that is, and what it is across there.
    fn shown(&self, apart: usize) -> Vec<(usize, P, P)> {
        let [wide, high] = self.stage.size.map(|side| side as usize);
        let all = (apart / 2..high).step_by(apart).flat_map(|y| {
            let row = (apart / 2..wide).step_by(apart);
            row.map(move |x| y * wide + x)
        });
        all.filter_map(|at| self.shown_at(at)).collect()
    }
    fn shown_at(&self, at: usize) -> Option<(usize, P, P)> {
        let to = place_of(&self.view, self.stage.size, at, self.view.near);
        let way = unit([0, 1, 2].map(|k| to[k] - self.view.eye[k]));
        let (far, across, _) = self.world.ways.first(self.view.eye, way, 0.)?;
        Some((
            at,
            [0, 1, 2].map(|k| self.view.eye[k] + far * way[k]),
            across,
        ))
    }
    /// What falls on them, each by so many ways.
    fn truth(&mut self, apart: usize, many: usize) -> Asked {
        let shown = self.shown(apart);
        self.truth_of(shown, many)
    }
    fn truth_of(&mut self, shown: Vec<(usize, P, P)>, many: usize) -> Asked {
        self.world.lit_by(&self.view);
        let world = &self.world;
        let tell = |&(at, place, across): &(usize, P, P)| {
            let (light, off) = world.around(place, across, many, &mut Dice(at as u64));
            (at, light, off)
        };
        std::thread::scope(|scope| {
            let threads: Vec<_> = (0..4)
                .map(|k| (shown.iter().skip(k).step_by(4), &tell))
                .map(|(shown, tell)| scope.spawn(move || shown.map(tell).collect::<Vec<_>>()))
                .collect();
            (threads.into_iter())
                .flat_map(|t| t.join().expect("a thread"))
                .collect()
        })
    }
    /// So many frames, and how much of that light is not as it should be in the last one, as a share of it; and how much more of it there
    /// is than there should be.
    fn after(&mut self, frames: usize, truth: &Asked) -> [f32; 2] {
        for _ in 0..frames {
            self.stage.whole(self.view);
        }
        let light = self.told("light");
        let (mut all, mut more, mut off) = (0., 0., 0.);
        for (at, truth, _) in truth {
            for (now, truth) in light[*at].iter().zip(truth) {
                let now = now * std::f32::consts::PI;
                all += truth;
                more += now - truth;
                off += (now - truth).abs();
            }
        }
        [off / all, more / all]
    }
    /// By how much the last frame is off at each of these places, as a share of what falls on them on the average, those first that it is
    /// off by the least.
    fn apart(&self, truth: &Asked) -> Vec<f32> {
        let light = self.told("light");
        let all: f32 = truth.iter().flat_map(|(_, light, _)| light).sum();
        let many = truth.len() as f32;
        let mut off: Vec<f32> = (truth.iter())
            .map(|(at, truth, _)| {
                let pairs = light[*at].iter().zip(truth);
                let own: f32 = pairs
                    .map(|(a, b)| (a * std::f32::consts::PI - b).abs())
                    .sum();
                own * many / all
            })
            .collect();
        off.sort_by(f32::total_cmp);
        off
    }
    /// A picture of the last frame as the light that it is, pixel by pixel.
    fn told(&self, name: &str) -> Vec<P> {
        let from = self.stage.drawing.texture(name).expect("a picture");
        let half = |b: &[u8; 2]| half(u32::from(u16::from_le_bytes(*b)));
        let bytes = pixels(&self.stage.device, &self.stage.queue, from);
        (bytes.as_chunks::<8>().0.iter())
            .map(|c| {
                let c = c.as_chunks::<2>().0;
                [half(&c[0]), half(&c[1]), half(&c[2])]
            })
            .collect()
    }
    /// By how much the light of what many frames make of it is another from one to the next, as a share of it: the mean of eight.
    fn trembles(&mut self) -> f32 {
        let view = View {
            steady: true,
            ..self.view
        };
        let mut look = || {
            self.stage.whole(view);
            self.told("steady")
        };
        for _ in 0..32 {
            look();
        }
        let (mut last, mut sum) = (look(), 0.);
        for _ in 0..8 {
            let now = look();
            let pairs = now.iter().flatten().zip(last.iter().flatten());
            let apart: f32 = pairs.map(|(a, b)| (a - b).abs()).sum();
            sum += apart / now.iter().flatten().sum::<f32>() / 8.;
            last = now;
        }
        sum
    }
}
/// How far what is held to be true may itself be off, as a share of it.
fn unsure(truth: &Asked) -> f32 {
    let all: f32 = truth.iter().flat_map(|(_, light, _)| light).sum();
    truth.iter().flat_map(|(.., off)| off).sum::<f32>() / all
}

#[test]
fn light_goes_on_in_a_room() {
    let mut parts = room();
    let Some(mut own) = Lit::new(&parts, [0.1, 1., 0.25], [0., 1.6, 6.2], [0., 1.45, 0.]) else {
        return;
    };
    let held = |own: &mut Lit, name: &str, frames: usize| {
        let truth = own.truth(48, 1600);
        // How soon it gets there, and by how much it is off where it is off by the most.
        let (mut drawn, mut told) = (0, Vec::new());
        let [mut off, mut more] = [0.; 2];
        while drawn < frames {
            let some = drawn.max(1);
            [off, more] = own.after(some, &truth).map(|x| 100. * x);
            drawn += some;
            told.push(format!("{off:.1} after {drawn}"));
        }
        let (apart, unsure) = (own.apart(&truth), 100. * unsure(&truth));
        let [half, most, worst] = [0.5, 0.9, 1.].map(|share| {
            let at = (share * (apart.len() - 1) as f32) as usize;
            100. * apart[at]
        });
        println!(
            "{name}: % off, {} frames; {more:+.1} % in all; half of the places by {half:.1} % at the most, nine of ten by {most:.1}, all by {worst:.1}; the truth to {unsure:.1} %",
            told.join(", ")
        );
        assert!(off < 10., "{name}: {off} %");
    };
    held(&mut own, "at first", 64);
    let trembles = own.trembles();
    println!("it trembles by {:.2} % a frame", 100. * trembles);
    assert!(trembles < 0.003, "{trembles}");
    let lamp = Lamp {
        position: [1.2, 2.4, 0.9],
        color: [1., 0.6, 0.3],
        intensity: 4.,
        casts_shadow: true,
        ..Lamp::default()
    };
    own.shine(vec![lamp]);
    held(&mut own, "a lamp is lit", 16);
    for _ in 0..48 {
        own.stage.whole(own.view);
    }
    own.shine(vec![Lamp {
        position: [-1.2, 1.2, 1.2],
        ..lamp
    }]);
    held(&mut own, "it is elsewhere", 16);
    for _ in 0..48 {
        own.stage.whole(own.view);
    }
    // The red wall goes aside: more light gets in from there.
    parts[4].1 = [-2.1, 1.5, -3.2];
    own.stand(&parts);
    held(&mut own, "a wall has gone aside", 16);
}

/// A frame that has no lamps is drawn by programs that know of none, and one that has a lamp by those that do: what they have in common they
/// tell alike.
#[test]
fn a_lamp_that_is_out_changes_nothing() {
    let seen = |lamps: Vec<Lamp>| {
        let mut own = Lit::new(&room(), [0.1, 1., 0.25], [0., 1.6, 6.2], [0., 1.45, 0.])?;
        own.view.show = 0;
        own.view.steady = true;
        own.shine(lamps);
        for _ in 0..24 {
            own.stage.whole(own.view);
        }
        Some(own.told("steady"))
    };
    let Some(without) = seen(Vec::new()) else {
        return;
    };
    let out = Lamp {
        position: [1.2, 2.4, 0.9],
        intensity: 0.,
        casts_shadow: true,
        ..Lamp::default()
    };
    let with = seen(vec![out]).expect("the same");
    let off = |(a, b): (&P, &P)| (0..3).map(|k| (a[k] - b[k]).abs()).fold(0., f32::max);
    let worst = with.iter().zip(&without).map(off).fold(0., f32::max);
    println!("a lamp that is out changes a pixel by {worst} at the most");
    assert!(worst < 0.01, "{worst}");
}

#[test]
fn light_goes_on_as_one_walks() {
    // Half a second: past a block, and from the door into the room.
    for (eye, at, to, there) in [
        (
            [-1.4, 1.1, 3.4],
            [-0.2, 0.9, -1.],
            [1.2, 1.3, 2.9],
            [0.2, 0.9, -1.],
        ),
        (
            [0.4, 1.7, 5.9],
            [0., 1.4, 0.],
            [-0.3, 1.5, 3.4],
            [-0.6, 1., -1.],
        ),
    ] {
        let Some(mut own) = Lit::new(&room(), [0.1, 1., 0.25], eye, at) else {
            return;
        };
        for _ in 0..64 {
            own.stage.whole(own.view);
        }
        let between = |a: P, b: P, share: f32| [0, 1, 2].map(|k| a[k] + (b[k] - a[k]) * share);
        for k in 1..30 {
            let share = k as f32 / 30.;
            own.look(between(eye, to, share), between(at, there, share));
            own.stage.whole(own.view);
        }
        own.look(to, there);
        let truth = own.truth(48, 1600);
        let [off, more] = own.after(1, &truth).map(|x| 100. * x);
        println!("half a second later {off:.1} % off, {more:+.1} % in all");
        assert!(off < 10., "{off} %");
    }
}

/// The corridor, and what else stands there, with the light of a day outside, as an eye would have it that has been there for some time.
fn dark_corridor(more: Vec<Part>) -> Option<Lit> {
    let (sun, eye, at) = ([0.35, 0.8, 0.9], [0., 1.6, 0.5], [0., 1.2, 8.]);
    let mut parts = corridor(65.);
    parts.extend(more);
    let mut own = Lit::new(&parts, sun, eye, at)?;
    let view = &mut own.view;
    for light in [&mut view.sunlight, &mut view.above, &mut view.below] {
        *light = light.map(|x| 12. * x);
    }
    Some(own)
}
/// What falls on every 48th pixel of it across and down, by 400,000 ways from each: less would not tell it well enough, and that takes a
/// processor a quarter of an hour. `THIS_3D_TRUTH=1` works it out again, and writes it.
fn dark_truth(own: &mut Lit) -> Asked {
    const TOLD: &str = include_str!("corridor.txt");
    if std::env::var_os("THIS_3D_TRUTH").is_some() {
        let truth = own.truth(48, 400_000);
        let mut text = String::new();
        for (at, light, off) in &truth {
            text += &format!("{at}");
            for x in light.iter().chain(off) {
                text += &format!(" {x:.6}");
            }
            text += "\n";
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/corridor.txt");
        std::fs::write(path, text).expect("a file");
        return truth;
    }
    TOLD.lines()
        .map(|line| {
            let own: Vec<f32> = (line.split(' '))
                .map(|x| x.parse().expect("a number"))
                .collect();
            (
                own[0] as usize,
                [own[1], own[2], own[3]],
                [own[4], own[5], own[6]],
            )
        })
        .collect()
}
#[test]
fn light_goes_on_round_a_corner() {
    let Some(mut own) = dark_corridor(Vec::new()) else {
        return;
    };
    let truth = dark_truth(&mut own);
    // What was worked out once is what fewer ways say now.
    let again = own.truth(48, 3200);
    let sum = |truth: &Asked| -> f32 { truth.iter().flat_map(|(_, light, _)| light).sum() };
    let (once, now) = (sum(&truth), sum(&again));
    println!(
        "the truth to {:.1} %; {once} in all, and {now} by fewer ways",
        100. * unsure(&truth)
    );
    assert!((once / now - 1.).abs() < 0.05, "{once} {now}");
    assert_eq!(truth.len(), again.len());
    let [off, more] = own.after(64, &truth).map(|x| 100. * x);
    println!("64 frames later {off:.1} % off, {more:+.1} % in all");
    assert!(off < 10., "{off} %");
}

#[test]
fn light_goes_on_among_stones() {
    let Some(mut own) = Lit::new(&stones(), [0.5, 0.7, 0.3], [1., 1.7, 8.], [0., 0.3, 0.]) else {
        return;
    };
    let truth = own.truth(48, 1600);
    let [off, more] = own.after(64, &truth).map(|x| 100. * x);
    println!("64 frames later {off:.1} % off, {more:+.1} % in all");
    assert!(off < 10., "{off} %");
}

/// Near a corner next to all light comes from the wall beside it, and there are few tiles to take the mean of. Along three of them, a few
/// pixels away, what is known after 64 frames goes up and down no more than what is true does.
#[test]
fn light_goes_on_into_a_corner_without_a_stain() {
    let Some(mut own) = Lit::new(&room(), [0.1, 1., 0.25], [0., 1.6, 6.2], [0., 1.45, 0.]) else {
        return;
    };
    // On the wall at the back, under the ceiling and beside the red one; and on the red one.
    let lines: [(&str, [usize; 2], [usize; 2]); 3] = [
        ("under the ceiling", [460, 214], [612, 214]),
        ("beside the red wall", [458, 224], [458, 476]),
        ("on the red wall", [444, 224], [444, 476]),
    ];
    for _ in 0..64 {
        own.stage.whole(own.view);
    }
    let (light, mut most, mut aside) = (own.told("light"), 0_f32, 0_f32);
    for (name, from, to) in lines {
        let many = 48;
        let on = |k: usize| [0, 1].map(|i| from[i] + (to[i] - from[i]) * k / (many - 1));
        let places = (0..many).map(|k| on(k)[1] * 1280 + on(k)[0]);
        let shown: Vec<_> = places.filter_map(|at| own.shown_at(at)).collect();
        let truth = own.truth_of(shown, 6400);
        let bright = |c: P| 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        let more: Vec<f32> = (truth.iter())
            .map(|(at, truth, _)| bright(light[*at]) * std::f32::consts::PI / bright(*truth))
            .collect();
        // What it is off by all along the line is no stain.
        let mean = more.iter().sum::<f32>() / more.len() as f32;
        let stain = more.iter().map(|x| (x / mean - 1.).powi(2)).sum::<f32>() / more.len() as f32;
        println!(
            "{name}: {:+.1} % in all, uneven by {:.1} %",
            100. * (mean - 1.),
            100. * stain.sqrt()
        );
        most = most.max(stain.sqrt());
        aside = aside.max((mean - 1.).abs());
    }
    assert!(most < 0.075, "{:.1} %", 100. * most);
    assert!(aside < 0.065, "{:.1} %", 100. * aside);
}

/// Posts that stand in the room, each narrower than the tiles that light is looked for in: such a tile shows now a post and now what is
/// behind it. What is known of the light on a post is not lost by that: after a second it is known from many ways, and not from the last.
#[test]
fn what_is_known_of_the_light_on_narrow_things_is_kept() {
    let (mut p, mut t) = (Vec::new(), Vec::new());
    let front = 3.6;
    for k in 0..14 {
        let from = p.len() as u32;
        let middle = [0.1 * k as f32 - 0.65, 0.8, front - 0.006];
        let (places, faces) = block(middle, [0.006, 0.8, 0.006]);
        p.extend(places);
        t.extend(faces.iter().map(|t| t.map(|v| v + from)));
    }
    let mut parts = room();
    parts.push(Part(flat((p, t)), [0.; 3], 0., [0.7; 3]));
    let Some(mut own) = Lit::new(&parts, [0.1, 1., 0.25], [0., 1.6, 6.2], [0., 1.45, 0.]) else {
        return;
    };
    for _ in 0..64 {
        own.stage.whole(own.view);
    }
    let stage = &own.stage;
    let glow = stage.drawing.buffer("glow").expect("what tiles know");
    let bytes = read(&stage.device, &stage.queue, glow);
    let word = |at: usize| u32::from_le_bytes([0, 1, 2, 3].map(|k| bytes[4 * at + k]));
    // Where each tile looked in the last two frames, and from how many ways the light there is known (`glow.wgsl`).
    let (past, tiles) = (786_432, 65_536);
    let mut known = Vec::new();
    for at in (past..past + 2 * 8 * tiles).step_by(8) {
        let many = half(word(at + 7) & 0xffff);
        if many > 0. && (f32::from_bits(word(at + 2)) - front).abs() < 1e-3 {
            known.push(many);
        }
    }
    let mean = known.iter().sum::<f32>() / known.len() as f32;
    println!(
        "{} tiles on posts, each known from {mean:.1} ways",
        known.len()
    );
    assert!(known.len() > 1000 && mean > 10., "{} {mean}", known.len());
}

/// Many work on a frame at once, and never twice in the same order: what comes of it is the same light, to the last bit.
#[test]
fn light_goes_on_the_same_way_whoever_comes_first() {
    let walk = || {
        let sun = [0.5, 0.7, 0.3];
        let mut own = Lit::new(&stones(), sun, [1., 1.7, 8.], [0., 0.3, 0.])?;
        let steps = (0..16).map(|k| {
            let x = 1. + 0.05 * k as f32;
            own.look([x, 1.7, 8. - 0.5 * x], [0., 0.3, 0.]);
            own.stage.whole(own.view);
            own.told("light")
        });
        Some(steps.collect::<Vec<_>>())
    };
    let Some(once) = walk() else {
        return;
    };
    for _ in 0..2 {
        let again = walk().expect("the same");
        for (k, (a, b)) in once.iter().zip(&again).enumerate() {
            let other = a.iter().zip(b).filter(|(a, b)| a != b).count();
            assert_eq!(other, 0, "pixels that are lit otherwise in frame {k}");
        }
    }
}

/// What a constant of the programs says, by its name.
fn said(name: &str) -> usize {
    let line = format!("const {name} = ");
    let (_, rest) = MODULES
        .iter()
        .find_map(|(_, code)| code.split_once(&line))
        .expect("said");
    let (value, _) = rest.split_once('u').expect("a number");
    value.parse().expect("a number")
}
/// The walk among stones that the light is told by: to and fro, far enough that what was noted at first is forgotten again.
fn stroll(own: &mut Lit, frames: usize, mut after: impl FnMut(usize, &Lit)) {
    for k in 0..frames {
        let x = 3. * (k as f32 * 0.03).sin();
        own.look([x, 1.7, 8. - 0.5 * x], [0., 0.3, 0.]);
        own.stage.whole(own.view);
        after(k, own);
    }
}
fn words_of(own: &Lit, name: &str) -> Vec<u32> {
    let buffer = own.stage.drawing.buffer(name).expect("a buffer");
    let bytes = read(&own.stage.device, &own.stage.queue, buffer);
    (bytes.as_chunks::<4>().0.iter())
        .map(|&b| u32::from_le_bytes(b))
        .collect()
}

/// Who finds no room in a table is told nothing, and who that is goes by who came first: so everybody has to find room. Nobody
/// is refused as long as fewer places in a row are taken than are asked, in whatever order they are asked for.
#[test]
fn every_place_of_the_light_finds_room_in_a_walk() {
    let Some(mut own) = Lit::new(&stones(), [0.5, 0.7, 0.3], [0., 1.7, 8.], [0., 0.3, 0.]) else {
        return;
    };
    let guide_names = said("GUIDE_NAMES");
    let tables = [
        (
            "cells",
            0,
            said("CELLS_ROOM"),
            said("OF_CELL"),
            said("CELL_TRIES"),
        ),
        (
            "guides",
            guide_names,
            said("GUIDES_ROOM"),
            2,
            said("GUIDE_TRIES"),
        ),
    ];
    let mut most_taken = [0; 2];
    stroll(&mut own, 64, |k, own| {
        if ![1, 2, 7, 15, 31, 47, 59, 63].contains(&k) {
            return;
        }
        let words = words_of(own, "cells");
        for (which, &(what, from, room, stride, tries)) in tables.iter().enumerate() {
            let (mut run, mut longest, mut taken) = (0, 0, 0);
            // Around the table twice: a row of taken places may go over its end.
            for at in 0..2 * room {
                let there = words[from + stride * (at % room)] != 0;
                run = if there { run + 1 } else { 0 };
                longest = longest.max(run);
                taken += usize::from(there && at < room);
            }
            most_taken[which] = most_taken[which].max(taken);
            assert!(
                longest < tries,
                "frame {k}: {longest} {what} in a row are taken, and {tries} are asked: somebody may be refused"
            );
        }
    });
    // It is a walk that fills them: what a table of a quarter of the size would not hold.
    assert!(
        most_taken[0] > 16_000 && most_taken[1] > 4_000,
        "{most_taken:?}"
    );
}

/// A walker that is not done with its way has its tile's turn pass before it ends: what it brings then is for the places it
/// goes by alone, and no longer for the tile, which others write to in that frame.
#[test]
fn a_walker_that_is_still_on_its_way_mends_no_tile() {
    let Some(mut own) = Lit::new(&stones(), [0.5, 0.7, 0.3], [0., 1.7, 8.], [0., 0.3, 0.]) else {
        return;
    };
    let (from, to, each, mends) = (
        said("WALK_AT"),
        said("STOPS_AT"),
        said("WALK"),
        said("MENDS") as u32,
    );
    let mut on_their_way = 0;
    stroll(&mut own, 8, |k, own| {
        let words = words_of(own, "glow");
        let wrong = words[from..to]
            .chunks_exact(each)
            .filter(|walk| walk[5] != 0)
            .inspect(|_| on_their_way += 1)
            .filter(|walk| walk[4] & mends != 0)
            .count();
        assert_eq!(
            wrong, 0,
            "frame {k}: walkers on their way that would still mend"
        );
    });
    assert!(on_their_way > 0, "no way takes more than a frame here");
}

/// Under a sky that is as bright everywhere a thing that stands alone sends back what its matter does of it, whether that shines or not.
#[test]
fn what_shines_takes_the_light_that_is_around_it() {
    let ball = Part(round(stone(24, 0)), [0.; 3], 0., [1.; 3]);
    let Some(mut own) = Lit::new(&[ball], [0., 1., 0.], [0., 0., 3.4], [0.; 3]) else {
        return;
    };
    own.view = View {
        show: 0,
        sunlight: [0.; 4],
        above: [std::f32::consts::PI; 4],
        below: [std::f32::consts::PI; 4],
        behind: [0.; 4],
        ..own.view
    };
    let matter = |base_color, roughness, metallic| Matter {
        base_color,
        roughness,
        metallic,
        ..Matter::default()
    };
    // What is dull sends back what its body does, and its facets a little of what they do not let in; a white metal all there is, and
    // one with a colour not quite that much: what goes from one facet to another is coloured twice.
    for (matter, least, most) in [
        (
            matter([0.5, 0.4, 0.3], 0.6, 0.),
            [0.5, 0.4, 0.3],
            [0.54, 0.45, 0.35],
        ),
        (matter([1.; 3], 0.8, 1.), [0.98; 3], [1.02; 3]),
        (matter([1.; 3], 0.2, 1.), [0.98; 3], [1.02; 3]),
        (
            matter([0.9, 0.6, 0.3], 0.5, 1.),
            [0.86, 0.55, 0.27],
            [0.92, 0.63, 0.35],
        ),
    ] {
        let stage = &mut own.stage;
        (stage.drawing).make(&stage.device, &stage.queue, &[matter]);
        for _ in 0..24 {
            own.stage.whole(own.view);
        }
        let light = own.told("light");
        let seen: Vec<P> = (light.into_iter()).filter(|c| c[0] > 0.).collect();
        let many = seen.len() as f32;
        let mean = [0, 1, 2].map(|k| seen.iter().map(|c| c[k]).sum::<f32>() / many);
        println!("{matter:?}: {many} pixels, {mean:?}");
        assert!(many > 50_000.);
        let within = (0..3).all(|k| (least[k]..=most[k]).contains(&mean[k]));
        assert!(within, "{mean:?} is not between {least:?} and {most:?}");
    }
}

#[test]
fn no_light_gets_into_a_closed_room() {
    let (eye, at) = ([1.7, 1.6, 1.7], [-1., 0.9, -1.4]);
    let Some(mut own) = Lit::new(&closed(), [0.5, 0.8, 0.4], eye, at) else {
        return;
    };
    for turn in 0..3 {
        let turn = 2.1 * turn as f32;
        let sun = unit([turn.cos(), 0.7, turn.sin()]);
        own.view.sun = [sun[0], sun[1], sun[2], 0.];
        for _ in 0..23 {
            own.stage.whole(own.view);
        }
        let drawn = own.stage.whole(own.view);
        let light = own.told("light");
        let sum: f32 = light.iter().flatten().sum();
        let mean = sum / (3 * light.len()) as f32 * std::f32::consts::PI;
        // Nowhere, however small a place it is: a mean would not say so.
        let most = light.iter().flatten().fold(0_f32, |a, b| a.max(*b)) * std::f32::consts::PI;
        let outside = own.view.sunlight[0];
        println!("{mean} on the average and {most} at the most, of {outside} outside");
        if most >= 1e-4 * outside {
            inspect_closed_room(&mut own, &drawn, &light, 1e-4 * outside);
        }
        assert!(most < 1e-4 * outside, "{most}");
    }
}

/// Failure-only raw witness for the closed-room gate. The source ray normal and
/// point inferred from depth are an independent approximation to the GPU
/// receiver, while owner, light, view words and tile records are read exactly.
fn inspect_closed_room(own: &mut Lit, drawn: &Drawn, light: &[P], limit: f32) {
    let pi = std::f32::consts::PI;
    let [width, height] = own.stage.size;
    let max = |c: P| c.into_iter().fold(0.0_f32, f32::max) * pi;
    let mut bad: Vec<_> = (0..light.len())
        .filter(|&at| max(light[at]) >= limit)
        .collect();
    bad.sort_by(|&a, &b| max(light[b]).total_cmp(&max(light[a])));
    let channels = light.iter().flatten().filter(|&&c| c * pi >= limit).count();
    println!(
        "closed-room pixels={} channels={channels}; gate={limit}; sun={:?}",
        bad.len(),
        own.view.sun
    );
    let stage = &own.stage;
    let device = &stage.device;
    let queue = &stage.queue;
    let word =
        |bytes: &[u8], at: usize| u32::from_le_bytes(bytes[4 * at..4 * at + 4].try_into().unwrap());
    let view = read(device, queue, stage.drawing.buffer("view").unwrap());
    let tiles = [word(&view, 92), word(&view, 93)];
    let tile = word(&view, 94);
    let known = stage.drawing.texture("known").unwrap();
    assert_eq!(tiles, [known.width(), known.height()]);
    let known = pixels(device, queue, known);
    println!(
        "closed-room frame={} flags={:#x} tile={tile} tiles={tiles:?}",
        word(&view, 95),
        word(&view, 40)
    );
    // The test uses no temporal projection. Read the actual table used by
    // shade, and bound the output to sixteen worst pixels.
    let unpack = |v: u16| (f32::from(v as i16) / 32767.0).max(-1.);
    let normal_of = |word: u32| {
        let [x, y] = [unpack(word as u16), unpack((word >> 16) as u16)];
        let z = 1. - x.abs() - y.abs();
        let over = (-z).max(0.);
        unit([x - over.copysign(x), y - over.copysign(y), z])
    };
    own.world.lit_by(&own.view);
    for &at in bad.iter().take(16) {
        let x = at as u32 % width;
        let y = at as u32 / width;
        let raw = light[at].map(|v| v * pi);
        let source = own.shown_at(at);
        let depth = drawn.depth[at];
        let point = (depth > 0.).then(|| place_of(&own.view, [width, height], at, depth));
        println!(
            "closed-room pixel=({x},{y}) raw={raw:?} owner={:?} depth={depth} point={point:?} source={source:?}",
            drawn.who[at]
        );
        let Some((_, source_point, surface)) = source else {
            continue;
        };
        let (truth, off) = own
            .world
            .around(source_point, surface, 64, &mut Dice(at as u64));
        println!("  source ambient64={truth:?} split={off:?}");
        let Some(point) = point else { continue };
        let t = [
            (x as f32 + 0.5) / tile as f32 - 0.5,
            (y as f32 + 0.5) / tile as f32 - 0.5,
        ];
        let first = t.map(|v| v.floor() as i32);
        let part = [t[0] - first[0] as f32, t[1] - first[1] as f32];
        let eye = own.view.eye;
        let diff = [0, 1, 2].map(|k| point[k] - eye[k]);
        let wide = 0.5 * dot(diff, diff).sqrt() * tile as f32 / own.view.focal;
        let mut support = 0.;
        let mut old_support = 0.;
        for (dx, dy, share) in [
            (0, 0, (1. - part[0]) * (1. - part[1])),
            (1, 0, part[0] * (1. - part[1])),
            (0, 1, (1. - part[0]) * part[1]),
            (1, 1, part[0] * part[1]),
        ] {
            let [u, v] = [first[0] + dx, first[1] + dy];
            if u < 0 || v < 0 || u >= tiles[0] as i32 || v >= tiles[1] as i32 {
                println!("  tile=({u},{v}) outside share={share}");
                continue;
            }
            let at = 4 * (v as usize * tiles[0] as usize + u as usize);
            let record = [0, 1, 2, 3].map(|k| word(&known, at + k));
            let normal = normal_of(record[0]);
            let off = (dot(normal, diff) - f32::from_bits(record[1])).abs() / wide;
            let agree = dot(normal, surface).clamp(0., 1.);
            let a8 = agree.powi(8);
            let weight = if record[3] != 0
                && share > 0.
                && off < 1.
                && agree > 6. / 32767. + 8. * f32::EPSILON
            {
                share * (1. - off) * a8
            } else {
                0.
            };
            let old = if record[3] != 0 {
                (share + 1e-3) * ((1. - off).max(0.) + 1e-4) * (a8 + 1e-3)
            } else {
                0.
            };
            support += weight;
            old_support += old;
            let light = [0, 9, 18].map(|shift| {
                ((record[2] >> shift) & 511) as f32 * 2_f32.powi((record[2] >> 27) as i32 - 24)
            });
            println!(
                "  tile=({u},{v}) record={record:08x?} light={light:?} share={share} off~={off} agree~={agree} new_weight~={weight} old_weight~={old}"
            );
        }
        println!("  approx support={support} old={old_support}");
    }
}

/// Walls of ten centimetres: a corridor, closed at both ends, and beside it a room with a window. The parts of it, from corner to
/// corner, some of them a centimetre into the next one; what one sees is the corridor, where no light gets in.
const WALLS: [(P, P); 14] = [
    ([-0.9, 2.5, -0.1], [5., 2.6, 8.1]),
    ([-0.9, 0., -0.1], [-0.8, 2.5, 8.1]),
    ([-0.8, 0., -0.1], [0.8, 2.5, 0.]),
    ([-0.8, 0., 8.], [0.8, 2.5, 8.1]),
    ([0.8, 0., -0.1], [0.9, 2.5, 5.01]),
    ([0.8, 0., 5.], [0.9, 2.11, 5.91]),
    ([0.8, 2.1, 5.], [0.9, 2.5, 5.91]),
    ([0.8, 0., 5.9], [0.9, 2.5, 8.1]),
    ([4.9, 0., 3.9], [5., 2.5, 8.1]),
    ([0.9, 0., 3.9], [4.9, 2.5, 4.]),
    ([0.9, 0., 8.], [2.6, 2.5, 8.1]),
    ([4.2, 0., 8.], [4.9, 2.5, 8.1]),
    ([2.6, 0., 8.], [4.2, 0.9, 8.1]),
    ([-0.9, -0.1, -0.1], [5., 0., 8.1]),
];
/// A thing of such parts, each a surface of its own.
fn slab((low, high): (P, P)) -> (Given, P) {
    let half = [0, 1, 2].map(|k| (high[k] - low[k]) / 2.);
    (
        flat(block([0.; 3], half)),
        [0, 1, 2].map(|k| (low[k] + high[k]) / 2.),
    )
}
/// What stands where, each part turned no way; the ways between all of them; and which part each triangle is of.
fn built(parts: &[(Given, P)], size: [u32; 2]) -> Option<(Stage, Ways, Vec<u32>)> {
    let files: Vec<Vec<u32>> = parts
        .iter()
        .map(|(given, _)| cooked_on(given, 0.001))
        .collect();
    let files: Vec<&[u32]> = files.iter().map(Vec::as_slice).collect();
    let mut stage = Stage::new(&files, size, Rooms::default())?;
    let (mut p, mut t, mut things) = (Vec::new(), Vec::new(), Vec::new());
    let mut of = Vec::new();
    for (k, (given, at)) in parts.iter().enumerate() {
        let from = p.len() as u32;
        p.extend(given.0.iter().map(|p| [0, 1, 2].map(|k| p[k] + at[k])));
        t.extend(given.2.iter().map(|t| t.map(|v| v + from)));
        of.resize(t.len(), k as u32);
        let rows = [1., 0., 0., at[0], 0., 1., 0., at[1], 0., 0., 1., at[2]];
        things.push(Thing {
            surface: k as u32,
            rows,
            before: None,
            scale: 1.,
            matter: 0,
            bones: None,
        });
    }
    (stage.drawing).stand(&stage.device, &stage.queue, &things);
    Some((stage, Ways::new(&p, &t), of))
}

#[test]
fn more_room_than_there_can_be_is_refused() {
    let file = cooked(&flat(block([0.; 3], [1.; 3])));
    let Some(stage) = Stage::new(&[&file], [64, 64], Rooms::default()) else {
        return;
    };
    let refused = |rooms| Drawing::new(&stage.device, &stage.queue, &[&file], FORMAT, rooms).err();
    let (lamps, pages, near) = (577, 2049, 32_769);
    let own = Rooms::default();
    assert_eq!(refused(Rooms { lamps, ..own }), Some(Refused::Lamps(lamps)));
    assert_eq!(refused(Rooms { pages, ..own }), Some(Refused::Pages(pages)));
    assert_eq!(refused(Rooms { near, ..own }), Some(Refused::Near(near)));
}

#[test]
#[should_panic(expected = "`Rooms::near` has no room for it")]
fn light_that_has_no_world_to_go_on_through_is_refused() {
    let file = cooked(&flat(block([0.; 3], [1.; 3])));
    let Some(mut stage) = Stage::new(&[&file], [64, 64], Rooms::default()) else {
        panic!("no graphics processor here, and `Rooms::near` has no room for it");
    };
    let view = stage.view([0., 1., 4.], [0.; 3]);
    stage.draw(View {
        bounced: true,
        reflections: false,
        ..view
    });
}

/// The corridor, seen from one end of it to the other, and nothing that shines.
fn in_the_dark(stage: &Stage) -> View {
    View {
        shadow: true,
        above: [0.; 4],
        below: [0.; 4],
        sunlight: [0.; 4],
        ..stage.view([0., 1.6, 0.5], [0., 1.2, 8.])
    }
}
/// How many pixels are not black, and how bright the brightest of them is.
fn lit(stage: &mut Stage, view: View) -> (usize, u8) {
    stage.draw(view);
    let drawn = stage.whole(view);
    let all = (drawn.colour.iter()).map(|c| c.iter().copied().max().unwrap_or(0));
    let many = all.clone().filter(|c| *c > 0).count();
    (many, all.max().unwrap_or(0))
}

/// The same walls, but lit as if they were round: at each corner by the mean of all faces that meet there, the larger the more.
#[test]
fn nothing_shines_through_where_walls_meet_that_are_lit_as_if_they_were_round() {
    let round = |(low, high): (P, P)| {
        let half = [0, 1, 2].map(|k| (high[k] - low[k]) / 2.);
        let (p, t) = block([0.; 3], half);
        let normals = (p.iter())
            .map(|p| unit([0, 1, 2].map(|k| p[k].signum() * half[(k + 1) % 3] * half[(k + 2) % 3])))
            .collect();
        let middle = [0, 1, 2].map(|k| (low[k] + high[k]) / 2.);
        ((p, normals, t), middle)
    };
    let Some((mut stage, ..)) = built(&WALLS.map(round), [1280, 720]) else {
        return;
    };
    let dark = in_the_dark(&stage);
    let mut dice = Dice(4);
    let mut most = (0, 0);
    for _ in 0..12 {
        let sun = unit([
            dice.between(-1., 1.),
            dice.between(0.1, 1.),
            dice.between(-1., 1.),
        ]);
        let own = lit(
            &mut stage,
            View {
                sun: [sun[0], sun[1], sun[2], 0.],
                sunlight: [9.; 4],
                ..dark
            },
        );
        most = (most.0 + own.0, most.1.max(own.1));
    }
    println!("of 12 pictures, pixels that something shines on, and how bright: {most:?}");
    assert!(most.0 <= 20, "{most:?}");
}

#[test]
fn nothing_shines_through_where_walls_meet() {
    let Some((mut stage, ..)) = built(&WALLS.map(slab), [1280, 720]) else {
        return;
    };
    let dark = in_the_dark(&stage);
    let mut dice = Dice(3);
    let (mut sharp, mut wide) = ((0, 0), (0, 0));
    let more = |sum: &mut (usize, u8), own: (usize, u8)| *sum = (sum.0 + own.0, sum.1.max(own.1));
    for _ in 0..12 {
        let sun = unit([
            dice.between(-1., 1.),
            dice.between(0.1, 1.),
            dice.between(-1., 1.),
        ]);
        let view = View {
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [9.; 4],
            ..dark
        };
        more(&mut sharp, lit(&mut stage, view));
        more(
            &mut wide,
            lit(
                &mut stage,
                View {
                    sun: [sun[0], sun[1], sun[2], 0.0093],
                    ..view
                },
            ),
        );
    }
    for _ in 0..12 {
        let position = [
            dice.between(1.1, 4.7),
            dice.between(0.2, 2.3),
            dice.between(4.2, 7.8),
        ];
        for (sum, radius) in [(&mut sharp, 0.), (&mut wide, 0.05)] {
            let lamp = Lamp {
                position,
                intensity: 60.,
                radius,
                casts_shadow: true,
                ..Lamp::default()
            };
            stage.drawing.shine(&stage.queue, &[lamp]);
            more(sum, lit(&mut stage, dark));
        }
    }
    println!(
        "of 24 pictures, pixels that something shines on, and how bright: {sharp:?}, and {wide:?} from what is wide"
    );
    // Of what is wide the edge is as soft as what is nearest to it says: that hides what stands behind.
    assert!(sharp.0 <= 20, "{sharp:?}");
    assert!(wide.0 <= 1000 && wide.1 < 100, "{wide:?}");
}

/// Stairs, columns of twelve sides, tiles that are not all as high, and a block, on a ground of two kilometres: what is made of few
/// triangles, each as large as it is.
fn few_triangles() -> Vec<(Given, P)> {
    let mut all = vec![
        slab(([-900., -0.3, -900.], [900., -0.05, 900.])),
        slab(([0.9, 0., -1.6], [1.5, 0.35, -1.2])),
    ];
    for k in 0..6 {
        let k = k as f32;
        all.push(slab((
            [-2.4, 0.17 * k, -1. - 0.28 * k],
            [-0.9, 0.17 * (k + 1.), -0.72 - 0.28 * k],
        )));
    }
    let mut dice = Dice(11);
    for k in 0..64 {
        let [x, z] = [k % 8, k / 8].map(|k| 0.45 * k as f32 - 0.6);
        all.push(slab((
            [x, -0.05, z],
            [x + 0.446, dice.between(-0.004, 0.004), z + 0.446],
        )));
    }
    for (x, z) in [(0.2, 0.6), (1.4, 1.2), (-0.2, -1.4)] {
        let (mut p, mut t) = (Vec::new(), Vec::new());
        for k in 0..12_u32 {
            let (s, c) = (k as f32 * std::f32::consts::TAU / 12.).sin_cos();
            p.extend([[0.14 * c, -0.7, 0.14 * s], [0.14 * c, 0.7, 0.14 * s]]);
            let (a, b) = (2 * k, 2 * ((k + 1) % 12));
            t.extend([
                [a, a + 1, b],
                [b, a + 1, b + 1],
                [24, a, b],
                [25, b + 1, a + 1],
            ]);
        }
        p.extend([[0., -0.7, 0.], [0., 0.7, 0.]]);
        all.push((flat((p, t)), [x, 0.7, z]));
    }
    all
}

/// How a picture agrees with what the ways say of the pixels that a light would shine on: how many those are, how much of their light is
/// missing, how much there is that should not be, and how many are otherwise away from the edge of a shadow. `to` tells where the light
/// is, from a place.
fn as_the_ways_say(
    stage: &mut Stage,
    ways: &Ways,
    of: &[u32],
    view: View,
    to: impl Fn(P) -> P,
) -> (usize, f32, f32, usize) {
    let size = stage.size;
    let wide = size[0] as usize;
    stage.draw(view);
    let drawn = stage.whole(view);
    let bright = stage.whole(View {
        shadow: false,
        ..view
    });
    // Whether nothing is in the way of a pixel to the light, and how much that is stretched there; where the same thing is seen.
    let truth: Vec<Option<(bool, f32)>> = (0..drawn.colour.len())
        .map(|at| {
            let ahead = place_of(&view, size, at, view.near);
            let way = unit([0, 1, 2].map(|k| ahead[k] - view.eye[k]));
            let (far, face, which) = ways.first(view.eye, way, 0.)?;
            if drawn.who[at]?[0] != of[which] || linear(bright.colour[at][1]) < 0.02 {
                return None;
            }
            let place = [0, 1, 2].map(|k| view.eye[k] + far * way[k] + 1e-4 * face[k]);
            let light = to(place);
            let slant = dot(face, unit([0, 1, 2].map(|k| light[k] - place[k])));
            (slant > 0.05).then(|| (ways.free(place, light, 0.), 1. / slant))
        })
        .collect();
    let (mut asked, mut dark, mut light, mut stray) = (0, 0., 0., 0);
    for (at, truth_) in truth.iter().enumerate() {
        let Some((free, stretched)) = *truth_ else {
            continue;
        };
        let own = linear(drawn.colour[at][1]) / linear(bright.colour[at][1]);
        asked += 1;
        if free {
            dark += 1. - own;
        } else {
            light += own;
        }
        // An edge is two texels wide to each side, and as much wider as the light is stretched.
        let reach = (2. * stretched).ceil() as i64;
        let near = || {
            (-reach..=reach).any(|y| {
                (-reach..=reach).any(|x| {
                    let to = at as i64 + x + y * wide as i64;
                    (usize::try_from(to).ok())
                        .and_then(|to| *truth.get(to)?)
                        .is_some_and(|own| own.0 != free)
                })
            })
        };
        stray += usize::from((own > 0.5) != free && !near());
    }
    (asked, dark, light, stray)
}

#[test]
fn what_has_few_triangles_is_in_the_light_where_nothing_stands_in_its_way() {
    let Some((mut stage, ways, of)) = built(&few_triangles(), [960, 540]) else {
        return;
    };
    let suns: [P; 4] = [
        [0.5, 0.7, 0.3],
        [-0.6, 0.35, 0.5],
        [0.2, 0.25, -0.9],
        [-0.3, 0.8, -0.6],
    ];
    for sun in suns.map(unit) {
        let view = View {
            shadow: true,
            above: [0.; 4],
            below: [0.; 4],
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [3.; 4],
            ..stage.view([1.9, 1.7, 3.6], [0.1, 0.3, 0.])
        };
        let (asked, dark, light, stray) = as_the_ways_say(&mut stage, &ways, &of, view, |place| {
            [0, 1, 2].map(|k| place[k] + 50. * sun[k])
        });
        println!(
            "the sun from {sun:.2?}: {asked} pixels, {:.2} % too dark, {:.2} % too light, {stray} otherwise away from an edge",
            100. * dark / asked as f32,
            100. * light / asked as f32
        );
        assert!(stray * 1000 < asked, "{stray} of {asked}");
        assert!(
            dark < 0.0035 * asked as f32 && light < 0.0035 * asked as f32,
            "{dark} and {light} of {asked}"
        );
    }
}

#[test]
fn a_shadow_is_that_of_what_casts_it_whichever_surface_that_is() {
    // A ground; a stone, that has an inside; and a card that has none, with its back to what shines.
    let (stone, faces) = stone(48, 5);
    let stone = stone.iter().map(|p| p.map(|x| 0.45 * x)).collect();
    let card = vec![
        [-0.4, 0., -0.3],
        [0.4, 0.05, -0.3],
        [0.4, 0., 0.3],
        [-0.4, 0.05, 0.3],
    ];
    let mut parts = vec![
        (
            round(sheet(96, |x, z| {
                0.12 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
            })),
            [0.; 3],
        ),
        (round((stone, faces)), [0.3, 0.75, -0.1]),
        (flat((card, vec![[0, 1, 2], [0, 2, 3]])), [-0.8, 0.5, 0.5]),
    ];
    for turn in 0..3 {
        let Some((mut stage, ways, of)) = built(&parts, [480, 270]) else {
            return;
        };
        let dark = View {
            shadow: true,
            above: [0.; 4],
            below: [0.; 4],
            sunlight: [0.; 4],
            ..stage.view([1.5, 1.6, 2.4], [0., 0.2, 0.])
        };
        let sun = unit([0.4, 0.7, 0.3]);
        let position = [-0.3, 1.7, 0.5];
        let lamp = Lamp {
            position,
            intensity: 8.,
            casts_shadow: true,
            ..Lamp::default()
        };
        for (name, sunlight, lamps, light) in [
            ("sun", 3., &[][..], [0, 1, 2].map(|k| 50. * sun[k])),
            ("lamp", 0., &[lamp][..], position),
        ] {
            stage.drawing.shine(&stage.queue, lamps);
            let view = View {
                sun: [sun[0], sun[1], sun[2], 0.],
                sunlight: [sunlight; 4],
                ..dark
            };
            let (asked, dark, light, stray) =
                as_the_ways_say(&mut stage, &ways, &of, view, |_| light);
            println!(
                "turned {turn} times, the {name}: {asked} pixels, {:.2} % too dark, {:.2} % too light, {stray} otherwise away from an edge",
                100. * dark / asked as f32,
                100. * light / asked as f32
            );
            assert!(asked > 60_000 && stray < 20, "{stray} of {asked}");
            assert!(
                dark < 0.004 * asked as f32 && light < 0.006 * asked as f32,
                "{dark} and {light} of {asked}"
            );
        }
        parts.rotate_left(1);
    }
}

/// An arm that five bones carry, as it is at rest, and cut into clusters.
struct Bent {
    rest: Given,
    skins: Vec<Skin>,
    words: Vec<u32>,
}
impl Bent {
    fn new(dice: &mut Dice) -> Self {
        let (places, triangles, skins) = arm(48, 260);
        let rest = round((places, triangles));
        let poses: Vec<_> = (0..12).map(|_| pose(dice, 1.6)).collect();
        let source = Source {
            positions: &rest.0,
            normals: &rest.1,
            triangles: &rest.2,
            skins: &skins,
            poses: &poses,
            ..Source::default()
        };
        let words = cook(&source, Options::default()).expect("a surface").words;
        Self { rest, skins, words }
    }
    /// The same arm where its bones have it, as if it had been made so: each normal goes with what all bones of its vertex do together.
    fn borne(&self, bones: &[Bone]) -> Given {
        let (places, normals, triangles) = &self.rest;
        let on = |skin: &Skin| {
            let mut all = [0.; 12];
            for (bone, share) in skin.held() {
                for (to, own) in all.iter_mut().zip(&bones[usize::from(bone)]) {
                    *to += share * own;
                }
            }
            all
        };
        let way = |(normal, skin): (&P, &Skin)| {
            let rows = on(skin);
            let [x, y, z] = [0, 1, 2].map(|c| [rows[c], rows[4 + c], rows[8 + c]]);
            let planes = [cross(y, z), cross(z, x), cross(x, y)];
            unit([0, 1, 2].map(|k| (0..3).map(|c| planes[c][k] * normal[c]).sum()))
        };
        (
            (places.iter().zip(&self.skins))
                .map(|(p, skin)| skin.carries(bones, *p))
                .collect(),
            normals.iter().zip(&self.skins).map(way).collect(),
            triangles.clone(),
        )
    }
}
fn middle(given: &Given) -> P {
    let ends = [f32::min, f32::max].map(|end| {
        let all = given.0.iter().copied();
        all.reduce(|a, b| [0, 1, 2].map(|k| end(a[k], b[k])))
            .expect("a place")
    });
    [0, 1, 2].map(|k| 0.5 * (ends[0][k] + ends[1][k]))
}
/// The same, as a thing whose `rows` turn it about where it begins has it.
fn turned_about(given: &Given, rows: [f32; 12]) -> Given {
    let turned = |p: &P| [0, 1, 2].map(|k| (0..3).map(|c| rows[4 * k + c] * p[c]).sum());
    (
        given.0.iter().map(turned).collect(),
        given.1.iter().map(turned).collect(),
        given.2.clone(),
    )
}
fn bending(rows: [f32; 12], bones: u32) -> Thing {
    Thing {
        surface: 0,
        rows,
        before: None,
        scale: 1.,
        matter: 0,
        bones: Some(bones),
    }
}

/// As the tracer sees the same arm that was made as its bones have it; and as good as if it had been cut into clusters as it is there.
#[test]
fn what_bends_looks_as_the_tracer_sees_it_in_each_pose() {
    let size = [480, 270];
    let mut dice = Dice(5);
    let bent = Bent::new(&mut dice);
    let Some(stage) = Stage::new(&[&bent.words], size, Rooms::default()) else {
        return;
    };
    let mut alone = Alone::on(stage);
    for far in [1.4_f32, 2.6, 5., 12.] {
        // One that nobody was told of before.
        let bones = pose(&mut dice, 1.6);
        let given = bent.borne(&bones);
        alone.trace(&given);
        let stage = &mut alone.stage;
        let thing = bending(ONE, 0);
        (stage.drawing).stand_so(&stage.device, &stage.queue, &[thing], &bones);
        let mut twin = Alone::new(&given, size, Rooms::default()).expect("a stage");
        let at = middle(&given);
        let way = unit([dice.between(-1., 1.), dice.between(-0.5, 0.9), 0.8]);
        let eye = [0, 1, 2].map(|k| at[k] + far * way[k]);
        let view = alone.stage.view(eye, at);
        let truth = alone.truth(&view, eye, at);
        for error in [1e-3, 0.25, 0.5, 1.] {
            let view = View {
                focal: view.focal / error,
                ..view
            };
            let own = off(&alone.stage.whole(view), &truth, size);
            let whole = off(&twin.stage.whole(view), &truth, size);
            println!("{far} away, {error} of a pixel: {own:?}; {whole:?} if it never bent");
            // Never a pixel of it where there is none, nor a hole; no further from the truth. All of it is told as finely as its nearest place
            // has to be: close by that takes up to four times as many triangles, and some.
            assert_eq!(own.stray, 0, "{far} away, {error} of a pixel");
            assert!(own.noise < 1.1 * whole.noise + 0.02, "{own:?} {whole:?}");
            assert!(
                own.other as f32 <= 1.2 * whole.other as f32 + 4.,
                "{own:?} {whole:?}"
            );
            assert!(
                own.triangles as f32 <= 4.5 * whole.triangles as f32,
                "{own:?} {whole:?}"
            );
        }
    }
}

/// What a bone carries lies in a box that turns with the bone and with the thing. The pages that the sun draws it into are told from
/// those boxes as they lie, not from a box around them that lies along the axes: that one takes in pages that nothing is near. Beside
/// the same arm that was made as its bones have it, it stands in the light of less than twice as many; told from the box around them
/// it was more than twice.
#[test]
fn what_bends_is_cast_into_few_pages_more_than_it_lies_in() {
    let size = [480, 270];
    let mut dice = Dice(41);
    let bent = Bent::new(&mut dice);
    let sun = unit([-0.7, 0.45, 0.3]);
    let mut all = [0_u32; 2];
    for k in 0..6 {
        let bones = pose(&mut dice, 1.4);
        let (sine, cosine) = (0.7 * k as f32 + 0.6).sin_cos();
        let rows = [cosine, 0., sine, 0., 0., 1., 0., 0., -sine, 0., cosine, 0.];
        let given = turned_about(&bent.borne(&bones), rows);
        let at = middle(&given);
        for far in [1.2_f32, 2.8] {
            let eye = [at[0] + 0.2 * far, at[1] + 0.5 * far, at[2] + far];
            let Some(mut stage) = Stage::new(&[&bent.words], size, Rooms::default()) else {
                return;
            };
            stage
                .drawing
                .make(&stage.device, &stage.queue, &[Matter::default()]);
            (stage.drawing).stand_so(&stage.device, &stage.queue, &[bending(rows, 0)], &bones);
            let mut view = View {
                shadow: true,
                ..stage.view(eye, at)
            };
            view.sun = [sun[0], sun[1], sun[2], 0.];
            let mut twin = Alone::new(&given, size, Rooms::default()).expect("a stage");
            for (many, stage) in all.iter_mut().zip([&mut stage, &mut twin.stage]) {
                stage.whole(view);
                *many += stage.drawing.tell(&stage.device, &stage.queue).shadow[1];
            }
        }
    }
    let [own, made] = all;
    println!("{own} clusters in the light of pages, {made} of the arm that was made so");
    assert!(made > 500 && own < 2 * made, "{own} and {made}");
}

/// An arm of some large triangles, each of which is seen as it is, flat: so it is wherever its bones have it, as if it had been made there.
#[test]
fn what_is_seen_in_facets_is_so_in_each_pose() {
    let mut dice = Dice(21);
    let (places, triangles, skins) = arm(9, 22);
    let corners = triangles.as_flattened();
    let places: Vec<P> = corners.iter().map(|&v| places[v as usize]).collect();
    let skins: Vec<Skin> = corners.iter().map(|&v| skins[v as usize]).collect();
    let triangles: Vec<[u32; 3]> = (0..triangles.len() as u32)
        .map(|t| [0, 1, 2].map(|k| 3 * t + k))
        .collect();
    let flat = |places: &[P]| -> Vec<P> {
        (places.as_chunks::<3>().0.iter())
            .flat_map(|[a, b, c]| {
                let [u, v] = [b, c].map(|to| [0, 1, 2].map(|k| to[k] - a[k]));
                [unit(cross(u, v)); 3]
            })
            .collect()
    };
    let poses: Vec<_> = (0..12).map(|_| pose(&mut dice, 1.6)).collect();
    let source = Source {
        positions: &places,
        normals: &flat(&places),
        triangles: &triangles,
        materials: &vec![FACETS; triangles.len()],
        skins: &skins,
        poses: &poses,
        ..Source::default()
    };
    let words = cook(&source, Options::default()).expect("a surface").words;
    for _ in 0..3 {
        let bones = pose(&mut dice, 1.6);
        let there: Vec<P> = (places.iter().zip(&skins))
            .map(|(p, skin)| skin.carries(&bones, *p))
            .collect();
        let given = (there.clone(), flat(&there), triangles.clone());
        let at = middle(&given);
        let seen = |arm: &[u32]| {
            let mut stage = Stage::new(&[arm], [480, 270], Rooms::default())?;
            (stage.drawing).stand_so(&stage.device, &stage.queue, &[bending(ONE, 0)], &bones);
            let view = stage.view([at[0] + 0.9, at[1] + 0.8, at[2] + 1.8], at);
            Some(stage.whole(View {
                focal: view.focal * 1e3,
                ..view
            }))
        };
        let (Some(own), Some(whole)) = (seen(&words), seen(&cooked(&given))) else {
            return;
        };
        let (mean, far) = apart_by(&own.colour, &whole.colour);
        let shown = own.who.iter().flatten().count();
        println!("{shown} pixels: {mean:.4} of 255 apart, more than 8 at {far}");
        assert!(shown > 5_000 && mean < 0.05 && far < 60, "{mean} {far}");
    }
}

/// Forty of them among one another, each bent another way in each frame: what is left out for being hidden, or for being turned away, is
/// what no pixel shows.
#[test]
fn nothing_is_left_out_of_what_bends_that_is_seen() {
    let mut dice = Dice(8);
    let bent = Bent::new(&mut dice);
    let rooms = Rooms {
        triangles: 1 << 22,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&[&bent.words], [640, 360], rooms) else {
        return;
    };
    let many = 60;
    // Their bones carry them forty metres away from where they stand: where they are at rest there is nothing, and nobody looks.
    const AWAY: f32 = 40.;
    let things: Vec<Thing> = (0..many)
        .map(|k| {
            let (s, c) = dice.between(0., 6.).sin_cos();
            let at = [6., 1.2, 6.].map(|half| dice.between(-half, half));
            let [x, z] = [at[0] - s * AWAY, at[2] - c * AWAY];
            bending([c, 0., s, x, 0., 1., 0., at[1], -s, 0., c, z], 5 * k)
        })
        .collect();
    let away = |mut bones: Vec<Bone>| {
        bones.iter_mut().for_each(|bone| bone[11] += AWAY);
        bones
    };
    let ends: Vec<[Vec<Bone>; 2]> = (0..many)
        .map(|_| [away(pose(&mut dice, 1.2)), away(pose(&mut dice, 1.2))])
        .collect();
    let (mut spared, mut late) = (0, 0);
    for k in 0..12 {
        // From one pose to another, by a line: what each bone does on the way is no turn any more, and that is all the same.
        let t = 0.5 - 0.5 * (0.7 * k as f32).cos();
        let bones: Vec<Bone> = (ends.iter())
            .flat_map(|[a, b]| a.iter().zip(b))
            .map(|(a, b)| std::array::from_fn(|i| a[i] + t * (b[i] - a[i])))
            .collect();
        (stage.drawing).stand_so(&stage.device, &stage.queue, &things, &bones);
        let a = 0.2 * k as f32;
        let view = stage.view([8. * a.cos(), 0.8, 8. * a.sin()], [0.; 3]);
        let quick = stage.whole(view);
        let all = stage.whole(View {
            fast: false,
            fine: false,
            ..view
        });
        let shown = all.who.iter().flatten().count();
        println!(
            "frame {k}: {shown} pixels, {} triangles and {} of all",
            quick.triangles, all.triangles
        );
        assert!(shown > 20_000, "{shown}");
        // As finely as they are near, and not as their place at rest is.
        assert!(all.triangles > 40_000, "{}", all.triangles);
        for (at, (a, b)) in quick.who.iter().zip(&all.who).enumerate() {
            assert_eq!(
                quick.depth[at].to_bits(),
                all.depth[at].to_bits(),
                "pixel {at} of frame {k}: {a:?} for {b:?}"
            );
        }
        spared += all.triangles - quick.triangles;
        late += quick.late;
    }
    println!("{spared} triangles spared, {late} clusters found late");
    assert!(spared > 12 * 20_000 && late > 0, "{spared} {late}");
    // Where there is no room for all that bones carry, that is told, and what is drawn is where it is: with holes in it, and nothing before it.
    let view = stage.view([8., 0.8, 0.], [0.; 3]);
    let whole = stage.whole(view);
    assert!(whole.short.is_empty(), "{:?}", whole.short);
    let small = Rooms {
        borne: 6000,
        ..rooms
    };
    let mut stage = Stage::new(&[&bent.words], [640, 360], small).expect("the same device");
    let bones: Vec<Bone> = (ends.iter())
        .flat_map(|[a, b]| a.iter().zip(b))
        .map(|(a, b)| {
            let t = 0.5 - 0.5 * (0.7 * 11_f32).cos();
            std::array::from_fn(|i| a[i] + t * (b[i] - a[i]))
        })
        .collect();
    (stage.drawing).stand_so(&stage.device, &stage.queue, &things, &bones);
    let some = stage.draw(view);
    assert_eq!(some.short, ["borne"]);
    let [there, nearer] = [0, 1].map(|what| {
        (some.depth.iter().zip(&whole.depth))
            .filter(|(a, b)| if what == 0 { **a > 0. } else { a > b })
            .count()
    });
    println!("{there} pixels with room for 6,000 vertices, {nearer} of them before all");
    assert!(there > 2000 && nearer == 0, "{there} {nearer}");

    // If even one cluster cannot fit, no ordering of workgroups may hide that.
    // Check this on the cooked asset, not on the number of input vertices.
    assert!(whole.depth.iter().any(|&depth| depth > 0.));
    drop(stage);
    let packed = this_3d_clusters::Packed { words: bent.words };
    let clusters = &packed.words[packed.parts().clusters];
    let (rows, rest) = clusters.as_chunks::<{ this_3d_clusters::CLUSTER }>();
    assert!(!rows.is_empty() && rest.is_empty());
    assert!(rows.iter().all(|row| {
        let how = row[12];
        (how & (1 << 31)) != 0 && ((how >> 7) & 127) + 1 > 1
    }));
    let mut stage = Stage::new(&[&packed.words], [640, 360], Rooms { borne: 1, ..rooms })
        .expect("the same device");
    (stage.drawing).stand_so(&stage.device, &stage.queue, &things, &bones);
    let none = stage.draw(view);
    assert_eq!(none.short, ["borne"]);
    assert!(none.depth.iter().all(|&depth| depth == 0.));
    assert!(none.who.iter().all(Option::is_none));
}

/// What stands where it stood, and bends: its shadow goes with it, that of the sun and that of a lamp, to the last bit as if all were drawn anew.
#[test]
fn what_bends_where_it_stands_takes_its_shadow_along() {
    let mut dice = Dice(31);
    let bent = Bent::new(&mut dice);
    let ground = cooked(&round(sheet(48, |x, z| {
        0.02 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    })));
    let ends = [pose(&mut dice, 1.2), pose(&mut dice, 1.2)];
    let given = ends.each_ref().map(|bones| bent.borne(bones));
    let at = middle(&given[0]);
    let low = (given.iter().flat_map(|given| &given.0)).fold(f32::MAX, |low, p| low.min(p[1]));
    let floor = Thing {
        surface: 1,
        scale: 4.,
        bones: None,
        ..bending(
            [4., 0., 0., at[0], 0., 4., 0., low - 0.1, 0., 0., 4., at[2]],
            0,
        )
    };
    let things = [bending(ONE, 0), floor];
    let lamp = Lamp {
        position: [at[0] - 0.9, at[1] + 1., at[2] + 0.8],
        color: [1., 0.7, 0.4],
        intensity: 3.,
        casts_shadow: true,
        ..Lamp::default()
    };
    let open = || {
        let mut stage = Stage::new(&[&bent.words, &ground], [480, 270], Rooms::default())?;
        stage.drawing.shine(&stage.queue, &[lamp]);
        Some(stage)
    };
    let hold = |stage: &mut Stage, k: usize| {
        let t = k as f32 / 8.;
        let bones: Vec<Bone> = (ends[0].iter().zip(&ends[1]))
            .map(|(a, b)| std::array::from_fn(|i| a[i] + t * (b[i] - a[i])))
            .collect();
        (stage.drawing).stand_so(&stage.device, &stage.queue, &things, &bones);
    };
    let Some(mut stage) = open() else {
        return;
    };
    let sun = unit([0.6, 0.5, 0.4]);
    let view = View {
        shadow: true,
        sun: [sun[0], sun[1], sun[2], 0.],
        ..stage.view([at[0] + 0.6, at[1] + 1.1, at[2] + 2.8], at)
    };
    hold(&mut stage, 0);
    let first = stage.whole(view);
    let mut before = first.colour.clone();
    for k in 1..=8 {
        hold(&mut stage, k);
        let own = stage.draw(view);
        let mut anew = open().expect("the same device");
        hold(&mut anew, k);
        let anew = anew.whole(view);
        let off = (own.colour.iter().zip(&anew.colour)).filter(|(a, b)| a != b);
        let (off, (_, gone)) = (off.count(), apart_by(&own.colour, &before));
        println!("as it is held {k}: {off} pixels otherwise, {gone} are not what they were");
        assert!(off == 0 && gone > 500, "{off} {gone}");
        before = own.colour;
    }
}

/// Away from the edges of what is seen and of the shadows, a pixel of an arm that its bones have, or of the floor under it, is in the light of a sun
/// or of a lamp just where no way leads from there to it: the ways are followed to the triangles of the arm as if it had been made so.
#[test]
fn the_shadows_of_what_bends_are_where_no_way_leads_to_the_light() {
    let size = [480, 270];
    let mut dice = Dice(41);
    let bent = Bent::new(&mut dice);
    for pose_of in 0..2 {
        let bones = pose(&mut dice, 1.4);
        // The second time it stands turned: which pages it is cast into is told along the axes of its surface.
        let (sine, cosine) = (2.2 * pose_of as f32).sin_cos();
        let rows = [cosine, 0., sine, 0., 0., 1., 0., 0., -sine, 0., cosine, 0.];
        let posed = turned_about(&bent.borne(&bones), rows);
        let at = middle(&posed);
        let low = posed.0.iter().fold(f32::MAX, |low, p| low.min(p[1]));
        let mut floor = round(sheet(48, |x, z| {
            0.02 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
        }));
        for p in &mut floor.0 {
            *p = [4. * p[0] + at[0], p[1] + low - 0.1, 4. * p[2] + at[2]];
        }
        // What casts the shadows and receives them, all of it where it stands.
        let mut places = posed.0.clone();
        places.extend_from_slice(&floor.0);
        let from = posed.0.len() as u32;
        let mut triangles = posed.2.clone();
        triangles.extend(floor.2.iter().map(|t| t.map(|v| v + from)));
        let ways = Ways::new(&places, &triangles);
        let ground = cooked(&floor);
        let mut stage =
            Stage::new(&[&bent.words, &ground], size, Rooms::default()).expect("a stage");
        stage
            .drawing
            .make(&stage.device, &stage.queue, &[Matter::default()]);
        let things = [
            bending(rows, 0),
            Thing {
                surface: 1,
                bones: None,
                ..bending(ONE, 0)
            },
        ];
        (stage.drawing).stand_so(&stage.device, &stage.queue, &things, &bones);
        // And from close by, where the pages are small: what bends lies across several of them.
        let eyes =
            [[0.6, 1.6, 2.8], [0.2, 0.7, 0.9]].map(|aside: P| [0, 1, 2].map(|k| at[k] + aside[k]));
        for ((name, sun, lamp), eye) in [
            ("a high sun", Some([0.6, 0.7, 0.4]), None),
            ("a low sun", Some([-0.7, 0.45, 0.3]), None),
            ("a lamp beside it", None, Some([-0.9, 0.8, 0.8])),
            ("a lamp over it", None, Some([0.2, 1.8, -0.1])),
        ]
        .into_iter()
        .flat_map(|case| eyes.map(|eye| (case, eye)))
        {
            let lamp = lamp.map(|aside: P| [0, 1, 2].map(|k| at[k] + aside[k]));
            let sun = sun.map(unit);
            let lamps: Vec<Lamp> = (lamp.iter())
                .map(|&position| Lamp {
                    position,
                    intensity: 8.,
                    casts_shadow: true,
                    ..Lamp::default()
                })
                .collect();
            stage.drawing.shine(&stage.queue, &lamps);
            let mut view = View {
                above: [0.; 4],
                below: [0.; 4],
                shadow: true,
                ..stage.view(eye, at)
            };
            match sun {
                Some(sun) => view.sun = [sun[0], sun[1], sun[2], 0.],
                None => view.sunlight = [0.; 4],
            }
            let open = stage.whole(View {
                shadow: false,
                ..view
            });
            let drawn = stage.whole(view);
            let share = |k: usize| {
                let light = |own: &Drawn| own.colour[k].iter().map(|c| linear(*c)).sum::<f32>();
                (light(&open) > 0.02).then(|| light(&drawn) / light(&open))
            };
            let free: Vec<Option<bool>> = (0..open.who.len())
                .map(|k| {
                    share(k)?;
                    let here = place_of(&view, size, k, open.depth[k]);
                    let to = lamp.unwrap_or_else(|| {
                        let sun = sun.expect("a sun or a lamp");
                        [0, 1, 2].map(|i| here[i] + 100. * sun[i])
                    });
                    Some(ways.free(here, to, 0.004))
                })
                .collect();
            let wide = size[0] as usize;
            let (mut edge, mut inside, mut dark, mut wrong) = (0, 0, 0, 0);
            for y in 2..size[1] as usize - 2 {
                for x in 2..wide - 2 {
                    let k = y * wide + x;
                    let (Some(own), Some(lit)) = (share(k), free[k]) else {
                        continue;
                    };
                    if (0..25).any(|i| free[k + (i / 5) * wide + i % 5 - 2 * wide - 2] != Some(lit))
                    {
                        edge += 1;
                        continue;
                    }
                    inside += 1;
                    dark += usize::from(!lit);
                    wrong += usize::from((own > 0.5) != lit);
                }
            }
            println!(
                "pose {pose_of}, {name}: {inside} pixels, {dark} of them in the shadow, {wrong} otherwise, and {edge} near an edge"
            );
            assert!(
                wrong * 1000 <= 3 * inside && dark > 500,
                "pose {pose_of}, {name}: {wrong} of {inside}, {dark} in the shadow"
            );
        }
    }
}

/// What all bones do together is what a thing does that goes there as a whole: where it is, where it was, its shadow, and what of that is drawn
/// again.
#[test]
fn bones_that_go_together_go_as_a_thing_does() {
    let mut dice = Dice(9);
    let bent = Bent::new(&mut dice);
    let ground = cooked(&round(sheet(48, |x, z| {
        0.1 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    })));
    let files = [&bent.words[..], &ground[..]];
    let open = || Stage::new(&files, [480, 270], Rooms::default());
    let (Some(mut by_bones), Some(mut whole)) = (open(), open()) else {
        return;
    };
    let own = pose(&mut dice, 1.2);
    let floor = Thing {
        surface: 1,
        bones: None,
        scale: 4.,
        ..bending([4., 0., 0., 0., 0., 4., 0., -0.9, 0., 0., 4., 0.], 0)
    };
    // A turn and a way to go, before what the bones do and after it.
    let gone = |k: usize| {
        let (s, c) = (0.04 * k as f32).sin_cos();
        [
            c,
            0.,
            s,
            0.03 * k as f32 - 0.9,
            0.,
            1.,
            0.,
            0.1,
            -s,
            0.,
            c,
            0.,
        ]
    };
    let after = |a: &Bone, b: &Bone| -> Bone {
        std::array::from_fn(|i| {
            let (r, c) = (i / 4, i % 4);
            let own: f32 = (0..3).map(|k| a[4 * r + k] * b[4 * k + c]).sum();
            own + if c == 3 { a[4 * r + 3] } else { 0. }
        })
    };
    let mut again = 0;
    for k in 0..20 {
        // It goes for a while, and then it stands.
        let to = gone(k.min(12));
        let together: Vec<Bone> = own.iter().map(|bone| after(&to, bone)).collect();
        for (stage, things, bones) in [
            (&mut by_bones, [bending(ONE, 0), floor], &together),
            (&mut whole, [bending(to, 0), floor], &own),
        ] {
            (stage.drawing).stand_so(&stage.device, &stage.queue, &things, bones);
        }
        let low = unit([0.6, 0.5, 0.4]);
        let view = View {
            shadow: true,
            steady: true,
            sun: [low[0], low[1], low[2], 0.005],
            ..whole.view([0.8, 1.4, 3.6], [0., -0.1, 0.])
        };
        let (a, b) = (by_bones.whole(view), whole.whole(view));
        // Rounded otherwise, an edge may go through the middle of a pixel for the one and not for the other.
        let other = a.who.iter().zip(&b.who).filter(|(a, b)| a != b).count();
        let (mean, far) = apart_by(&a.colour, &b.colour);
        println!(
            "frame {k}: {other} pixels show another triangle, {mean:.3} of 255 apart, more than 8 at {far}; {:?} and {:?} pages and clusters drawn again",
            a.shadow, b.shadow
        );
        assert!(
            other < 60 && mean < 0.1 && far < 60,
            "frame {k}: {other} {mean} {far}"
        );
        assert_eq!(a.shadow[0] == 0, b.shadow[0] == 0, "frame {k}");
        assert_eq!(k > 12, a.shadow[0] == 0, "frame {k}: {:?}", a.shadow);
        again += a.shadow[0].abs_diff(b.shadow[0]);
        // Where each pixel was a frame ago.
        let went = |stage: &Stage| {
            let from = stage.drawing.texture("moved").expect("a picture");
            let bytes = pixels(&stage.device, &stage.queue, from);
            let read = |b: &[u8; 2]| half(u32::from(u16::from_le_bytes(*b)));
            (bytes.as_chunks::<4>().0.iter())
                .map(|c| [read(&[c[0], c[1]]), read(&[c[2], c[3]])])
                .collect::<Vec<_>>()
        };
        let (p, q) = (went(&by_bones), went(&whole));
        let off = (0..p.len())
            .filter(|&at| a.who[at] == b.who[at])
            .map(|at| (p[at][0] - q[at][0]).abs().max((p[at][1] - q[at][1]).abs()))
            .fold(0., f32::max);
        // In shares of the screen: a fiftieth of a pixel.
        assert!(off < 0.02 / 480., "frame {k}: {off}");
    }
    assert!(again < 40, "{again} pages more or fewer");
}

/// Over a ground, in the sun and beside a lamp, with the light that goes on from one to the other: an arm that its bones have so, and one that
/// was made so and never bends.
#[test]
fn what_bends_is_in_the_light_as_what_was_made_so() {
    let mut dice = Dice(12);
    let bent = Bent::new(&mut dice);
    let ground = cooked(&round(sheet(48, |x, z| {
        0.1 * (x as f32 / 9.).sin() * (z as f32 / 7.).cos()
    })));
    for _ in 0..2 {
        let bones = pose(&mut dice, 1.4);
        let given = bent.borne(&bones);
        let made = cooked(&given);
        let at = middle(&given);
        let low = given.0.iter().fold(f32::MAX, |low, p| low.min(p[1]));
        let floor = |bones| Thing {
            surface: 1,
            scale: 4.,
            ..bending(
                [4., 0., 0., at[0], 0., 4., 0., low - 0.3, 0., 0., 4., at[2]],
                bones,
            )
        };
        let rooms = Rooms {
            near: 1 << 12,
            ..Rooms::default()
        };
        let seen = |arm: &[u32]| {
            let mut stage = Stage::new(&[arm, &ground], [480, 270], rooms)?;
            let matters = [[0.7, 0.35, 0.2], [0.45, 0.5, 0.55]].map(|base_color| Matter {
                base_color,
                roughness: 0.6,
                ..Matter::default()
            });
            stage.drawing.make(&stage.device, &stage.queue, &matters);
            let things = [
                bending(ONE, 0),
                Thing {
                    matter: 1,
                    bones: None,
                    ..floor(0)
                },
            ];
            (stage.drawing).stand_so(&stage.device, &stage.queue, &things, &bones);
            let lamp = Lamp {
                position: [at[0] - 0.9, at[1] + 1., at[2] + 0.8],
                color: [1., 0.7, 0.4],
                intensity: 3.,
                radius: 0.03,
                casts_shadow: true,
                ..Lamp::default()
            };
            stage.drawing.shine(&stage.queue, &[lamp]);
            let sun = unit([0.6, 0.5, 0.4]);
            let view = View {
                shadow: true,
                steady: true,
                bounced: true,
                reflections: false,
                sun: [sun[0], sun[1], sun[2], 0.005],
                ..stage.view([at[0] + 0.6, at[1] + 1.1, at[2] + 2.8], at)
            };
            for _ in 0..47 {
                stage.whole(view);
            }
            Some(stage.whole(view))
        };
        let (Some(own), Some(whole)) = (seen(&bent.words), seen(&made)) else {
            return;
        };
        let (mean, far) = apart_by(&own.colour, &whole.colour);
        println!("{mean:.3} of 255 apart, more than 8 at {far} pixels");
        assert!(mean < 0.5 && far < 400, "{mean} {far}");
    }
}
/// An arm comes to stand otherwise over a floor and beside a wall, both in the sun: sixteen frames later the light that falls from all around on it and on
/// what is around it is what many ways bring.
#[test]
fn light_goes_on_from_what_bends_and_to_it() {
    let mut dice = Dice(27);
    let bent = Bent::new(&mut dice);
    let ends = [pose(&mut dice, 1.2), pose(&mut dice, 1.2)];
    let there = bent.borne(&ends[1]);
    let at = middle(&there);
    let low = there.0.iter().fold(f32::MAX, |low, p| low.min(p[1]));
    let parts = [
        stood(
            [at[0], low - 0.25, at[2]],
            [2.5, 0.1, 2.5],
            0.,
            [0.7, 0.3, 0.2],
        ),
        stood(
            [at[0] - 1.6, low + 0.8, at[2]],
            [0.1, 1., 2.],
            0.,
            [0.2, 0.5, 0.7],
        ),
        Part(there, NONE, 0., [0.7; 3]),
    ];
    let eye = [at[0] + 0.9, at[1] + 0.9, at[2] + 3.2];
    let Some(mut own) = Lit::new(&parts, [0.5, 0.7, 0.35], eye, at) else {
        return;
    };
    let truth = own.truth(48, 1600);
    // The same things, but that the last of them hangs on its bones.
    let files = [
        cooked_on(&parts[0].0, 0.002),
        cooked_on(&parts[1].0, 0.002),
        bent.words.clone(),
    ];
    let rooms = Rooms {
        near: 1 << 12,
        ..Rooms::default()
    };
    let mut stage =
        Stage::new(&files.each_ref().map(Vec::as_slice), own.stage.size, rooms).expect("a stage");
    let matters = [0, 1, 2].map(|k| Matter {
        base_color: parts[k].3,
        ..Matter::default()
    });
    stage.drawing.make(&stage.device, &stage.queue, &matters);
    let things = [0, 1, 2].map(|k| Thing {
        surface: k,
        matter: k,
        bones: (k == 2).then_some(0),
        ..bending(own.world.rows[k as usize], 0)
    });
    own.stage = stage;
    let hold = |own: &mut Lit, bones: &[Bone], frames| {
        let stage = &mut own.stage;
        (stage.drawing).stand_so(&stage.device, &stage.queue, &things, bones);
        own.after(frames, &truth).map(|x| 100. * x)
    };
    let before = hold(&mut own, &ends[0], 48);
    let after = hold(&mut own, &ends[1], 16);
    println!(
        "{:.1} % off as it stood before, and {:.1} % sixteen frames after, {:+.1} % in all; the truth to {:.1} %",
        before[0],
        after[0],
        after[1],
        100. * unsure(&truth)
    );
    assert!(
        before[0] > 2.5 * after[0] && after[0] < 3.,
        "{before:?} {after:?}"
    );
}
/// How far two pictures are apart on the average, of 255, and at how many pixels by more than eight.
fn apart_by(a: &[[u8; 3]], b: &[[u8; 3]]) -> (f32, usize) {
    let off = |(a, b): (&[u8; 3], &[u8; 3])| [0, 1, 2].map(|k| f32::from(a[k].abs_diff(b[k])));
    let (mut sum, mut far) = (0., 0);
    for own in a.iter().zip(b).map(off) {
        sum += own.iter().sum::<f32>() / 3.;
        far += usize::from(own.iter().any(|x| *x > 8.));
    }
    (sum / a.len() as f32, far)
}

/// Two engines that share no line of what works light out, the frames of this renderer and the tracer's direct light from emitting
/// surfaces, say the same of what a glowing panel throws on a white wall. Nothing else is lit and the panel is black besides, so that no
/// light goes a second time from anywhere.
#[test]
fn what_a_glowing_panel_throws_on_a_wall_is_what_the_tracer_says() {
    let quad = |half: f32, z: f32, front: bool| {
        let places = vec![
            [-half, -half, z],
            [half, -half, z],
            [half, half, z],
            [-half, half, z],
        ];
        let faces = if front {
            vec![[0, 1, 2], [0, 2, 3]]
        } else {
            vec![[0, 2, 1], [0, 3, 2]]
        };
        Part(flat((places, faces)), [0.; 3], 0., [1.; 3])
    };
    let parts = [quad(2., 0., true), quad(0.5, 1., false)];
    let Some(mut own) = Lit::new(&parts, [0., 0., 1.], [3., 0., 3.], [0.; 3]) else {
        return;
    };
    let matter = |base_color, emissive| Matter {
        base_color,
        emissive,
        roughness: 1.,
        ..Matter::default()
    };
    let stage = &mut own.stage;
    (stage.drawing).make(
        &stage.device,
        &stage.queue,
        &[matter([1.; 3], [0.; 3]), matter([0.; 3], [1., 0., 0.])],
    );
    own.view.sunlight = [0.; 4];
    own.view.above = [0.; 4];
    own.view.below = [0.; 4];
    own.view.behind = [0.; 4];
    for _ in 0..96 {
        own.stage.whole(own.view);
    }
    let light = own.told("light");
    // Places on the wall that are seen past the panel.
    let places: Vec<(usize, P)> = (own.shown(16).into_iter())
        .filter(|(_, p, _)| p[2].abs() < 1e-3 && p[0] > -0.6 && p[0] < 1.6 && p[1].abs() < 1.2)
        .map(|(at, p, _)| (at, p))
        .collect();
    assert!(places.len() > 100, "{} places", places.len());
    // What falls there, counted apart from both: the panel cut in so many squares each way.
    let falls = |p: P| {
        let (many, mut sum) = (64, 0.);
        for i in 0..many {
            for j in 0..many {
                let at = |k: u32| (k as f32 + 0.5) / many as f32 - 0.5;
                let to = [at(i) - p[0], at(j) - p[1], 1.];
                let far: f32 = to.iter().map(|x| x * x).sum();
                sum += 1. / (far * far * (many * many) as f32);
            }
        }
        sum
    };
    let mut tracer = Renderer::default();
    let [
        mut counted,
        mut frames,
        mut rays,
        mut frames_off,
        mut rays_off,
    ] = [0.0_f32; 5];
    for &(at, p) in &places {
        let source = format!(
            r##"{{"version":"2","camera":{{"position":[{x},{y},0.25],"target":[{x},{y},0]}},"lights":[],
              "materials":[{{"id":"white","baseColor":[1,1,1],"roughness":1}},{{"id":"lamp","baseColor":[0,0,0],"emissive":"#ff0000"}}],
              "nodes":[{{"id":"wall","primitive":{{"kind":"quad","width":4,"height":4}},"material":"white"}},
              {{"id":"panel","position":[0,0,1],"rotation":[0,180,0],"primitive":{{"kind":"quad","width":1,"height":1}},"material":"lamp"}}]}}"##,
            x = p[0],
            y = p[1],
        );
        tracer
            .render_with_direct_emissive_area(&source, 1, 1, 1, 64, 64)
            .expect("within the budget");
        let traced = tracer.guides().expect("drawn").color[0][0] * std::f32::consts::PI;
        let (ours, truth) = (light[at][0] * std::f32::consts::PI, falls(p));
        assert!(
            light[at][1] < 1e-3 && light[at][2] < 1e-3,
            "{:?}",
            light[at]
        );
        counted += truth;
        frames += ours;
        rays += traced;
        frames_off += (ours - truth).abs();
        rays_off += (traced - truth).abs();
    }
    let apart = (frames - rays).abs() / counted;
    println!(
        "{} places: the frames have {:.4} of what is counted, the tracer {:.4}; place by place they are off by {:.4} and {:.4} of it",
        places.len(),
        frames / counted,
        rays / counted,
        frames_off / counted,
        rays_off / counted
    );
    assert!(apart < 0.08, "the two are {apart} of the light apart");
    assert!((frames / counted - 1.).abs() < 0.06 && frames_off < 0.1 * counted);
    // The tracer lights the wall by the whole of its matter, which has a little shine besides what is dull.
    assert!((rays / counted - 1.).abs() < 0.08 && rays_off < 0.1 * counted);
}

/// A square that faces the eye, or looks away from it.
fn square(half: f32, [x, y, z]: P, front: bool) -> Part {
    let places = vec![
        [x - half, y - half, z],
        [x + half, y - half, z],
        [x + half, y + half, z],
        [x - half, y + half, z],
    ];
    let faces = if front {
        vec![[0, 1, 2], [0, 2, 3]]
    } else {
        vec![[0, 2, 1], [0, 3, 2]]
    };
    Part(flat((places, faces)), [0.; 3], 0., [1.; 3])
}

/// A flat wall of four metres, of so many squares along it and up it, and what lies over each of its vertices, if that is told.
fn wall_under(many: u32, tint: Option<&dyn Fn(P) -> Tint>) -> Vec<u32> {
    let at = |k: u32| 4. * k as f32 / many as f32 - 2.;
    let spots: Vec<P> = (0..=many)
        .flat_map(|j| (0..=many).map(move |i| [at(i), at(j), 0.]))
        .collect();
    let triangles: Vec<[u32; 3]> = (0..many * many)
        .flat_map(|k| {
            let a = k / many * (many + 1) + k % many;
            [[a, a + 1, a + many + 2], [a, a + many + 2, a + many + 1]]
        })
        .collect();
    let normals = vec![[0., 0., 1.]; spots.len()];
    let tints: Vec<Tint> =
        tint.map_or_else(Vec::new, |tint| spots.iter().map(|p| tint(*p)).collect());
    let source = Source {
        positions: &spots,
        normals: &normals,
        triangles: &triangles,
        tints: &tints,
        ..Source::default()
    };
    cook(&source, Options::default()).expect("a surface").words
}
/// This surface alone, of this matter, seen from so far in front of it; `all`: with all the triangles that it has.
fn from_in_front(words: &[u32], matter: Matter, far: f32, all: bool) -> Option<(Drawn, View)> {
    let mut stage = Stage::new(&[words], [640, 640], Rooms::default())?;
    let thing = Thing {
        surface: 0,
        rows: ONE,
        before: None,
        scale: 1.,
        matter: 0,
        bones: None,
    };
    (stage.drawing).make(&stage.device, &stage.queue, &[matter]);
    (stage.drawing).stand(&stage.device, &stage.queue, &[thing]);
    let mut view = stage.view([0., 0., far], [0.; 3]);
    if all {
        // (As if its pixels were a thousand times as small.)
        view.focal *= 1000.;
    }
    Some((stage.whole(view), view))
}
/// How much light a pixel tells of.
fn light_of(c: [u8; 3]) -> P {
    c.map(|x| {
        let x = f32::from(x) / 255.;
        if x <= 0.04045 {
            x / 12.92
        } else {
            ((x + 0.055) / 1.055).powf(2.4)
        }
    })
}

/// Dirt goes over a wall as its vertices say, from none of its colour to all of it: here darker from its left to its right, and redder.
#[test]
fn a_tint_goes_over_a_surface_from_vertex_to_vertex() {
    let tint = |p: P| {
        let share = (p[0] + 2.) / 4.;
        [1. - 0.6 * share, 1. - 0.8 * share, 1. - 0.9 * share, 1.]
    };
    let seen = |tint| from_in_front(&wall_under(32, tint), Matter::default(), 4., false);
    let (Some((plain, view)), Some((tinted, _))) = (seen(None), seen(Some(&tint))) else {
        return;
    };
    let (mut off, mut places) = ([0_f32; 3], 0);
    for x in (40..600).step_by(8) {
        let mean = |own: &Drawn| {
            let l = (120..520).map(|y| light_of(own.colour[640 * y + x]));
            l.fold([0.; 3], |s: P, c| [0, 1, 2].map(|k| s[k] + c[k] / 400.))
        };
        let (a, b) = (mean(&plain), mean(&tinted));
        let place = (x as f32 + 0.5 - 320.) / view.focal * 4.;
        if place.abs() > 1.9 {
            continue;
        }
        let told = tint([place, 0., 0.]);
        off = [0, 1, 2].map(|k| off[k].max((b[k] / a[k] - told[k]).abs()));
        places += 1;
    }
    assert!(
        places > 40 && off.iter().all(|x| *x < 0.03),
        "{places} places, off by {off:?}"
    );
}

/// The fourth part of a tint is how much is left of the roughness: a rough wall under water looks as a smooth one does.
#[test]
fn water_smooths_what_it_covers() {
    let of = |roughness: f32| Matter {
        roughness,
        ..Matter::default()
    };
    let seen = |tint, matter| from_in_front(&wall_under(32, tint), matter, 4., false);
    let wet = |_: P| [1., 1., 1., 0.36];
    let (Some((rough, _)), Some((smooth, _)), Some((under, _))) = (
        seen(None, of(0.9)),
        seen(None, of(0.9 * 0.36)),
        seen(Some(&wet), of(0.9)),
    ) else {
        return;
    };
    let off = |a: &Drawn, b: &Drawn| {
        let l = a.colour.iter().zip(&b.colour);
        l.map(|(a, b)| u64::from(a[1].abs_diff(b[1]))).sum::<u64>() as f32 / a.colour.len() as f32
    };
    let (same, other) = (off(&under, &smooth), off(&rough, &smooth));
    assert!(
        same < 0.25 && other > 10. * same,
        "off by {same}, and the rough one by {other}"
    );
}

/// A flat wall could be told with two triangles, but for the stains that are on it: told with fewer than all, it has them still.
#[test]
fn a_stain_is_not_simplified_away() {
    let stained = |p: P| {
        let near = [[-0.9, 0.7, 0.5], [0.8, 0.2, 0.3], [-0.2, -1., 0.35_f32]]
            .iter()
            .fold(9_f32, |m, [x, y, r]| m.min((p[0] - x).hypot(p[1] - y) - r));
        let left = 0.25 + 0.75 * (near / 0.12 + 0.5).clamp(0., 1.);
        [left, left, left, 1.]
    };
    let words = wall_under(128, Some(&stained));
    let seen = |all| from_in_front(&words, Matter::default(), 6., all);
    let (Some((all, _)), Some((few, _))) = (seen(true), seen(false)) else {
        return;
    };
    let count = |own: &Drawn| own.triangles;
    assert!(
        count(&few) * 2 < count(&all),
        "{} triangles of {}",
        count(&few),
        count(&all)
    );
    // By squares of eight pixels, how much light is missing or too much.
    let tile = |own: &Drawn, k: usize| {
        let (x, y) = (k % 80 * 8, k / 80 * 8);
        (0..64)
            .map(|i| light_of(own.colour[640 * (y + i / 8) + x + i % 8])[1])
            .sum::<f32>()
            / 64.
    };
    let most = (0..6400).map(|k| tile(&all, k)).fold(0., f32::max);
    let off = (0..6400)
        .map(|k| (tile(&all, k) - tile(&few, k)).abs() / most)
        .fold(0., f32::max);
    assert!(off < 0.06, "a place is off by {off}");
}

/// A flame has its lamp: it is seen to burn, and does not light the wall a second time.
#[test]
fn what_lamps_tell_the_light_of_is_seen_and_lights_nothing() {
    let parts = [
        square(2., [0.; 3], true),
        square(0.5, [0., 0., 1.], false),
        square(0.2, [1.2, 0.8, 1.], true),
    ];
    let mut told = Vec::new();
    for sign in [1., -1.] {
        let Some(mut own) = Lit::new(&parts, [0., 0., 1.], [2., 0., 4.], [0.; 3]) else {
            return;
        };
        let glowing = Matter {
            base_color: [0.; 3],
            emissive: [0.5 * sign, 0., 0.],
            ..Matter::default()
        };
        let stage = &mut own.stage;
        (stage.drawing).make(
            &stage.device,
            &stage.queue,
            &[Matter::default(), glowing, glowing],
        );
        [own.view.sunlight, own.view.above, own.view.below] = [[0.; 4]; 3];
        for _ in 0..24 {
            own.stage.whole(own.view);
        }
        let light = own.told("light");
        let shown = own.shown(8);
        let picture = (own.stage)
            .whole(View {
                show: 0,
                ..own.view
            })
            .colour;
        let mean = |deep: f32| {
            let l: Vec<f32> = (shown.iter())
                // (The one that looks away is not seen from here.)
                .filter(|(_, p, _)| (p[2] - deep).abs() < 1e-3 && (deep == 0. || p[0] > 0.9))
                .map(|(at, ..)| {
                    if deep == 0. {
                        light[*at][0]
                    } else {
                        f32::from(picture[*at][0])
                    }
                })
                .collect();
            assert!(l.len() > 20, "{} places at {deep}", l.len());
            l.iter().sum::<f32>() / l.len() as f32
        };
        told.push([mean(0.), mean(1.)]);
    }
    let [[lit, burns], [dark, seen]] = [told[0], told[1]];
    // (Half of all light is told to a screen as 188.)
    assert!(lit > 0.015 && (burns - 188.).abs() < 2., "{told:?}");
    assert!(dark < 1e-4 && (seen - 188.).abs() < 2., "{told:?}");
}

/// Nobody says how bright it is there: it is seen as well under a hundred times the light, and under the light of a fire a white wall
/// is still warm, and no longer orange; and all that in the first picture of it, whatever was seen before. A small thing that burns
/// spills light on what is beside it, less and less.
#[test]
fn a_photograph_shows_what_there_is_whatever_the_light() {
    let wall = [square(4., [0.; 3], true)];
    let Some(mut own) = Lit::new(&wall, [0.3, 0.4, 1.], [0., 0., 3.], [0.; 3]) else {
        return;
    };
    // A single frame. `cut`: what comes after something else is looked at anew.
    let mut taken = |[r, g, b]: [f32; 3], tone: Tone, cut: bool| {
        let seen = (own.stage)
            .whole(View {
                show: 0,
                bounced: false,
                sunlight: [r, g, b, 0.],
                above: [0.; 4],
                below: [0.; 4],
                environment: Environment {
                    tone,
                    ..Environment::default()
                },
                cut,
                ..own.view
            })
            .colour;
        let middle = 1280 * 360 + 640;
        // (The mean of some pixels: each has a step of its own by chance.)
        [0, 1, 2].map(|k| {
            let some = seen[middle..middle + 64].iter();
            some.map(|c| f32::from(c[k])).sum::<f32>() / 64.
        })
    };
    let alike = |a: [f32; 3], b: [f32; 3]| (0..3).all(|k| (a[k] - b[k]).abs() < 1.);
    let [dim, bright] = [0.02, 2.].map(|x| taken([x; 3], Tone::Photograph, true));
    assert!(alike(dim, bright), "{dim:?} and {bright:?}");
    assert!(bright[1] > 90. && bright[1] < 160., "{bright:?}");
    // Whoever has the lens left as it is sees nothing by the one, and by the other nothing but white.
    let [dark, burnt] = [0.02, 20.].map(|x| taken([x; 3], Tone::Linear, true));
    assert!(dark[1] < 30. && burnt[1] > 254., "{dark:?} and {burnt:?}");
    let fire = [2.11, 0.76, 0.125];
    let (photograph, film) = (
        taken(fire, Tone::Photograph, true),
        taken(fire, Tone::Agx, true),
    );
    let warm = |c: [f32; 3]| c[0] / c[2];
    assert!(
        warm(photograph) > 1.15 && warm(photograph) < 0.8 * warm(film),
        "{photograph:?} and {film:?}"
    );
    // Where it goes on it gets used to another light by and by; and where another curve was asked for in between it begins anew.
    taken([200.; 3], Tone::Photograph, true);
    let dazzled = taken(fire, Tone::Photograph, false);
    assert!(dazzled[1] < 0.5 * photograph[1], "{dazzled:?}");
    taken([200.; 3], Tone::Photograph, true);
    taken([200.; 3], Tone::Agx, false);
    let again = taken(fire, Tone::Photograph, false);
    assert!(alike(again, photograph), "{again:?} and {photograph:?}");

    let two = [square(4., [0.; 3], true), square(0.08, [0., 0., 0.1], true)];
    let Some(mut own) = Lit::new(&two, [0., 0., 1.], [0., 0., 3.], [0.; 3]) else {
        return;
    };
    let mut fades = |burns: f32| {
        let stage = &mut own.stage;
        let lamp = Matter {
            emissive: [burns; 3],
            ..Matter::default()
        };
        (stage.drawing).make(&stage.device, &stage.queue, &[Matter::default(), lamp]);
        let view = View {
            show: 0,
            bounced: false,
            cut: true,
            environment: Environment::default(),
            ..own.view
        };
        let seen = stage.whole(view).colour;
        let around = |off: usize| {
            (0..32)
                .map(|i| f32::from(seen[1280 * (344 + i) + 640 + off][1]))
                .sum::<f32>()
                / 32.
        };
        [around(40) - around(80), around(80) - around(160)]
    };
    let (still, burning) = (fades(0.), fades(400.));
    assert!(still.iter().all(|x| x.abs() < 4.), "{still:?}");
    assert!(burning.iter().all(|x| *x > 8.), "{burning:?}");
}

/// A polished floor with things on it, one of which hangs above all that the eye sees.
fn polished() -> Vec<Part> {
    vec![
        stood([0., -0.1, 0.], [8., 0.1, 8.], 0., [0.8, 0.8, 0.8]),
        stood([-1.3, 0.5, -1.2], [0.5, 0.5, 0.5], 0.4, [0.7, 0.06, 0.05]),
        stood([1., 4., -3.], [0.8, 0.8, 0.1], 0., [0.08, 0.6, 0.12]),
        stood([1.6, 0.9, -1.8], [0.15, 0.9, 0.15], 0., [0.8, 0.6, 0.1]),
        stood([-3.5, 1.2, -3.5], [2., 1.2, 0.1], 0.5, [0.1, 0.2, 0.7]),
    ]
}

#[test]
fn a_polished_floor_shows_what_stands_around_it() {
    const SIZE: [u32; 2] = [960, 540];
    // Those of the part that hangs above.
    const ABOVE: usize = 2;
    let parts = polished();
    let files: Vec<Vec<u32>> = parts.iter().map(|part| cooked_on(&part.0, 0.002)).collect();
    let files: Vec<&[u32]> = files.iter().map(Vec::as_slice).collect();
    let rooms = Rooms {
        near: 1 << 12,
        ..Rooms::default()
    };
    let (eye, at) = ([0., 1.6, 4.], [0., 0.2, -1.]);
    let mut world = World::new(&parts);
    let mut drawn = Vec::new();
    let mut view = None;
    // Without them; with them, from where the eye looks; and with them, after it has turned its head to there, two degrees in each frame.
    for (reflections, turned) in [(false, 0), (true, 0), (true, 24)] {
        let Some(mut stage) = Stage::new(&files, SIZE, rooms) else {
            return;
        };
        let matters: Vec<Matter> = (parts.iter().enumerate())
            .map(|(k, part)| Matter {
                base_color: part.3,
                roughness: if k == 0 { 0. } else { 0.9 },
                metallic: if k == 0 { 1. } else { 0. },
                ..Matter::default()
            })
            .collect();
        stage.drawing.make(&stage.device, &stage.queue, &matters);
        let things: Vec<Thing> = (world.rows.iter().enumerate())
            .map(|(k, rows)| Thing {
                surface: k as u32,
                rows: *rows,
                before: None,
                scale: 1.,
                matter: k as u32,
                bones: None,
            })
            .collect();
        stage.drawing.stand(&stage.device, &stage.queue, &things);
        let looking = |stage: &Stage, frames_to_go: i32| {
            let (sin, cos) = (2. * frames_to_go as f32).to_radians().sin_cos();
            let ahead = [0, 1, 2].map(|k| at[k] - eye[k]);
            let at = [
                eye[0] + cos * ahead[0] + sin * ahead[2],
                at[1],
                eye[2] - sin * ahead[0] + cos * ahead[2],
            ];
            View {
                bounced: true,
                reflections,
                shadow: true,
                steady: true,
                ..stage.view(eye, at)
            }
        };
        // The light that goes on is found before the head is turned.
        for _ in 0..40 {
            stage.whole(looking(&stage, turned));
        }
        for frames_to_go in (1..=turned).rev() {
            stage.whole(looking(&stage, frames_to_go));
        }
        let own = looking(&stage, 0);
        let mut last = stage.whole(own);
        if turned == 0 {
            for _ in 0..23 {
                last = stage.whole(own);
            }
        }
        drawn.push(last);
        view = Some(own);
    }
    let view = view.expect("a view");
    world.lit_by(&view);
    // What each tried pixel of the floor should show: what a ray meets that leaves it as a mirror would send the eye, lit as the reference
    // of the light that goes on lights it, or what is beyond all things.
    let mut dice = Dice(7);
    let [mut all, mut above, mut turned] = [(0, 0., 0, 0.); 3];
    let wide = SIZE[0] as usize;
    for y in (2..SIZE[1] as usize).step_by(5) {
        for x in (2..wide).step_by(5) {
            let pixel = y * wide + x;
            if drawn[1].who[pixel].is_none_or(|who| who[0] != 0) {
                continue;
            }
            let to = place_of(&view, SIZE, pixel, view.near);
            let way = unit([0, 1, 2].map(|k| to[k] - eye[k]));
            let Some((far, across, _)) = world.ways.first(eye, way, 0.) else {
                continue;
            };
            let back = [0, 1, 2].map(|k| way[k] - 2. * dot(way, across) * across[k]);
            // Where it would send the eye into the sun, the sun itself is what is seen.
            if dot(back, world.sun) > 0.99 {
                continue;
            }
            let from = [0, 1, 2].map(|k| eye[k] + far * way[k] + 1e-3 * across[k]);
            let met = world.ways.first(from, back, 0.);
            let light = match met {
                None => world.beyond(back),
                Some((far, face, which)) => {
                    let place = [0, 1, 2].map(|k| from[k] + far * back[k]);
                    let straight = world.straight(place, face);
                    let (around, _) = world.around(place, face, 256, &mut dice);
                    [0, 1, 2].map(|k| {
                        world.colours[which][k] * (straight[k] + around[k]) / std::f32::consts::PI
                    })
                }
            };
            // What a metal sends back of it, by how flat it is looked at.
            let grazing = (1. + dot(way, across)).max(0.).powi(5);
            let expected = [0, 1, 2].map(|k| {
                let colour = parts[0].3[k];
                shown((light[k] * (colour + (1. - colour) * grazing)).min(1.))
            });
            let worst = |own: &Drawn| {
                (0..3)
                    .map(|k| (f32::from(own.colour[pixel][k]) - expected[k]).abs())
                    .fold(0., f32::max)
            };
            let [without, with, after] = [worst(&drawn[0]), worst(&drawn[1]), worst(&drawn[2])];
            let hangs =
                met.is_some_and(|(_, _, which)| (12 * ABOVE..12 * (ABOVE + 1)).contains(&which));
            for (sum, counts, with) in [
                (&mut all, true, with),
                (&mut above, hangs, with),
                (&mut turned, true, after),
            ] {
                if counts {
                    sum.0 += 1;
                    sum.1 += with;
                    sum.2 += usize::from(with <= 24.);
                    sum.3 += without;
                }
            }
        }
    }
    for (name, (many, sum, close, without)) in [
        ("floor", all),
        ("what hangs above", above),
        ("floor, once the head has turned", turned),
    ] {
        let many_ = many as f32;
        println!(
            "{name}: {many} pixels, {:.1} of 255 off on the average, {:.1} % within 24; without reflections {:.1}",
            sum / many_,
            100. * close as f32 / many_,
            without / many_
        );
        assert!(
            many > 100,
            "{name}: {many} pixels are too few to say anything"
        );
        assert!(sum / many_ <= 8., "{name}: {} of 255 off", sum / many_);
        assert!(
            close * 100 >= many * 95,
            "{name}: {close} of {many} are close"
        );
        assert!(
            without > 2. * sum,
            "{name}: reflections make little difference"
        );
    }
}

/// Polished things that meet, between walls of plain colours, so that each face sends the eye to something else: a floor and a block
/// that stands on it, turned; two blocks side by side whose fronts are turned eight degrees from one another, so little that one could
/// take them for one, and that send the eye to stripes of colours that have nothing of one another; a post whose sides are one pixel thin, turned so
/// that the eye sees two of them, each of which sends it to a mat of another colour; a ball, that is turned a little otherwise at each
/// pixel and has no line anywhere; and, last, a ball of flat faces that are two pixels wide, each a mirror of its own and most of them
/// with none of the ways that are followed.
fn creased() -> Vec<Part> {
    // (Where the two fronts meet, and how far the middles of the blocks are from there, as they are turned.)
    let (fold, (s, c)) = ([-2.3, 0.3], 4f32.to_radians().sin_cos());
    let (aside, back) = (0.5 * c - 0.5 * s, 0.5 * s + 0.5 * c);
    let mut all = vec![
        stood([0., -0.1, 0.], [8., 0.1, 8.], 0., [0.8, 0.8, 0.8]),
        stood([0.1, 0.6, -0.8], [0.8, 0.6, 0.8], 0.5, [0.8, 0.8, 0.8]),
        stood(
            [fold[0] - aside, 1.2, fold[1] - back],
            [0.5, 1.2, 0.5],
            -4f32.to_radians(),
            [0.8, 0.8, 0.8],
        ),
        stood(
            [fold[0] + aside, 1.2, fold[1] - back],
            [0.5, 1.2, 0.5],
            4f32.to_radians(),
            [0.8, 0.8, 0.8],
        ),
        stood(
            [-0.8, 0.5, 2.3],
            [0.002, 0.5, 0.002],
            -0.3456,
            [0.8, 0.8, 0.8],
        ),
        stood([-4., 1.5, -1.], [0.1, 1.5, 4.], 0., [0.7, 0.06, 0.05]),
        stood([4., 1.5, -1.], [0.1, 1.5, 4.], 0., [0.05, 0.12, 0.7]),
        stood([0., 1.5, -5.], [4., 1.5, 0.1], 0., [0.8, 0.6, 0.1]),
        stood([-1.5, 5., -1.], [1.2, 0.1, 1.2], 0., [0.08, 0.6, 0.12]),
    ];
    // The stripes, where the two fronts send the eye: a few of them apart, as they are turned.
    let stripes = [
        [0.6, 0.05, 0.6],
        [0.05, 0.6, 0.1],
        [0.8, 0.35, 0.03],
        [0.03, 0.4, 0.7],
    ];
    all.extend((0..14).map(|k| {
        stood(
            [-3.8, 1.5, 0.6 * k as f32],
            [0.05, 1.5, 0.3],
            0.,
            stripes[k % 4],
        )
    }));
    // The mats, that are not polished: where the two sides of the post that the eye sees send it from their lower half, and small
    // enough to show in nothing else that is measured here.
    all.push(stood(
        [-0.365, 0.005, 2.1],
        [0.415, 0.005, 0.25],
        0.,
        [0.75, 0.04, 0.5],
    ));
    all.push(stood(
        [-1.235, 0.005, 2.5],
        [0.415, 0.005, 0.25],
        0.,
        [0.03, 0.55, 0.6],
    ));
    // The balls: a box whose places are all brought as far from its middle, so that its triangles are all about as large. Each place of
    // the first is lit as what it is across there, not as its triangle is; each triangle of the second, as it is across itself.
    for (k, (middle, wide, many)) in BALLS.into_iter().enumerate() {
        let (mut places, mut triangles) = (Vec::new(), Vec::new());
        for axis in 0..3 {
            for side in [-1., 1.] {
                let from = places.len() as u32;
                for v in 0..=many {
                    for u in 0..=many {
                        let mut at = [0.; 3];
                        at[axis] = side;
                        at[(axis + 1) % 3] = side * (2. * u as f32 / many as f32 - 1.);
                        at[(axis + 2) % 3] = 2. * v as f32 / many as f32 - 1.;
                        places.push(unit(at));
                    }
                }
                for v in 0..many {
                    for u in 0..many {
                        let at = from + v * (many + 1) + u;
                        triangles.push([at, at + 1, at + many + 2]);
                        triangles.push([at, at + many + 2, at + many + 1]);
                    }
                }
            }
        }
        let normals = places.clone();
        let places: Vec<P> = places.iter().map(|p| p.map(|x| wide * x)).collect();
        let given = if k == 0 {
            (places, normals, triangles)
        } else {
            flat((places, triangles))
        };
        all.push(Part(given, middle, 0., [0.8, 0.8, 0.8]));
    }
    all
}
/// Where the balls of that scene are, how wide, and how many faces each has along a side of the box that it is made from: the round
/// one, then the one of small flat faces.
const BALLS: [(P, f32, u32); 2] = [([2., 0.6, 0.6], 0.6, 32), ([1.2, 0.4, 2.1], 0.4, 64)];

/// Where two polished faces meet, each shows what it sends the eye to, up to the line between them: nothing of what the other one shows
/// comes over it, whether they are turned a quarter of a turn from one another or eight degrees. They are as far from the eye there,
/// so how far a way began does not tell them apart. And a ball, that is turned otherwise at every pixel, shows what it should all over;
/// as does one of flat faces that are too small for each to have a way of its own. But a side of a post that is one pixel thin, and has
/// no way of its own, does not show what the side around the corner does.
#[test]
fn where_two_polished_faces_meet_each_shows_its_own() {
    const SIZE: [u32; 2] = [960, 540];
    // The first parts are polished, and the last two, the balls. The last of the first is the post.
    const POLISHED: usize = 5;
    const POST: usize = 4;
    // How far from a pixel, in pixels, another face counts as beside it: as far as what is told for two by two pixels reaches.
    const BESIDE: i32 = 2;
    let parts = creased();
    let round = parts.len() - 2;
    let polished = |part: usize| part < POLISHED || part >= round;
    // (All but the balls are blocks, of twelve triangles.)
    let part_of = |which: usize| {
        if which < 12 * round {
            which / 12
        } else {
            round + usize::from(which >= 12 * round + parts[round].0.2.len())
        }
    };
    // (The post is thinner than the grid that does for all else.)
    let files: Vec<Vec<u32>> = (parts.iter().enumerate())
        .map(|(k, part)| cooked_on(&part.0, if k == POST { 0.0005 } else { 0.002 }))
        .collect();
    let files: Vec<&[u32]> = files.iter().map(Vec::as_slice).collect();
    let rooms = Rooms {
        near: 1 << 12,
        ..Rooms::default()
    };
    let (eye, at) = ([0., 1.9, 4.], [0., 0.3, -1.]);
    // In a picture that is told from many frames, and in one that is told from each frame alone: there nothing mends, the frame after,
    // what a pixel was given of the face beside it. (Without reflections it is drawn once: that only says how much they change.)
    let mut without = None;
    for steady in [true, false] {
        let told_from = if steady {
            "from many frames"
        } else {
            "from one frame"
        };
        let mut world = World::new(&parts);
        let mut with = None;
        let mut view = None;
        for reflections in [false, true] {
            if !reflections && without.is_some() {
                continue;
            }
            let Some(mut stage) = Stage::new(&files, SIZE, rooms) else {
                return;
            };
            let matters: Vec<Matter> = (parts.iter().enumerate())
                .map(|(k, part)| Matter {
                    base_color: part.3,
                    roughness: if polished(k) { 0. } else { 0.9 },
                    metallic: if polished(k) { 1. } else { 0. },
                    ..Matter::default()
                })
                .collect();
            stage.drawing.make(&stage.device, &stage.queue, &matters);
            let things: Vec<Thing> = (world.rows.iter().enumerate())
                .map(|(k, rows)| Thing {
                    surface: k as u32,
                    rows: *rows,
                    before: None,
                    scale: 1.,
                    matter: k as u32,
                    bones: None,
                })
                .collect();
            stage.drawing.stand(&stage.device, &stage.queue, &things);
            let own = View {
                bounced: true,
                reflections,
                shadow: true,
                steady,
                ..stage.view(eye, at)
            };
            let mut last = stage.whole(own);
            for _ in 0..63 {
                last = stage.whole(own);
            }
            *if reflections { &mut with } else { &mut without } = Some(last);
            view = Some(own);
        }
        let drawn = [
            without.as_ref().expect("a picture"),
            with.as_ref().expect("a picture"),
        ];
        let view = view.expect("a view");
        world.lit_by(&view);
        if let Some(to) = std::env::var_os("KEEP_PICTURES") {
            for (k, own) in drawn.iter().enumerate() {
                let mut bytes = format!("P6 {} {} 255\n", SIZE[0], SIZE[1]).into_bytes();
                bytes.extend(own.colour.iter().flatten());
                std::fs::write(
                    std::path::Path::new(&to).join(format!("creased-{steady}-{k}.ppm")),
                    bytes,
                )
                .unwrap();
            }
        }
        let (wide, high) = (SIZE[0] as usize, SIZE[1] as usize);
        let axis = |k: usize| [0, 4, 8].map(|c| view.clip[c + k]);
        let (right, up, ahead) = (axis(0), axis(1), axis(3));
        let through = |pixel: usize, [x, y]: [f32; 2]| {
            let u = ((pixel % wide) as f32 + x) / wide as f32 * 2. - 1.;
            let v = 1. - ((pixel / wide) as f32 + y) / high as f32 * 2.;
            unit(
                [0, 1, 2]
                    .map(|k| right[k] * u / dot(right, right) + up[k] * v / dot(up, up) + ahead[k]),
            )
        };
        // What the eye meets along a way: how far, across what, and which part. The round ball is met as the ball that it is, and is
        // across there as a ball is, not as the triangles are that it is drawn with; the other one, as its triangles are.
        let seen = |way: P| -> Option<(f32, P, usize)> {
            let (far, across, which) = world.ways.first(eye, way, 0.)?;
            if part_of(which) != round {
                return Some((far, across, part_of(which)));
            }
            let (middle, wide, _) = BALLS[0];
            let from = [0, 1, 2].map(|k| eye[k] - middle[k]);
            let (half, rest) = (dot(from, way), dot(from, from) - wide * wide);
            let far = -half - (half * half - rest).max(0.).sqrt();
            Some((far, unit([0, 1, 2].map(|k| from[k] + far * way[k])), round))
        };
        let met: Vec<Option<(f32, P, usize)>> = (0..wide * high)
            .map(|pixel| seen(through(pixel, [0.5; 2])))
            .collect();
        // A pixel of a polished face that has, beside it and as far from the eye, a polished face that is turned otherwise, and by how
        // much (as the cosine says); or one that has nothing but its own face around it; or one of a ball, with that ball all around it
        // and not seen too much from the side.
        #[derive(Clone, Copy, PartialEq)]
        enum Where {
            Inside,
            Line(usize, f32),
            Ball,
            Faces,
            Thin,
        }
        let beside = |pixel: usize| -> Option<Where> {
            let (far, across, part) = met[pixel]?;
            if !polished(part) || drawn[1].who[pixel].is_none_or(|who| who[0] as usize != part) {
                return None;
            }
            // (Not a pixel whose middle is on the line itself, within a tenth of a pixel: which of the two faces is drawn there is for
            // whoever draws it to say.)
            if part == POST {
                return Some(Where::Thin);
            }
            if part < round {
                for at in [[0.4, 0.4], [0.6, 0.4], [0.4, 0.6], [0.6, 0.6]] {
                    let (_, across_, part_) = seen(through(pixel, at))?;
                    if part_ != part || dot(across, across_) < 0.9999 {
                        return None;
                    }
                }
            }
            let (x, y) = ((pixel % wide) as i32, (pixel / wide) as i32);
            let (mut other, mut alone) = (None::<(i32, usize, f32)>, true);
            for dy in -BESIDE..=BESIDE {
                for dx in -BESIDE..=BESIDE {
                    let (u, v) = (x + dx, y + dy);
                    if u < 0 || v < 0 || u >= wide as i32 || v >= high as i32 {
                        return None;
                    }
                    let there = v as usize * wide + u as usize;
                    let Some((far_, across_, part_)) = met[there] else {
                        alone = false;
                        continue;
                    };
                    if part >= round {
                        alone &= part_ == part;
                        continue;
                    }
                    let level = (far_ - far).abs() < 0.05 * far;
                    let same = dot(across, across_) > 0.9999;
                    if polished(part_)
                        && part_ < round
                        && level
                        && dot(across, across_) < 0.999
                        && other.is_none_or(|(d, ..)| dx * dx + dy * dy < d)
                    {
                        other = Some((dx * dx + dy * dy, there, dot(across, across_)));
                    }
                    alone &= polished(part_) && level && same;
                }
            }
            match (other, alone) {
                (Some((_, there, turned)), _) => Some(Where::Line(there, turned)),
                (None, true) if part >= round => (dot(across, through(pixel, [0.5; 2])) < -0.5)
                    .then_some(if part == round {
                        Where::Ball
                    } else {
                        Where::Faces
                    }),
                (None, true) => Some(Where::Inside),
                (None, false) => None,
            }
        };
        // Through which place of each pixel the eye looks, frame after frame, in a picture that is told from many of them: the sixteen that
        // the drawing goes around. A pixel at a line between two faces is of both, by as much as each has of it. In a picture that is
        // told from one frame, through its middle.
        let within: Vec<[f32; 2]> = (1..=if steady { 16 } else { 1 })
            .map(|place| {
                if !steady {
                    return [0.5; 2];
                }
                let part = |base: u32| {
                    let (mut left, mut share, mut sum) = (place, 1., 0.);
                    while left > 0 {
                        share /= base as f32;
                        sum += share * (left % base) as f32;
                        left /= base;
                    }
                    sum
                };
                [1. - part(2), 1. - part(3)]
            })
            .collect();
        // What the eye should be shown along a way, as light, before a screen is told of it: what a ray meets that leaves a polished face
        // as a mirror would send the eye, lit as the reference of the light that goes on lights it, or what is beyond all things. Not said
        // where that is the sun, or another polished face, or where the way meets nothing polished.
        let mut dice = Dice(11);
        let mut along = |way: P, many: usize| -> Option<[f32; 3]> {
            let (far, across, part) = seen(way)?;
            if !polished(part) {
                return None;
            }
            let back = [0, 1, 2].map(|k| way[k] - 2. * dot(way, across) * across[k]);
            // (Around where the sun shows in a ball, a glare is drawn that is not what this is about: it is there without reflections.)
            if dot(back, world.sun) > if part >= round { 0.6 } else { 0.99 } {
                return None;
            }
            let from = [0, 1, 2].map(|k| eye[k] + far * way[k] + 1e-3 * across[k]);
            let light = match world.ways.first(from, back, 0.) {
                None => world.beyond(back),
                Some((_, _, which)) if polished(part_of(which)) => return None,
                Some((far, face, which)) => {
                    let place = [0, 1, 2].map(|k| from[k] + far * back[k]);
                    let straight = world.straight(place, face);
                    let (around, _) = world.around(place, face, many, &mut dice);
                    [0, 1, 2].map(|k| {
                        world.colours[which][k] * (straight[k] + around[k]) / std::f32::consts::PI
                    })
                }
            };
            let grazing = (1. + dot(way, across)).max(0.).powi(5);
            Some([0, 1, 2].map(|k| {
                let colour = parts[0].3[k];
                (light[k] * (colour + (1. - colour) * grazing)).min(1.)
            }))
        };
        // Which part a polished face sends the eye to, along a way: none if to nothing.
        let sent_to = |way: P| -> Option<Option<usize>> {
            let (far, across, _) = seen(way)?;
            let back = [0, 1, 2].map(|k| way[k] - 2. * dot(way, across) * across[k]);
            let from = [0, 1, 2].map(|k| eye[k] + far * way[k] + 1e-3 * across[k]);
            Some(
                world
                    .ways
                    .first(from, back, 0.)
                    .map(|(_, _, which)| part_of(which)),
            )
        };
        let off = |own: &Drawn, pixel: usize, light: [f32; 3]| {
            (0..3)
                .map(|k| (f32::from(own.colour[pixel][k]) - shown(light[k])).abs())
                .fold(0., f32::max)
        };
        // Inside a face; at a line between two that are turned far from one another; at one between two that are turned little; on the
        // ball; on the one of small faces. (How many, how far off in all, how many close, how far off without reflections.)
        let names = [
            "inside a face",
            "at a line",
            "at a line of eight degrees",
            "on the ball",
            "on the ball of small faces",
        ];
        let mut sums = [(0usize, 0f32, 0usize, 0f32); 5];
        // Of the light of the face beside it, how much more a pixel at a line shows than the share of it that this face has, as light and
        // not as a screen is told of it: where the two lights differ enough to tell. (All of it, the most, in how many more than a
        // quarter, in how many.)
        let mut leaks = [(0f32, 0f32, 0usize, 0usize); 2];
        // Of the pixels of the post: how many show what the side around the corner sends the eye to and not what their own does, how
        // many what their own does, and how many there are. (Where a picture is told from one frame: in one that is told from many, a
        // pixel of the post is of what is behind it too.)
        let mut thin = (0usize, 0usize, 0usize);
        let mut marks: Vec<[u8; 3]> = drawn[1]
            .colour
            .iter()
            .map(|c| [c[0] / 3, c[1] / 3, c[2] / 3])
            .collect();
        for pixel in 0..wide * high {
            let Some(place) = beside(pixel) else { continue };
            let (x, y) = (pixel % wide, pixel / wide);
            if place == Where::Thin {
                let (Some((_, across, _)), false) = (met[pixel], steady) else {
                    continue;
                };
                let around = (pixel.saturating_sub(3)..pixel + 4).find(|there| {
                    met[*there].is_some_and(|(_, across_, part_)| {
                        part_ == POST && dot(across, across_).abs() < 0.5
                    })
                });
                let own = along(through(pixel, [0.5; 2]), 32);
                let theirs = around.and_then(|there| along(through(there, [0.5; 2]), 32));
                if let (Some(own), Some(theirs)) = (own, theirs) {
                    let (as_own, as_theirs) =
                        (off(drawn[1], pixel, own), off(drawn[1], pixel, theirs));
                    thin.0 += usize::from(as_theirs <= 24. && as_own > 24.);
                    thin.1 += usize::from(as_own <= 24.);
                    thin.2 += 1;
                    marks[pixel] = if as_theirs <= 24. && as_own > 24. {
                        [255, 255, 0]
                    } else {
                        [0, 160, 0]
                    };
                }
                continue;
            }
            let on_a_ball = matches!(place, Where::Ball | Where::Faces);
            let apart = if on_a_ball { 2 } else { 5 };
            if !matches!(place, Where::Line(..)) && (x % apart != 0 || y % apart != 0) {
                continue;
            }
            // (Of a ball, where it sends the eye to one thing, from two pixels around as from there: a line in what it shows is told
            // for two by two pixels, and is off by as much.)
            if on_a_ball
                && [[-2, 0], [2, 0], [0, -2], [0, 2]].iter().any(|[dx, dy]| {
                    let beside = (y as i32 + dy) as usize * wide + (x as i32 + dx) as usize;
                    sent_to(through(beside, [0.5; 2])) != sent_to(through(pixel, [0.5; 2]))
                })
            {
                continue;
            }
            // All that the pixel is of, and what its middle alone is of.
            let mut whole = Some([0.; 3]);
            for at in &within {
                whole = whole
                    .zip(along(through(pixel, *at), 32))
                    .map(|(sum, own)| [0, 1, 2].map(|k| sum[k] + own[k] / within.len() as f32));
            }
            let Some(light) = whole else { continue };
            let kind = match place {
                Where::Inside => 0,
                Where::Line(_, turned) if turned < 0.9 => 1,
                Where::Line(..) => 2,
                Where::Ball => 3,
                Where::Faces => 4,
                Where::Thin => continue,
            };
            let with = off(drawn[1], pixel, light);
            sums[kind].0 += 1;
            sums[kind].1 += with;
            sums[kind].2 += usize::from(with <= 24.);
            sums[kind].3 += off(drawn[0], pixel, light);
            marks[pixel] = if with > 24. {
                [255, 0, 255]
            } else {
                [0, 160, 0]
            };
            let Where::Line(there, _) = place else {
                continue;
            };
            let (Some(own), Some(theirs)) = (
                along(through(pixel, [0.5; 2]), 256),
                along(through(there, [0.5; 2]), 256),
            ) else {
                continue;
            };
            let apart = [0, 1, 2].map(|k| theirs[k] - own[k]);
            if dot(apart, apart).sqrt() < 0.1 {
                continue;
            }
            let shows = [0, 1, 2].map(|k| linear(drawn[1].colour[pixel][k]) - light[k]);
            let leak = dot(shows, apart) / dot(apart, apart);
            let sum = &mut leaks[kind - 1];
            sum.0 += leak;
            sum.1 = sum.1.max(leak);
            sum.2 += usize::from(leak > 0.25);
            sum.3 += 1;
            if leak > 0.25 {
                marks[pixel] = [0, 255, 255];
            }
        }
        if let Some(to) = std::env::var_os("KEEP_PICTURES") {
            let mut bytes = format!("P6 {} {} 255\n", SIZE[0], SIZE[1]).into_bytes();
            bytes.extend(marks.iter().flatten());
            std::fs::write(
                std::path::Path::new(&to).join(format!("creased-{steady}-marks.ppm")),
                bytes,
            )
            .unwrap();
        }
        for (name, (many, sum, close, without)) in names.iter().zip(sums) {
            let many_ = many as f32;
            println!(
                "{told_from}, {name}: {many} pixels, {:.1} of 255 off on the average, {:.1} % within 24; without reflections {:.1}",
                sum / many_,
                100. * close as f32 / many_,
                without / many_
            );
        }
        for (name, (sum, most, over, told)) in names[1..3].iter().zip(leaks) {
            println!(
                "{told_from}, {name}, of the light of the other face: {:.3} too much on the average, {most:.2} at most, more than a quarter in {over} of {told} pixels",
                sum / told as f32
            );
        }
        for (name, (many, sum, close, without)) in names.iter().zip(sums) {
            let (many_, name) = (many as f32, format!("{told_from}, {name}"));
            assert!(
                many > 300,
                "{name}: {many} pixels are too few to say anything"
            );
            assert!(sum / many_ <= 8., "{name}: {} of 255 off", sum / many_);
            assert!(
                close * 100 >= many * 95,
                "{name}: {close} of {many} are close"
            );
            assert!(
                without > 2. * sum,
                "{name}: reflections make little difference"
            );
        }
        for (name, (sum, _, over, told)) in names[1..3].iter().zip(leaks) {
            let name = format!("{told_from}, {name}");
            assert!(
                told > 300,
                "{name}: {told} pixels are too few to say anything"
            );
            assert!(
                sum / told as f32 <= 0.05,
                "{name}: {} of the other face",
                sum / told as f32
            );
            assert!(
                over * 50 <= told,
                "{name}: {over} of {told} pixels show the other face"
            );
        }
        if !steady {
            let (other, own, many) = thin;
            println!(
                "{told_from}, on a post one pixel thin: {other} of {many} pixels show what the side around the corner does, {own} what their own does"
            );
            assert!(
                many > 60,
                "{told_from}, on the post: {many} pixels are too few to say anything"
            );
            assert!(
                own * 10 >= many,
                "{told_from}, on the post: {own} of {many} pixels show what their side does"
            );
            assert!(
                other * 50 <= many,
                "{told_from}, on the post: {other} of {many} pixels show the side around the corner"
            );
        }
    }
}

const GI_STATIC_TILES: usize = 65_536;
const GI_STATIC_LEDGER: usize = 7_211_028;
const GI_STATIC_SLOT: usize = 8_259_604;
const GI_STATIC_ID: usize = 10_356_756;
const GI_STATIC_END: usize = 10_618_900;
const GI_STATIC_SIDE: u32 = 32;

#[derive(Clone, Debug)]
struct StaticGiTile {
    n: u32,
    m: u32,
    state: u32,
    seq: u32,
    step: u32,
    direct: [f32; 3],
    indirect: [f32; 3],
}
fn static_gi_geometry(cavity: bool) -> Given {
    if !cavity {
        return flat(block([0., -0.1, 0.], [20., 0.1, 20.]));
    }
    // Six outward-facing solid wall slabs. Inner surfaces face the air cavity.
    // The overlap is outside the inner [-2,2]^3 cavity, not an open seam.
    let mut given = (Vec::new(), Vec::new(), Vec::new());
    for axis in 0..3 {
        for side in [-1., 1.] {
            let mut middle = [0.; 3];
            middle[axis] = side * 2.1;
            let mut half = [2.2; 3];
            half[axis] = 0.1;
            let (p, n, t) = flat(block(middle, half));
            let base = given.0.len() as u32;
            given.0.extend(p);
            given.1.extend(n);
            given.2.extend(t.into_iter().map(|t| t.map(|x| x + base)));
        }
    }
    given
}
fn static_gi_receipt(file: &[u32], matter: &Matter, view: &View, cavity: bool) -> [u32; 8] {
    // Exact fixture input bytes, not a random label. One identity-transformed
    // thing at material zero, no lamps/pictures/bones, fixed viewport.
    let mut hash = Sha256::new();
    hash.update(b"this-3d static GI v2 fixture\0");
    hash.update((file.len() as u64).to_le_bytes());
    for x in file {
        hash.update(x.to_le_bytes());
    }
    for v in [
        ONE.as_slice(),
        matter.base_color.as_slice(),
        &[matter.roughness, matter.metallic, matter.ior],
        matter.emissive.as_slice(),
        view.clip.as_slice(),
        view.eye.as_slice(),
        &[view.focal, view.near],
        view.sun.as_slice(),
        view.sunlight.as_slice(),
        view.above.as_slice(),
        view.below.as_slice(),
        view.behind.as_slice(),
    ] {
        for x in v {
            hash.update(x.to_bits().to_le_bytes());
        }
    }
    for x in [
        0u32,
        1f32.to_bits(),
        0,
        0,
        0,
        0,
        GI_STATIC_SIDE,
        GI_STATIC_SIDE,
        u32::from(view.fast),
        u32::from(view.fine),
        u32::from(view.shadow),
        u32::from(view.steady),
        u32::from(view.bounced),
        u32::from(view.reflections),
        u32::from(view.whole),
        u32::from(view.cut),
        view.show,
        0,
        0,
        0,
        1f32.to_bits(),
        u32::from(cavity),
    ] {
        hash.update(x.to_le_bytes());
    }
    let bytes = hash.finalize();
    std::array::from_fn(|i| u32::from_le_bytes(bytes[i * 4..i * 4 + 4].try_into().unwrap()))
}
fn static_gi_step(stage: &mut Stage, view: &View) {
    let target = stage.screen.create_view(&Default::default());
    let mut encoder = stage.device.create_command_encoder(&Default::default());
    stage.drawing.draw(
        &stage.device,
        &stage.queue,
        &mut encoder,
        view,
        &target,
        |_| None,
    );
    stage.queue.submit([encoder.finish()]);
}
fn static_gi_snapshot(
    stage: &Stage,
    scene: [u32; 8],
    selected: [u32; 2],
) -> (Vec<StaticGiTile>, native_static_gi_source::Snapshot) {
    let raw = read(
        &stage.device,
        &stage.queue,
        stage.drawing.buffer("glow").expect("glow"),
    );
    assert_eq!(raw.len(), GI_STATIC_END * 4);
    let word = |i: usize| u32::from_le_bytes(raw[i * 4..i * 4 + 4].try_into().unwrap());
    assert_eq!(
        (
            word(7_211_012),
            word(7_211_013),
            word(7_211_014),
            word(7_211_015)
        ),
        (0x444c4947, 2, 32, 65536)
    );
    let epoch = word(7_211_016);
    assert!(epoch > 0);
    for (i, x) in scene.into_iter().enumerate() {
        assert_eq!(word(7_211_020 + i), x);
    }
    let count = (GI_STATIC_SIDE * GI_STATIC_SIDE) as usize;
    let mut result = Vec::with_capacity(count);
    for tile in 0..count {
        let l = GI_STATIC_LEDGER + 16 * tile;
        let s = GI_STATIC_SLOT + 32 * tile;
        let (n, m, state) = (word(l + 3), word(l + 11), word(s + 3));
        assert_eq!(word(l + 15), 2, "visible fixed tile {tile} not admitted");
        assert_eq!(word(l + 7), epoch);
        assert!(n >= m && n - m <= 1, "tile {tile} n={n},m={m}");
        if state == 8 {
            // Failure-only diagnostic: retain all slot words before the strict gate.
            // A sky sentinel with a negative far is different from an invalid real hit.
            let slot: [u32; 32] = std::array::from_fn(|k| word(s + k));
            let ledger: [u32; 16] = std::array::from_fn(|k| word(l + k));
            let identity: [u32; 4] = std::array::from_fn(|k| word(GI_STATIC_ID + 4 * tile + k));
            eprintln!(
                "GI V2 fault tile={tile} code={} slot={slot:08x?} ledger={ledger:08x?} identity={identity:08x?} ray_state_x_as_f32={} ray_state_y_as_f32={} ray_state_z={:08x}",
                slot[31],
                f32::from_bits(slot[20]),
                f32::from_bits(slot[21]),
                slot[22],
            );
        }
        assert_ne!(state, 8, "tile {tile} fault code {}", word(s + 31));
        match state {
            0 => {
                assert_eq!(n, m);
                assert!((0..32).all(|k| word(s + k) == 0));
            }
            4..=6 => {
                assert_eq!(n, m);
                assert_eq!((word(s), word(s + 1), word(s + 2)), (epoch, n, tile as u32));
            }
            1 | 2 | 7 => {
                assert_eq!(n, m + 1);
                assert_eq!((word(s), word(s + 1), word(s + 2)), (epoch, m, tile as u32));
            }
            _ => panic!("tile {tile} unexpected state {state}"),
        }
        // No shadow pages can block either analytic fixture (no sun/lamps).
        assert!(
            !matches!(state, 6 | 7),
            "unexpected waiting shadow hit at tile {tile}"
        );
        let d = std::array::from_fn(|k| f32::from_bits(word(l + k)));
        let i = std::array::from_fn(|k| f32::from_bits(word(l + 8 + k)));
        assert!(d.into_iter().chain(i).all(|x| x.is_finite() && x >= 0.));
        result.push(StaticGiTile {
            n,
            m,
            state,
            seq: word(s + 1),
            step: word(s + 14),
            direct: d,
            indirect: i,
        });
    }
    // No dispatch beyond the actual 32x32 tiles, including unused identity tail.
    for tile in count..GI_STATIC_TILES {
        assert!((0..16).all(|k| word(GI_STATIC_LEDGER + 16 * tile + k) == 0));
        assert!((0..32).all(|k| word(GI_STATIC_SLOT + 32 * tile + k) == 0));
        assert!((0..4).all(|k| word(GI_STATIC_ID + 4 * tile + k) == 0));
    }
    // Same completed native readback as the ledger assertions above. No
    // additional draw or sample is generated to manufacture a source receipt.
    let view = read(
        &stage.device,
        &stage.queue,
        stage.drawing.buffer("view").expect("view"),
    );
    let seen = pixels(
        &stage.device,
        &stage.queue,
        stage.drawing.seen().expect("seen"),
    );
    let drawn = read(
        &stage.device,
        &stage.queue,
        stage.drawing.buffer("drawn").expect("drawn"),
    );
    let source =
        native_static_gi_source::capture(|i| Some(word(i)), &view, &seen, &drawn, scene, selected)
            .expect("actual fixed source receipt");
    (result, source)
}
fn static_gi_monotone(a: &[StaticGiTile], b: &[StaticGiTile]) {
    for (tile, (a, b)) in a.iter().zip(b).enumerate() {
        assert!(b.n >= a.n && b.m >= a.m, "tile {tile} lost counts");
        if a.state != 0 && b.state != 0 && a.seq == b.seq {
            assert!(b.step >= a.step, "tile {tile} lost continuation");
        }
    }
}
fn static_gi_fixture(cavity: bool) {
    let given = static_gi_geometry(cavity);
    let file = cooked_on(&given, 0.001);
    let rooms = Rooms {
        nodes: 2048,
        clusters: 4096,
        visible: 4096,
        triangles: 32768,
        pages: 256,
        moving: 32,
        casts: 4096,
        lamps: 32,
        borne: 0,
        near: 1024,
        leaves: 0,
    };
    let mut stage = Stage::new(&[&file], [GI_STATIC_SIDE; 2], rooms)
        .expect("actual GPU required by this explicit GI v2 witness");
    println!("GI V2 actual adapter: {:?}", stage.adapter_info);
    let thing = Thing {
        surface: 0,
        rows: ONE,
        before: None,
        scale: 1.,
        matter: 0,
        bones: None,
    };
    stage.drawing.stand(&stage.device, &stage.queue, &[thing]);
    let matter = Matter {
        base_color: [0.5; 3],
        emissive: if cavity { [0.125; 3] } else { [0.; 3] },
        ..Matter::default()
    };
    stage.drawing.make(&stage.device, &stage.queue, &[matter]);
    let mut view = if cavity {
        stage.view([0., 0., 0.], [0., 0., -1.])
    } else {
        stage.view([0., 2., 3.], [0., 0., 0.])
    };
    view.fast = false;
    view.whole = true;
    view.bounced = true;
    view.sunlight = [0.; 4];
    view.shadow = false; // no directional or shadow-casting light in either analytic fixture
    view.above = if cavity {
        [0.; 4]
    } else {
        [0.25, 0.25, 0.25, 0.]
    };
    view.below = view.above;
    view.behind = view.above;
    let receipt = static_gi_receipt(&file, &matter, &view, cavity);
    assert!(stage.drawing.drain_static_gi_v2().is_err());
    assert!(
        stage
            .drawing
            .enable_static_gi_v2(&stage.device, &stage.queue, &view, receipt)
            .is_err(),
        "cold scene admitted"
    );
    for _ in 0..40 {
        static_gi_step(&mut stage, &view);
    }
    let warm = stage.whole(view);
    assert!(
        warm.who.iter().all(Option::is_some),
        "fixture does not cover viewport"
    );
    stage
        .drawing
        .enable_static_gi_v2(&stage.device, &stage.queue, &view, receipt)
        .expect("warm exact static scene");
    assert!(
        stage
            .drawing
            .enable_static_gi_v2(&stage.device, &stage.queue, &view, receipt)
            .is_err(),
        "repeated enable admitted"
    );
    let changed = View {
        eye: [view.eye[0] + 0.01, view.eye[1], view.eye[2]],
        ..view
    };
    assert!(
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| static_gi_step(
            &mut stage, &changed
        )))
        .is_err(),
        "changed view admitted"
    );
    assert!(
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| stage.drawing.stand(
            &stage.device,
            &stage.queue,
            &[thing]
        )))
        .is_err(),
        "changed scene API admitted"
    );
    for _ in 0..24 {
        static_gi_step(&mut stage, &view);
    }
    // This pixel is deliberately not the screen centre. The reader verifies
    // that it really is a native V2 fixed sample, not a neighbouring pixel.
    let selected = [9, 11];
    let selected_tile = (selected[1] * GI_STATIC_SIDE + selected[0]) as usize;
    let (early, early_source) = static_gi_snapshot(&stage, receipt, selected);
    assert_eq!(
        (early_source.begun, early_source.finished),
        (early[selected_tile].n, early[selected_tile].m)
    );
    assert_eq!(
        native_static_gi_source::consume(
            &early_source.source,
            &early_source,
            early_source.begun.checked_add(1).unwrap()
        ),
        Ok(None)
    );
    for _ in 0..24 {
        static_gi_step(&mut stage, &view);
    }
    let (before, before_source) = static_gi_snapshot(&stage, receipt, selected);
    static_gi_monotone(&early, &before);
    if cavity {
        assert!(
            before.iter().any(|t| t.state != 0),
            "no real pending cavity paths observed"
        );
    }
    let target: Vec<u32> = before
        .iter()
        .map(|t| t.n + u32::from(matches!(t.state, 4..=6)))
        .collect();
    stage.drawing.drain_static_gi_v2().unwrap();
    let mut final_ = before.clone();
    let mut final_source = before_source;
    let mut drained = 0;
    for _ in 0..16 {
        if final_.iter().all(|t| t.state == 0) {
            break;
        }
        for _ in 0..8 {
            static_gi_step(&mut stage, &view);
            drained += 1;
        }
        let (next, next_source) = static_gi_snapshot(&stage, receipt, selected);
        static_gi_monotone(&final_, &next);
        final_ = next;
        final_source = next_source;
    }
    assert!(
        final_.iter().all(|t| t.state == 0),
        "pending paths not drained; no incomplete result accepted"
    );
    // Only the exact requested source and complete native ledger may qualify.
    let selected_count = target[selected_tile];
    let selected_receipt =
        native_static_gi_source::consume(&early_source.source, &final_source, selected_count)
            .expect("unchanged exact source/camera/scene")
            .expect("selected native path completely drained");
    let selected_ledger = &final_[selected_tile];
    assert_eq!(
        (final_source.begun, final_source.finished),
        (selected_count, selected_count)
    );
    assert_eq!(selected_receipt.samples, selected_count);
    assert_eq!(
        selected_receipt.direct.map(f32::to_bits),
        selected_ledger
            .direct
            .map(|x| (x / selected_count as f32).to_bits())
    );
    assert_eq!(
        selected_receipt.indirect.map(f32::to_bits),
        selected_ledger
            .indirect
            .map(|x| (x / selected_count as f32).to_bits())
    );
    println!(
        "GI V2 actual source {:?} completed {:?}",
        final_source.source, selected_receipt
    );
    let count: u64 = final_.iter().map(|t| t.n as u64).sum();
    assert!(count >= 4096);
    let (mut d, mut i) = ([0f64; 3], [0f64; 3]);
    let bare = if cavity {
        0.125f64 * std::f64::consts::PI
    } else {
        0.25
    };
    for (tile, t) in final_.iter().enumerate() {
        assert_eq!(
            (t.n, t.m),
            (target[tile], target[tile]),
            "tile {tile} admission after drain or lost sample"
        );
        assert!(t.n > 0);
        for k in 0..3 {
            assert!(
                (f64::from(t.direct[k]) / f64::from(t.n) - bare).abs() < 2e-5,
                "tile {tile} primary first hit differs"
            );
            d[k] += f64::from(t.direct[k]);
            i[k] += f64::from(t.indirect[k]);
        }
    }
    let mean: Vec<f64> = (0..3).map(|k| (d[k] + i[k]) / count as f64).collect();
    if cavity {
        // Geometric survival q=.5; each admitted secondary contributes rho*bare.
        let expected = bare / (1. - 0.5);
        let variance = (0.5 * bare).powi(2) * 0.5 / 0.5f64.powi(2);
        let bound = 6. * (variance / count as f64).sqrt() + 2e-5;
        assert!(
            mean.iter().all(|v| (v - expected).abs() <= bound),
            "cavity mean {mean:?}, expected {expected}, bound {bound}"
        );
    } else {
        assert_eq!(
            i, [0.; 3],
            "actual unoccluded plane has no indirect continuation"
        );
        assert!(mean.iter().all(|v| (v - 0.25).abs() < 2e-5));
    }
    println!(
        "GI V2 fixture cavity={cavity} receipt={receipt:?} samples={count} drained_frames={drained} mean={mean:?}"
    );
}

#[test]
#[ignore = "explicit real GPU static GI qualification, run with THIS_3D_GPU=1"]
fn gi_v2_static_analytic_plane() {
    static_gi_fixture(false);
}

#[test]
#[ignore = "explicit real GPU static GI qualification, run with THIS_3D_GPU=1"]
fn gi_v2_static_analytic_cavity() {
    static_gi_fixture(true);
}
