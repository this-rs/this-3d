//! A tree in one file, as any engine reads it: glTF 2.0 in its binary form, with its bark and its twigs as PNG.
//!
//! Its wood and its leaves are two meshes of two materials. How much of the sky gets to each place is in the colours of the points.

use crate::bark::{Relief, tones};
use crate::far::Picture;
use crate::model::Model;

fn srgb(v: f32) -> u8 {
    let v = v.clamp(0.0, 1.0);
    let v = if v <= 0.003_130_8 {
        12.92 * v
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    };
    (255.0 * v).round() as u8
}

/// A picture of 8 bits, `deep` of them for each texel: 3 or 4. The first row is the upper one.
pub fn png(wide: usize, tall: usize, deep: usize, texels: &[u8]) -> Vec<u8> {
    assert_eq!(texels.len(), wide * tall * deep);
    let mut rows = Vec::with_capacity(texels.len() + tall);
    for (j, row) in texels.chunks(wide * deep).enumerate() {
        // What is written is how much more a texel is than the one over it.
        rows.push(2);
        rows.extend(row.iter().enumerate().map(|(i, v)| {
            v.wrapping_sub(if j > 0 {
                texels[(j - 1) * wide * deep + i]
            } else {
                0
            })
        }));
    }
    let mut head = vec![];
    head.extend((wide as u32).to_be_bytes());
    head.extend((tall as u32).to_be_bytes());
    head.extend([8, if deep == 4 { 6 } else { 2 }, 0, 0, 0]);
    let mut out = vec![0x89, b'P', b'N', b'G', 13, 10, 26, 10];
    for (name, data) in [
        (b"IHDR", head),
        (
            b"IDAT",
            miniz_oxide::deflate::compress_to_vec_zlib(&rows, 7),
        ),
        (b"IEND", vec![]),
    ] {
        out.extend((data.len() as u32).to_be_bytes());
        let from = out.len();
        out.extend(name);
        out.extend(data);
        out.extend(crc(&out[from..]).to_be_bytes());
    }
    out
}
fn crc(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(!0u32, |c, b| {
        (0..8).fold(c ^ *b as u32, |c, _| {
            if c & 1 == 1 {
                0xEDB8_8320 ^ (c >> 1)
            } else {
                c >> 1
            }
        })
    })
}

/// The bark as a colour and as the way that it looks, the upper row first.
pub fn bark(family: usize, bark: &Relief) -> [Vec<u8>; 2] {
    let (fresh, old) = tones(family, 0.1);
    let mut out = [vec![], vec![]];
    for j in (0..bark.tall).rev() {
        for i in 0..bark.wide {
            let k = j * bark.wide + i;
            // Lit by a sky of 1: Nadir has a brighter one, and what is written for it is as much darker.
            let shade = 1.9 * (0.45 + 0.55 * bark.open[k]);
            out[0].extend(
                (0..3).map(|c| srgb(shade * (fresh[c] + (old[c] - fresh[c]) * bark.age[k]))),
            );
            let [x, y] = bark.lean(k);
            out[1].extend(
                [x, y, (1.0 - x * x - y * y).max(0.0).sqrt()]
                    .map(|v| (127.5 + 127.5 * v).round() as u8),
            );
        }
    }
    out
}

/// The picture of a twig or of a whole tree as a colour with how much is covered, and as the way that it looks.
pub fn leaves(family: usize, picture: &Picture) -> [Vec<u8>; 2] {
    let (old, young): ([f32; 3], [f32; 3]) = [
        ([0.030, 0.062, 0.022], [0.095, 0.155, 0.040]),
        ([0.046, 0.088, 0.020], [0.092, 0.150, 0.034]),
        ([0.048, 0.078, 0.032], [0.110, 0.150, 0.050]),
    ][family];
    let mut out = [vec![], vec![]];
    for j in (0..picture.tall).rev() {
        for i in 0..picture.wide {
            let k = j * picture.wide + i;
            let t: [f32; 4] = std::array::from_fn(|c| picture.texels[4 * k + c] as f32 / 255.0);
            let light = 0.35 + 0.65 * picture.open[k] as f32 / 255.0;
            let [x, y, tissue] = if t[3] > 0.004 {
                [t[0], t[1], t[2]].map(|v| v / t[3])
            } else {
                [0.5, 0.5, 0.45]
            };
            let wood = 1.0 - ((tissue - 0.10) / 0.08).clamp(0.0, 1.0);
            let fresh = ((tissue - 0.30) / 0.5).clamp(0.0, 1.0);
            out[0].extend((0..3).map(|c| {
                let leaf = mix(old[c], young[c], fresh);
                srgb(light * mix(leaf, [0.11, 0.08, 0.055][c], wood))
            }));
            out[0].push((255.0 * t[3]).round() as u8);
            let (x, y) = (2.0 * x - 1.0, 2.0 * y - 1.0);
            out[1].extend(
                [x, y, (1.0 - x * x - y * y).max(0.0).sqrt()]
                    .map(|v| (127.5 + 127.5 * v).round() as u8),
            );
        }
    }
    out
}
fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// One file. `relief` is the bark of its family, and `picture` is what its leaves are drawn with: a twig or a portrait.
/// Empty parts are omitted. At least one of the two meshes must have triangles.
pub fn write(family: usize, model: &Model, relief: &Relief, picture: &Picture) -> Vec<u8> {
    let mut body: Vec<u8> = vec![];
    let mut views: Vec<String> = vec![];
    let mut accessors: Vec<String> = vec![];
    let mut view = |bytes: Vec<u8>, target: Option<u32>| {
        let target = target.map_or(String::new(), |t| format!(r#","target":{t}"#));
        views.push(format!(
            r#"{{"buffer":0,"byteOffset":{},"byteLength":{}{target}}}"#,
            body.len(),
            bytes.len()
        ));
        body.extend(bytes);
        body.resize(body.len().next_multiple_of(4), 0);
        views.len() - 1
    };
    let mut primitives = vec![];
    for (material, mesh) in [&model.wood, &model.leaves].into_iter().enumerate() {
        // At the horizon a sapling can be entirely on its portrait. Keep the
        // material number even if the wood has no primitive to export.
        if mesh.index.is_empty() {
            continue;
        }
        let floats =
            |v: &mut dyn Iterator<Item = f32>| v.flat_map(f32::to_le_bytes).collect::<Vec<u8>>();
        let n = mesh.at.len();
        let (low, high) = mesh
            .at
            .iter()
            .fold((mesh.at[0], mesh.at[0]), |b, p| (b.0.min(*p), b.1.max(*p)));
        let mut accessor = |bytes: Vec<u8>,
                            target,
                            kind: u32,
                            many: usize,
                            form: &str,
                            more: &str| {
            let v = view(bytes, Some(target));
            accessors.push(format!(r#"{{"bufferView":{v},"componentType":{kind},"count":{many},"type":"{form}"{more}}}"#));
            accessors.len() - 1
        };
        let bounds = format!(r#","min":{:?},"max":{:?}"#, low.to_array(), high.to_array());
        let at = accessor(
            floats(&mut mesh.at.iter().flat_map(|p| p.to_array())),
            34962,
            5126,
            n,
            "VEC3",
            &bounds,
        );
        let normal = accessor(
            floats(&mut mesh.normal.iter().flat_map(|p| p.to_array())),
            34962,
            5126,
            n,
            "VEC3",
            "",
        );
        // A picture starts at its upper row there.
        let uv = accessor(
            floats(&mut mesh.uv.iter().flat_map(|p| [p.x, 1.0 - p.y])),
            34962,
            5126,
            n,
            "VEC2",
            "",
        );
        let grey = mesh.open.iter().flat_map(|o| {
            let v = (255.0 * (0.4 + 0.6 * o)).round() as u8;
            [v, v, v, 255]
        });
        let colour = accessor(
            grey.collect(),
            34962,
            5121,
            n,
            "VEC4",
            r#","normalized":true"#,
        );
        let index = accessor(
            mesh.index.iter().flat_map(|i| i.to_le_bytes()).collect(),
            34963,
            5125,
            mesh.index.len(),
            "SCALAR",
            "",
        );
        primitives.push(format!(
            r#"{{"attributes":{{"POSITION":{at},"NORMAL":{normal},"TEXCOORD_0":{uv},"COLOR_0":{colour}}},"indices":{index},"material":{material}}}"#
        ));
    }
    assert!(!primitives.is_empty(), "a tree needs at least one triangle");
    let [colour, look] = bark(family, relief);
    let [leaf, lean] = leaves(family, picture);
    let images = [
        png(relief.wide, relief.tall, 3, &colour),
        png(relief.wide, relief.tall, 3, &look),
        png(picture.wide, picture.tall, 4, &leaf),
        png(picture.wide, picture.tall, 3, &lean),
    ]
    .map(|p| {
        format!(
            r#"{{"bufferView":{},"mimeType":"image/png"}}"#,
            view(p, None)
        )
    });
    let json = format!(
        concat!(
            r#"{{"asset":{{"version":"2.0","generator":"this-3d-flora"}},"scene":0,"scenes":[{{"nodes":[0]}}],"nodes":[{{"mesh":0,"name":"tree"}}],"#,
            r#""meshes":[{{"primitives":[{}]}}],"#,
            r#""materials":[{{"name":"bark","pbrMetallicRoughness":{{"baseColorTexture":{{"index":0}},"metallicFactor":0,"roughnessFactor":0.92}},"normalTexture":{{"index":1}}}},"#,
            r#"{{"name":"leaves","alphaMode":"MASK","alphaCutoff":0.4,"doubleSided":true,"pbrMetallicRoughness":{{"baseColorTexture":{{"index":2}},"metallicFactor":0,"roughnessFactor":0.62}},"normalTexture":{{"index":3}}}}],"#,
            r#""samplers":[{{"wrapS":10497,"wrapT":10497,"minFilter":9987,"magFilter":9729}},{{"wrapS":33071,"wrapT":33071,"minFilter":9987,"magFilter":9729}}],"#,
            r#""textures":[{{"sampler":0,"source":0}},{{"sampler":0,"source":1}},{{"sampler":1,"source":2}},{{"sampler":1,"source":3}}],"#,
            r#""images":[{}],"accessors":[{}],"bufferViews":[{}],"buffers":[{{"byteLength":{}}}]}}"#
        ),
        primitives.join(","),
        images.join(","),
        accessors.join(","),
        views.join(","),
        body.len()
    );
    let mut json = json.into_bytes();
    json.resize(json.len().next_multiple_of(4), b' ');
    let mut out = b"glTF".to_vec();
    out.extend(2u32.to_le_bytes());
    out.extend(((12 + 8 + json.len() + 8 + body.len()) as u32).to_le_bytes());
    out.extend((json.len() as u32).to_le_bytes());
    out.extend(b"JSON");
    out.extend(json);
    out.extend((body.len() as u32).to_le_bytes());
    out.extend(b"BIN\0");
    out.extend(body);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::DETAILS;
    use crate::stand::stand;

    #[test]
    fn a_portrait_can_be_the_only_primitive() {
        let one = &stand()[6];
        let tree = one.grown();
        // Force the horizon case even if this sapling gains a thicker stem.
        let mut detail = DETAILS[3];
        detail.least = f32::MAX;
        let mut model = tree.model(one.family, one.seed, &detail);
        assert!(model.wood.index.is_empty());
        let leaves = crate::twig::leaves().map(|l| l.picture(64, 96));
        let twig = crate::twig::twig(one.family).picture(&leaves);
        let (picture, cards) = tree.portrait(one.family, &twig);
        model.leaves = cards;
        let bytes = write(
            one.family,
            &model,
            &crate::bark::smooth(64, 128, 3),
            &picture,
        );
        let len = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        let json = std::str::from_utf8(&bytes[20..20 + len]).unwrap();
        assert_eq!(json.matches(r#""attributes":"#).count(), 1);
        assert!(json.contains(r#""material":1}"#));
        assert!(!json.contains(r#""count":0,"#));
    }

    /// The lengths that it says are those that it has, and its pictures are PNG that can be read back.
    #[test]
    fn a_file_that_holds_together() {
        let one = &stand()[6];
        let relief = crate::bark::smooth(64, 128, 3);
        let leaves = crate::twig::leaves().map(|l| l.picture(64, 96));
        let picture = Picture::twig(crate::twig::twig(1).picture(&leaves));
        let bytes = write(
            1,
            &one.grown().model(1, one.seed, &DETAILS[1]),
            &relief,
            &picture,
        );
        let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        assert!(&bytes[..4] == b"glTF" && word(8) == bytes.len());
        let json = std::str::from_utf8(&bytes[20..20 + word(12)]).unwrap();
        assert_eq!(20 + word(12) + 8 + word(20 + word(12)), bytes.len());
        assert_eq!(json.matches('{').count(), json.matches('}').count());
        assert_eq!(json.matches("\"image/png\"").count(), 4);
        let [colour, _] = bark(1, &relief);
        let file = png(64, 128, 3, &colour);
        let size = u32::from_be_bytes(file[33..37].try_into().unwrap()) as usize;
        let rows = miniz_oxide::inflate::decompress_to_vec_zlib(&file[41..41 + size]).unwrap();
        assert_eq!(rows.len(), 128 * (1 + 64 * 3));
        assert_eq!(rows[1..193], colour[..192]);
        // The sum of any PNG's last piece.
        assert_eq!(file[file.len() - 4..], [0xAE, 0x42, 0x60, 0x82]);
    }
}
