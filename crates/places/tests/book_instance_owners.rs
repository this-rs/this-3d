#[test]
fn actual_shared_native_book_has_unique_editable_glb_owners() {
    use glam::Vec3;
    use this_3d_places::{
        book,
        dress::{Dressing, Part, Seen, Spot, Stand},
        glb,
    };
    let b = book::closed(
        "profile",
        book::Dims {
            height_mm: 230,
            depth_mm: 150,
            thickness_mm: 30,
        },
        book::Binding::Cloth,
        1,
    )
    .unwrap();
    let g = b.coalesced().unwrap();
    let mut d = Dressing::default();
    for (i, p) in g.into_iter().enumerate() {
        d.parts.push(Part {
            mesh: p.mesh,
            matter: p.matter,
        });
        d.stands.push(Stand {
            part: i,
            spots: vec![
                Spot {
                    p: Vec3::ZERO,
                    turn: 0.,
                    scale: Vec3::ONE,
                    tone: 0.5,
                },
                Spot {
                    p: Vec3::X,
                    turn: 0.,
                    scale: Vec3::ONE,
                    tone: 0.5,
                },
            ],
            shadow: true,
            range: [0., 100.],
            seen: Seen::Always,
        });
    }
    let labels = vec![
        vec!["book0/binding".to_owned(), "book1/binding".to_owned()],
        vec!["book0/paper".to_owned(), "book1/paper".to_owned()],
    ];
    let bytes = glb::write_spot_labeled(&d, glb::View::Inside, 64, &labels).unwrap();
    let n = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    let doc: serde_json::Value = serde_json::from_slice(&bytes[20..20 + n]).unwrap();
    let nodes = doc["nodes"].as_array().unwrap();
    let lookup = |id: &str| {
        nodes
            .iter()
            .find(|n| n["extras"]["placeObject"] == id)
            .unwrap()
    };
    assert_eq!(
        lookup("book0/binding")["mesh"],
        lookup("book1/binding")["mesh"]
    );
    assert_ne!(
        lookup("book0/binding")["translation"],
        lookup("book1/binding")["translation"]
    );
    assert_eq!(lookup("book0/paper")["mesh"], lookup("book1/paper")["mesh"]);
    let mut wrong = labels;
    wrong[1][0] = wrong[0][0].clone();
    assert!(glb::write_spot_labeled(&d, glb::View::Inside, 64, &wrong).is_err());
}
