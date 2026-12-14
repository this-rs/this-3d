use this_3d_mesh_edit::{Error, Face, Limits, Mesh, subdivide, subdivide_loop};

fn face(vertices: [u32; 3]) -> Face {
    Face {
        vertices,
        uv: Some([[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]]),
        material: Some(2),
    }
}
fn tetra() -> Mesh {
    Mesh {
        positions: vec![[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
        faces: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]
            .map(face)
            .into(),
    }
}
#[test]
fn tetrahedral_stencils_and_linear_uvs() {
    let base = tetra();
    let result = subdivide_loop(&base, 1, &[], Limits::default()).unwrap();
    let linear = subdivide(&base, 1, Limits::default()).unwrap();
    assert_eq!(result.mesh.faces, linear.faces);
    assert_eq!(result.mesh.positions.len(), 10);
    assert_eq!(result.mesh.faces.len(), 16);
    for a in result.mesh.positions[0] {
        assert!((a - 3.0 / 16.0).abs() < 2e-15);
    }
    assert_eq!(result.mesh.positions[4], [3.0 / 8.0, 1.0 / 8.0, 1.0 / 8.0]);
    assert_eq!(linear.positions[4], [0.5, 0.0, 0.0]);
    assert_eq!(base.positions[0], [0.0; 3]);
}
#[test]
fn valence_four_uses_loop_original_beta_and_not_the_regular_valence_constant() {
    let octa = Mesh {
        positions: vec![
            [0., 0., 1.],
            [0., 0., -1.],
            [1., 0., 0.],
            [0., 1., 0.],
            [-1., 0., 0.],
            [0., -1., 0.],
        ],
        faces: [
            [0, 2, 3],
            [0, 3, 4],
            [0, 4, 5],
            [0, 5, 2],
            [1, 3, 2],
            [1, 4, 3],
            [1, 5, 4],
            [1, 2, 5],
        ]
        .map(face)
        .into(),
    };
    let result = subdivide_loop(&octa, 1, &[], Limits::default()).unwrap();
    for (v, w) in result.mesh.positions[2]
        .into_iter()
        .zip([33.0 / 64.0, 0.0, 0.0])
    {
        assert!((v - w).abs() < 2e-15);
    }
}
#[test]
fn boundary_crease_corner_and_two_stage_reentry() {
    let src = tetra();
    let open = Mesh {
        positions: src.positions.clone(),
        faces: vec![face([0, 1, 2])],
    };
    let b = subdivide_loop(&open, 1, &[], Limits::default()).unwrap();
    assert_eq!(b.mesh.positions[0], [0.125, 0.125, 0.0]);
    assert_eq!(b.mesh.positions[3], [0.0, 0.0, 1.0]); // unused
    assert_eq!(b.mesh.positions[4], [0.5, 0.0, 0.0]);
    let creases = [[1, 0], [0, 2], [3, 0]];
    let a = subdivide_loop(&src, 1, &creases, Limits::default()).unwrap();
    assert_eq!(a.mesh.positions[0], [0.0; 3]); // corner
    assert_eq!(a.mesh.positions[4], [0.5, 0.0, 0.0]); // sharp point
    assert_eq!(a.creases, [[0, 4], [0, 5], [0, 6], [1, 4], [2, 5], [3, 6]]);
    assert_eq!(
        subdivide_loop(&a.mesh, 1, &a.creases, Limits::default()).unwrap(),
        subdivide_loop(&src, 2, &creases, Limits::default()).unwrap()
    );
}
#[test]
fn refuses_non_edges_duplicates_and_full_refinement_over_budget() {
    let src = tetra();
    for creases in [&[[0, 8]][..], &[[0, 0]], &[[0, 1], [1, 0]]] {
        assert_eq!(
            subdivide_loop(&src, 1, creases, Limits::default()),
            Err(Error::InvalidCrease)
        );
    }
    assert_eq!(
        subdivide_loop(
            &src,
            2,
            &[],
            Limits {
                max_faces: 63,
                max_vertices: 100
            }
        ),
        Err(Error::Budget)
    );
}
