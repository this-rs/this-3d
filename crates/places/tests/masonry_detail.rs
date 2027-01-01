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
