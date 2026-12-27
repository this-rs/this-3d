//! `cargo run --release -p this-3d-people --example pack -- <ICT-FaceKit/FaceXModel> crates/people/data/face.bin`: the shapes of ICT-FaceKit, as this
//! crate reads them. Its eyeballs, lashes and tears are left out — this crate makes its own —, but for the two places where the eyes turn.
use glam::{Vec2, Vec3};
use this_3d_people::model::{MODES, Model, Part, Quad, Shape};

const KEPT: usize = 21_451;
const EYES: [std::ops::Range<usize>; 2] = [21_451..22_221, 23_021..23_791];

fn points(file: &std::path::Path) -> Vec<Vec3> {
    let text = std::fs::read_to_string(file).unwrap_or_else(|e| panic!("{}: {e}", file.display()));
    text.lines()
        .filter_map(|l| l.strip_prefix("v "))
        .map(|l| {
            let v: Vec<f32> = l.split_whitespace().map(|x| x.parse().unwrap()).collect();
            Vec3::new(v[0], v[1], v[2]) * 0.01
        })
        .collect()
}

/// The centre of the ball whose front these points are: the sphere nearest to them.
fn centre(p: &[Vec3]) -> Vec3 {
    let front = p.iter().map(|p| p.z).fold(f32::MIN, f32::max);
    let p: Vec<Vec3> = p.iter().copied().filter(|x| x.z > front - 0.006).collect();
    let mut m = [[0.0f64; 5]; 4];
    for q in &p {
        let row = [
            2.0 * f64::from(q.x),
            2.0 * f64::from(q.y),
            2.0 * f64::from(q.z),
            1.0,
            f64::from(q.length_squared()),
        ];
        for i in 0..4 {
            for j in 0..5 {
                m[i][j] += row[i] * row[j];
            }
        }
    }
    for i in 0..4 {
        let k = (i..4)
            .max_by(|a, b| m[*a][i].abs().total_cmp(&m[*b][i].abs()))
            .unwrap();
        m.swap(i, k);
        let row = m[i];
        for (j, r) in m.iter_mut().enumerate() {
            if j != i {
                let f = r[i] / row[i];
                for (x, y) in r.iter_mut().zip(row).skip(i) {
                    *x -= f * y;
                }
            }
        }
    }
    Vec3::new(
        (m[0][4] / m[0][0]) as f32,
        (m[1][4] / m[1][1]) as f32,
        (m[2][4] / m[2][2]) as f32,
    )
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let dir = std::path::Path::new(&a[0]);
    // (A mode moves the points of an eye almost together: its centre follows their mean.)
    let whole = |p: Vec<Vec3>, eyes: [Vec3; 2]| -> Vec<Vec3> {
        let mut v = p[..KEPT].to_vec();
        v.extend(eyes);
        v
    };
    let text = std::fs::read_to_string(dir.join("generic_neutral_mesh.obj")).unwrap();
    let neutral = points(&dir.join("generic_neutral_mesh.obj"));
    let mean = |p: &[Vec3]| p.iter().sum::<Vec3>() / p.len() as f32;
    let moved = |p: &[Vec3]| EYES.map(|e| mean(&p[e.clone()]) - mean(&neutral[e]));
    let modes = (0..MODES)
        .map(|k| {
            let p = points(&dir.join(format!("identity{k:03}.obj")));
            let e = moved(&p);
            whole(p.iter().zip(&neutral).map(|(a, b)| *a - *b).collect(), e)
        })
        .collect();
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .filter_map(|f| {
            f.unwrap()
                .file_name()
                .into_string()
                .ok()?
                .strip_suffix(".obj")
                .map(str::to_owned)
        })
        .filter(|n| {
            !n.starts_with("identity") && !n.starts_with("generic") && !n.starts_with("Pupil")
        })
        .collect();
    names.sort();
    let expressions = names
        .into_iter()
        .map(|n| {
            let p = points(&dir.join(format!("{n}.obj")));
            let mut s = Shape::default();
            for i in 0..KEPT {
                let d = p[i] - neutral[i];
                if d.length() > 1.5e-5 {
                    s.at.push(i as u32);
                    s.by.push(d);
                }
            }
            (n, s)
        })
        .collect();
    let uv: Vec<Vec2> = text
        .lines()
        .filter_map(|l| l.strip_prefix("vt "))
        .map(|l| {
            let v: Vec<f32> = l.split_whitespace().map(|x| x.parse().unwrap()).collect();
            Vec2::new(v[0].rem_euclid(1.0), 1.0 - v[1])
        })
        .collect();
    let (mut quads, mut rank) = (Vec::new(), 0usize);
    for l in text.lines().filter_map(|l| l.strip_prefix("f ")) {
        let c: Vec<[u32; 2]> = l
            .split_whitespace()
            .map(|c| {
                let mut k = c.split('/').map(|x| x.parse::<u32>().unwrap() - 1);
                [k.next().unwrap(), k.next().unwrap()]
            })
            .collect();
        let part = match rank {
            0..9230 => Part::Face,
            9230..11144 => Part::Scalp,
            11144..13226 => Part::Mouth,
            13226..14034 => Part::Socket,
            14034..17006 => Part::Gums,
            17006..21496 => Part::Teeth,
            _ => break,
        };
        assert!(
            c.len() == 3 || c.len() == 4,
            "a face of {} corners",
            c.len()
        );
        let k = |i: usize| c[i.min(c.len() - 1)];
        quads.push(Quad {
            at: std::array::from_fn(|i| k(i)[0]),
            uv: std::array::from_fn(|i| k(i)[1]),
            part,
        });
        rank += 1;
    }
    let eyes = EYES.map(|e| centre(&neutral[e]));
    println!("eyes {eyes:?}, {} faces", quads.len());
    let m = Model {
        neutral: whole(neutral.clone(), eyes),
        modes,
        expressions,
        quads,
        uv,
    };
    let file = m.write();
    println!("{} Ko", file.len() / 1024);
    let back = Model::read(&file).unwrap();
    let worst = m
        .modes
        .iter()
        .flatten()
        .chain(&m.neutral)
        .zip(back.modes.iter().flatten().chain(&back.neutral))
        .map(|(a, b)| a.distance(*b))
        .fold(0.0, f32::max);
    println!("worst rounding: {} mm", worst * 1000.0);
    std::fs::write(&a[1], file).unwrap();
}
