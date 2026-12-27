//! Pictures that lie on surfaces, as a graphics processor shows them page by page, held to what many rays through each pixel see of the
//! whole of them.
//!
//! Without a graphics processor nothing of this can be run; `THIS_3D_GPU=1` makes that a failure. A software one will do.
#[path = "../../clusters/tests/support/mod.rs"]
mod support;

use std::io::Cursor;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use support::{Dice, P, patches, three};
use this_3d_clusters::pictures::{
    Beyond, Held, NOOKS, OWN, Options, Picture, RIM, SMALL, Shelf, WIDE, cut,
};
use this_3d_clusters::{Options as Cook, Source, cook, waves};
use this_3d_clusters_gpu::{
    Album, Drawing, Environment, Matter, Pages, Rooms, Row, Thing, Told, View, pixels, wait,
};

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const SIZE: [u32; 2] = [640, 360];
const FOV: f32 = 50.;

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

struct Stage {
    device: wgpu::Device,
    queue: wgpu::Queue,
    drawing: Drawing,
    screen: wgpu::Texture,
    /// How many times as coarsely pictures may be looked at when all is at rest.
    coarser: f32,
}
impl Stage {
    /// What a device has to have for textures in blocks.
    const PRESSED: wgpu::Features = wgpu::Features::TEXTURE_COMPRESSION_BC;
    fn new(surfaces: &[&[u32]], rooms: Rooms) -> Option<Self> {
        Self::with(surfaces, rooms, Self::PRESSED)
    }
    /// On a device that has these of its features, if there are any.
    fn with(surfaces: &[&[u32]], rooms: Rooms, features: wgpu::Features) -> Option<Self> {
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
            required_features: adapter.features() & features,
            ..Default::default()
        }))
        .expect("a device");
        let mut drawing = Drawing::new(&device, &queue, surfaces, FORMAT, rooms).expect("surfaces");
        drawing.resize(&device, SIZE[0], SIZE[1], 1.);
        let screen = device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: SIZE[0],
                height: SIZE[1],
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
            coarser: 1.,
        })
    }
    fn draw(&mut self, view: &View) -> Told {
        let target = self.screen.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        self.drawing.draw(
            &self.device,
            &self.queue,
            &mut encoder,
            view,
            &target,
            |_| None,
        );
        self.queue.submit([encoder.finish()]);
        self.drawing.tell(&self.device, &self.queue)
    }
    /// Frames until nothing is on its way that they look at: what they say of that takes some more to come back.
    fn until_all_hang(&mut self, view: &View) -> Told {
        // One look for each pixel is enough for that.
        let quick = View {
            steady: true,
            whole: true,
            ..*view
        };
        let mut calm = 0;
        let begun = std::time::Instant::now();
        while begun.elapsed().as_secs() < 100 {
            let told = self.draw(&quick);
            calm = if told.pictures[1..] == [0, 0] && told.coarser <= self.coarser {
                calm + 1
            } else {
                0
            };
            if calm > 8 {
                return self.draw(view);
            }
            if told.pictures[1] > 0 {
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
        }
        panic!("pages are still on their way");
    }
    /// The last frame as the light that it is.
    fn light(&self) -> Vec<P> {
        self.told("light")
    }
    /// Or what comes of it with those before.
    fn told(&self, name: &str) -> Vec<P> {
        let from = self.drawing.texture(name).expect("a picture");
        let half = |b: &[u8; 2]| {
            let x = u32::from(u16::from_le_bytes(*b));
            assert!(x & 0x7c00 != 0x7c00, "{x:#06x} is no light");
            f32::from_bits((x & 0x7fff) << 13) * 2_f32.powi(112)
        };
        let bytes = pixels(&self.device, &self.queue, from);
        (bytes.as_chunks::<8>().0.iter())
            .map(|c| {
                let c = c.as_chunks::<2>().0;
                [half(&c[0]), half(&c[1]), half(&c[2])]
            })
            .collect()
    }
    fn picture(&self) -> Vec<[u8; 4]> {
        pixels(&self.device, &self.queue, &self.screen)
            .as_chunks::<4>()
            .0
            .to_vec()
    }
}

/// Where an eye stands, and what it looks at.
struct Eye {
    at: P,
    right: P,
    top: P,
    back: P,
    tall: f32,
}
impl Eye {
    fn new(at: P, to: P) -> Self {
        let back = unit([0, 1, 2].map(|k| at[k] - to[k]));
        let right = unit(cross(
            if back[1].abs() > 0.99 {
                [0., 0., -1.]
            } else {
                [0., 1., 0.]
            },
            back,
        ));
        Self {
            at,
            right,
            top: cross(back, right),
            back,
            tall: 1. / (FOV / 2.).to_radians().tan(),
        }
    }
    fn view(&self) -> View {
        let [width, height] = SIZE.map(|x| x as f32);
        let row = |v: P, k: f32| [v[0] * k, v[1] * k, v[2] * k, -dot(v, self.at) * k];
        let near = 0.05;
        let rows = [
            row(self.right, self.tall * height / width),
            row(self.top, self.tall),
            [0., 0., 0., near],
            row(self.back, -1.),
        ];
        View {
            clip: std::array::from_fn(|k| rows[k % 4][k / 4]),
            before: None,
            eye: self.at,
            focal: self.tall * height / 2.,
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
            sun: [0., 1., 0., 0.],
            sunlight: [0.; 4],
            above: [3.; 4],
            below: [3.; 4],
            behind: [0.; 4],
            environment: Environment::default(),
        }
    }
    /// The way through a place of the screen, in pixels from its upper left.
    fn way(&self, x: f32, y: f32) -> P {
        let [width, height] = SIZE.map(|x| x as f32);
        let (u, v) = (
            (2. * x / width - 1.) * width / height / self.tall,
            (1. - 2. * y / height) / self.tall,
        );
        [0, 1, 2].map(|k| self.right[k] * u + self.top[k] * v - self.back[k])
    }
}

/// As what a camera sees, with next to nothing of a single texel: patches of all sizes, that are brighter or darker, and by a tenth of that
/// of another colour. In what was photographed for the three objects of `glb-browser.mjs` that is a fifth to a twentieth, and none is stronger.
fn made(size: [u32; 2], seed: u64) -> Vec<[u8; 3]> {
    let mut dice = Dice(seed);
    let by = |much: f32| move |step| much * if step == 1 { 0.12 } else { 0.28 };
    let light = patches(size, &mut dice, by(1.));
    let [warm, green] = [(); 2].map(|()| patches(size, &mut dice, by(0.1)));
    let with = |by: f32, map: &[f32]| -> Vec<f32> {
        (light.iter().zip(map))
            .map(|(x, more)| x + by * (more - 0.5))
            .collect()
    };
    three([&with(1., &warm), &with(1., &green), &with(-1., &warm)])
}
/// And one in which each of the three colours goes its own way, as nothing does that there is.
fn at_odds(size: [u32; 2], seed: u64) -> Vec<[u8; 3]> {
    let mut dice = Dice(seed);
    let maps =
        [(); 3].map(|()| patches(size, &mut dice, |step| if step == 1 { 0.12 } else { 0.28 }));
    three([&maps[0], &maps[1], &maps[2]])
}
fn light_of(told: u8) -> f32 {
    let x = f32::from(told) / 255.;
    if x <= 0.04045 {
        x / 12.92
    } else {
        ((x + 0.055) / 1.055).powf(2.4)
    }
}
fn told_of(light: f32) -> f32 {
    255. * if light <= 0.0031308 {
        light * 12.92
    } else {
        1.055 * light.powf(1. / 2.4) - 0.055
    }
}

/// A square of so many metres on the ground, with its picture `times` over on each side: its top is where z is least.
fn ground(wide: f32, times: f32) -> Vec<u32> {
    let half = wide / 2.;
    let source = Source {
        positions: &[
            [-half, 0., -half],
            [-half, 0., half],
            [half, 0., half],
            [half, 0., -half],
        ],
        normals: &[[0., 1., 0.]; 4],
        uvs: &[[0., 0.], [0., times], [times, times], [times, 0.]],
        tangents: &[],
        triangles: &[[0, 1, 2], [0, 2, 3]],
        materials: &[],
        ..Source::default()
    };
    cook(&source, Cook::default()).expect("a surface").words
}
const ONE: [f32; 12] = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0.];
fn album(pictures: &[Picture], quality: f32) -> Album<Cursor<Vec<u8>>> {
    let mut to = Cursor::new(Vec::new());
    cut(
        pictures,
        Options {
            quality,
            threads: 2,
        },
        &mut to,
    )
    .expect("a file");
    Album::new(to).expect("a file")
}

/// What many rays see of a picture on the ground, as light: of each pixel the mean of so many by so many places in it. Nothing where one of
/// them goes beside the picture.
fn many_rays(eye: &Eye, picture: &Picture, wide: f32, rays: usize) -> Vec<Option<P>> {
    let light: [f32; 256] = std::array::from_fn(|k| light_of(k as u8));
    let [w, h] = picture.size.map(|side| side as usize);
    let texel = |x: i64, y: i64| {
        picture.color[y.rem_euclid(h as i64) as usize * w + x.rem_euclid(w as i64) as usize]
            .map(|c| light[c as usize])
    };
    let look = |x: f32, y: f32| -> Option<P> {
        let way = eye.way(x, y);
        let far = -eye.at[1] / way[1];
        let [u, v] = [0, 2].map(|k| (eye.at[k] + far * way[k]) / wide + 0.5);
        if far <= 0. || !(0. ..=1.).contains(&u) || !(0. ..=1.).contains(&v) {
            return None;
        }
        let (u, v) = (u * w as f32 - 0.5, v * h as f32 - 0.5);
        let (i, j) = (u.floor(), v.floor());
        let (s, t, i, j) = (u - i, v - j, i as i64, j as i64);
        let [a, b, c, d] = [
            texel(i, j),
            texel(i + 1, j),
            texel(i, j + 1),
            texel(i + 1, j + 1),
        ];
        let mix =
            |k: usize| (a[k] * (1. - s) + b[k] * s) * (1. - t) + (c[k] * (1. - s) + d[k] * s) * t;
        Some([0, 1, 2].map(mix))
    };
    let mut all = vec![None; (SIZE[0] * SIZE[1]) as usize];
    let part = all.len() / 4;
    std::thread::scope(|scope| {
        for (first, some) in (0..).step_by(part).zip(all.chunks_mut(part)) {
            let look = &look;
            scope.spawn(move || {
                for (at, to) in (first..).zip(some) {
                    let [x, y] = [at % SIZE[0] as usize, at / SIZE[0] as usize].map(|k| k as f32);
                    let mut sum = [0.; 3];
                    let whole = (0..rays * rays).all(|k| {
                        let place = |k: usize| (k as f32 + 0.5) / rays as f32;
                        look(x + place(k % rays), y + place(k / rays)).is_some_and(|c| {
                            (0..3).for_each(|i| sum[i] += c[i]);
                            true
                        })
                    });
                    *to = whole.then(|| sum.map(|x| x / (rays * rays) as f32));
                }
            });
        }
    });
    all
}

/// By how much a picture on the ground is off of 255 from what many rays see of it, on the average, in a frame and in one that is told from
/// many: from so many times as far away as where a pixel shows a texel, right above it, or, with 0, from the side.
fn off_on_the_ground(picture: Picture, fars: &[f32], features: wgpu::Features) -> Vec<[f32; 2]> {
    let words = ground(8., 1.);
    let rooms = Rooms {
        leaves: 14 * 49,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::with(&[&words], rooms, features) else {
        return Vec::new();
    };
    let ground = Thing {
        surface: 0,
        rows: ONE,
        before: None,
        scale: 1.,
        matter: 0,
        bones: None,
    };
    (stage.drawing).stand(&stage.device, &stage.queue, &[ground]);
    let pages = album(std::slice::from_ref(&picture), Options::default().quality);
    (stage.drawing).dress(&stage.device, &stage.queue, pages);
    let plain = Matter {
        base_color: [1.; 3],
        ..Matter::default()
    };
    let near = 8. / picture.size[0] as f32 * SIZE[1] as f32 / 2. / (FOV / 2.).to_radians().tan();
    let grazed = 80_f32.to_radians();
    let one = |&far: &f32| {
        let eye = if far == 0. {
            Eye::new([0., 1.5 * grazed.cos(), 1.5 * grazed.sin()], [0.; 3])
        } else {
            Eye::new([0.3, far * near, 0.2], [0.3, 0., 0.2])
        };
        let view = eye.view();
        stage.drawing.make(&stage.device, &stage.queue, &[plain]);
        stage.draw(&view);
        let bright = stage.light();
        let dressed = Matter {
            picture: Some(0),
            ..plain
        };
        stage.drawing.make(&stage.device, &stage.queue, &[dressed]);
        let told = stage.until_all_hang(&view);
        let truth = many_rays(&eye, &picture, 8., 16);
        let away = |light: &[P]| {
            let (mut off, mut many, mut worst) = (0., 0, 0_f32);
            for ((now, bright), truth) in light.iter().zip(&bright).zip(&truth) {
                let Some(truth) = truth else { continue };
                for k in 0..3 {
                    let one = (told_of(now[k] / bright[k]) - told_of(truth[k])).abs();
                    off += one;
                    worst = worst.max(one);
                }
                many += 3;
            }
            (off / many as f32, many / 3, worst)
        };
        let (off, many, worst) = away(&stage.light());
        let steady = View {
            steady: true,
            ..view
        };
        (0..40).for_each(|_| _ = stage.draw(&steady));
        let (long, _, rare) = away(&stage.told("steady"));
        println!(
            "{far} times: {many} pixels, off by {off:.2} of 255, {worst:.1} at the most, and from many frames by {long:.2}, {rare:.1}; {:?} pages",
            told.pictures
        );
        assert!(many > 1000);
        [off, long]
    };
    fars.iter().map(one).collect()
}

/// From close by, a texel to a pixel; twenty times as far away; and from the side.
#[test]
fn a_picture_is_what_many_rays_see_of_it() {
    let size = [2048; 2];
    let picture = Picture {
        size,
        color: made(size, 3),
        ..Picture::default()
    };
    let off = off_on_the_ground(picture, &[1., 1.5, 20., 0.], Stage::PRESSED);
    // Told from many frames, of which each takes one look, it is what many rays see as well, but for a little that trembles.
    let most = [[2., 2.], [2., 2.], [2., 2.4], [2., 1.9]];
    let most = most.as_flattened().iter();
    let good = off
        .as_flattened()
        .iter()
        .zip(most)
        .all(|(x, most)| x < most);
    assert!(good, "{off:?}");
}

/// Textures in blocks take a third of the room. What that costs is next to nothing for what there is, but not for colours that have nothing to do
/// with one another; and where a device does not read them, there is nothing of it.
#[test]
fn what_is_pressed_is_next_to_what_is_not() {
    let size = [1024; 2];
    let of = |color, features| {
        let picture = Picture {
            size,
            color,
            ..Picture::default()
        };
        off_on_the_ground(picture, &[1.], features)
    };
    let plain = wgpu::Features::empty();
    let all = [
        of(made(size, 5), plain),
        of(made(size, 5), Stage::PRESSED),
        of(at_odds(size, 5), plain),
        of(at_odds(size, 5), Stage::PRESSED),
    ];
    let [
        Some([one, _]),
        Some([pressed, _]),
        Some([odd, _]),
        Some([odd_pressed, _]),
    ] = all.each_ref().map(|own| own.first())
    else {
        return;
    };
    assert!(one < &1.6 && pressed - one < 0.4, "{one} {pressed}");
    assert!(odd < &2. && odd_pressed < &7., "{odd} {odd_pressed}");
}

/// What a dull or a shining surface sends to an eye of the light of one far lamp, facet by facet: the law of the tracer
/// (`crates/optics/src/interface.rs`), as `light.wgsl` has it.
struct Law {
    table: Vec<f32>,
}
impl Law {
    fn new() -> Self {
        let frame: serde_json::Value =
            serde_json::from_str(this_3d_clusters::gpu::FRAME).expect("a frame");
        let table = frame["table"].as_array().expect("a table");
        Self {
            table: table
                .iter()
                .map(|x| x.as_f64().expect("a number") as f32)
                .collect(),
        }
    }
    fn lost(&self, rough: f32, slant: f32) -> [f32; 2] {
        let at = [rough, slant].map(|x| (x * 16. - 0.5).clamp(0., 15.));
        let k = at.map(|x| (x as usize).min(14));
        let t = [0, 1].map(|i| at[i] - k[i] as f32);
        [0, 1].map(|of| {
            let one = |i: usize, j: usize| self.table[2 * ((k[0] + i) * 16 + k[1] + j) + of];
            let row = |i: usize| one(i, 0) * (1. - t[1]) + one(i, 1) * t[1];
            row(0) * (1. - t[0]) + row(1) * t[0]
        })
    }
    fn sent(&self, normal: P, eye: P, lamp: P, color: f32, rough: f32) -> f32 {
        let (nl, nv) = (
            dot(normal, lamp).clamp(0., 1.),
            dot(normal, eye).clamp(0., 1.),
        );
        if nl <= 0. {
            return 0.;
        }
        let rough = rough.max(0.045);
        let (a2, clear) = (rough.powi(4), 0.04);
        let half = unit([0, 1, 2].map(|k| lamp[k] + eye[k]));
        let (nh, vh) = (dot(normal, half).clamp(0., 1.), dot(eye, half));
        let schlick = clear + (1. - clear) * (1. - vh.clamp(0., 1.)).powi(5);
        let d = nh * nh * (a2 - 1.) + 1.;
        let out = nl * (a2 + (1. - a2) * nv * nv).sqrt() + nv * (a2 + (1. - a2) * nl * nl).sqrt();
        let [lost, _] = self.lost(rough, nv);
        let again = 1. + clear * lost / (1. - lost);
        let facets = a2 / (std::f32::consts::PI * d * d) * 0.5 / out.max(1e-6);
        nl * (schlick * again * facets + color / std::f32::consts::PI * (1. - schlick))
    }
}

/// Bumps that a picture tells of: from close by each is lit by itself; from so far away that a pixel shows hundreds of them, as the mean of
/// them all, and what shines in the sun is as bright in all as it should be.
#[test]
fn bumps_of_a_picture_are_lit_as_many_rays_see_them() {
    let words = ground(8., 1.);
    let rooms = Rooms {
        leaves: 14 * 49,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&[&words], rooms) else {
        return;
    };
    let side = 1024_usize;
    let high = made([side as u32; 2], 9);
    let up = |x: usize, y: usize| f32::from(high[y % side * side + x % side][0]) / 255.;
    let bumps: Vec<[u8; 3]> = (0..side * side)
        .map(|k| {
            let (x, y) = (k % side, k / side);
            // Up is to the top of the picture.
            let n = unit([
                3. * (up(x, y) - up(x + 1, y)),
                3. * (up(x, y + 1) - up(x, y)),
                1.,
            ]);
            n.map(|x| ((x * 0.5 + 0.5) * 255. + 0.5) as u8)
        })
        .collect();
    let lean = bumps
        .iter()
        .map(|n| (f32::from(n[2]) / 127.5 - 1.).acos().to_degrees())
        .sum::<f32>()
        / bumps.len() as f32;
    println!("the bumps lean by {lean:.0} degrees on the average");
    let picture = Picture {
        size: [side as u32; 2],
        bumps,
        ..Picture::default()
    };
    stage.drawing.stand(
        &stage.device,
        &stage.queue,
        &[Thing {
            surface: 0,
            rows: ONE,
            before: None,
            scale: 1.,
            matter: 0,
            bones: None,
        }],
    );
    stage.drawing.dress(
        &stage.device,
        &stage.queue,
        album(std::slice::from_ref(&picture), Options::default().quality),
    );
    let law = Law::new();
    let texel = |x: i64, y: i64| {
        let k = [x, y].map(|x| x.rem_euclid(side as i64) as usize);
        picture.bumps[k[1] * side + k[0]].map(|x| f32::from(x) / 127.5 - 1.)
    };
    let near = 8. / side as f32 * SIZE[1] as f32 / 2. / (FOV / 2.).to_radians().tan();
    let cases = [
        (
            "close by",
            [0.2, near, 0.3],
            [0.2, 0., 0.3],
            [0.5, 0.6, -0.4],
            0.8,
        ),
        (
            "far away",
            [0., 20. * near, 0.],
            [0., 0., 0.],
            [0.5, 0.6, -0.4],
            0.8,
        ),
        (
            "far away, and shining",
            [0., 20. * near, 0.],
            [0., 0., 0.],
            [0.05, 1., 0.02],
            0.35,
        ),
        (
            "from the side, and shining",
            [0., 6., 9.],
            [0., 0., 0.],
            [0.02, 0.6, -0.9],
            0.35,
        ),
    ];
    for (name, at, to, sun, rough) in cases {
        let (eye, sun) = (Eye::new(at, to), unit(sun));
        let view = View {
            sun: [sun[0], sun[1], sun[2], 0.],
            sunlight: [3.; 4],
            above: [0.; 4],
            below: [0.; 4],
            ..eye.view()
        };
        let matter = Matter {
            base_color: [0.5; 3],
            roughness: rough,
            picture: Some(0),
            ..Matter::default()
        };
        stage.drawing.make(&stage.device, &stage.queue, &[matter]);
        stage.until_all_hang(&view);
        let light = stage.light();
        let rays = 16;
        let look = |x: f32, y: f32| -> Option<f32> {
            let way = eye.way(x, y);
            let far = -eye.at[1] / way[1];
            let [u, v] = [0, 2].map(|k| (eye.at[k] + far * way[k]) / 8. + 0.5);
            if far <= 0. || !(0. ..=1.).contains(&u) || !(0. ..=1.).contains(&v) {
                return None;
            }
            let (u, v) = (u * side as f32 - 0.5, v * side as f32 - 0.5);
            let (i, j) = (u.floor(), v.floor());
            let (s, t, i, j) = (u - i, v - j, i as i64, j as i64);
            let [a, b, c, d] = [
                texel(i, j),
                texel(i + 1, j),
                texel(i, j + 1),
                texel(i + 1, j + 1),
            ];
            let n = unit([0, 1, 2].map(|k| {
                (a[k] * (1. - s) + b[k] * s) * (1. - t) + (c[k] * (1. - s) + d[k] * s) * t
            }));
            // Along the picture is x, up it is against z.
            Some(3. * law.sent([n[0], n[2], -n[1]], unit(way.map(|x| -x)), sun, 0.5, rough))
        };
        let (mut off, mut many, mut all) = (0., 0, [0.; 2]);
        for (at, now) in light.iter().enumerate() {
            let (x, y) = (
                (at % SIZE[0] as usize) as f32,
                (at / SIZE[0] as usize) as f32,
            );
            let mut sum = Some(0.);
            for k in 0..rays * rays {
                let place = |k: usize| (k as f32 + 0.5) / rays as f32;
                sum =
                    sum.and_then(|sum| Some(sum + look(x + place(k % rays), y + place(k / rays))?));
            }
            let Some(truth) = sum.map(|sum| sum / (rays * rays) as f32) else {
                continue;
            };
            off += (told_of(now[0].min(1.)) - told_of(truth.min(1.))).abs();
            all[0] += now[0];
            all[1] += truth;
            many += 1;
        }
        let (off, more) = (off / many as f32, all[0] / all[1] - 1.);
        println!(
            "{name}: {many} pixels, off by {off:.2} of 255, {:+.1} % light in all",
            100. * more
        );
        assert!(
            // Where it shines, a pixel is off by more: what sends the light of the sun there is not told of each bump.
            many > 2000 && (off < 3. || name.ends_with("shining")) && more.abs() < 0.1,
            "{name}: {off} {more}"
        );
    }
}

/// Pictures that are written nowhere: each page is worked out as it is asked for. Each picture is of waves, from some that go over all of it
/// down to some of four texels, and has a blue of its own, that is the same all over it.
struct Waves {
    held: Vec<Held>,
    /// How long it takes to open a page.
    slow: std::time::Duration,
    /// Of so many finer pages one is not to be had; or all are, with 0.
    torn: u32,
    /// Whether any is given yet; and which ones were, one after the other.
    given: Arc<AtomicBool>,
    read: Arc<Mutex<Vec<u32>>>,
}
/// How often each goes across and down, how strong it is, and in which of the first two colours.
const WAVES: [([f32; 2], f32, usize); 8] = [
    ([3., 2.], 0.1, 0),
    ([-4., 7.], 0.1, 1),
    ([31., 12.], 0.06, 0),
    ([17., -40.], 0.06, 1),
    ([256., 90.], 0.06, 0),
    ([-130., 200.], 0.06, 1),
    ([1900., 300.], 0.05, 0),
    ([-500., 1700.], 0.05, 1),
];
fn blue_of(picture: usize) -> f32 {
    0.1 + 0.8 * picture as f32 / 64.
}
/// The mean of a picture, as light, over a patch: where its middle is, and its two sides, in shares of the picture.
fn waves(picture: usize, at: [f32; 2], sides: [[f32; 2]; 2]) -> P {
    let mut all = [0.3, 0.3, light_of((255. * blue_of(picture)) as u8)];
    for (often, strong, k) in WAVES {
        let turn = |v: [f32; 2]| std::f32::consts::PI * (often[0] * v[0] + often[1] * v[1]);
        let left = |x: f32| if x.abs() < 1e-4 { 1. } else { x.sin() / x };
        all[k] += strong
            * (2. * turn(at) + picture as f32).sin()
            * left(turn(sides[0]))
            * left(turn(sides[1]));
    }
    all
}
impl Waves {
    fn new(many: usize, side: u32, slow: u64) -> Self {
        let shelf = Shelf::new([side; 2]).expect("a power of two");
        let held = (0..many as u32).map(|k| Held {
            shelf,
            beyond: [Beyond::Again; 2],
            first: k * shelf.pages(),
            mean: waves(k as usize, [0.; 2], [[1., 0.], [0., 1.]])
                .map(|x| (told_of(x) + 0.5) as u8)
                .into_iter()
                .chain([0])
                .collect::<Vec<_>>()
                .try_into()
                .expect("four of them"),
        });
        Self {
            held: held.collect(),
            slow: std::time::Duration::from_millis(slow),
            torn: 0,
            given: Arc::new(AtomicBool::new(true)),
            read: Arc::default(),
        }
    }
    fn is_torn(&self, which: u32) -> bool {
        self.torn > 0 && which % self.torn == 1 && {
            let one = self.held[0].shelf;
            one.page(which % one.pages()).0 < one.large()
        }
    }
}
impl Pages for Waves {
    fn pictures(&self) -> &[Held] {
        &self.held
    }
    fn page(&self, which: u32) -> Result<Vec<u8>, String> {
        while !self.given.load(Ordering::Relaxed) {
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        std::thread::sleep(self.slow);
        self.read.lock().expect("a list").push(which);
        if self.is_torn(which) {
            return Err(format!("page {which} is torn"));
        }
        let picture = (which / self.held[0].shelf.pages()) as usize;
        let own = self.held[picture];
        let (level, at) = own.shelf.page(which - own.first);
        // As rough as can be, no metal, flat, and all light gets there.
        let plain = [0., 0., 0., 0., 127.5, 127.5, 255., 0., 255.];
        let mut page = vec![plain; (WIDE * WIDE) as usize];
        let mut fill = |level: u32, first: [u32; 2], to: [u32; 2], wide: u32| {
            let one = 1. / own.shelf.size_of(level)[0] as f32;
            for y in 0..wide {
                for x in 0..wide {
                    let place = [x, y].map(|x| x as f32 - RIM as f32 + 0.5);
                    let at = [0, 1].map(|k| (first[k] as f32 + place[k]) * one);
                    let c = waves(picture, at, [[one, 0.], [0., one]]).map(told_of);
                    page[((to[1] + y) * WIDE + to[0] + x) as usize][..3].copy_from_slice(&c);
                }
            }
        };
        if level < own.shelf.large() {
            fill(level, at.map(|k| k * OWN), [0, 0], WIDE);
        } else {
            for level in level..own.shelf.levels() {
                let side = own.shelf.size_of(level)[0];
                fill(
                    level,
                    [0, 0],
                    NOOKS[(SMALL / side).ilog2() as usize],
                    side + 2 * RIM,
                );
            }
        }
        Ok(waves::written(&page, 0.25))
    }
}

/// Eight by eight squares of four metres, a hand apart, each with a picture of its own.
struct Tiled {
    stage: Stage,
    bright: Vec<P>,
}
const APART: f32 = 4.1;
impl Tiled {
    fn new(rooms: Rooms, pages: Waves) -> Option<Self> {
        let words = ground(4., 1.);
        let mut stage = Stage::new(&[&words], rooms)?;
        let things: Vec<Thing> = (0..64)
            .map(|k| {
                let [x, z] = [k % 8, k / 8].map(|k| APART * (k as f32 - 3.5));
                Thing {
                    surface: 0,
                    rows: [1., 0., 0., x, 0., 1., 0., 0., 0., 0., 1., z],
                    before: None,
                    scale: 1.,
                    matter: k,
                    bones: None,
                }
            })
            .collect();
        stage.drawing.stand(&stage.device, &stage.queue, &things);
        stage.drawing.dress(&stage.device, &stage.queue, pages);
        Some(Self {
            stage,
            bright: Vec::new(),
        })
    }
    fn matters(&mut self, dressed: bool) {
        let one = |k| Matter {
            base_color: [1.; 3],
            picture: dressed.then_some(k),
            ..Matter::default()
        };
        let all: Vec<Matter> = (0..64).map(one).collect();
        self.stage
            .drawing
            .make(&self.stage.device, &self.stage.queue, &all);
    }
    /// How bright a white surface is there.
    fn look(&mut self, view: &View) {
        self.matters(false);
        self.stage.draw(view);
        self.bright = self.stage.light();
        self.matters(true);
    }
    /// What the last frame shows of the pictures, as a screen is told of it.
    fn shown(&self) -> Vec<Option<P>> {
        let light = self.stage.light();
        (light.iter().zip(&self.bright))
            .map(|(now, bright)| {
                (bright[0] > 0.).then(|| [0, 1, 2].map(|k| told_of(now[k] / bright[k])))
            })
            .collect()
    }
    /// Which picture is at a pixel, and what it should show there: nothing where a pixel is not all of one.
    fn meant(eye: &Eye) -> Vec<Option<(usize, P)>> {
        let at = |x: f32, y: f32| {
            let way = eye.way(x, y);
            let far = -eye.at[1] / way[1];
            (far > 0.).then(|| [0, 2].map(|k| (eye.at[k] + far * way[k]) / APART + 4.))
        };
        let one = |x: f32, y: f32| {
            let [a, b, c, d] = [
                at(x, y)?,
                at(x + 1., y)?,
                at(x, y + 1.)?,
                at(x + 1., y + 1.)?,
            ];
            let square = a.map(|x| x.floor());
            let inner = |p: [f32; 2]| {
                p.iter()
                    .zip(square)
                    .all(|(x, first)| ((x - first - 0.5) * APART).abs() < 1.99)
            };
            if !(0. ..8.).contains(&square[0])
                || !(0. ..8.).contains(&square[1])
                || ![a, b, c, d].into_iter().all(inner)
            {
                return None;
            }
            let uv = |p: [f32; 2]| [0, 1].map(|k| (p[k] - square[k] - 0.5) * APART / 4. + 0.5);
            let middle = uv(at(x + 0.5, y + 0.5)?);
            let [a, b, c, d] = [a, b, c, d].map(uv);
            let right = [0, 1].map(|k| 0.5 * (b[k] + d[k] - a[k] - c[k]));
            let down = [0, 1].map(|k| 0.5 * (c[k] + d[k] - a[k] - b[k]));
            let picture = square[1] as usize * 8 + square[0] as usize;
            Some((picture, waves(picture, middle, [right, down]).map(told_of)))
        };
        (0..SIZE[0] * SIZE[1])
            .map(|k| one((k % SIZE[0]) as f32, (k / SIZE[0]) as f32))
            .collect()
    }
    /// By how much the last frame is off on the average, and how many pixels it was held to; and how far the blue of any is from that of its
    /// picture.
    fn off(&self, meant: &[Option<(usize, P)>]) -> (f32, usize, f32) {
        let (mut sum, mut many, mut blue) = (0., 0, 0_f32);
        for (now, meant) in self.shown().iter().zip(meant) {
            let (Some(now), Some((_, meant))) = (now, meant) else {
                continue;
            };
            sum += (0..3).map(|k| (now[k] - meant[k]).abs()).sum::<f32>() / 3.;
            blue = blue.max((now[2] - meant[2]).abs());
            many += 1;
        }
        (sum / many as f32, many, blue)
    }
}

/// Four thousand million texels, in the room of a few pictures: all of them at once from far away, and each texel of some of them from close
/// by.
#[test]
fn there_is_no_end_to_pictures() {
    let rooms = Rooms {
        leaves: 45 * 49,
        ..Rooms::default()
    };
    let Some(mut own) = Tiled::new(rooms, Waves::new(64, 8192, 0)) else {
        return;
    };
    let bytes = own.stage.drawing.bytes_of_pictures();
    println!(
        "64 pictures of 8192 by 8192 in {:.1} MB",
        bytes as f32 / 1e6
    );
    assert!(bytes <= 160_000_000, "{bytes}");
    // What is set aside for texels goes by the room, and not by the pictures: beside one alone, the others add only what is told of
    // where their pages are.
    let alone = Tiled::new(rooms, Waves::new(1, 8192, 0)).expect("the same machine");
    let index = bytes - alone.stage.drawing.bytes_of_pictures();
    println!("{:.1} MB more than for one of them", index as f32 / 1e6);
    assert!(index < 2_000_000, "{index}");
    let close = 4. / 8192. * SIZE[1] as f32 / 2. / (FOV / 2.).to_radians().tan();
    let eyes = [
        ("all of them", [0., 36., 0.1], [0., 0., 0.]),
        ("along them", [0., 2., 19.], [0., 0., 4.]),
        ("a texel to a pixel", [4.5, close, 6.], [4.5, 0., 5.9]),
        ("another one", [-9.8, 3. * close, -5.], [-9.8, 0., -5.1]),
        ("all of them again", [0., 36., 0.1], [0., 0., 0.]),
    ];
    for (name, at, to) in eyes {
        let eye = Eye::new(at, to);
        let view = eye.view();
        own.look(&view);
        let told = own.stage.until_all_hang(&view);
        let (off, many, blue) = own.off(&Tiled::meant(&eye));
        println!(
            "{name}: {many} pixels, off by {off:.2} of 255, blue by {blue:.1} at the most; {:?} pages, {:?}",
            told.pictures, told.short
        );
        assert!(
            many > 50_000 && off < 2.5 && blue < 2.,
            "{name}: {off} {blue}"
        );
        assert!(told.short.is_empty() && told.pictures[0] <= 45 * 49);
    }
}

/// One goes over the pictures faster than their pages come, and some never do. In no frame there is a hole, or another picture than the one
/// that is there: what has not come yet is shown more coarsely. And once all is there that one looks at, it is the same to the last bit as
/// where another way was gone, with room for more.
#[test]
fn what_has_not_come_yet_is_shown_more_coarsely() {
    let rooms = |leaves| Rooms {
        leaves,
        ..Rooms::default()
    };
    let torn = || Waves {
        torn: 7,
        ..Waves::new(64, 8192, 4)
    };
    let given = Arc::new(AtomicBool::new(false));
    let late = Waves {
        given: given.clone(),
        ..torn()
    };
    let Some(mut own) = Tiled::new(rooms(8 * 49), late) else {
        given.store(true, Ordering::Relaxed);
        return;
    };
    let close = 4. / 8192. * SIZE[1] as f32 / 2. / (FOV / 2.).to_radians().tan();
    let walk = |t: f32| {
        let (x, z, high) = (
            14. * t - 7.,
            9. - 16. * t,
            30. * (1. - t).powi(3) + 3. * close,
        );
        Eye::new([x, high, z], [x, 0., z - 0.1])
    };
    // As long as nothing of it has come, a picture has the colour that it has on the whole.
    let first = walk(0.);
    own.look(&first.view());
    let told = own.stage.draw(&first.view());
    let (_, many, blue) = own.off(&Tiled::meant(&first));
    println!("before any page has come: {many} pixels, blue by {blue:.2} at the most");
    given.store(true, Ordering::Relaxed);
    assert!(
        told.pictures[0] == 0 && many > 20_000 && blue < 1.6,
        "{told:?} {many} {blue}"
    );
    let (frames, mut behind, mut worst, mut coarsest) = (48, 0, 0_f32, 1_f32);
    let mut in_all = 0.;
    for k in 0..frames {
        let eye = walk(k as f32 / (frames - 1) as f32);
        own.look(&eye.view());
        let told = own.stage.draw(&eye.view());
        behind += u32::from(told.pictures[1] + told.pictures[2] > 0);
        coarsest = coarsest.max(told.coarser);
        let (off, many, blue) = own.off(&Tiled::meant(&eye));
        in_all += off / frames as f32;
        // The bytes of a picture are off by a half, and what is looked up between them by as much again.
        assert!(many > 20_000 && blue < 1.6, "frame {k}: {many} {blue}");
        worst = worst.max(blue);
    }
    println!(
        "blue by {worst:.2} at the most, off by {in_all:.2} on the average, pages missing in {behind} of {frames} frames, {coarsest:.2} times as coarse for want of room"
    );
    // How many frames lack a page goes by how fast this machine is: that many do is all that matters.
    assert!(behind > frames / 4, "it was no race: {behind}");
    // One colour for a whole picture is off by 8.
    assert!(in_all < 5., "{in_all}");
    let last = walk(1.);
    let here = |own: &mut Tiled| {
        own.look(&last.view());
        own.stage.until_all_hang(&last.view());
        own.stage.picture()
    };
    let one = here(&mut own);
    let (off, _, _) = own.off(&Tiled::meant(&last));
    let mut other = Tiled::new(rooms(20 * 49), torn()).expect("a processor");
    let from_ = Eye::new([9., 5., 9.], [8., 0., 8.]);
    other.look(&from_.view());
    (0..40).for_each(|_| _ = other.stage.draw(&from_.view()));
    let two = here(&mut other);
    let apart = one.iter().zip(&two).filter(|(a, b)| a != b).count();
    println!(
        "where it stops it is off by {off:.2} of 255, with {} pages lost; {apart} pixels are another colour than by the other way",
        own.stage.drawing.lost().len()
    );
    assert!(
        off < 1.5 && apart == 0 && !own.stage.drawing.lost().is_empty(),
        "{off} {apart}"
    );
}

/// One sees another place before the pages of the one before have come: what nobody has begun to read of those is called back.
#[test]
fn what_one_has_left_is_not_read_any_more() {
    let rooms = Rooms {
        leaves: 30 * 49,
        ..Rooms::default()
    };
    let pages = Waves::new(64, 8192, 0);
    let (given, read, long) = (
        pages.given.clone(),
        pages.read.clone(),
        pages.held[0].shelf.pages(),
    );
    let Some(mut own) = Tiled::new(rooms, pages) else {
        return;
    };
    own.matters(true);
    let close = 4. / 8192. * SIZE[1] as f32 / 2. / (FOV / 2.).to_radians().tan();
    // Down on one of them.
    let over = |k: u32| {
        let [x, z] = [k % 8, k / 8].map(|k| APART * (k as f32 - 3.5));
        let eye = Eye::new([x, 3. * close, z], [x, 0., z - 0.1]);
        View {
            steady: true,
            whole: true,
            ..eye.view()
        }
    };
    own.stage.until_all_hang(&over(9));
    given.store(false, Ordering::Relaxed);
    for k in [20, 34] {
        for _ in 0..6 {
            own.stage.draw(&over(k));
        }
    }
    read.lock().expect("a list").clear();
    given.store(true, Ordering::Relaxed);
    own.stage.until_all_hang(&over(34));
    let read = read.lock().expect("a list");
    let of = |k: u32| read.iter().filter(|which| **which / long == k).count();
    println!(
        "{} pages of what one looks at are read, and {} of what one has left",
        of(34),
        of(20)
    );
    // No more than so many threads had begun.
    assert!(of(34) > 60 && of(20) <= 8, "{} {}", of(34), of(20));
}

/// Pixels are sorted by whether there is a picture on what they show, and each sort is lit by a program of its own. Two hundred boards that stand every
/// way before one another, every other of which has a picture that is white all over: they look as if none of them had any. And as long as none has,
/// that is so to the last bit.
#[test]
fn each_pixel_is_lit_by_the_program_that_it_needs() {
    let board = ground(1., 1.);
    let rooms = |leaves| Rooms {
        leaves,
        ..Rooms::default()
    };
    let mut dice = Dice(8);
    let mut any = |least, most| dice.between(least, most);
    let boards: Vec<Thing> = (0..200)
        .map(|k| {
            let across = unit([any(-1., 1.), any(-1., 1.), any(0.2, 1.)]);
            let right = unit(cross([0., 1., 0.], across));
            let (top, scale) = (cross(across, right), any(0.1, 0.9));
            let at = [any(-2.5, 2.5), any(-1.5, 1.5), any(-3., 1.)];
            Thing {
                surface: 0,
                rows: std::array::from_fn(|i| match i % 4 {
                    0 => scale * right[i / 4],
                    1 => scale * across[i / 4],
                    2 => -scale * top[i / 4],
                    _ => at[i / 4],
                }),
                before: None,
                scale,
                matter: k % 6,
                bones: None,
            }
        })
        .collect();
    let seen = |leaves, with_picture: bool| -> Option<Vec<P>> {
        let mut own = Stage::new(&[&board], rooms(leaves))?;
        own.drawing.stand(&own.device, &own.queue, &boards);
        if leaves > 0 {
            let white = Picture {
                size: [256; 2],
                beyond: [Beyond::Again; 2],
                color: vec![[255; 3]; 256 * 256],
                bumps: Vec::new(),
                grain: Vec::new(),
            };
            let pages = album(&[white], Options::default().quality);
            own.drawing.dress(&own.device, &own.queue, pages);
        }
        let matters = [0, 1, 2, 3, 4, 5].map(|k| Matter {
            base_color: [0.2 + 0.1 * k as f32, 0.7 - 0.1 * k as f32, 0.4],
            roughness: 0.6,
            picture: (with_picture && k % 2 == 0).then_some(0),
            ..Matter::default()
        });
        own.drawing.make(&own.device, &own.queue, &matters);
        let view = View {
            sun: [0.48, 0.64, 0.6, 0.],
            sunlight: [2.; 4],
            above: [1.; 4],
            below: [0.4; 4],
            behind: [0.1, 0.3, 0.6, 0.],
            shadow: true,
            ..Eye::new([0., 0., 4.], [0.; 3]).view()
        };
        own.until_all_hang(&view);
        Some(own.light())
    };
    let Some(plain) = seen(0, false) else { return };
    assert_eq!(seen(49, false).expect("a stage"), plain, "none has one");
    let dressed = seen(49, true).expect("a stage");
    let off =
        |(a, b): (&P, &P)| (0..3).fold(0_f32, |m, k| m.max((told_of(a[k]) - told_of(b[k])).abs()));
    let worst = dressed.iter().zip(&plain).map(off).fold(0., f32::max);
    println!("every other one with a picture that is white: {worst:.2} of 255 at the most");
    assert!(worst < 2., "{worst}");
}

/// Less room than what is looked at takes: all of it is told more coarsely, and nothing of it is lost.
#[test]
fn a_room_that_is_too_small_shows_all_more_coarsely() {
    let rooms = Rooms {
        leaves: 2 * 49,
        ..Rooms::default()
    };
    let Some(mut own) = Tiled::new(rooms, Waves::new(64, 8192, 0)) else {
        return;
    };
    own.stage.coarser = 8.;
    let eye = Eye::new([0., 36., 0.1], [0., 0., 0.]);
    own.look(&eye.view());
    let meant = Tiled::meant(&eye);
    let mut short = 0;
    for _ in 0..200 {
        let told = own.stage.draw(&eye.view());
        short += usize::from(told.short == ["leaves"]);
        let (_, many, blue) = own.off(&meant);
        assert!(many > 50_000 && blue < 1.6, "{many} {blue}");
    }
    let told = own.stage.until_all_hang(&eye.view());
    let (off, _, blue) = own.off(&meant);
    println!(
        "{} pages hang, {:.2} times as coarse, short of room in {short} frames; off by {off:.2} of 255 in the end, blue by {blue:.2}",
        told.pictures[0], told.coarser
    );
    assert!(short > 0 && told.short.is_empty() && off < 6.);
}

/// A wall of so many metres, that looks towards more z, with its picture `times` over on each side.
fn wall([left, right]: [f32; 2], high: f32, times: f32) -> Vec<u32> {
    let source = Source {
        positions: &[
            [left, high, 0.],
            [left, 0., 0.],
            [right, 0., 0.],
            [right, high, 0.],
        ],
        normals: &[[0., 0., 1.]; 4],
        uvs: &[[0., 0.], [0., times], [times, times], [times, 0.]],
        tangents: &[],
        triangles: &[[0, 1, 2], [0, 2, 3]],
        materials: &[],
        ..Source::default()
    };
    cook(&source, Cook::default()).expect("a surface").words
}

/// Light goes on from a picture as from what it shows: before a wall with a picture on it that is red on its left and green on its right the
/// ground is lit as before two walls of these colours; and before one that goes from black to white forty times on its way across, as before
/// one that sends half of it back.
#[test]
fn light_goes_on_from_what_a_picture_shows() {
    let ground = ground(8., 1.);
    let (red, green) = ([0.8, 0.05, 0.05], [0.05, 0.6, 0.05]);
    let halves = [wall([-2., 0.], 2., 1.), wall([0., 2.], 2., 1.)];
    let whole = [wall([-2., 2.], 2., 1.), wall([-2., 2.], 2., 5.)];
    let side = 256_u32;
    let told = |c: P| c.map(|x| (told_of(x) + 0.5) as u8);
    let picture = |of: &dyn Fn(u32, u32) -> [u8; 3]| Picture {
        size: [side; 2],
        color: (0..side * side).map(|k| of(k % side, k / side)).collect(),
        ..Picture::default()
    };
    let pictures = [
        picture(&|x, _| told(if x < side / 2 { red } else { green })),
        picture(&|x, y| [if (x / 16 + y / 16) % 2 == 0 { 0 } else { 255 }; 3]),
    ];
    let eye = Eye::new([0., 2.2, 4.2], [0., 0.5, 0.]);
    let sun = unit([0.15, 0.5, 0.85]);
    let view = View {
        sun: [sun[0], sun[1], sun[2], 0.],
        sunlight: [4.; 4],
        above: [0.; 4],
        below: [0.; 4],
        steady: true,
        bounced: true,
        reflections: false,
        shadow: true,
        show: 4,
        ..eye.view()
    };
    let white = Matter {
        base_color: [0.7; 3],
        ..Matter::default()
    };
    let of = |base_color, picture| Matter {
        base_color,
        picture,
        ..Matter::default()
    };
    // What each wall is of: its surfaces, and their matters.
    let shown = |walls: &[&[u32]], matters: &[Matter], dressed: bool| -> Option<Vec<P>> {
        let mut surfaces = vec![&ground[..]];
        surfaces.extend(walls);
        let rooms = Rooms {
            near: 256,
            leaves: 64,
            ..Rooms::default()
        };
        let mut stage = Stage::new(&surfaces, rooms)?;
        let things: Vec<Thing> = (0..surfaces.len())
            .map(|surface| Thing {
                surface: surface as u32,
                rows: ONE,
                before: None,
                scale: 1.,
                matter: surface as u32,
                bones: None,
            })
            .collect();
        let Stage {
            device,
            queue,
            drawing,
            ..
        } = &mut stage;
        drawing.stand(device, queue, &things);
        if dressed {
            // Of two files, one after the other.
            let one = |k: usize| -> Box<dyn Pages> {
                Box::new(album(&pictures[k..=k], Options::default().quality))
            };
            drawing.dress(device, queue, Row::new(vec![one(0), one(1)]));
        }
        let all: Vec<Matter> = [white].iter().chain(matters).copied().collect();
        drawing.make(device, queue, &all);
        (0..160).for_each(|_| _ = stage.draw(&view));
        Some(stage.light())
    };
    // A wall with a picture on it; and those that stand for it, each of one colour.
    type Case<'a> = (&'a str, [&'a [u32]; 1], Matter, Vec<&'a [u32]>, Vec<Matter>);
    let cases: [Case; 2] = [
        (
            "red and green",
            [&whole[0]],
            of([1.; 3], Some(0)),
            vec![&halves[0], &halves[1]],
            vec![of(red, None), of(green, None)],
        ),
        (
            "black and white",
            [&whole[1]],
            of([1.; 3], Some(1)),
            vec![&whole[1]],
            vec![of([0.5; 3], None)],
        ),
    ];
    for (name, walls, matter, others, theirs) in cases {
        let Some(one) = shown(&walls, &[matter], true) else {
            return;
        };
        let two = shown(&others, &theirs, false).expect("a processor");
        // By forty by forty pixels, on the ground before the wall.
        let (mut off, mut many, mut aside) = (0., 0., [0.; 2]);
        for block in (0..SIZE[0] / 40 * 4).map(|k| [k % (SIZE[0] / 40), 5 + k / (SIZE[0] / 40)]) {
            let mean = |of: &[P]| {
                let mut sum = [0.; 3];
                for k in 0..1600 {
                    let at = (block[1] * 40 + k / 40) * SIZE[0] + block[0] * 40 + k % 40;
                    (0..3).for_each(|i| sum[i] += of[at as usize][i] / 1600.);
                }
                sum
            };
            let (a, b) = (mean(&one), mean(&two));
            let bright: f32 = b.iter().sum();
            if bright < 1e-3 {
                continue;
            }
            off += (0..3).map(|k| (a[k] - b[k]).abs()).sum::<f32>() / bright;
            many += 1.;
            if block[0] == 4 {
                aside[0] += a[0] / a[1];
            }
            if block[0] == 11 {
                aside[1] += a[0] / a[1];
            }
        }
        let off = 100. * off / many;
        println!(
            "{name}: {many} patches, off by {off:.1} %; {:.1} times as much red as green on the left, {:.1} on the right",
            aside[0] / 4.,
            aside[1] / 4.
        );
        assert!(many > 20. && off < 4., "{name}: {many} {off}");
    }
}
