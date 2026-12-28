//! What the tracer draws, for a graphics processor: the law of rays that a
//! page draws with (`web/src/rays-shader.js`), and a scene written where that
//! law reads it. No browser dependency. A host compiles [`GpuScene::fragment_shader`],
//! holds [`GpuScene::textures`] and [`GpuScene::uniforms`], and draws one
//! triangle over its canvas. A page writes the same from what Three has of a
//! document (`web/src/rays-scene.js`). Where the document has finishes that
//! triangle is drawn as light in a target, and [`GpuScene::finishes`] are the
//! passes from there to the canvas.
use crate::{
    PreparedStaticAssets,
    air::{Sky, Thickness, Tone},
    facets,
    layers::{Item, Kind, Memory, Sea},
    scene::{Geometry, Light, MeshCache, Object, Scene, Shape, Skin, Surface},
    texture::{MAX_BITMAP_PIXELS, MAX_BITMAP_SIDE, SIZE, Texels},
    tree, validate_canvas,
};
use glam::DVec3 as V;
use std::{fmt::Write, sync::Arc};

/// Texels of a row of numbers.
const WIDE: usize = 1024;
/// Texels of a solid, of a triangle, of a matter, of a lamp and of something that a ray goes through.
const SOLID: usize = 7;
const PIECE: usize = 9;
const MATTER: usize = 8;
const LAMP: usize = 4;
const LAYER: usize = 4;
/// Further from the root than this, the tree of a mesh would not fit in what a ray keeps in mind.
const DEEP: usize = 30;

const CASTS: u32 = 1;
const RECEIVES: u32 = 2;
const BOTH: u32 = 4;
const UPRIGHT: u32 = 8;
const GLASS: u32 = 16;
const HOLED: u32 = 32;
const FADES: u32 = 1;
const HOLES: u32 = 2;
const PAINTED: u32 = 4;
const ACROSS: u32 = 8;
const CHARTED: u32 = 16;
const BITMAP_FRAMED: u32 = 32;

/// A shader that a page declares, embedded at build time: the very same text.
fn glsl(source: &'static str, name: &str) -> &'static str {
    let start = format!("export const {name} = String.raw`");
    source
        .split_once(start.as_str())
        .and_then(|(_, rest)| rest.split_once("`;"))
        .map(|(text, _)| text)
        .expect("a shader of the page")
}
fn law() -> &'static str {
    glsl(include_str!("../../../web/src/rays-shader.js"), "RAYS")
}
fn view(name: &str) -> &'static str {
    glsl(include_str!("../../../web/src/rays-view.js"), name)
}
fn air(name: &str) -> &'static str {
    glsl(include_str!("../../../web/src/sky-shader.js"), name)
}
fn after(name: &str) -> &'static str {
    glsl(include_str!("../../../web/src/finish-shader.js"), name)
}
fn effects() -> &'static str {
    glsl(
        include_str!("../../../web/src/effects-shader.js"),
        "EFFECTS",
    )
}
/// The light of a background of one colour, for the maps of what it sends from all around.
const PLAIN: &str =
    "uniform vec3 skyPlain;\nvec3 skyLight(vec3 way, float disc) { return skyPlain; }\n";

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Uniform<'a> {
    Int(i32),
    /// Three of them, or four.
    Ints(&'a [i32]),
    /// Vectors of four.
    Words(&'a [u32]),
    Float(f32),
    Vec2([f32; 2]),
    Vec3([f32; 3]),
    Vec4([f32; 4]),
}
/// What a shader looks up texel by texel, with no filter.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Texture<'a> {
    /// Four numbers a texel, `RGBA32F`.
    Numbers {
        width: u32,
        height: u32,
        data: &'a [f32],
    },
    /// Four bytes a texel, `RGBA8`, in layers of `side` by `side`.
    Layers {
        side: u32,
        count: u32,
        data: &'a [u8],
    },
}

/// A number that a pass is told.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Told {
    Int(i32),
    Float(f32),
    Vec2([f32; 2]),
    Vec3([f32; 3]),
    Vec4([f32; 4]),
}
impl Told {
    pub fn uniform(&self) -> Uniform<'_> {
        match *self {
            Self::Int(v) => Uniform::Int(v),
            Self::Float(v) => Uniform::Float(v),
            Self::Vec2(v) => Uniform::Vec2(v),
            Self::Vec3(v) => Uniform::Vec3(v),
            Self::Vec4(v) => Uniform::Vec4(v),
        }
    }
}
/// One pass of the finishes of a scene, over the whole of its picture.
#[derive(Clone, PartialEq, Debug)]
pub struct Pass {
    /// The name of its program: [`Pass::fragment_shader`].
    pub program: &'static str,
    /// What each of its samplers looks up: `light`, the picture; `deep`, how far what shows is, as a rasteriser stores it;
    /// what an earlier pass wrote, by its name; or `was`, what was written in `trail` for the picture before, nothing at first.
    pub reads: Vec<(&'static str, String)>,
    pub told: Vec<(&'static str, Told)>,
    /// The name of the texture that it writes, light of half precision looked up between its texels, or the canvas.
    pub writes: Option<String>,
    pub size: [u32; 2],
}
impl Pass {
    /// Its fragment shader, but for the line that says its version (`300 es`).
    pub fn fragment_shader(&self) -> String {
        let parts: &[&str] = match self.program {
            "occluded" => &["HEAD", "EYE", "OCCLUDED"],
            "shaded" => &["HEAD", "EYE", "SHADED"],
            "focused" => &["HEAD", "EYE", "FOCUSED"],
            "bright" => &["HEAD", "BRIGHT"],
            "spread" => &["HEAD", "SPREAD"],
            "glows" => &["HEAD", "GLOWS"],
            "trailed" => &["HEAD", "TRAILED"],
            "shown" => &["HEAD", "SCREEN", "SHOWN"],
            _ => &["HEAD", "FINISHED"],
        };
        parts.iter().map(|part| after(part)).collect()
    }
}

/// Texels of four numbers, one after the other.
#[derive(Default, PartialEq)]
struct Sheet(Vec<f32>);
impl Sheet {
    fn len(&self) -> usize {
        self.0.len() / 4
    }
    /// Room for that many: where they start.
    fn take(&mut self, count: usize) -> usize {
        let at = self.len();
        self.0.resize(4 * (at + count), 0.);
        at
    }
    fn put(&mut self, at: usize, texel: [f64; 4]) {
        self.0[4 * at..4 * at + 4].copy_from_slice(&texel.map(|v| v as f32));
    }
    fn row(&mut self, at: usize, v: V, w: f64) {
        self.put(at, [v.x, v.y, v.z, w]);
    }
    /// Whole rows of them, as a texture has.
    fn whole(mut self) -> Self {
        let rows = self.len().div_ceil(WIDE).max(1);
        self.0.resize(4 * WIDE * rows, 0.);
        self
    }
    fn texture(&self) -> Texture<'_> {
        Texture::Numbers {
            width: WIDE as u32,
            height: (self.len() / WIDE) as u32,
            data: &self.0,
        }
    }
    /// A tree over boxes: its nodes two by two, each its box and where what is under it starts. `leaf` says that of the items
    /// that it is given.
    fn tree(
        &mut self,
        nodes: &[tree::Node],
        mut leaf: impl FnMut(&mut Self, &[u32]) -> usize,
        order: &[u32],
    ) -> usize {
        let root = self.take(2);
        let mut jobs = vec![(0, root)];
        while let Some((k, at)) = jobs.pop() {
            let node = &nodes[k];
            let (first, says) = if node.count > 0 {
                let start = node.start as usize;
                let items = &order[start..start + node.count as usize];
                (leaf(self, items), f64::from(node.count))
            } else {
                let under = self.take(4);
                jobs.push((node.start as usize, under + 2));
                jobs.push((k + 1, under));
                (under, -f64::from(node.axis))
            };
            // A little wider than what it holds: single precision rounds either way.
            let far = node.lo.abs().max(node.hi.abs()).max_element().max(1e-3);
            self.row(at, node.lo - 1e-6 * far, first as f64);
            self.row(at + 1, node.hi + 1e-6 * far, says);
        }
        root
    }
}

const BITMAP_TAG: usize = 1 << 20;
/// Contiguous RGBA8 source pixels, in square array pages. Each image keeps its exact
/// rectangle, even across a page boundary. Only final allocation padding is zero.
#[derive(Default)]
struct BitmapAtlas {
    side: usize,
    count: usize,
    bytes: Vec<u8>,
    /// Two exact integer rows per image: width,height,first page,offset in that page;
    /// usage (colour=0,data=1,normal=2), sampler (nearest/repeat=0, linear/repeat=1), reserved.
    descriptors: Vec<[f64; 4]>,
}
impl BitmapAtlas {
    fn pack(sources: &[&Arc<Texels>], max_side: usize) -> Result<Self, String> {
        if sources.is_empty() {
            return Ok(Self::default());
        }
        let total = sources
            .iter()
            .try_fold(0usize, |n, s| n.checked_add(s.pixels()))
            .ok_or("bitmap atlas size overflow")?;
        if total > MAX_BITMAP_PIXELS || total == 0 {
            return Err("bitmap atlas pixel budget".into());
        }
        // Choose the smallest square power-of-two page large enough, up to 2048.
        // With the fixed 8Mi cap, there are at most two production pages.
        let mut side = 1;
        while side * side < total && side < max_side {
            side *= 2;
        }
        let page = side * side;
        let count = total.div_ceil(page);
        let padded = count * page;
        if padded > MAX_BITMAP_PIXELS {
            return Err("bitmap atlas allocation pixel budget".into());
        }
        let mut bytes = Vec::with_capacity(4 * padded);
        let mut descriptors = Vec::with_capacity(2 * sources.len());
        let mut offset = 0;
        for t in sources {
            let [w, h, usage, sampler] = t.bitmap_descriptor();
            if !t.is_bitmap()
                || !(1..=MAX_BITMAP_SIDE).contains(&w)
                || !(1..=MAX_BITMAP_SIDE).contains(&h)
                || w * h != t.pixels()
            {
                return Err("bitmap atlas descriptor mismatch".into());
            }
            descriptors.push([
                w as f64,
                h as f64,
                (offset / page) as f64,
                (offset % page) as f64,
            ]);
            descriptors.push([usage as f64, sampler as f64, 0., 0.]);
            bytes.extend_from_slice(t.bytes().as_flattened());
            offset += w * h;
        }
        bytes.resize(4 * padded, 0);
        Ok(Self {
            side,
            count,
            bytes,
            descriptors,
        })
    }
}

/// A scene as a graphics processor has it. It is told by the document alone.
pub struct GpuScene {
    scene: Scene,
    width: u32,
    height: u32,
    samples: u32,
    defines: String,
    solids: Sheet,
    meshes: Sheet,
    patterns: Vec<u8>,
    bitmaps: BitmapAtlas,
    bitmap_info: i32,
    from: [i32; 4],
    clear: i32,
    many: [i32; 3],
    /// Where what a ray goes through starts, the tree over it, for rays that were turned, how much of it there is, and the tree
    /// over what of it is no square that faces the picture.
    over: [i32; 4],
    /// Where the places of the picture start that say which of these squares are there, and how many places there are.
    places: [i32; 3],
}
/// Where the nodes that leave a trail have been, from a picture to the next.
#[derive(Default)]
pub struct Places(Memory);

impl GpuScene {
    /// Query water at local XZ coordinates of this scene without reading back pixels.
    pub fn sample_water(&self, id: &str, x: f64, z: f64) -> Option<crate::WaterSample> {
        self.scene.sample_water(id, x, z)
    }

    /// Use the same mesh at an absolute time without changing the GPU data.
    pub fn sample_water_at(
        &self,
        id: &str,
        x: f64,
        z: f64,
        seconds: f64,
    ) -> Option<crate::WaterSample> {
        self.scene.sample_water_at(id, x, z, seconds)
    }

    /// Validate through the Rust parser, then refuse what this path would draw otherwise. Its effects are what they are at the
    /// start of time.
    pub fn parse(source: &str, width: u32, height: u32, samples: u32) -> Result<Self, String> {
        Self::at(source, width, height, samples, 0., &mut Places::default())
    }
    /// The same at a moment, in seconds. A trail finds in `places` where its node has been, and leaves there where it is.
    pub fn at(
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        seconds: f64,
        places: &mut Places,
    ) -> Result<Self, String> {
        Self::with_assets(source, width, height, samples, seconds, places, None)
    }
    /// The same of a scene whose `asset` nodes are looked up in the catalogue that a host prepared.
    pub fn with_assets(
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        seconds: f64,
        places: &mut Places,
        assets: Option<&PreparedStaticAssets>,
    ) -> Result<Self, String> {
        validate_canvas(width, height)?;
        if !matches!(samples, 1 | 4) {
            return Err("samples must be 1 or 4".into());
        }
        if !seconds.is_finite() {
            return Err("expected a time in seconds".into());
        }
        let mut scene = Scene::parse_with_assets(source, &mut MeshCache::default(), assets)?;
        let gathers = |l: &Light| matches!(l, Light::Directional { caustics: true, .. });
        if scene.lights.iter().any(gathers) {
            return Err("WebGL optics does not gather the light of clear bodies (shadow.caustics); use the CPU tracer".into());
        }
        scene.moment(seconds, &mut places.0);
        Self::write(scene, width, height, samples)
    }

    fn write(scene: Scene, width: u32, height: u32, samples: u32) -> Result<Self, String> {
        let (mut solids, mut meshes) = (Sheet::default(), Sheet::default());
        // The texels of the skins, a layer for each: a texture that two materials wear the same way is one.
        let mut worn: Vec<*const Texels> = Vec::new();
        let mut patterns = Vec::new();
        let mut bitmap_sources: Vec<&Arc<Texels>> = Vec::new();
        for skin in &scene.skins {
            for t in [&skin.base, &skin.emissive, &skin.roughness, &skin.metallic]
                .into_iter()
                .filter_map(Option::as_ref)
                .chain(skin.relief.as_ref().map(|(t, _)| t))
                .filter(|t| t.is_bitmap())
            {
                if !bitmap_sources.iter().any(|a| Arc::ptr_eq(a, t)) {
                    bitmap_sources.push(t);
                }
            }
        }
        let bitmaps = BitmapAtlas::pack(&bitmap_sources, MAX_BITMAP_SIDE)?;
        let mut layer = |t: Option<&Arc<Texels>>| {
            let Some(t) = t else { return -1. };
            if t.is_bitmap() {
                let i = bitmap_sources
                    .iter()
                    .position(|a| Arc::ptr_eq(a, t))
                    .expect("bitmap in atlas");
                return (BITMAP_TAG + i) as f64;
            }
            let at = Arc::as_ptr(t);
            let found = worn.iter().position(|&w| w == at);
            found.unwrap_or_else(|| {
                worn.push(at);
                patterns.extend_from_slice(t.bytes().as_flattened());
                worn.len() - 1
            }) as f64
        };
        let mut matters: Vec<(Surface, u32)> = Vec::new();
        let mut said = Vec::new();
        // Mesh geometry alone is not the identity of a bitmap tangent frame.
        type Tangents = Arc<Vec<[f64; 4]>>;
        type PackedMesh = (Geometry, Option<Tangents>, usize);
        let mut cut: Vec<PackedMesh> = Vec::new();
        let mut has_frames = false;
        // The shell that a rim is seen on is a shape like the others, and no solid.
        let shells: Vec<_> = (scene.effects.iter())
            .filter_map(|effect| match &effect.kind {
                Kind::Rim { shell, .. } => Some(&**shell),
                _ => None,
            })
            .collect();
        let count = scene.objects.len();
        let first = solids.take(SOLID * (count + shells.len()));
        for (k, o) in scene.objects.iter().chain(shells).enumerate() {
            let (mut number, mut flags) = (0, if o.upright { UPRIGHT } else { 0 });
            if k < count {
                let skin = o.surface.skin.map(|k| &scene.skins[usize::from(k)]);
                let known = matters
                    .iter()
                    .position(|(surface, _)| *surface == o.surface);
                number = known.unwrap_or_else(|| {
                    let (rows, flags) = matter(&o.surface, skin, &mut layer);
                    matters.push((o.surface, flags));
                    said.extend(rows);
                    matters.len() - 1
                });
                flags |= matters[number].1;
                for (flag, on) in [(CASTS, o.casts), (RECEIVES, o.receives)] {
                    flags |= if on { flag } else { 0 };
                }
            }
            let tangents = if k < count {
                o.surface
                    .skin
                    .and_then(|i| scene.skins[usize::from(i)].bitmap_tangents.as_ref())
            } else {
                None
            };
            has_frames |= tangents.is_some();
            let root = if let Some(mesh) = o.mesh.as_ref() {
                let known = cut.iter().find(|(kept, frame, _)| {
                    kept.shares(mesh)
                        && match (frame.as_ref(), tangents) {
                            (None, None) => true,
                            (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                            _ => false,
                        }
                });
                if let Some((_, _, root)) = known {
                    *root
                } else {
                    let root = pieces(&mut meshes, mesh, tangents.map(|t| t.as_slice()))?;
                    cut.push((mesh.clone(), tangents.cloned(), root));
                    root
                }
            } else {
                if tangents.is_some() {
                    return Err("bitmap frame requires an authored mesh".into());
                }
                0
            };
            let (shape, cap) = match o.shape {
                Shape::Sphere => (0., 0.),
                Shape::Box => (1., 0.),
                Shape::Plane => (2., 0.),
                Shape::Cylinder => (3., 0.),
                Shape::Capsule(cap) => (4., cap),
                Shape::Arrow => (5., 0.),
                Shape::Mesh => (6., 0.),
            };
            let at = first + SOLID * k;
            for (row, axis) in [V::X, V::Y, V::Z].into_iter().enumerate() {
                solids.row(at + row, o.rotate(axis) / o.half[row], o.position[row]);
            }
            solids.put(at + 3, [shape, f64::from(flags), cap, root as f64]);
            solids.row(at + 4, o.half, number as f64);
            solids.row(at + 5, o.origin, 0.);
            solids.row(at + 6, o.own, 0.);
        }
        let clear = solids.take(scene.media.len().div_ceil(4));
        for (k, row) in scene.media.chunks(4).enumerate() {
            let listed = std::array::from_fn(|e| row.get(e).map_or(-1., |&i| i as f64));
            solids.put(clear + k, listed);
        }
        let boxes: Vec<_> = scene.objects.iter().map(Object::bounds).collect();
        let (nodes, order) = tree::shallow(&boxes, 1, DEEP);
        let over = solids.tree(&nodes, |_, items| items[0] as usize, &order);
        let mut list = |rows: Vec<[f64; 4]>| {
            let at = solids.take(rows.len());
            for (k, row) in rows.into_iter().enumerate() {
                solids.put(at + k, row);
            }
            at
        };
        let (said, lit) = (
            list(said),
            list(scene.lights.iter().flat_map(lamp).collect()),
        );
        // A metal and a clear body send rays another way.
        let turns = !scene.media.is_empty() || matters.iter().any(|(m, _)| m.metal > 0.);
        let through = layers(&mut solids, &scene, turns);
        let places = placed(&mut solids, &scene, [width, height]);
        let bitmap_info = solids.take(bitmaps.descriptors.len());
        for (i, &row) in bitmaps.descriptors.iter().enumerate() {
            solids.put(bitmap_info + i, row);
        }
        let mut defines = format!("#define RA_FACETS {}\n", scene.facets);
        let has = |shape: Shape| scene.objects.iter().any(|o| o.shape == shape);
        for (name, on) in [
            ("RA_MESHES", has(Shape::Mesh)),
            ("RA_ARROWS", has(Shape::Arrow)),
            (
                "RA_PATTERNS",
                !patterns.is_empty() || !bitmaps.bytes.is_empty(),
            ),
            ("RA_BITMAPS", !bitmaps.bytes.is_empty()),
            ("RA_BITMAP_FRAMES", has_frames),
            (
                "RA_BITMAP_ONLY",
                patterns.is_empty() && !bitmaps.bytes.is_empty(),
            ),
            ("RA_CLEAR", !scene.media.is_empty()),
            ("RA_SKY", !matches!(scene.air.sky, Sky::Plain(_))),
            ("RA_FOG", scene.air.fog.is_some()),
            ("RA_AROUND", scene.around.is_some()),
            ("RA_LIGHT", scene.post.draws()),
            ("RA_LAYERS", !scene.kinds.is_empty()),
            ("RA_WATERS", scene.kinds.contains("water")),
            ("RA_MISTS", scene.kinds.contains("volume")),
            ("RA_SHELLS", scene.kinds.contains("glow")),
            ("RA_SQUARES", squared(&scene)),
            ("RA_SOFT", scene.lights.iter().any(soft)),
        ] {
            if on {
                writeln!(defines, "#define {name}").expect("a string");
            }
        }
        // All triangle/frame pointers travel as exact single-precision integers.
        if meshes.len() > (1usize << 24) {
            return Err("WebGL mesh/frame address budget exceeded".into());
        }
        Ok(Self {
            width,
            height,
            samples,
            defines,
            from: [first, over, said, lit].map(|at| at as i32),
            clear: clear as i32,
            many: [count, scene.media.len(), scene.lights.len()].map(|n| n as i32),
            over: through.map(|n| n as i32),
            places: places.map(|n| n as i32),
            solids: solids.whole(),
            meshes: meshes.whole(),
            patterns,
            bitmaps,
            bitmap_info: bitmap_info as i32,
            scene,
        })
    }

    /// Whether this scene needs explicit authored bitmap tangent frames.
    pub fn uses_bitmap_frames(&self) -> bool {
        self.defines.contains("#define RA_BITMAP_FRAMES\n")
    }

    /// Authored fields that are not drawn: those of [`crate::unrendered`].
    pub fn unrendered(&self) -> &[String] {
        &self.scene.unrendered
    }

    /// Whether the program that draws another scene draws this one.
    pub fn alike(&self, other: &Self) -> bool {
        self.defines == other.defines && self.sky() == other.sky()
    }
    fn sky(&self) -> &'static str {
        match self.scene.air.sky {
            Sky::Plain(_) => "",
            Sky::Gradient { .. } => air("SLOPE"),
            Sky::Day(_) => air("DAY"),
        }
    }
    /// The fragment shader that draws it, but for the line that says its version (`300 es`). What the scene has none of is not
    /// compiled.
    pub fn fragment_shader(&self) -> String {
        let around = if self.scene.around.is_some() {
            view("AROUND")
        } else {
            ""
        };
        let screen = if self.finished() { "" } else { after("SCREEN") };
        let through = if self.layered() { effects() } else { "" };
        [
            view("HEAD"),
            &self.defines,
            self.sky(),
            through,
            law(),
            around,
            screen,
            view("VIEW"),
        ]
        .concat()
    }

    /// Whether a ray may go through something.
    fn layered(&self) -> bool {
        !self.scene.kinds.is_empty()
    }
    /// Whether its picture is light, in a target with a depth of its own, that [`finishes`](Self::finishes) lead to the canvas.
    pub fn finished(&self) -> bool {
        self.scene.post.draws()
    }
    /// The passes that follow its picture, in their order; none if it asks for no finish. `seconds` is the moment it is of.
    pub fn finishes(&self, seconds: f64) -> Vec<Pass> {
        use Told::*;
        let mut passes = Vec::new();
        if !self.finished() {
            return passes;
        }
        let (post, whole) = (&self.scene.post, [self.width, self.height]);
        let mut add = |program: &'static str,
                       light: &str,
                       reads: Vec<(&'static str, String)>,
                       told: Vec<(&'static str, Told)>,
                       to: Option<&str>,
                       size: [u32; 2]| {
            let mut all = vec![("fnLight", light.to_owned())];
            all.extend(reads);
            passes.push(Pass {
                program,
                reads: all,
                told,
                writes: to.map(str::to_owned),
                size,
            });
            to.unwrap_or_default().to_owned()
        };
        let mut light = "light".to_owned();
        let eye = self.scene.eye(self.width, self.height);
        let level = if eye.level { 1. } else { 0. };
        let seen = [eye.near, eye.far, eye.unit, level].map(|v| v as f32);
        let deep = || ("fnDeep", "deep".to_owned());
        if let Some(o) = &post.occlusion {
            let radius = Float(o.radius as f32);
            let told = vec![
                ("fnEye", Vec4(seen)),
                ("fnRadius", radius),
                ("fnSamples", Int(o.samples)),
            ];
            let open = add(
                "occluded",
                &light,
                vec![deep()],
                told,
                Some("occluded"),
                whole,
            );
            let told = vec![
                ("fnEye", Vec4(seen)),
                ("fnRadius", radius),
                ("fnStrength", Float(o.intensity as f32)),
            ];
            let reads = vec![deep(), ("fnOther", open)];
            light = add("shaded", &light, reads, told, Some("shaded"), whole);
        }
        if let Some(f) = &post.focus {
            let focus = [f.far, f.aperture, f.most].map(|v| v as f32);
            let told = vec![("fnEye", Vec4(seen)), ("fnFocus", Vec3(focus))];
            light = add(
                "focused",
                &light,
                vec![deep()],
                told,
                Some("focused"),
                whole,
            );
        }
        if let Some(b) = &post.bloom {
            let halved = |size: [u32; 2]| size.map(|side| side.div_ceil(2).max(1));
            let pixels = |size: [u32; 2]| Vec2(size.map(|side| side as f32));
            let mut size = halved(whole);
            let told = vec![
                ("fnSize", pixels(size)),
                ("fnFrom", Float(b.threshold as f32)),
            ];
            let mut spread = add("bright", &light, vec![], told, Some("bright"), size);
            let names = [
                "fnSpread0",
                "fnSpread1",
                "fnSpread2",
                "fnSpread3",
                "fnSpread4",
            ];
            let mut reads = Vec::new();
            for (k, reach) in crate::finish::REACH.into_iter().enumerate() {
                let across = [1. / size[0] as f32, 0.];
                for (way, step) in [("across", across), ("up", [0., 1. / size[1] as f32])] {
                    let told = vec![
                        ("fnSize", pixels(size)),
                        ("fnStep", Vec2(step)),
                        ("fnReach", Int(reach)),
                    ];
                    let to = format!("{way}{k}");
                    spread = add("spread", &spread, vec![], told, Some(&to), size);
                }
                reads.push((names[k], spread.clone()));
                size = halved(size);
            }
            let told = vec![
                ("fnStrength", Float(b.strength as f32)),
                ("fnRadius", Float(b.radius as f32)),
            ];
            light = add("glows", &light, reads, told, Some("glows"), whole);
        }
        if let Some(stays) = post.trail {
            let (reads, told) = (
                vec![("fnOther", "was".to_owned())],
                vec![("fnStrength", Float(stays as f32))],
            );
            light = add("trailed", &light, reads, told, Some("trail"), whole);
        }
        let look = &self.scene.air.look;
        let told = vec![
            ("fnTone", Int(tone(look.tone))),
            ("fnExposure", Float(look.exposure as f32)),
        ];
        let to = post.last.map(|_| "shown");
        light = add("shown", &light, vec![], told, to, whole);
        if let Some(l) = &post.last {
            let (color, wide) = l.outline;
            let told = vec![
                ("fnOutline", Vec4(color.extend(wide).as_vec4().to_array())),
                ("fnShift", Vec3(l.shift.as_vec3().to_array())),
                ("fnContrast", Float(l.contrast as f32)),
                ("fnSaturation", Float(l.saturation as f32)),
                ("fnDim", Float(l.dim as f32)),
                ("fnGrain", Float(l.grain as f32)),
                ("fnTick", Int(crate::finish::tick(seconds) as i32)),
            ];
            add("finished", &light, vec![], told, None, whole);
        }
        passes
    }

    /// The light of its sky from all around, if that lights it.
    pub fn around(&self) -> Option<Around<'_>> {
        self.scene.around.is_some().then_some(Around(self))
    }

    /// The caller can only supply the last successfully presented frame on this canvas.
    pub fn regions(&self, previous: Option<&Self>) -> Vec<[i32; 4]> {
        let whole = vec![[0, 0, self.width as i32, self.height as i32]];
        if let Some(old) = previous
            && (old.width, old.height, old.samples) == (self.width, self.height, self.samples)
            // What a ray goes through is over all that is around it.
            && self.scene.goes_through_the_same(&old.scene)
        {
            let regions = crate::scissor::regions(&old.scene, &self.scene, self.width, self.height);
            let (post, was) = (&self.scene.post, &old.scene.post);
            // A finish may lead what one pixel shows to any other, and a trail fades by itself.
            if !post.draws() && !was.draws()
                || regions.is_empty() && post == was && post.trail.is_none()
            {
                return regions;
            }
        }
        whole
    }

    /// What the shader looks up, by the names of its samplers.
    pub fn textures(&self, mut send: impl FnMut(&'static str, Texture<'_>)) {
        send("raData", self.solids.texture());
        if self.scene.objects.iter().any(|o| o.shape == Shape::Mesh) {
            send("raMeshes", self.meshes.texture());
        }
        if !self.patterns.is_empty() {
            let layers = Texture::Layers {
                side: SIZE as u32,
                count: (self.patterns.len() / (4 * SIZE * SIZE)) as u32,
                data: &self.patterns,
            };
            send("raPatterns", layers);
        }
        if !self.bitmaps.bytes.is_empty() {
            send(
                "raBitmaps",
                Texture::Layers {
                    side: self.bitmaps.side as u32,
                    count: self.bitmaps.count as u32,
                    data: &self.bitmaps.bytes,
                },
            );
        }
    }

    pub fn uniforms(&self, mut send: impl FnMut(&'static str, Uniform<'_>)) {
        use Uniform::*;
        let (s, c) = (&self.scene, &self.scene.camera);
        let triple = |v: V| Vec3(v.as_vec3().to_array());
        send("raFrom", Ints(&self.from));
        if !self.bitmaps.bytes.is_empty() {
            send("raBitmapInfo", Int(self.bitmap_info));
        }
        send("raMany", Ints(&self.many));
        // The one lamp that casts shadows, if there is one.
        let shades = |l: &Light| matches!(l, Light::Directional { shade: Some(_), .. });
        let shade = s.lights.iter().position(shades);
        send("raShade", Int(shade.map_or(-1, |k| k as i32)));
        if !s.media.is_empty() {
            send("raClear", Int(self.clear));
            let even: Vec<_> = (0..s.facets).flat_map(facets::even).collect();
            send("raEven", Words(&even));
        }
        if self.layered() {
            send("raOver", Ints(&self.over));
            send("raMoment", Float(s.crossed.time as f32));
        }
        if squared(s) {
            send("raPlaces", Ints(&self.places));
        }
        for (name, axis) in [
            ("raEye", c.eye),
            ("raFront", c.forward),
            ("raRight", c.right),
            ("raUp", c.up),
        ] {
            send(name, triple(axis));
        }
        let half = f64::from(self.height) * 0.5;
        // How many metres a pixel is where rays are level, nothing in perspective.
        let unit = c
            .ortho
            .map_or(0., |[_, tall]| tall * c.fit(self.width, self.height) / half);
        let view = [f64::from(self.width) * 0.5, half, half / c.tan, unit];
        send("raView", Vec4(view.map(|v| v as f32)));
        send("raClip", Vec2([c.near as f32, c.far as f32]));
        send("raSamples", Int(self.samples as i32));
        if !self.finished() {
            send("fnTone", Int(tone(s.air.look.tone)));
            send("fnExposure", Float(s.air.look.exposure as f32));
        }
        if let Sky::Plain(light) = s.air.sky {
            send("raEmpty", triple(light));
        }
        sky(&s.air.sky, &mut send);
        if let Some(fog) = &s.air.fog {
            let by = match fog.by {
                Thickness::Between(near, far) => [near, far],
                Thickness::Dense(density) => [density, 0.],
            };
            send("raFogColour", triple(fog.color));
            send("raFogBy", Vec2(by.map(|v| v as f32)));
        }
        if let Some((_, share)) = &s.around {
            send("raSkyLast", Float(Around::LAST as f32));
            send("raLit", Float(*share as f32));
        }
    }
}

/// The curves of tones, by the number that the shaders know them by.
fn tone(tone: Tone) -> i32 {
    match tone {
        Tone::None => 0,
        Tone::Linear => 1,
        Tone::Reinhard => 2,
        Tone::Aces => 3,
        Tone::Neutral => 4,
        Tone::Agx => 5,
    }
}

/// What a sky that is not of one colour is told by.
fn sky(sky: &Sky, send: &mut impl FnMut(&'static str, Uniform<'_>)) {
    let mut triple = |name, v: V| send(name, Uniform::Vec3(v.as_vec3().to_array()));
    match sky {
        Sky::Plain(_) => {}
        Sky::Gradient {
            zenith,
            horizon,
            ground,
        } => {
            triple("skyZenith", *zenith);
            triple("skyHorizon", *horizon);
            triple("skyGround", *ground);
        }
        Sky::Day(day) => {
            let (sun, molecules, haze, bright) = day.told();
            triple("skySun", sun);
            triple("skyMolecules", molecules);
            triple("skyHaze", haze);
            send("skyBright", Uniform::Float(bright as f32));
        }
    }
}

/// The light of a sky from all around, that a host draws once for as long as the sky is the same: `raSky`, a cube of `RGBA16F`,
/// [`WIDE`](Self::WIDE) texels wide with [`LAST`](Self::LAST) more levels, and another of the sky itself, with all of its own.
/// With `mpLevel` at −1 the program draws the sky on the first level of that other one; once its mipmaps are made, with
/// `mpSource` on it, `mpLevel` is each level of `raSky` in turn. `mpFace` is the face, `mpSide` how wide it is.
pub struct Around<'a>(&'a GpuScene);
impl Around<'_> {
    pub const WIDE: u32 = 256;
    pub const LAST: u32 = 5;
    /// Whether it is that of another scene.
    pub fn alike(&self, other: &GpuScene) -> bool {
        other.scene.around.is_some() && self.0.scene.air.sky == other.scene.air.sky
    }
    pub fn fragment_shader(&self) -> String {
        let sky = match self.0.scene.air.sky {
            Sky::Plain(_) => PLAIN,
            _ => self.0.sky(),
        };
        [view("HEAD"), sky, view("MAPS")].concat()
    }
    pub fn uniforms(&self, mut send: impl FnMut(&'static str, Uniform<'_>)) {
        if let Sky::Plain(light) = self.0.scene.air.sky {
            send("skyPlain", Uniform::Vec3(light.as_vec3().to_array()));
        }
        sky(&self.0.scene.air.sky, &mut send);
    }
}

/// The triangles of a mesh, in the order of the leaves of its tree: where that starts.
fn pieces(
    out: &mut Sheet,
    mesh: &Geometry,
    tangents: Option<&[[f64; 4]]>,
) -> Result<usize, String> {
    let (nodes, order) = mesh.tree(DEEP);
    let mut unqualified = false;
    let leaf = |out: &mut Sheet, items: &[u32]| {
        let first = out.take(PIECE * items.len());
        for (k, &item) in items.iter().enumerate() {
            let (corners, normals, wraps, paint) = mesh.piece(item);
            let at = first + PIECE * k;
            for e in 0..3 {
                out.row(at + e, corners[e], wraps[e]);
                out.row(at + 3 + e, normals[e], wraps[3 + e]);
                out.row(at + 6 + e, paint[e], 0.);
            }
            if let Some(t) = tangents
                && !unqualified
            {
                if let Some(frames) = mesh.bitmap_gpu_frames(item, t) {
                    // Only the otherwise-unused W of the first vertex colour changes;
                    // preserve the 9-texel main triangle stride and BVH leaf links.
                    let pointer = out.take(9);
                    out.row(at + 6, paint[0], pointer as f64);
                    for (corner, frame) in frames.into_iter().enumerate() {
                        for (column, v) in frame.into_iter().enumerate() {
                            out.row(pointer + 3 * corner + column, v, 0.);
                        }
                    }
                } else {
                    unqualified = true;
                }
            }
        }
        first
    };
    let root = out.tree(&nodes, leaf, &order);
    if unqualified {
        Err("WebGL bitmap frame lacks single-precision certificate; use the CPU tracer".into())
    } else {
        Ok(root)
    }
}

/// What a surface says, and how its solids are flagged for it.
fn matter(
    m: &Surface,
    skin: Option<&Skin>,
    layer: &mut impl FnMut(Option<&Arc<Texels>>) -> f64,
) -> ([[f64; 4]; MATTER], u32) {
    let row = |v: V, w: f64| [v.x, v.y, v.z, w];
    let slots = skin.map_or([-1.; 5], |s| {
        [
            s.base.as_ref(),
            s.emissive.as_ref(),
            s.roughness.as_ref(),
            s.metallic.as_ref(),
            s.relief.as_ref().map(|(t, _)| t),
        ]
        .map(&mut *layer)
    });
    let textured = slots.iter().any(|&k| k >= 0.);
    let (holed, fades, painted) = skin.map_or((false, false, false), |s| {
        (s.holed(), s.fades, s.vertex_colors)
    });
    let across = skin.and_then(|s| s.triplanar);
    let layers = skin.map_or(crate::scene::Layers::NONE, |s| s.layers);
    let (coat, coat_rough) = layers.coat.unwrap_or_default();
    let (sheen, sheen_rough) = layers.sheen.unwrap_or((V::ZERO, 1.));
    let of = |list: &[(u32, bool)]| list.iter().map(|&(k, on)| if on { k } else { 0 }).sum();
    let says: u32 = of(&[
        (FADES, fades || m.opacity < 1.),
        (HOLES, holed),
        (PAINTED, painted),
        (ACROSS, textured && across.is_some()),
        (CHARTED, textured && across.is_none()),
        (
            BITMAP_FRAMED,
            skin.is_some_and(|s| s.bitmap_tangents.is_some()),
        ),
    ]);
    let flags = of(&[
        (BOTH, m.two_sided),
        (GLASS, m.transmit > 0.),
        (HOLED, holed),
    ]);
    let cutoff = skin.map_or(0., |s| s.cutoff);
    let strength = skin.and_then(|s| s.relief.as_ref()).map_or(1., |r| r.1);
    let rows = [
        row(m.color, m.metal),
        row(m.emission, m.roughness),
        row(m.absorption.min(V::splat(1e20)), m.ior),
        [m.transmit, m.opacity, cutoff, f64::from(says)],
        [slots[0], slots[1], slots[2], slots[3]],
        [slots[4], strength, across.unwrap_or(1.), 0.],
        [coat, coat_rough, sheen_rough, 0.],
        row(sheen, 0.),
    ];
    (rows, flags)
}

/// Whether some of what a ray may go through are squares that face the picture.
fn squared(scene: &Scene) -> bool {
    ["particles", "billboards"].map(|kind| scene.kinds.contains(kind)) != [false; 2]
}
/// In how many places a picture is parted, across and up, and how much wider a square is taken for than it is, in them.
const PARTS: [usize; 2] = [32, 18];
const AROUND: f64 = 0.02;
/// The squares that a ray may go through on its way from the eye, by where it is in the picture, as a page writes them: for each
/// place, two in a texel, where its list starts and how long that is; then the lists, four numbers in a texel, each from the
/// nearest on. Of two that are as far the later one comes first.
fn placed(out: &mut Sheet, scene: &Scene, [width, height]: [u32; 2]) -> [usize; 3] {
    let camera = &scene.camera;
    let square = |(k, (_, item)): (usize, &(usize, Item))| match item {
        Item::Square { at, half, .. } => {
            let from = *at - camera.eye;
            let axes = [camera.right, camera.up, camera.forward];
            Some((k, axes.map(|axis| from.dot(axis)), *half))
        }
        _ => None,
    };
    let all = scene.crossed.items.iter().enumerate();
    let mut squares: Vec<_> = all.filter_map(square).collect();
    if squares.is_empty() {
        return [0, 1, 1];
    }
    squares.sort_by(|(a, p, _), (b, q, _)| (p[2] as f32).total_cmp(&(q[2] as f32)).then(b.cmp(a)));
    let [across, up] = PARTS;
    let mut lists = vec![Vec::new(); across * up];
    let wide = f64::from(width) / f64::from(height);
    let spread = |middle: f64, half: f64, count: usize| {
        let at = |place: f64| (place + 1.) / 2. * count as f64;
        let low = (at(middle - half) - AROUND).floor().max(0.) as usize;
        let high = (at(middle + half) + AROUND).floor();
        low..((high + 1.).clamp(0., count as f64) as usize)
    };
    for (k, [x, y, depth], [w, h]) in squares {
        if depth < camera.near {
            continue;
        }
        // Half of what is seen from side to side there, in metres.
        let tall = camera.ortho.map_or(depth * camera.tan, |[_, tall]| {
            tall * camera.fit(width, height)
        });
        for j in spread(y / tall, h / tall, up) {
            for i in spread(x / (tall * wide), w / (tall * wide), across) {
                lists[across * j + i].push(k as f64);
            }
        }
    }
    let first = out.take(lists.len() / 2);
    let from = out.take(lists.iter().map(Vec::len).sum::<usize>().div_ceil(4));
    let mut start = 4 * from;
    for (k, pair) in lists.chunks(2).enumerate() {
        let [a, b] = [pair[0].len(), pair[1].len()];
        let told = [start, a, start + a, b];
        out.put(first + k, told.map(|n| n as f64));
        start += a + b;
    }
    for (k, some) in lists.concat().chunks(4).enumerate() {
        let number = |c: usize| some.get(c).copied().unwrap_or(0.);
        out.put(from + k, [0, 1, 2, 3].map(number));
    }
    [first, across, up]
}

/// What a ray goes through, four texels each, then what of water and of mist does not fit there, the tree over all but the
/// squares that face the picture, and that over it all, where rays are turned: where that starts, where the last tree does, or
/// zero, how much of it there is, and where the other tree does.
fn layers(out: &mut Sheet, scene: &Scene, turns: bool) -> [usize; 4] {
    const ADDS: u32 = 8;
    let row = |v: V, w: f64| [v.x, v.y, v.z, w];
    let crossed = &scene.crossed;
    let first = out.take(LAYER * crossed.items.len());
    let (mut parts, mut shell) = (Vec::new(), scene.objects.len());
    for (k, (of, item)) in crossed.items.iter().enumerate() {
        let effect = &scene.effects[*of];
        let says =
            |kind: u32, mark: u32| f64::from(kind + if effect.adds { ADDS } else { 0 } + 16 * mark);
        let at = first + LAYER * k;
        // The way from the world to its frame, and where the middle of that is.
        let into = || {
            let (back, middle) = (effect.frame.matrix3.inverse(), effect.frame.translation);
            (0..3)
                .map(|k| row(back.row(k), middle[k]))
                .collect::<Vec<_>>()
        };
        let rows = match item {
            &Item::Square {
                at,
                half,
                mark,
                seed,
                light,
                share,
            } => [
                row(at, says(0, mark as u32)),
                [half[0], half[1], 0., seed],
                [0.; 4],
                row(light, share),
            ],
            &Item::Laid {
                at,
                across,
                up,
                mark,
                seed,
                light,
                share,
                ..
            } => [
                row(at, says(1, mark as u32)),
                row(across, seed),
                row(up, 0.),
                row(light, share),
            ],
            Item::Piece {
                corners: [a, b, c],
                fades,
            } => {
                let left = *fades * effect.opacity;
                [
                    row(*a, says(2, 0)),
                    row(*b, left.x),
                    row(*c, left.y),
                    row(effect.color, left.z),
                ]
            }
            Item::Sea { .. } => {
                let Kind::Water(sea) = &effect.kind else {
                    continue;
                };
                let axes = effect.frame.matrix3;
                let each = |k: usize| V::from_array(std::array::from_fn(|i| sea.waves[i][k]));
                let phases = std::array::from_fn(|i| Sea::turned(&sea.waves[i], crossed.time));
                let extra = &sea.waves[3..];
                let bound = extra.iter().map(|w| w[2].abs()).sum();
                let mut rows = into();
                rows.extend([
                    row(axes.x_axis, sea.size[0]),
                    row(axes.y_axis, sea.size[1]),
                    row(axes.z_axis, f64::from(sea.segments)),
                    row(each(0), sea.depth),
                    row(each(1), sea.opacity),
                    row(each(2), sea.foam),
                    row(V::from_array(phases), sea.tall),
                    row(sea.color, bound),
                    row(sea.deep, 0.),
                    row(sea.sky, 0.),
                    row(sea.horizon, 0.),
                ]);
                for w in extra {
                    rows.push([w[0], w[1], w[2], Sea::turned(w, crossed.time)]);
                }
                parts.push((at, 3., rows));
                continue;
            }
            Item::Mist { .. } => {
                let Kind::Mist(mist) = &effect.kind else {
                    continue;
                };
                let mut rows = into();
                rows.extend([
                    row(mist.half, mist.dense),
                    row(mist.light, mist.noise),
                    row(effect.color, mist.shafts),
                    [mist.seed, 0., 0., 0.],
                ]);
                parts.push((at, 4., rows));
                continue;
            }
            Item::Rim => {
                let Kind::Rim {
                    strength, power, ..
                } = &effect.kind
                else {
                    continue;
                };
                shell += 1;
                [
                    [(shell - 1) as f64, 0., 0., says(5, 0)],
                    [*strength, *power, 0., 0.],
                    [0.; 4],
                    row(effect.color, 1.),
                ]
            }
        };
        for (k, texel) in rows.into_iter().enumerate() {
            out.put(at + k, texel);
        }
    }
    for (at, kind, rows) in parts {
        let part = out.take(rows.len());
        out.put(at, [part as f64, 0., 0., kind]);
        for (k, texel) in rows.into_iter().enumerate() {
            out.put(part + k, texel);
        }
    }
    let (count, square) = (crossed.items.len(), |k: &usize| {
        matches!(crossed.items[*k].1, Item::Square { .. })
    });
    let mut over = |some: Vec<usize>| {
        if some.is_empty() {
            return 0;
        }
        let bounds: Vec<_> = some.iter().map(|k| crossed.bounds[*k]).collect();
        let (nodes, order) = tree::shallow(&bounds, 1, DEEP);
        out.tree(&nodes, |_, items| some[items[0] as usize], &order)
    };
    let rest = over((0..count).filter(|k| !square(k)).collect());
    let all = match turns {
        true if (0..count).any(|k| square(&k)) => over((0..count).collect()),
        true => rest,
        false => 0,
    };
    [first, all, count, rest]
}

/// Whether the edge of its shadow is mixed.
fn soft(light: &Light) -> bool {
    matches!(light, Light::Directional { shade: Some(shade), .. } if shade.wide > 0.)
}
/// A lamp: its kind and its shadow, where it is, its light, where it looks, or where it casts that shadow and how wide its edge is.
fn lamp(light: &Light) -> [[f64; 4]; LAMP] {
    let row = |v: V, w: f64| [v.x, v.y, v.z, w];
    const NONE: [f64; 4] = [0.; 4];
    match *light {
        Light::Ambient(power) => [NONE, NONE, row(power, 0.), NONE],
        Light::Directional {
            toward,
            power,
            shade,
            ..
        } => {
            let [extent, wide] = shade.map_or([0.; 2], |shade| shade.told());
            [
                [1., f64::from(shade.is_some()), 0., 0.],
                row(toward, 0.),
                row(power, 0.),
                [extent, wide, 0., 0.],
            ]
        }
        Light::Point {
            position,
            power,
            distance,
            decay,
        } => [
            [2., 0., 0., 0.],
            row(position, distance),
            row(power, decay),
            NONE,
        ],
        Light::Spot {
            position,
            axis,
            power,
            distance,
            decay,
            cone,
            inner,
        } => [
            [3., 0., 0., inner],
            row(position, distance),
            row(power, decay),
            row(axis, cone),
        ],
        Light::Hemisphere { sky, ground } => {
            [[4., 0., 0., 0.], NONE, row(sky, 0.), row(ground, 0.)]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use std::collections::{BTreeMap, BTreeSet};

    const DEMO: &str = include_str!("../../../web/examples/optics/scene.json");
    const SCENES: &str = include_str!("../tests/fixtures/same-picture-scenes.json");
    /// Written by `web/examples/same-picture/generate.mjs`: some of those scenes, as the page writes them.
    const PAGE: &str = include_str!("../tests/fixtures/rays-reference.json");

    fn named(name: &str) -> Value {
        let doc: Value = serde_json::from_str(SCENES).unwrap();
        let frames = doc["frames"].as_array().unwrap();
        let frame = frames.iter().find(|f| f["name"] == name);
        frame.expect("a scene")["scene"].clone()
    }
    /// What the asset nodes of those scenes show.
    fn catalogue(scenes: &Value) -> PreparedStaticAssets {
        let rows = crate::approved::read(scenes);
        let rows: Vec<_> = (rows.iter())
            .map(|(id, sha256, glb)| crate::StaticAsset {
                id,
                sha256: *sha256,
                glb,
            })
            .collect();
        PreparedStaticAssets::new(&rows).unwrap()
    }
    fn of(scene: &Value) -> GpuScene {
        GpuScene::parse(&scene.to_string(), 48, 36, 1).unwrap()
    }
    /// One of those scenes at its moment, past the places that one of its nodes was in before.
    fn at(name: &str) -> GpuScene {
        let doc: Value = serde_json::from_str(SCENES).unwrap();
        let frames = doc["frames"].as_array().unwrap();
        let frame = frames.iter().find(|f| f["name"] == name).expect("a scene");
        let (scene, time) = (&frame["scene"], frame["time"].as_f64().unwrap_or(0.));
        let (mut places, assets) = (Places::default(), catalogue(&doc));
        let mut draw = |scene: &Value, time| {
            let (source, assets) = (scene.to_string(), Some(&assets));
            GpuScene::with_assets(&source, 48, 36, 1, time, &mut places, assets).unwrap()
        };
        let steps = match &frame["before"] {
            Value::Null => vec![],
            Value::Array(steps) => steps.clone(),
            step => vec![step.clone()],
        };
        for step in &steps {
            let mut was = scene.clone();
            let nodes = was["nodes"].as_array_mut().unwrap();
            let moved = nodes.iter_mut().find(|n| n["id"] == step["id"]).unwrap();
            moved["position"] = step["position"].clone();
            draw(&was, step["time"].as_f64().unwrap_or(time));
        }
        draw(scene, time)
    }
    fn texel(data: &[f32], at: usize) -> [f32; 4] {
        std::array::from_fn(|k| data[4 * at + k])
    }

    /// By trying them all, against those that a page of a graphics processor would be told.
    #[test]
    fn a_place_of_the_picture_has_the_squares_that_are_there_from_the_nearest_on() {
        let mut seed = 7_u64;
        let mut between = |a: f64, b: f64| {
            seed = seed * 48271 % 2147483647;
            a + (b - a) * seed as f64 / 2147483647.
        };
        let level = |[left, right, bottom, top]: [i32; 4]| {
            json!({"kind": "orthographic", "position": [0, 0, 5], "target": [0, 0, 0],
                "left": left, "right": right, "bottom": bottom, "top": top})
        };
        for camera in [
            json!({"position": [0, 0, 5], "target": [0, 0, 0], "fov": 50, "near": 0.5}),
            json!({"position": [3, 2, 4], "target": [0, 0.5, 0], "fov": 75}),
            // One that is as wide as it says and higher, and one that is as high as it says and wider.
            level([-1, 4, 0, 1]),
            level([-1, 2, -1, 3]),
        ] {
            // Some before the eye and behind it, and some as far as others.
            let mut sign = |k: usize| {
                let size = if k.is_multiple_of(32) {
                    6.
                } else {
                    between(0.02, 1.)
                };
                let far = between(-6., 6.);
                let far = if k.is_multiple_of(3) {
                    far.round()
                } else {
                    far
                };
                let at = [between(-5., 5.), between(-4., 4.), far];
                json!({"id": format!("s{k}"), "kind": "billboards", "icon": "star", "size": size, "position": at})
            };
            let signs: Vec<_> = (0..64).map(&mut sign).collect();
            let doc = json!({"version": "2", "camera": camera, "effects": signs,
                "nodes": [{"id": "a", "primitive": {"kind": "box"}}]});
            let scene = GpuScene::parse(&doc.to_string(), 160, 100, 1).unwrap();
            let (camera, items) = (&scene.scene.camera, &scene.scene.crossed.items);
            let [first, across, up] = scene.places.map(|at| at as usize);
            let number = |at: usize| scene.solids.0[at] as usize;
            let tall = camera
                .ortho
                .map_or(camera.tan, |[_, tall]| tall * camera.fit(160, 100));
            let mut met = 0;
            for _ in 0..1000 {
                let [x, y] = [0; 2].map(|_| between(-1., 1.));
                let aside = camera.right * (x * tall * 1.6) + camera.up * (y * tall);
                let (from, along) = match camera.ortho {
                    Some(_) => (camera.eye + aside, camera.forward),
                    None => (camera.eye, camera.forward + aside),
                };
                let mut through = Vec::new();
                for (k, (_, item)) in items.iter().enumerate() {
                    let Item::Square { at, half, .. } = item else {
                        unreachable!("only signs are there")
                    };
                    let far = (*at - from).dot(camera.forward);
                    let on = from + along * far - *at;
                    let within = [on.dot(camera.right), on.dot(camera.up)];
                    if far >= camera.near && (0..2).all(|c| within[c].abs() <= half[c]) {
                        through.push((k, far as f32));
                    }
                }
                through.sort_by(|a, b| a.1.total_cmp(&b.1).then(b.0.cmp(&a.0)));
                let place = |along: f64, count: usize| ((along + 1.) / 2. * count as f64) as usize;
                let told = 4 * first + 2 * (across * place(y, up) + place(x, across));
                let mut list = (0..number(told + 1)).map(|k| number(number(told) + k));
                for (k, _) in &through {
                    assert!(list.any(|other| other == *k), "{k} of {through:?}");
                }
                met += through.len();
            }
            assert!(met > 300, "{met}");
        }
    }

    #[test]
    fn native_bitmap_atlas_preserves_rectangles_channels_and_cross_page_addresses() {
        use crate::texture::Usage;
        let a = Arc::new(Texels::bitmap(
            3,
            2,
            (0..6).map(|k| [k, 20 + k, 40 + k, 255]).collect(),
            Usage::Color,
            crate::texture::Sampler::NearestRepeat,
        ));
        let b = Arc::new(Texels::bitmap(
            2,
            3,
            (0..6).map(|k| [60 + k, 80 + k, 100 + k, 255]).collect(),
            Usage::Data,
            crate::texture::Sampler::NearestRepeat,
        ));
        // Same packing function as production, deliberately tiny pages to exercise crossings.
        let atlas = BitmapAtlas::pack(&[&a, &b], 2).unwrap();
        assert_eq!((atlas.side, atlas.count, atlas.bytes.len()), (2, 3, 48));
        assert_eq!(
            atlas.descriptors,
            vec![
                [3., 2., 0., 0.],
                [0., 0., 0., 0.],
                [2., 3., 1., 2.],
                [1., 0., 0., 0.]
            ]
        );
        assert_eq!(&atlas.bytes[..24], a.bytes().as_flattened());
        assert_eq!(&atlas.bytes[24..], b.bytes().as_flattened());
        let oracle = |image: usize, u: f64, v: f64| {
            let d = atlas.descriptors[2 * image].map(|x| x as usize);
            let xy = [
                ((u - u.floor()) * d[0] as f64) as usize,
                ((v - v.floor()) * d[1] as f64) as usize,
            ];
            let i = d[3] + xy[1] * d[0] + xy[0];
            let page = d[2] + i / (atlas.side * atlas.side);
            let k = i % (atlas.side * atlas.side);
            let at = 4 * (page * atlas.side * atlas.side + k);
            &atlas.bytes[at..at + 4]
        };
        for (i, t) in [&a, &b].into_iter().enumerate() {
            let dims = t.bitmap_descriptor();
            for y in 0..dims[1] {
                for x in 0..dims[0] {
                    let u = (x as f64 + 0.5) / dims[0] as f64;
                    let v = (y as f64 + 0.5) / dims[1] as f64;
                    assert_eq!(oracle(i, u, v), &t.bytes()[y * dims[0] + x]);
                    assert_eq!(oracle(i, u - 2., v + 1.), oracle(i, u, v));
                }
            }
        }
        let production = BitmapAtlas::pack(&[&a, &b], MAX_BITMAP_SIDE).unwrap();
        assert_eq!((production.side, production.count), (4, 1));
        assert_eq!(&production.bytes[..48], &atlas.bytes[..]);
        assert!(production.bytes[48..].iter().all(|&b| b == 0));
    }

    #[test]
    fn native_bitmap_linear_taps_wrap_in_each_rectangle_across_pages() {
        use crate::texture::{Sampler, Usage};
        let colour = Arc::new(Texels::bitmap(
            3,
            2,
            vec![
                [0, 0, 0, 255],
                [255, 255, 255, 255],
                [32, 64, 128, 255],
                [255, 0, 0, 255],
                [0, 255, 0, 255],
                [0, 0, 255, 255],
            ],
            Usage::Color,
            Sampler::LinearRepeat,
        ));
        let data = Arc::new(Texels::bitmap(
            2,
            3,
            (0..6).map(|k| [20 + k, 60 + k, 100 + k, 255]).collect(),
            Usage::Data,
            Sampler::LinearRepeat,
        ));
        let atlas = BitmapAtlas::pack(&[&colour, &data], 2).unwrap();
        assert_eq!(
            atlas.descriptors,
            vec![
                [3., 2., 0., 0.],
                [0., 1., 0., 0.],
                [2., 3., 1., 2.],
                [1., 1., 0., 0.]
            ]
        );
        let expected = |image: usize, u: f64, v: f64| {
            let d = atlas.descriptors[2 * image].map(|x| x as usize);
            let tap = |x: isize, y: isize| {
                let x = x.rem_euclid(d[0] as isize) as usize;
                let y = y.rem_euclid(d[1] as isize) as usize;
                let offset = d[3] + y * d[0] + x;
                let page = d[2] + offset / (atlas.side * atlas.side);
                let k = offset % (atlas.side * atlas.side);
                let i = 4 * (page * atlas.side * atlas.side + k);
                let v = |byte: u8| {
                    let x = f64::from(byte) / 255.;
                    if image != 0 {
                        x
                    } else if x <= 0.04045 {
                        x / 12.92
                    } else {
                        ((x + 0.055) / 1.055).powf(2.4)
                    }
                };
                V::new(
                    v(atlas.bytes[i]),
                    v(atlas.bytes[i + 1]),
                    v(atlas.bytes[i + 2]),
                )
            };
            let x = (u - u.floor()) * d[0] as f64 - 0.5;
            let y = (v - v.floor()) * d[1] as f64 - 0.5;
            let x0 = x.floor() as isize;
            let y0 = y.floor() as isize;
            let fx = x - x.floor();
            let fy = y - y.floor();
            // Independently weighted four samples, including the opposite image seam.
            tap(x0, y0) * (1. - fx) * (1. - fy)
                + tap(x0 + 1, y0) * fx * (1. - fy)
                + tap(x0, y0 + 1) * (1. - fx) * fy
                + tap(x0 + 1, y0 + 1) * fx * fy
        };
        for (i, t) in [&colour, &data].into_iter().enumerate() {
            for u in [-1., -0.1, 0., 0.1, 0.5, 0.9, 1., 2.] {
                for v in [-1.25, 0., 0.25, 0.5, 0.75, 1.] {
                    assert!((expected(i, u, v) - t.at(u, v).0).length() < 1e-12);
                }
            }
        }
    }

    #[test]
    fn the_lake_inherits_the_sky_unless_overridden() {
        let source = include_str!("../../../web/examples/scene-water/scene.json");
        let mut doc: Value = serde_json::from_str(source).unwrap();
        let colors = |doc: &Value| {
            let view = of(doc);
            let Kind::Water(sea) = &view.scene.effects[0].kind else {
                panic!("expected water");
            };
            (sea.sky, sea.horizon)
        };
        let zenith = V::new(0.06, 0.15, 0.31);
        let horizon = V::new(0.93, 0.58, 0.33);
        let (top, edge) = colors(&doc);
        assert!((top - zenith).length() < 1e-12);
        assert_eq!(edge, horizon);
        doc["effects"][0]["skyColor"] = json!("#000000");
        assert_eq!(colors(&doc), (V::ZERO, horizon));
        doc["environment"]["sky"]["mode"] = json!("color");
        assert_eq!(colors(&doc), (V::ZERO, zenith));
        doc["effects"][0]
            .as_object_mut()
            .unwrap()
            .remove("skyColor");
        doc["environment"]["sky"] = json!({"mode":"procedural","sunDirection":[1,0.2,0]});
        let (top, day) = colors(&doc);
        doc["environment"]["sky"]["sunDirection"] = json!([0, -1, 0]);
        let (bottom, night) = colors(&doc);
        assert!([top, day, bottom, night].into_iter().all(V::is_finite));
        assert!(day.x > night.x);
    }

    #[test]
    fn resolved_water_writes_all_five_extra_modes_and_their_bound() {
        let mut doc = named("effect-water");
        doc["effects"][0]["segments"] = json!(64);
        let time = 1.75;
        let view = GpuScene::at(&doc.to_string(), 48, 36, 1, time, &mut Places::default()).unwrap();
        let Kind::Water(sea) = &view.scene.effects[0].kind else {
            panic!("expected water");
        };
        let row = |index| texel(&view.solids.0, index);
        let first = row(view.over[0] as usize)[0] as usize;
        assert_eq!(sea.waves.len(), 8);
        let bound: f64 = sea.waves[3..].iter().map(|w| w[2].abs()).sum();
        assert_eq!(row(first + 10)[3], bound as f32);
        for (i, w) in sea.waves[3..].iter().enumerate() {
            let expected = [w[0], w[1], w[2], Sea::turned(w, time)];
            assert_eq!(row(first + 14 + i), expected.map(|n| n as f32));
        }
    }

    #[test]
    fn a_scene_is_written_as_a_page_writes_it() {
        let page: Value = serde_json::from_str(PAGE).unwrap();
        for told in page["scenes"].as_array().unwrap() {
            let name = told["name"].as_str().unwrap();
            let scene = at(name);
            let row = |v: &Value| -> [f64; 4] { std::array::from_fn(|k| v[k].as_f64().unwrap()) };
            let [solids, _, matters, lamps] = scene.from.map(|at| at as usize);
            let [through, tree, count, rest] = scene.over.map(|at| at as usize);
            let parts = through + LAYER * count;
            let lists = [
                ("solids", solids, scene.clear as usize - solids),
                ("matters", matters, lamps - matters),
                ("lamps", lamps, LAMP * scene.many[2] as usize),
                ("layers", through, LAYER * count),
                ("parts", parts, rest.saturating_sub(parts)),
            ];
            for (kind, first, many) in lists {
                let rows = told[kind].as_array().unwrap();
                for (k, theirs) in rows.iter().map(row).enumerate() {
                    let mut ours = texel(&scene.solids.0, first + k).map(f64::from);
                    if kind == "layers" && k % LAYER == 0 && [3., 4.].contains(&ours[3]) {
                        ours[0] -= through as f64;
                    }
                    // Which triangles are under a tree is each one's own: a mesh is told apart by where that starts.
                    let tree = kind == "solids" && k % SOLID == 3;
                    for c in 0..if tree { 3 } else { 4 } {
                        let far = (ours[c] - theirs[c]).abs();
                        assert!(
                            far <= 2e-6 * theirs[c].abs().max(1.),
                            "{name}, {kind} {k}: {ours:?} for {theirs:?}"
                        );
                    }
                }
                assert_eq!(rows.len(), many, "{name}, {kind}");
            }
            let clear: Vec<_> = (0..scene.many[1] as usize)
                .map(|k| f64::from(scene.solids.0[4 * scene.clear as usize + k]))
                .collect();
            let theirs = told["clear"].as_array().unwrap();
            let theirs: Vec<_> = theirs.iter().map(|k| k.as_f64().unwrap()).collect();
            assert_eq!(clear, theirs, "{name}");
            assert_eq!(told["turns"], tree > 0, "{name}");
            // Which squares are in each place of the picture.
            let [first, across, up] = scene.places.map(|at| at as usize);
            let numbers_at = |at: usize| scene.solids.0[at] as usize;
            let list = |k: usize| {
                let [from, many] = [0, 1].map(|c| numbers_at(4 * first + 2 * k + c));
                (from..from + many).map(numbers_at).collect::<Vec<_>>()
            };
            let ours: Vec<_> = (0..if first > 0 { across * up } else { 0 })
                .map(list)
                .collect();
            let runs = told["places"].as_array().unwrap().iter();
            let theirs: Vec<_> = runs
                .flat_map(|run| {
                    let run: Vec<usize> = serde_json::from_value(run.clone()).unwrap();
                    vec![run[1..].to_vec(); run[0]]
                })
                .collect();
            assert_eq!(ours, theirs, "{name}: places");
            let has = |name: &str| scene.defines.contains(&format!("#define {name}\n"));
            let features = told["features"].as_str().unwrap();
            let features: BTreeSet<_> = features.split_whitespace().collect();
            for name in [
                "RA_MESHES",
                "RA_ARROWS",
                "RA_PATTERNS",
                "RA_CLEAR",
                "RA_LAYERS",
                "RA_WATERS",
                "RA_MISTS",
                "RA_SHELLS",
                "RA_SQUARES",
                "RA_SOFT",
            ] {
                assert_eq!(has(name), features.contains(name), "{name}");
            }
            // A view of it is told the same, by the same names; where each list starts is each one's own.
            let mut ours = BTreeMap::new();
            scene.uniforms(|name, value| {
                ours.insert(name.to_owned(), numbers(value));
            });
            let apart = ["raFrom", "raClear", "raOver", "raPlaces"];
            ours.retain(|name, _| !apart.contains(&name.as_str()));
            let theirs: Vec<(String, Vec<f64>)> =
                serde_json::from_value(told["uniforms"].clone()).unwrap();
            let names: BTreeSet<_> = theirs.iter().map(|(name, _)| name).collect();
            assert_eq!(ours.keys().collect::<BTreeSet<_>>(), names, "{name}");
            for (uniform, theirs) in &theirs {
                same(&ours[uniform], theirs, &format!("{name}, {uniform}"));
            }
            // And each pass of its finishes.
            let theirs = told["passes"].as_array().unwrap();
            let time = moment(name);
            let ours = scene.finishes(time);
            assert_eq!(ours.len(), theirs.len(), "{name}");
            assert_eq!(scene.finished(), !theirs.is_empty(), "{name}");
            for (ours, theirs) in ours.iter().zip(theirs) {
                let reads = json!(ours.reads);
                assert_eq!(
                    json!([ours.program, reads, ours.writes, ours.size]),
                    json!([
                        theirs["program"],
                        theirs["reads"],
                        theirs["writes"],
                        theirs["size"]
                    ])
                );
                let told: Vec<(String, Vec<f64>)> =
                    serde_json::from_value(theirs["told"].clone()).unwrap();
                assert_eq!(ours.told.len(), told.len());
                for ((name, value), (theirs, list)) in ours.told.iter().zip(&told) {
                    assert_eq!(name, theirs);
                    same(&numbers(value.uniform()), list, name);
                }
                let text = ours.fragment_shader();
                let asked = ours.reads.iter().map(|(name, _)| name);
                for name in asked.chain(ours.told.iter().map(|(name, _)| name)) {
                    assert!(text.contains(name), "{name} in {}", ours.program);
                }
            }
        }
    }
    fn numbers(value: Uniform<'_>) -> Vec<f64> {
        match value {
            Uniform::Int(v) => vec![v.into()],
            Uniform::Ints(v) => v.iter().map(|&v| v.into()).collect(),
            Uniform::Words(v) => v.iter().map(|&v| v.into()).collect(),
            Uniform::Float(v) => vec![v.into()],
            Uniform::Vec2(v) => v.map(f64::from).to_vec(),
            Uniform::Vec3(v) => v.map(f64::from).to_vec(),
            Uniform::Vec4(v) => v.map(f64::from).to_vec(),
        }
    }
    fn same(ours: &[f64], theirs: &[f64], what: &str) {
        let near = |(a, b): (&f64, &f64)| (a - b).abs() <= 2e-6 * b.abs().max(1.);
        assert!(
            ours.len() == theirs.len() && ours.iter().zip(theirs).all(near),
            "{what}: {ours:?} for {theirs:?}"
        );
    }
    /// The moment that a scene is drawn at.
    fn moment(name: &str) -> f64 {
        let doc: Value = serde_json::from_str(SCENES).unwrap();
        let frames = doc["frames"].as_array().unwrap();
        let frame = frames.iter().find(|f| f["name"] == name);
        frame.expect("a scene")["time"].as_f64().unwrap_or(0.)
    }

    /// The items under a tree, each box holding what is under it, and how deep it goes.
    fn under(data: &[f32], root: usize, step: usize) -> (Vec<usize>, usize) {
        let (mut items, mut most, mut jobs) = (Vec::new(), 0, vec![(root, 0, None)]);
        while let Some((at, deep, over)) = jobs.pop() {
            let (low, high) = (texel(data, at), texel(data, at + 1));
            if let Some((a, b)) = over {
                let (a, b): ([f32; 4], [f32; 4]) = (a, b);
                assert!((0..3).all(|k| low[k] >= a[k] - 1e-5 && high[k] <= b[k] + 1e-5));
            }
            most = most.max(deep);
            let link = low[3] as usize;
            if high[3] > 0. {
                items.extend((0..high[3] as usize).map(|k| link + step * k));
            } else {
                for child in [link, link + 2] {
                    jobs.push((child, deep + 1, Some((low, high))));
                }
            }
        }
        (items, most)
    }

    #[test]
    fn a_tree_holds_everything_once_and_no_deeper_than_a_ray_remembers() {
        let scene = of(&named("painted-front"));
        let (solids, _) = under(&scene.solids.0, scene.from[1] as usize, 1);
        assert_eq!(solids, [0]);
        // Its triangles, wherever they went: their corners are those of the sheet, in its own box.
        let root = texel(&scene.solids.0, scene.from[0] as usize + 3)[3] as usize;
        let (pieces, deep) = under(&scene.meshes.0, root, PIECE);
        let mesh = scene.scene.objects[0].mesh.as_ref().unwrap();
        assert_eq!(pieces.len(), mesh.triangles());
        assert_eq!(pieces.iter().collect::<BTreeSet<_>>().len(), pieces.len());
        assert!(deep <= DEEP);
        let key = |v: V| v.as_vec3().to_array().map(f32::to_bits);
        let mut theirs: Vec<_> = (0..mesh.triangles() as u32)
            .map(|k| mesh.piece(k).0.map(key))
            .collect();
        let corner = |at: usize| {
            let [x, y, z, _] = texel(&scene.meshes.0, at);
            [x, y, z].map(f32::to_bits)
        };
        let mut ours: Vec<_> = pieces
            .iter()
            .map(|&at| [corner(at), corner(at + 1), corner(at + 2)])
            .collect();
        ours.sort_unstable();
        theirs.sort_unstable();
        assert_eq!(ours, theirs);
        // Boxes so nested that the best cut takes one away at a time: halved in time all the same.
        let nested: Vec<_> = (0..4096)
            .map(|k| {
                let far = 1.5f64.powi(k / 16) + f64::from(k % 16) * 1e-9;
                (V::splat(-far), V::splat(far * 1.01))
            })
            .collect();
        let (nodes, order) = tree::shallow(&nested, 1, 12);
        assert_eq!(tree::height(&nodes), 12);
        assert_eq!(order.iter().collect::<BTreeSet<_>>().len(), nested.len());
        assert!(tree::height(&tree::build(&nested, 1, 32).0) > 12);
    }

    #[test]
    fn what_is_told_is_what_its_shader_asks_and_nothing_else() {
        let mut programs = BTreeSet::new();
        for name in [
            "patterns",
            "cut",
            "layered",
            "fog-between",
            "sky-slope",
            "lit-by-day",
            "clear-rough",
        ] {
            let scene = of(&named(name));
            let text = scene.fragment_shader();
            assert!(!text.contains("${") && !text.contains("export"), "{name}");
            // Of its uniforms, those of a feature that the scene has none of are behind their condition.
            let mut told = BTreeSet::new();
            scene.uniforms(|name, _| {
                assert!(text.contains(name), "{name}");
                assert!(told.insert(name), "{name} is told twice");
            });
            scene.textures(|name, texture| {
                assert!(text.contains(name) && told.insert(name));
                let (texels, data) = match texture {
                    Texture::Numbers {
                        width,
                        height,
                        data,
                    } => (width * height, data.len()),
                    Texture::Layers { side, count, data } => (side * side * count, data.len()),
                };
                assert_eq!(4 * texels as usize, data);
            });
            assert_eq!(
                told.contains("raMeshes"),
                text.contains("#define RA_MESHES")
            );
            assert_eq!(
                told.contains("raPatterns"),
                text.contains("#define RA_PATTERNS")
            );
            assert_eq!(told.contains("raEven"), text.contains("#define RA_CLEAR"));
            assert_eq!(told.contains("raFogBy"), text.contains("#define RA_FOG"));
            assert_eq!(
                told.contains("skySun"),
                text.contains("uniform vec3 skySun")
            );
            assert_eq!(told.contains("raLit"), scene.around().is_some());
            programs.insert(text);
        }
        assert!(programs.len() > 4);
        let (a, b) = (of(&named("tones-aces")), of(&named("tones-agx")));
        assert!(a.alike(&b) && !a.alike(&of(&named("sky-slope"))));
        assert!(!of(&named("sky-slope")).alike(&of(&named("sky-day"))));
    }

    #[test]
    fn the_light_of_a_sky_is_drawn_again_only_for_another_sky() {
        let (slope, day) = (of(&named("lit-by-slope")), of(&named("lit-by-day")));
        let around = slope.around().unwrap();
        assert!(around.alike(&slope) && !around.alike(&day));
        assert!(!around.alike(&of(&named("sky-slope"))));
        assert!(of(&named("sky-slope")).around().is_none());
        let plain = of(&named("lit-by-one-colour"));
        for scene in [&slope, &day, &plain] {
            let around = scene.around().unwrap();
            let text = around.fragment_shader();
            assert!(text.contains("vec3 skyLight(") && text.contains("mpLight"));
            around.uniforms(|name, _| assert!(text.contains(name), "{name}"));
        }
    }

    #[test]
    fn the_view_is_that_of_the_camera() {
        let scene = GpuScene::parse(DEMO, 600, 400, 4).unwrap();
        let told = |scene: &GpuScene, wanted: &str| {
            let mut found = Vec::new();
            scene.uniforms(|name, value| {
                if name == wanted {
                    found = match value {
                        Uniform::Int(v) => vec![v as f32],
                        Uniform::Vec4(v) => v.to_vec(),
                        _ => Vec::new(),
                    };
                }
            });
            found
        };
        assert_eq!(told(&scene, "raSamples"), [4.]);
        let view = told(&scene, "raView");
        assert_eq!([view[0], view[1], view[3]], [300., 200., 0.]);
        let mut level: Value = serde_json::from_str(DEMO).unwrap();
        level["camera"] = json!({"kind": "orthographic", "position": [0, 0, 9], "target": [0, 0, 0],
            "left": -3, "right": 3, "top": 3, "bottom": -3});
        let level = GpuScene::parse(&level.to_string(), 600, 400, 1).unwrap();
        // Three metres from the middle to the top, and as much is seen however wide the picture is.
        assert_eq!(told(&level, "raView")[3], 3. / 200.);
        assert!(GpuScene::parse(DEMO, 600, 400, 3).is_err());
        assert!(GpuScene::parse(DEMO, 0, 400, 1).is_err());
    }

    #[test]
    fn only_what_changed_is_drawn_again() {
        let scene = GpuScene::parse(DEMO, 600, 400, 4).unwrap();
        assert_eq!(scene.regions(None), [[0, 0, 600, 400]]);
        assert!(scene.regions(Some(&scene)).is_empty());
        let old = GpuScene::parse(DEMO, 600, 400, 1).unwrap();
        assert_eq!(scene.regions(Some(&old)), [[0, 0, 600, 400]]);
        // A veil shows what is behind it: it is drawn again whatever has moved.
        let doc = |x: f64, opacity: f64| {
            json!({"version": "2", "camera": {"position": [0, 0, 5], "fov": 90},
                "materials": [{"id": "veil", "opacity": opacity}],
                "nodes": [{"id": "ball", "position": [x, 2, 0], "primitive": {"kind": "sphere"}},
                    {"id": "pane", "position": [-1, -2, 0], "primitive": {"kind": "box"}, "material": "veil"}]})
        };
        let covers = |opacity: f64| {
            let regions = of(&doc(1., opacity)).regions(Some(&of(&doc(0., opacity))));
            regions.iter().any(|&[_, y, _, _]| y < 12)
        };
        assert!(covers(0.5) && !covers(1.));
    }

    #[test]
    fn the_light_that_clear_bodies_gather_is_refused() {
        let doc = |caustics: bool| {
            json!({"version": "2", "lights": [{"kind": "directional", "direction": [0, -1, 0], "castsShadow": true,
                    "shadow": {"caustics": caustics}}],
                "materials": [{"id": "g", "transmission": 1, "roughness": 0.4}],
                "nodes": [{"id": "a", "primitive": {"kind": "arrow"}, "material": "g", "castsShadow": true}]})
        };
        let parse = |doc: Value| GpuScene::parse(&doc.to_string(), 8, 8, 1);
        let why = parse(doc(true)).err().unwrap();
        assert!(why.contains("shadow.caustics"), "{why}");
        // Everything else that the tracer draws is drawn: a rough arrow of glass and its tinted shadow too.
        assert_eq!(parse(doc(false)).unwrap().unrendered(), [""; 0]);
        assert!(
            crate::unrendered(&doc(true).to_string())
                .unwrap()
                .is_empty()
        );
    }
}
