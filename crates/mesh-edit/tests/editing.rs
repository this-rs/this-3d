use this_3d_mesh_edit::{Brush, Error, Face, Limits, Mesh, sculpt, subdivide, validate};

fn face(vertices: [u32; 3]) -> Face {
    Face {
        vertices,
        uv: None,
        material: None,
    }
}

fn patch() -> Mesh {
    Mesh {
        positions: vec![[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]],
        faces: vec![
            Face {
                uv: Some([[0., 0.], [1., 0.], [1., 1.]]),
                material: Some(5),
                ..face([0, 1, 2])
            },
            Face {
                uv: Some([[10., 0.], [11., 1.], [10., 1.]]),
                material: Some(11),
                ..face([0, 2, 3])
            },
        ],
    }
}

#[test]
fn one_triangle_four_and_sixteen_preserves_open_border_and_winding() {
    let source = Mesh {
        positions: patch().positions[..3].to_vec(),
        faces: vec![face([0, 1, 2])],
    };
    let one = subdivide(&source, 1, Limits::default()).unwrap();
    let two = subdivide(&source, 2, Limits::default()).unwrap();
    assert_eq!((one.faces.len(), one.positions.len()), (4, 6));
    assert_eq!((two.faces.len(), two.positions.len()), (16, 15));
    let area: f64 = two
        .faces
        .iter()
        .map(|f| {
            let [[ax, ay, _], [bx, by, _], [cx, cy, _]] =
                f.vertices.map(|i| two.positions[i as usize]);
            let area = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2.0;
            assert!(area > 0.);
            area
        })
        .sum();
    assert_eq!(area, 0.5);
}

#[test]
fn shared_geometric_midpoint_keeps_both_uv_charts() {
    let source = patch();
    let split = subdivide(&source, 1, Limits::default()).unwrap();
    let ids: Vec<_> = split
        .positions
        .iter()
        .enumerate()
        .filter(|(_, p)| **p == [0.5, 0.5, 0.])
        .map(|(i, _)| i as u32)
        .collect();
    assert_eq!(split.positions.len(), 9);
    assert_eq!(ids.len(), 1);
    let id = ids[0];
    for face in &split.faces {
        for (i, _) in face.vertices.iter().enumerate().filter(|(_, v)| **v == id) {
            let expected = if face.material == Some(5) {
                [0.5, 0.5]
            } else {
                [10.5, 0.5]
            };
            assert_eq!(face.uv.unwrap()[i], expected);
        }
    }
    assert_eq!(
        split
            .faces
            .iter()
            .filter(|f| f.vertices.contains(&id))
            .count(),
        6
    );
}

#[test]
fn input_and_output_budget_are_separate_and_preflight_all_levels() {
    let source = patch();
    assert_eq!(
        subdivide(
            &source,
            2,
            Limits {
                max_vertices: 9,
                max_faces: 8
            }
        ),
        Err(Error::Budget)
    );
    assert_eq!(
        subdivide(
            &source,
            1,
            Limits {
                max_vertices: 8,
                max_faces: 8
            }
        ),
        Err(Error::Budget)
    );
    assert_eq!(
        subdivide(&source, u32::MAX, Limits::default()),
        Err(Error::Budget)
    );
    assert_eq!(subdivide(&source, 0, Limits::default()), Ok(source));
}

#[test]
fn validates_edges_fans_and_input_coordinates() {
    let mut m = patch();
    m.positions.push([0.5, -1., 0.]);
    m.faces.push(face([0, 2, 4]));
    assert_eq!(validate(&m, Limits::default()), Err(Error::NonManifoldEdge));
    let mut m = patch();
    m.faces[1].vertices.swap(0, 1);
    assert_eq!(
        validate(&m, Limits::default()),
        Err(Error::InconsistentWinding)
    );
    let mut m = patch();
    m.positions.extend([[-1., 0., 0.], [0., -1., 0.]]);
    m.faces.push(face([0, 4, 5]));
    assert_eq!(
        validate(&m, Limits::default()),
        Err(Error::NonManifoldVertex)
    );
    let mut m = patch();
    m.faces[1].vertices[1] = 100;
    assert_eq!(validate(&m, Limits::default()), Err(Error::Index));
    let mut m = patch();
    m.positions[1] = [0.5, 0.5, 0.];
    assert_eq!(validate(&m, Limits::default()), Err(Error::DegenerateFace));
    let mut m = patch();
    m.faces[1].uv.as_mut().unwrap()[2][1] = f64::NAN;
    assert_eq!(validate(&m, Limits::default()), Err(Error::TexCoord));
    let mut m = patch();
    m.faces.push(face([2, 1, 0]));
    assert_eq!(validate(&m, Limits::default()), Err(Error::DuplicateFace));
}

#[test]
fn brush_edits_only_inside_radius_and_preserves_index_uv_and_material() {
    let source = subdivide(&patch(), 1, Limits::default()).unwrap();
    let brush = Brush {
        center: [0.5, 0.5, 0.],
        radius: 0.5,
        displacement: [0., 0., 0.2],
    };
    let out = sculpt(&source, brush, Limits::default()).unwrap();
    assert_eq!(out.faces, source.faces);
    for (before, after) in source.positions.iter().zip(&out.positions) {
        let expected = if *before == brush.center {
            [0.5, 0.5, 0.2]
        } else {
            *before
        };
        assert_eq!(*after, expected);
    }
    assert_eq!(sculpt(&source, brush, Limits::default()), Ok(out));
}

#[test]
fn brush_rejects_face_collapse_or_inversion() {
    let source = patch();
    let brush = Brush {
        center: [1., 0., 0.],
        radius: 0.1,
        displacement: [-1., 1., 0.],
    };
    assert_eq!(
        sculpt(&source, brush, Limits::default()),
        Err(Error::FoldedFace)
    );
    assert_eq!(
        sculpt(
            &source,
            Brush {
                displacement: [-2., 1., 0.],
                ..brush
            },
            Limits::default()
        ),
        Err(Error::FoldedFace)
    );
    assert_eq!(
        sculpt(
            &source,
            Brush {
                radius: f64::NAN,
                ..brush
            },
            Limits::default()
        ),
        Err(Error::InvalidBrush)
    );
    assert_eq!(source, patch());
}

#[test]
fn qualifies_204800_source_triangles_under_edit_budget() {
    let side = 40_u32;
    let width = side + 1;
    let mut source = Mesh {
        positions: Vec::new(),
        faces: Vec::new(),
    };
    for y in 0..width {
        for x in 0..width {
            source.positions.push([f64::from(x), f64::from(y), 0.]);
        }
    }
    for y in 0..side {
        for x in 0..side {
            let a = y * width + x;
            source.faces.push(face([a, a + 1, a + width + 1]));
            source.faces.push(face([a, a + width + 1, a + width]));
        }
    }
    let refined = subdivide(&source, 3, Limits::default()).unwrap();
    assert_eq!(refined.positions.len(), 103_041);
    assert_eq!(refined.faces.len(), 204_800);
    let out = sculpt(
        &refined,
        Brush {
            center: [20., 20., 0.],
            radius: 1.0,
            displacement: [0., 0., 0.75],
        },
        Limits::default(),
    )
    .unwrap();
    assert!(out.positions.contains(&[20., 20., 0.75]));
    assert_eq!(out.faces, refined.faces);
}
