//! `cargo run --release -p this-3d-people --example pack_body -- <folder> data/body.bin`: packs the body of Momentum Human Rig. The folder holds the arrays of its `lod1.npz` and of
//! its `rig.npz`, unzipped (https://github.com/facebookresearch/MHR, Apache 2.0).
use glam::{Quat, Vec2, Vec3};
use std::path::Path;
use this_3d_people::frame::{Follows, Frame, JOINTS, WAYS, joint};

/// An array of numpy, as numbers; names, as text.
fn array(p: &Path) -> (Vec<usize>, Vec<f64>, Vec<String>) {
    let b = std::fs::read(p).unwrap_or_else(|e| panic!("{}: {e}", p.display()));
    let n = u16::from_le_bytes([b[8], b[9]]) as usize;
    let (head, body) = (
        String::from_utf8_lossy(&b[10..10 + n]).into_owned(),
        &b[10 + n..],
    );
    let kind = head
        .split("'descr': '")
        .nth(1)
        .and_then(|s| s.split('\'').next())
        .unwrap()
        .to_owned();
    let shape: Vec<usize> = head
        .split("'shape': (")
        .nth(1)
        .and_then(|s| s.split(')').next())
        .unwrap()
        .split(',')
        .filter_map(|x| x.trim().parse().ok())
        .collect();
    let numbers = match kind.as_str() {
        "<f4" => body
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| f64::from(f32::from_le_bytes([c[0], c[1], c[2], c[3]])))
            .collect(),
        "<i4" => body
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| f64::from(i32::from_le_bytes([c[0], c[1], c[2], c[3]])))
            .collect(),
        _ => Vec::new(),
    };
    let texts = kind.strip_prefix("<U").map_or(Vec::new(), |k| {
        body.chunks_exact(4 * k.parse::<usize>().unwrap())
            .map(|c| {
                c.as_chunks::<4>()
                    .0
                    .iter()
                    .filter_map(|x| char::from_u32(u32::from_le_bytes([x[0], x[1], x[2], x[3]])))
                    .filter(|c| *c != '\0')
                    .collect()
            })
            .collect()
    });
    (shape, numbers, texts)
}

/// The joint that takes the place of one of theirs.
fn takes(name: &str) -> usize {
    let side = &name[..2];
    let n = name
        .trim_start_matches(['l', 'r', 'c'])
        .trim_start_matches('_');
    let finger = |f: &str| {
        n.strip_prefix(f).map(|k| match k {
            "0" => joint(&format!("{side}wrist")),
            "_null" => joint(&format!("{side}{f}3")),
            k => joint(&format!("{side}{f}{k}")),
        })
    };
    if let Some(k) = ["thumb", "index", "middle", "ring", "pinky"]
        .into_iter()
        .find_map(finger)
    {
        return k;
    }
    let to = |s: &str| joint(&format!("{side}{s}"));
    match n {
        _ if n.starts_with("upleg") => to("upleg"),
        _ if n.starts_with("lowleg") => to("lowleg"),
        "foot" | "talocrural" | "subtalar" | "transversetarsal" => to("foot"),
        "ball" => to("ball"),
        "clavicle" => to("clavicle"),
        _ if n.starts_with("uparm") => to("uparm"),
        _ if n.starts_with("lowarm") => to("lowarm"),
        "wrist_twist" => to("lowarm"),
        "wrist" => to("wrist"),
        "spine0" | "spine1" | "spine2" | "spine3" => joint(n),
        _ if n.starts_with("neck") => joint("neck"),
        _ if name == "root" || name == "body_world" => joint("hips"),
        _ => joint("head"),
    }
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let dir = Path::new(&a[0]);
    let read = |n: &str| array(&dir.join(format!("{n}.npy")));
    let three = |v: &[f64]| -> Vec<Vec3> {
        v.as_chunks::<3>()
            .0
            .iter()
            .map(|p| Vec3::new(p[0] as f32, p[1] as f32, p[2] as f32) * 0.01)
            .collect()
    };
    let mean = three(&read("base_shape").1);
    let names = read("joint_names").2;
    // Where each joint is: its inverse bind is a move, a turn and a scale.
    let bind = read("inverse_bind_pose").1;
    let places: Vec<Vec3> = bind
        .as_chunks::<8>()
        .0
        .iter()
        .map(|t| {
            let t: Vec<f32> = t.iter().map(|x| *x as f32).collect();
            Quat::from_xyzw(t[3], t[4], t[5], t[6]).conjugate() * -Vec3::new(t[0], t[1], t[2])
                / t[7]
                * 0.01
        })
        .collect();
    let their = |n: &str| {
        names
            .iter()
            .position(|x| x == n)
            .unwrap_or_else(|| panic!("no joint {n}"))
    };
    let joints: Vec<Vec3> = JOINTS
        .iter()
        .map(|(n, _)| {
            places[their(&match *n {
                "hips" => "root".to_owned(),
                "neck" | "head" | "spine0" | "spine1" | "spine2" | "spine3" => format!("c_{n}"),
                n => n.to_owned(),
            })]
        })
        .collect();
    let (_, who, _) = read("skin_indices");
    let (_, much, _) = read("skin_weights");
    // The head is left out, down to the chin.
    let keep: Vec<bool> = mean.iter().map(|p| p.y < 1.54).collect();
    let faces: Vec<[u32; 3]> = read("faces")
        .1
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0] as u32, t[1] as u32, t[2] as u32])
        .collect();
    let on: Vec<[u32; 3]> = read("texcoord_faces")
        .1
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0] as u32, t[1] as u32, t[2] as u32])
        .collect();
    let kept: Vec<usize> = (0..faces.len())
        .filter(|k| faces[*k].iter().all(|i| keep[*i as usize]))
        .collect();
    let ranks = |lists: Vec<[u32; 3]>, n: usize| -> (Vec<[u32; 3]>, Vec<usize>) {
        let (mut rank, mut old) = (vec![u32::MAX; n], Vec::new());
        let l = lists
            .into_iter()
            .map(|t| {
                t.map(|i| {
                    if rank[i as usize] == u32::MAX {
                        rank[i as usize] = old.len() as u32;
                        old.push(i as usize);
                    }
                    rank[i as usize]
                })
            })
            .collect();
        (l, old)
    };
    let (triangles, points) = ranks(kept.iter().map(|k| faces[*k]).collect(), mean.len());
    let coords: Vec<Vec2> = read("texcoords")
        .1
        .as_chunks::<2>()
        .0
        .iter()
        .map(|p| Vec2::new(p[0] as f32, 1.0 - p[1] as f32))
        .collect();
    let (on, places_on) = ranks(kept.iter().map(|k| on[*k]).collect(), coords.len());
    let (shape, ways, _) = read("shape_vectors");
    let one = shape[1] * 3;
    // (The first twenty are the body, the next twenty the head, the next five the hands.)
    let ways: Vec<Vec<Vec3>> = (0..20)
        .chain(40..45)
        .map(|k| {
            let w = three(&ways[k * one..(k + 1) * one]);
            points.iter().map(|i| w[*i]).collect()
        })
        .collect();
    assert_eq!(ways.len(), WAYS);
    let follows = points
        .iter()
        .map(|i| {
            Follows::of(
                (0..8)
                    .filter(|k| much[i * 8 + k] > 0.0)
                    .map(|k| {
                        (
                            takes(&names[who[i * 8 + k] as usize]) as u8,
                            much[i * 8 + k] as f32,
                        )
                    })
                    .collect(),
            )
        })
        .collect();
    let f = Frame {
        mean: points.iter().map(|i| mean[*i]).collect(),
        ways,
        triangles,
        on,
        uv: places_on.iter().map(|i| coords[*i]).collect(),
        follows,
        joints,
    };
    let o = f.write();
    println!(
        "{} points, {} triangles, {} KB",
        f.mean.len(),
        f.triangles.len(),
        o.len() / 1024
    );
    std::fs::write(&a[1], o).unwrap();
}
