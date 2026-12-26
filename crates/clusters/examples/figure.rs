//! A figure of some 50,000 triangles that hangs on nineteen bones and walks, as a GLB and as clusters, and a floor for it: for whoever draws a
//! crowd of them. Nothing of it was made by hand: it is all that lies within so much of its bones, with folds in it, and it walks by sines.
//! `cargo run --release --example figure -- folder [how many triangles]`.
use serde_json::json;
use std::{collections::HashMap, fs, path::Path};
use this_3d_clusters::{Options, Source, cook, glb};

type P = [f32; 3];
const TAU: f32 = std::f32::consts::TAU;

/// The bones: what each is called, from which one it hangs, and where it is at rest, in metres. It looks towards more z.
const BONES: [(&str, usize, P); 19] = [
    ("hips", 0, [0., 0.96, 0.]),
    ("spine", 0, [0., 1.1, 0.]),
    ("chest", 1, [0., 1.3, 0.]),
    ("neck", 2, [0., 1.5, 0.]),
    ("head", 3, [0., 1.6, 0.01]),
    ("left arm", 2, [0.19, 1.44, 0.]),
    ("left forearm", 5, [0.36, 1.21, 0.]),
    ("left hand", 6, [0.52, 1., 0.02]),
    ("right arm", 2, [-0.19, 1.44, 0.]),
    ("right forearm", 8, [-0.36, 1.21, 0.]),
    ("right hand", 9, [-0.52, 1., 0.02]),
    ("left thigh", 0, [0.1, 0.92, 0.]),
    ("left shin", 11, [0.12, 0.5, 0.01]),
    ("left foot", 12, [0.13, 0.09, -0.01]),
    ("left toes", 13, [0.135, 0.035, 0.12]),
    ("right thigh", 0, [-0.1, 0.92, 0.]),
    ("right shin", 15, [-0.12, 0.5, 0.01]),
    ("right foot", 16, [-0.13, 0.09, -0.01]),
    ("right toes", 17, [-0.135, 0.035, 0.12]),
];
/// What is around them: which bone it goes with, from where to where, and how thick it is at both ends. What is on the left is on the right too.
const FLESH: [(usize, P, P, f32, f32); 15] = [
    (0, [-0.07, 0.95, 0.], [0.07, 0.95, 0.], 0.125, 0.125),
    (1, [0., 1.05, 0.], [0., 1.16, 0.], 0.122, 0.118),
    (2, [-0.08, 1.34, 0.], [0.08, 1.34, 0.], 0.125, 0.125),
    (2, [0., 1.22, 0.], [0., 1.4, 0.], 0.125, 0.12),
    (3, [0., 1.46, 0.], [0., 1.56, 0.01], 0.056, 0.052),
    (4, [0., 1.64, 0.02], [0., 1.71, 0.], 0.088, 0.1),
    (4, [0., 1.64, 0.1], [0., 1.67, 0.1], 0.02, 0.012),
    (5, [0.19, 1.42, 0.], [0.36, 1.21, 0.], 0.062, 0.046),
    (6, [0.36, 1.21, 0.], [0.52, 1., 0.02], 0.047, 0.031),
    (7, [0.525, 0.99, 0.02], [0.575, 0.915, 0.035], 0.034, 0.022),
    (7, [0.52, 0.985, 0.03], [0.535, 0.935, 0.075], 0.018, 0.012),
    (11, [0.1, 0.9, 0.], [0.12, 0.5, 0.01], 0.092, 0.06),
    (12, [0.12, 0.5, 0.01], [0.13, 0.1, -0.01], 0.062, 0.042),
    (13, [0.13, 0.055, -0.03], [0.135, 0.045, 0.12], 0.045, 0.036),
    (14, [0.135, 0.04, 0.12], [0.137, 0.032, 0.185], 0.036, 0.026),
];

fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: P, b: P) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// All of the flesh, both sides of it.
fn flesh() -> Vec<(usize, P, P, f32, f32)> {
    let other = |p: P| [-p[0], p[1], p[2]];
    // An arm is three bones further on the right, and a leg four.
    let right = |bone: usize| if bone < 11 { bone + 3 } else { bone + 4 };
    let mirrored = FLESH
        .iter()
        .filter(|own| own.0 >= 5)
        .map(|&(bone, a, b, from, to)| (right(bone), other(a), other(b), from, to));
    FLESH.iter().copied().chain(mirrored).collect()
}
/// How far a place is from one part of it.
fn from_part(p: P, (_, a, b, thick, end): &(usize, P, P, f32, f32)) -> f32 {
    let (way, own) = (sub(*b, *a), sub(p, *a));
    let t = (dot(own, way) / dot(way, way)).clamp(0., 1.);
    let off = [0, 1, 2].map(|k| own[k] - t * way[k]);
    dot(off, off).sqrt() - thick - t * (end - thick)
}
/// How far outside of the figure a place is: the parts run into one another, and there are folds in what it wears.
fn outside(p: P, parts: &[(usize, P, P, f32, f32)]) -> f32 {
    const SOFT: f32 = 0.022;
    let sum: f32 = (parts.iter())
        .map(|part| (-from_part(p, part) / SOFT).exp())
        .sum();
    let bare = p[1] > 1.5 || p[0].abs() > 0.5 || p[1] < 0.1;
    let folds = 0.003 * (70. * p[1] + 5. * (17. * p[0] + 9. * p[2]).sin()).sin()
        + 0.0012 * (230. * p[0] + 90. * p[1]).sin() * (210. * p[2] - 60. * p[1]).cos();
    -SOFT * sum.ln() + if bare { 0. } else { folds }
}

/// The surface of it, as the cells of a grid have it that it goes through: a place for each, and two triangles for each edge that it crosses.
fn surface(wide: f32) -> (Vec<P>, Vec<P>, Vec<[u32; 3]>) {
    let parts = flesh();
    let (low, high) = ([-0.64, -0.03, -0.18], [0.64, 1.86, 0.24]);
    let many = [0, 1, 2].map(|k| ((high[k] - low[k]) / wide_f64(wide)).ceil() as usize + 1);
    let at = |i: [usize; 3]| [0, 1, 2].map(|k| low[k] as f32 + wide * i[k] as f32);
    let index = |i: [usize; 3]| (i[2] * many[1] + i[1]) * many[0] + i[0];
    let mut told = vec![0_f32; many[0] * many[1] * many[2]];
    for z in 0..many[2] {
        for y in 0..many[1] {
            for x in 0..many[0] {
                told[index([x, y, z])] = outside(at([x, y, z]), &parts);
            }
        }
    }
    let (mut places, mut cells) = (Vec::new(), HashMap::new());
    for z in 0..many[2] - 1 {
        for y in 0..many[1] - 1 {
            for x in 0..many[0] - 1 {
                let corner = |k: usize| [x + (k & 1), y + (k >> 1 & 1), z + (k >> 2)];
                let own: [f32; 8] = std::array::from_fn(|k| told[index(corner(k))]);
                let (mut sum, mut crossed) = ([0_f32; 3], 0.);
                for a in 0..8 {
                    for axis in 0..3 {
                        let b = a | 1 << axis;
                        if b == a || (own[a] < 0.) == (own[b] < 0.) {
                            continue;
                        }
                        let t = own[a] / (own[a] - own[b]);
                        let (from, to) = (at(corner(a)), at(corner(b)));
                        for k in 0..3 {
                            sum[k] += from[k] + t * (to[k] - from[k]);
                        }
                        crossed += 1.;
                    }
                }
                if crossed > 0. {
                    cells.insert(index([x, y, z]), places.len() as u32);
                    places.push(sum.map(|x| x / crossed));
                }
            }
        }
    }
    let mut triangles = Vec::new();
    for z in 1..many[2] - 1 {
        for y in 1..many[1] - 1 {
            for x in 1..many[0] - 1 {
                let own = told[index([x, y, z])] < 0.;
                for axis in 0..3 {
                    let mut next = [x, y, z];
                    next[axis] += 1;
                    if own == (told[index(next)] < 0.) {
                        continue;
                    }
                    let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
                    let [a, b, c, d] = [(0, 0), (1, 0), (1, 1), (0, 1)].map(|(i, j)| {
                        let mut cell = [x, y, z];
                        cell[u] -= i;
                        cell[v] -= j;
                        cells[&index(cell)]
                    });
                    // Seen from outside a triangle goes round to the left.
                    triangles.extend(if own {
                        [[a, b, c], [a, c, d]]
                    } else {
                        [[a, c, b], [a, d, c]]
                    });
                }
            }
        }
    }
    let normals = (places.iter())
        .map(|&p| {
            let e = 0.5 * wide;
            let up: P = std::array::from_fn(|k| {
                let (mut a, mut b) = (p, p);
                a[k] += e;
                b[k] -= e;
                outside(a, &parts) - outside(b, &parts)
            });
            let long = dot(up, up).sqrt().max(1e-12);
            up.map(|x| x / long)
        })
        .collect();
    (places, normals, triangles)
}
fn wide_f64(wide: f32) -> f64 {
    f64::from(wide)
}

/// Which bones carry a place, and how much of it each, in 255ths: the nearest, and what hangs on it or it on, as far as they are as near.
fn hung(p: P, parts: &[(usize, P, P, f32, f32)]) -> ([u8; 4], [u8; 4]) {
    let mut far = [f32::MAX; BONES.len()];
    for part in parts {
        far[part.0] = far[part.0].min(from_part(p, part));
    }
    let nearest = (0..far.len())
        .min_by(|&a, &b| far[a].total_cmp(&far[b]))
        .expect("a bone");
    let mut own: Vec<(usize, f32)> = (0..far.len())
        .filter(|&k| k == nearest || BONES[k].1 == nearest || BONES[nearest].1 == k)
        .map(|k| (k, (-((far[k] - far[nearest]) / 0.018).powi(2)).exp()))
        .collect();
    own.sort_by(|a, b| b.1.total_cmp(&a.1));
    own.truncate(4);
    let whole: f32 = own.iter().map(|own| own.1).sum();
    let mut out = ([0; 4], [0; 4]);
    let mut left = 255;
    for (k, (bone, weight)) in own.iter().enumerate().skip(1) {
        let part = (weight / whole * 255.).round() as u8;
        if part > 0 {
            (out.0[k], out.1[k]) = (*bone as u8, part);
            left -= part;
        }
    }
    (out.0[0], out.1[0]) = (own[0].0 as u8, left);
    out
}

/// Turns about z, then x, then y, one after the other, as a quaternion.
fn turned(x: f32, y: f32, z: f32) -> [f32; 4] {
    let times = |a: [f32; 4], b: [f32; 4]| {
        [
            a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
            a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
            a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
            a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
        ]
    };
    let one = |k: usize, angle: f32| {
        let mut out = [0., 0., 0., (angle / 2.).cos()];
        out[k] = (angle / 2.).sin();
        out
    };
    times(times(one(1, y), one(0, x)), one(2, z))
}
/// How each bone is turned at a moment of a walk, of which a step with each foot is once round.
fn walking(p: f32) -> [[f32; 4]; BONES.len()] {
    let mut out = [[0., 0., 0., 1.]; BONES.len()];
    out[0] = turned(0.03, 0.09 * p.sin(), 0.02 * p.sin());
    out[1] = turned(0.03, -0.07 * p.sin(), -0.02 * p.sin());
    out[2] = turned(0.02, -0.12 * p.sin(), 0.);
    out[4] = turned(-0.05, 0.1 * p.sin(), 0.);
    for (arm, leg, side, p) in [(5, 11, 1., p), (8, 15, -1., p + TAU / 2.)] {
        out[arm] = turned(0.5 * p.sin(), 0., -0.52 * side);
        out[arm + 1] = turned(-0.45 + 0.2 * p.sin(), 0., -0.1 * side);
        out[leg] = turned(-0.45 * p.sin() - 0.06, 0., 0.);
        out[leg + 1] = turned(0.1 + 0.95 * p.cos().max(0.).powi(2), 0., 0.);
        out[leg + 2] = turned(0.2 * p.sin() - 0.25 * (-p.sin()).max(0.).powi(3), 0., 0.);
        out[leg + 3] = turned(-0.5 * (-p.sin()).max(0.).powi(4), 0., 0.);
    }
    out
}

fn main() {
    let mut args = std::env::args().skip(1);
    let folder = args.next().expect("a folder to write to");
    let folder = Path::new(&folder);
    fs::create_dir_all(folder).expect("a folder");
    let meant: f32 = args
        .next()
        .map_or(50_000., |own| own.parse().expect("a number"));
    // How many there are goes by the square of how small they are.
    let first = surface(0.02);
    let wide = 0.02 * (first.2.len() as f32 / meant).sqrt();
    let (places, normals, triangles) = surface(wide);
    let parts = flesh();
    let held: Vec<_> = places.iter().map(|&p| hung(p, &parts)).collect();

    let mut bytes: Vec<u8> = Vec::new();
    let mut views = Vec::new();
    let mut accessors = Vec::new();
    let mut tell = |data: Vec<u8>, kind: u32, shape: &str, many: usize, more: serde_json::Value| {
        views.push(json!({"buffer": 0, "byteOffset": bytes.len(), "byteLength": data.len()}));
        bytes.extend(data);
        bytes.resize(bytes.len().next_multiple_of(4), 0);
        let mut own = json!({"bufferView": views.len() - 1, "componentType": kind, "type": shape, "count": many});
        for (name, value) in more.as_object().expect("names") {
            own[name] = value.clone();
        }
        accessors.push(own);
        accessors.len() - 1
    };
    let floats = |all: &[f32]| {
        all.iter()
            .flat_map(|x| x.to_le_bytes())
            .collect::<Vec<u8>>()
    };
    let ends = [f32::min, f32::max].map(|end| {
        places
            .iter()
            .copied()
            .reduce(|a, b| std::array::from_fn(|k| end(a[k], b[k])))
            .expect("a place")
    });
    let none = || json!({});
    let position = tell(
        floats(places.as_flattened()),
        5126,
        "VEC3",
        places.len(),
        json!({"min": ends[0], "max": ends[1]}),
    );
    let normal = tell(
        floats(normals.as_flattened()),
        5126,
        "VEC3",
        places.len(),
        none(),
    );
    let joints = tell(
        held.iter().flat_map(|own| own.0).collect(),
        5121,
        "VEC4",
        places.len(),
        none(),
    );
    let weights = tell(
        held.iter().flat_map(|own| own.1).collect(),
        5121,
        "VEC4",
        places.len(),
        json!({"normalized": true}),
    );
    let corners = tell(
        (triangles.as_flattened().iter())
            .flat_map(|v| v.to_le_bytes())
            .collect(),
        5125,
        "SCALAR",
        3 * triangles.len(),
        none(),
    );
    let binds: Vec<f32> = (BONES.iter())
        .flat_map(|&(_, _, [x, y, z])| {
            [
                1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., -x, -y, -z, 1.,
            ]
        })
        .collect();
    let binds = tell(floats(&binds), 5126, "MAT4", BONES.len(), none());
    // A step with each foot in 1.1 s, and its end is its beginning.
    const MOMENTS: usize = 33;
    const LONG: f32 = 1.1;
    let phase = |k: usize| TAU * k as f32 / (MOMENTS - 1) as f32;
    let times: Vec<f32> = (0..MOMENTS)
        .map(|k| LONG * k as f32 / (MOMENTS - 1) as f32)
        .collect();
    let time = tell(
        floats(&times),
        5126,
        "SCALAR",
        MOMENTS,
        json!({"min": [0.], "max": [LONG]}),
    );
    let (mut samplers, mut channels) = (Vec::new(), Vec::new());
    for bone in 0..BONES.len() {
        let own: Vec<f32> = (0..MOMENTS).flat_map(|k| walking(phase(k))[bone]).collect();
        let output = tell(floats(&own), 5126, "VEC4", MOMENTS, none());
        samplers.push(json!({"input": time, "output": output, "interpolation": "LINEAR"}));
        channels.push(json!({"sampler": samplers.len() - 1, "target": {"node": bone + 1, "path": "rotation"}}));
    }
    let sway: Vec<f32> = (0..MOMENTS)
        .flat_map(|k| {
            let ([x, y, z], p) = (BONES[0].2, phase(k));
            [x + 0.014 * p.cos(), y - 0.03 + 0.016 * (2. * p).cos(), z]
        })
        .collect();
    let output = tell(floats(&sway), 5126, "VEC3", MOMENTS, none());
    samplers.push(json!({"input": time, "output": output, "interpolation": "LINEAR"}));
    channels
        .push(json!({"sampler": samplers.len() - 1, "target": {"node": 1, "path": "translation"}}));

    let mut nodes = vec![json!({"name": "figure", "mesh": 0, "skin": 0})];
    for (k, &(name, from, at)) in BONES.iter().enumerate() {
        let base = if k == 0 { [0.; 3] } else { BONES[from].2 };
        let mut own = json!({"name": name, "translation": sub(at, base)});
        let hang: Vec<usize> = (1..BONES.len())
            .filter(|&other| BONES[other].1 == k)
            .map(|other| other + 1)
            .collect();
        if !hang.is_empty() {
            own["children"] = json!(hang);
        }
        nodes.push(own);
    }
    let told = json!({
        "asset": {"version": "2.0", "generator": "this-3d-clusters, examples/figure.rs"},
        "scene": 0,
        "scenes": [{"nodes": [0, 1]}],
        "nodes": nodes,
        "skins": [{"joints": (1..=BONES.len()).collect::<Vec<_>>(), "inverseBindMatrices": binds, "skeleton": 1}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": position, "NORMAL": normal, "JOINTS_0": joints, "WEIGHTS_0": weights}, "indices": corners, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorFactor": [0.5, 0.42, 0.36, 1.], "metallicFactor": 0., "roughnessFactor": 0.8}}],
        "animations": [{"name": "walk", "samplers": samplers, "channels": channels}],
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": bytes.len()}],
    });
    let mut head = told.to_string().into_bytes();
    head.resize(head.len().next_multiple_of(4), b' ');
    let long = 12 + 8 + head.len() + 8 + bytes.len();
    let mut file = Vec::with_capacity(long);
    for word in [0x4654_6c67, 2, long as u32, head.len() as u32, 0x4e4f_534a] {
        file.extend(u32::to_le_bytes(word));
    }
    file.extend(head);
    file.extend((bytes.len() as u32).to_le_bytes());
    file.extend(0x004e_4942_u32.to_le_bytes());
    file.extend(bytes);
    let write =
        |name: &str, bytes: &[u8]| fs::write(folder.join(name), bytes).expect("a place to write");
    write("figure.glb", &file);
    let read = glb::read(&file).expect("a figure");
    let packed = cook(&read.source(), Options::default()).expect("a surface");
    write("figure.clus", &packed.bytes());
    // Sixty metres each way, in as many squares as a cluster holds.
    let at = |k: u32| 15. * k as f32 - 60.;
    let floor: Vec<P> = (0..81).map(|k| [at(k % 9), 0., at(k / 9)]).collect();
    let squares: Vec<[u32; 3]> = (0..64)
        .flat_map(|k| {
            let a = k / 8 * 9 + k % 8;
            [[a, a + 9, a + 1], [a + 1, a + 9, a + 10]]
        })
        .collect();
    let source = Source {
        positions: &floor,
        triangles: &squares,
        ..Source::default()
    };
    let floor = cook(&source, Options::default()).expect("a surface");
    write("floor.clus", &floor.bytes());
    println!(
        "figure.glb: {} triangles, {} vertices, {} bones, {} bytes",
        triangles.len(),
        places.len(),
        BONES.len(),
        file.len()
    );
}
