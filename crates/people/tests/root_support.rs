#![cfg(feature = "make")]

use glam::Vec3;
use this_3d_people::{
    attire::Attire,
    genes::Genes,
    model::Model,
    person::{self, Finish},
    source_support::{RenderSlot, SkinPart, SupportRefusal},
};

#[test]
fn original_support_recovers_raw_and_admitted_roots_after_a_body_cut() {
    let seed = 31;
    let g = Genes::drawn(seed, -1., 26., 0.3)
        .settled(Model::shipped(), &[])
        .unwrap();
    let wear = Attire::drawn(seed);
    let finish = Finish {
        side: 128,
        rounds: 0,
        hair: 0.1,
        close: false,
        body: true,
    };
    let make =
        |admit| person::make_with_root_anchors_and_support(&g, &wear, finish, admit).unwrap();
    let (raw, a) = make(false);
    let (admitted, b) = make(true);
    assert_eq!(a.source_digest(), b.source_digest());
    assert!(raw.hair_admission().is_none());
    let receipt = admitted.hair_admission().unwrap();
    assert!(receipt.iter().any(|r| !r.rejected.is_empty()));
    for (i, r) in receipt.iter().enumerate() {
        assert_eq!(r.source_count, raw.root_anchors()[i].len());
        assert_eq!(r.kept_count, admitted.root_anchors()[i].len());
        assert_eq!(r.source_count, r.kept_count + r.rejected.len());
    }
    for (owner, atlas) in [(&raw, &a), (&admitted, &b)] {
        let p = owner.person();
        let summary = atlas.summary(p).unwrap();
        assert!(summary.body_cut_slots > 0);
        let mut count = 0;
        for (i, part) in [SkinPart::Face, SkinPart::Scalp].into_iter().enumerate() {
            let roots = &owner.root_anchors()[i];
            assert_eq!(roots.len(), p.locks[i].len());
            for (root, guide) in roots.iter().zip(&p.locks[i]) {
                let rank = guide.on;
                let slot = &atlas.slots(part)[rank as usize];
                assert_eq!(root.triangle, rank);
                assert_eq!(root.vertices, slot.source_vertices());
                let [a, b, c] = atlas.original_triangle(part, rank).unwrap();
                let [_, u, w] = root.bary;
                let place = a + (b - a) * u + (c - a) * w;
                // The native producer embeds the first node 0.4 mm into the skin.
                assert_eq!(
                    guide.nodes[0],
                    place - Vec3::from_array(root.normal) * 0.0004
                );
                match slot.render_slot() {
                    RenderSlot::BodyCut => assert_eq!(
                        atlas.legacy_glb_rank(part, rank),
                        Err(SupportRefusal::BodySupportPending)
                    ),
                    RenderSlot::Visible { active_rank } => {
                        assert_eq!(atlas.visible_render_rank(part, rank), Ok(active_rank));
                        assert_eq!(atlas.legacy_glb_rank(part, rank), Ok(rank));
                    }
                    RenderSlot::Invalid => panic!("invalid guide slot"),
                }
                count += 1;
            }
        }
        assert!(count > 0);
        println!(
            "{count} reconstructed roots and {} masked slots",
            summary.body_cut_slots
        );
    }
    assert_eq!(
        a.verify_identity(admitted.person()),
        Err(SupportRefusal::Identity)
    );
    let mut mutant = admitted.into_person();
    mutant.locks.iter_mut().flatten().next().unwrap().on = u32::MAX;
    assert_eq!(b.verify_identity(&mutant), Err(SupportRefusal::Identity));
}
