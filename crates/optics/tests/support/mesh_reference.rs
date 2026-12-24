//! Reference scene of the mesh budget, shared by `tests/mesh_budget.rs` and
//! `examples/mesh_reference.rs` (which hands the same text to the WebAssembly
//! check). About 38 000 traced triangles in under 512 KiB of scene v2:
//!
//! - a 92 by 92 cell relief (16 928 triangles, shared vertices), casting and
//!   receiving shadows;
//! - a 320-triangle rock, instanced 64 times, plus a glass and a mirror twin
//!   that reuse its hierarchy (21 120 instanced triangles).
use std::fmt::Write;

const CELLS: usize = 92;
const STEP: f64 = 0.5;

fn hash(x: i64, z: i64) -> f64 {
    let mut h = (x as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (z as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    h ^= h >> 29;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 32;
    (h >> 11) as f64 / (1u64 << 53) as f64
}
/// Bilinear value noise of the given period, in cells.
fn layer(i: usize, k: usize, period: usize) -> f64 {
    let (x, z) = ((i / period) as i64, (k / period) as i64);
    let (u, v) = (
        (i % period) as f64 / period as f64,
        (k % period) as f64 / period as f64,
    );
    let p = period as i64;
    let top = hash(x * p, z * p) * (1. - u) + hash((x + 1) * p, z * p) * u;
    let bottom = hash(x * p, (z + 1) * p) * (1. - u) + hash((x + 1) * p, (z + 1) * p) * u;
    top * (1. - v) + bottom * v
}
pub fn height(i: usize, k: usize) -> f64 {
    let h = 3. * layer(i, k, 23) + 1.2 * layer(i, k, 8) + 0.3 * layer(i, k, 3);
    (h * 100.).round() / 100.
}
fn list<T: std::fmt::Display>(values: impl IntoIterator<Item = T>) -> String {
    let mut out = String::from("[");
    for (i, v) in values.into_iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write!(out, "{v}").unwrap();
    }
    out.push(']');
    out
}

fn relief() -> String {
    let n = CELLS + 1;
    let origin = -(CELLS as f64) * STEP * 0.5;
    let mut positions = Vec::with_capacity(n * n * 3);
    for k in 0..n {
        for i in 0..n {
            positions.extend([
                origin + i as f64 * STEP,
                height(i, k),
                origin + k as f64 * STEP,
            ]);
        }
    }
    let mut indices = Vec::with_capacity(CELLS * CELLS * 6);
    for k in 0..CELLS {
        for i in 0..CELLS {
            let a = k * n + i;
            indices.extend([a, a + n, a + 1, a + 1, a + n, a + n + 1]);
        }
    }
    format!(
        r#"{{"positions":{},"indices":{}}}"#,
        list(positions),
        list(indices)
    )
}

/// A twice-subdivided icosahedron of radius 1 with shared vertices.
fn rock() -> String {
    let t = (1. + 5f64.sqrt()) * 0.5;
    let mut points: Vec<[f64; 3]> = vec![
        [-1., t, 0.],
        [1., t, 0.],
        [-1., -t, 0.],
        [1., -t, 0.],
        [0., -1., t],
        [0., 1., t],
        [0., -1., -t],
        [0., 1., -t],
        [t, 0., -1.],
        [t, 0., 1.],
        [-t, 0., -1.],
        [-t, 0., 1.],
    ];
    let mut faces: Vec<[usize; 3]> = vec![
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];
    for _ in 0..2 {
        let mut middle = std::collections::BTreeMap::new();
        let mut next = Vec::with_capacity(faces.len() * 4);
        for [a, b, c] in faces {
            let mut mid = |i: usize, j: usize| {
                *middle.entry((i.min(j), i.max(j))).or_insert_with(|| {
                    points.push(std::array::from_fn(|k| (points[i][k] + points[j][k]) * 0.5));
                    points.len() - 1
                })
            };
            let (ab, bc, ca) = (mid(a, b), mid(b, c), mid(c, a));
            next.extend([[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]);
        }
        faces = next;
    }
    let positions = points.iter().flat_map(|p| {
        let r = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt();
        p.map(|x| (x / r * 10000.).round() / 10000.)
    });
    format!(
        r#"{{"positions":{},"indices":{}}}"#,
        list(positions.collect::<Vec<_>>()),
        list(faces.into_iter().flatten())
    )
}

/// Traced triangles: relief, then every rock.
pub const TRIANGLES: usize = CELLS * CELLS * 2 + 66 * 320;

pub fn scene() -> String {
    let (relief, rock) = (relief(), rock());
    document(&format!(r#""mesh":{relief}"#), &format!(r#""mesh":{rock}"#))
}

/// The same stage with analytic stand-ins: a flat ground at the mean height
/// and unit spheres for the rocks. What the triangles cost is the difference.
pub fn twin() -> String {
    document(
        r#""position":[0,2.25,0],"primitive":{"kind":"plane","width":46,"depth":46}"#,
        r#""primitive":{"kind":"sphere","radius":1}"#,
    )
}

fn document(relief: &str, rock: &str) -> String {
    let origin = -(CELLS as f64) * STEP * 0.5;
    let place = |i: usize, k: usize, lift: f64| {
        format!(
            "[{},{},{}]",
            origin + i as f64 * STEP,
            height(i, k) + lift,
            origin + k as f64 * STEP
        )
    };
    let mut rows = String::new();
    for n in 0..64usize {
        let (i, k) = (
            6 + (n % 8) * 11 + (n / 8) % 3,
            5 + (n / 8) * 11 + (n * 5) % 4,
        );
        let scale = 0.35 + 0.05 * (n % 5) as f64;
        if n > 0 {
            rows.push(',');
        }
        write!(
            rows,
            r#"{{"position":{},"scale":[{scale},{},{scale}],"rotation":[0,{},0]}}"#,
            place(i, k, 0.2),
            scale * 0.8,
            n * 37 % 360
        )
        .unwrap();
    }
    let source = format!(
        r#"{{"version":"2",
"camera":{{"position":[0,9,26],"target":[0,1.5,0],"fov":50}},
"lights":[{{"kind":"ambient","intensity":0.5}},
 {{"kind":"directional","direction":[-3,-4,-2],"intensity":2.5,"castsShadow":true,"shadowExtent":40}},
 {{"kind":"point","position":[4,6,8],"intensity":20,"color":[1,0.8,0.6]}}],
"materials":[{{"id":"ground","baseColor":[0.42,0.5,0.3],"roughness":1}},
 {{"id":"stone","baseColor":[0.55,0.52,0.5],"roughness":0.8}},
 {{"id":"glass","transmission":1,"ior":1.45,"thickness":1,"roughness":0,
   "attenuationColor":[0.6,0.85,0.9],"attenuationDistance":2}},
 {{"id":"mirror","baseColor":[0.9,0.9,0.92],"metallic":1,"roughness":0.05}}],
"nodes":[{{"id":"relief","material":"ground","castsShadow":true,"receivesShadow":true,{relief}}},
 {{"id":"rocks","material":"stone","castsShadow":true,"receivesShadow":true,{rock},"instances":[{rows}]}},
 {{"id":"crystal","material":"glass","castsShadow":true,{rock},"position":{glass},"scale":1.6}},
 {{"id":"ball","material":"mirror","castsShadow":true,"receivesShadow":true,{rock},"position":{mirror},"scale":1.4}}]}}"#,
        glass = place(40, 62, 1.5),
        mirror = place(54, 60, 1.3),
    );
    assert!(source.len() <= 524288, "{} bytes", source.len());
    source
}

/// FNV-1a over the RGBA bytes: the digest the WebAssembly check must repeat.
pub fn digest(pixels: &[u8]) -> u64 {
    pixels.iter().fold(0xcbf2_9ce4_8422_2325, |h, &b| {
        (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}
