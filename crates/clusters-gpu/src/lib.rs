//! Carries out a frame of `this_3d_clusters::gpu` through wgpu: the native twin of `web/src/virtual-geometry.js`. The programs, the
//! passes and what counts them are data that both read; here there are only the buffers, and the order.
mod pictures;
mod stood;

pub use pictures::{Album, Pages, Row};
use pictures::{FINEST, Gallery, Wall};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;
use stood::{Bones, Stood};
use this_3d_clusters::{CLUSTER, DEEPEST, EDITION, MAGIC, gpu};

/// Bytes of a view and of a thing, as `common.wgsl` lays them out.
const VIEW: u64 = 384;
/// The world as light will meet it once it is told to its end.
const NEXT: &str = "near, next";
const THING: usize = 112;
const MATTER: usize = 64;
const DRAWN: u64 = 64;
/// How many numbers the table has for a surface.
const TABLE: usize = 16;
const FRONT: u64 = 48;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused {
    /// Not a file of clusters, or not of an edition that is read here.
    File(usize),
    /// A tree that is deeper than a frame goes down.
    Deep(usize),
    /// More than the graphics processor takes in one buffer.
    Large { bytes: u64, most: u64 },
    /// More lamps than a pair of numbers has the bits to tell apart.
    Lamps(u32),
    /// More pages of the shadow than one texture is sure to hold.
    Pages(u32),
    /// More clusters around the eye than a pair of numbers can tell apart.
    Near(u32),
    /// More pages of pictures than one texture is sure to hold.
    Leaves(u32),
}
impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::File(k) => write!(
                f,
                "surface {k} is not a file of clusters that this edition reads"
            ),
            Self::Deep(k) => write!(f, "the tree of surface {k} is deeper than {DEEPEST}"),
            Self::Lamps(many) => write!(
                f,
                "there is no room for {many} lamps: {MOST_LAMPS} are the most"
            ),
            Self::Pages(many) => write!(
                f,
                "there is no room for {many} pages of the shadow: {MOST_PAGES} are the most"
            ),
            Self::Near(many) => write!(
                f,
                "there is no room for {many} clusters around the eye: {MOST_NEAR} are the most"
            ),
            Self::Leaves(many) => write!(
                f,
                "there is no room for {many} pages of pictures: {MOST_LEAVES} are the most"
            ),
            Self::Large { bytes, most } => {
                write!(
                    f,
                    "the surfaces are {bytes} bytes, and this graphics processor takes {most} at once"
                )
            }
        }
    }
}
impl std::error::Error for Refused {}

/// How many lamps, and how many things, a pair of numbers has the bits to tell apart.
const MOST_LAMPS: u32 = 576;
const MOST_THINGS: usize = 1 << 17;
/// How many pages of the shadow the largest texture holds that is sure to be had.
const MOST_PAGES: u32 = 2048;
/// How many clusters around the eye a word has the bits to tell apart, beside which parts of one are meant.
const MOST_NEAR: u32 = 1 << 15;
/// How many pages of pictures there may be: so many layers have a number that goes with what a cluster around the eye is told by.
const MOST_LEAVES: u32 = 127 * pictures::LAYER;

/// How many of each there is room for in a frame.
#[derive(Clone, Copy, Debug)]
pub struct Rooms {
    pub nodes: u32,
    pub clusters: u32,
    pub visible: u32,
    pub triangles: u32,
    /// Pages of the shadow, of 128 KB each.
    pub pages: u32,
    /// Of these, those that something that moves is laid over in a frame: each takes 64 KB more, from when anything moves first.
    pub moving: u32,
    /// Clusters that stand in the light of a page that is to be drawn.
    pub casts: u32,
    /// Lamps, by thirty-twos.
    pub lamps: u32,
    /// Vertices that bones carry, of all clusters that are drawn in a frame, 32 bytes each: they are carried once for whoever looks at them. Nothing
    /// is held for them if no surface bends.
    pub borne: u32,
    /// Clusters around the eye that light meets on its way from one surface to another, 2.5 KB each. Where there are more, that world is told
    /// more coarsely. Room alone holds nothing and compiles nothing: its buffers and programs come with the first view that asks for
    /// `View::bounced`, so a drawing that never does pays neither for them nor for making them.
    pub near: u32,
    /// Pages of the pictures that lie on surfaces, by forty-nines: as many as a view looks at and some more. They take 64 KB each where the
    /// device has `TEXTURE_COMPRESSION_BC`, and 177 KB otherwise.
    pub leaves: u32,
}
impl Default for Rooms {
    fn default() -> Self {
        Self {
            nodes: 1 << 16,
            clusters: 1 << 18,
            visible: 1 << 16,
            triangles: 1 << 21,
            pages: 1 << 10,
            moving: 768,
            casts: 1 << 17,
            lamps: 256,
            borne: 1 << 20,
            near: 0,
            leaves: 0,
        }
    }
}
impl Rooms {
    fn of(&self, name: &str) -> u32 {
        match name {
            "nodes" => self.nodes,
            "clusters" => self.clusters,
            "visible" => self.visible,
            "pages" => self.pages,
            "moving" => self.moving,
            "casts" => self.casts,
            "lamps" => self.lamps.next_multiple_of(32),
            "borne" => self.borne,
            "near" => self.near,
            "leaves" => self.leaves,
            _ => self.triangles,
        }
    }
}

/// A thing in the world: which surface, the first three rows of the matrix that puts it there, now and in the frame before, and
/// how much larger that makes it.
#[derive(Clone, Copy, Debug)]
pub struct Thing {
    pub surface: u32,
    pub rows: [f32; 12],
    /// None: where it stood in the last encoded frame.
    pub before: Option<[f32; 12]>,
    pub scale: f32,
    pub matter: u32,
    /// If its surface bends, where its bones begin among those that `Drawing::stand_so` is given: without them it stays at rest.
    pub bones: Option<u32>,
}

/// From where the world is looked at, and by what light. The matrices are column after column.
#[derive(Clone, Copy, Debug)]
pub struct View {
    pub clip: [f32; 16],
    /// `clip` of the frame before; none: that of the last `draw`.
    pub before: Option<[f32; 16]>,
    pub eye: [f32; 3],
    pub focal: f32,
    pub near: f32,
    pub fast: bool,
    pub fine: bool,
    /// Whether what stands in the way of the sun casts a shadow.
    pub shadow: bool,
    /// Whether the picture is told from many frames, each of which looks at another place within a pixel.
    pub steady: bool,
    /// Whether light goes on from what it falls on, through the world around the eye: `Rooms::near` has to have room for it. The first
    /// view that asks for it is the one that has its programs made and its buffers held.
    pub bounced: bool,
    /// Whether smooth surfaces show what is around them, in sight or not, where light goes on: the eye's way is followed from one of each two
    /// by two of their pixels.
    pub reflections: bool,
    /// Whether nothing is left to chance or to later frames: every pixel looks for the shadow of each lamp, and says which pages of pictures it
    /// looks at. For whoever takes a picture of it.
    pub whole: bool,
    /// Whether the frame before looked at something else altogether: nothing that was seen in it is of use.
    pub cut: bool,
    pub show: u32,
    pub sun: [f32; 4],
    pub sunlight: [f32; 4],
    pub above: [f32; 4],
    pub below: [f32; 4],
    pub behind: [f32; 4],
    pub environment: Environment,
}

/// What is behind all surfaces, what is between them and the eye, and how light becomes the colours of a screen: the `environment`
/// of a scene, with colours that are light as it is.
#[derive(Clone, Copy, Debug)]
pub struct Environment {
    pub sky: Sky,
    pub fog: Fog,
    /// How much brighter light is before it is shown, unless it is shown as it is.
    pub exposure: f32,
    pub tone: Tone,
}
#[derive(Clone, Copy, Debug, Default)]
pub enum Sky {
    /// `behind`, everywhere.
    #[default]
    Behind,
    /// From the horizon up to the zenith, and down to the ground.
    Gradient {
        zenith: [f32; 3],
        horizon: [f32; 3],
        ground: [f32; 3],
    },
    /// The light of the sun scattered by the air, with a few clouds.
    Day {
        sun_direction: [f32; 3],
        sun_intensity: f32,
        turbidity: f32,
    },
}
#[derive(Clone, Copy, Debug, Default)]
pub enum Fog {
    #[default]
    None,
    /// Nothing before the first distance, everything beyond the second.
    Linear {
        color: [f32; 3],
        near: f32,
        far: f32,
    },
    /// By the square of the distance.
    Dense { color: [f32; 3], density: f32 },
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tone {
    /// Light as it is: for whoever measures it.
    None,
    Linear,
    Reinhard,
    Aces,
    Neutral,
    Agx,
    /// As a photographer takes it: the lens opened, and white told, by what there is to be seen (`look.wgsl`). `exposure` is how much
    /// brighter than that it is to be.
    #[default]
    Photograph,
    /// Opt in to a highlight shoulder in AgX input stops, without changing metering or scene radiance.
    PhotographHdr,
}
impl Tone {
    pub const fn is_photographic(self) -> bool {
        matches!(self, Self::Photograph | Self::PhotographHdr)
    }
}
/// Whoever says nothing gets a photograph.
impl Default for Environment {
    fn default() -> Self {
        Self {
            tone: Tone::Photograph,
            ..Self::AS_IT_IS
        }
    }
}
impl Environment {
    /// Nothing but `behind`, and light shown as it is: for whoever measures it.
    pub const AS_IT_IS: Self = Self {
        sky: Sky::Behind,
        fog: Fog::None,
        exposure: 1.,
        tone: Tone::None,
    };
    fn kinds(&self) -> [u32; 3] {
        let sky = match self.sky {
            Sky::Behind => 0,
            Sky::Gradient { .. } => 1,
            Sky::Day { .. } => 2,
        };
        let fog = match self.fog {
            Fog::None => 0,
            Fog::Linear { .. } => 1,
            Fog::Dense { .. } => 2,
        };
        [sky, fog, self.tone as u32]
    }
    /// From the word 68 of a view on, as `common.wgsl` has it.
    fn tell(&self, put: &mut impl FnMut(usize, &[f32])) {
        put(71, &[self.exposure]);
        match self.sky {
            Sky::Behind => {}
            Sky::Gradient {
                zenith,
                horizon,
                ground,
            } => {
                put(72, &zenith);
                put(76, &horizon);
                put(80, &ground);
            }
            // As `crates/optics/src/air.rs` works it out.
            Sky::Day {
                sun_direction,
                sun_intensity,
                turbidity,
            } => {
                let long = sun_direction.iter().map(|x| x * x).sum::<f32>().sqrt();
                let [x, y, z] = sun_direction.map(|x| x / long);
                let below = (1.611_073_155_687_073_4 - f64::from(y.clamp(-1., 1.)).acos()) / 1.5;
                let bright = 1000. * (1. - (-below).exp()).max(0.);
                put(72, &[x, y, z, bright as f32]);
                let strength = f64::from(sun_intensity).max(0.1);
                let molecules = [
                    5.804_542_996_261_093e-6,
                    1.356_291_141_984_563_5e-5,
                    3.026_590_246_882_487_6e-5,
                ];
                put(76, &molecules.map(|x: f64| (x * strength) as f32));
                let hazy = 0.434 * 0.2 * f64::from(turbidity) * 10e-18 * 0.005;
                let haze = [
                    1.839_991_851_443_397_8e14,
                    2.779_802_391_966_052_8e14,
                    4.079_047_954_386_109_4e14,
                ];
                put(80, &haze.map(|x: f64| (x * hazy) as f32));
            }
        }
        match self.fog {
            Fog::None => {}
            Fog::Linear { color, near, far } => {
                put(84, &[color[0], color[1], color[2], near, far]);
            }
            Fog::Dense { color, density } => put(84, &[color[0], color[1], color[2], density]),
        }
    }
}

/// What a thing is made of: colours are light as it is, and not as a screen is told of it.
#[derive(Clone, Copy, Debug)]
pub struct Matter {
    pub base_color: [f32; 3],
    pub roughness: f32,
    /// Less than nothing if lamps tell the light that it gives: then it shines by as much for whoever sees it, and lights nothing.
    pub emissive: [f32; 3],
    pub metallic: f32,
    pub ior: f32,
    /// Which of the pictures that the surfaces were dressed in lies on it, if one does: it says by how much of each of these there is at a
    /// place.
    pub picture: Option<u32>,
}
impl Default for Matter {
    fn default() -> Self {
        Self {
            base_color: [0.8; 3],
            roughness: 1.,
            emissive: [0.; 3],
            metallic: 0.,
            ior: 1.5,
            picture: None,
        }
    }
}

/// Optional stone detail for a material. Use `None` with [`Drawing::make_with_stone`]
/// for surfaces that keep their ordinary appearance.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stone {
    size: f32,
    relief: f32,
    world: bool,
}

impl Stone {
    /// The width of a cell in metres, relief strength and whether the pattern
    /// is fixed in world coordinates. Validate scene numbers before rounding to f32.
    pub fn new(
        size: impl Into<f64>,
        relief: impl Into<f64>,
        world: bool,
    ) -> Result<Self, &'static str> {
        let (size, relief) = (size.into(), relief.into());
        if !(0.001..=1000.).contains(&size) {
            return Err("stone.size must be between 0.001 and 1000 metres");
        }
        if !(0.0..=1.).contains(&relief) {
            return Err("stone.relief must be between 0 and 1");
        }
        Ok(Self {
            size: size as f32,
            relief: relief as f32,
            world,
        })
    }
}

/// What shines besides the sun, named as in a scene.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lamp {
    pub position: [f32; 3],
    /// Light as it is, which `intensity` makes so many times as strong.
    pub color: [f32; 3],
    pub intensity: f32,
    /// From where on there is nothing of it; 0: it goes on for ever.
    pub distance: f32,
    pub decay: f32,
    /// None shines all around.
    pub cone: Option<Cone>,
    /// Half as wide as what shines: the edges of its shadow are as soft.
    pub radius: f32,
    pub casts_shadow: bool,
}
/// Which way a lamp shines, half the angle that it shines in, in degrees, and in how much of that it fades.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cone {
    pub direction: [f32; 3],
    pub angle: f32,
    pub penumbra: f32,
}
impl Default for Lamp {
    fn default() -> Self {
        Self {
            position: [0.; 3],
            color: [1.; 3],
            intensity: 1.,
            distance: 0.,
            decay: 2.,
            cone: None,
            radius: 0.,
            casts_shadow: false,
        }
    }
}
impl Lamp {
    fn stands(&self, before: Option<&Self>) -> bool {
        before.is_some_and(|other| {
            (self.position, self.distance, self.casts_shadow)
                == (other.position, other.distance, other.casts_shadow)
        })
    }
    /// As `lamps.wgsl` lays it out.
    fn words(&self, stands: bool) -> [u32; 16] {
        let (along, ends, full) = self.cone.map_or(([0.; 3], -2., -2.), |cone| {
            let long = cone.direction.iter().map(|x| x * x).sum::<f32>().sqrt();
            let cos = |degrees: f32| degrees.to_radians().cos();
            (
                cone.direction.map(|x| x / long),
                cos(cone.angle),
                cos(cone.angle * (1. - cone.penumbra)),
            )
        });
        let far = if self.distance > 0. {
            self.distance
        } else {
            1e18
        };
        let [x, y, z] = self.position;
        let [r, g, b] = self.color.map(|c| c * self.intensity);
        let numbers = [
            x,
            y,
            z,
            far,
            r,
            g,
            b,
            self.decay,
            along[0],
            along[1],
            along[2],
            ends,
            full,
            self.radius,
        ];
        let mut words = [0; 16];
        for (word, x) in words.iter_mut().zip(numbers) {
            *word = x.to_bits();
        }
        words[14] = u32::from(self.casts_shadow) | (u32::from(!stands) << 1);
        words
    }
}

/// What a frame counted.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Told {
    pub nodes: u32,
    pub clusters: u32,
    pub late: [u32; 2],
    pub visible: [u32; 2],
    pub triangles: [u32; 2],
    /// Pages of the shadow that were drawn, and how many clusters stood in their light.
    pub shadow: [u32; 2],
    /// Pages that wait for another frame, which has room for them: until then a coarser one is looked at, if there is any.
    pub waiting: u32,
    /// By how many levels the shadow of the sun is coarser than it should be, and those of the lamps are, for there is no room for more pages.
    pub shadow_coarser: [f32; 2],
    /// Clusters around the eye that light met on its way, when they were told last.
    pub near: u32,
    /// Pages of pictures that hang, and those that are on their way; and how many of those that the last frame looked at whose answer is
    /// back did not hang: a coarser one was looked at instead.
    pub pictures: [u32; 3],
    /// How many times as coarsely as they should be pictures are looked at, for want of room for all pages of them: 1 is as finely as that.
    pub coarser: f32,
    /// Which of `Rooms` was too small, by its name: such a frame lacks something.
    pub short: Vec<String>,
}

struct Program {
    group: wgpu::BindGroupLayout,
    pipeline: Pipeline,
    fewer: Fewer,
    /// And for each sort of pixels alone, if they are sorted: which sort that is, and the programs that light it.
    sorts: Vec<(usize, Fewer)>,
}
/// A program without what a frame may have nothing of, and what that is.
type Fewer = Vec<(Vec<String>, Pipeline)>;
/// The one for a frame that `has` this and that: the first that was made without nothing of it.
fn first_without(fewer: &Fewer, has: impl Fn(&str) -> bool) -> Option<&Pipeline> {
    let own = (fewer.iter()).find(|(without, _)| !without.iter().any(|what| has(what)));
    own.map(|(_, pipeline)| pipeline)
}
impl Program {
    fn of(&self, has: impl Fn(&str) -> bool) -> &Pipeline {
        first_without(&self.fewer, has).unwrap_or(&self.pipeline)
    }
}
enum Pipeline {
    Compute(wgpu::ComputePipeline),
    Render(wgpu::RenderPipeline),
}

struct Screen {
    /// What is drawn, and the screen that it is told to.
    size: [u32; 2],
    outer: [u32; 2],
    /// How many pixels wide the tiles are that light which goes on is looked for in, and how many there are.
    tile: u32,
    tiles: [u32; 2],
    /// The same of the blocks whose pixels find out together how much of each lamp gets there.
    block: u32,
    blocks: [u32; 2],
    /// Of some there are two: a frame draws on one and looks at the other.
    textures: BTreeMap<String, Vec<wgpu::Texture>>,
    pyramid: wgpu::Buffer,
    /// Which tiles have pixels of each sort, and how many tiles there are.
    sorted: wgpu::Buffer,
    sorted_tiles: u64,
    /// The bindings of each step of each pass, for even frames and for odd ones.
    groups: [Vec<Vec<Option<wgpu::BindGroup>>>; 4],
}
impl Screen {
    fn texture(&self, name: &str, turn: usize) -> wgpu::TextureView {
        let own = &self.textures[name];
        own[turn.min(own.len() - 1)].create_view(&wgpu::TextureViewDescriptor::default())
    }
}
fn format_of(told: &Value) -> wgpu::TextureFormat {
    match text(told) {
        "r32uint" => wgpu::TextureFormat::R32Uint,
        "depth32float" => wgpu::TextureFormat::Depth32Float,
        "rgba16float" => wgpu::TextureFormat::Rgba16Float,
        "rg16float" => wgpu::TextureFormat::Rg16Float,
        "rg8unorm" => wgpu::TextureFormat::Rg8Unorm,
        "rgba32uint" => wgpu::TextureFormat::Rgba32Uint,
        "rg32uint" => wgpu::TextureFormat::Rg32Uint,
        "rgba8unorm" => wgpu::TextureFormat::Rgba8Unorm,
        "rgba8unorm-srgb" => wgpu::TextureFormat::Rgba8UnormSrgb,
        "r8unorm" => wgpu::TextureFormat::R8Unorm,
        "bc7-rgba-unorm-srgb" => wgpu::TextureFormat::Bc7RgbaUnormSrgb,
        "bc5-rg-unorm" => wgpu::TextureFormat::Bc5RgUnorm,
        "bc4-r-unorm" => wgpu::TextureFormat::Bc4RUnorm,
        other => panic!("{other} is no format that this crate was built with"),
    }
}

pub struct Drawing {
    frame: Value,
    programs: BTreeMap<String, Program>,
    /// That of the screen a frame ends on, and whether any surface bends: what a program is made with, for those made late.
    format: wgpu::TextureFormat,
    bends: bool,
    /// Whether light has been asked to go on: until then the world it meets has neither programs nor buffers.
    lit: bool,
    /// How a program looks a texture up: between its pixels, or at each as it is.
    smooth: wgpu::Sampler,
    nearest: wgpu::Sampler,
    levels: wgpu::Sampler,
    /// Textures that are the same whatever is drawn.
    sheets: BTreeMap<String, wgpu::Texture>,
    /// How many frames there were, and by what matrix the last was drawn and how far all was put aside in it.
    count: u32,
    last: Option<([f32; 16], [f32; 2])>,
    common: wgpu::BindGroupLayout,
    buffers: BTreeMap<String, wgpu::Buffer>,
    shared: Option<wgpu::BindGroup>,
    beginning: wgpu::Buffer,
    counts: wgpu::Buffer,
    /// The buffers that count: their name, where they are in what they begin with, and how long they are.
    begins: Vec<(String, u64, u64)>,
    screen: Option<Screen>,
    fresh: bool,
    /// Whether the last complete frame used bounced light and reflections.
    previous_lighting: [bool; 2],
    /// What stands there, and what its surfaces hang on.
    stood: Stood,
    bones: Vec<Bones>,
    /// The lamps, those of the last frame, and whether any of them stands elsewhere now.
    shining: Vec<Lamp>,
    seen: Vec<Lamp>,
    turned: bool,
    room_for_lamps: u32,
    room_for_pages: u32,
    room_for_moving: u32,
    room_for_borne: u32,
    /// For how many frames nothing has moved.
    calm: u32,
    room_for_near: u32,
    /// Whether pixels are sorted by what their surfaces have: where a drawing may have what only some of them have.
    sorted: bool,
    room_for_leaves: u32,
    /// What things are made of, and the pictures that lie on them.
    made: Vec<(Matter, Option<Stone>)>,
    gallery: Option<Gallery>,
    /// The world as light meets it on its way from one surface to another, or nothing, once anything in it is another.
    near: Option<Near>,
    /// Opt-in static WHOLE reference. Never set by ordinary Drawing::new.
    gi_v2_static: Option<Vec<u32>>,
    gi_v2_draining: bool,
    /// Which of its two buffers is the one that light meets: the other is told meanwhile.
    world: usize,
    until: usize,
}

/// Where the eye was when that world was last told, how large something looked then, in which frame that was, and how many times it has
/// been told; which part of it comes next, if it is not told to its end; and whether anything in it stands elsewhere since.
struct Near {
    eye: [f64; 3],
    focal: f64,
    count: u32,
    many: u32,
    next: Option<u32>,
    stale: bool,
}
/// What a frame tells of it: whether it begins anew, with which part it goes on, whether that is all of them at once, and whether it is the
/// last one.
#[derive(Clone, Copy)]
struct Telling {
    begins: bool,
    part: u32,
    all: bool,
    ends: bool,
}
/// How many clusters of it a frame tells at the most, if it has time.
const TOLD_AT_ONCE: u32 = 1024;
/// For how many frames nothing has to have changed in it, for what changes then to be told at once.
const CALM: u32 = 16;

fn bytes(words: &[u32]) -> Vec<u8> {
    words.iter().flat_map(|w| w.to_le_bytes()).collect()
}
fn whole(value: &Value) -> u64 {
    value.as_u64().expect("a whole number of the frame")
}
fn text(value: &Value) -> &str {
    value.as_str().expect("a name of the frame")
}
fn list(value: &Value) -> &[Value] {
    value.as_array().expect("a list of the frame")
}
fn pairs(value: &Value) -> impl Iterator<Item = (&String, &Value)> {
    value.as_object().expect("a table of the frame").iter()
}

fn buffer(device: &wgpu::Device, label: &str, size: u64, more: wgpu::BufferUsages) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size: size.next_multiple_of(4).max(16),
        usage: more | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    })
}

fn stored(read_only: bool) -> wgpu::BindingType {
    wgpu::BindingType::Buffer {
        ty: wgpu::BufferBindingType::Storage { read_only },
        has_dynamic_offset: false,
        min_binding_size: None,
    }
}

impl Drawing {
    /// Everything that does not depend on what is looked at. `format` is that of the screen that a frame ends on.
    pub fn new(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        surfaces: &[&[u32]],
        format: wgpu::TextureFormat,
        rooms: Rooms,
    ) -> Result<Self, Refused> {
        let frame: Value =
            serde_json::from_str(gpu::FRAME).expect("the frame that this crate was built with");
        let apart = whole(&frame["apart"]);
        // All surfaces in one buffer, after a table that says of each what is asked most often, where its parts begin, and how far its coarsest
        // clusters are off. Each begins where four numbers do: what is read together is read as one.
        let mut table = Vec::with_capacity(TABLE * surfaces.len());
        let mut begins = Vec::with_capacity(surfaces.len());
        let mut words = (TABLE * surfaces.len()) as u64;
        for (k, surface) in surfaces.iter().enumerate() {
            if surface.len() < 32 || surface[0] != MAGIC || surface[1] != EDITION {
                return Err(Refused::File(k));
            }
            if surface[11] > DEEPEST {
                return Err(Refused::Deep(k));
            }
            let Some(clusters) = surface.get(surface[4] as usize..surface[6] as usize) else {
                return Err(Refused::File(k));
            };
            let clusters = clusters.as_chunks::<CLUSTER>().0;
            let rough = clusters.iter().map(|own| own[3] & 0xffff).max();
            let at = words as u32;
            begins.push(words);
            table.extend([2, 4, 6].map(|part| at.wrapping_add(surface[part])));
            table.extend([surface[8], surface[10], rough.unwrap_or(0), surface[23], 0]);
            table.extend([surface[16], surface[17], surface[18], 0]);
            table.extend([surface[20], surface[21], surface[22], 0]);
            words += (surface.len() as u64).next_multiple_of(4);
        }
        let bends = surfaces.iter().any(|own| own[24] > 0);
        let rooms = Rooms {
            borne: if bends { rooms.borne } else { 0 },
            ..rooms
        };
        let most = device.limits().max_storage_buffer_binding_size;
        if 4 * words > most {
            return Err(Refused::Large {
                bytes: 4 * words,
                most,
            });
        }
        if rooms.of("lamps") > MOST_LAMPS {
            return Err(Refused::Lamps(rooms.lamps));
        }
        if rooms.pages > MOST_PAGES {
            return Err(Refused::Pages(rooms.pages));
        }
        if rooms.near > MOST_NEAR {
            return Err(Refused::Near(rooms.near));
        }
        if rooms.leaves > MOST_LEAVES {
            return Err(Refused::Leaves(rooms.leaves));
        }
        let storage = wgpu::BufferUsages::STORAGE;
        let mut buffers = BTreeMap::new();
        let held = buffer(device, "words", 4 * words, storage);
        queue.write_buffer(&held, 0, &bytes(&table));
        for (surface, at) in surfaces.iter().zip(&begins) {
            // In parts, so that a copy of it is never held twice.
            for (k, part) in surface.chunks(1 << 22).enumerate() {
                queue.write_buffer(&held, 4 * (at + ((k as u64) << 22)), &bytes(part));
            }
        }
        buffers.insert("words".to_string(), held);
        buffers.insert(
            "view".to_string(),
            buffer(device, "view", VIEW, wgpu::BufferUsages::UNIFORM),
        );
        let corners = 12 * u64::from(rooms.triangles);
        buffers.insert(
            "corners".to_string(),
            buffer(
                device,
                "corners",
                corners,
                storage | wgpu::BufferUsages::INDEX,
            ),
        );

        let table: Vec<u32> = list(&frame["table"])
            .iter()
            .map(|x| (x.as_f64().expect("a number of the frame") as f32).to_bits())
            .collect();
        let held = buffer(
            device,
            "table",
            4 * table.len() as u64,
            storage | wgpu::BufferUsages::UNIFORM,
        );
        queue.write_buffer(&held, 0, &bytes(&table));
        buffers.insert("table".to_string(), held);
        buffers.insert(
            "matters".to_string(),
            matters(device, queue, &[(Matter::default(), None)], None),
        );
        // Where each page of a picture hangs, and which are looked at: as many as there are, once there are any.
        for name in ["leaves", "asked"] {
            buffers.insert(name.to_string(), buffer(device, name, 0, storage));
        }
        let features = device.features();
        let how = if features.contains(wgpu::Features::TEXTURE_COMPRESSION_BC) {
            "pressed"
        } else {
            "plain"
        };
        let long = if rooms.leaves > 0 {
            whole(&frame["hang"][how]["bytes"]) * whole(&frame["hang"]["together"])
        } else {
            0
        };
        buffers.insert("laid".to_string(), buffer(device, "laid", long, storage));
        for (name, own) in pairs(&frame["buffers"]) {
            let each = own.get("each").map_or(1, |of| rooms.of(text(of)));
            let head = own.get("head").map_or(0, whole);
            // What only some frames have to do with comes with the first of them: what moves, and the world light meets on its way,
            // which no frame has until a view asks for light to go on.
            let unlit = ["each", "if"]
                .iter()
                .any(|of| own.get(of).is_some_and(|only| text(only) == "near"));
            let lacks = unlit
                || (own.get("if"))
                    .is_some_and(|only| text(only) == "restless" || rooms.of(text(only)) == 0);
            let size = if each == 0 || lacks {
                0
            } else {
                4 * (head + whole(&own["words"]) * u64::from(each))
            };
            buffers.insert(name.clone(), buffer(device, name, size, storage));
            if own.get("twice").is_some() {
                buffers.insert(NEXT.to_string(), buffer(device, NEXT, size, storage));
            }
        }

        // The lists, one after the other in one buffer; what counts them, and what each count begins with.
        let mut first = BTreeMap::new();
        for (of, names, each) in [("lists", &LISTS[..], 8), ("drawn", &DRAWINGS[..], DRAWN)] {
            let mut long = 0;
            for name in names {
                first.insert(*name, long);
                long += rooms.of(text(&frame[of][*name]));
            }
            buffers.insert(
                of.to_string(),
                buffer(device, of, each * u64::from(long), storage),
            );
        }
        let amount = |word: &Value| -> u32 {
            if let Some(n) = word.as_u64() {
                return n as u32;
            }
            if let Some(name) = word.get("first") {
                return first[text(name)];
            }
            rooms.of(room_of(&frame, text(&word["room"])))
        };
        let (mut begins, mut start) = (Vec::new(), Vec::new());
        for (name, slots) in pairs(&frame["tallies"]) {
            let at = 4 * start.len() as u64;
            for slot in list(slots) {
                let from = start.len();
                start.extend(list(slot).iter().map(amount));
                start.resize(from + (apart / 4) as usize, 0);
            }
            let size = 4 * start.len() as u64 - at;
            buffers.insert(
                name.clone(),
                buffer(device, name, size, storage | wgpu::BufferUsages::INDIRECT),
            );
            begins.push((name.clone(), at, size));
        }
        let told = 4 * start.len() as u64;
        let beginning = buffer(device, "what counts begin with", told, storage);
        queue.write_buffer(&beginning, 0, &bytes(&start));
        let counts = buffer(device, "counts", told, storage);

        let common = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("common"),
            entries: &[0, 1, 2].map(|binding| wgpu::BindGroupLayoutEntry {
                binding,
                visibility: wgpu::ShaderStages::COMPUTE | wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: if binding == 0 {
                    wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    }
                } else {
                    stored(true)
                },
                count: None,
            }),
        });
        let formats = |name: &str| match name {
            "screen" => format,
            _ => format_of(&frame["textures"][name]["format"]),
        };
        let knows = Knows::new(
            &frame,
            vec![("PICTURES", rooms.leaves > 0), ("BENDS", bends)],
        );
        let sorted = !knows.sorts.is_empty();
        let has_room = |own: &str| match own {
            "sorts" => sorted,
            own => rooms.of(own) > 0,
        };
        // What there is no room for is never carried out, and what light goes on by is not made until a view asks for it: room for
        // the world around the eye is not yet a frame that looks through it.
        let programs = pairs(&frame["programs"])
            .filter(|(_, told)| told.get("room").is_none_or(|own| text(own) != "near"))
            .filter(|(_, told)| (told.get("room")).is_none_or(|own| has_room(text(own))))
            .filter(|(_, told)| told.get("if").is_none_or(|own| text(own) == how))
            .map(|(name, told)| {
                (
                    name.clone(),
                    program(device, name, told, &common, formats, &knows),
                )
            })
            .collect();
        let smooth = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("smooth"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..wgpu::SamplerDescriptor::default()
        });
        let nearest = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("nearest"),
            ..wgpu::SamplerDescriptor::default()
        });
        // Between two levels too.
        let levels = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("levels"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..wgpu::SamplerDescriptor::default()
        });
        let sheets = pairs(&frame["sheets"])
            .map(|(name, told)| {
                let wide = whole(&told["wide"]) as u32;
                let many = rooms.of(text(&told["each"])).max(1);
                let across = whole(&told["across"]) as u32;
                // In rows on one layer, or on as many as that takes.
                let layers = told.get("of").map(|of| whole(of) as u32);
                let size = match layers {
                    Some(of) => [of, of, many.div_ceil(across * across)],
                    None => [wide * across, wide * many.div_ceil(across), 1],
                };
                let format = if layers.is_some() && how == "pressed" {
                    format_of(&told["pressed"])
                } else {
                    format_of(&told["format"])
                };
                let made = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(name),
                    size: wgpu::Extent3d {
                        width: size[0],
                        height: size[1],
                        depth_or_array_layers: size[2],
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: if layers.is_none() {
                        wgpu::TextureUsages::STORAGE_BINDING
                    } else {
                        wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC
                    } | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                });
                (name.clone(), made)
            })
            .collect();
        let room_for_lamps = rooms.of("lamps");
        queue.write_buffer(&buffers["lamps"], 0, &bytes(&[room_for_lamps, 0]));
        for name in ["near", NEXT] {
            queue.write_buffer(&buffers[name], 0, &bytes(&[rooms.near]));
        }
        Ok(Self {
            programs,
            format,
            bends,
            lit: false,
            smooth,
            nearest,
            levels,
            sheets,
            count: 0,
            last: None,
            common,
            buffers,
            shared: None,
            beginning,
            counts,
            begins,
            screen: None,
            fresh: true,
            previous_lighting: [false; 2],
            stood: Stood::new(),
            bones: surfaces.iter().map(|own| Bones::read(own)).collect(),
            shining: Vec::new(),
            seen: Vec::new(),
            turned: false,
            room_for_lamps,
            room_for_pages: rooms.pages,
            room_for_moving: rooms.moving,
            room_for_borne: rooms.borne,
            calm: u32::MAX,
            room_for_near: rooms.near,
            sorted,
            room_for_leaves: rooms.leaves,
            made: vec![(Matter::default(), None)],
            gallery: None,
            near: None,
            gi_v2_static: None,
            gi_v2_draining: false,
            world: 0,
            until: usize::MAX,
            frame,
        })
    }

    /// What things are made of. A thing begins at its `matter` in this list, and its surface says which of those that follow each
    /// of its parts is made of.
    ///
    /// # Panics
    /// If one of them has a picture that the surfaces were not dressed in.
    pub fn make(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, list: &[Matter]) {
        let plain: Vec<_> = list.iter().map(|&m| (m, None)).collect();
        self.replace_matters(device, queue, plain);
    }

    /// Like [`Self::make`], with optional stone detail for each material. The
    /// stone modulates any picture on the material.
    pub fn make_with_stone(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        list: &[(Matter, Option<Stone>)],
    ) {
        self.replace_matters(device, queue, list.to_vec());
    }

    fn replace_matters(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        list: Vec<(Matter, Option<Stone>)>,
    ) {
        assert!(self.gi_v2_static.is_none(), "static GI scene is sealed");
        let held = matters(device, queue, &list, self.gallery.as_ref());
        self.buffers.insert("matters".to_string(), held);
        self.made = list;
        self.near = None;
        self.bind(device);
    }

    /// The pictures that lie on surfaces from now on, by which matters name them. Their pages are read beside the frames, as they are looked
    /// at; the coarsest of each is asked for at once, and until it is there a surface has the colour of its matter.
    ///
    /// # Panics
    /// If there is no room for pages.
    pub fn dress(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, pages: impl Pages) {
        assert!(self.gi_v2_static.is_none(), "static GI scene is sealed");
        assert!(
            self.room_for_leaves > 0,
            "pictures are told by pages, and `Rooms::leaves` has no room for them"
        );
        let pictures = pages.pictures().iter();
        let many = (pictures.map(|own| u64::from(own.shelf.pages()))).sum::<u64>();
        for (name, words) in [("leaves", many), ("asked", many.div_ceil(32))] {
            let held = buffer(device, name, 4 * words, wgpu::BufferUsages::STORAGE);
            self.buffers.insert(name.to_string(), held);
        }
        let computes = |name: &str| {
            let program = &self.programs[name];
            let Pipeline::Compute(pipeline) = &program.pipeline else {
                unreachable!("a program that computes");
            };
            (pipeline.clone(), program.group.clone())
        };
        let held = |name: &str| self.buffers[name].clone();
        let pressed = self.programs.contains_key("press");
        let wall = Wall {
            open: computes("open"),
            lay: computes(if pressed { "press" } else { "spread_out" }),
            laid: held("laid"),
            sheets: self.sheets.clone(),
            leaves: held("leaves"),
            asked: held("asked"),
        };
        let room = self.room_for_leaves;
        let mut gallery = Gallery::new(device, queue, &self.frame, wall, room, Arc::new(pages));
        gallery.begin();
        self.gallery = Some(gallery);
        let list = std::mem::take(&mut self.made);
        self.replace_matters(device, queue, list);
    }
    /// How many pages of pictures are on their way.
    pub fn waiting(&self) -> usize {
        self.gallery.as_ref().map_or(0, Gallery::waiting)
    }
    /// How many bytes of the graphics processor pictures take, however many there are and however large: the squares that their pages hang on,
    /// what they are hung with, and where each of them is.
    pub fn bytes_of_pictures(&self) -> u64 {
        let sheets =
            ["colors", "leans", "grains", "hollows"].map(|name| bytes_of(&self.sheets[name]));
        let buffers = ["laid", "leaves", "asked"].map(|name| self.buffers[name].size());
        let more = self.gallery.as_ref().map_or(0, Gallery::bytes);
        sheets.iter().chain(&buffers).sum::<u64>() + more
    }
    /// Pages that could not be read, and why: something coarser stays in their place.
    pub fn lost(&self) -> &[(u32, String)] {
        self.gallery.as_ref().map_or(&[], |own| &own.lost)
    }

    /// In pixels of the screen. Of each side of it, `share` is drawn: the rest is told by the frames before, if a view is steady.
    pub fn resize(&mut self, device: &wgpu::Device, width: u32, height: u32, share: f64) {
        let outer = [width, height];
        let size = outer.map(|side| ((f64::from(side) * share).round() as u32).clamp(1, side));
        if (self.screen.as_ref()).is_some_and(|s| s.outer == outer && s.size == size) {
            return;
        }
        assert!(self.gi_v2_static.is_none(), "static GI viewport is sealed");
        let [width, height] = size;
        // As many ways are gone whatever is drawn, or nearly: a tile is as large as that makes it, and no smaller than there is room for.
        let ways = whole(&self.frame["ways"]) as f64;
        let side = |ways: f64| (f64::from(width) * f64::from(height) / ways).sqrt();
        let tile = side(ways).round().max(side(1.3 * ways).ceil()) as u32;
        let tiles = size.map(|side| side.div_ceil(tile));
        let [mut block, most] = ["least", "most"].map(|of| whole(&self.frame["blocks"][of]) as u32);
        while width.div_ceil(block) * height.div_ceil(block) > most {
            block *= 2;
        }
        let blocks = size.map(|side| side.div_ceil(block));
        let textures = pairs(&self.frame["textures"]).map(|(name, told)| {
            let is = |what: &str| told.get(what).is_some_and(|own| own == true);
            // What light goes on by is one pixel until a view asks for it: full-sized and never written, it would be read as it
            // happened to be made, for shade looks into it whether light goes on or not.
            let lacking = told
                .get("if")
                .is_some_and(|own| own == "fewer" && size == outer || own == "near" && !self.lit);
            let [width, height] = if lacking {
                [1, 1]
            } else if is("outer") {
                outer
            } else if is("tiles") {
                tiles
            } else if is("halves") {
                size.map(|side| side.div_ceil(2))
            } else {
                size
            };
            let make = |_| {
                device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(name),
                    size: wgpu::Extent3d {
                        width,
                        height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: format_of(&told["format"]),
                    usage: if is("tiles") || is("halves") {
                        wgpu::TextureUsages::STORAGE_BINDING
                    } else {
                        wgpu::TextureUsages::RENDER_ATTACHMENT
                    } | wgpu::TextureUsages::TEXTURE_BINDING
                        | wgpu::TextureUsages::COPY_SRC,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                })
            };
            let many = if is("twice") { 2 } else { 1 };
            (name.clone(), (0..many).map(make).collect())
        });
        let textures = textures.collect();
        let boxes: u64 = (1..=10)
            .map(|k| u64::from(width.div_ceil(1 << k)) * u64::from(height.div_ceil(1 << k)))
            .sum();
        let wide = whole(&self.frame["sorts"]["wide"]) as u32;
        let sorted_tiles = u64::from(width.div_ceil(wide) * height.div_ceil(wide));
        let sorts = if self.sorted {
            1 << list(&self.frame["sorts"]["of"]).len()
        } else {
            0
        };
        let screen = Screen {
            size,
            outer,
            tile,
            tiles,
            block,
            blocks,
            textures,
            pyramid: buffer(device, "pyramid", 4 * boxes, wgpu::BufferUsages::STORAGE),
            sorted: buffer(
                device,
                "sorted",
                4 * sorts * sorted_tiles,
                wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::VERTEX,
            ),
            sorted_tiles,
            groups: [const { Vec::new() }; 4],
        };
        self.screen = Some(screen);
        self.bind(device);
        self.fresh = true;
        self.last = None;
    }

    /// Whether anything moves or did of late: then its shadow is apart from that of what stands. One frame more, to see that nothing does.
    fn is_restless(&self) -> bool {
        u64::from(self.calm) < whole(&self.frame["rest"]) + 2
    }

    /// Gives each step what it is to be given, once all of it is there.
    fn bind(&mut self, device: &wgpu::Device) {
        let Some(mut screen) = self.screen.take() else {
            return;
        };
        if self.buffers.contains_key("fronts") {
            screen.groups = [0, 1, 2, 3].map(|k| {
                let bound = |told: &Value| self.bound(device, &screen, told, k % 2, k / 2);
                let passes = list(&self.frame["passes"]).iter();
                let groups = passes.map(|pass| match pass.get("compute") {
                    Some(steps) => list(steps).iter().map(bound).collect(),
                    None => vec![bound(&pass["render"])],
                });
                groups.collect()
            });
        }
        self.screen = Some(screen);
    }

    fn bound(
        &self,
        device: &wgpu::Device,
        screen: &Screen,
        step: &Value,
        turn: usize,
        world: usize,
    ) -> Option<wgpu::BindGroup> {
        let name = text(&step["program"]);
        let program = self.programs.get(name)?;
        let views: BTreeMap<&String, wgpu::TextureView> = pairs(&step["binds"])
            .filter_map(|(binding, what)| {
                if let Some(name) = what.get("sheet") {
                    let layers = self.frame["sheets"][text(name)].get("of").is_some();
                    let all = wgpu::TextureViewDescriptor {
                        dimension: layers.then_some(wgpu::TextureViewDimension::D2Array),
                        ..Default::default()
                    };
                    return Some((binding, self.sheets[text(name)].create_view(&all)));
                }
                let before = what.get("before").is_some();
                let turn = if before { 1 - turn } else { turn };
                let view = screen.texture(text(what.get("texture")?), turn);
                Some((binding, view))
            })
            .collect();
        let entries: Vec<_> = pairs(&step["binds"])
            .map(|(binding, what)| wgpu::BindGroupEntry {
                binding: binding.parse().expect("the number of a binding"),
                resource: if let Some(view) = views.get(binding) {
                    wgpu::BindingResource::TextureView(view)
                } else if let Some(how) = what.get("sampler") {
                    wgpu::BindingResource::Sampler(match text(how) {
                        "nearest" => &self.nearest,
                        "levels" => &self.levels,
                        _ => &self.smooth,
                    })
                } else {
                    let name = text(&what["buffer"]);
                    wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                        buffer: match name {
                            "pyramid" => &screen.pyramid,
                            "sorted" => &screen.sorted,
                            // The two change places each time that the one that is told is whole.
                            "near" if what.get("next").is_some() == (self.world == world) => {
                                &self.buffers[NEXT]
                            }
                            name => &self.buffers[name],
                        },
                        offset: what.get("offset").map_or(0, whole),
                        size: what
                            .get("size")
                            .and_then(|size| whole(size).try_into().ok()),
                    })
                },
            })
            .collect();
        Some(device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some(name),
            layout: &program.group,
            entries: &entries,
        }))
    }

    /// What stands in the world from now on. A thing is known by its place in the list: where it was before is where it stood in
    /// the last encoded frame, unless `before` says otherwise.
    pub fn stand(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, things: &[Thing]) {
        self.stand_so(device, queue, things, &[]);
    }
    /// The same, with the bones of those that bend: twelve numbers for each, the rows of a matrix, where it carries what is at rest along the axes
    /// of its surface. `Thing::bones` says where in this list those of a thing begin.
    pub fn stand_so(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        things: &[Thing],
        bones: &[[f32; 12]],
    ) {
        assert!(self.gi_v2_static.is_none(), "static GI scene is sealed");
        assert!(
            things.len() <= MOST_THINGS,
            "there is no room for more than {MOST_THINGS} things"
        );
        self.stood.stand(things, bones, &self.bones);
        let told = self.stood.bytes();
        if (self.buffers.get("things")).is_none_or(|b| b.size() < told.len() as u64) {
            let held = buffer(
                device,
                "things",
                told.len() as u64,
                wgpu::BufferUsages::STORAGE,
            );
            self.buffers.insert("things".to_string(), held);
            // And behind them what bones carry, of all that is drawn: where the vertices of each cluster begin, and where each of them is and was.
            let borne = if self.room_for_borne > 0 {
                let drawn = self.buffers["drawn"].size() / DRAWN;
                16 * drawn.div_ceil(4) + 32 * u64::from(self.room_for_borne)
            } else {
                0
            };
            let fronts = FRONT * (told.len() / THING) as u64 + borne;
            let held = buffer(device, "fronts", fronts, wgpu::BufferUsages::STORAGE);
            self.buffers.insert("fronts".to_string(), held);
            self.shared = None;
            self.bind(device);
        }
        if let Some(near) = &mut self.near
            && (self.stood.anew || self.stood.moved || self.stood.changed)
        {
            near.stale = true;
        }
        queue.write_buffer(&self.buffers["things"], 0, &told);
    }

    /// What shines besides the sun. A lamp is known by its place in the list.
    pub fn shine(&mut self, queue: &wgpu::Queue, lamps: &[Lamp]) {
        assert!(self.gi_v2_static.is_none(), "static GI scene is sealed");
        assert!(
            lamps.len() <= self.room_for_lamps as usize,
            "there is room for {} lamps, and not for {}",
            self.room_for_lamps,
            lamps.len()
        );
        // The shadow of one is another if it stands elsewhere, reaches as far as it did not, or casts one only now.
        self.turned = (lamps.iter().enumerate()).any(|(k, lamp)| !lamp.stands(self.seen.get(k)));
        self.shining = lamps.to_vec();
        self.tell_lamps(queue, &self.seen);
    }
    fn tell_lamps(&self, queue: &wgpu::Queue, before: &[Lamp]) {
        let mut words = vec![0_u32; 16];
        words[0] = self.room_for_lamps;
        words[1] = self.shining.len() as u32;
        for (k, lamp) in self.shining.iter().enumerate() {
            words.extend(lamp.words(lamp.stands(before.get(k))));
        }
        queue.write_buffer(&self.buffers["lamps"], 0, &bytes(&words));
    }

    /// What a frame tells of the world as light meets it on its way from one surface to another. It is told anew when anything in it stands
    /// elsewhere, when the eye has gone on, and now and then, for it makes the best of its room: a part in each frame, for all at once takes as
    /// long as the rest of it. Until then light meets the one before. All at once come the first ones, what is seen from quite another place, and
    /// what changes after a time of rest.
    fn telling(&mut self, view: &View, count: u32) -> Option<Telling> {
        let parts = self.parts();
        let eye = view.eye.map(f64::from);
        let focal = f64::from(view.focal);
        let mut all = true;
        if let Some(own) = &mut self.near {
            let gone = (0..3)
                .map(|k| eye[k] - own.eye[k])
                .fold(0., |sum, x| sum + x * x);
            let calm = count.wrapping_sub(own.count);
            let far = gone > 64. || view.cut;
            let due = own.stale
                || gone > 1.
                || calm >= 240
                || (focal - own.focal).abs() > 0.1 * own.focal;
            all = own.many < 8 || far || own.stale && own.next.is_none() && calm >= CALM;
            if let Some(part) = own.next.filter(|_| !all) {
                let ends = part + 1 == parts;
                own.next = (!ends).then_some(part + 1);
                return Some(Telling {
                    begins: false,
                    part,
                    all: false,
                    ends,
                });
            }
            if !all && !due {
                return None;
            }
        }
        let ends = all || parts == 1;
        self.near = Some(Near {
            eye,
            focal,
            count,
            many: self.near.as_ref().map_or(0, |own| own.many) + 1,
            next: (!ends).then_some(1),
            stale: false,
        });
        Some(Telling {
            begins: true,
            part: 0,
            all,
            ends,
        })
    }
    fn static_gi_key(view: &View) -> Vec<u32> {
        let mut key = Vec::new();
        for array in [
            view.clip.as_slice(),
            view.eye.as_slice(),
            &[view.focal, view.near],
            view.sun.as_slice(),
            view.sunlight.as_slice(),
            view.above.as_slice(),
            view.below.as_slice(),
            view.behind.as_slice(),
        ] {
            key.extend(array.iter().map(|x| x.to_bits()));
        }
        let mut environment = [0u32; 96];
        view.environment.tell(&mut |at, values| {
            for (dst, x) in environment[at..].iter_mut().zip(values) {
                *dst = x.to_bits();
            }
        });
        environment[68..71].copy_from_slice(&view.environment.kinds());
        key.extend(environment[68..89].iter().copied());
        key.extend([
            u32::from(view.fast),
            u32::from(view.fine),
            u32::from(view.shadow),
            u32::from(view.steady),
            u32::from(view.bounced),
            u32::from(view.reflections),
            u32::from(view.whole),
            u32::from(view.cut),
            view.show,
            u32::from(view.before.is_some()),
        ]);
        key
    }

    /// Explicit static WHOLE experimental reference. Warm up the exact scene first,
    /// supply its canonical SHA-256 receipt words, then do not mutate it (including
    /// via raw buffers). No ordinary draw activates this path. No dynamic reprojection.
    pub fn enable_static_gi_v2(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        view: &View,
        scene: [u32; 8],
    ) -> Result<(), &'static str> {
        if self.gi_v2_static.is_some() || scene == [0; 8] {
            return Err("static GI already started or missing scene receipt");
        }
        if !view.whole
            || !view.bounced
            || view.reflections
            || view.steady
            || view.cut
            || view.before.is_some()
            || view.show != 0
        {
            return Err("static GI requires WHOLE, bounced, fixed camera, no reflections/debug");
        }
        if self.until < list(&self.frame["passes"]).len()
            || self.fresh
            || self.stood.moved
            || self.turned
            || self.is_restless()
            || self.waiting() != 0
            || !self.lost().is_empty()
            || self
                .gallery
                .as_ref()
                .is_some_and(|g| g.crowded || g.lacking != 0)
            || self.screen.as_ref().is_none_or(|s| s.size != s.outer)
            || self.near.as_ref().is_none_or(|n| {
                n.many < 8
                    || n.next.is_some()
                    || n.stale
                    || n.eye != view.eye.map(f64::from)
                    || n.focal != f64::from(view.focal)
            })
        {
            return Err("static GI warmup incomplete");
        }
        let epoch = self
            .count
            .checked_add(1)
            .ok_or("static GI epoch exhausted")?;
        let abi = &self.frame["staticGiV2"];
        let size = 4 * whole(&abi["words"]);
        let header_at = whole(&abi["headerAt"]);
        let limits = device.limits();
        if whole(&abi["version"]) != 2
            || self.buffers["glow"].size() != 4 * header_at
            || size > limits.max_buffer_size
            || size > limits.max_storage_buffer_binding_size
        {
            return Err("static GI buffer ABI or device limit");
        }
        // New zero-initialized storage, so no old cache is admitted as V2.
        let glow = buffer(
            device,
            "glow static GI v2",
            size,
            wgpu::BufferUsages::STORAGE,
        );
        let mut header = [0u32; 16];
        header[..8].copy_from_slice(&[
            0x444c4947,
            2,
            whole(&abi["slotWords"]) as u32,
            whole(&abi["tiles"]) as u32,
            epoch,
            0,
            0,
            0,
        ]);
        header[8..].copy_from_slice(&scene);
        queue.write_buffer(&glow, 4 * header_at, &bytes(&header));
        self.buffers.insert("glow".to_string(), glow);
        self.gi_v2_static = Some(Self::static_gi_key(view));
        self.bind(device);
        Ok(())
    }

    /// Stop new static GI admissions without cancelling or truncating any pending path.
    pub fn drain_static_gi_v2(&mut self) -> Result<(), &'static str> {
        if self.gi_v2_static.is_none() {
            return Err("static GI is not active");
        }
        self.gi_v2_draining = true;
        Ok(())
    }

    fn parts(&self) -> u32 {
        self.room_for_near.div_ceil(TOLD_AT_ONCE).max(1)
    }

    /// The world light meets on its way from one surface to another, held and made ready: with the first view that asks for light to
    /// go on, and never before. Until then its buffers are the least a binding takes and its programs do not exist, however much room
    /// `Rooms::near` was given.
    fn light(&mut self, device: &wgpu::Device, queue: &wgpu::Queue) {
        if self.lit {
            return;
        }
        self.lit = true;
        let storage = wgpu::BufferUsages::STORAGE;
        for (name, own) in pairs(&self.frame["buffers"]) {
            let unlit = ["each", "if"]
                .iter()
                .any(|of| own.get(of).is_some_and(|only| text(only) == "near"));
            if !unlit {
                continue;
            }
            let each = own.get("each").map_or(1, |of| {
                if text(of) == "near" {
                    self.room_for_near
                } else {
                    1
                }
            });
            let head = own.get("head").map_or(0, whole);
            let size = 4 * (head + whole(&own["words"]) * u64::from(each));
            self.buffers
                .insert(name.clone(), buffer(device, name, size, storage));
            if own.get("twice").is_some() {
                self.buffers
                    .insert(NEXT.to_string(), buffer(device, NEXT, size, storage));
            }
        }
        for name in ["near", NEXT] {
            queue.write_buffer(&self.buffers[name], 0, &bytes(&[self.room_for_near]));
        }
        let knows = Knows::new(
            &self.frame,
            vec![
                ("PICTURES", self.room_for_leaves > 0),
                ("BENDS", self.bends),
            ],
        );
        let format = self.format;
        let formats = |name: &str| match name {
            "screen" => format,
            _ => format_of(&self.frame["textures"][name]["format"]),
        };
        for (name, told) in pairs(&self.frame["programs"]) {
            if told.get("room").is_some_and(|own| text(own) == "near") {
                let made = program(device, name, told, &self.common, formats, &knows);
                self.programs.insert(name.clone(), made);
            }
        }
        // What was one pixel for want of a view that asks is now as large as the screen has it.
        if let Some(screen) = &mut self.screen {
            let size = screen.size;
            for (name, told) in pairs(&self.frame["textures"]) {
                if told.get("if").is_none_or(|own| own != "near") {
                    continue;
                }
                let halves = size.map(|side| side.div_ceil(2));
                let many = if told.get("twice").is_some() { 2 } else { 1 };
                let made = (0..many)
                    .map(|_| {
                        device.create_texture(&wgpu::TextureDescriptor {
                            label: Some(name),
                            size: wgpu::Extent3d {
                                width: halves[0],
                                height: halves[1],
                                depth_or_array_layers: 1,
                            },
                            mip_level_count: 1,
                            sample_count: 1,
                            dimension: wgpu::TextureDimension::D2,
                            format: format_of(&told["format"]),
                            usage: wgpu::TextureUsages::STORAGE_BINDING
                                | wgpu::TextureUsages::TEXTURE_BINDING
                                | wgpu::TextureUsages::COPY_SRC,
                            view_formats: &[],
                            texture_binding_view_dimension: None,
                        })
                    })
                    .collect();
                screen.textures.insert(name.clone(), made);
            }
        }
        self.bind(device);
    }

    /// Writes a frame of `view` into `encoder`, that ends on `screen`. `times` says where a pass writes when it began and ended.
    ///
    /// # Panics
    /// If light is to go on and there is no room for the world around the eye.
    pub fn draw<'a>(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        view: &View,
        target: &wgpu::TextureView,
        times: impl Fn(&str) -> Option<(&'a wgpu::QuerySet, u32)>,
    ) {
        let gi_v2 = self.gi_v2_static.is_some();
        if let Some(key) = &self.gi_v2_static {
            assert_eq!(key, &Self::static_gi_key(view), "static GI view changed");
            assert!(
                self.count < u32::MAX,
                "static GI frame generation exhausted"
            );
        }
        assert!(
            !view.bounced || self.room_for_near > 0,
            "light goes on through the world around the eye, and `Rooms::near` has no room for it"
        );
        if view.bounced {
            self.light(device, queue);
        }
        // A frame that is not carried out whole (see `only`) leaves what the next one has to know as it was: its shadows have seen nothing move.
        let full = self.until >= list(&self.frame["passes"]).len();
        // What moved in the last frame has come to rest, unless it was told to move on.
        if self.stood.moved && self.stood.drawn {
            self.stood.settle();
            queue.write_buffer(&self.buffers["things"], 0, &self.stood.bytes());
        }
        self.stood.drawn = full;
        self.calm = if self.stood.moved {
            0
        } else {
            self.calm.saturating_add(u32::from(full))
        };
        let restless = self.is_restless();
        if restless && self.buffers["aside"].size() < 1 << 16 {
            let own = &self.frame["buffers"]["aside"];
            let each = u64::from(self.room_for_moving);
            let size = 4 * (whole(&own["head"]) + whole(&own["words"]) * each);
            let own = buffer(device, "aside", size, wgpu::BufferUsages::STORAGE);
            self.buffers.insert("aside".to_string(), own);
            self.bind(device);
        }
        // So have the lamps.
        if full {
            if self.turned && self.seen == self.shining {
                self.turned = false;
                self.tell_lamps(queue, &self.seen);
            }
            self.seen.clone_from(&self.shining);
        }
        let parts = self.parts();
        let telling = if view.bounced && !gi_v2 {
            self.telling(view, self.count + 1)
        } else {
            None
        };
        let screen = self
            .screen
            .as_ref()
            .expect("a screen that was given its size");
        let mut words = [0_u32; (VIEW / 4) as usize];
        let mut put = |at: usize, numbers: &[f32]| {
            for (word, x) in words[at..].iter_mut().zip(numbers) {
                *word = x.to_bits();
            }
        };
        // Within a pixel, another place each time: as far as numbers of two and three go around it before they come back.
        let turn = (self.count % 2) as usize;
        let place = self.count % 16 + 1;
        let aside = if view.steady {
            [halton(place, 2) - 0.5, halton(place, 3) - 0.5]
        } else {
            [0.; 2]
        };
        let mut clip = view.clip;
        for column in clip.as_chunks_mut::<4>().0 {
            column[0] += 2. * aside[0] / screen.size[0] as f32 * column[3];
            column[1] -= 2. * aside[1] / screen.size[1] as f32 * column[3];
        }
        let told = view.before.map(|before| (before, [0.; 2]));
        let before = told.or(self.last).unwrap_or((clip, aside));
        put(0, &clip);
        put(16, &before.0);
        put(64, &aside);
        put(66, &before.1);
        put(32, &view.eye);
        put(35, &[view.focal]);
        put(38, &[view.near]);
        put(44, &view.sun);
        put(48, &view.sunlight);
        put(52, &view.above);
        put(56, &view.below);
        put(60, &view.behind);
        view.environment.tell(&mut put);
        put(89, &[self.gallery.as_ref().map_or(1., |own| own.finer)]);
        let part = telling.map_or(0, |own| own.part);
        put(90, &[parts as f32, part as f32]);
        [words[68], words[69], words[70]] = view.environment.kinds();
        words[36..38].copy_from_slice(&screen.size);
        words[39] = self.stood.things();
        let lighting = [view.bounced, view.bounced && view.reflections];
        let known = !view.cut && !self.fresh && lighting == self.previous_lighting;
        words[40] = u32::from(view.fast && !self.fresh)
            | (u32::from(known) << 6)
            | (u32::from(view.fine) << 1)
            | (u32::from(self.stood.anew) << 3)
            | (u32::from(!view.shadow) << 4)
            | (u32::from(view.steady) << 5)
            | (u32::from(view.bounced) << 7)
            | (u32::from(view.whole) << 8)
            | (u32::from(view.bounced && view.reflections) << 9)
            | (u32::from(gi_v2) * whole(&self.frame["staticGiV2"]["flag"]) as u32)
            | (u32::from(self.gi_v2_draining)
                * whole(&self.frame["staticGiV2"]["drainFlag"]) as u32);
        // A frame that comes after others that knew of what it shows looks for the shadow of one lamp at each pixel, and no other does.
        let by_each = words[40] & 0x170 != 0x60;
        words[41] = view.show;
        words[42..44].copy_from_slice(&screen.outer);
        self.last = Some((clip, aside));
        self.count += 1;
        words[92..94].copy_from_slice(&screen.tiles);
        words[94..96].copy_from_slice(&[screen.tile, self.count]);
        if full {
            self.previous_lighting = lighting;
            self.fresh = false;
            self.stood.anew = false;
        }
        let told = bytes(&words);
        queue.write_buffer(&self.buffers["view"], 0, &told);
        let shared = self.shared.get_or_insert_with(|| {
            let entries: Vec<_> = ["view", "words", "things"]
                .iter()
                .zip(0..)
                .map(|(&name, binding)| wgpu::BindGroupEntry {
                    binding,
                    resource: self.buffers[name].as_entire_binding(),
                })
                .collect();
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("common"),
                layout: &self.common,
                entries: &entries,
            })
        });
        if !gi_v2 && let Some(own) = &mut self.gallery {
            own.listen(device);
            own.hang(queue, encoder, shared, self.count);
        }
        let dressed = self.gallery.is_some();
        let lamps = self.shining.len() as u32;
        if lamps > 0 {
            // What pixels find out about them they tell by blocks: as small ones as there is room for.
            let told = bytes(&[screen.block, screen.blocks[0]]);
            queue.write_buffer(&self.buffers["lamps"], 8, &told);
        }
        let goes_on = view.bounced;
        // Whoever wants to see what no picture shows has it from the program that does for all pixels.
        let by_sort = self.sorted && view.show == 0;
        let asked = |only: &str| match only {
            "lamps" => lamps > 0,
            "all" => screen.size == screen.outer,
            "fewer" => screen.size != screen.outer,
            "near" => telling.is_some_and(|own| own.begins),
            "mirrored" => goes_on && view.reflections,
            "gi_v2" => goes_on && gi_v2,
            "gi_legacy" => goes_on && !gi_v2,
            "photographed" => view.environment.tone.is_photographic(),
            "unfold" => telling.is_some(),
            "dressed" => dressed,
            "sorted" => by_sort,
            "tried" => lamps > 0 && view.steady,
            "every" => by_each,
            "some" => !by_each,
            "each" => lamps > 0 && by_each,
            "one" => lamps > 0 && !by_each,
            "restless" => restless,
            _ => goes_on,
        };
        for (name, at, size) in &self.begins {
            // What only some frames count stays as it was in the others.
            if pairs(&self.frame["seldom"])
                .any(|(only, names)| !asked(only) && list(names).iter().any(|of| text(of) == name))
            {
                continue;
            }
            encoder.copy_buffer_to_buffer(
                &self.beginning,
                *at,
                &self.buffers[name],
                0,
                Some(*size),
            );
        }
        if telling.is_some_and(|own| own.begins) {
            // How much coarser the world has to be for its room is learnt from one to the next.
            let [from, to] = ["near", NEXT].map(|name| &self.buffers[name]);
            encoder.copy_buffer_to_buffer(from, 0, to, 0, Some(64));
        }
        let wanted = |of: &Value| of.get("if").is_none_or(|only| asked(text(only)));
        // Of a program that was also made without what this frame has nothing of, that one.
        let has = |what: &str| match what {
            "LAMPS" => lamps > 0,
            "EACH" => by_each,
            "SHOWS" => view.show > 0,
            _ => true,
        };
        let passes = list(&self.frame["passes"]).iter().enumerate();
        for (k, pass) in passes.take(self.until) {
            if !wanted(pass) {
                continue;
            }
            let name = text(&pass["name"]);
            let groups = &screen.groups[turn + 2 * self.world][k];
            let when = times(name);
            if let Some(steps) = pass.get("compute") {
                let mut compute = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some(name),
                    timestamp_writes: when.map(|(query_set, k)| wgpu::ComputePassTimestampWrites {
                        query_set,
                        beginning_of_pass_write_index: Some(k),
                        end_of_pass_write_index: Some(k + 1),
                    }),
                });
                compute.set_bind_group(0, &*shared, &[]);
                for (step, group) in list(steps).iter().zip(groups) {
                    let by_lamps =
                        |key: &str| step.get(key).and_then(Value::as_str) == Some("lamps");
                    if !wanted(step) || lamps == 0 && ["times", "high"].into_iter().any(by_lamps) {
                        continue;
                    }
                    let Pipeline::Compute(pipeline) = self.programs[text(&step["program"])].of(has)
                    else {
                        unreachable!("a program that computes");
                    };
                    compute.set_pipeline(pipeline);
                    compute.set_bind_group(1, group.as_ref(), &[]);
                    if let Some(indirect) = step.get("indirect") {
                        let from = &self.buffers[text(&indirect["buffer"])];
                        compute.dispatch_workgroups_indirect(from, whole(&indirect["offset"]));
                    } else if let Some(groups) = step.get("groups") {
                        compute.dispatch_workgroups(whole(&groups[0]) as u32, 1, 1);
                    } else if step["times"] == "lumps" {
                        let all = telling.is_some_and(|own| own.all);
                        let each = self.room_for_near.div_ceil(parts);
                        compute.dispatch_workgroups(each, 1, if all { parts } else { 1 });
                    } else if step["times"] == "blocks" {
                        let [across, down] = screen.blocks;
                        compute.dispatch_workgroups(across, down, 1);
                    } else {
                        let by = step["by"].as_u64().unwrap_or(1) as u32;
                        let times = text(&step["times"]);
                        if times == "pixels" || times == "tiles" {
                            let [w, h] = if times == "tiles" {
                                screen.tiles
                            } else {
                                screen.size
                            };
                            // Across and down, where that is not the same.
                            let apart =
                                |k: usize| step["by"][k].as_u64().map_or(by, |by| by as u32);
                            compute.dispatch_workgroups(
                                w.div_ceil(apart(0)),
                                h.div_ceil(apart(1)),
                                step.get("deep").map_or(1, whole) as u32,
                            );
                        } else if by_lamps("times") {
                            let each = whole(&step["each"]) as u32;
                            compute.dispatch_workgroups((lamps * each).div_ceil(by), 1, 1);
                        } else {
                            let high = if by_lamps("high") {
                                lamps
                            } else {
                                step.get("high").map_or(1, whole) as u32
                            };
                            compute.dispatch_workgroups(self.stood.things().div_ceil(by), high, 1);
                        }
                    }
                }
                drop(compute);
                if name == "near, unfold" && telling.is_some_and(|own| own.ends) {
                    // From here on light meets this one.
                    self.world = 1 - self.world;
                    let [a, b] = ["near", NEXT].map(|name| self.buffers.remove(name));
                    self.buffers.extend(
                        [("near", b), (NEXT, a)]
                            .into_iter()
                            .filter_map(|(name, own)| Some((name.to_string(), own?))),
                    );
                }
                continue;
            }
            let told = &pass["render"];
            let load = told.get("load").and_then(Value::as_bool).unwrap_or(false);
            let colors: Vec<_> = list(&told["color"])
                .iter()
                .map(|name| match text(name) {
                    "screen" => (target.clone(), wgpu::Color::BLACK),
                    "seen" => {
                        let nobody = f64::from(u32::MAX);
                        let clear = wgpu::Color {
                            r: nobody,
                            g: 0.,
                            b: 0.,
                            a: 0.,
                        };
                        (screen.texture("seen", turn), clear)
                    }
                    name => (screen.texture(name, turn), wgpu::Color::BLACK),
                })
                .collect();
            let depth = screen.texture("depth", turn);
            let attachments: Vec<_> = colors
                .iter()
                .map(|(view, clear)| {
                    Some(wgpu::RenderPassColorAttachment {
                        view,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: if load {
                                wgpu::LoadOp::Load
                            } else {
                                wgpu::LoadOp::Clear(*clear)
                            },
                            store: wgpu::StoreOp::Store,
                        },
                    })
                })
                .collect();
            let mut render = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some(name),
                color_attachments: &attachments,
                depth_stencil_attachment: told.get("depth").map(|_| {
                    wgpu::RenderPassDepthStencilAttachment {
                        view: &depth,
                        depth_ops: Some(wgpu::Operations {
                            load: if load {
                                wgpu::LoadOp::Load
                            } else {
                                wgpu::LoadOp::Clear(0.)
                            },
                            store: wgpu::StoreOp::Store,
                        }),
                        stencil_ops: None,
                    }
                }),
                timestamp_writes: when.map(|(query_set, k)| wgpu::RenderPassTimestampWrites {
                    query_set,
                    beginning_of_pass_write_index: Some(k),
                    end_of_pass_write_index: Some(k + 1),
                }),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            render.set_bind_group(0, &*shared, &[]);
            render.set_bind_group(1, groups[0].as_ref(), &[]);
            let program = &self.programs[text(&told["program"])];
            if let Some(sorted) = told.get("sorted").filter(|_| by_sort) {
                // Each sort of pixels by a program of its own, in those tiles that have some of it.
                let long = 4 * screen.sorted_tiles;
                for (sort, fewer) in &program.sorts {
                    let Some(Pipeline::Render(pipeline)) = first_without(fewer, has) else {
                        unreachable!("a program for each sort");
                    };
                    let from = *sort as u64 * long;
                    render.set_pipeline(pipeline);
                    render.set_vertex_buffer(0, screen.sorted.slice(from..from + long));
                    render.draw_indirect(
                        &self.buffers[text(&sorted["counts"])],
                        *sort as u64 * whole(&self.frame["apart"]),
                    );
                }
                continue;
            }
            let Pipeline::Render(pipeline) = program.of(has) else {
                unreachable!("a program that draws");
            };
            render.set_pipeline(pipeline);
            if let Some(indirect) = told.get("indirect") {
                let corners = &self.buffers[text(&told["indices"]["buffer"])];
                render.set_index_buffer(corners.slice(..), wgpu::IndexFormat::Uint32);
                render.draw_indexed_indirect(
                    &self.buffers[text(&indirect["buffer"])],
                    whole(&indirect["offset"]),
                );
            } else {
                render.draw(0..whole(&told["corners"]) as u32, 0..1);
            }
        }
        for (name, at, size) in &self.begins {
            encoder.copy_buffer_to_buffer(&self.buffers[name], 0, &self.counts, *at, Some(*size));
        }
        if !gi_v2 && let Some(own) = &mut self.gallery {
            own.look(encoder, self.count);
        }
    }

    /// What the passes of a frame are called, in order.
    pub fn passes(&self) -> Vec<&str> {
        let passes = list(&self.frame["passes"]).iter();
        passes.map(|pass| text(&pass["name"])).collect()
    }

    /// Carries out the first so many passes of a frame and no more, for whoever measures what each of them takes.
    pub fn only(&mut self, passes: usize) {
        assert!(self.gi_v2_static.is_none(), "static GI frame cannot be cut");
        self.until = passes;
        self.near = None;
    }

    /// The buffers and textures of a frame, for whoever wants to look at them.
    pub fn buffer(&self, name: &str) -> Option<&wgpu::Buffer> {
        self.buffers.get(name)
    }
    pub fn seen(&self) -> Option<&wgpu::Texture> {
        self.screen.as_ref().map(|s| &s.textures["seen"][0])
    }
    pub fn depth(&self) -> Option<&wgpu::Texture> {
        self.screen.as_ref().map(|s| &s.textures["depth"][0])
    }
    /// What the last frame drew on, by the name that it has there.
    pub fn texture(&self, name: &str) -> Option<&wgpu::Texture> {
        let own = self.screen.as_ref()?.textures.get(name)?;
        own.get(self.count.wrapping_sub(1) as usize % own.len())
    }

    /// The clusters that the last frame drew, each by its thing and by its number: `told` is what was counted of it. They are in
    /// order, for in which one they were chosen is not said.
    pub fn chosen(&self, device: &wgpu::Device, queue: &wgpu::Queue, told: &Told) -> Vec<[u32; 2]> {
        let bytes = read(device, queue, &self.buffers["drawn"]);
        let word = |at: usize| {
            u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
        };
        let each = DRAWN as usize;
        let half = bytes.len() / each / DRAWINGS.len();
        let own = |k: usize| (k * half..).take(told.visible[k] as usize);
        let mut out: Vec<[u32; 2]> = own(0)
            .chain(own(1))
            .map(|k| [word(k * each + 24), word(k * each + 28)])
            .collect();
        out.sort_unstable();
        out
    }

    /// What the last frame counted. Waits for it.
    pub fn tell(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> Told {
        let bytes = read(device, queue, &self.counts);
        let words: Vec<u32> = bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| u32::from_le_bytes(*b))
            .collect();
        let apart = whole(&self.frame["apart"]) as usize / 4;
        let slots = |name: &str| -> Vec<&[u32]> {
            let (_, at, size) = self
                .begins
                .iter()
                .find(|b| b.0 == name)
                .expect("what counts something");
            words[(*at / 4) as usize..((at + size) / 4) as usize]
                .chunks(apart)
                .collect()
        };
        let sum = |name: &str| slots(name).iter().map(|s| s[3]).sum::<u32>();
        let (chosen, drawing) = (slots("chosen"), slots("drawing"));
        let mut short: Vec<String> = Vec::new();
        for (name, _, _) in self.begins.iter().filter(|(name, _, _)| name != "never") {
            for (own, begins) in slots(name).iter().zip(list(&self.frame["tallies"][name])) {
                let (many, room) = if name == "drawing" { (5, 6) } else { (3, 5) };
                // What has room for all that there can be has none that anybody says.
                let Some(of) = begins[room].get("room") else {
                    continue;
                };
                let of = room_of(&self.frame, text(of)).to_string();
                if own[many] > own[room] && !short.contains(&of) {
                    short.push(of);
                }
            }
        }
        if self.gallery.as_ref().is_some_and(|own| own.crowded) {
            short.push("leaves".into());
        }
        short.sort();
        Told {
            nodes: sum("even") + sum("odd"),
            clusters: sum("clusters") + sum("later clusters"),
            late: [sum("later nodes"), sum("later clusters")],
            visible: [chosen[0][3], chosen[1][3]],
            triangles: [drawing[0][0] / 3, drawing[1][0] / 3],
            shadow: [
                sum("fresh pages").min(self.room_for_pages) + slots("parted pages")[0][1],
                sum("casting"),
            ],
            waiting: slots("fresh pages")[0][7],
            shadow_coarser: [0, 16]
                .map(|by| (slots("fresh pages")[0][6] >> by & 0xffff) as f32 / 256.),
            near: slots("lumps")[0][3],
            pictures: (self.gallery.as_ref()).map_or([0; 3], |own| {
                [own.hanging(), own.waiting(), own.lacking].map(|many| many as u32)
            }),
            coarser: (self.gallery.as_ref()).map_or(1., |own| own.finer / FINEST),
            short,
        }
    }
}

/// How many bytes a texture takes, with all its levels.
fn bytes_of(own: &wgpu::Texture) -> u64 {
    let each = u64::from(own.format().block_copy_size(None).unwrap_or(4));
    let (wide, high) = own.format().block_dimensions();
    let blocks = u64::from(own.width().div_ceil(wide)) * u64::from(own.height().div_ceil(high));
    blocks * each * u64::from(own.depth_or_array_layers())
}

/// The `k`th of the numbers that fill the way from 0 to 1 evenly, by the digits of `k` in a base (Halton 1960).
fn halton(mut k: u32, base: u32) -> f32 {
    let (mut share, mut sum) = (1., 0.);
    while k > 0 {
        share /= base as f32;
        sum += share * (k % base) as f32;
        k /= base;
    }
    sum
}

/// Which of `Rooms` a list has: its own, if it is none of the lists.
fn room_of<'a>(frame: &'a Value, name: &'a str) -> &'a str {
    let of = frame["lists"].get(name).or(frame["drawn"].get(name));
    of.map_or(name, text)
}

fn packed_matters(list: &[(Matter, Option<Stone>)], gallery: Option<&Gallery>) -> Vec<u8> {
    let size = MATTER * list.len().max(1);
    let mut bytes = Vec::with_capacity(size);
    for &(own, stone) in list {
        let [r, g, b] = own.base_color;
        let [x, y, z] = own.emissive;
        for v in [r, g, b, own.roughness, x, y, z, own.metallic, own.ior] {
            bytes.extend(v.to_le_bytes());
        }
        let picture = own.picture.map(|k| {
            let all = gallery.map_or(&[][..], Gallery::pictures);
            all.get(k as usize).unwrap_or_else(|| {
                panic!("there are {} pictures, and none of number {k}", all.len())
            })
        });
        let told = picture.map_or([0; 3], |held| {
            [
                held.first,
                pictures::sides(held),
                u32::from_le_bytes(held.mean),
            ]
        });
        for word in told {
            bytes.extend(word.to_le_bytes());
        }
        let grain = stone.map_or([0.; 4], |s| [s.size, s.relief, f32::from(s.world), 0.]);
        for v in grain {
            bytes.extend(v.to_le_bytes());
        }
    }
    bytes.resize(size, 0);
    bytes
}

fn matters(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    list: &[(Matter, Option<Stone>)],
    gallery: Option<&Gallery>,
) -> wgpu::Buffer {
    let bytes = packed_matters(list, gallery);
    let held = buffer(
        device,
        "matters",
        bytes.len() as u64,
        wgpu::BufferUsages::STORAGE,
    );
    queue.write_buffer(&held, 0, &bytes);
    held
}

/// The lists in the order in which the frame has them: a JSON object of Rust has lost it.
const LISTS: [&str; 5] = [
    "nodes, even steps",
    "nodes, odd steps",
    "nodes, later",
    "clusters",
    "clusters, later",
];
const DRAWINGS: [&str; 2] = ["drawn", "drawn, later"];

/// What a drawing may have of what takes its time in a program wherever that is told of, whether there is any of it or not; and the sorts of
/// pixels that there may be by it, each as the bits of what they have: none, where all are of one.
struct Knows<'a> {
    of: Vec<(&'a str, bool)>,
    by: Vec<&'a str>,
    sorts: Vec<usize>,
}
impl<'a> Knows<'a> {
    fn new(frame: &'a Value, of: Vec<(&'a str, bool)>) -> Self {
        let by: Vec<_> = list(&frame["sorts"]["of"]).iter().map(text).collect();
        let is_known = |what: &str| of.iter().any(|&(own, known)| own == what && known);
        let may_be = |sort: &usize| {
            (by.iter().enumerate()).all(|(bit, what)| sort >> bit & 1 == 0 || is_known(what))
        };
        let sorts: Vec<_> = (0..1 << by.len()).filter(may_be).collect();
        let sorts = if sorts.len() > 1 { sorts } else { Vec::new() };
        Self { of, by, sorts }
    }
    /// What a program is made with: all of it that there may be, or what one sort of pixels has; and without this and that.
    fn told<'b>(&'b self, sort: Option<usize>, without: &'b [String]) -> Vec<(&'b str, f64)> {
        let own = |&(what, known): &(&'b str, bool)| {
            let bit = self.by.iter().position(|own| *own == what);
            let is_there = match (sort, bit) {
                (Some(sort), Some(bit)) => sort >> bit & 1 == 1,
                _ => known,
            };
            (what, f64::from(u8::from(is_there)))
        };
        (self.of.iter().map(own))
            .chain(sort.map(|_| ("SORTED", 1.)))
            .chain(without.iter().map(|what| (what.as_str(), 0.)))
            .collect()
    }
}

fn program(
    device: &wgpu::Device,
    name: &str,
    told: &Value,
    common: &wgpu::BindGroupLayout,
    formats: impl Fn(&str) -> wgpu::TextureFormat,
    knows: &Knows<'_>,
) -> Program {
    let code: Vec<&str> = list(&told["modules"])
        .iter()
        .map(|module| {
            gpu::MODULES
                .iter()
                .find(|(name, _)| *name == text(module))
                .expect("a module that this crate was built with")
                .1
        })
        .collect();
    let source = wgpu::ShaderModuleDescriptor {
        label: Some(name),
        source: wgpu::ShaderSource::Wgsl(code.join("\n").into()),
    };
    // A loop is counted as it goes, unless it is known to end, and that takes longer than what is done in it.
    let checks = wgpu::ShaderRuntimeChecks {
        force_loop_bounding: false,
        ..wgpu::ShaderRuntimeChecks::checked()
    };
    // SAFETY: the programs are those that this crate was built with, and each of their loops ends, whatever a file says: it goes to a
    // number that it is given before it begins, or takes the bits of a word away one by one. All else is checked as ever.
    let module = unsafe { device.create_shader_module_trusted(source, checks) };
    let laid = |format| wgpu::BindingType::StorageTexture {
        access: wgpu::StorageTextureAccess::WriteOnly,
        format,
        view_dimension: wgpu::TextureViewDimension::D2,
    };
    let entry = &told["entry"];
    let draws = entry.is_array();
    let entries: Vec<_> = pairs(&told["binds"])
        .map(|(binding, kind)| wgpu::BindGroupLayoutEntry {
            binding: binding.parse().expect("the number of a binding"),
            visibility: if draws {
                wgpu::ShaderStages::VERTEX_FRAGMENT
            } else {
                wgpu::ShaderStages::COMPUTE
            },
            ty: match text(kind) {
                "read" => stored(true),
                "write" => stored(false),
                "uniform" => wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                "sampler" => wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                "nearest" => wgpu::BindingType::Sampler(wgpu::SamplerBindingType::NonFiltering),
                "laid" => laid(wgpu::TextureFormat::R32Uint),
                "told" => laid(wgpu::TextureFormat::Rgba32Uint),
                "pairs" => laid(wgpu::TextureFormat::Rg32Uint),
                "shines" => laid(wgpu::TextureFormat::Rgba16Float),
                own => wgpu::BindingType::Texture {
                    sample_type: match own {
                        "depth" => wgpu::TextureSampleType::Depth,
                        "numbers" => wgpu::TextureSampleType::Uint,
                        _ => wgpu::TextureSampleType::Float { filterable: true },
                    },
                    view_dimension: if text(kind) == "layers" {
                        wgpu::TextureViewDimension::D2Array
                    } else {
                        wgpu::TextureViewDimension::D2
                    },
                    multisampled: false,
                },
            },
            count: None,
        })
        .collect();
    let group = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some(name),
        entries: &entries,
    });
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(name),
        bind_group_layouts: &[Some(common), Some(&group)],
        immediate_size: 0,
    });
    // As it stands, and without what a frame may have nothing of; and never with what this drawing has nothing of. For one sort of pixels
    // alone, with what they have and nothing else, and tile by tile.
    let which = [Some(wgpu::VertexBufferLayout {
        array_stride: 4,
        step_mode: wgpu::VertexStepMode::Instance,
        attributes: &wgpu::vertex_attr_array![0 => Uint32],
    })];
    let made = |without: &[String], sort: Option<usize>| {
        let constants = knows.told(sort, without);
        let compilation_options = wgpu::PipelineCompilationOptions {
            constants: &constants,
            ..wgpu::PipelineCompilationOptions::default()
        };
        if draws {
            let deep = told.get("depth").is_some();
            let targets: Vec<_> = list(&told["color"])
                .iter()
                .map(|name| Some(formats(text(name)).into()))
                .collect();
            Pipeline::Render(
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some(name),
                    layout: Some(&layout),
                    vertex: wgpu::VertexState {
                        module: &module,
                        entry_point: Some(text(sort.map_or(&entry[0], |_| &told["sorted"]))),
                        compilation_options: compilation_options.clone(),
                        buffers: if sort.is_some() { &which } else { &[] },
                    },
                    primitive: wgpu::PrimitiveState {
                        cull_mode: deep.then_some(wgpu::Face::Back),
                        ..wgpu::PrimitiveState::default()
                    },
                    depth_stencil: deep.then(|| wgpu::DepthStencilState {
                        format: wgpu::TextureFormat::Depth32Float,
                        depth_write_enabled: Some(true),
                        depth_compare: Some(wgpu::CompareFunction::Greater),
                        stencil: wgpu::StencilState::default(),
                        bias: wgpu::DepthBiasState::default(),
                    }),
                    multisample: wgpu::MultisampleState::default(),
                    fragment: Some(wgpu::FragmentState {
                        module: &module,
                        entry_point: Some(text(&entry[1])),
                        compilation_options,
                        targets: &targets,
                    }),
                    multiview_mask: None,
                    cache: None,
                }),
            )
        } else {
            Pipeline::Compute(
                device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some(name),
                    layout: Some(&layout),
                    module: &module,
                    entry_point: Some(text(entry)),
                    compilation_options,
                    cache: None,
                }),
            )
        }
    };
    let each = |sort| -> Fewer {
        (told.get("without").into_iter().flat_map(list))
            .map(|own| {
                let own = list(own).iter();
                let without: Vec<_> = own.map(|what| text(what).to_string()).collect();
                let pipeline = made(&without, sort);
                (without, pipeline)
            })
            .collect()
    };
    // Of those that light sorted pixels only the one that does for all is made for whoever wants to see what no picture shows.
    let by_sort = told.get("sorted").is_some() && !knows.sorts.is_empty();
    let sorts = if by_sort { &knows.sorts[..] } else { &[] };
    Program {
        group,
        pipeline: made(&[], None),
        fewer: if by_sort { Vec::new() } else { each(None) },
        sorts: (sorts.iter())
            .map(|&sort| (sort, each(Some(sort))))
            .collect(),
    }
}

/// What a buffer holds, once everything that was asked before is done.
pub fn read(device: &wgpu::Device, queue: &wgpu::Queue, from: &wgpu::Buffer) -> Vec<u8> {
    let copy = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("read"),
        size: from.size(),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    encoder.copy_buffer_to_buffer(from, 0, &copy, 0, Some(from.size()));
    queue.submit([encoder.finish()]);
    mapped(device, &copy)
}

/// What a texture holds, pixel after pixel.
pub fn pixels(device: &wgpu::Device, queue: &wgpu::Queue, from: &wgpu::Texture) -> Vec<u8> {
    let (width, height) = (from.width(), from.height());
    let each = from.format().block_copy_size(None).unwrap_or(4);
    let row = (each * width).next_multiple_of(256);
    let copy = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("pixels"),
        size: u64::from(row * height),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture: from,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: if from.format() == wgpu::TextureFormat::Depth32Float {
                wgpu::TextureAspect::DepthOnly
            } else {
                wgpu::TextureAspect::All
            },
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &copy,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: None,
            },
        },
        from.size(),
    );
    queue.submit([encoder.finish()]);
    mapped(device, &copy)
        .chunks_exact(row as usize)
        .flat_map(|line| line[..(each * width) as usize].to_vec())
        .collect()
}

fn mapped(device: &wgpu::Device, copy: &wgpu::Buffer) -> Vec<u8> {
    copy.slice(..).map_async(wgpu::MapMode::Read, |result| {
        result.expect("a buffer that can be read");
    });
    device
        .poll(wgpu::PollType::wait_indefinitely())
        .expect("a graphics processor that answers");
    let out = copy
        .slice(..)
        .get_mapped_range()
        .expect("a buffer that was mapped")
        .to_vec();
    copy.unmap();
    out
}

/// Waits for something that wgpu promises. Natively it is done, or it is done when asked again.
pub fn wait<F: Future>(promise: F) -> F::Output {
    let mut promise = std::pin::pin!(promise);
    let mut context = std::task::Context::from_waker(std::task::Waker::noop());
    loop {
        if let std::task::Poll::Ready(value) = promise.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::yield_now();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stone_checks_bounds_before_conversion_to_gpu_words() {
        for size in [0., 0.000999999999, 1000.000001, f64::NAN, f64::INFINITY] {
            assert!(Stone::new(size, 0.5, false).is_err());
        }
        for relief in [-0.01, 1.000000001, f64::NAN, f64::NEG_INFINITY] {
            assert!(Stone::new(1., relief, true).is_err());
        }
        assert!(Stone::new(0.001, 0., false).is_ok());
        assert!(Stone::new(1000., 1., true).is_ok());
    }

    #[test]
    fn stone_preserves_the_picture_words_in_each_material() {
        let plain = Matter::default();
        let local = Stone::new(0.125, 0.5, false).unwrap();
        let world = Stone::new(2., 0.75, true).unwrap();
        let data = packed_matters(
            &[(plain, None), (plain, Some(local)), (plain, Some(world))],
            None,
        );
        assert_eq!(data.len(), 3 * 64);
        let words: Vec<f32> = data
            .as_chunks::<4>()
            .0
            .iter()
            .copied()
            .map(f32::from_le_bytes)
            .collect();
        for item in words.as_chunks::<16>().0 {
            assert_eq!(item[9..12], [0.; 3]);
            assert_eq!(item[..9], [0.8, 0.8, 0.8, 1., 0., 0., 0., 0., 1.5]);
        }
        assert_eq!(words[12..16], [0.; 4]);
        assert_eq!(words[28..32], [0.125, 0.5, 0., 0.]);
        assert_eq!(words[44..48], [2., 0.75, 1., 0.]);
        assert_eq!(packed_matters(&[], None), [0; 64]);
    }
}
