//! The catalogue of a host, for the `asset` nodes of a scene: GLBs that the cooker of this
//! project wrote (`web/authoring/mesh-asset.js`), each under the digest that the host approved.
use super::mesh::Source;
use super::static_texture_budget::{DecodeBudget, PNG_WORK_BYTES};
use super::{Geometry, MeshCache};
#[cfg(test)]
use crate::texture::MAX_BITMAP_PIXELS;
use crate::texture::{Sampler, Texels, Usage};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, ops::Range, sync::Arc};

// What one asset may be, and a catalogue of them: `ASSET_LIMITS` of web/src/asset-catalog.js.
const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_CATALOG_BYTES: usize = 32 * 1024 * 1024;
const MAX_ASSETS: usize = 128;
const MAX_VERTICES: usize = 120_000;
const MAX_TRIANGLES: usize = 160_000;
// Up to three distinct embedded PNG PBR roles; bound total retained decoded catalogue pixels.

type Result<T> = std::result::Result<T, String>;

/// One locally supplied GLB. The trusted host pins a SHA-256 independently of
/// its bytes and the scene; the digest is not a proof of authority by itself.
pub struct StaticAsset<'a> {
    pub id: &'a str,
    pub sha256: [u8; 32],
    pub glb: &'a [u8],
}

/// Immutable geometry; verification, decoding and hierarchy construction happen
/// at preparation, never at render. Replace the whole prepared catalogue to
/// point an ID at a different revision. A clone shares that geometry.
#[derive(Clone, Default)]
pub struct PreparedStaticAssets(BTreeMap<String, Entry>);

/// Native CPU-only catalogue prepared under an explicit high-detail texture envelope.
/// This opaque value is not a PreparedStaticAssets, cannot be passed to GPU/WASM,
/// and does not expose a conversion or a revision/cache reuse route. The host still
/// accounts for other catalogues, compressed inputs, geometry and render buffers.
///
/// ```compile_fail
/// use this_3d_optics::{PreparedCpuHighDetailAssets, PreparedStaticAssets};
/// fn not_a_gpu_catalogue(high: &PreparedCpuHighDetailAssets) -> &PreparedStaticAssets {
///     high
/// }
/// ```
#[cfg(not(target_arch = "wasm32"))]
pub struct PreparedCpuHighDetailAssets {
    inner: PreparedStaticAssets,
    decoded_bytes: usize,
    peak_envelope_bytes: usize,
}

#[cfg(not(target_arch = "wasm32"))]
impl PreparedCpuHighDetailAssets {
    /// Logical RGBA8 bytes admitted by this catalogue, not RSS.
    /// Each ID is counted even when it shares decoded images with another ID.
    pub fn decoded_texture_bytes(&self) -> usize {
        self.decoded_bytes
    }

    /// The host-selected ceiling for RGBA8 payload, raw PNG output and decoder work.
    /// This is a conservative admission envelope, not a measured allocation peak.
    pub fn peak_texture_envelope_bytes(&self) -> usize {
        self.peak_envelope_bytes
    }

    /// Draw on the existing native CPU colour renderer. A fresh renderer keeps
    /// no old scene or high-detail textures alive after this call.
    pub fn render(&self, source: &str, width: u32, height: u32, samples: u32) -> Result<Vec<u8>> {
        let mut renderer = crate::ColorRenderer::default();
        let pixels = renderer
            .render_with_assets(source, width, height, samples, &self.inner)?
            .to_vec();
        ensure(
            renderer.unrendered().is_empty(),
            &format!(
                "CPU high-detail scene has unrendered fields: {}",
                renderer.unrendered().join("; ")
            ),
        )?;
        Ok(pixels)
    }
}

/// Native primary-only base-colour mip catalogue. No conversion to ordinary
/// PreparedStaticAssets (GPU/WASM and retained colour renderer).
/// ```compile_fail
/// use this_3d_optics::{PreparedCpuMipAssets,PreparedStaticAssets};
/// fn not_a_gpu_catalogue(m: &PreparedCpuMipAssets) -> &PreparedStaticAssets { m }
/// ```
#[cfg(not(target_arch = "wasm32"))]
pub struct PreparedCpuMipAssets {
    inner: PreparedStaticAssets,
    pyramid: crate::texture::mipmap::MipPyramid,
    png_peak_envelope_bytes: usize,
}

#[cfg(not(target_arch = "wasm32"))]
impl PreparedCpuMipAssets {
    /// Retained texture records and vector capacity bytes, not total RSS.
    pub fn retained_texture_bytes(&self) -> usize {
        self.pyramid.resident_bytes()
    }
    pub fn png_peak_envelope_bytes(&self) -> usize {
        self.png_peak_envelope_bytes
    }

    /// Fresh native renderer; meshes sharing the admitted base-colour image,
    /// and ordinary untextured opaque matte objects. No secondary colour rays.
    pub fn render(&self, source: &str, width: u32, height: u32, samples: u32) -> Result<Vec<u8>> {
        let mut renderer = crate::Renderer::default();
        renderer.set_assets(self.inner.clone());
        renderer.render_with_primary_mip(source, width, height, samples, &self.pyramid)
    }
}

#[derive(Clone)]
pub(super) struct Entry {
    sha256: [u8; 32],
    pub geometry: Geometry,
    pub vertices: usize,
    pub triangles: usize,
    /// Whether all of it has texture coordinates, and colours of its own.
    pub uvs: bool,
    pub colors: bool,
    pub bitmap: Option<BitmapMaterial>,
}

/// The exact admitted PBR maps. Images are distinct and each keeps its source texels.
#[derive(Clone)]
pub(super) struct BitmapMaterial {
    pub base: Arc<Texels>,
    pub metallic_roughness: Option<Arc<Texels>>,
    pub normal: Option<Arc<Texels>>,
    pub metallic: f64,
    pub roughness: f64,
    pub normal_scale: f64,
    pub tangents: Option<Arc<Vec<[f64; 4]>>>,
}
impl BitmapMaterial {
    fn pixels(&self) -> usize {
        self.base.pixels()
            + self.metallic_roughness.as_ref().map_or(0, |t| t.pixels())
            + self.normal.as_ref().map_or(0, |t| t.pixels())
    }
    fn images(&self) -> usize {
        1 + usize::from(self.metallic_roughness.is_some()) + usize::from(self.normal.is_some())
    }
}

impl PreparedStaticAssets {
    /// Accept what the cooker writes: one mesh, a primitive for each of its material slots,
    /// with or without texture coordinates and colours, or the narrow embedded PNG PBR profile.
    /// Base colour, metallic/roughness and explicit tangent normal only; no joint or morph.
    pub fn new(records: &[StaticAsset<'_>]) -> Result<Self> {
        Self::default().revised(records)
    }

    /// Explicit native-only opt-in for up to three full 2048² RGBA8 maps in aggregate.
    /// The supplied host ceiling is bounded by the profile's 96 MiB PNG envelope.
    /// The opaque result never enters the ordinary prepared catalogue, GPU, WASM
    /// or revision path. This limit covers the texture decode envelope only.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn prepare_cpu_high_detail(
        records: &[StaticAsset<'_>],
        peak_envelope_bytes: usize,
    ) -> Result<PreparedCpuHighDetailAssets> {
        let budget = DecodeBudget::native_three_2048(peak_envelope_bytes)?;
        // A fresh catalogue only: no old/high-detail cache or revision can bypass
        // the default admission or escape the bounded envelope of this operation.
        let (inner, decoded_pixels) = Self::default().revised_bounded(records, budget)?;
        Ok(PreparedCpuHighDetailAssets {
            inner,
            decoded_bytes: decoded_pixels
                .checked_mul(4)
                .ok_or("bitmap byte budget overflow")?,
            peak_envelope_bytes,
        })
    }

    /// Explicit native-only 9987/9729 repeat, one base-colour image.
    /// Two separately bounded, nonconcurrent texture phases: PNG decode and
    /// retained pyramid. The host accounts for geometry and render buffers.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn prepare_cpu_primary_mip(
        records: &[StaticAsset<'_>],
        png_peak_envelope_bytes: usize,
        retained_mip_budget_bytes: usize,
    ) -> Result<PreparedCpuMipAssets> {
        ensure(
            records.len() == 1,
            "CPU mip profile requires exactly one asset",
        )?;
        ensure(
            (1..=64 * 1024 * 1024).contains(&retained_mip_budget_bytes),
            "unsupported CPU mip retained envelope",
        )?;
        let budget = DecodeBudget::native_primary_mip(png_peak_envelope_bytes)?;
        let (inner, _) = Self::default().revised_bounded(records, budget)?;
        let base = inner
            .0
            .values()
            .next()
            .and_then(|e| e.bitmap.as_ref())
            .ok_or("CPU mip profile requires a base-colour bitmap")?
            .base
            .clone();
        let pyramid = crate::texture::mipmap::MipPyramid::build(base, retained_mip_budget_bytes)?;
        Ok(PreparedCpuMipAssets {
            inner,
            pyramid,
            png_peak_envelope_bytes,
        })
    }

    /// The catalogue that comes after this one. Every digest is verified, and only what this
    /// one does not hold yet is decoded.
    pub fn revised(&self, records: &[StaticAsset<'_>]) -> Result<Self> {
        self.revised_bounded(records, DecodeBudget::standard())
            .map(|(catalogue, _)| catalogue)
    }

    fn revised_bounded(
        &self,
        records: &[StaticAsset<'_>],
        budget: DecodeBudget,
    ) -> Result<(Self, usize)> {
        ensure(
            records.len() <= MAX_ASSETS,
            "catalogue entry budget exceeded",
        )?;
        let mut ids = BTreeMap::<String, Entry>::new();
        let mut bytes = 0_usize;
        let mut bitmap_pixels = 0_usize;
        let mut cache = MeshCache::default();
        for record in records {
            let id = record.id;
            ensure(
                valid_id(id) && !ids.contains_key(id),
                "invalid or duplicate local asset ID",
            )?;
            ensure(record.glb.len() <= MAX_BYTES, "GLB byte budget exceeded")?;
            bytes = bytes
                .checked_add(record.glb.len())
                .ok_or("catalogue byte budget overflow")?;
            ensure(bytes <= MAX_CATALOG_BYTES, "catalogue byte budget exceeded")?;
            ensure(
                Sha256::digest(record.glb).as_slice() == record.sha256,
                "GLB SHA-256 mismatch",
            )?;
            let known = (self.0.values()).find(|entry| entry.sha256 == record.sha256);
            let entry = match known {
                Some(entry) => entry.clone(),
                None => {
                    let remaining = budget
                        .max_pixels()
                        .checked_sub(bitmap_pixels)
                        .ok_or("catalogue decoded bitmap pixel budget")?;
                    let (source, bitmap) =
                        decode_with_bitmap_bounded(record.glb, remaining, budget)?;
                    Entry {
                        sha256: record.sha256,
                        vertices: source.positions.len() / 3,
                        triangles: source.indices.len() / 3,
                        uvs: source.uvs.is_some(),
                        colors: source.colors.is_some(),
                        geometry: cache.get(source)?,
                        bitmap,
                    }
                }
            };
            bitmap_pixels = bitmap_pixels
                .checked_add(entry.bitmap.as_ref().map_or(0, BitmapMaterial::pixels))
                .ok_or("catalogue decoded bitmap pixel budget overflow")?;
            ensure(
                bitmap_pixels <= budget.max_pixels(),
                "catalogue decoded bitmap pixel budget",
            )?;
            ids.insert(id.to_owned(), entry);
        }
        Ok((Self(ids), bitmap_pixels))
    }

    /// The same from the bytes that a page wrote. Of each asset, how long its ID and its GLB are, both on 32 bits, lowest
    /// first; the SHA-256 that the host approved; its ID; its GLB.
    pub fn written(&self, bytes: &[u8]) -> Result<Self> {
        let (mut rest, mut records) = (bytes, Vec::new());
        let mut cut = |len: usize| {
            let (first, more) = rest.split_at_checked(len).ok_or("truncated catalogue")?;
            rest = more;
            Result::Ok(first)
        };
        while let Ok(said) = cut(40) {
            let (id, glb) = (word(said, 0)? as usize, word(said, 4)? as usize);
            records.push(StaticAsset {
                id: std::str::from_utf8(cut(id)?).map_err(|e| e.to_string())?,
                sha256: said[8..].try_into().expect("thirty-two bytes"),
                glb: cut(glb)?,
            });
        }
        ensure(rest.is_empty(), "truncated catalogue")?;
        self.revised(&records)
    }

    /// The assets by their IDs, in their order, each with the digest of its bytes.
    pub fn revisions(&self) -> impl Iterator<Item = (&str, &[u8; 32])> {
        self.0
            .iter()
            .map(|(id, entry)| (id.as_str(), &entry.sha256))
    }

    /// Whether one of them at least has colours of its own.
    pub(super) fn painted(&self) -> bool {
        self.0.values().any(|entry| entry.colors)
    }

    pub(super) fn get(&self, id: &str) -> Result<&Entry> {
        ensure(valid_id(id), "invalid local asset ID")?;
        self.0
            .get(id)
            .ok_or_else(|| "asset is not admitted by host catalogue".into())
    }
}

fn ensure(ok: bool, msg: &str) -> Result<()> {
    if ok { Ok(()) } else { Err(msg.into()) }
}

fn valid_id(s: &str) -> bool {
    let mut b = s.bytes();
    s.len() <= 63
        && b.next()
            .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && b.all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'-')
        })
}

fn keys(v: &Value, allowed: &[&str]) -> Result<()> {
    ensure(
        v.as_object()
            .is_some_and(|m| m.keys().all(|k| allowed.contains(&k.as_str()))),
        "unsupported GLB fields",
    )
}

fn index(v: &Value) -> Result<usize> {
    v.as_u64()
        .and_then(|x| x.try_into().ok())
        .ok_or_else(|| "invalid GLB index".into())
}

fn offset(v: &Value) -> Result<usize> {
    if v.is_null() { Ok(0) } else { index(v) }
}

fn add(a: usize, b: usize) -> Result<usize> {
    a.checked_add(b).ok_or_else(|| "GLB offset overflow".into())
}

fn word(data: &[u8], i: usize) -> Result<u32> {
    let bytes = data.get(i..add(i, 4)?).ok_or("truncated GLB")?;
    Ok(u32::from_le_bytes(
        bytes.try_into().expect("four-byte slice"),
    ))
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

fn accessor(
    doc: &Value,
    ix: usize,
    ty: &str,
    components: usize,
    bin_len: usize,
) -> Result<(usize, usize, Range<usize>)> {
    let a = doc["accessors"].get(ix).ok_or("missing GLB accessor")?;
    keys(
        a,
        &[
            "bufferView",
            "byteOffset",
            "componentType",
            "type",
            "count",
            "min",
            "max",
        ],
    )?;
    ensure(a["type"] == ty, "unsupported GLB accessor type")?;
    let ct = index(&a["componentType"])?;
    let width = match (ty, ct) {
        ("SCALAR", 5123) => 2,
        ("SCALAR", 5125) | ("VEC2" | "VEC3" | "VEC4", 5126) => 4,
        _ => return Err("unsupported GLB component type".into()),
    };
    let view = doc["bufferViews"]
        .get(index(&a["bufferView"])?)
        .ok_or("missing GLB buffer view")?;
    keys(view, &["buffer", "byteOffset", "byteLength", "target"])?;
    ensure(view["buffer"] == 0, "external GLB buffer")?;
    let target = if ty == "SCALAR" { 34963 } else { 34962 };
    ensure(view["target"] == target, "wrong GLB buffer target")?;
    let count = index(&a["count"])?;
    let limit = if ty == "SCALAR" {
        3 * MAX_TRIANGLES
    } else {
        MAX_VERTICES
    };
    ensure((3..=limit).contains(&count), "GLB accessor count budget")?;
    let lo = offset(&view["byteOffset"])?;
    let hi = add(lo, index(&view["byteLength"])?)?;
    let start = add(lo, offset(&a["byteOffset"])?)?;
    let end = add(start, count * components * width)?;
    ensure(
        start.is_multiple_of(width) && end <= hi && hi <= bin_len,
        "GLB buffer bounds or alignment",
    )?;
    Ok((ct, count, start..end))
}

/// `count` tuples of numbers from `lo` to `hi`, as an inline mesh has them.
fn floats(
    doc: &Value,
    bin: &[u8],
    ix: usize,
    (ty, width): (&str, usize),
    [lo, hi]: [f64; 2],
) -> Result<(usize, Vec<f64>)> {
    let (_, count, range) = accessor(doc, ix, ty, width, bin.len())?;
    let read = |&x: &[u8; 4]| f64::from(f32::from_le_bytes(x));
    let out: Vec<_> = bin[range].as_chunks::<4>().0.iter().map(read).collect();
    ensure(
        out.iter().all(|x| (lo..=hi).contains(x)),
        "non-finite GLB vertex attribute, or out of its range",
    )?;
    Ok((count, out))
}

/// The determinant of the interpolated frame is a homogeneous cubic in barycentric
/// coordinates. Each of its ten Bernstein coefficients is the average of the
/// determinant terms with the corresponding multiplicities of the three vertices.
/// If all coefficients have the same strict sign, the determinant has that sign
/// on the entire triangle, not just at sampled points. Unit column normalization
/// afterwards cannot turn an invertible matrix into a singular one.
fn qualified_frame_triangle(frames: [glam::DMat3; 3]) -> bool {
    qualified_frame_margin(frames, 1e-10)
}

/// Same Bernstein certificate, with the caller's strictly stronger margin for encoded frames.
pub(super) fn qualified_frame_margin(frames: [glam::DMat3; 3], margin: f64) -> bool {
    let sign = frames[0].determinant().signum();
    let mut sums = [[0.; 4]; 4];
    let mut counts = [[0_u8; 4]; 4];
    for i in 0..3 {
        for j in 0..3 {
            for k in 0..3 {
                let a = usize::from(i == 0) + usize::from(j == 0) + usize::from(k == 0);
                let b = usize::from(i == 1) + usize::from(j == 1) + usize::from(k == 1);
                let term =
                    glam::DMat3::from_cols(frames[i].x_axis, frames[j].y_axis, frames[k].z_axis)
                        .determinant();
                sums[a][b] += sign * term;
                counts[a][b] += 1;
            }
        }
    }
    // Normalized columns bound each term by 1. This margin is far above the
    // rounding error of the fixed 27 f64 terms, and refuses nearly singular
    // frames rather than normalizing an unqualified direction.
    (0..=3).all(|a| {
        (0..=3 - a).all(|b| {
            let coefficient = sums[a][b] / f64::from(counts[a][b]);
            coefficient.is_finite() && coefficient > margin
        })
    })
}

/// A sufficient nonsingularity certificate excludes cancellation of interpolated tangent frames.
/// The first profile allows uniform positive node scale only. No generated tangents.
fn validate_tangents(source: &Source, tangents: &[[f64; 4]]) -> Result<()> {
    use glam::DVec3 as V;
    let normals = source
        .normals
        .as_ref()
        .ok_or("normal map requires NORMAL")?;
    ensure(
        tangents.len() * 3 == normals.len(),
        "TANGENT count mismatch",
    )?;
    let frame = |i: usize| -> Result<[V; 3]> {
        let q = tangents[i];
        ensure(q[3] == 1. || q[3] == -1., "TANGENT handedness must be ±1")?;
        let n = V::from_slice(&normals[3 * i..3 * i + 3])
            .try_normalize()
            .ok_or("zero NORMAL")?;
        let t = V::new(q[0], q[1], q[2])
            .try_normalize()
            .ok_or("zero TANGENT")?;
        let b = (n.cross(t) * q[3])
            .try_normalize()
            .ok_or("degenerate tangent frame")?;
        Ok([t, b, n])
    };
    for i in 0..tangents.len() {
        frame(i)?;
    }
    for ids in source.indices.as_chunks::<3>().0 {
        let [a, b, c] = ids.map(|i| i as usize);
        ensure(
            tangents[a][3] == tangents[b][3] && tangents[a][3] == tangents[c][3],
            "tangent handedness changes inside a triangle",
        )?;
        let [a, b, c] = [frame(a)?, frame(b)?, frame(c)?];
        let mat = |f: [V; 3]| glam::DMat3::from_cols(f[0], f[1], f[2]);
        ensure(
            qualified_frame_triangle([mat(a), mat(b), mat(c)]),
            "unqualified interpolated tangent frame",
        )?;
    }
    Ok(())
}

struct BitmapInput<'a> {
    bytes: &'a [u8],
    w: usize,
    h: usize,
    pixels: usize,
    channels: usize,
}

// Inspect the embedded PNG header and reserve its exact payload and transient
// envelope before calling the decoder. No bitmap allocation occurs here.
fn bitmap_input<'a>(
    doc: &Value,
    bin: &'a [u8],
    image_index: usize,
    remaining_pixels: usize,
    budget: DecodeBudget,
) -> Result<BitmapInput<'a>> {
    let image = doc["images"].get(image_index).ok_or("missing GLB image")?;
    keys(image, &["mimeType", "bufferView"])?;
    ensure(
        image["mimeType"] == "image/png",
        "only embedded PNG images are supported",
    )?;
    let view = doc["bufferViews"]
        .get(index(&image["bufferView"])?)
        .ok_or("missing image view")?;
    keys(view, &["buffer", "byteOffset", "byteLength"])?;
    ensure(view["buffer"] == 0, "external GLB image buffer")?;
    let lo = offset(&view["byteOffset"])?;
    let hi = add(lo, index(&view["byteLength"])?)?;
    let bytes = bin.get(lo..hi).ok_or("GLB image bounds")?;
    ensure(
        bytes.get(..8) == Some(b"\x89PNG\r\n\x1a\n".as_slice()),
        "invalid PNG signature",
    )?;
    let header = bytes.get(..33).ok_or("invalid PNG header")?;
    ensure(&header[8..16] == b"\0\0\0\x0dIHDR", "invalid PNG IHDR")?;
    let w = u32::from_be_bytes(header[16..20].try_into().unwrap()) as usize;
    let h = u32::from_be_bytes(header[20..24].try_into().unwrap()) as usize;
    let pixels = budget.admit_dimensions(w, h, remaining_pixels)?;
    ensure(
        header[24] == 8 && matches!(header[25], 2 | 6) && header[26..29] == [0, 0, 0],
        "unsupported PNG sample layout",
    )?;
    let channels = if header[25] == 2 { 3 } else { 4 };
    budget.admit_peak(remaining_pixels, pixels, channels)?;
    Ok(BitmapInput {
        bytes,
        w,
        h,
        pixels,
        channels,
    })
}

// One same-layout source image, no links or external data, no silent interpretation of metadata.
// A bounded vetted PNG decoder does the decompression and checksum checks.
fn bitmap(
    doc: &Value,
    bin: &[u8],
    image_index: usize,
    usage: Usage,
    sampler: Sampler,
    remaining_pixels: usize,
    budget: DecodeBudget,
) -> Result<Texels> {
    let BitmapInput {
        bytes,
        w,
        h,
        pixels,
        channels: declared_channels,
    } = bitmap_input(doc, bin, image_index, remaining_pixels, budget)?;
    // Deliberately narrow PNG subset: no colour profiles, extra metadata, animation or transparency metadata.
    let mut at = 8;
    let mut ended = false;
    while at < bytes.len() {
        let header = bytes.get(at..add(at, 8)?).ok_or("invalid PNG header")?;
        let n = u32::from_be_bytes(header[..4].try_into().unwrap()) as usize;
        let kind = &header[4..8];
        ensure(
            [b"IHDR", b"IDAT", b"IEND", b"sRGB"]
                .iter()
                .any(|k| k.as_slice() == kind),
            "unsupported PNG fields",
        )?;
        at = add(at, add(n, 12)?)?;
        ensure(at <= bytes.len(), "invalid PNG chunk bounds")?;
        if kind == b"IEND" {
            ended = true;
            break;
        }
    }
    ensure(ended && at == bytes.len(), "incomplete PNG")?;
    let limits = png::Limits {
        bytes: PNG_WORK_BYTES,
    };
    let decoder = png::Decoder::new_with_limits(std::io::Cursor::new(bytes), limits);
    let mut reader = decoder.read_info().map_err(|e| format!("PNG: {e}"))?;
    let info = reader.info();
    ensure(
        info.width as usize == w && info.height as usize == h,
        "PNG dimensions mismatch",
    )?;
    ensure(
        info.bit_depth == png::BitDepth::Eight
            && !info.interlaced
            && matches!(info.color_type, png::ColorType::Rgb | png::ColorType::Rgba),
        "unsupported PNG sample layout",
    )?;
    let channels = if info.color_type == png::ColorType::Rgb {
        3
    } else {
        4
    };
    ensure(channels == declared_channels, "PNG channel layout mismatch")?;
    let len = pixels
        .checked_mul(channels)
        .ok_or("PNG output size overflow")?;
    ensure(
        reader.output_buffer_size() == Some(len),
        "PNG output size mismatch",
    )?;
    let mut raw = vec![0; len];
    let reported = reader
        .next_frame(&mut raw)
        .map_err(|e| format!("PNG: {e}"))?;
    ensure(reported.buffer_size() == len, "PNG frame size mismatch")?;
    reader.finish().map_err(|e| format!("PNG: {e}"))?;
    let rgba = raw
        .chunks_exact(channels)
        .map(|p| [p[0], p[1], p[2], if channels == 4 { p[3] } else { 255 }])
        .collect::<Vec<_>>();
    ensure(
        rgba.iter().all(|p| p[3] == 255),
        "only opaque bitmap samples are supported",
    )?;
    // For linear filtering, a strictly positive tangent-space Z excludes
    // cancellation of the four decoded normal texels. Keep nearest history.
    if sampler == Sampler::LinearRepeat && usage == Usage::Normal {
        ensure(
            rgba.iter().all(|p| p[2] >= 128),
            "linear bitmap normal requires positive Z at every texel",
        )?;
    }
    Ok(Texels::bitmap(w, h, rgba, usage, sampler))
}

/// The one mesh of a cooked GLB, all of its slots in one: what each wears by itself is the same.
#[cfg(test)]
fn decode(glb: &[u8]) -> Result<Source> {
    Ok(decode_with_bitmap(glb, MAX_BITMAP_PIXELS)?.0)
}

#[cfg(test)]
fn decode_with_bitmap(
    glb: &[u8],
    remaining_pixels: usize,
) -> Result<(Source, Option<BitmapMaterial>)> {
    decode_with_bitmap_bounded(glb, remaining_pixels, DecodeBudget::standard())
}

fn decode_with_bitmap_bounded(
    glb: &[u8],
    remaining_pixels: usize,
    budget: DecodeBudget,
) -> Result<(Source, Option<BitmapMaterial>)> {
    ensure(
        word(glb, 0)? == 0x4654_6c67 && word(glb, 4)? == 2 && word(glb, 8)? as usize == glb.len(),
        "invalid GLB header",
    )?;
    let json_len = word(glb, 12)? as usize;
    ensure(
        json_len <= 256 * 1024 && json_len.is_multiple_of(4) && word(glb, 16)? == 0x4e4f_534a,
        "invalid GLB JSON chunk",
    )?;
    let offset = add(20, json_len)?;
    let start = add(offset, 8)?;
    ensure(
        word(glb, add(offset, 4)?)? == 0x004e_4942
            && add(start, word(glb, offset)? as usize)? == glb.len(),
        "invalid GLB BIN chunk",
    )?;
    let bin = glb.get(start..).ok_or("missing GLB BIN")?;
    ensure(bin.len().is_multiple_of(4), "unaligned GLB BIN")?;
    let doc: Value = serde_json::from_slice(&glb[20..offset]).map_err(|e| e.to_string())?;
    keys(
        &doc,
        &[
            "asset",
            "scene",
            "scenes",
            "nodes",
            "meshes",
            "materials",
            "buffers",
            "bufferViews",
            "accessors",
            "images",
            "textures",
            "samplers",
        ],
    )?;
    ensure(
        doc["asset"] == json!({"version":"2.0"})
            && doc["scene"] == 0
            && doc["scenes"] == json!([{"nodes":[0]}])
            && doc["nodes"] == json!([{"mesh":0}]),
        "unsupported static GLB scene",
    )?;
    ensure(
        doc["buffers"] == json!([{"byteLength":bin.len()}]),
        "external or mismatched GLB buffer",
    )?;
    ensure(
        list(&doc["meshes"]).len() == 1,
        "expected one static GLB mesh",
    )?;
    keys(&doc["meshes"][0], &["primitives"])?;
    let (primitives, slots) = (
        list(&doc["meshes"][0]["primitives"]),
        list(&doc["materials"]),
    );
    ensure(
        (1..=128).contains(&primitives.len()) && slots.len() == primitives.len(),
        "expected a static GLB primitive for each of its slots",
    )?;
    let plain = json!({"metallicFactor":0,"roughnessFactor":1});
    let has_bitmap = ["images", "textures", "samplers"]
        .iter()
        .any(|k| doc.get(*k).is_some());
    ensure(
        !budget.primary_mip() || has_bitmap,
        "CPU mip profile requires a bitmap",
    )?;
    let mut bitmap = if has_bitmap {
        ensure(
            slots.len() == 1,
            "unsupported GLB bitmap fields: expected one primitive and material slot",
        )?;
        keys(
            &slots[0],
            &["name", "pbrMetallicRoughness", "normalTexture"],
        )?;
        let pbr = &slots[0]["pbrMetallicRoughness"];
        keys(
            pbr,
            &[
                "metallicFactor",
                "roughnessFactor",
                "baseColorFactor",
                "baseColorTexture",
                "metallicRoughnessTexture",
            ],
        )?;
        ensure(
            pbr.get("baseColorFactor").is_none()
                || pbr["baseColorFactor"]
                    .as_array()
                    .is_some_and(|a| a.len() == 4 && a.iter().all(|v| v.as_f64() == Some(1.))),
            "unsupported GLB base color factor",
        )?;
        let tex = |t: &Value, i: usize, normal: bool| -> Result<()> {
            let allowed = if normal {
                &["index", "texCoord", "scale"][..]
            } else {
                &["index", "texCoord"][..]
            };
            keys(t, allowed)?;
            ensure(
                t["index"] == i && (t.get("texCoord").is_none() || t["texCoord"] == 0),
                "bitmap requires separate ordered roles and TEXCOORD_0",
            )
        };
        tex(&pbr["baseColorTexture"], 0, false)?;
        let mr = pbr.get("metallicRoughnessTexture").is_some();
        let normal = slots[0].get("normalTexture").is_some();
        if mr {
            tex(&pbr["metallicRoughnessTexture"], 1, false)?;
        }
        if normal {
            tex(&slots[0]["normalTexture"], 1 + usize::from(mr), true)?;
        }
        let count = 1 + usize::from(mr) + usize::from(normal);
        ensure(
            list(&doc["images"]).len() == count
                && doc["textures"]
                    == Value::Array(
                        (0..count)
                            .map(|i| json!({"source":i,"sampler":0}))
                            .collect(),
                    ),
            "unsupported GLB texture/image fields (one distinct image per role)",
        )?;
        let sampler = if budget.primary_mip() {
            ensure(!mr && !normal, "CPU mip profile supports baseColor alone")?;
            ensure(
                doc["samplers"]
                    == json!([{"magFilter":9729,"minFilter":9987,"wrapS":10497,"wrapT":10497}]),
                "CPU mip profile requires explicit 9987/9729 repeat",
            )?;
            // Level zero shares the original linear-repeat interpretation.
            // This catalogue never escapes the opaque native mip type.
            Sampler::LinearRepeat
        } else if doc["samplers"]
            == json!([{"magFilter":9728,"minFilter":9728,"wrapS":10497,"wrapT":10497}])
        {
            Sampler::NearestRepeat
        } else if doc["samplers"]
            == json!([{"magFilter":9729,"minFilter":9729,"wrapS":10497,"wrapT":10497}])
        {
            Sampler::LinearRepeat
        } else {
            return Err(
                "unsupported bitmap sampler (explicit nearest/repeat or linear/repeat, no mipmaps)"
                    .into(),
            );
        };
        let name = slots[0]["name"]
            .as_str()
            .and_then(|s| s.strip_prefix("slot-"));
        ensure(
            name.is_some_and(|n| n.parse::<u32>().is_ok()),
            "unsupported GLB material",
        )?;
        let factor = |v: &Value, key: &str, default: f64, max: f64| -> Result<f64> {
            match v.get(key) {
                None => Ok(default),
                Some(x) => x
                    .as_f64()
                    .filter(|x| (0. ..=max).contains(x))
                    .ok_or_else(|| format!("invalid {key}")),
            }
        };
        let metallic = factor(pbr, "metallicFactor", 1., 1.)?;
        let roughness = factor(pbr, "roughnessFactor", 1., 1.)?;
        let normal_scale = factor(&slots[0]["normalTexture"], "scale", 1., 8.)?;
        // A base-only old cooked material retains exactly its existing semantics.
        ensure(
            mr || (metallic == 0. && roughness == 1.),
            "unsupported bitmap factors without metallicRoughnessTexture",
        )?;
        // A high-detail asset must admit every role before any expensive PNG
        // decode. Recheck each reservation while decoding; the default decoder
        // retains the existing admission order and limits.
        if budget.has_peak_envelope() {
            let mut planned_left = remaining_pixels;
            for index in 0..count {
                let input = bitmap_input(&doc, bin, index, planned_left, budget)?;
                planned_left = planned_left
                    .checked_sub(input.pixels)
                    .ok_or("bitmap pixel budget")?;
            }
        }
        let mut left = remaining_pixels;
        let mut decode = |index, usage| {
            let t = bitmap(&doc, bin, index, usage, sampler, left, budget)?;
            left = left.checked_sub(t.pixels()).ok_or("bitmap pixel budget")?;
            Result::Ok(Arc::new(t))
        };
        let base = decode(0, Usage::Color)?;
        let metallic_roughness = if mr {
            Some(decode(1, Usage::Data)?)
        } else {
            None
        };
        let normal = if normal {
            Some(decode(1 + usize::from(mr), Usage::Normal)?)
        } else {
            None
        };
        Some(BitmapMaterial {
            base,
            metallic_roughness,
            normal,
            metallic,
            roughness,
            normal_scale,
            tangents: None,
        })
    } else {
        None
    };
    for slot in slots.iter().filter(|_| !has_bitmap) {
        keys(slot, &["name", "pbrMetallicRoughness"])?;
        let name = slot["name"].as_str().and_then(|s| s.strip_prefix("slot-"));
        ensure(
            name.is_some_and(|n| n.parse::<u32>().is_ok()) && slot["pbrMetallicRoughness"] == plain,
            "unsupported GLB material",
        )?;
    }
    let mut out = Source {
        positions: vec![],
        indices: vec![],
        normals: Some(vec![]),
        uvs: Some(vec![]),
        colors: Some(vec![]),
        clockwise: false,
    };
    let mut channels = 0;
    for (k, p) in primitives.iter().enumerate() {
        keys(p, &["attributes", "indices", "material", "mode"])?;
        ensure(
            p["mode"] == 4 && p["material"] == k,
            "unsupported GLB primitive mode",
        )?;
        let a = &p["attributes"];
        let needs_tangent = bitmap.as_ref().is_some_and(|b| b.normal.is_some());
        if needs_tangent {
            keys(
                a,
                &["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0", "TANGENT"],
            )?;
        } else {
            keys(a, &["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0"])?;
        }
        channels += 1 + a.as_object().map_or(0, |a| a.len());
        let before = out.positions.len() / 3;
        let (vertices, positions) = floats(
            &doc,
            bin,
            index(&a["POSITION"])?,
            ("VEC3", 3),
            [-1000., 1000.],
        )?;
        ensure(before + vertices <= MAX_VERTICES, "GLB vertex budget")?;
        out.positions.extend(positions);
        let channel = |name: &str, shape, range, kept: &mut Option<Vec<f64>>, take: usize| {
            let (count, values) = floats(&doc, bin, index(&a[name])?, shape, range)?;
            ensure(count == vertices, "GLB attribute count mismatch")?;
            if let Some(kept) = kept {
                kept.extend(values.chunks_exact(shape.1).flat_map(|v| &v[..take]));
            }
            Result::Ok(())
        };
        channel("NORMAL", ("VEC3", 3), [-1., 1.], &mut out.normals, 3)?;
        if needs_tangent {
            let mut kept = Some(Vec::new());
            channel("TANGENT", ("VEC4", 4), [-1., 1.], &mut kept, 4)?;
            let raw = kept.expect("validated TANGENT");
            let tangent: Vec<[f64; 4]> = raw.as_chunks::<4>().0.to_vec();
            bitmap.as_mut().expect("normal map has bitmap").tangents = Some(Arc::new(tangent));
        }
        // Of a mesh whose slots do not all have some, none is told.
        if a.get("TEXCOORD_0").is_some() {
            channel("TEXCOORD_0", ("VEC2", 2), [-64., 64.], &mut out.uvs, 2)?;
        } else {
            out.uvs = None;
        }
        // Nothing lets through by its fourth channel: a material of its own is opaque.
        if a.get("COLOR_0").is_some() {
            channel("COLOR_0", ("VEC4", 4), [0., 1.], &mut out.colors, 3)?;
        } else {
            out.colors = None;
        }
        let (ct, count, range) = accessor(&doc, index(&p["indices"])?, "SCALAR", 1, bin.len())?;
        let read: Vec<u32> = if ct == 5123 {
            let words = bin[range].as_chunks::<2>().0.iter();
            words.map(|&a| u16::from_le_bytes(a).into()).collect()
        } else {
            let words = bin[range].as_chunks::<4>().0.iter();
            words.map(|&a| u32::from_le_bytes(a)).collect()
        };
        ensure(
            count.is_multiple_of(3) && read.iter().all(|&i| (i as usize) < vertices),
            "GLB triangles out of bounds",
        )?;
        ensure(
            out.indices.len() + count <= 3 * MAX_TRIANGLES,
            "GLB triangle budget",
        )?;
        out.indices
            .extend(read.into_iter().map(|i| i + before as u32));
    }
    ensure(
        list(&doc["accessors"]).len() == channels
            && list(&doc["bufferViews"]).len()
                == channels + bitmap.as_ref().map_or(0, BitmapMaterial::images),
        "unsupported GLB data channels",
    )?;
    ensure(
        !has_bitmap || out.uvs.is_some(),
        "bitmap requires TEXCOORD_0",
    )?;
    if let Some(tangents) = bitmap.as_ref().and_then(|b| b.tangents.as_ref()) {
        validate_tangents(&out, tangents)?;
    }
    Ok((out, bitmap))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(not(target_arch = "wasm32"))]
    use crate::Renderer;
    use crate::{ColorRenderer, Scene};

    fn unhex(s: &str) -> Vec<u8> {
        s.as_bytes()
            .as_chunks::<2>()
            .0
            .iter()
            .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
            .collect()
    }

    fn parts() -> Vec<([u8; 32], Vec<u8>)> {
        // Actual cookStaticMeshGlbParts output, 1 triangle per GLB, default
        // material. The third asset is the first moved +0.5 in Z.
        let data: Value =
            serde_json::from_str(include_str!("../tests/fixtures/static-optics-assets.json"))
                .unwrap();
        data.as_array()
            .unwrap()
            .iter()
            .map(|a| {
                (
                    unhex(a["sha256"].as_str().unwrap()).try_into().unwrap(),
                    unhex(a["hex"].as_str().unwrap()),
                )
            })
            .collect()
    }

    fn source(nodes: Value) -> String {
        json!({"version":"2","camera":{"kind":"orthographic","position":[0,0,4],
            "target":[0,0,0],"left":-1.2,"right":1.2,"bottom":-1.2,"top":1.2},
            "lights":[{"kind":"ambient","color":"#ffffff","intensity":1}],
            // What the cooker says of every slot.
            "materials":[{"id":"cooked","baseColor":[1,1,1],"roughness":1}],
            "nodes":nodes})
        .to_string()
    }

    fn guides(s: &str, assets: Option<&PreparedStaticAssets>) -> Vec<(usize, u32)> {
        let scene = Scene::parse_with_assets(s, &mut MeshCache::default(), assets).unwrap();
        let view = scene.view(64, 64);
        (0..4096)
            .map(|i| {
                let (_, cosine, hit) = scene.primary(
                    i as f64 % 64. + 0.5 - 32.,
                    32. - (i / 64) as f64 - 0.5,
                    view,
                );
                hit.map_or((0, 0), |h| {
                    (h.object + 1, ((h.t * cosine) as f32).to_bits())
                })
            })
            .collect()
    }

    #[test]
    fn cooked_glb_matches_inline_and_two_parts_preserve_depth_and_coverage() {
        let f = parts();
        let assets = PreparedStaticAssets::new(&[
            StaticAsset {
                id: "a",
                sha256: f[0].0,
                glb: &f[0].1,
            },
            StaticAsset {
                id: "b",
                sha256: f[1].0,
                glb: &f[1].1,
            },
        ])
        .unwrap();
        let compare = |nodes, indices| {
            let reference = source(json!([{"id":"reference","material":"cooked","mesh":{
                "positions":[-1,-1,0,1,-1,0,1,1,0,-1,1,0],"indices":indices}}]));
            let input = source(nodes);
            let plain = ColorRenderer::default()
                .render(&reference, 64, 64)
                .unwrap()
                .to_vec();
            let mut renderer = ColorRenderer::default();
            let actual = renderer
                .render_with_assets(&input, 64, 64, 1, &assets)
                .unwrap();
            assert_eq!(actual, plain);
            let expected = guides(&reference, None);
            let got = guides(&input, Some(&assets));
            assert!(got.iter().any(|(id, _)| *id == 1));
            for ((id, depth), (eid, edepth)) in got.iter().zip(expected) {
                assert_eq!((*id != 0, *depth), (eid != 0, edepth));
            }
            got
        };
        compare(json!([{"id":"left","asset":"a"}]), json!([0, 1, 2]));
        let split = compare(
            json!([{"id":"left","asset":"a"},{"id":"right","asset":"b"}]),
            json!([0, 1, 2, 0, 2, 3]),
        );
        assert!(split.iter().any(|(id, _)| *id == 2));
    }

    #[test]
    fn revision_is_revalidated_and_default_path_stays_fail_closed() {
        let f = parts();
        let one = || StaticAsset {
            id: "a",
            sha256: f[0].0,
            glb: &f[0].1,
        };
        let updated = || StaticAsset {
            id: "a",
            sha256: f[2].0,
            glb: &f[2].1,
        };
        let input = source(json!([{"id":"left","asset":"a"}]));
        let err = PreparedStaticAssets::new(&[StaticAsset {
            glb: &f[0].1,
            ..updated()
        }])
        .err()
        .unwrap();
        assert_eq!(err, "GLB SHA-256 mismatch");
        assert!(
            PreparedStaticAssets::new(&[one(), updated()])
                .err()
                .unwrap()
                .contains("duplicate")
        );
        let empty = PreparedStaticAssets::default();
        let ok = PreparedStaticAssets::new(&[one()]).unwrap();
        let new = PreparedStaticAssets::new(&[updated()]).unwrap();
        let mut renderer = ColorRenderer::default();
        let first = renderer
            .render_with_assets(&input, 64, 64, 1, &ok)
            .unwrap()
            .to_vec();
        assert!(
            renderer
                .render_with_assets(&input, 64, 64, 1, &empty)
                .unwrap_err()
                .contains("not admitted")
        );
        assert_eq!(
            renderer.render(&input, 64, 64).unwrap_err(),
            "catalog assets need a host asset catalog"
        );
        assert_eq!(
            renderer.render_with_assets(&input, 64, 64, 1, &ok).unwrap(),
            first
        );
        assert_eq!(
            renderer.traced_pixels(),
            0,
            "redraw should reuse immutable geometry"
        );
        let same = |digest: [u8; 32], bytes: &[u8]| {
            let err = PreparedStaticAssets::new(&[StaticAsset {
                id: "a",
                sha256: digest,
                glb: bytes,
            }])
            .err()
            .unwrap();
            assert!(!err.contains("SHA-256"), "test must reach data validation");
        };
        let broken = &f[0].1[..80];
        same(Sha256::digest(broken).into(), broken);
        assert_ne!(guides(&input, Some(&ok)), guides(&input, Some(&new)));
        renderer
            .render_with_assets(&input, 64, 64, 1, &new)
            .unwrap();
        assert!(
            renderer.traced_pixels() > 0,
            "new revision must invalidate cached frame"
        );
        for node in [
            json!({"id":"left","asset":"https://example.test/x.glb"}),
            json!({"id":"left","asset":"a","primitive":{"kind":"sphere"}}),
            json!({"id":"left","asset":"a","uri":"file.glb"}),
        ] {
            let invalid = source(json!([node]));
            assert!(
                renderer
                    .render_with_assets(&invalid, 64, 64, 1, &ok)
                    .is_err()
            );
        }
    }

    type Row = (String, [u8; 32], Vec<u8>);
    /// Three bodies as the cooker wrote them: one, one of two slots that has colours, and a box that has coordinates.
    fn bodies() -> [Row; 3] {
        let scenes = include_str!("../tests/fixtures/same-picture-scenes.json");
        let rows = crate::approved::read(&serde_json::from_str(scenes).unwrap());
        rows.try_into().expect("three bodies")
    }
    fn records(rows: &[Row]) -> Vec<StaticAsset<'_>> {
        rows.iter()
            .map(|(id, sha256, glb)| StaticAsset {
                id,
                sha256: *sha256,
                glb,
            })
            .collect()
    }
    /// A GLB whose document was changed, approved as it is now.
    fn changed(glb: &[u8], change: impl FnOnce(&mut Value)) -> Row {
        let long = word(glb, 12).unwrap() as usize;
        let mut doc: Value = serde_json::from_slice(&glb[20..20 + long]).unwrap();
        change(&mut doc);
        let mut text = doc.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let rest = &glb[20 + long..];
        let all = (20 + text.len() + rest.len()) as u32;
        let mut out = glb[..8].to_vec();
        out.extend(
            [all, text.len() as u32, 0x4e4f_534a]
                .map(u32::to_le_bytes)
                .as_flattened(),
        );
        out.extend(text);
        out.extend(rest);
        ("changed".to_owned(), Sha256::digest(&out).into(), out)
    }

    // Synthetic 2x2 RGBA texture. UV origin is at the top left (glTF).
    fn bitmap_quad(pixels: &[u8; 16]) -> Row {
        bitmap_quad_size(2, 2, pixels)
    }
    fn bitmap_quad_size(w: u32, h: u32, pixels: &[u8]) -> Row {
        let mut image = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut image, w, h);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(pixels).unwrap();
            writer.finish().unwrap();
        }
        let mut bin = Vec::<u8>::new();
        for v in [-1_f32, -1., 0., 1., -1., 0., 1., 1., 0., -1., 1., 0.] {
            bin.extend(v.to_le_bytes());
        }
        for v in [0_f32, 0., 1.].repeat(4) {
            bin.extend(v.to_le_bytes());
        }
        for v in [0_f32, 1., 1., 1., 1., 0., 0., 0.] {
            bin.extend(v.to_le_bytes());
        }
        for v in [0_u16, 1, 2, 0, 2, 3] {
            bin.extend(v.to_le_bytes());
        }
        let image_at = bin.len();
        assert_eq!(image_at, 140);
        bin.extend(&image);
        bin.resize(bin.len().next_multiple_of(4), 0);
        let doc = json!({
            "asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],
            "nodes":[{"mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0,"NORMAL":1,"TEXCOORD_0":2},
              "indices":3,"mode":4,"material":0}]}],
            "materials":[{"name":"slot-0","pbrMetallicRoughness":{"metallicFactor":0,"roughnessFactor":1,
              "baseColorTexture":{"index":0}}}],
            "images":[{"mimeType":"image/png","bufferView":4}],
            "textures":[{"source":0,"sampler":0}],"samplers":[{"magFilter":9728,"minFilter":9728,"wrapS":10497,"wrapT":10497}],
            "buffers":[{"byteLength":bin.len()}],
            "bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":48,"target":34962},
              {"buffer":0,"byteOffset":48,"byteLength":48,"target":34962},
              {"buffer":0,"byteOffset":96,"byteLength":32,"target":34962},
              {"buffer":0,"byteOffset":128,"byteLength":12,"target":34963},
              {"buffer":0,"byteOffset":image_at,"byteLength":image.len()}],
            "accessors":[{"bufferView":0,"componentType":5126,"count":4,"type":"VEC3","min":[-1,-1,0],"max":[1,1,0]},
              {"bufferView":1,"componentType":5126,"count":4,"type":"VEC3"},
              {"bufferView":2,"componentType":5126,"count":4,"type":"VEC2"},
              {"bufferView":3,"componentType":5123,"count":6,"type":"SCALAR"}]
        });
        let mut text = doc.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let mut out = vec![];
        for v in [
            0x4654_6c67_u32,
            2,
            (28 + text.len() + bin.len()) as u32,
            text.len() as u32,
            0x4e4f_534a,
        ] {
            out.extend(v.to_le_bytes());
        }
        out.extend(text);
        out.extend((bin.len() as u32).to_le_bytes());
        out.extend(0x004e_4942_u32.to_le_bytes());
        out.extend(bin);
        ("bitmap".to_string(), Sha256::digest(&out).into(), out)
    }

    fn pbr_quad(hand: f32, normal_sample: [u8; 4]) -> Row {
        pbr_maps(hand, Some(normal_sample))
    }
    fn pbr_maps(hand: f32, normal_sample: Option<[u8; 4]>) -> Row {
        pbr_maps_tangent(hand, normal_sample, [1., 0., 0.])
    }
    fn pbr_maps_tangent(hand: f32, normal_sample: Option<[u8; 4]>, tangent: [f32; 3]) -> Row {
        pbr_maps_tangent_mr(hand, normal_sample, tangent, [13, 64, 192, 255])
    }

    fn pbr_maps_tangent_mr(
        hand: f32,
        normal_sample: Option<[u8; 4]>,
        tangent: [f32; 3],
        mr: [u8; 4],
    ) -> Row {
        let row = bitmap_quad(&[
            255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255,
        ]);
        let long = word(&row.2, 12).unwrap() as usize;
        let mut doc: Value = serde_json::from_slice(&row.2[20..20 + long]).unwrap();
        let mut bin = row.2[28 + long..].to_vec();
        if normal_sample.is_some() {
            let at = bin.len();
            for _ in 0..4 {
                for v in [tangent[0], tangent[1], tangent[2], hand] {
                    bin.extend(v.to_le_bytes());
                }
            }
            let view = doc["bufferViews"].as_array().unwrap().len();
            doc["bufferViews"]
                .as_array_mut()
                .unwrap()
                .push(json!({"buffer":0,"byteOffset":at,"byteLength":64,"target":34962}));
            let tangent = doc["accessors"].as_array().unwrap().len();
            doc["accessors"]
                .as_array_mut()
                .unwrap()
                .push(json!({"bufferView":view,"componentType":5126,"count":4,"type":"VEC4"}));
            doc["meshes"][0]["primitives"][0]["attributes"]["TANGENT"] = tangent.into();
        }
        for (i, pixel) in std::iter::once(mr).chain(normal_sample).enumerate() {
            let mut image = Vec::new();
            {
                let mut encoder = png::Encoder::new(&mut image, 2, 2);
                encoder.set_color(png::ColorType::Rgba);
                encoder.set_depth(png::BitDepth::Eight);
                let mut writer = encoder.write_header().unwrap();
                writer.write_image_data(&pixel.repeat(4)).unwrap();
                writer.finish().unwrap();
            }
            let at = bin.len();
            bin.extend(&image);
            bin.resize(bin.len().next_multiple_of(4), 0);
            let view = doc["bufferViews"].as_array().unwrap().len();
            doc["bufferViews"]
                .as_array_mut()
                .unwrap()
                .push(json!({"buffer":0,"byteOffset":at,"byteLength":image.len()}));
            doc["images"]
                .as_array_mut()
                .unwrap()
                .push(json!({"mimeType":"image/png","bufferView":view}));
            doc["textures"]
                .as_array_mut()
                .unwrap()
                .push(json!({"source":i+1,"sampler":0}));
        }
        doc["materials"][0]["pbrMetallicRoughness"]["metallicRoughnessTexture"] =
            json!({"index":1});
        doc["materials"][0]["pbrMetallicRoughness"]["metallicFactor"] = json!(0.5);
        doc["materials"][0]["pbrMetallicRoughness"]["roughnessFactor"] = json!(0.8);
        if normal_sample.is_some() {
            doc["materials"][0]["normalTexture"] = json!({"index":2,"scale":0.75});
        }
        doc["buffers"][0]["byteLength"] = bin.len().into();
        let mut text = doc.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let mut out = vec![];
        for v in [
            0x4654_6c67_u32,
            2,
            (28 + text.len() + bin.len()) as u32,
            text.len() as u32,
            0x4e4f_534a,
        ] {
            out.extend(v.to_le_bytes());
        }
        out.extend(text);
        out.extend((bin.len() as u32).to_le_bytes());
        out.extend(0x004e_4942_u32.to_le_bytes());
        out.extend(bin);
        ("bitmap".to_string(), Sha256::digest(&out).into(), out)
    }

    // Opt-in exporter: no stored image or new asset; the existing fixture helpers
    // are the sole producer of the bytes used by both render paths.
    #[test]
    #[ignore = "explicit diagnostic export for the native/Three bitmap witness"]
    #[cfg(not(target_arch = "wasm32"))]
    fn export_bitmap_three_witness() {
        let out = std::path::PathBuf::from(
            std::env::var_os("THIS3D_BITMAP_WITNESS_OUT").expect("output path required"),
        );
        assert!(!out.exists(), "refuse an existing export");
        let frames = [
            (
                "base",
                bitmap_quad(&[
                    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255,
                ]),
            ),
            (
                "base-flat",
                bitmap_quad(&[
                    128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255,
                ]),
            ),
            ("mr", pbr_maps(-1., None)),
            (
                "mr-swapped",
                pbr_maps_tangent_mr(-1., None, [1., 0., 0.], [13, 192, 64, 255]),
            ),
            (
                "mr-r",
                pbr_maps_tangent_mr(-1., None, [1., 0., 0.], [231, 64, 192, 255]),
            ),
            ("normal-minus", pbr_quad(-1., [191, 159, 255, 255])),
            ("normal-plus", pbr_quad(1., [191, 159, 255, 255])),
            ("normal-flat", pbr_quad(-1., [128, 128, 255, 255])),
        ];
        let hex = |bytes: &[u8]| {
            use std::fmt::Write as _;
            let mut out = String::with_capacity(bytes.len() * 2);
            for b in bytes {
                write!(out, "{b:02x}").unwrap();
            }
            out
        };
        let mut rows = Vec::new();
        let mut pictures = Vec::new();
        for (name, mut row) in frames {
            row.0 = name.to_owned();
            rows.push(json!({"id":name,"sha256":hex(&row.1),"bytes":&row.2}));
            let assets = PreparedStaticAssets::new(&records(&[row])).unwrap();
            for (view, position, direction) in [
                ("front", [0., 0., 4.], [-1., 0.4, -1.]),
                ("left", [-1.4, 0.6, 4.], [-1., -0.4, -1.]),
                ("right", [1.4, -0.6, 4.], [1., 0.4, -1.]),
            ] {
                let mut doc: Value =
                    serde_json::from_str(&source(json!([{"id":"photo","asset":name}]))).unwrap();
                doc["camera"]["position"] = json!(position);
                if !name.starts_with("base") {
                    doc["lights"] = json!([{"kind":"ambient","color":"#ffffff","intensity":0.1},
                        {"kind":"directional","direction":direction,"intensity":2.}]);
                }
                let input = doc.to_string();
                let mut renderer = ColorRenderer::default();
                let pixels = renderer
                    .render_with_assets(&input, 64, 64, 1, &assets)
                    .unwrap()
                    .to_vec();
                let surface = guides(&input, Some(&assets));
                pictures.push(json!({"asset":name,"view":view,"scene":doc,
                    "sceneText":input,"sceneSha256":hex(&Sha256::digest(input.as_bytes())),
                    "rgba":pixels,"ids":surface.iter().map(|&(id,_)|id).collect::<Vec<_>>(),
                    "depth":surface.iter().map(|&(_,bits)|f32::from_bits(bits)).collect::<Vec<_>>() }));
            }
        }
        let output = json!({"contract":"bitmap-native-three-witness/v1","width":64,"height":64,
            "samples":1,"fixtures":rows,"frames":pictures});
        std::fs::write(&out, serde_json::to_vec(&output).unwrap()).unwrap();
    }

    // Companion control only. Keep the original export and its parity result
    // unchanged; consume its exact GLB and scene bytes, vary only the sky colour.
    #[test]
    #[ignore = "explicit diagnostic background experiment"]
    #[cfg(not(target_arch = "wasm32"))]
    fn export_bitmap_three_background_witness() {
        let input = std::fs::read(
            std::env::var_os("THIS3D_BITMAP_WITNESS_OUT")
                .expect("original native receipt required"),
        )
        .unwrap();
        assert!(input.len() <= 8 * 1024 * 1024);
        let out = std::path::PathBuf::from(
            std::env::var_os("THIS3D_BITMAP_BACKGROUND_OUT").expect("new output path required"),
        );
        assert!(!out.exists(), "refuse an existing export");
        let original: Value = serde_json::from_slice(&input).unwrap();
        assert_eq!(original["contract"], "bitmap-native-three-witness/v1");
        assert_eq!(original["width"], 64);
        assert_eq!(original["height"], 64);
        assert_eq!(original["samples"], 1);
        let names = [
            "base",
            "base-flat",
            "mr",
            "mr-swapped",
            "mr-r",
            "normal-minus",
            "normal-plus",
            "normal-flat",
        ];
        let views = ["front", "left", "right"];
        let hex = |bytes: &[u8]| {
            use std::fmt::Write as _;
            let mut out = String::with_capacity(bytes.len() * 2);
            for b in bytes {
                write!(out, "{b:02x}").unwrap();
            }
            out
        };
        let mut rows = Vec::new();
        let mut found = std::collections::BTreeSet::new();
        for row in original["fixtures"].as_array().unwrap() {
            let name = row["id"].as_str().unwrap();
            assert!(names.contains(&name) && found.insert(name));
            let bytes: Vec<u8> = serde_json::from_value(row["bytes"].clone()).unwrap();
            let hash: [u8; 32] = Sha256::digest(&bytes).into();
            assert_eq!(hex(&hash), row["sha256"].as_str().unwrap());
            rows.push((name.to_owned(), hash, bytes));
        }
        assert_eq!(found.len(), names.len());
        let assets = PreparedStaticAssets::new(&records(&rows)).unwrap();
        let mut pictures = Vec::new();
        let mut seen = std::collections::BTreeSet::new();
        for frame in original["frames"].as_array().unwrap() {
            let name = frame["asset"].as_str().unwrap();
            let view = frame["view"].as_str().unwrap();
            assert!(names.contains(&name) && views.contains(&view) && seen.insert((name, view)));
            let scene = frame["sceneText"].as_str().unwrap();
            assert_eq!(
                hex(&Sha256::digest(scene.as_bytes())),
                frame["sceneSha256"].as_str().unwrap()
            );
            let doc: Value = serde_json::from_str(scene).unwrap();
            assert_eq!(doc, frame["scene"]);
            assert!(doc.get("environment").is_none());
            assert_eq!(doc["nodes"], json!([{"id":"photo","asset":name}]));
            let old = guides(scene, Some(&assets));
            let old_ids: Vec<usize> = serde_json::from_value(frame["ids"].clone()).unwrap();
            let old_depth: Vec<f32> = serde_json::from_value(frame["depth"].clone()).unwrap();
            assert_eq!(old.len(), old_ids.len());
            assert_eq!(old.len(), old_depth.len());
            assert!(
                old.iter()
                    .enumerate()
                    .all(|(i, &(id, bits))| id == old_ids[i] && bits == old_depth[i].to_bits())
            );
            for (background, color) in [("black", "#000000"), ("red", "#ff0000")] {
                let mut modified = doc.clone();
                modified["environment"] = json!({"sky":{"mode":"color","zenith":color}});
                let scene = modified.to_string();
                let mut renderer = ColorRenderer::default();
                let pixels = renderer
                    .render_with_assets(&scene, 64, 64, 1, &assets)
                    .unwrap()
                    .to_vec();
                let surface = guides(&scene, Some(&assets));
                assert_eq!(surface, old);
                pictures.push(json!({"asset":name,"view":view,"background":background,"scene":modified,
                    "sceneText":scene,"sceneSha256":hex(&Sha256::digest(scene.as_bytes())),
                    "originalSceneSha256":frame["sceneSha256"],"rgba":pixels,
                    "ids":surface.iter().map(|&(id,_)|id).collect::<Vec<_>>(),
                    "depth":surface.iter().map(|&(_,bits)|f32::from_bits(bits)).collect::<Vec<_>>() }));
            }
        }
        assert_eq!(seen.len(), names.len() * views.len());
        let output = json!({"contract":"bitmap-native-three-background/v1",
            "originalNativeSha256":hex(&Sha256::digest(&input)),"width":64,"height":64,"samples":1,
            "fixtures":rows.iter().map(|(id,hash,_)|json!({"id":id,"sha256":hex(hash)})).collect::<Vec<_>>(),
            "frames":pictures});
        std::fs::write(&out, serde_json::to_vec(&output).unwrap()).unwrap();
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn native_high_detail_quad() -> Row {
        // Start from the existing admitted GLB grammar (including UVs,
        // tangent frames and sampler). Replace the three image views with
        // uniform, compressible native-resolution PNGs, not resampled images.
        let row = pbr_quad(-1., [128, 128, 255, 255]);
        let long = word(&row.2, 12).unwrap() as usize;
        let mut doc: Value = serde_json::from_slice(&row.2[20..20 + long]).unwrap();
        let mut bin = row.2[28 + long..].to_vec();
        let side = 2048_usize;
        for (role, pixel) in [[255, 0, 0, 255], [13, 64, 192, 255], [128, 128, 255, 255]]
            .into_iter()
            .enumerate()
        {
            let mut raw = pixel.repeat(side * side);
            // A one-texel-wide edge gives an independent native-resolution
            // witness; it would disappear under reduction to 1024².
            if role == 0 {
                for row in raw.chunks_exact_mut(4 * side) {
                    row[4 * (side - 1)..].copy_from_slice(&[0, 0, 255, 255]);
                }
            }
            let mut image = Vec::new();
            {
                let mut encoder = png::Encoder::new(&mut image, side as u32, side as u32);
                encoder.set_color(png::ColorType::Rgba);
                encoder.set_depth(png::BitDepth::Eight);
                let mut writer = encoder.write_header().unwrap();
                writer.write_image_data(&raw).unwrap();
                writer.finish().unwrap();
            }
            let at = bin.len();
            bin.extend(&image);
            bin.resize(bin.len().next_multiple_of(4), 0);
            let view = doc["images"][role]["bufferView"].as_u64().unwrap() as usize;
            doc["bufferViews"][view] = json!({"buffer":0,"byteOffset":at,"byteLength":image.len()});
        }
        doc["buffers"][0]["byteLength"] = bin.len().into();
        let mut text = doc.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let mut out = vec![];
        for v in [
            0x4654_6c67_u32,
            2,
            (28 + text.len() + bin.len()) as u32,
            text.len() as u32,
            0x4e4f_534a,
        ] {
            out.extend(v.to_le_bytes());
        }
        out.extend(text);
        out.extend((bin.len() as u32).to_le_bytes());
        out.extend(0x004e_4942_u32.to_le_bytes());
        out.extend(bin);
        ("bitmap".to_string(), Sha256::digest(&out).into(), out)
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn native_cpu_high_detail_is_explicit_bounded_and_keeps_source_texels() {
        let rows = [native_high_detail_quad()];
        let records = records(&rows);
        let glb = &rows[0].2;
        assert!(glb.len() <= MAX_BYTES);
        let ordinary = PreparedStaticAssets::new(&records).err().unwrap();
        assert!(ordinary.contains("pixel budget"), "{ordinary}");
        // The serialized catalogue entrypoint used by WASM keeps the same
        // default: neither writing a high-detail GLB nor reusing a default
        // prepared handle grants the native CPU capability.
        let mut written = Vec::new();
        written.extend((rows[0].0.len() as u32).to_le_bytes());
        written.extend((glb.len() as u32).to_le_bytes());
        written.extend(rows[0].1);
        written.extend(rows[0].0.as_bytes());
        written.extend(glb);
        let refused = PreparedStaticAssets::default()
            .written(&written)
            .err()
            .unwrap();
        assert!(refused.contains("pixel budget"), "{refused}");

        let peak = 96 * 1024 * 1024;
        let small = PreparedStaticAssets::prepare_cpu_high_detail(&records, peak - 1)
            .err()
            .unwrap();
        assert!(small.contains("peak envelope"), "{small}");
        let prepared = PreparedStaticAssets::prepare_cpu_high_detail(&records, peak).unwrap();
        assert_eq!(prepared.decoded_texture_bytes(), 48 * 1024 * 1024);
        assert_eq!(prepared.peak_texture_envelope_bytes(), peak);
        let bitmap = prepared
            .inner
            .get("bitmap")
            .unwrap()
            .bitmap
            .as_ref()
            .unwrap();
        assert_eq!(bitmap.base.pixels(), 2048 * 2048);
        assert_eq!(
            bitmap.metallic_roughness.as_ref().unwrap().pixels(),
            2048 * 2048
        );
        assert_eq!(bitmap.normal.as_ref().unwrap().pixels(), 2048 * 2048);
        use glam::DVec3 as V;
        assert_eq!(bitmap.base.at(1. - 1.5 / 2048., 0.5).0, V::new(1., 0., 0.));
        assert_eq!(bitmap.base.at(1. - 0.5 / 2048., 0.5).0, V::new(0., 0., 1.));
        let input = source(json!([{"id":"photo","asset":"bitmap"}]));
        let pixels = prepared.render(&input, 32, 32, 1).unwrap();
        assert_eq!(pixels.len(), 32 * 32 * 4);
        assert!(pixels.as_chunks::<4>().0.iter().any(|p| p[0] > p[2]));
        let with_unrendered_label =
            source(json!([{"id":"photo","asset":"bitmap","label":"not drawn"}]));
        let refusal = prepared
            .render(&with_unrendered_label, 8, 8, 1)
            .unwrap_err();
        assert!(refusal.contains("unrendered fields") && refusal.contains("label"));
        // The opaque high-detail value exposes no PreparedStaticAssets handle.
    }

    #[test]
    fn cubic_tangent_certificate_covers_a_rotating_frame_but_not_an_antipode() {
        use glam::DMat3 as M;
        let a = M::IDENTITY;
        let b = M::from_rotation_z(std::f64::consts::FRAC_PI_2);
        let c = M::from_rotation_z(std::f64::consts::FRAC_PI_4);
        assert!(qualified_frame_triangle([a, b, c]));
        // Independent determinant formula on this family: convex combinations
        // of rotations about Z are complex rotations/scales in XY, with
        // determinant |sum w_i exp(i*theta_i)|^2.
        for i in 0..=32 {
            for j in 0..=32 - i {
                let x = f64::from(i) / 32.;
                let y = f64::from(j) / 32.;
                let z = 1. - x - y;
                let expected = (x + z * std::f64::consts::FRAC_1_SQRT_2).powi(2)
                    + (y + z * std::f64::consts::FRAC_1_SQRT_2).powi(2);
                assert!(((a * x + b * y + c * z).determinant() - expected).abs() < 1e-12);
                assert!(expected >= 0.5 - 1e-12);
            }
        }
        let inverse = M::from_diagonal(glam::DVec3::new(-1., -1., 1.));
        assert!(((a + inverse) * 0.5).determinant().abs() < 1e-12);
        assert!(!qualified_frame_triangle([a, inverse, c]));
    }

    #[test]
    fn bitmap_pbr_uses_linear_g_b_and_signed_authored_tangent_frame() {
        use crate::trace::Contact;
        use glam::DVec3 as V;
        let row = pbr_quad(-1., [191, 159, 255, 255]);
        assert!(decode_with_bitmap(&row.2, 11).is_err());
        let input = source(json!([{"id":"photo","asset":"bitmap"}]));
        let evaluate = |row: Row| {
            let assets = PreparedStaticAssets::new(&records(&[row])).unwrap();
            let b = assets.get("bitmap").unwrap().bitmap.as_ref().unwrap();
            assert_eq!(b.pixels(), 12);
            assert_eq!(
                b.metallic_roughness.as_ref().unwrap().at(0.25, 0.25).0,
                V::new(13. / 255., 64. / 255., 192. / 255.)
            );
            let scene =
                Scene::parse_with_assets(&input, &mut MeshCache::default(), Some(&assets)).unwrap();
            let obj = &scene.objects[0];
            let point = V::new(-0.5, 0.5, 0.);
            let hit = obj
                .mesh
                .as_ref()
                .unwrap()
                .hit(
                    obj.local(point + V::Z),
                    obj.to_local(-V::Z),
                    0.,
                    10.,
                    true,
                    false,
                )
                .unwrap();
            let c = Contact {
                t: hit.t,
                outward: V::Z,
                shading: V::Z,
                patch: hit.patch,
            };
            let skin = &scene.skins[usize::from(obj.surface.skin.unwrap())];
            let seen = skin.seen(obj, &c, point, -V::Z).unwrap();
            assert!((seen.surface.roughness - 0.8 * 64. / 255.).abs() < 1e-12);
            assert!((seen.surface.metal - 0.5 * 192. / 255.).abs() < 1e-12);
            assert_eq!(seen.surface.color, V::X);
            seen.shading
        };
        let a = evaluate(row.clone());
        let b = evaluate(pbr_quad(1., [191, 159, 255, 255]));
        let n = V::new(
            0.75 * (191. / 255. * 2. - 1.),
            0.75 * (159. / 255. * 2. - 1.),
            1.,
        );
        assert!((a - V::new(n.x, -n.y, n.z).normalize()).length() < 1e-12);
        assert!((b - n.normalize()).length() < 1e-12);
        // Full-render dependency and unchanged geometry guides under a side light.
        let mut doc: Value = serde_json::from_str(&input).unwrap();
        doc["lights"] = json!([{"kind":"ambient","color":"#ffffff","intensity":0.1},
            {"kind":"directional","direction":[-1.,0.4,-1.],"intensity":2.}]);
        let input = doc.to_string();
        let assets = PreparedStaticAssets::new(&records(&[row])).unwrap();
        let flat =
            PreparedStaticAssets::new(&records(&[pbr_quad(-1., [128, 128, 255, 255])])).unwrap();
        let mut renderer = ColorRenderer::default();
        let tilted = renderer
            .render_with_assets(&input, 64, 64, 1, &assets)
            .unwrap()
            .to_vec();
        let flat_pixels = renderer
            .render_with_assets(&input, 64, 64, 1, &flat)
            .unwrap()
            .to_vec();
        assert_ne!(tilted, flat_pixels);
        assert_eq!(guides(&input, Some(&assets)), guides(&input, Some(&flat)));
        let wrong = source(json!([{"id":"photo","asset":"bitmap","scale":[2,1,1]}]));
        assert!(
            renderer
                .render_with_assets(&wrong, 64, 64, 1, &assets)
                .is_err()
        );
    }

    #[test]
    fn bitmap_refused_frame_preserves_material_and_opaque_contact() {
        use crate::trace::{Contact, Ray};
        use glam::DVec3 as V;
        let row = pbr_quad(-1., [191, 159, 255, 255]);
        let input = source(json!([{"id":"photo","asset":"bitmap"}]));
        let assets = PreparedStaticAssets::new(&records(&[row])).unwrap();
        let mut scene =
            Scene::parse_with_assets(&input, &mut MeshCache::default(), Some(&assets)).unwrap();
        let point = V::new(-0.5, 0.5, 0.);
        let ray = Ray {
            origin: point + V::Z,
            direction: -V::Z,
        };
        let before = scene.hit(ray, 0., 10.).unwrap();
        let obj = &scene.objects[0];
        let contact = obj
            .mesh
            .as_ref()
            .unwrap()
            .hit(
                obj.local(ray.origin),
                obj.to_local(ray.direction),
                0.,
                10.,
                true,
                false,
            )
            .unwrap();
        let c = Contact {
            t: contact.t,
            outward: V::Z,
            shading: V::Z,
            patch: contact.patch,
        };
        let k = usize::from(obj.surface.skin.unwrap());
        let good = scene.skins[k].seen(obj, &c, point, -V::Z).unwrap();
        assert_ne!(good.shading, V::Z);
        assert_eq!(good.surface.color, V::X);
        assert!((good.surface.roughness - 0.8 * 64. / 255.).abs() < 1e-12);
        assert!((good.surface.metal - 0.5 * 192. / 255.).abs() < 1e-12);
        // Deliberate internal fault after successful admission. A malformed
        // frame does not turn a valid opaque texture into bare material.
        scene.skins[k].bitmap_tangents = Some(Arc::new(Vec::new()));
        let fallback = scene.skins[k].seen(obj, &c, point, -V::Z).unwrap();
        assert_eq!(fallback.surface, good.surface);
        assert_eq!(fallback.layers, good.layers);
        assert_eq!(fallback.shading, V::Z);
        let after = scene.hit(ray, 0., 10.).unwrap();
        assert_eq!(
            (after.object, after.t, after.point),
            (before.object, before.t, before.point)
        );
        // A genuine alpha hole remains a hole, even with a bad frame. Not an
        // admitted bitmap profile: this is a fault-injection control only.
        let mut translucent = obj.clone();
        translucent.surface.opacity = 0.25;
        scene.skins[k].cutoff = 0.5;
        scene.skins[k].fades = false;
        let hole = scene.skins[k].seen(&translucent, &c, point, -V::Z);
        assert!(hole.is_none());
    }

    #[test]
    fn bitmap_catalogue_budget_counts_aliases_even_when_revision_reuses_pixels() {
        let row = pbr_quad(-1., [191, 159, 255, 255]);
        let rows = [
            StaticAsset {
                id: "a",
                sha256: row.1,
                glb: &row.2,
            },
            StaticAsset {
                id: "b",
                sha256: row.1,
                glb: &row.2,
            },
        ];
        let initial = PreparedStaticAssets::default();
        let admitted = initial.revised_bounded(&rows, DecodeBudget::standard());
        let (first, pixels) = admitted.unwrap();
        assert_eq!(pixels, 24);
        let base = |catalogue: &PreparedStaticAssets, id: &str| {
            Arc::clone(&catalogue.get(id).unwrap().bitmap.as_ref().unwrap().base)
        };
        let a = base(&first, "a");
        let b = base(&first, "b");
        assert!(!Arc::ptr_eq(&a, &b));
        let admitted = first.revised_bounded(&rows, DecodeBudget::standard());
        let (revised, pixels) = admitted.unwrap();
        assert_eq!(pixels, 24);
        let aa = base(&revised, "a");
        let bb = base(&revised, "b");
        assert!(Arc::ptr_eq(&aa, &bb));
        assert!(Arc::ptr_eq(&a, &aa));
    }

    #[test]
    fn bitmap_pbr_refuses_unsupported_frames_and_roles() {
        let row = pbr_quad(-1., [191, 159, 255, 255]);
        assert!(
            PreparedStaticAssets::new(&records(&[pbr_quad(0., [191, 159, 255, 255])])).is_err()
        );
        for bad in [
            changed(&row.2, |d| {
                d["meshes"][0]["primitives"][0]["attributes"]
                    .as_object_mut()
                    .unwrap()
                    .remove("TANGENT");
            }),
            changed(&row.2, |d| {
                d["materials"][0]["normalTexture"]["texCoord"] = 1.into();
            }),
            changed(&row.2, |d| {
                d["materials"][0]["normalTexture"]["index"] = 1.into();
            }),
            changed(&row.2, |d| {
                d["materials"][0]["occlusionTexture"] = json!({"index":1});
            }),
            changed(&row.2, |d| {
                d["materials"][0]["normalTexture"]["scale"] = 9.into();
            }),
        ] {
            assert!(PreparedStaticAssets::new(&records(&[bad])).is_err());
        }
    }

    #[test]
    fn bitmap_preserves_uv_channels_and_matches_four_constant_pbr_surfaces() {
        let pixels = [
            255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255,
        ];
        let row = bitmap_quad(&pixels);
        let input = source(json!([{"id":"photo","asset":"bitmap"}]));
        assert!(
            decode_with_bitmap(&row.2, 3)
                .err()
                .unwrap()
                .contains("pixel budget")
        );
        let assets = PreparedStaticAssets::new(&records(std::slice::from_ref(&row))).unwrap();
        let base = &assets.get("bitmap").unwrap().bitmap.as_ref().unwrap().base;
        assert_eq!(base.pixels(), 4);
        assert_eq!(base.at(0.25, 0.25).0, glam::DVec3::X);
        assert_eq!(base.at(0.75, 0.25).0, glam::DVec3::Y);
        assert_eq!(base.at(0.25, 0.75).0, glam::DVec3::Z);
        assert_eq!(base.at(1.25, -0.75).0, glam::DVec3::X);
        let expected = ((128_f64 / 255. + 0.055) / 1.055).powf(2.4);
        assert!((base.at(0.75, 0.75).0.x - expected).abs() < 1e-12);
        let mut renderer = ColorRenderer::default();
        let textured = renderer
            .render_with_assets(&input, 64, 64, 1, &assets)
            .unwrap()
            .to_vec();
        let uniform = PreparedStaticAssets::new(&records(&[bitmap_quad(&[
            128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255,
        ])]))
        .unwrap();
        let flat = renderer
            .render_with_assets(&input, 64, 64, 1, &uniform)
            .unwrap()
            .to_vec();
        let reference = |hex: &str| {
            let mut doc: Value =
                serde_json::from_str(&source(json!([{"id":"photo","material":"cooked","mesh":{
                "positions":[-1,-1,0,1,-1,0,1,1,0,-1,1,0],"indices":[0,1,2,0,2,3]}}])))
                .unwrap();
            doc["materials"][0]["baseColor"] = hex.into();
            doc.to_string()
        };
        // Test an interior pixel in each quadrant, avoiding geometry/texture boundaries.
        for (x, y, hex) in [
            (20, 20, "#ff0000"),
            (44, 20, "#00ff00"),
            (20, 44, "#0000ff"),
            (44, 44, "#808080"),
        ] {
            let k = 4 * (64 * y + x);
            let expected = renderer.render(&reference(hex), 64, 64).unwrap();
            assert_eq!(&textured[k..k + 4], &expected[k..k + 4], "{x},{y}");
            if hex != "#808080" {
                assert_ne!(&textured[k..k + 4], &flat[k..k + 4]);
            }
        }
        assert_eq!(
            guides(&input, Some(&assets)),
            guides(&input, Some(&uniform))
        );
        #[cfg(feature = "gpu")]
        {
            use crate::gpu::{GpuScene, Places, Texture, Uniform};
            let gpu =
                GpuScene::with_assets(&input, 64, 64, 1, 0., &mut Places::default(), Some(&assets))
                    .unwrap();
            let shader = gpu.fragment_shader();
            assert!(shader.contains("#define RA_BITMAP_ONLY"));
            let mut arrays = 0;
            gpu.textures(|name, texture| {
                if let ("raBitmaps", Texture::Layers { side, count, data }) = (name, texture) {
                    arrays += 1;
                    assert_eq!((side, count), (2, 1));
                    assert_eq!(data, &pixels);
                }
                assert_ne!(name, "raPatterns");
            });
            assert_eq!(arrays, 1);
            let mut info = None;
            gpu.uniforms(|name, value| {
                if let ("raBitmapInfo", Uniform::Int(i)) = (name, value) {
                    info = Some(i as usize);
                }
            });
            let info = 4 * info.unwrap();
            gpu.textures(|name, texture| {
                if let ("raData", Texture::Numbers { data, .. }) = (name, texture) {
                    assert_eq!(&data[info..info + 8], &[2., 2., 0., 0., 0., 0., 0., 0.]);
                }
            });
        }
    }

    #[cfg(feature = "gpu")]
    #[test]
    fn native_gpu_bitmap_metallic_roughness_uses_one_linear_image_and_keeps_procedural_layer() {
        use crate::gpu::{GpuScene, Places, Texture, Uniform};
        let row = pbr_maps(-1., None);
        let assets = PreparedStaticAssets::new(&records(&[row])).unwrap();
        let base = source(json!([{"id":"photo","asset":"bitmap"}]));
        let mut doc: Value = serde_json::from_str(&base).unwrap();
        doc["textures"] = json!([{"id":"solid","kind":"procedural","procedural":{"type":"solid","color":[1.,1.,1.]}}]);
        doc["materials"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"pattern","baseColorTexture":"solid"}));
        doc["nodes"].as_array_mut().unwrap().push(json!({"id":"z","primitive":{"kind":"sphere","radius":0.1},"position":[2,0,0],"material":"pattern"}));
        let gpu = GpuScene::with_assets(
            &doc.to_string(),
            64,
            64,
            1,
            0.,
            &mut Places::default(),
            Some(&assets),
        )
        .unwrap();
        let shader = gpu.fragment_shader();
        assert!(shader.contains("#define RA_BITMAPS\n"));
        assert!(!shader.contains("#define RA_BITMAP_ONLY"));
        let mut info = None;
        gpu.uniforms(|name, value| {
            if let ("raBitmapInfo", Uniform::Int(i)) = (name, value) {
                info = Some(i as usize);
            }
        });
        let k = 4 * info.unwrap();
        let mut seen = (false, false, false);
        gpu.textures(|name, texture| match (name, texture) {
            ("raData", Texture::Numbers { data, .. }) => {
                // Both MR slots use the same second descriptor/texture, not two copies.
                assert_eq!(
                    &data[k..k + 16],
                    &[
                        2., 2., 0., 0., 0., 0., 0., 0., 2., 2., 0., 4., 1., 0., 0., 0.
                    ]
                );
                seen.0 = true;
            }
            ("raBitmaps", Texture::Layers { side, count, data }) => {
                assert_eq!((side, count), (4, 1));
                assert_eq!(&data[..16], &[255, 0, 0, 255].repeat(4));
                assert_eq!(&data[16..32], &[13, 64, 192, 255].repeat(4));
                assert!(data[32..].iter().all(|&v| v == 0));
                seen.1 = true;
            }
            ("raPatterns", Texture::Layers { side, count, .. }) => {
                assert_eq!((side, count), (128, 1));
                seen.2 = true;
            }
            _ => {}
        });
        assert_eq!(seen, (true, true, true));
        let normal =
            PreparedStaticAssets::new(&records(&[pbr_quad(-1., [128, 128, 255, 255])])).unwrap();
        assert!(
            GpuScene::with_assets(&base, 64, 64, 1, 0., &mut Places::default(), Some(&normal))
                .unwrap()
                .uses_bitmap_frames()
        );
    }

    #[cfg(feature = "gpu")]
    #[test]
    fn gpu_bitmap_frame_preserves_sign_rotation_and_mesh_identity() {
        use crate::gpu::{GpuScene, Places, Texture, Uniform};
        use glam::DVec3 as V;
        let mut a = pbr_quad(-1., [191, 159, 255, 255]);
        a.0 = "a".into();
        let mut b = pbr_quad(1., [191, 159, 255, 255]);
        b.0 = "b".into();
        let assets = PreparedStaticAssets::new(&records(&[a, b])).unwrap();
        let input = source(
            json!([{"id":"a","asset":"a","rotation":[0,0,90],"scale":[2,2,2]},
                                {"id":"b","asset":"b","position":[2,0,0]}]),
        );
        let gpu =
            GpuScene::with_assets(&input, 64, 64, 1, 0., &mut Places::default(), Some(&assets))
                .unwrap();
        assert!(gpu.uses_bitmap_frames());
        let mut first = 0;
        gpu.uniforms(|name, value| {
            if let ("raFrom", Uniform::Ints(from)) = (name, value) {
                first = from[0] as usize;
            }
        });
        let mut roots = [0; 2];
        let mut transforms = [[V::ZERO; 3]; 2];
        gpu.textures(|name, texture| {
            if let ("raData", Texture::Numbers { data, .. }) = (name, texture) {
                for i in 0..2 {
                    let row = first + 7 * i;
                    roots[i] = data[4 * (row + 3) + 3] as usize;
                    let half = V::from_slice(
                        &data[4 * (row + 4)..4 * (row + 4) + 3]
                            .iter()
                            .map(|&v| f64::from(v))
                            .collect::<Vec<_>>(),
                    );
                    for k in 0..3 {
                        let j = 4 * (row + k);
                        transforms[i][k] =
                            V::new(data[j] as f64, data[j + 1] as f64, data[j + 2] as f64)
                                * half[k];
                    }
                }
            }
        });
        // Both GLBs have the same decoded geometry, but distinct handedness.
        // Frame tables must not alias through the geometry cache.
        assert_ne!(roots[0], roots[1]);
        use glam::DMat3 as M;
        let rotation =
            |i: usize| M::from_cols(transforms[i][0], transforms[i][1], transforms[i][2]);
        assert!((rotation(0) * V::X - V::Y).length() < 1e-6);
        assert!((rotation(0) * V::Y + V::X).length() < 1e-6);
        assert!((rotation(1) * V::X - V::X).length() < 1e-6);
        gpu.textures(|name, texture| {
            if let ("raMeshes", Texture::Numbers { data, .. }) = (name, texture) {
                for (i, &root) in roots.iter().enumerate() {
                    // Both two-triangle quads fit one BVH leaf.
                    let first = data[4 * root + 3] as usize;
                    assert_eq!(data[4 * (root + 1) + 3], 2.);
                    for tri in 0..2 {
                        let pointer = data[4 * (first + 9 * tri + 6) + 3] as usize;
                        assert!(pointer > 0);
                        for vertex in 0..3 {
                            let j = 4 * (pointer + 3 * vertex);
                            assert_eq!(&data[j..j + 3], &[1., 0., 0.]);
                            assert_eq!(
                                &data[j + 4..j + 7],
                                &[0., if i == 0 { -1. } else { 1. }, 0.]
                            );
                            assert_eq!(&data[j + 8..j + 11], &[0., 0., 1.]);
                        }
                        // Independent encoded-frame rotation and normal scale calculation.
                        let n = V::new(
                            0.75 * (191. / 255. * 2. - 1.),
                            0.75 * (159. / 255. * 2. - 1.),
                            1.,
                        );
                        let world = rotation(i)
                            * V::new(n.x, if i == 0 { -n.y } else { n.y }, n.z).normalize();
                        let expected = if i == 0 {
                            V::new(n.y, n.x, n.z).normalize()
                        } else {
                            n.normalize()
                        };
                        assert!((world - expected).length() < 1e-6);
                    }
                }
            }
        });
        let invalid = source(json!([{"id":"a","asset":"a","scale":[2,1,1]}]));
        assert!(
            GpuScene::with_assets(
                &invalid,
                64,
                64,
                1,
                0.,
                &mut Places::default(),
                Some(&assets)
            )
            .is_err()
        );
    }

    #[cfg(feature = "gpu")]
    #[test]
    fn gpu_bitmap_frame_refuses_cpu_certified_near_singular_case() {
        use crate::gpu::{GpuScene, Places};
        let row = pbr_maps_tangent(-1., Some([191, 159, 255, 255]), [1e-5, 0., 1.]);
        let assets = PreparedStaticAssets::new(&records(&[row])).unwrap();
        let input = source(json!([{"id":"photo","asset":"bitmap"}]));
        // CPU determinant ~1e-5 clears its unchanged 1e-10 gate.
        assert!(
            ColorRenderer::default()
                .render_with_assets(&input, 64, 64, 1, &assets)
                .is_ok()
        );
        assert!(
            GpuScene::with_assets(&input, 64, 64, 1, 0., &mut Places::default(), Some(&assets))
                .err()
                .unwrap()
                .contains("single-precision certificate")
        );
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn mip_row(row: &Row, min: u32) -> Row {
        let mut out = changed(&row.2, |d| {
            d["samplers"][0]["magFilter"] = 9729.into();
            d["samplers"][0]["minFilter"] = min.into();
        });
        out.0 = row.0.clone();
        out
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn mip_scene(perspective: bool, shift: f64) -> String {
        let mut doc: Value =
            serde_json::from_str(&source(json!([{"id":"photo","asset":"bitmap"}]))).unwrap();
        doc["camera"] = if perspective {
            json!({"position":[shift,shift,4],"target":[shift,shift,0],"fov":90})
        } else {
            json!({"kind":"orthographic","position":[shift,shift,4],"target":[shift,shift,0],
                   "left":-2,"right":2,"bottom":-2,"top":2})
        };
        doc.to_string()
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn prepare_mip(row: &Row) -> PreparedCpuMipAssets {
        PreparedStaticAssets::prepare_cpu_primary_mip(
            &records(std::slice::from_ref(row)),
            64 * 1024 * 1024,
            64 * 1024 * 1024,
        )
        .unwrap()
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn cpu_primary_mip_renderer_checkerboard_at_real_camera_footprint() {
        let pixels: Vec<_> = (0..64)
            .flat_map(|i| {
                let c = if (i / 8 + i % 8) % 2 == 0 { 0 } else { 255 };
                [c, c, c, 255]
            })
            .collect();
        let base = bitmap_quad_size(8, 8, &pixels);
        let prepared = prepare_mip(&mip_row(&base, 9987));
        let ordinary = PreparedStaticAssets::new(&records(&[mip_row(&base, 9729)])).unwrap();
        let grey = PreparedStaticAssets::new(&records(&[mip_row(
            &bitmap_quad(&[188, 188, 188, 255].repeat(4).try_into().unwrap()),
            9729,
        )]))
        .unwrap();
        assert!(prepared.retained_texture_bytes() > pixels.len());
        for perspective in [false, true] {
            let size = if perspective { 16 } else { 8 };
            let mut old_pixels = vec![];
            for shift in [0., 0.125] {
                let input = mip_scene(perspective, shift);
                for samples in [1, 4] {
                    let mut r = Renderer::default();
                    r.set_assets(prepared.inner.clone());
                    let actual = r
                        .render_with_primary_mip(&input, size, size, samples, &prepared.pyramid)
                        .unwrap();
                    assert_eq!(
                        actual,
                        prepared.render(&input, size, size, samples).unwrap()
                    );
                    let a = r.guides().unwrap();
                    let mut control = Renderer::default();
                    control.set_assets(grey.clone());
                    control
                        .render_with_samples(&input, size, size, 0., true, samples)
                        .unwrap();
                    let b = control.guides().unwrap();
                    assert_eq!(a.ids, b.ids);
                    assert_eq!(a.depth, b.depth);
                    let middle = (size / 2 * size + size / 2) as usize;
                    assert!(a.ids[middle] > 0);
                    // Uniform encoded 188 decodes to ~.502886 rather than .5;
                    // compare actual ambient-lit pixels within this explicit
                    // quantization difference, not a byte-perfect false claim.
                    for (aa, bb) in a.color[middle].into_iter().zip(b.color[middle]) {
                        assert!((aa - bb).abs() < 0.01);
                    }
                    // Verify the exact sampled base on the same primary hit
                    // and camera before surface lighting.
                    let scene = Scene::parse_with_assets(
                        &input,
                        &mut MeshCache::default(),
                        Some(&prepared.inner),
                    )
                    .unwrap();
                    let view = scene.view(size, size);
                    let (ray, _, hit) = scene.primary(0.5, -0.5, view);
                    let seen = scene
                        .primary_mip_seen(
                            hit.unwrap(),
                            ray.direction,
                            scene.beside(0.5, -0.5, [size / 2, size / 2], view),
                            &prepared.pyramid,
                        )
                        .unwrap();
                    assert!((seen.surface.color.x - 0.5).abs() < 1e-12);
                    if samples == 1 {
                        let mut old = Renderer::default();
                        old.set_assets(ordinary.clone());
                        old.render_with_samples(&input, size, size, 0., true, 1)
                            .unwrap();
                        old_pixels.push(old.guides().unwrap().color[middle][0]);
                    }
                }
            }
            assert!(
                (old_pixels[0] - old_pixels[1]).abs() > 0.05,
                "native linear checker alias control"
            );
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn cpu_primary_mip_multi_object_bindings_keep_real_mips_and_plain_shading() {
        let pixels: Vec<_> = (0..64)
            .flat_map(|i| {
                let c = if (i / 8 + i % 8) % 2 == 0 { 0 } else { 255 };
                [c, c, c, 255]
            })
            .collect();
        let base = bitmap_quad_size(8, 8, &pixels);
        let prepared = prepare_mip(&mip_row(&base, 9987));
        let grey = PreparedStaticAssets::new(&records(&[mip_row(
            &bitmap_quad(&[188, 188, 188, 255].repeat(4).try_into().unwrap()),
            9729,
        )]))
        .unwrap();
        let resident = prepared.retained_texture_bytes();
        let mut doc: Value = serde_json::from_str(&mip_scene(false, 0.)).unwrap();
        doc["camera"] = json!({"kind":"orthographic","position":[0.125,0.125,4],
            "target":[0.125,0.125,0],"left":-4,"right":4,"bottom":-4,"top":4});
        doc["materials"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"matte","baseColor":[1,0,0],"roughness":1}));
        doc["nodes"] = json!([
            {"id":"a-left","asset":"bitmap","position":[-1.25,0,0]},
            {"id":"b-right","asset":"bitmap","position":[1.25,0,0]},
            {"id":"c-mask","primitive":{"kind":"sphere","radius":0.45},"material":"matte","position":[0.6,0,0.5]}
        ]);
        let input = doc.to_string();
        for samples in [1, 4] {
            let mut r = Renderer::default();
            r.set_assets(prepared.inner.clone());
            let actual = r
                .render_with_primary_mip(&input, 16, 16, samples, &prepared.pyramid)
                .unwrap();
            assert_eq!(actual, prepared.render(&input, 16, 16, samples).unwrap());
            let mut reference = Renderer::default();
            reference.set_assets(grey.clone());
            reference
                .render_with_samples(&input, 16, 16, 0., true, samples)
                .unwrap();
            let a = r.guides().unwrap();
            let b = reference.guides().unwrap();
            assert_eq!(a.ids, b.ids);
            assert_eq!(a.depth, b.depth);
            let mut count = [0; 4];
            let mut checked_plain = 0;
            for y in 1..15 {
                for x in 1..15 {
                    let i = y * 16 + x;
                    let id = a.ids[i] as usize;
                    count[id] += 1;
                    // At edges the centre-ID does not attest all four rays.
                    // Check only 3x3 centre coverage of the same owner.
                    let inner = (-1..=1).all(|dy| {
                        (-1..=1)
                            .all(|dx| a.ids[(i as isize + 16 * dy + dx) as usize] as usize == id)
                    });
                    if inner && id != 0 {
                        for (aa, bb) in a.color[i].into_iter().zip(b.color[i]) {
                            assert!((aa - bb).abs() < 0.01, "owner {id}");
                        }
                    }
                    if id == 3 && samples == 1 {
                        assert_eq!(a.color[i], b.color[i]);
                        checked_plain += 1;
                    }
                }
            }
            assert!(count[1] > 0 && count[2] > 0 && count[3] > 0);
            if samples == 1 {
                assert!(checked_plain > 0);
            }
        }
        assert_eq!(resident, prepared.retained_texture_bytes());
        // Negative: plan from exact asset identity cannot be reused with a
        // visually similar ordinary GLB or another owner binding.
        let scene =
            Scene::parse_with_assets(&input, &mut MeshCache::default(), Some(&prepared.inner))
                .unwrap();
        let bindings = scene.admit_primary_mip(&prepared.pyramid).unwrap();
        let view = scene.view(16, 16);
        let mut mip_hits = 0;
        let mut matte_hits = 0;
        for y in 0..16 {
            for x in 0..16 {
                if let (_, _, Some(hit)) =
                    scene.primary(x as f64 + 0.5 - 8., 8. - y as f64 - 0.5, view)
                {
                    if bindings.select(&scene, hit).unwrap().is_some() {
                        mip_hits += 1;
                    } else {
                        matte_hits += 1;
                    }
                }
            }
        }
        assert!(mip_hits > 0 && matte_hits > 0);
        let wrong =
            Scene::parse_with_assets(&input, &mut MeshCache::default(), Some(&grey)).unwrap();
        let mut mismatch = 0;
        for y in 0..16 {
            for x in 0..16 {
                if let (_, _, Some(hit)) =
                    wrong.primary(x as f64 + 0.5 - 8., 8. - y as f64 - 0.5, view)
                    && bindings.select(&wrong, hit).is_err()
                {
                    mismatch += 1;
                }
            }
        }
        assert_eq!(mismatch, mip_hits);
        // Missing mip use and non-matte object off camera must both refuse,
        // not be silently ignored because their pixels are invisible.
        let plain = doc["nodes"][2].clone();
        let mut none = doc.clone();
        none["nodes"] = json!([plain]);
        assert!(
            prepared
                .render(&none.to_string(), 16, 16, 1)
                .unwrap_err()
                .contains("does not reference")
        );
        doc["materials"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"mirror","metallic":1.}));
        doc["nodes"][2]["material"] = json!("mirror");
        doc["nodes"][2]["position"] = json!([100., 0., 0.]);
        assert!(
            prepared
                .render(&doc.to_string(), 16, 16, 1)
                .unwrap_err()
                .contains("opaque matte")
        );
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn cpu_primary_mip_npot_budget_refusals_and_transaction() {
        let base = bitmap_quad_size(3, 1, &[0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
        let row = mip_row(&base, 9987);
        let prepared = prepare_mip(&row);
        let input = mip_scene(false, 0.);
        let valid = records(std::slice::from_ref(&row));
        assert!(PreparedStaticAssets::new(&valid).is_err());
        assert!(PreparedStaticAssets::prepare_cpu_high_detail(&valid, 64 * 1024 * 1024).is_err());
        assert!(
            PreparedStaticAssets::prepare_cpu_primary_mip(&valid, 1, 64 * 1024 * 1024).is_err()
        );
        assert!(
            PreparedStaticAssets::prepare_cpu_primary_mip(&valid, 64 * 1024 * 1024, 1).is_err()
        );
        assert!(
            PreparedStaticAssets::prepare_cpu_primary_mip(
                &records(&[mip_row(&base, 9729)]),
                64 * 1024 * 1024,
                64 * 1024 * 1024
            )
            .is_err()
        );
        let pbr = mip_row(&pbr_quad(1., [128, 128, 255, 255]), 9987);
        assert!(
            PreparedStaticAssets::prepare_cpu_primary_mip(
                &records(&[pbr]),
                64 * 1024 * 1024,
                64 * 1024 * 1024
            )
            .is_err()
        );
        let mut two: Value = serde_json::from_str(&input).unwrap();
        two["nodes"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"extra","primitive":{"kind":"sphere","radius":0.1}}));
        // Ordinary opaque untextured geometry now belongs to the narrow
        // multi-object profile; replacing it by a mirror must still refuse.
        assert!(prepared.render(&two.to_string(), 3, 3, 1).is_ok());
        two["materials"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"mirror","metallic":1.}));
        two["nodes"][1]["material"] = json!("mirror");
        assert!(
            prepared
                .render(&two.to_string(), 3, 3, 1)
                .unwrap_err()
                .contains("opaque matte")
        );
        let mut r = Renderer::default();
        r.set_assets(prepared.inner.clone());
        let bytes = r
            .render_with_primary_mip(&input, 3, 3, 1, &prepared.pyramid)
            .unwrap();
        assert_eq!(bytes, prepared.render(&input, 3, 3, 1).unwrap());
        // 4 world units / 3 pixels × .5 UV / world × 3 texels = rho2,
        // selecting the exact NPOT 1×1 integral 1/3.
        let scene =
            Scene::parse_with_assets(&input, &mut MeshCache::default(), Some(&prepared.inner))
                .unwrap();
        let view = scene.view(3, 3);
        let (ray, _, hit) = scene.primary(0., 0., view);
        let seen = scene
            .primary_mip_seen(
                hit.unwrap(),
                ray.direction,
                scene.beside(0., 0., [1, 1], view),
                &prepared.pyramid,
            )
            .unwrap();
        assert!((seen.surface.color.x - 1. / 3.).abs() < 1e-7);
        let before = r.guides().unwrap().color.clone();
        // Keep authored geometry but zero the UV accessor (no tangent role).
        let mut invalid = row.clone();
        let text_len = word(&invalid.2, 12).unwrap() as usize;
        let bin = 28 + text_len;
        invalid.2[bin + 96..bin + 128].fill(0);
        invalid.1 = Sha256::digest(&invalid.2).into();
        let invalid = prepare_mip(&invalid);
        r.set_assets(invalid.inner.clone());
        let err = r
            .render_with_primary_mip(&input, 3, 3, 1, &invalid.pyramid)
            .unwrap_err();
        assert!(err.contains("nondegenerate UV chart"), "{err}");
        assert_eq!(r.guides().unwrap().color, before);
        assert_eq!(r.guides().unwrap().width, 3);
    }

    #[test]
    fn bitmap_linear_sampler_is_explicit_and_invalidates_nearest_revision() {
        use glam::DVec3 as V;
        let row = bitmap_quad(&[
            0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255,
        ]);
        let linear = |r: &Row| {
            let mut changed = changed(&r.2, |d| {
                d["samplers"][0]["magFilter"] = 9729.into();
                d["samplers"][0]["minFilter"] = 9729.into();
            });
            changed.0 = r.0.clone();
            changed
        };
        let nearest = PreparedStaticAssets::new(&records(std::slice::from_ref(&row))).unwrap();
        let filtered = nearest.revised(&records(&[linear(&row)])).unwrap();
        let read = |a: &PreparedStaticAssets| {
            a.get("bitmap")
                .unwrap()
                .bitmap
                .as_ref()
                .unwrap()
                .base
                .at(0.5, 0.5)
                .0
        };
        assert_eq!(read(&nearest), V::ONE);
        assert_eq!(read(&filtered), V::splat(0.5));
        assert_ne!(
            nearest.revisions().collect::<Vec<_>>(),
            filtered.revisions().collect::<Vec<_>>()
        );
        let input = source(json!([{"id":"photo","asset":"bitmap"}]));
        let mut renderer = ColorRenderer::default();
        let a = renderer
            .render_with_assets(&input, 64, 64, 1, &nearest)
            .unwrap()
            .to_vec();
        let b = renderer
            .render_with_assets(&input, 64, 64, 1, &filtered)
            .unwrap()
            .to_vec();
        assert_ne!(a, b);
        assert_eq!(
            guides(&input, Some(&nearest)),
            guides(&input, Some(&filtered))
        );
        assert_eq!(
            renderer
                .render_with_assets(&input, 64, 64, 1, &nearest)
                .unwrap(),
            a
        );
        let normal = pbr_quad(-1., [128, 128, 0, 255]);
        assert!(PreparedStaticAssets::new(&records(std::slice::from_ref(&normal))).is_ok());
        assert!(
            PreparedStaticAssets::new(&records(&[linear(&normal)]))
                .err()
                .unwrap()
                .contains("positive Z")
        );
        let valid = pbr_quad(-1., [191, 159, 255, 255]);
        assert!(PreparedStaticAssets::new(&records(&[linear(&valid)])).is_ok());
        let mip = changed(&row.2, |d| d["samplers"][0]["minFilter"] = 9987.into());
        assert!(PreparedStaticAssets::new(&records(&[mip])).is_err());
        #[cfg(feature = "gpu")]
        {
            use crate::gpu::{GpuScene, Places, Texture, Uniform};
            let gpu = GpuScene::with_assets(
                &input,
                64,
                64,
                1,
                0.,
                &mut Places::default(),
                Some(&filtered),
            )
            .unwrap();
            let mut info = None;
            gpu.uniforms(|name, value| {
                if let ("raBitmapInfo", Uniform::Int(i)) = (name, value) {
                    info = Some(i as usize);
                }
            });
            let k = 4 * info.unwrap();
            gpu.textures(|name, t| {
                if let ("raData", Texture::Numbers { data, .. }) = (name, t) {
                    assert_eq!(&data[k..k + 8], &[2., 2., 0., 0., 0., 1., 0., 0.]);
                }
            });
        }
    }

    #[test]
    fn unsupported_bitmap_material_roles_are_not_silently_discarded() {
        let row = bitmap_quad(&[
            128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255,
        ]);
        for change in [
            changed(&row.2, |d| {
                d["materials"][0]["normalTexture"] = json!({"index":0})
            }),
            changed(&row.2, |d| {
                d["materials"][0]["pbrMetallicRoughness"]["metallicRoughnessTexture"] =
                    json!({"index":0})
            }),
            changed(&row.2, |d| {
                d["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"]["texCoord"] = 1.into()
            }),
            changed(&row.2, |d| d["samplers"][0]["minFilter"] = 9729.into()),
            changed(&row.2, |d| d["materials"][0]["alphaMode"] = "BLEND".into()),
            changed(&row.2, |d| {
                d["meshes"][0]["primitives"][0]["attributes"]
                    .as_object_mut()
                    .unwrap()
                    .remove("TEXCOORD_0");
            }),
        ] {
            assert!(PreparedStaticAssets::new(&records(&[change])).is_err());
        }
        let assets = PreparedStaticAssets::new(&records(&[row])).unwrap();
        let input = source(json!([{"id":"photo","asset":"bitmap","material":"cooked"}]));
        assert!(
            ColorRenderer::default()
                .render_with_assets(&input, 64, 64, 1, &assets)
                .is_err()
        );
    }

    #[test]
    fn the_slots_of_a_body_are_one_closed_surface_that_keeps_what_all_of_them_have() {
        let [bust, painted, crate_] = bodies();
        let all = PreparedStaticAssets::new(&records(&[bust, painted.clone(), crate_])).unwrap();
        let told = |id: &str| {
            let a = all.get(id).unwrap();
            let whole = (a.geometry.closed(), a.geometry.triangles() == a.triangles);
            (a.vertices, a.triangles, a.uvs, a.colors, whole)
        };
        assert_eq!(told("bust"), (262, 520, false, false, (true, true)));
        // The ring where its two slots meet is there twice, and they close all the same.
        assert_eq!(told("painted"), (290, 520, false, true, (true, true)));
        assert_eq!(told("crate"), (24, 12, true, false, (true, true)));
        let source = decode(&painted.2).unwrap();
        assert_eq!(source.colors.unwrap().len(), 3 * 290);
        // Of two slots, one of which has no coordinates, none is told.
        let half = changed(&bodies()[2].2, |doc| {
            let mut slot = doc["meshes"][0]["primitives"][0].clone();
            slot["attributes"]
                .as_object_mut()
                .unwrap()
                .remove("TEXCOORD_0");
            slot["material"] = 1.into();
            // It has arrays of its own.
            for (from, at) in [("POSITION", 0), ("NORMAL", 1)] {
                let index = doc["accessors"].as_array().unwrap().len();
                let accessor = doc["accessors"][at].clone();
                let view = doc["bufferViews"][at].clone();
                doc["accessors"].as_array_mut().unwrap().push(accessor);
                doc["bufferViews"].as_array_mut().unwrap().push(view);
                slot["attributes"][from] = index.into();
            }
            let index = slot["indices"].as_u64().unwrap() as usize;
            for list in ["accessors", "bufferViews"] {
                let one = doc[list][index].clone();
                doc[list].as_array_mut().unwrap().push(one);
            }
            slot["indices"] = (doc["accessors"].as_array().unwrap().len() - 1).into();
            doc["meshes"][0]["primitives"]
                .as_array_mut()
                .unwrap()
                .push(slot);
            let name = json!({"name":"slot-1","pbrMetallicRoughness":{"metallicFactor":0,"roughnessFactor":1}});
            doc["materials"].as_array_mut().unwrap().push(name);
        });
        let source = decode(&half.2).unwrap();
        assert_eq!((source.uvs, source.indices.len()), (None, 72));
        assert_eq!(source.indices[36], source.indices[0] + 24);
    }

    #[test]
    fn a_glb_that_says_more_than_the_cooker_does_is_refused() {
        let [_, painted, _] = bodies();
        let refused = |change: &dyn Fn(&mut Value), why: &str| {
            let row = changed(&painted.2, change);
            let error = PreparedStaticAssets::new(&records(&[row])).err();
            assert!(
                error.as_ref().is_some_and(|e| e.contains(why)),
                "{why}: {error:?}"
            );
        };
        let slot = |doc: &mut Value| doc["materials"][1]["pbrMetallicRoughness"].take();
        // As it is, it is taken: what follows is refused for what it changes.
        let same = changed(&painted.2, |_| {});
        assert!(PreparedStaticAssets::new(&records(&[same])).is_ok());
        refused(
            &|d| d["materials"][1]["pbrMetallicRoughness"]["baseColorFactor"] = json!([1, 0, 0, 1]),
            "material",
        );
        refused(
            &|d| d["materials"][0]["pbrMetallicRoughness"]["roughnessFactor"] = 0.5.into(),
            "material",
        );
        refused(&|d| drop(slot(d)), "material");
        refused(&|d| d["materials"][0]["name"] = "skin".into(), "material");
        refused(
            &|d| d["materials"][0]["doubleSided"] = true.into(),
            "fields",
        );
        refused(
            &|d| drop(d["materials"].as_array_mut().unwrap().pop()),
            "slots",
        );
        refused(
            &|d| d["meshes"][0]["primitives"][1]["material"] = 0.into(),
            "mode",
        );
        refused(&|d| d["nodes"][0]["scale"] = json!([2, 2, 2]), "scene");
        refused(&|d| d["images"] = json!([{"uri":"skin.png"}]), "fields");
        refused(&|d| d["buffers"][0]["uri"] = "figure.bin".into(), "buffer");
        refused(
            &|d| d["meshes"][0]["primitives"][0]["targets"] = json!([]),
            "fields",
        );
        refused(&|d| d["accessors"][0]["count"] = 120_001.into(), "budget");
        refused(
            &|d| {
                d["accessors"][0]["count"] =
                    (d["accessors"][0]["count"].as_u64().unwrap() - 1).into()
            },
            "count",
        );
        refused(
            &|d| d["bufferViews"][0]["byteOffset"] = 1_000_000.into(),
            "bounds",
        );
    }

    #[test]
    fn a_revision_decodes_what_changed_and_a_page_writes_the_same_catalogue() {
        let [bust, painted, crate_] = bodies();
        let first = PreparedStaticAssets::new(&records(&[bust.clone(), crate_.clone()])).unwrap();
        // The first body becomes the second one; the box stays.
        let next = [
            ("bust".to_owned(), painted.1, painted.2.clone()),
            crate_.clone(),
        ];
        let second = first.revised(&records(&next)).unwrap();
        let same = |a: &PreparedStaticAssets, b: &PreparedStaticAssets, id: &str| {
            std::ptr::eq(&*a.get(id).unwrap().geometry, &*b.get(id).unwrap().geometry)
        };
        assert_eq!(
            [
                same(&first, &second, "crate"),
                same(&first, &second, "bust")
            ],
            [true, false]
        );
        assert!(same(&second, &second.clone(), "bust"));
        let digests: Vec<_> = second
            .revisions()
            .map(|(id, sha256)| (id, *sha256))
            .collect();
        assert_eq!(digests, [("bust", painted.1), ("crate", crate_.1)]);

        let bytes = next.iter().flat_map(|(id, sha256, glb)| {
            let long = [id.len(), glb.len()].map(|n| (n as u32).to_le_bytes());
            [long.as_flattened(), sha256, id.as_bytes(), glb].concat()
        });
        let bytes: Vec<u8> = bytes.collect();
        let written = first.written(&bytes).unwrap();
        assert!(written.revisions().eq(second.revisions()) && same(&first, &written, "crate"));
        assert_eq!(first.written(&[]).unwrap().revisions().count(), 0);
        for cut in [1, 39, 40, 43, 100, bytes.len() - 1] {
            assert_eq!(
                first.written(&bytes[..cut]).err().unwrap(),
                "truncated catalogue"
            );
        }
    }

    #[test]
    fn a_scene_has_as_many_assets_vertices_and_triangles_as_a_page_admits() {
        let [bust, ..] = bodies();
        let mut all = PreparedStaticAssets::new(&records(&[bust])).unwrap();
        let mut verdict = |vertices, triangles, nodes| {
            let entry = all.0.get_mut("bust").unwrap();
            (entry.vertices, entry.triangles) = (vertices, triangles);
            let nodes: Vec<_> = (0..nodes)
                .map(|k| json!({"id":format!("n{k}"),"asset":"bust"}))
                .collect();
            Scene::parse_with_assets(&source(json!(nodes)), &mut MeshCache::default(), Some(&all))
                .err()
        };
        assert_eq!(verdict(120_000, 160_000, 2), None);
        assert!(verdict(80_001, 1, 3).unwrap().ends_with("assetVertices"));
        assert!(verdict(1, 106_667, 3).unwrap().ends_with("assetTriangles"));
        assert_eq!(verdict(7_500, 10_000, 32), None);
        assert!(verdict(1, 1, 33).unwrap().ends_with("assets"));
    }
}

#[cfg(test)]
#[path = "heterogeneous_geometry_identity_witness.rs"]
mod heterogeneous_geometry_identity_witness;

#[cfg(test)]
#[path = "microrelief_native_identity_witness.rs"]
mod microrelief_native_identity_witness;
