use glam::Vec3;
use serde_json::Value;
use std::sync::Arc;
use this_3d_generation::{Budget, choice::bouture::Bouture};
use this_3d_places::{
    book,
    bouture::{Arrangement, arrange, choices},
    dress::{Dressing, Part, Seen, Spot, Stand},
    furnish::{
        LayoutBrief, Program,
        rich::{FinishStyle, RichBrief, generate_with_entrance},
    },
    interior::{BoxMm, Compiled},
};

pub const B: Budget = Budget {
    conflicts: 60000,
    decisions: 100000,
    propagations: 10000000,
    steps: 20000000,
};

pub fn site() -> BoxMm {
    BoxMm::new([-60000; 3], [60000; 3]).unwrap()
}

pub fn books() -> Compiled {
    let stack = book::stack(
        "desk",
        book::StackBrief {
            width_mm: 320,
            depth_mm: 235,
            max_height_mm: 130,
            seed: 4,
        },
    )
    .unwrap();
    let mut scene = Compiled {
        dressing: Dressing::default(),
        ids: vec![],
        envelopes: vec![],
    };
    for p in stack.books.into_iter().flat_map(|b| b.parts) {
        let part = scene.dressing.parts.len();
        scene.ids.push(p.id);
        scene.dressing.parts.push(Part {
            mesh: p.mesh,
            matter: p.matter,
        });
        scene.dressing.stands.push(Stand {
            part,
            spots: vec![Spot {
                p: Vec3::ZERO,
                turn: 0.,
                scale: Vec3::ONE,
                tone: 0.5,
            }],
            range: [0., 100.],
            seen: Seen::Always,
            shadow: true,
        });
    }
    scene
}

pub fn cafe() -> Compiled {
    let data: Value =
        serde_json::from_str(include_str!("../../tests/fixtures/waterfront-parcels.json")).unwrap();
    let raw = data["parcels"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["parcel_id"] == "nadir/1/front/15/16383/16384/13721/waterfront/1/2/1")
        .unwrap();
    let brief = RichBrief {
        layout: LayoutBrief {
            program: Program::Cafe,
            min_groups: 4,
            min_aisle_mm: 1400,
            preferred_lane_start_mm: None,
        },
        min_storage: 2,
        min_lights: 2,
        min_knee_clear_mm: 640,
    };
    let (room, door) =
        generate_with_entrance(raw, brief, FinishStyle::WarmTimber, 9, B, 128).unwrap();
    let src = door
        .geometry()
        .snapshot_compiled(&room.compiled, [std::f64::consts::FRAC_PI_2; 2])
        .unwrap();
    assert!(src.glb(128).unwrap() == room.open_glb);
    src
}

pub fn compose(src: &Arc<Compiled>, stack: &Arc<Compiled>) -> Arrangement {
    let slot = choices(src.clone(), vec![[0; 3], [24000, 0, 0]]).unwrap();
    let mut pair = Bouture::compose(&[("a", &slot), ("b", &slot)]).unwrap();
    pair.require(&[("a", 0), ("b", 0)], |v| v[0] < v[1])
        .unwrap();
    let reading = choices(stack.clone(), vec![[-12000, 0, 0]]).unwrap();
    // Insert another source first: the cafe's local wood slots must still be stable.
    let mixed = Bouture::compose(&[("cafes", &pair), ("books", &reading)]).unwrap();
    arrange("quai", &mixed, site(), &[], 9, B).unwrap()
}
