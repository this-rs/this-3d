//! Exercise the public opt-in path without the library's test configuration.
use this_3d_places::{
    dress::{Matter, Surface},
    interior::{
        BoxMm, Face, FaceDetailReceipt, Finish, Interior, MAX_MASONRY_DETAIL_TRIANGLES, Object,
        Opening,
    },
};

#[test]
fn masonry_detail_preserves_other_items_and_the_default_after_a_refusal() {
    // Measured north wall and opening from the mesh-ray witness.
    let finish = Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262]);
    let wall = Object::wall(
        "north",
        BoxMm::new([0, 0, 3200], [4000, 2600, 3400]).unwrap(),
        Face::NegZ,
        &[Opening {
            along: [1250, 2150],
            y: [0, 2040],
        }],
        Finish::Masonry {
            matter: finish.of(Surface::CutStone, 1.5).from(1),
            face: Face::NegZ,
            seed: 42,
        },
    )
    .unwrap();
    let mut room = Interior::default();
    room.objects.push(Object::solid(
        "cabinet",
        BoxMm::new([0, 0, 0], [600, 900, 620]).unwrap(),
        Finish::Plain(finish.of(Surface::Wood, 0.6)),
    ));
    let (cabinet, empty) = room.compile_with_masonry_face_detail(0).unwrap();
    assert_eq!(empty, FaceDetailReceipt::default());
    room.objects.push(wall);
    let original = room.compile().unwrap();
    let (refined, receipt) = room
        .compile_with_masonry_face_detail(MAX_MASONRY_DETAIL_TRIANGLES)
        .unwrap();
    assert_eq!(refined.ids, original.ids);
    assert_eq!(refined.envelopes, original.envelopes);
    assert_eq!(
        cabinet.dressing.parts[0].mesh,
        refined.dressing.parts[0].mesh
    );
    assert!(receipt.added_triangles > 0);
    assert_eq!(
        refined.dressing.triangles(),
        original.dressing.triangles() + receipt.added_triangles
    );
    // No silent drop of the last panel, no persistent change to the source.
    assert!(
        room.compile_with_masonry_face_detail(receipt.added_triangles - 1)
            .is_err()
    );
    let (exact, repeated) = room
        .compile_with_masonry_face_detail(receipt.added_triangles)
        .unwrap();
    assert_eq!(receipt, repeated);
    assert_eq!(exact.glb(64).unwrap(), refined.glb(64).unwrap());
    assert_eq!(
        original.glb(64).unwrap(),
        room.compile().unwrap().glb(64).unwrap()
    );
}

#[test]
fn receipt_bounds_exported_local_coordinates_after_crest_and_centring() {
    // At z=0 the raw face has finer f32 spacing than the coordinates
    // stored relative to the centre of this wall. Integrate the actual
    // mesh triangles using signed tetrahedra, independently of cell IDs.
    let mut room = Interior::default();
    room.objects.push(Object::solid(
        "west-facing",
        BoxMm::new([0, 0, 0], [520, 240, 280]).unwrap(),
        Finish::Masonry {
            matter: Matter::plain([0.3; 3], [0.4; 3])
                .of(Surface::CutStone, 1.5)
                .from(1),
            face: Face::NegZ,
            seed: 42,
        },
    ));
    let base = room.compile().unwrap();
    let (detail, receipt) = room
        .compile_with_masonry_face_detail(MAX_MASONRY_DETAIL_TRIANGLES)
        .unwrap();
    assert_eq!(
        base.dressing.stands[0].spots,
        detail.dressing.stands[0].spots
    );
    let measure = |mesh: &this_3d_places::shapes::Mesh| {
        let mut sum = 0.;
        let mut magnitude = 0.;
        for t in mesh.indices.as_chunks::<3>().0 {
            let [a, b, c] = t.map(|i| mesh.place(i).as_dvec3());
            sum += a.dot(b.cross(c)) / 6.;
            magnitude += a.length() * b.length() * c.length();
        }
        (sum, magnitude)
    };
    let (a, x) = measure(&base.dressing.parts[0].mesh);
    let (b, y) = measure(&detail.dressing.parts[0].mesh);
    let delta = (a - b).abs();
    let bound = receipt.sum_abs_volume_residual_m3;
    eprintln!("absolute volume difference {delta:e} m3, per-cell sum {bound:e} m3");
    assert!(delta <= bound + 16. * f64::EPSILON * (x + y));
}
