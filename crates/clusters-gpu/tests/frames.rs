//! What a graphics processor draws of surfaces that were cut into clusters, held to what does not cut them: everything drawn
//! without a short cut, and the tracer, that follows a ray through the middle of each pixel to the surface as it was given.
//!
//! Without a graphics processor nothing of this can be run; `THIS_3D_GPU=1` makes that a failure. A software one will do.
#[path = "../../clusters/tests/support/mod.rs"]
mod support;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use support::{Dice, P, stone};
use this_3d_clusters::{Options, Source, cook, gpu::MODULES};
use this_3d_clusters_gpu::{
    Cone, Drawing, Environment, Fog, Lamp, Matter, Rooms, Sky, Thing, Tone, View, pixels, read,
    wait,
};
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
            cut: false,
            show: 0,
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [2.2, 2.1, 1.9, 0.],
            above: [0.5, 0.6, 0.8, 0.],
            below: [0.3, 0.25, 0.2, 0.],
            behind: [0., 0., 0., 0.],
            environment: Environment::default(),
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
                let at = (who >> 7) as usize * 32;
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
    /// The thing, the cluster and the triangle that is seen at each pixel.
    who: Vec<Option<[u32; 3]>>,
    depth: Vec<f32>,
    colour: Vec<[u8; 3]>,
}

/// A surface as it is given: its places, how it is lit there, and its triangles.
type Given = (Vec<P>, Vec<P>, Vec<[u32; 3]>);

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
/// Lit as flat as it is: each triangle has corners of its own.
fn flat((p, t): (Vec<P>, Vec<[u32; 3]>)) -> Given {
    let (mut places, mut normals) = (Vec::new(), Vec::new());
    for corners in &t {
        let own = corners.map(|v| p[v as usize]);
        let [x, y] = [1, 2].map(|c: usize| [0, 1, 2].map(|k| own[c][k] - own[0][k]));
        places.extend(own);
        normals.extend([unit(cross(x, y)); 3]);
    }
    let faces = (0..t.len() as u32).map(|k| [3 * k, 3 * k + 1, 3 * k + 2]);
    (places, normals, faces.collect())
}
fn cooked(given: &Given) -> Vec<u32> {
    cooked_on(given, 0.)
}
/// On a grid of that step, or, if it is 0, on one that is as fine as its edges are long.
fn cooked_on((p, n, t): &Given, step: f32) -> Vec<u32> {
    let source = Source {
        positions: p,
        normals: n,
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
        };
        stage.drawing.stand(&stage.device, &stage.queue, &[thing]);
        let file = glb(given);
        let mut tracer = Renderer::default();
        let record = StaticAsset {
            id: "given",
            sha256: Sha256::digest(&file).into(),
            glb: &file,
        };
        tracer.set_assets(PreparedStaticAssets::new(&[record]).expect("an asset"));
        let mut own = Self {
            stage,
            tracer,
            matter: Matter::default(),
        };
        own.make(Matter {
            base_color: [0.62, 0.5, 0.38],
            roughness: 0.55,
            ..Matter::default()
        });
        Some(own)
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
        let scene = json!({
            "version": "2",
            "camera": {"kind": "perspective", "fov": FOV, "near": view.near, "far": 200, "position": eye, "target": at},
            "lights": [
                {"kind": "directional", "direction": view.sun[..3].iter().map(|x| -x).collect::<Vec<_>>(), "castsShadow": view.shadow,
                 "color": view.sunlight[..3].iter().map(|x| x / 4.).collect::<Vec<_>>(), "intensity": 4},
                {"kind": "hemisphere", "skyColor": view.above[..3], "groundColor": view.below[..3], "intensity": 1}],
            "materials": [{"id": "m", "baseColor": matter.base_color, "roughness": matter.roughness, "metallic": matter.metallic}],
            "nodes": [{"id": "a", "asset": "given", "material": "m", "castsShadow": true, "receivesShadow": true}]
        });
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
            let last = (0..8).map(|_| stage.draw(view).short).last();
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
}

/// A block, by its middle and half its size.
fn block(middle: P, half: P) -> (Vec<P>, Vec<[u32; 3]>) {
    let (mut p, mut t) = (Vec::new(), Vec::new());
    for axis in 0..3 {
        for side in [-1., 1.] {
            let from = p.len() as u32;
            let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
            for (a, b) in [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)] {
                let mut at = middle;
                at[axis] += side * half[axis];
                at[u] += side * a * half[u];
                at[v] += b * half[v];
                p.push(at);
            }
            t.push([from, from + 1, from + 2]);
            t.push([from, from + 2, from + 3]);
        }
    }
    (p, t)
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

#[test]
fn what_goes_by_leaves_nothing_behind() {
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
        };
        [
            thing(0, place(3., [0.; 3]), 3.),
            thing(1, place(0.4, [-1.4 + 0.08 * k, 0.9, 0.3]), 0.4),
        ]
    };
    let open = || {
        let mut stage = Stage::new(&files, size, Rooms::default())?;
        (stage.drawing).stand(&stage.device, &stage.queue, &things(0.));
        Some(stage)
    };
    let Some(stage) = open() else {
        return;
    };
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
    for speed in [0.005_f32, 0.02, 0.08] {
        let (mut other, mut third) = (open().expect("a stage"), open().expect("a stage"));
        let mut stage = open().expect("a stage");
        let mut frames = Vec::new();
        for k in 0..24 {
            for stage in [&mut stage, &mut other] {
                let things = things(k as f32 * speed / 0.08);
                (stage.drawing).stand(&stage.device, &stage.queue, &things);
            }
            frames.push([stage.whole(view), other.whole(bare)]);
        }
        // What it would be if it had long stood there.
        (third.drawing).stand(&third.device, &third.queue, &things(23. * speed / 0.08));
        let mut settled = third.whole(view);
        for _ in 0..40 {
            settled = third.whole(view);
        }
        let settled: Vec<_> = (settled.colour.iter())
            .map(|c| [0, 1, 2].map(|k| f32::from(c[k])))
            .collect();
        let [steady, once] = frames.last().expect("a frame");
        for back in [1, 4, 23] {
            // Where the stone or its shadow was so many frames ago, and is no more, or is now, and was not.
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
            assert!(after.0 < 12. && after.1 < 0.08, "{after:?}");
        }
        // And what goes by is seen better than by a single look.
        let itself = |at: usize| once.who[at].is_some_and(|[thing, ..]| thing == 1);
        let single = away(&once.colour, &settled, itself);
        let after = away(&steady.colour, &settled, itself);
        println!("{speed} a frame, itself: {single:?}, steady {after:?}");
        assert!(after.0 < single.0, "{single:?} {after:?}");
        assert!(after.1 < 0.4 * single.1, "{single:?} {after:?}");
    }
}

/// Whether a way is free, by a tree of boxes over triangles: a reference of its own, that has nothing of what it is held to.
struct Ways {
    /// With the place that each had in the list that was given.
    triangles: Vec<([P; 3], usize)>,
    /// The corners of a box, and what is in it: two boxes that follow, or, if the second is not nothing, so many triangles.
    boxes: Vec<(P, P, usize, usize)>,
}
impl Ways {
    fn new(p: &[P], t: &[[u32; 3]]) -> Self {
        let triangles = (t.iter().enumerate())
            .map(|(k, t)| (t.map(|v| p[v as usize]), k))
            .collect();
        let mut own = Self {
            triangles,
            boxes: vec![([0.; 3], [0.; 3], 0, 0)],
        };
        own.split(0, 0, t.len());
        own
    }
    fn split(&mut self, at: usize, from: usize, many: usize) {
        let own = &mut self.triangles[from..from + many];
        let all = || own.iter().flat_map(|t| t.0.iter());
        let low = [0, 1, 2].map(|k| all().map(|p| p[k]).fold(f32::MAX, f32::min));
        let high = [0, 1, 2].map(|k| all().map(|p| p[k]).fold(f32::MIN, f32::max));
        if many <= 4 {
            self.boxes[at] = (low, high, from, many);
            return;
        }
        let k = (0..3)
            .max_by(|a, b| (high[*a] - low[*a]).total_cmp(&(high[*b] - low[*b])))
            .unwrap_or(0);
        let middle = |(t, _): &([P; 3], usize)| t[0][k] + t[1][k] + t[2][k];
        own.select_nth_unstable_by(many / 2, |a, b| middle(a).total_cmp(&middle(b)));
        let next = self.boxes.len();
        self.boxes[at] = (low, high, next, 0);
        self.boxes.extend([([0.; 3], [0.; 3], 0, 0); 2]);
        self.split(next, from, many / 2);
        self.split(next + 1, from + many / 2, many - many / 2);
    }
    /// How far along a way, one long, something is met first, what that is across there, and which triangle it is; nothing within
    /// `slack` counts.
    fn first(&self, from: P, way: P, slack: f32) -> Option<(f32, P, usize)> {
        let mut best: Option<(f32, P, usize)> = None;
        let mut left = vec![0];
        while let Some(at) = left.pop() {
            let (low, high, first, many) = self.boxes[at];
            let (mut enter, mut leave) = (slack, best.map_or(f32::MAX, |b| b.0));
            for k in 0..3 {
                let (a, b) = ((low[k] - from[k]) / way[k], (high[k] - from[k]) / way[k]);
                enter = enter.max(a.min(b));
                leave = leave.min(a.max(b));
            }
            if enter > leave {
                continue;
            }
            if many == 0 {
                left.extend([first, first + 1]);
                continue;
            }
            for ([a, b, c], own) in &self.triangles[first..first + many] {
                let x = [0, 1, 2].map(|k| b[k] - a[k]);
                let y = [0, 1, 2].map(|k| c[k] - a[k]);
                let across = cross(way, y);
                let det = dot(x, across);
                let off = [0, 1, 2].map(|k| from[k] - a[k]);
                let u = dot(off, across) / det;
                let other = cross(off, x);
                let v = dot(way, other) / det;
                let far = dot(y, other) / det;
                if u >= 0.
                    && v >= 0.
                    && u + v <= 1.
                    && far > slack
                    && best.is_none_or(|b| far < b.0)
                {
                    best = Some((far, unit(cross(x, y)), *own));
                }
            }
        }
        best
    }
    /// From one place to another, but for `slack` at the beginning.
    fn free(&self, from: P, to: P, slack: f32) -> bool {
        let way = [0, 1, 2].map(|k| to[k] - from[k]);
        let begin = slack / dot(way, way).sqrt();
        let mut left = vec![0];
        while let Some(at) = left.pop() {
            let (low, high, first, many) = self.boxes[at];
            let (mut enter, mut leave) = (begin, 1_f32);
            for k in 0..3 {
                let (a, b) = ((low[k] - from[k]) / way[k], (high[k] - from[k]) / way[k]);
                enter = enter.max(a.min(b));
                leave = leave.min(a.max(b));
            }
            if enter > leave {
                continue;
            }
            if many == 0 {
                left.extend([first, first + 1]);
                continue;
            }
            for ([a, b, c], _) in &self.triangles[first..first + many] {
                let (x, y) = (
                    [0, 1, 2].map(|k| b[k] - a[k]),
                    [0, 1, 2].map(|k| c[k] - a[k]),
                );
                let across = cross(way, y);
                let det = dot(x, across);
                let off = [0, 1, 2].map(|k| from[k] - a[k]);
                let u = dot(off, across) / det;
                let other = cross(off, x);
                let v = dot(way, other) / det;
                let far = dot(y, other) / det;
                if u >= 0. && v >= 0. && u + v <= 1. && far > begin && far < 1. {
                    return false;
                }
            }
        }
        true
    }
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

/// One of the things that a world is made of: a surface, flat as each of its triangles is; where it stands; how far it is turned; and
/// its colour.
struct Part(Given, P, f32, P);
fn stood(middle: P, half: P, turn: f32, colour: P) -> Part {
    Part(flat(block([0.; 3], half)), middle, turn, colour)
}

/// A world of such parts and what lights it. The light that goes from one to another is worked out here along many ways, that go on
/// until chance ends them, and has nothing of what it is held to.
struct Lit {
    stage: Stage,
    ways: Ways,
    colours: Vec<P>,
    lamps: Vec<Lamp>,
    view: View,
}
/// What falls from all around on what a pixel shows: which one, by many ways from there, and how far off that may be.
type Asked = Vec<(usize, P, P)>;
const NONE: P = [0.; 3];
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
            shadow: true,
            show: 4,
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [6., 5.6, 5., 0.],
            ..stage.view(eye, at)
        };
        let mut own = Self {
            stage,
            ways: Ways::new(&[NONE; 3], &[[0, 1, 2]]),
            colours: Vec::new(),
            lamps: Vec::new(),
            view,
        };
        own.stand(parts);
        Some(own)
    }
    /// Where all parts are now.
    fn stand(&mut self, parts: &[Part]) {
        let (mut p, mut t, mut things) = (Vec::new(), Vec::new(), Vec::new());
        self.colours.clear();
        for (k, Part(shape, at, turn, colour)) in parts.iter().enumerate() {
            let (s, c) = turn.sin_cos();
            let rows = [c, 0., s, at[0], 0., 1., 0., at[1], -s, 0., c, at[2]];
            let from = p.len() as u32;
            p.extend(shape.0.iter().map(|p| {
                [0, 1, 2].map(|k| {
                    rows[4 * k] * p[0]
                        + rows[4 * k + 1] * p[1]
                        + rows[4 * k + 2] * p[2]
                        + rows[4 * k + 3]
                })
            }));
            t.extend(shape.2.iter().map(|t| t.map(|v| v + from)));
            self.colours.resize(t.len(), *colour);
            things.push(Thing {
                surface: k as u32,
                rows,
                before: None,
                scale: 1.,
                matter: k as u32,
            });
        }
        self.ways = Ways::new(&p, &t);
        (self.stage.drawing).stand(&self.stage.device, &self.stage.queue, &things);
    }
    fn shine(&mut self, lamps: Vec<Lamp>) {
        self.stage.drawing.shine(&self.stage.queue, &lamps);
        self.lamps = lamps;
    }

    /// The light that falls on a place from the sun and the lamps.
    fn straight(&self, place: P, across: P) -> P {
        let mut sum = NONE;
        let from = [0, 1, 2].map(|k| place[k] + 1e-3 * across[k]);
        let sun = [0, 1, 2].map(|k| self.view.sun[k]);
        let slant = dot(across, sun);
        if slant > 0.
            && self
                .ways
                .free(from, [0, 1, 2].map(|k| from[k] + 100. * sun[k]), 0.)
        {
            sum = [0, 1, 2].map(|k| self.view.sunlight[k] * slant);
        }
        for lamp in &self.lamps {
            let to = [0, 1, 2].map(|k| lamp.position[k] - from[k]);
            let d2 = dot(to, to);
            let slant = dot(across, to) / d2.sqrt();
            if slant > 0. && self.ways.free(from, lamp.position, 0.) {
                sum = [0, 1, 2]
                    .map(|k| sum[k] + lamp.color[k] * lamp.intensity * slant / d2.max(0.01));
            }
        }
        sum
    }
    fn beyond(&self, way: P) -> P {
        [0, 1, 2].map(|k| {
            let all = (self.view.above[k] + self.view.below[k]) / std::f32::consts::TAU;
            let more = (self.view.above[k] - self.view.below[k]) * 1.5 / std::f32::consts::TAU;
            (all + more * way[1]).max(0.)
        })
    }
    /// What one way brings that leaves a place by these two numbers: straight out is likelier, by as much as it counts for more.
    fn along(&self, mut place: P, mut across: P, first: [f32; 2], dice: &mut Dice) -> P {
        let (mut sum, mut left, mut chance) = (NONE, [1.; 3], first);
        for leg in 0.. {
            let side = unit(cross(
                across,
                if across[0].abs() < 0.5 {
                    [1., 0., 0.]
                } else {
                    [0., 1., 0.]
                },
            ));
            let other = cross(across, side);
            let (r, (s, c)) = (
                chance[0].sqrt(),
                (chance[1] * std::f32::consts::TAU).sin_cos(),
            );
            let up = (1. - chance[0]).max(0.).sqrt();
            let way = unit([0, 1, 2].map(|i| side[i] * r * c + other[i] * r * s + across[i] * up));
            let from = [0, 1, 2].map(|i| place[i] + 1e-3 * across[i]);
            let Some((far, face, which)) = self.ways.first(from, way, 0.) else {
                let light = self.beyond(way);
                return [0, 1, 2].map(|i| sum[i] + left[i] * light[i] * std::f32::consts::PI);
            };
            if dot(face, way) > 0. {
                return sum;
            }
            place = [0, 1, 2].map(|i| from[i] + far * way[i]);
            across = face;
            let light = self.straight(place, across);
            left = [0, 1, 2].map(|i| left[i] * self.colours[which][i]);
            sum = [0, 1, 2].map(|i| sum[i] + left[i] * light[i]);
            if leg > 2 {
                let on = left.iter().copied().fold(0., f32::max).min(0.95);
                if dice.between(0., 1.) >= on {
                    return sum;
                }
                left = left.map(|x| x / on);
            }
            chance = [dice.between(0., 1.), dice.between(0., 1.)];
        }
        sum
    }
    /// What falls on every `apart`-th pixel across and down.
    fn truth(&self, apart: usize, many: usize) -> Asked {
        // PROVISOIRE : gardé d'une fois à l'autre.
        let key = {
            let mut h = Sha256::new();
            for (t, k) in &self.ways.triangles {
                h.update(
                    t.iter()
                        .flatten()
                        .flat_map(|x| x.to_le_bytes())
                        .collect::<Vec<u8>>(),
                );
                h.update(k.to_le_bytes());
            }
            h.update(format!(
                "{:?}{:?}{:?}{:?}{:?}{:?}{:?}{apart} {many}",
                self.colours,
                self.lamps,
                self.view.eye,
                self.view.clip,
                self.view.sun,
                self.view.sunlight,
                self.view.above
            ));
            format!(
                "/tmp/best/truths/{:x}",
                h.finalize()[0..12]
                    .iter()
                    .fold(0u128, |a, b| a << 8 | u128::from(*b))
            )
        };
        if let Ok(told) = std::fs::read_to_string(&key) {
            return told
                .lines()
                .map(|l| {
                    let v: Vec<f32> = l.split(' ').map(|x| x.parse().expect("a number")).collect();
                    (v[0] as usize, [v[1], v[2], v[3]], [v[4], v[5], v[6]])
                })
                .collect();
        }
        let told = self.truth_(apart, many);
        let text: Vec<String> = told
            .iter()
            .map(|(at, l, o)| format!("{at} {} {} {} {} {} {}", l[0], l[1], l[2], o[0], o[1], o[2]))
            .collect();
        std::fs::create_dir_all("/tmp/best/truths").expect("a folder");
        std::fs::write(&key, text.join("\n")).expect("a file");
        told
    }
    fn truth_(&self, apart: usize, many: usize) -> Asked {
        let size = self.stage.size;
        let asked: Vec<usize> = (apart / 2..size[1] as usize)
            .step_by(apart)
            .flat_map(|y| {
                (apart / 2..size[0] as usize)
                    .step_by(apart)
                    .map(move |x| y * size[0] as usize + x)
            })
            .collect();
        let tell = |at: usize| {
            let mut dice = Dice(at as u64);
            let to = place_of(&self.view, size, at, self.view.near);
            let way = unit([0, 1, 2].map(|k| to[k] - self.view.eye[k]));
            let (far, across, _) = self.ways.first(self.view.eye, way, 0.)?;
            let place = [0, 1, 2].map(|k| self.view.eye[k] + far * way[k]);
            // Two halves by themselves: how far they are apart tells how well it is known.
            let [a, b] = [0, 1].map(|half| {
                let mut sum = NONE;
                for k in 0..many / 2 {
                    let first = [
                        (k as f32 + dice.between(0., 1.)) * 2. / many as f32,
                        (k as f32 * 0.618_034 + 0.5 * half as f32).fract(),
                    ];
                    let light = self.along(place, across, first, &mut dice);
                    sum = [0, 1, 2].map(|i| sum[i] + light[i] * 2. / many as f32);
                }
                sum
            });
            Some((
                at,
                [0, 1, 2].map(|k| (a[k] + b[k]) / 2.),
                [0, 1, 2].map(|k| (a[k] - b[k]).abs() / 2.),
            ))
        };
        std::thread::scope(|scope| {
            let threads: Vec<_> = (0..4)
                .map(|k| (asked.iter().copied().skip(k).step_by(4), &tell))
                .map(|(asked, tell)| {
                    scope.spawn(move || asked.filter_map(tell).collect::<Vec<_>>())
                })
                .collect();
            (threads.into_iter())
                .flat_map(|t| t.join().expect("a thread"))
                .collect()
        })
    }
    /// So many frames, and of the last one how much of that light is not as it should be; how much more of it there is than there should be;
    /// and how much of it is another than in the frame before.
    fn after(&mut self, frames: usize, truth: &Asked) -> [f32; 3] {
        let (mut last, mut now) = (Vec::new(), Vec::new());
        for k in 0..frames {
            self.stage.whole(self.view);
            if k + 2 < frames {
                continue;
            }
            let light = self.told("light");
            last = std::mem::replace(
                &mut now,
                (truth.iter())
                    .map(|(at, ..)| light[*at].map(|x| x * std::f32::consts::PI))
                    .collect::<Vec<P>>(),
            );
        }
        {
            // PROVISOIRE
            let (device, queue) = (&self.stage.device, &self.stage.queue);
            let glow = read(
                device,
                queue,
                self.stage.drawing.buffer("glow").expect("it"),
            );
            let word =
                |at: usize| u32::from_le_bytes(glow[4 * at..4 * at + 4].try_into().expect("four"));
            let number = |at: usize| f32::from_bits(word(at));
            // PROVISOIRE : ce qui n'est pas un nombre, ou est trop grand
            if std::env::var_os("ODD").is_some() {
                let half = |x: u32| {
                    let e = (x >> 10) & 31;
                    let m = (x & 1023) as f32 / 1024.;
                    if e == 31 { if m > 0. { f32::NAN } else { f32::INFINITY } } else if e == 0 { m * 2f32.powi(-14) } else { (1. + m) * 2f32.powi(e as i32 - 15) }
                };
                let two = |at: usize| [half(word(at) & 0xffff), half(word(at) >> 16)];
                let mut worst = [(0f32, 0usize); 6];
                let mut see = |k: usize, at: usize, x: f32| {
                    let x = if x.is_nan() { f32::INFINITY } else { x };
                    if x > worst[k].0 { worst[k] = (x, at); }
                };
                for at in (786_432..1_835_008).step_by(8) { for x in two(at + 4) { see(0, at, x); } }
                for t in 0..65536 { let at = 2_885_636 + 16 * t; for w in [12, 14] { for x in two(at + w) { see(1, at, x); } } see(1, at, two(at + 13)[1]); }
                for w in 0..16384 { let at = 3_934_212 + 8 * w; see(2, at, number(at + 7)); }
                for w in 0..65536 { let at = 4_065_284 + 12 * w; for k in 4..7 { see(3, at, number(at + k)); } for x in two(at + 8) { see(3, at, x); } }
                for at in 5_113_860..5_376_004 { for x in two(at) { see(4, at, x); } }
                let cells = read(device, queue, self.stage.drawing.buffer("cells").expect("it"));
                for c in 0..65536 { for k in 1..4 { let at = 4 * (11 * c + k); see(5, c, f32::from_bits(u32::from_le_bytes(cells[at..at + 4].try_into().expect("four")))); } }
                let mut shown = 0;
                for w in 0..16384 { for q in 0..4 { let at = 4_065_284 + 48 * w + 12 * q;
                    if shown < 6 && ((4..7).any(|k| !number(at + k).is_finite()) || two(at + 8).iter().chain(&two(at + 9)).any(|x| !x.is_finite())) { shown += 1;
                        let walk = 3_934_212 + 8 * w;
                        println!("      walker {w} stop {q}: place {:?} across {:08x} sum {:?} far {} sent {:?} {:?} words {:08x} {:08x}; walk {:?} {:08x} come {} mends {} way {:08x} worth {}",
                            [0, 1, 2].map(|k| number(at + k)), word(at + 3), [4, 5, 6].map(|k| number(at + k)), number(at + 7), two(at + 8), two(at + 9), word(at + 8), word(at + 9),
                            [0, 1, 2].map(|k| number(walk + k)), word(walk + 3), word(walk + 4), word(walk + 5), word(walk + 6), number(walk + 7)); } } }
                println!("    worst: past {:?}, kept {:?}, walk {:?}, stops {:?}, guide {:?}, cells {:?}", worst[0], worst[1], worst[2], worst[3], worst[4], worst[5]);
            }
            let mut many: Vec<f32> = [0, 1]
                .into_iter()
                .flat_map(|t| (0..57600).map(move |k| 786_432 + 8 * (65536 * t + k) + 7))
                .map(number)
                .filter(|x| *x >= 0.)
                .collect();
            many.sort_by(f32::total_cmp);
            let mut stir: Vec<f32> = (0..1035).map(|k| number(2_883_584 + k)).collect();
            stir.sort_by(f32::total_cmp);
            let at = |list: &[f32], p: f32| list[((list.len() - 1) as f32 * p) as usize];
            println!(
                "    many {:.0} {:.0} {:.0} {:.0}, changed {:.4} {:.4} {:.4} {:.4}, unrest {:.4}",
                at(&many, 0.05),
                at(&many, 0.5),
                at(&many, 0.95),
                at(&many, 1.),
                at(&stir, 0.5),
                at(&stir, 0.8),
                at(&stir, 0.95),
                at(&stir, 1.),
                number(2_885_632)
            );
        }
        let flat = |all: &[P]| all.iter().flatten().copied().collect::<Vec<f32>>();
        let (last, now) = (flat(&last), flat(&now));
        let truth: Vec<f32> = truth.iter().flat_map(|(_, light, _)| *light).collect();
        let all: f32 = truth.iter().sum();
        let apart =
            |a: &[f32], b: &[f32]| a.iter().zip(b).map(|(a, b)| (a - b).abs()).sum::<f32>() / all;
        [
            apart(&now, &truth),
            now.iter().sum::<f32>() / all - 1.,
            apart(&now, &last),
        ]
    }
    /// A picture of the last frame as the light that it is, pixel by pixel.
    fn told(&self, name: &str) -> Vec<P> {
        let from = self.stage.drawing.texture(name).expect("a picture");
        let half = |b: &[u8; 2]| {
            let x = u32::from(u16::from_le_bytes(*b));
            // Of a number in sixteen bits that is not below nothing.
            f32::from_bits(((x & 0x7fff) << 13) + if x & 0x7c00 == 0 { 0 } else { 112 << 23 })
        };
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
    fn picture(&mut self, name: &str) {
        for (show, name) in [(0, name.to_owned()), (4, format!("{name}-around"))] {
            let drawn = self.stage.draw(View { show, ..self.view });
            let mut file = Vec::from(
                format!("P6 {} {} 255\n", self.stage.size[0], self.stage.size[1]).as_bytes(),
            );
            file.extend(drawn.colour.iter().flatten());
            std::fs::write(format!("/tmp/best/{name}.ppm"), file).expect("a file");
        }
    }
}
/// How far what is held to be true may itself be off, as a share of it.
fn unsure(truth: &Asked) -> f32 {
    let all: f32 = truth.iter().flat_map(|(_, light, _)| light).sum();
    truth.iter().flat_map(|(.., off)| off).sum::<f32>() / all
}

const WHITE: P = [0.7, 0.68, 0.64];
/// A room that is open towards the eye, with a red wall and a green one, two blocks in it, and a gap in its ceiling for the sun.
fn room() -> Vec<Part> {
    vec![
        stood([0., -0.1, 0.], [2.2, 0.1, 2.2], 0., WHITE),
        stood([-1.2, 3.1, 0.], [1., 0.1, 2.2], 0., WHITE),
        stood([1.3, 3.1, 0.], [0.9, 0.1, 2.2], 0., WHITE),
        stood([0., 1.5, -2.1], [2.2, 1.7, 0.1], 0., WHITE),
        stood([-2.1, 1.5, 0.], [0.1, 1.7, 2.2], 0., [0.63, 0.06, 0.05]),
        stood([2.1, 1.5, 0.], [0.1, 1.7, 2.2], 0., [0.14, 0.45, 0.09]),
        stood([-0.7, 0.9, -0.7], [0.45, 0.9, 0.45], 0.3, WHITE),
        stood([0.8, 0.45, 0.6], [0.45, 0.45, 0.45], -0.3, WHITE),
    ]
}
/// A corridor that is closed at both ends, and beside it a room with the sun in it: there is a door between them, a little open.
fn corridor(open: f32) -> Vec<Part> {
    let wall = |low: P, high: P| {
        stood(
            [0, 1, 2].map(|k| (low[k] + high[k]) / 2.),
            [0, 1, 2].map(|k| (high[k] - low[k]) / 2.),
            0.,
            WHITE,
        )
    };
    let (s, c) = open.to_radians().sin_cos();
    let mut all = vec![
        wall([-0.9, 2.5, -0.1], [5., 2.6, 8.1]),
        wall([-0.9, 0., -0.1], [-0.8, 2.5, 8.1]),
        wall([-0.8, 0., -0.1], [0.8, 2.5, 0.]),
        wall([-0.8, 0., 8.], [0.8, 2.5, 8.1]),
        wall([0.8, 0., -0.1], [0.9, 2.5, 5.]),
        wall([0.8, 0., 5.9], [0.9, 2.5, 8.1]),
        wall([0.8, 2.1, 5.], [0.9, 2.5, 5.9]),
        wall([4.9, 0., 3.9], [5., 2.5, 8.1]),
        wall([0.9, 0., 3.9], [4.9, 2.5, 4.]),
        wall([0.9, 0., 8.], [1.8, 2.5, 8.1]),
        wall([4.5, 0., 8.], [4.9, 2.5, 8.1]),
        wall([1.8, 0., 8.], [4.5, 0.5, 8.1]),
        wall([1.8, 2.3, 8.], [4.5, 2.5, 8.1]),
        wall([-0.9, -0.1, -0.1], [5., 0., 8.1]),
        stood(
            [0.92 + 0.45 * s, 1.05, 5.88 - 0.45 * c],
            [0.02, 1.04, 0.44],
            -open.to_radians(),
            [0.6, 0.35, 0.15],
        ),
    ];
    all[7].3 = [0.15, 0.3, 0.6];
    all[13].3 = [0.45, 0.33, 0.22];
    all
}
/// Stones that lie about on a ground, under the sky.
fn stones() -> Vec<Part> {
    let mut dice = Dice(5);
    let mut all = vec![stood(
        [0., -0.1, 0.],
        [30., 0.1, 30.],
        0.,
        [0.35, 0.31, 0.2],
    )];
    for k in 0..14 {
        let (mut p, t) = stone(12, 3 + k % 3);
        let size = dice.between(0.4, 1.3);
        p.iter_mut().for_each(|p| *p = p.map(|x| x * size));
        let at = [dice.between(-4., 4.), 0.6 * size, dice.between(-5., 3.)];
        let colour = [[0.55, 0.5, 0.45], [0.62, 0.3, 0.2], [0.7, 0.68, 0.6]][k as usize % 3];
        all.push(Part(flat((p, t)), at, dice.between(0., 6.), colour));
    }
    all
}

#[test]
fn light_goes_on_in_a_room() {
    let mut parts = room();
    let Some(mut own) = Lit::new(&parts, [0.1, 1., 0.25], [0., 1.6, 6.2], [0., 1.45, 0.]) else {
        return;
    };
    let told = |own: &mut Lit, name: &str| {
        let truth = own.truth(36, 1600);
        println!("{name}: the truth to {:.1} %", 100. * unsure(&truth));
        let mut frames = 0;
        for next in [4, 8, 16, 32, 64, 96] {
            let [off, more, change] = own.after(next - frames, &truth);
            frames = next;
            println!(
                "  {frames} frames later {:.1} % off, {:+.1} % in all, {:.2} % from the last one",
                100. * off,
                100. * more,
                100. * change
            );
        }
        println!("  it trembles by {:.2} %", 100. * own.trembles());
        own.picture(&name.replace(' ', "-"));
    };
    told(&mut own, "at first");
    let lamp = Lamp {
        position: [1.2, 2.4, 0.9],
        color: [1., 0.6, 0.3],
        intensity: 4.,
        casts_shadow: true,
        ..Lamp::default()
    };
    own.shine(vec![lamp]);
    told(&mut own, "a lamp is lit");
    own.shine(vec![Lamp {
        position: [-1.2, 1.2, 1.2],
        ..lamp
    }]);
    told(&mut own, "it is elsewhere");
    // The red wall goes aside: more light gets in from there.
    parts[4].1 = [-2.1, 1.5, -3.2];
    own.stand(&parts);
    told(&mut own, "a wall has gone aside");
}

#[test]
fn light_goes_on_as_one_walks() {
    let parts = room();
    let sun = [0.1, 1., 0.25];
    let ways = [
        ([-1.4, 1.1, 3.4], [-0.2, 0.9, -1.], [1.2, 1.3, 2.9], [0.2, 0.9, -1.]),
        ([0.4, 1.7, 5.9], [0., 1.4, 0.], [-0.3, 1.5, 3.4], [-0.6, 1., -1.]),
    ];
    for (eye, at, to, there) in ways {
        let Some(mut own) = Lit::new(&parts, sun, eye, at) else {
            return;
        };
        let look = |own: &mut Lit, share: f32| {
            let between = |a: P, b: P| [0, 1, 2].map(|k| a[k] + (b[k] - a[k]) * share);
            let view = own.stage.view(between(eye, to), between(at, there));
            own.view = View {
                clip: view.clip,
                eye: view.eye,
                focal: view.focal,
                ..own.view
            };
        };
        for _ in 0..64 {
            own.stage.whole(own.view);
        }
        for k in 1..30 {
            look(&mut own, k as f32 / 30.);
            own.stage.whole(own.view);
        }
        look(&mut own, 1.);
        let truth = own.truth(36, 1600);
        let [off, more, _] = own.after(1, &truth);
        println!("half a second later {:.1} % off, {:+.1} % in all", 100. * off, 100. * more);
        own.picture("walked");
        assert!(off < 0.1, "{off}");
    }
}

#[test]
fn light_goes_on_round_a_corner() {
    let Some(mut own) = Lit::new(
        &corridor(65.),
        [0.35, 0.8, 0.9],
        [0., 1.6, 0.5],
        [0., 1.2, 8.],
    ) else {
        return;
    };
    // As an eye would that has been there for some time.
    for light in [
        &mut own.view.sunlight,
        &mut own.view.above,
        &mut own.view.below,
    ] {
        *light = light.map(|x| 12. * x);
    }
    let many = std::env::var("MANY").map_or(6400, |x| x.parse().expect("a number"));
    let truth = own.truth(48, many);
    let bright = truth
        .iter()
        .map(|(_, light, _)| light[0] / std::f32::consts::PI)
        .fold(0., f32::max);
    println!(
        "at most {bright}, {} in the middle",
        truth[truth.len() / 2].1[0] / std::f32::consts::PI
    );
    println!("the truth to {:.1} %", 100. * unsure(&truth));
    let mut frames = 0;
    for next in [4, 8, 16, 32, 64, 128, 256] {
        let [off, more, change] = own.after(next - frames, &truth);
        frames = next;
        {
            // PROVISOIRE
            let light = own.told("light");
            let text: String = truth.iter().map(|(at, t, _)| { let c = light[*at].map(|x| x * std::f32::consts::PI); format!("{at} {} {} {} {} {} {}\n", t[0], t[1], t[2], c[0], c[1], c[2]) }).collect();
            std::fs::write(format!("/tmp/best/corr-{next}.txt"), text).expect("a file");
        }
        println!(
            "  {frames} frames later {:.1} % off, {:+.1} % in all, {:.2} % from the last one",
            100. * off,
            100. * more,
            100. * change
        );
    }
    {
        // PROVISOIRE : ce que les tuiles savent est oublié, ce que les cellules savent reste.
        own.stage.whole(View { cut: true, ..own.view });
        let mut frames = 1;
        for next in [16, 32, 64] {
            let [off, more, _] = own.after(next - frames, &truth);
            frames = next;
            println!("  after a cut, {frames} frames later {:.1} % off, {:+.1} % in all", 100. * off, 100. * more);
        }
    }
    own.picture("corridor");
    own.stage.whole(own.view);
    let light_ = own.told("light");
    let mut text = String::new();
    for (at, light, _) in &truth {
        let to = place_of(&own.view, own.stage.size, *at, own.view.near);
        let way = unit([0, 1, 2].map(|k| to[k] - own.view.eye[k]));
        let (far, n, _) = own.ways.first(own.view.eye, way, 0.).expect("something");
        let p = [0, 1, 2].map(|k| own.view.eye[k] + far * way[k]);
        let c = light_[*at].map(|x| x * std::f32::consts::PI);
        text += &format!(
            "{at} {} {} {} {} {} {} {} {} {} {} {} {}\n",
            p[0], p[1], p[2], n[0], n[1], n[2], light[0], light[1], light[2], c[0], c[1], c[2]
        );
    }
    std::fs::write("/tmp/best/corridor.txt", text).expect("a file");
}

#[test]
fn light_goes_on_among_stones() {
    let Some(mut own) = Lit::new(&stones(), [0.5, 0.7, 0.3], [1., 1.7, 8.], [0., 0.3, 0.]) else {
        return;
    };
    let truth = own.truth(36, 1600);
    println!("the truth to {:.1} %", 100. * unsure(&truth));
    let mut frames = 0;
    for next in [4, 8, 16, 32, 64, 128] {
        let [off, more, change] = own.after(next - frames, &truth);
        let glow = read(
            &own.stage.device,
            &own.stage.queue,
            own.stage.drawing.buffer("glow").expect("light"),
        );
        println!(
            "   unrest {} told {:?}",
            f32::from_le_bytes(glow[4 * 2_885_632..][..4].try_into().expect("four")),
            own.stage
                .drawing
                .tell(&own.stage.device, &own.stage.queue)
                .shadow
        );
        frames = next;
        println!(
            "  {frames} frames later {:.1} % off, {:+.1} % in all, {:.2} % from the last one",
            100. * off,
            100. * more,
            100. * change
        );
    }
    own.picture("stones");
}

/// A room with walls of ten centimetres, that nothing gets into, with a few things in it.
fn closed() -> Vec<Part> {
    vec![
        stood([0., -0.05, 0.], [2.1, 0.05, 2.1], 0., WHITE),
        stood([0., 2.55, 0.], [2.1, 0.05, 2.1], 0., WHITE),
        stood([0., 1.25, -2.05], [2.1, 1.25, 0.05], 0., WHITE),
        stood([0., 1.25, 2.05], [2.1, 1.25, 0.05], 0., WHITE),
        stood([-2.05, 1.25, 0.], [0.05, 1.25, 2.], 0., WHITE),
        stood([2.05, 1.25, 0.], [0.05, 1.25, 2.], 0., WHITE),
        stood([-0.9, 0.5, -1.], [0.4, 0.5, 0.4], 0.4, WHITE),
    ]
}

#[test]
fn no_light_gets_into_a_closed_room() {
    let Some(mut own) = Lit::new(&closed(), [0.5, 0.8, 0.4], [1.7, 1.6, 1.7], [-1., 0.9, -1.4])
    else {
        return;
    };
    let mut most = 0f32;
    for turn in 0..3 {
        let a = turn as f32 * 2.1;
        let sun = unit([a.cos(), 0.7, a.sin()]);
        own.view.sun = [sun[0], sun[1], sun[2], 0.];
        for _ in 0..24 {
            own.stage.whole(own.view);
        }
        // What the light all around would be, by which a pixel is told.
        let (device, queue) = (&own.stage.device, &own.stage.queue);
        let glow = read(device, queue, own.stage.drawing.buffer("glow").expect("light"));
        let number =
            |at: usize| f32::from_le_bytes(glow[4 * at..4 * at + 4].try_into().expect("four"));
        let word =
            |at: usize| u32::from_le_bytes(glow[4 * at..4 * at + 4].try_into().expect("four"));
        let half = |x: u32| {
            let x = x & 0xffff;
            f32::from_bits(((x & 0x7fff) << 13) + if x & 0x7c00 == 0 { 0 } else { 112 << 23 })
        };
        let (mut sum, mut many, mut worst) = (0., 0., 0f32);
        for k in 0..57_600 {
            let at = 1_835_008 + 8 * k;
            if number(at + 7) > 0. {
                let light = half(word(at + 4));
                sum += light;
                many += 1.;
                worst = worst.max(light);
            }
        }
        println!("{turn}: {} on the average, {worst} at the most, of {}", sum / many, own.view.sunlight[0]);
        most = most.max(sum / many);
    }
    assert!(most < 1e-3 * own.view.sunlight[0], "{most}");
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
        });
    }
    (stage.drawing).stand(&stage.device, &stage.queue, &things);
    Some((stage, Ways::new(&p, &t), of))
}

#[test]
fn nothing_shines_through_where_walls_meet() {
    let Some((mut stage, ..)) = built(&WALLS.map(slab), [1280, 720]) else {
        return;
    };
    let dark = View {
        shadow: true,
        above: [0.; 4],
        below: [0.; 4],
        sunlight: [0.; 4],
        ..stage.view([0., 1.6, 0.5], [0., 1.2, 8.])
    };
    // How many pixels are not black, and how bright the brightest of them is.
    let lit = |stage: &mut Stage, view: View| {
        stage.draw(view);
        let drawn = stage.whole(view);
        let all = drawn
            .colour
            .iter()
            .map(|c| c.iter().copied().max().unwrap_or(0));
        (
            all.clone().filter(|c| *c > 0).count(),
            all.max().unwrap_or(0),
        )
    };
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
