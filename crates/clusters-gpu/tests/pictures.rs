//! Pictures that lie on surfaces, as a graphics processor shows them page by page, held to what many rays through each pixel see of the
//! whole of them.
//!
//! Without a graphics processor nothing of this can be run; `THIS_3D_GPU=1` makes that a failure. A software one will do.
use std::io::Cursor;
use std::sync::Arc;
use this_3d_clusters::pictures::{Beyond, Held, Options, Picture, Shelf, Written, cut};
use this_3d_clusters::{Options as Cook, Source, cook};
use this_3d_clusters_gpu::{
    Album, Drawing, Environment, Matter, Pages, Rooms, Thing, Told, View, pixels, wait,
};

type P = [f32; 3];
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
}
impl Stage {
    fn new(surfaces: &[&[u32]], rooms: Rooms) -> Option<Self> {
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
    /// Frames until nothing is on its way that they look at. Each pixel is asked in sixteen of them.
    fn until_all_hang(&mut self, view: &View) -> Told {
        let mut calm = 0;
        for _ in 0..4000 {
            let told = self.draw(view);
            assert!(self.drawing.lost().is_empty(), "{:?}", self.drawing.lost());
            calm = if told.pictures[1..] == [0, 0] {
                calm + 1
            } else {
                0
            };
            if calm > 24 {
                return told;
            }
            if told.pictures[1] > 0 {
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
        }
        panic!("pages are still on their way");
    }
    /// The last frame as the light that it is.
    fn light(&self) -> Vec<P> {
        let from = self.drawing.texture("light").expect("a picture");
        let half = |b: &[u8; 2]| {
            let x = u32::from(u16::from_le_bytes(*b));
            f32::from_bits(((x & 0x7fff) << 13) + if x & 0x7c00 == 0 { 0 } else { 112 << 23 })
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

/// Numbers by chance, that are the same each time.
struct Dice(u64);
impl Dice {
    fn next(&mut self) -> f32 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 40) as f32 / (1_u64 << 24) as f32
    }
}
/// Patches of all sizes, each as strong as the others but those of a single texel, one going over into the next: as what a camera sees
/// (Field 1987). It goes on where it ends.
fn made(size: [u32; 2], seed: u64) -> Vec<[u8; 3]> {
    let mut dice = Dice(seed);
    let many = (size[0] * size[1]) as usize;
    let mut all = vec![[0.45_f32; 3]; many];
    for step in [1_u32, 2, 4, 8, 16, 32, 64, 128] {
        let [wide, high] = size.map(|side| side / step);
        let own: Vec<P> = (0..wide * high)
            .map(|_| [(); 3].map(|()| dice.next() - 0.5))
            .collect();
        let strong = if step == 1 { 0.12 } else { 0.28 };
        for (k, to) in all.iter_mut().enumerate() {
            let at = [k as u32 % size[0], k as u32 / size[0]];
            let [u, v] = at.map(|x| x / step);
            let [s, t] = at.map(|x| (x % step) as f32 / step as f32);
            for i in 0..3 {
                let one =
                    |a: u32, b: u32| own[((v + b) % high * wide + (u + a) % wide) as usize][i];
                let row = |b: u32| one(0, b) * (1. - s) + one(1, b) * s;
                to[i] += strong * (row(0) * (1. - t) + row(1) * t);
            }
        }
    }
    all.into_iter()
        .map(|c| c.map(|x| (x.clamp(0., 1.) * 255.) as u8))
        .collect()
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
        triangles: &[[0, 1, 2], [0, 2, 3]],
        materials: &[],
    };
    cook(&source, Cook::default()).expect("a surface").words
}
const ONE: [f32; 12] = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0.];
fn album(pictures: &[Picture], written: Written) -> Album<Cursor<Vec<u8>>> {
    let mut to = Cursor::new(Vec::new());
    cut(
        pictures,
        Options {
            written,
            threads: 2,
        },
        &mut to,
    )
    .expect("a file");
    Album::new(to).expect("a file")
}

/// What many rays see of a picture on the ground: the mean of so many by so many places of a pixel, as light.
fn many_rays(eye: &Eye, picture: &Picture, wide: f32, times: f32, rays: usize) -> Vec<Option<P>> {
    let light: [f32; 256] = std::array::from_fn(|k| light_of(k as u8));
    let [w, h] = picture.size.map(|side| side as usize);
    let texel = |x: i64, y: i64| {
        picture.color[y.rem_euclid(h as i64) as usize * w + x.rem_euclid(w as i64) as usize]
            .map(|c| light[c as usize])
    };
    let look =
        |x: f32, y: f32| -> Option<P> {
            let way = eye.way(x, y);
            let far = -eye.at[1] / way[1];
            let [u, v] = [0, 2].map(|k| (eye.at[k] + far * way[k]) / wide + 0.5);
            if far <= 0. || !(0. ..=1.).contains(&u) || !(0. ..=1.).contains(&v) {
                return None;
            }
            let (u, v) = (u * times * w as f32 - 0.5, v * times * h as f32 - 0.5);
            let (i, j) = (u.floor(), v.floor());
            let (s, t, i, j) = (u - i, v - j, i as i64, j as i64);
            let [a, b, c, d] = [
                texel(i, j),
                texel(i + 1, j),
                texel(i, j + 1),
                texel(i + 1, j + 1),
            ];
            Some([0, 1, 2].map(|k| {
                (a[k] * (1. - s) + b[k] * s) * (1. - t) + (c[k] * (1. - s) + d[k] * s) * t
            }))
        };
    let mut all = vec![None; (SIZE[0] * SIZE[1]) as usize];
    std::thread::scope(|scope| {
        for (k, rows) in all.chunks_mut((SIZE[0] * SIZE[1]) as usize / 4).enumerate() {
            let look = &look;
            scope.spawn(move || {
                let first = k * rows.len();
                for (at, to) in rows.iter_mut().enumerate() {
                    let at = first + at;
                    let (x, y) = (
                        (at % SIZE[0] as usize) as f32,
                        (at / SIZE[0] as usize) as f32,
                    );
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

/// From close by, a texel to a pixel; twenty times as far away; and from the side.
#[test]
fn a_picture_is_what_many_rays_see_of_it() {
    let words = ground(8., 1.);
    let rooms = Rooms {
        leaves: 676,
        ..Rooms::default()
    };
    let Some(mut stage) = Stage::new(&[&words], rooms) else {
        return;
    };
    let picture = Picture {
        size: [2048, 2048],
        color: made([2048, 2048], 3),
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
        }],
    );
    stage.drawing.dress(
        &stage.device,
        &stage.queue,
        album(std::slice::from_ref(&picture), Written::Png),
    );
    let plain = Matter {
        base_color: [1.; 3],
        ..Matter::default()
    };
    // So far away that a pixel shows a texel.
    let near = 8. / 2048. * SIZE[1] as f32 / 2. / (FOV / 2.).to_radians().tan();
    let grazed = 80_f32.to_radians();
    let eyes = [
        ("a texel to a pixel", [0.3, near, 0.2], [0.3, 0., 0.2], 2.),
        (
            "a texel and a half",
            [0.3, 1.5 * near, 0.2],
            [0.3, 0., 0.2],
            2.,
        ),
        (
            "twenty times as far",
            [0., 20. * near, 0.],
            [0., 0., 0.],
            2.,
        ),
        (
            "from the side",
            [0., 1.5 * grazed.cos(), 1.5 * grazed.sin()],
            [0., 0., 0.],
            4.,
        ),
    ];
    for (name, at, to, most) in eyes {
        let eye = Eye::new(at, to);
        let view = eye.view();
        stage.drawing.make(&stage.device, &stage.queue, &[plain]);
        stage.draw(&view);
        let bright = stage.light();
        stage.drawing.make(
            &stage.device,
            &stage.queue,
            &[Matter {
                picture: Some(0),
                ..plain
            }],
        );
        let told = stage.until_all_hang(&view);
        let light = stage.light();
        let truth = many_rays(&eye, &picture, 8., 1., 16);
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
        let off = off / many as f32;
        println!(
            "{name}: {} pixels, off by {off:.2} of 255, {worst:.1} at the most; {:?} pages",
            many / 3,
            told.pictures
        );
        assert!(many > 3000 && off < most, "{name}: {off}");
    }
}
