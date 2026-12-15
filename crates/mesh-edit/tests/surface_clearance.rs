use this_3d_mesh_edit::{
    Face, Mesh, Point,
    surface_clearance::{SurfaceClearanceError, SurfaceSide, measure_surface_clearance},
};

fn mesh(positions: impl Into<Vec<Point>>, faces: &[[u32; 3]]) -> Mesh {
    Mesh {
        positions: positions.into(),
        faces: faces
            .iter()
            .map(|vertices| Face {
                vertices: *vertices,
                uv: None,
                material: None,
            })
            .collect(),
    }
}

fn cuboid([x, y, z]: Point, [u, v, w]: Point) -> Mesh {
    mesh(
        [
            [x, y, z],
            [u, y, z],
            [u, v, z],
            [x, v, z],
            [x, y, w],
            [u, y, w],
            [u, v, w],
            [x, v, w],
        ],
        &[
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [0, 1, 5],
            [0, 5, 4],
            [3, 7, 6],
            [3, 6, 2],
            [0, 4, 7],
            [0, 7, 3],
            [1, 2, 6],
            [1, 6, 5],
        ],
    )
}

fn near(x: f64, expected: f64) {
    assert!((x - expected).abs() <= 1e-12, "{x:?} vs {expected:?}");
}

#[test]
fn bracket_clears_a_box_even_with_overlapping_axis_projections() {
    // Surface L in the xy plane. The box projects into the inside notch, not
    // onto either arm. Its closest edge/corner offsets are 0.25 m in-plane
    // and 0.25 m vertically, not the 0.25 m AABB lower bound.
    let bracket = mesh(
        [
            [0., 0., 0.],
            [3., 0., 0.],
            [3., 1., 0.],
            [1., 1., 0.],
            [1., 3., 0.],
            [0., 3., 0.],
        ],
        &[[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]],
    );
    let box_mesh = cuboid([1.25, 1.25, 0.25], [2., 2., 0.75]);
    let row = measure_surface_clearance(&bracket, &box_mesh, 48).unwrap();
    let reversed = measure_surface_clearance(&box_mesh, &bracket, 48).unwrap();
    near(row.distance_m, (0.25_f64 * 0.25 + 0.25 * 0.25).sqrt());
    near(row.distance_m, reversed.distance_m);
    near(row.point_a_m[2], 0.0);
    near(row.point_b_m[2], 0.25);
    let [x, y, _] = row.point_a_m;
    assert!((x - 1.0).abs() < 1e-12 || (y - 1.0).abs() < 1e-12);
    assert!(row.face_a < bracket.faces.len() && row.face_b < box_mesh.faces.len());
}

#[test]
fn edge_interior_to_edge_interior_distance_without_endpoint_witness() {
    let a = mesh([[-1., 0., 0.], [1., 0., 0.], [3., 1., 0.]], &[[0, 1, 2]]);
    let b = mesh([[0., -1., 1.], [0., 1., 1.], [0., 0., 2.]], &[[0, 1, 2]]);
    let row = measure_surface_clearance(&a, &b, 1).unwrap();
    near(row.distance_m, 1.0);
    assert_eq!(row.point_a_m, [0.0, 0.0, 0.0]);
    assert_eq!(row.point_b_m, [0.0, 0.0, 1.0]);
}

#[test]
fn proper_face_piercing_and_coplanar_overlap_can_be_zero() {
    let a = mesh([[0., 0., 0.], [4., 0., 0.], [0., 4., 0.]], &[[0, 1, 2]]);
    let crossing = mesh([[1., 1., -1.], [1., 1., 1.], [1.5, 1., 1.]], &[[0, 1, 2]]);
    let hit = measure_surface_clearance(&a, &crossing, 1).unwrap();
    assert_eq!(hit.distance_m, 0.0);
    assert_eq!(hit.point_a_m, hit.point_b_m);
    assert_eq!(hit.point_a_m, [1., 1., 0.]);

    // Coplanar triangles cross without either triangle containing another's
    // vertices: the edge/edge interior branch must return zero.
    let up = mesh([[-2., -1., 0.], [2., -1., 0.], [0., 2., 0.]], &[[0, 1, 2]]);
    let down = mesh([[-2., 1., 0.], [2., 1., 0.], [0., -2., 0.]], &[[0, 1, 2]]);
    near(
        measure_surface_clearance(&up, &down, 1).unwrap().distance_m,
        0.0,
    );
}

#[test]
fn nested_box_surfaces_are_disjoint_but_their_solid_volumes_overlap() {
    let outer = cuboid([-1., -1., -1.], [1., 1., 1.]);
    let inner = cuboid([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    let row = measure_surface_clearance(&outer, &inner, 144).unwrap();
    near(row.distance_m, 0.5);
    assert_ne!(row.point_a_m, row.point_b_m);
}

#[test]
fn invalid_triangles_and_work_caps_refuse_instead_of_estimating() {
    let good = mesh([[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]], &[[0, 1, 2]]);
    let bad_index = mesh(good.positions.clone(), &[[0, 1, 3]]);
    assert_eq!(
        measure_surface_clearance(&good, &bad_index, 1),
        Err(SurfaceClearanceError::Index {
            face: 0,
            side: SurfaceSide::B
        })
    );
    let sliver = mesh([[0., 0., 0.], [1., 0., 0.], [0.5, 1e-12, 0.]], &[[0, 1, 2]]);
    assert_eq!(
        measure_surface_clearance(&sliver, &good, 1),
        Err(SurfaceClearanceError::IllConditionedTriangle {
            face: 0,
            side: SurfaceSide::A
        })
    );
    let invalid = mesh(
        [[0., 0., 0.], [1., 0., 0.], [0., f64::INFINITY, 0.]],
        &[[0, 1, 2]],
    );
    assert_eq!(
        measure_surface_clearance(&good, &invalid, 1),
        Err(SurfaceClearanceError::Position)
    );
    assert_eq!(
        measure_surface_clearance(&good, &good, 0),
        Err(SurfaceClearanceError::Budget)
    );
    let many = mesh(good.positions.clone(), &[[0, 1, 2]; 257]);
    assert_eq!(
        measure_surface_clearance(&many, &many, usize::MAX),
        Err(SurfaceClearanceError::Budget)
    );
}

#[test]
fn empty_and_large_coordinate_sub_resolution_cases_are_not_measurements() {
    let a = mesh([[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]], &[[0, 1, 2]]);
    assert_eq!(
        measure_surface_clearance(&a, &mesh([], &[]), 65536),
        Err(SurfaceClearanceError::Empty)
    );
    let shift = |z| {
        mesh(
            [[1e8, 1e8, z], [1e8 + 1., 1e8, z], [1e8, 1e8 + 1., z]],
            &[[0, 1, 2]],
        )
    };
    assert_eq!(
        measure_surface_clearance(&shift(1e8), &shift(1e8 + 1e-7), 1),
        Err(SurfaceClearanceError::PrecisionIndeterminate)
    );
    let translated = measure_surface_clearance(&shift(1e8), &shift(1e8 + 0.125), 1).unwrap();
    near(translated.distance_m, 0.125);
}

#[test]
fn nearly_parallel_projected_crossing_and_collinear_disjoint_edges_are_not_contact() {
    let a = mesh([[-1., 0., 0.], [1., 0., 0.], [0., -1., 0.]], &[[0, 1, 2]]);
    // The projected primary edges cross at the origin and are nearly parallel.
    // The actual edges are in distinct z-planes; the exact spatial gap is .125.
    let b = mesh(
        [[-1., -1e-10, 0.125], [1., 1e-10, 0.125], [0., 1., 0.125]],
        &[[0, 1, 2]],
    );
    near(
        measure_surface_clearance(&a, &b, 1).unwrap().distance_m,
        0.125,
    );

    // Their edge lines coincide but the finite intervals [-1,1] and [2,3]
    // are disjoint. The closest pair occurs at the two interval endpoints.
    let c = mesh([[2., 0., 0.], [3., 0., 0.], [2.5, 1., 0.]], &[[0, 1, 2]]);
    let result = measure_surface_clearance(&a, &c, 1).unwrap();
    near(result.distance_m, 1.0);
    assert_eq!(result.point_a_m, [1., 0., 0.]);
    assert_eq!(result.point_b_m, [2., 0., 0.]);
}
