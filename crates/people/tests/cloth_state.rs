#![cfg(feature = "make")]

use glam::{Vec2, Vec3};
use this_3d_people::{
    cloth_state::{Record, RenderPoint},
    cut::JERSEY,
    drape::{Cloth, Drape, Field},
};

fn fixture() -> Cloth {
    let (nx, nz) = (19, 13);
    let mut places = Vec::new();
    let mut triangles = Vec::new();
    let mut flat = Vec::new();
    let mut holds = Vec::new();
    for z in 0..nz {
        for x in 0..nx {
            let v = Vec3::new((x as f32 - 9.) * 0.01, 0.045, (z as f32 - 6.) * 0.01);
            places.push(v);
            if x == 0 || x == nx - 1 {
                holds.push(((z * nx + x) as u32, Vec3::new(v.x * 0.72, v.y, v.z), 0.));
            }
        }
    }
    for z in 0..nz - 1 {
        for x in 0..nx - 1 {
            let a = (z * nx + x) as u32;
            let b = a + 1;
            let c = a + nx as u32;
            let d = c + 1;
            for t in [[a, c, b], [b, c, d]] {
                triangles.push(t);
                flat.push(t.map(|i| Vec2::new(places[i as usize].x, places[i as usize].z)));
            }
        }
    }
    Cloth {
        places,
        stiff: vec![1.; triangles.len()],
        triangles,
        flat,
        holds,
        ..Default::default()
    }
}
fn obstacle() -> (Vec<Vec3>, Vec<[u32; 3]>) {
    let p = vec![
        Vec3::new(-0.035, -0.1, -0.08),
        Vec3::new(0.035, -0.1, -0.08),
        Vec3::new(0.035, 0.060, -0.08),
        Vec3::new(-0.035, 0.060, -0.08),
        Vec3::new(-0.035, -0.1, 0.08),
        Vec3::new(0.035, -0.1, 0.08),
        Vec3::new(0.035, 0.060, 0.08),
        Vec3::new(-0.035, 0.060, 0.08),
    ];
    let t = vec![
        [0, 3, 1],
        [1, 3, 2],
        [4, 5, 7],
        [5, 6, 7],
        [0, 1, 4],
        [1, 5, 4],
        [3, 7, 2],
        [2, 7, 6],
        [0, 4, 3],
        [3, 4, 7],
        [1, 2, 5],
        [2, 6, 5],
    ];
    (p, t)
}
fn fields() -> (Field, Field) {
    let (p, t) = obstacle();
    let low = Vec3::new(-0.3, -0.25, -0.3);
    let high = Vec3::new(0.3, 0.25, 0.3);
    (
        Field::new(&[(&p, &t)], 0.0045, 0.06, low, high),
        Field::new(&[], 0.0045, 0.06, low, high),
    )
}
fn metrics(c: &Cloth, field: &Field) -> (usize, f32, f32, f32) {
    let deep = c.places.iter().map(|p| JERSEY.thick - field.at(*p).0);
    let count = deep.clone().filter(|x| *x > 0.0001).count();
    let penetration = deep.fold(0., f32::max);
    let normals: Vec<_> = c
        .triangles
        .iter()
        .map(|t| {
            let [a, b, d] = t.map(|i| c.places[i as usize]);
            (b - a).cross(d - a).normalize_or_zero()
        })
        .collect();
    let mut angles = Vec::new();
    let mut edges = std::collections::BTreeMap::new();
    let mut stretch = 0.0f32;
    for (i, (t, f)) in c.triangles.iter().zip(&c.flat).enumerate() {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            stretch = stretch.max(
                c.places[a as usize].distance(c.places[b as usize])
                    / (f[k] - f[(k + 1) % 3]).length(),
            );
            let edge = (a.min(b), a.max(b));
            if let Some(j) = edges.remove(&edge) {
                let n: Vec3 = normals[j];
                angles.push(n.dot(normals[i]).clamp(-1., 1.).acos());
            } else {
                edges.insert(edge, i);
            }
        }
    }
    angles.sort_by(f32::total_cmp);
    (count, penetration, angles[angles.len() * 95 / 100], stretch)
}

#[test]
fn actual_jersey_contact_creates_fold_geometry_with_same_cut() {
    // All geometry is generated in this test: material is native, no historical
    // person, private model or image is consumed.
    let orig = fixture();
    let (contact, off) = fields();
    let mut baseline = orig.clone();
    for p in &mut baseline.places {
        p.x *= 0.72;
    }
    let mut free = Drape::new(orig.clone(), JERSEY);
    let mut draped = Drape::new(orig.clone(), JERSEY);
    free.run(&off, 140, 1., 0.12);
    draped.run(&contact, 140, 1., 0.12);
    assert_eq!(draped.cloth.triangles, orig.triangles);
    assert_eq!(draped.cloth.flat, orig.flat);
    assert_eq!(draped.cloth.stiff, orig.stiff);
    assert_eq!(draped.cloth.holds, orig.holds);
    let rigid = metrics(&baseline, &contact);
    let no_contact = metrics(&free.cloth, &contact);
    let contact_result = metrics(&draped.cloth, &contact);
    println!("rigid {rigid:?}; no-contact {no_contact:?}; native contact {contact_result:?}");
    assert!(rigid.0 > 100 && no_contact.0 > 100 && contact_result.0 == 0);
    assert!(
        contact_result.1 <= 0.0001
            && contact_result.2 > 0.5
            && contact_result.2 > no_contact.2
            && contact_result.3 < 1.10
    );
}

#[test]
fn format_retains_pattern_pin_memory_and_duplicate_render_uv_and_hem_rows() {
    let orig = fixture();
    let (contact, _) = fields();
    let mut active = Drape::new(orig.clone(), JERSEY);
    active.run(&contact, 30, 1., 0.12);
    active.keep(JERSEY.keeps);
    let mut render: Vec<_> = active
        .cloth
        .places
        .iter()
        .enumerate()
        .map(|(i, p)| RenderPoint {
            vertex: i as u32,
            row: 0,
            part: 0,
            flat: Vec2::new(orig.places[i].x, orig.places[i].z),
            uv: Vec2::new(p.x, p.z),
        })
        .collect();
    // Two UV ranks for one native sewn point; five physical hem render rows.
    render.push(RenderPoint {
        vertex: 0,
        row: 0,
        part: 1,
        flat: Vec2::ZERO,
        uv: Vec2::new(0.7, 0.8),
    });
    for row in 1..=5 {
        render.push(RenderPoint {
            vertex: 0,
            row,
            part: 0,
            flat: Vec2::ZERO,
            uv: Vec2::new(row as f32 * 0.1, 0.2),
        });
    }
    let record = Record {
        cloth: active.cloth.clone(),
        stuff: JERSEY,
        history: active.history(),
        pins: vec![(0, Vec3::ZERO, 8, 0.002)],
        spread: orig.places.clone(),
        part: vec![0; orig.triangles.len()],
        sleeves: false,
        free: vec![vec![0, 1]],
        lines: vec![(0, true, vec![Vec2::ZERO, Vec2::X])],
        render,
        bind: None,
    };
    let (positions, normals) = record.surface_on(&record.cloth).unwrap();
    let translation = Vec3::Y * 1.6;
    let final_positions: Vec<_> = positions.iter().map(|p| *p + translation).collect();
    let bytes = record
        .write_bound(&final_positions, &normals, translation)
        .unwrap();
    let restored = Record::read(&bytes).unwrap();
    assert_eq!(restored.cloth.flat, record.cloth.flat);
    assert_eq!(restored.cloth.triangles, record.cloth.triangles);
    assert_eq!(restored.stuff, record.stuff);
    assert_eq!(restored.history, record.history);
    let bits3 = |v: &[Vec3]| {
        v.iter()
            .flat_map(|p| p.to_array().map(f32::to_bits))
            .collect::<Vec<_>>()
    };
    assert_eq!(bits3(&restored.history.speed), bits3(&record.history.speed));
    assert_eq!(
        restored
            .history
            .hinges
            .iter()
            .map(|(_, x)| x.to_bits())
            .collect::<Vec<_>>(),
        record
            .history
            .hinges
            .iter()
            .map(|(_, x)| x.to_bits())
            .collect::<Vec<_>>()
    );

    assert_eq!(restored.pins, record.pins);
    assert_eq!(restored.render, record.render);
    let bind = restored.bind.as_ref().unwrap();
    assert_eq!(bind.positions, final_positions);
    assert_eq!(bind.normals, normals);
    assert_eq!(bind.cloth_to_export_translation, translation);
    assert_eq!(
        restored.surface_on(&restored.cloth).unwrap(),
        (positions, normals)
    );
    let mut resumed = restored.resume().unwrap();
    active.run(&contact, 4, 1., 0.12);
    resumed.run(&contact, 4, 1., 0.12);
    assert_eq!(active.cloth.places, resumed.cloth.places);
    assert_eq!(bits3(&active.cloth.places), bits3(&resumed.cloth.places));
    assert_eq!(active.history(), resumed.history());
    let mut corrupt = restored.history.clone();
    corrupt.hinges[0].0[0] += 1;
    assert!(Drape::resume(restored.cloth.clone(), restored.stuff, corrupt).is_err());
    assert!(Record::read(&bytes[..bytes.len() / 2]).is_err());
}
