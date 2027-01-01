#[path = "bouture/glb.rs"]
mod glb;
#[path = "../examples/bouture/scene.rs"]
mod scene;
use glam::Vec3;
use glb::Glb;
use scene::{B, books, site};
use std::sync::Arc;
use this_3d_generation::{
    Budget,
    choice::{Refusal, bouture::Bouture},
};
use this_3d_places::bouture::{arrange, choices};

#[test]
fn nested_real_cafes_and_books_keep_every_native_part_and_owner() {
    let src = Arc::new(scene::cafe());
    let stack = Arc::new(books());
    let plan = scene::compose(&src, &stack);
    let out = &plan.scene;
    let d = &out.dressing;
    assert_eq!(plan.instances.len(), 3);
    assert_eq!(plan.witness.values, [0, 0, 1]);
    let first = stack.dressing.parts.len();
    assert_eq!(d.parts.len(), first + src.dressing.parts.len());
    for (p, q) in d
        .parts
        .iter()
        .zip(stack.dressing.parts.iter().chain(&src.dressing.parts))
    {
        assert!(p.mesh == q.mesh);
        assert_eq!(p.matter, q.matter);
    }
    let (mut stand, mut env, mut lamp, mut beam) = (0, 0, 0, 0);
    for (inst, (path, source, base, x)) in plan.instances.iter().zip([
        ("quai.books", &stack, 0, -12000),
        ("quai.cafes.a", &src, first, 0),
        ("quai.cafes.b", &src, first, 24000),
    ]) {
        assert_eq!(inst.path, path);
        assert!(Arc::ptr_eq(&inst.source, source));
        assert_eq!(inst.offset_mm, [x, 0, 0]);
        let delta = Vec3::X * (x as f32 / 1000.0);
        for (s, id) in source.dressing.stands.iter().zip(&source.ids) {
            let placed = &d.stands[stand];
            assert_eq!(out.ids[stand], format!("{path}/{id}"));
            assert_eq!(placed.part, base + s.part);
            assert_eq!(
                (placed.seen, placed.range, placed.shadow),
                (s.seen, s.range, s.shadow)
            );
            let mut expected = s.spots.clone();
            for spot in &mut expected {
                spot.p += delta;
            }
            assert_eq!(placed.spots, expected);
            stand += 1;
        }
        for (id, b) in &source.envelopes {
            let (owner, placed) = &out.envelopes[env];
            assert_eq!(owner, &format!("{path}/{id}"));
            assert_eq!(placed.dimensions(), b.dimensions());
            assert_eq!(placed.min(), [b.min()[0] + x, b.min()[1], b.min()[2]]);
            env += 1;
        }
        for mut l in source.dressing.lamps.iter().copied() {
            l.place += delta;
            l.room = l.room.map(|(a, b)| (a + delta, b + delta));
            assert_eq!(d.lamps[lamp], l);
            lamp += 1;
        }
        for mut b in source.dressing.beams.iter().copied() {
            b.place += delta;
            assert_eq!(d.beams[beam], b);
            beam += 1;
        }
    }
    assert_eq!(
        (stand, env, lamp, beam),
        (
            d.stands.len(),
            out.envelopes.len(),
            d.lamps.len(),
            d.beams.len()
        )
    );
    let full = out.glb(128).unwrap();
    let triangles = |b: &[u8]| this_3d_clusters::glb::read(b).unwrap().triangles.len();
    let a = src.glb(128).unwrap();
    let b = stack.glb(128).unwrap();
    let cafe = Glb::read(&a);
    Glb::read(&full).check(&[
        ("quai.books", &Glb::read(&b), -12.),
        ("quai.cafes.a", &cafe, 0.),
        ("quai.cafes.b", &cafe, 24.),
    ]);
    let actual = triangles(&full);
    assert_eq!(actual, 2 * triangles(&a) + triangles(&b));
    eprintln!(
        "{} parts, {} stands, {} envelopes, {} lamps, {} beams, {} triangles",
        d.parts.len(),
        stand,
        env,
        lamp,
        beam,
        actual
    );
}

#[test]
fn reservations_invalid_geometry_and_resource_limits_never_drop_an_item() {
    let stack = Arc::new(books());
    let leaf = choices(stack.clone(), vec![[0; 3], [2000, 0, 0]]).unwrap();
    let pair = Bouture::compose(&[("a", &leaf), ("b", &leaf)]).unwrap();
    let free = arrange("shelf", &pair, site(), &[], 4, B).unwrap();
    assert_ne!(free.instances[0].offset_mm, free.instances[1].offset_mm);
    let reserved = [free.instances[0].occupied];
    assert!(matches!(
        arrange("shelf", &pair, site(), &reserved, 4, B),
        Err(Refusal::Refuted)
    ));
    let single = arrange("single", &leaf, site(), &reserved, 4, B).unwrap();
    assert_eq!(single.instances[0].occupied, free.instances[1].occupied);
    let empty = Budget {
        conflicts: 0,
        decisions: 0,
        propagations: 0,
        steps: 0,
    };
    assert!(matches!(
        arrange("shelf", &pair, site(), &[], 4, empty),
        Err(Refusal::Unknown)
    ));
    for bad in [vec![], vec![[0; 3]; 2], vec![[i32::MAX; 3]]] {
        assert!(choices(stack.clone(), bad).is_err());
    }
    let mut bad = (*stack).clone();
    bad.dressing.parts[0].mesh.indices.pop();
    assert!(choices(Arc::new(bad), vec![[0; 3]]).is_err());
    let mut bad = (*stack).clone();
    bad.dressing.stands[0].spots[0].scale = Vec3::splat(1.2);
    assert!(choices(Arc::new(bad), vec![[0; 3]]).is_err());
    let mut bad = (*stack).clone();
    bad.dressing.beams.push(this_3d_places::dress::Beam {
        place: Vec3::Y,
        toward: Vec3::ZERO,
        colour: [1.; 3],
        reach: 5.,
        edge: 0.7,
        radius: 0.1,
    });
    assert!(choices(Arc::new(bad), vec![[0; 3]]).is_err());
    let mut bad = (*stack).clone();
    bad.dressing.waters.push(Default::default());
    assert!(choices(Arc::new(bad), vec![[0; 3]]).is_err());
}

#[test]
fn one_joint_choice_drives_two_full_native_chairs() {
    use this_3d_generation::choice::ChoiceModel;
    use this_3d_places::chair::{Brief, Design, parts};
    let brief = Brief {
        footprint_mm: [580, 570],
        height_mm: 1000,
        seat_width_at_least_mm: 400,
        seat_depth_at_least_mm: 380,
        seat_height_mm: [420, 480],
        support_mm: [110, 110],
        seed: 17,
    };
    let chair = Design::bouture(brief).unwrap();
    // An isolated leaf must reproduce the existing producer in full.
    let original = Design::solve(brief).unwrap();
    let single = chair.solve(brief.seed, B).unwrap();
    let native = Design::from_solution(&single, "").unwrap();
    assert_eq!(native, original);
    let source = parts(&original, brief).unwrap();
    for (a, b) in parts(&native, brief).unwrap().iter().zip(&source) {
        assert_eq!(a.name, b.name);
        assert!(a.mesh == b.mesh);
        assert_eq!(a.chart_quality, b.chart_quality);
    }
    let mut pair = Bouture::compose(&[("a", &chair), ("b", &chair)]).unwrap();
    pair.require(&[("a", 0), ("b", 0)], |v| v[0] + v[1] == 900 && v[0] < v[1])
        .unwrap();
    pair.require(&[("a", 2), ("b", 2)], |v| v[0] == v[1])
        .unwrap();
    let together = pair.solve(brief.seed, B).unwrap();
    let a = Design::from_solution(&together, "a").unwrap();
    let b = Design::from_solution(&together, "b").unwrap();
    let dims = |d: &Design| d.receipt()["dimensions_mm"].clone();
    assert_eq!(dims(&a)["seat_height"], dims(&b)["seat_height"]);
    let width = |d: &Design| dims(d)["seat_width"].as_i64().unwrap();
    assert!(width(&a) < width(&b));
    assert_eq!(width(&a) + width(&b), 900);
    let left = parts(&a, brief).unwrap();
    let right = parts(&b, brief).unwrap();
    for ps in [&left, &right] {
        assert_eq!(ps.len(), 9);
        for (p, q) in ps.iter().zip(&source) {
            assert_eq!((&p.name, p.slot), (&q.name, q.slot));
            assert_eq!(p.mesh.triangles(), q.mesh.triangles());
            assert_eq!(
                p.mesh.material_chart.as_ref().unwrap().len(),
                p.mesh.triangles()
            );
        }
    }
    assert_ne!(left[0].mesh.vertices, right[0].mesh.vertices);
    eprintln!(
        "chair widths {} + {} mm, seat height {} mm",
        width(&a),
        width(&b),
        dims(&a)["seat_height"]
    );
    // A forged singleton model with identical dimensions is still not this chair's model.
    let v = single.witness().values.clone();
    let forged = ChoiceModel::new(v.iter().map(|&x| vec![x]).collect()).unwrap();
    let other = Bouture::leaf(Arc::new(brief), forged, v).unwrap();
    assert_eq!(
        Design::from_solution(&other.solve(brief.seed, B).unwrap(), ""),
        Err(Refusal::Unverified)
    );
    pair.require(&[("a", 0), ("b", 0)], |v| v[0] >= v[1])
        .unwrap();
    assert!(matches!(pair.solve(brief.seed, B), Err(Refusal::Refuted)));
}
