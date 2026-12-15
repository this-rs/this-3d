//! Coût simple des opérations : `cargo run --release -p this-3d-mesh-edit --example bench`.
//! Chaque pile part d'une sphère (64 × 32, environ 2 000 quads) et affiche le temps moyen de
//! quelques répétitions, avec la taille du résultat.
use serde_json::{Value, json};
use std::time::Instant;
use this_3d_mesh_edit::Limits;
use this_3d_mesh_edit::poly::Maillage;
use this_3d_mesh_edit::stack::apply_stack;

fn main() {
    let sphere = json!({"op": "sphere", "radius": 0.5, "segments": 64, "rings": 32});
    let cases: Vec<(&str, Vec<Value>)> = vec![
        ("sphere 64x32 (base)", vec![]),
        (
            "subdivide catmull_clark x2",
            vec![json!({"op": "subdivide", "levels": 2})],
        ),
        (
            "subdivide loop x2",
            vec![json!({"op": "subdivide", "scheme": "loop", "levels": 2})],
        ),
        (
            "extrude all",
            vec![json!({"op": "extrude", "select": "all", "distance": 0.1, "individual": true})],
        ),
        (
            "sculpt smooth x10",
            vec![
                json!({"op": "sculpt", "brush": "smooth", "center": [0, 0, 0], "radius": 5, "strength": 1, "iterations": 10}),
            ],
        ),
        (
            "sculpt inflate sym xyz",
            vec![
                json!({"op": "sculpt", "brush": "inflate", "center": [0.2, 0.3, 0.1], "radius": 0.3, "strength": 0.05, "symmetry": ["x", "y", "z"]}),
            ],
        ),
        (
            "paint",
            vec![json!({"op": "paint", "center": [0, 0.5, 0], "radius": 0.3, "color": [1, 0, 0]})],
        ),
        (
            "normals smooth 30",
            vec![json!({"op": "normals", "mode": "smooth"})],
        ),
        (
            "knife",
            vec![
                json!({"op": "knife", "path": [[-1, 0, 0.1], [1, 0, 0.1]], "direction": [0, 1, 0]}),
            ],
        ),
        (
            "shrinkwrap sphere",
            vec![json!({"op": "shrinkwrap", "sphere": {"center": [0, 0, 0], "radius": 0.7}})],
        ),
        (
            "shrinkwrap mesh (box target)",
            vec![json!({"op": "shrinkwrap", "target": [{"op": "box", "size": 1, "segments": 8}]})],
        ),
        (
            "remesh voxel 0.02",
            vec![json!({"op": "remesh", "mode": "voxel", "size": 0.02})],
        ),
        (
            "remesh isotropic 0.05 x3",
            vec![
                json!({"op": "remesh", "mode": "isotropic", "edge_length": 0.05, "iterations": 3}),
            ],
        ),
        (
            "retopo 500 faces",
            vec![json!({"op": "retopo", "faces": 500})],
        ),
        (
            "decimate 25%",
            vec![json!({"op": "decimate", "ratio": 0.25})],
        ),
        (
            "boolean difference",
            vec![
                json!({"op": "boolean", "mode": "difference", "tool": [{"op": "box", "size": 0.4}]}),
            ],
        ),
        ("uv unwrap", vec![json!({"op": "uv", "mode": "unwrap"})]),
    ];
    let limits = Limits {
        max_vertices: 240_000,
        max_faces: 240_000,
    };
    println!(
        "{:<34} {:>10} {:>9} {:>9}",
        "operation", "ms (mean)", "vertices", "faces"
    );
    for (name, tail) in cases {
        let mut ops = vec![sphere.clone()];
        ops.extend(tail);
        let reps = 3;
        let start = Instant::now();
        let mut last = None;
        for _ in 0..reps {
            last = Some(apply_stack(Maillage::default(), &ops, limits, false));
        }
        let ms = start.elapsed().as_secs_f64() * 1000.0 / reps as f64;
        match last.unwrap() {
            Ok(r) => println!(
                "{name:<34} {ms:>10.2} {:>9} {:>9}",
                r.mesh.positions.len(),
                r.mesh.faces.len()
            ),
            Err(e) => println!(
                "{name:<34} {ms:>10.2}   refused: {}",
                e.motif.chars().take(70).collect::<String>()
            ),
        }
    }
}
