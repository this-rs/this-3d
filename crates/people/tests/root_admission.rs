#![cfg(feature = "make")]

use glam::Vec3;
use std::collections::{BTreeMap, BTreeSet};
use this_3d_people::{
    attire::Attire,
    genes::Genes,
    hair::Ground,
    locks::{self, AnchoredLong, Long, RootRejection},
    model::{Model, Part},
    person::{self, Finish},
    surface::normals,
    zones,
};
fn smooth(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}
fn density(m: f32) -> f32 {
    m.max(0.95 * smooth(0.03, 0.16, m))
}
fn fine(m: f32) -> f32 {
    0.4 + 0.6 * smooth(0., 0.7, m)
}
fn key(x: &AnchoredLong) -> (u64, u32, u32) {
    (x.anchor.seed, x.anchor.part, x.anchor.ordinal)
}
// Independent literal replay of splitmix draw, not the admission function.
fn independent_draw(x: &AnchoredLong) -> f32 {
    let a = &x.anchor;
    let v = a.seed
        ^ (a.part as u64).wrapping_mul(0x9E3779B97F4A7C15)
        ^ (a.ordinal as u64).wrapping_mul(0xBF58476D1CE4E5B9)
        ^ 0x983BE29A7646CD05;
    let z = v.wrapping_add(0x9E3779B97F4A7C15);
    let z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    let z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    ((z ^ (z >> 31)) >> 40) as f32 / (1u64 << 24) as f32
}
fn should_keep(x: &AnchoredLong) -> bool {
    x.anchor.valid()
        && x.wide.is_finite()
        && x.wide > 0.
        && x.anchor.root_mask >= 0.03
        && independent_draw(x)
            < (density(x.anchor.root_mask) / density(x.anchor.scalp_mask)).min(1.)
}
fn compare(raw: &[AnchoredLong], actual: &[AnchoredLong], receipt: &locks::AdmissionReceipt) {
    let expected = raw.iter().filter(|x| should_keep(x)).collect::<Vec<_>>();
    assert_eq!(expected.len(), actual.len());
    assert_eq!(raw.len(), receipt.source_count);
    assert_eq!(actual.len(), receipt.kept_count);
    assert_eq!(raw.len(), actual.len() + receipt.rejected.len());
    let mut ids = BTreeSet::new();
    let mut changed = 0;
    for (o, n) in expected.iter().zip(actual) {
        assert_eq!(key(o), key(n));
        assert!(ids.insert(key(n)));
        assert_eq!(o.nodes, n.nodes);
        assert_eq!(o.colour, n.colour);
        assert_eq!(o.anchor, n.anchor);
        assert_eq!(o.on, n.on);
        assert!(n.anchor.locally_eligible());
        let before = fine(o.anchor.scalp_mask);
        let after = fine(o.anchor.root_mask);
        let pred = o.wide * after / before;
        assert!((n.wide - pred).abs() < 2e-10);
        if before.to_bits() != after.to_bits() {
            changed += 1;
        }
    }
    assert_eq!(changed, receipt.width_adjusted);
    let raw_map = raw.iter().map(|x| (key(x), x)).collect::<BTreeMap<_, _>>();
    for (a, why) in &receipt.rejected {
        let k = (a.seed, a.part, a.ordinal);
        assert!(ids.insert(k));
        let old = raw_map[&k];
        assert_eq!(old.anchor, *a);
        match why {
            RootRejection::OutsideMask => assert!(a.root_mask < 0.03),
            RootRejection::DensityTransition => assert!(a.root_mask >= 0.03 && !should_keep(old)),
            RootRejection::InvalidAnchor => {
                assert!(!a.valid() || !old.wide.is_finite() || old.wide <= 0.)
            }
        }
    }
    assert_eq!(ids.len(), raw.len());
}
#[test]
fn actual_public_neutral_heldout_roots() {
    let m = Model::shipped();
    let norm = normals(&m.neutral, &m.quads);
    let mut kept = vec![false; m.neutral.len()];
    for q in &m.quads {
        if matches!(q.part, Part::Face | Part::Scalp) {
            for i in q.at {
                kept[i as usize] = true;
            }
        }
    }
    let seen = vec![1.; m.neutral.len()];
    // Fixed independent input bank spanning untouched female and diagnostic pattern
    // masks; overrides deliberately not represented as biological individual aging.
    let bank = [
        (31u64, -1., 26., 0.0, 0.3),
        (19, -1., 19., 0.0, 0.7),
        (137, -1., 48., 0.25, 0.55),
        (909, -1., 62., 0.75, 0.2),
        // (A man's recedes, and leaves down behind it.)
        (909, 1., 62., 0.75, 0.2),
    ];
    let mut down_total = 0;
    let (
        mut total,
        mut outside,
        mut density_rejected,
        mut kept_total,
        mut width_count,
        mut legacy_outside,
        mut max_error,
        mut undercoverage,
    ) = (0usize, 0usize, 0usize, 0usize, 0usize, 0usize, 0f32, 0usize);
    for (seed, sex, age, gone, curl) in bank {
        let mut g = Genes::drawn(seed, sex, age, 0.3);
        g.hair.top = g.hair.top.max(0.12);
        g.hair.gone = gone;
        g.hair.curl = curl;
        // (What grows on a face and on a scalp falls together: both are asked for at once.)
        let of = [Part::Face, Part::Scalp].map(|part| {
            let mut tri = vec![];
            let mut uv = vec![];
            for q in &m.quads {
                if q.part == part {
                    for t in [[0, 1, 2], [0, 2, 3]] {
                        if q.at[t[1]] != q.at[t[2]] {
                            tri.push(t.map(|j| q.at[j]));
                            uv.push(t.map(|j| m.uv[q.uv[j] as usize]));
                        }
                    }
                }
            }
            (part, tri, uv)
        });
        let grounds = of.each_ref().map(|(part, tri, uv)| Ground {
            part: *part,
            triangles: tri,
            uv,
            places: &m.neutral,
            normals: &norm,
            neutral: &m.neutral,
            seen: &seen,
        });
        let all_raw = locks::grow_anchored(&g, &grounds, &kept);
        let all_legacy = locks::grow(&g, &grounds, &kept);
        for (((part, tri, uv), raw), legacy) in of.iter().zip(&all_raw).zip(&all_legacy) {
            let part = *part;
            assert_eq!(legacy.len(), raw.len());
            for (legacy, anchored) in legacy.iter().zip(raw) {
                assert_eq!(legacy.nodes, anchored.nodes);
                assert_eq!(legacy.colour, anchored.colour);
                assert_eq!(legacy.wide.to_bits(), anchored.wide.to_bits());
                assert_eq!(legacy.on, anchored.on);
            }
            let mut local_legacy = 0;
            let mut local_under = 0;
            let mut local_down = 0;
            for l in raw {
                let a = &l.anchor;
                assert!(a.valid());
                assert_eq!(a.vertices, tri[a.triangle as usize]);
                assert_eq!(a.part, part as u32);
                let [x, y, z] = a.vertices.map(|i| m.neutral[i as usize]);
                let [u, v, w] = uv[a.triangle as usize];
                let [r, s, t] = a.bary;
                let q = (x * r + y * s + z * t) * 100.;
                let p = (u * r + v * s + w * t) * zones::SIDE;
                // A root whose hair receded and that makes but down is where it always was: its mask is that of the head before.
                let receded = zones::root_scalp(part, p, q, g.recedes());
                let before = zones::root_scalp(part, p, q, 0.0);
                let down = (receded - a.root_mask).abs() >= 4e-5;
                let (local, gone) = if down {
                    local_down += 1;
                    assert!(g.recedes() > 0.1 && l.wide < 0.000_05, "{}", l.wide);
                    (before, 0.0)
                } else {
                    (receded, g.recedes())
                };
                assert!((local - a.root_mask).abs() < 4e-5);
                if zones::place(part, p, q, gone).scalp < 0.03 {
                    local_legacy += 1;
                }
                if density(local) > density(a.scalp_mask) + 1e-6 {
                    local_under += 1;
                }
                let surface = (x * r + y * s + z * t) - Vec3::from_array(a.normal) * 0.0004;
                let err = surface.distance(l.nodes[0]);
                max_error = max_error.max(err);
                assert!(err < 2e-6);
            }
            let mut filtered = raw.clone();
            let receipt = locks::admit_long(&mut filtered);
            compare(raw, &filtered, &receipt);
            let once = filtered.clone();
            let again = locks::admit_long(&mut filtered);
            assert_eq!(again.width_adjusted, 0);
            assert!(again.rejected.is_empty());
            assert_eq!(once.len(), filtered.len());
            assert!(once.iter().zip(&filtered).all(|(a, b)| a.nodes == b.nodes
                && a.wide.to_bits() == b.wide.to_bits()
                && a.anchor == b.anchor));
            if let Some(first) = raw.first() {
                let mut adverse = vec![first.clone(), first.clone(), first.clone()];
                adverse[0].anchor.root_mask = f32::NAN;
                adverse[1].anchor.bary = [0.6, 0.6, 0.6];
                adverse[2].anchor.part = u32::MAX;
                let refusal = locks::admit_long(&mut adverse);
                assert!(adverse.is_empty());
                assert_eq!(refusal.rejected.len(), 3);
                assert!(
                    refusal
                        .rejected
                        .iter()
                        .all(|(_, why)| *why == RootRejection::InvalidAnchor)
                );
            }

            let dropped = receipt
                .rejected
                .iter()
                .filter(|(_, r)| *r == RootRejection::OutsideMask)
                .count();
            let dens = receipt
                .rejected
                .iter()
                .filter(|(_, r)| *r == RootRejection::DensityTransition)
                .count();
            assert!(
                receipt
                    .rejected
                    .iter()
                    .all(|(_, why)| *why != RootRejection::InvalidAnchor)
            );
            total += raw.len();
            down_total += local_down;
            outside += dropped;
            density_rejected += dens;
            kept_total += filtered.len();
            width_count += receipt.width_adjusted;
            legacy_outside += local_legacy;
            undercoverage += local_under;
            println!(
                "seed {seed} sex {sex} age {age} mask {gone} {part:?}: source {} admitted {} outside {} density {} width_changed {} legacy_outside {} local_above_proposal {} down where hair was {local_down}",
                raw.len(),
                filtered.len(),
                dropped,
                dens,
                receipt.width_adjusted,
                local_legacy,
                local_under
            );
        }
    }
    assert!(
        total > 20_000
            && outside > 0
            && density_rejected > 0
            && width_count > 0
            && legacy_outside > 0
            && undercoverage > 0
            && down_total > 100
    );
    println!(
        "public neutral heldout total {total}, admitted {kept_total}, outside {outside}, density {density_rejected}, width {width_count}, legacy outside {legacy_outside}, undercoverage proposals {undercoverage}, max bary offset error {}mm",
        max_error * 1000.
    );
}
fn assert_same_mesh(a: &person::Mesh, b: &person::Mesh) {
    assert_eq!(a.places, b.places);
    assert_eq!(a.normals, b.normals);
    assert_eq!(a.uv, b.uv);
    assert_eq!(a.indices, b.indices);
    assert_eq!(a.colours, b.colours);
    assert_eq!(a.kinds, b.kinds);
    assert_eq!(a.follows, b.follows);
    assert_eq!(a.shapes.len(), b.shapes.len());
    for (x, y) in a.shapes.iter().zip(&b.shapes) {
        assert_eq!(x.at, y.at);
        assert_eq!(x.places, y.places);
        assert_eq!(x.normals, y.normals)
    }
}
#[test]
fn full_people_opt_in_same_person() {
    let seed = 31;
    let g = Genes::drawn(seed, -1., 26., 0.3)
        .settled(Model::shipped(), &[])
        .unwrap();
    let wear = Attire::drawn(seed);
    let f = Finish {
        side: 128,
        rounds: 0,
        hair: 0.1,
        close: false,
        body: false,
    };
    let raw_owner = person::make_with_root_anchors(&g, &wear, f);
    let admitted_owner = person::make_with_root_admission(&g, &wear, f);
    assert!(raw_owner.hair_admission().is_none());
    let raw = raw_owner.person();
    let admitted = admitted_owner.person();
    let receipt = admitted_owner.hair_admission().unwrap();
    assert_eq!(raw.genes, admitted.genes);
    assert_eq!(raw.names, admitted.names);
    assert_eq!(raw.joints, admitted.joints);
    assert_same_mesh(&raw.mouth, &admitted.mouth);
    for i in 0..2 {
        let (a, am, as_) = &raw.skins[i];
        let (b, bm, bs) = &admitted.skins[i];
        assert_same_mesh(a, b);
        assert_eq!(am.colour, bm.colour);
        assert_eq!(am.normal, bm.normal);
        assert_eq!(am.sheet, bm.sheet);
        assert_eq!(am.flesh, bm.flesh);
        assert_eq!(as_.len(), bs.len());
        for (x, y) in as_.iter().zip(bs) {
            assert_eq!(x.root, y.root);
            assert_eq!(x.normal, y.normal);
            assert_eq!(x.towards, y.towards);
            assert_eq!(x.length, y.length);
            assert_eq!(x.wide, y.wide);
            assert_eq!(x.colour, y.colour);
            assert_eq!(x.kind, y.kind);
            assert_eq!(x.on, y.on)
        }
        compare(
            &raw_owner.source_guides(i).unwrap(),
            &admitted_owner.source_guides(i).unwrap(),
            &receipt[i],
        );
        println!(
            "actual low-resolution People seed31 part {i} source guides {} kept {} rejected {} widths adjusted {}; other mesh/map/strands exact",
            raw.locks[i].len(),
            admitted.locks[i].len(),
            receipt[i].rejected.len(),
            receipt[i].width_adjusted
        );
    }
    assert!(receipt.iter().map(|r| r.rejected.len()).sum::<usize>() > 0);
    // Real native Lead GLB: inspect exact packed IDs and masks, never infer from pixels.
    let bytes = this_3d_people::glb::write_with_root_anchors(
        &admitted_owner,
        &[],
        this_3d_people::glb::Form::Lead,
    )
    .unwrap();
    assert_eq!(&bytes[..4], b"glTF");
    let u32at = |k: usize| u32::from_le_bytes(bytes[k..k + 4].try_into().unwrap()) as usize;
    let json_len = u32at(12);
    let doc: serde_json::Value = serde_json::from_slice(&bytes[20..20 + json_len]).unwrap();
    let bin_start = 20 + json_len + 8;
    let bin = &bytes[bin_start..];
    let view = |key: usize| {
        let a = &doc["accessors"][key];
        let v = &doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let offset = v["byteOffset"].as_u64().unwrap_or(0) as usize
            + a["byteOffset"].as_u64().unwrap_or(0) as usize;
        let count = a["count"].as_u64().unwrap() as usize;
        &bin[offset..offset + count * 4]
    };
    let hair = doc["meshes"]
        .as_array()
        .unwrap()
        .iter()
        .find_map(|m| m["extras"]["this"]["meches"].as_array())
        .unwrap();
    let root = hair
        .iter()
        .find(|h| h["noeuds"].as_u64().unwrap() >= 20)
        .unwrap()["rootAnchors"]
        .clone();
    assert_eq!(root["version"], 2);
    assert_eq!(root["rootMaskProfile"], "continuous-74-88-v1");
    assert_eq!(root["physicalAttachmentQualified"], false);
    assert_eq!(root["localMaskRejectedCount"], 0);
    let count = root["count"].as_u64().unwrap() as usize;
    let ids = view(root["ids"].as_u64().unwrap() as usize);
    let fields = view(root["fields"].as_u64().unwrap() as usize);
    assert_eq!(ids.len(), 32 * count);
    assert_eq!(fields.len(), 32 * count);
    let admitted_guides = [
        admitted_owner.source_guides(0).unwrap(),
        admitted_owner.source_guides(1).unwrap(),
    ];
    let expected = admitted_guides
        .iter()
        .flatten()
        .map(|x| (key(x), x))
        .collect::<BTreeMap<_, _>>();
    assert_eq!(count, expected.len());
    let mut observed = BTreeSet::new();
    for (id, field) in ids
        .as_chunks::<32>()
        .0
        .iter()
        .zip(fields.as_chunks::<32>().0.iter())
    {
        let at = |j: usize| u32::from_le_bytes(id[4 * j..4 * j + 4].try_into().unwrap());
        let ft = |j: usize| f32::from_le_bytes(field[4 * j..4 * j + 4].try_into().unwrap());
        let k = ((at(6) as u64) << 32 | at(5) as u64, at(0), at(7));
        assert!(observed.insert(k));
        let a = &expected[&k].anchor;
        assert_eq!(a.triangle, at(1));
        assert_eq!(a.vertices, [at(2), at(3), at(4)]);
        assert_eq!(a.bary, [ft(0), ft(1), ft(2)]);
        assert_eq!(a.normal, [ft(3), ft(4), ft(5)]);
        assert_eq!(a.scalp_mask, ft(6));
        assert_eq!(a.root_mask, ft(7));
        assert!(ft(7) >= 0.03);
    }
    let pts = doc["extras"]["this"]["longHairAdmission"]["parts"]
        .as_array()
        .unwrap();
    for (p, r) in pts.iter().zip(receipt) {
        assert_eq!(p["sourceCount"], r.source_count);
        assert_eq!(p["keptCount"], r.kept_count);
        assert_eq!(p["rejectedCount"], r.rejected.len());
    }
    println!(
        "actual Lead GLB {} bytes; {} exact packed RootAnchors, no invalid/outside mask, source count and rejections disclosed",
        bytes.len(),
        count
    );
}

// External crate: these old source literals must remain constructible without sidecars.
fn literal_person(p: person::Person) -> person::Person {
    person::Person {
        genes: p.genes,
        names: p.names,
        skins: p.skins,
        locks: p.locks.map(|part| {
            part.into_iter()
                .map(|l| Long {
                    nodes: l.nodes,
                    colour: l.colour,
                    wide: l.wide,
                    on: l.on,
                })
                .collect()
        }),
        mouth: p.mouth,
        eyes: p.eyes,
        joints: p.joints,
        body: p.body,
        became: p.became,
    }
}
#[test]
fn legacy_literal_and_export_path() {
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
        body: false,
    };
    let started = std::time::Instant::now();
    let legacy = person::make(&g, &wear, finish);
    let legacy_time = started.elapsed();
    let legacy = literal_person(legacy);
    let started = std::time::Instant::now();
    let owned = person::make_with_root_anchors(&g, &wear, finish);
    let provenance_time = started.elapsed();
    let count = owned.root_anchors().iter().map(Vec::len).sum::<usize>();
    assert!(count > 0);
    assert_eq!(legacy.locks.iter().map(Vec::len).sum::<usize>(), count);
    println!(
        "same-input diagnostic; legacy {:?}, provenance {:?}; retained records {}, record payload {} bytes (not allocator overhead)",
        legacy_time,
        provenance_time,
        count,
        count * std::mem::size_of::<this_3d_people::hair_anchor::RootAnchor>()
    );
    use this_3d_people::glb::{self, Form};
    for form in [Form::Portrait, Form::Lead, Form::Scene] {
        let a = glb::write_as(&legacy, &[], form).unwrap();
        let b = glb::write_as(owned.person(), &[], form).unwrap();
        assert_eq!(a, b);
        let len = u32::from_le_bytes(a[12..16].try_into().unwrap()) as usize;
        let json = std::str::from_utf8(&a[20..20 + len]).unwrap();
        assert!(!json.contains("rootAnchors") && !json.contains("longHairAdmission"));
    }
}

#[test]
fn empty_long_hair_sidecar_keeps_legacy_export() {
    let seed = 31;
    let mut g = Genes::drawn(seed, -1., 26., 0.3)
        .settled(Model::shipped(), &[])
        .unwrap();
    // Below native LONG threshold, so this is not a fabricated empty Vec.
    g.hair.top = 0.005;
    let wear = Attire::drawn(seed);
    let finish = Finish {
        side: 128,
        rounds: 0,
        hair: 0.1,
        close: false,
        body: false,
    };
    let owner = person::make_with_root_anchors(&g, &wear, finish);
    assert!(owner.person().locks.iter().all(Vec::is_empty));
    assert!(owner.root_anchors().iter().all(Vec::is_empty));
    assert!(owner.hair_admission().is_none());
    assert!(owner.source_guides(2).is_none());
    use this_3d_people::glb::{self, Form};
    let legacy = glb::write_as(owner.person(), &[], Form::Lead).unwrap();
    let opt_in = glb::write_with_root_anchors(&owner, &[], Form::Lead).unwrap();
    assert_eq!(legacy, opt_in);
}

#[test]
fn native_capped_root_order_matches_the_packed_guide_colour() {
    // Native producer must supply more than the Lead cap, not synthetic clones.
    let seed = 31;
    let g = Genes::drawn(seed, -1., 26., 0.3)
        .settled(Model::shipped(), &[])
        .unwrap();
    let owner = person::make_with_root_anchors(
        &g,
        &Attire::drawn(seed),
        Finish {
            side: 128,
            rounds: 0,
            hair: 1.0,
            close: false,
            body: false,
        },
    );
    let own = this_3d_people::fibre::Grown::of(&owner.person().genes);
    let guides = owner.person().locks.iter().flatten().collect::<Vec<_>>();
    let anchors = owner.root_anchors().iter().flatten().collect::<Vec<_>>();
    assert_eq!(guides.len(), anchors.len());
    let bytes =
        this_3d_people::glb::write_with_root_anchors(&owner, &[], this_3d_people::glb::Form::Lead)
            .unwrap();
    let n = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    let doc: serde_json::Value = serde_json::from_slice(&bytes[20..20 + n]).unwrap();
    let bin = &bytes[20 + n + 8..];
    let view = |key: &serde_json::Value| {
        let a = &doc["accessors"][key.as_u64().unwrap() as usize];
        let v = &doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let offset = v["byteOffset"].as_u64().unwrap_or(0) as usize
            + a["byteOffset"].as_u64().unwrap_or(0) as usize;
        let size = a["count"].as_u64().unwrap() as usize * 4;
        &bin[offset..offset + size]
    };
    let hair = doc["meshes"]
        .as_array()
        .unwrap()
        .iter()
        .find_map(|m| m["extras"]["this"]["meches"].as_array())
        .unwrap()
        .iter()
        .find(|h| h["noeuds"].as_u64().unwrap() >= 20)
        .unwrap();
    // (Hair that curls has more points, and fewer of them are told.)
    let most = (540_000 / hair["noeuds"].as_u64().unwrap() as usize).min(24_000);
    assert!(guides.len() > most);
    let root = &hair["rootAnchors"];
    assert_eq!(root["count"], most);
    assert_eq!(root["physicalAttachmentQualified"], false);
    let ids = view(&root["ids"]);
    let colours = view(&hair["teintes"]);
    assert_eq!(ids.len(), most * 32);
    assert_eq!(colours.len(), most * 4);
    // Independent consumer replay of the original deterministic partial shuffle.
    let mut permutation = (0..guides.len()).collect::<Vec<_>>();
    let mut dice = this_3d_people::genes::Dice(g.seed ^ 0x5714);
    for i in 0..most {
        let j = i + (dice.one() * (guides.len() - i) as f32) as usize;
        permutation.swap(i, j.min(guides.len() - 1));
    }
    for (i, &source) in permutation.iter().take(most).enumerate() {
        let id = &ids[i * 32..(i + 1) * 32];
        let at = |j: usize| u32::from_le_bytes(id[4 * j..4 * j + 4].try_into().unwrap());
        let anchor = anchors[source];
        assert_eq!(at(0), anchor.part);
        assert_eq!(at(1), anchor.triangle);
        assert_eq!(at(7), anchor.ordinal);
        assert_eq!((at(6) as u64) << 32 | at(5) as u64, anchor.seed);
        let guide = guides[source];
        // (Of one colour each: that of its middle.)
        let colour = guide.at(&own, 0.4).colour;
        let expected = [
            colour.x.sqrt(),
            colour.y.sqrt(),
            colour.z.sqrt(),
            guide.wide / 0.0003,
        ]
        .map(|x| (x.clamp(0.0, 1.0) * 255.0).round() as u8);
        assert_eq!(&colours[i * 4..(i + 1) * 4], &expected);
    }
}
