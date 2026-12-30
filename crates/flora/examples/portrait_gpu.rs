//! Prepare identical orthographic views for scripts/flora-gpu.swift.
//! One draw per 6-by-3 stand. Only the chosen atlas and mesh travel together.
//! The binary is transient, little endian, with R8 alpha and uint32 indices.
use std::io::{BufWriter, Write};
use this_3d_flora::{
    far::{Picture, PortraitAxes},
    model::{DETAILS, Mesh},
    stand::stand,
    twig,
};

struct Specimen {
    span: f32,
    wood: [Mesh; 2],
    cardinal: (Picture, Mesh),
    diagonal: (Picture, Mesh),
}

fn scene(out: &mut impl Write, trees: &[Specimen], angle: f32, level: usize, axes: PortraitAxes) {
    let (s, c) = angle.sin_cos();
    let (mut vertices, mut indices, mut alpha) = (Vec::new(), Vec::new(), Vec::new());
    let (w, h) = (trees[0].cardinal.0.wide, trees[0].cardinal.0.tall);
    for (i, t) in trees.iter().enumerate() {
        let (p, leaves) = match axes {
            PortraitAxes::Cardinal => &t.cardinal,
            PortraitAxes::Diagonal => &t.diagonal,
        };
        assert_eq!((p.wide, p.tall), (w, h));
        alpha.extend(p.texels.iter().skip(3).step_by(4).copied());
        for (mesh, layer) in [(&t.wood[level - 2], -1.0), (leaves, i as f32)] {
            let first = vertices.len() as u32;
            for (v, uv) in mesh.at.iter().zip(&mesh.uv) {
                let x = ((i % 6) as f32 + 0.5 + (c * v.x + s * v.z) / t.span) / 3.0 - 1.0;
                let y = ((i / 6) as f32 + (v.y + 0.5) / t.span) / 1.5 - 1.0;
                let z = 0.5 - (c * v.z - s * v.x) / (2.0 * t.span);
                vertices.push([x, y, z, uv.x, uv.y, layer]);
            }
            indices.extend(mesh.index.iter().map(|k| first + k));
        }
    }
    assert_eq!(alpha.len(), w * h * trees.len());
    for v in [w, h, trees.len(), vertices.len(), indices.len()] {
        out.write_all(&u32::try_from(v).unwrap().to_le_bytes())
            .unwrap();
    }
    out.write_all(&alpha).unwrap();
    for x in vertices.into_iter().flatten() {
        out.write_all(&x.to_le_bytes()).unwrap();
    }
    for i in indices {
        out.write_all(&i.to_le_bytes()).unwrap();
    }
}

fn main() {
    let path = std::env::args().nth(1).expect("output file");
    let small = twig::leaves().map(|l| l.picture(64, 96));
    let twigs = [0, 1, 2].map(|i| twig::twig(i).picture(&small));
    let trees: Vec<_> = stand()
        .iter()
        .map(|one| {
            let tree = one.grown();
            let twig = &twigs[one.family];
            Specimen {
                span: (tree.height() * 1.7 + 1.0).max(8.0),
                wood: [2, 3].map(|level| tree.model(one.family, one.seed, &DETAILS[level]).wood),
                cardinal: tree.portrait(one.family, twig),
                diagonal: tree.portrait_on(one.family, twig, PortraitAxes::Diagonal),
            }
        })
        .collect();
    let mut out = BufWriter::new(std::fs::File::create(path).unwrap());
    let angles = [0.0_f32, 30.0, 45.0, 135.0];
    out.write_all(&0x464c4f52_u32.to_le_bytes()).unwrap();
    out.write_all(&(2 * angles.len() as u32).to_le_bytes())
        .unwrap();
    for level in [2, 3] {
        for degrees in angles {
            let a = degrees.to_radians();
            out.write_all(&(level as u32).to_le_bytes()).unwrap();
            out.write_all(&degrees.to_le_bytes()).unwrap();
            for axes in [PortraitAxes::Cardinal, PortraitAxes::nearest(a)] {
                scene(&mut out, &trees, a, level, axes);
            }
        }
    }
    out.flush().unwrap();
}
