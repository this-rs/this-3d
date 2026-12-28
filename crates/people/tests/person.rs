//! A person made small, and looked at by its numbers.
use glam::Vec3;
use this_3d_people::{
    fit::{Wish, trait_of},
    genes::Genes,
    glb,
    model::Model,
    mouth::Matter,
    person::{Finish, Mesh, Person, make},
    speech,
};

const SMALL: Finish = Finish {
    side: 256,
    rounds: 1,
    hair: 0.05,
    close: true,
    body: false,
};

fn someone(seed: u64, sex: f32) -> Person {
    make(
        &Genes::drawn(seed, sex, 35.0, 0.3)
            .settled(Model::shipped(), &[])
            .unwrap(),
        &this_3d_people::attire::Attire::drawn(seed),
        SMALL,
    )
}
/// A mesh with these expressions done.
fn posed(p: &Person, m: &Mesh, what: &[(&str, f32)]) -> Vec<Vec3> {
    let mut v = m.places.clone();
    for (name, w) in what {
        let s = &m.shapes[p.names.iter().position(|n| n == name).unwrap()];
        for (i, d) in s.at.iter().zip(&s.places) {
            v[*i as usize] += *d * *w;
        }
    }
    v
}

#[test]
fn lids_close_on_the_ball_and_never_go_through_it() {
    for seed in [1, 2, 3] {
        let p = someone(seed, 1.0);
        let face = &p.skins[0].0;
        for what in [
            &[][..],
            &[("eyeBlink_L", 1.0), ("eyeBlink_R", 1.0)][..],
            &[("eyeWide_L", 1.0), ("eyeWide_R", 1.0)][..],
        ] {
            let v = posed(&p, face, what);
            for (c, _) in &p.eyes {
                let deep = v
                    .iter()
                    .filter(|q| (**q - *c).truncate().length() < 0.014 && q.z > c.z)
                    .map(|q| this_3d_people::eyes::inside(*c, *q))
                    .fold(f32::MIN, f32::max);
                assert!(
                    deep < 0.000_1,
                    "seed {seed}, {what:?}: skin {deep} m inside an eye"
                );
            }
        }
        // Closed, no ray from in front reaches the ball between the lids.
        let v = posed(&p, face, &[("eyeBlink_L", 1.0), ("eyeBlink_R", 1.0)]);
        let tree = this_3d_people::rays::Tree::new(
            face.indices
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| [t[0], t[1], t[2]].map(|i| v[i as usize]))
                .collect(),
        );
        for (c, _) in &p.eyes {
            let open = (0..400)
                .filter(|k| {
                    let q = Vec3::new(
                        c.x + (k % 20) as f32 * 0.000_7 - 0.006_7,
                        c.y + (k / 20) as f32 * 0.000_6 - 0.006,
                        c.z + 0.05,
                    );
                    tree.hit(q, Vec3::NEG_Z, 0.045).is_none()
                })
                .count();
            assert!(
                open <= 2,
                "seed {seed}: {open} rays of 400 see an eye that is shut"
            );
        }
    }
}

#[test]
fn a_mouth_is_shut_at_rest_and_opens_on_its_teeth() {
    let p = someone(5, -1.0);
    let teeth: Vec<usize> = (0..p.mouth.places.len())
        .filter(|i| p.mouth.kinds[*i] == Matter::Tooth as u8)
        .collect();
    assert!(teeth.len() > 5000);
    let seen = |what: &[(&str, f32)]| {
        let (face, mouth) = (posed(&p, &p.skins[0].0, what), posed(&p, &p.mouth, what));
        let tree = this_3d_people::rays::Tree::new(
            p.skins[0]
                .0
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| [t[0], t[1], t[2]].map(|i| face[i as usize]))
                .collect(),
        );
        teeth
            .iter()
            .filter(|i| {
                tree.hit(mouth[**i] + Vec3::Z * 0.000_1, Vec3::Z, 0.3)
                    .is_none()
            })
            .count() as f32
            / teeth.len() as f32
    };
    let (shut, smile) = (
        seen(&[]),
        seen(&[
            ("mouthSmile_L", 0.9),
            ("mouthSmile_R", 0.9),
            ("mouthUpperUp_L", 0.5),
            ("mouthUpperUp_R", 0.5),
        ]),
    );
    assert!(
        shut < 0.01 && smile > 0.015,
        "{shut} of the teeth show at rest, {smile} in a smile"
    );
}

#[test]
fn whatever_it_says_a_tongue_stays_behind_the_teeth() {
    use speech::Sound::*;
    let p = someone(9, 1.0);
    let tongue: Vec<usize> = (0..p.mouth.places.len())
        .filter(|i| p.mouth.kinds[*i] == Matter::Tongue as u8)
        .collect();
    // (The front teeth: the furthest out.)
    let front = |v: &[Vec3]| {
        (0..v.len())
            .filter(|i| p.mouth.kinds[*i] == Matter::Tooth as u8 && v[*i].y < v[tongue[0]].y + 0.03)
            .map(|i| v[i].z)
            .fold(f32::MIN, f32::max)
    };
    for s in [
        Shut, Bite, Tip, Hiss, Hush, Back, Open, Half, Wide, Round, Pout, Thin, Nasal, Between,
    ] {
        let (lips, of_tongue, _, _) = s.shape();
        let jaw = lips.iter().find(|x| x.0 == "jawOpen").map_or(0.0, |x| x.1);
        let mut what: Vec<(&str, f32)> = lips.to_vec();
        what.extend(
            of_tongue
                .iter()
                .map(|(n, w)| (*n, w * this_3d_people::tongue::reach(n, jaw))),
        );
        let v = posed(&p, &p.mouth, &what);
        let (tip, teeth) = (
            tongue.iter().map(|i| v[*i].z).fold(f32::MIN, f32::max),
            front(&v),
        );
        assert!(
            if s == Between {
                tip > teeth - 0.004
            } else {
                tip < teeth
            },
            "{s:?}: the tip of the tongue at {tip}, the teeth at {teeth}"
        );
    }
}

#[test]
fn the_same_genes_make_the_same_file_and_others_another() {
    let file = |seed| {
        let p = someone(seed, 1.0);
        glb::write(
            &p,
            &[(
                "say",
                speech::speak("Bonjour.", speech::Reads::French, &p.names, &[], 1),
            )],
        )
        .unwrap()
    };
    let (a, b, c) = (file(7), file(7), file(8));
    assert!(
        a == b,
        "{} {} {:?}",
        a.len(),
        b.len(),
        a.iter().zip(&b).position(|(x, y)| x != y)
    );
    assert!(a != c);
    let n = u32::from_le_bytes([a[12], a[13], a[14], a[15]]) as usize;
    let doc: serde_json::Value = serde_json::from_slice(&a[20..20 + n]).unwrap();
    assert_eq!(
        doc["meshes"][0]["extras"]["targetNames"]
            .as_array()
            .unwrap()
            .len(),
        60
    );
    assert_eq!(
        doc["animations"][0]["channels"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| c["target"]["path"] == "weights")
            .count(),
        1
    );
    assert_eq!(doc["skins"][0]["joints"].as_array().unwrap().len(), 3);
    // Every target of the skin has a normal and a place, on as many vertices as the skin.
    let many = &doc["accessors"][doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"]
        .as_u64()
        .unwrap() as usize]["count"];
    for t in doc["meshes"][0]["primitives"][0]["targets"]
        .as_array()
        .unwrap()
    {
        for k in ["POSITION", "NORMAL"] {
            assert_eq!(
                &doc["accessors"][t[k].as_u64().unwrap() as usize]["count"],
                many
            );
        }
    }
}

#[test]
fn a_child_takes_after_both() {
    let m = Model::shipped();
    let wide = Genes::drawn(1, 1.0, 40.0, 0.1)
        .settled(m, &[Wish::of(m, "nose width", 1.6, 2.4).unwrap()])
        .unwrap();
    let thin = Genes::drawn(2, -1.0, 40.0, 0.1)
        .settled(m, &[Wish::of(m, "nose width", -2.4, -1.6).unwrap()])
        .unwrap();
    let t = trait_of("nose width").unwrap();
    let mean = (0..60)
        .map(|k| {
            t.measure(
                m,
                &Genes::born_of(&wide, &thin, k, if k % 2 == 0 { 1.0 } else { -1.0 }, 20.0).shape,
            )
        })
        .sum::<f32>()
        / 60.0;
    let (a, b) = (t.measure(m, &wide.shape), t.measure(m, &thin.shape));
    assert!(
        mean < a - 0.2 * (a - b) && mean > b + 0.2 * (a - b),
        "{b} {mean} {a}"
    );
}

#[test]
fn long_hair_stays_out_of_the_head() {
    let p = someone(4, -1.0);
    let all: Vec<_> = p.locks.iter().flatten().collect();
    assert!(all.len() > 500);
    // From each point of a hair, down to the skin below it: the skin faces it.
    let (v, n) = p.skins.iter().fold(
        (Vec::<Vec3>::new(), Vec::<Vec3>::new()),
        |(mut v, mut n), s| {
            v.extend(&s.0.places);
            n.extend(&s.0.normals);
            (v, n)
        },
    );
    let bad = all
        .iter()
        .step_by(all.len() / 120)
        .flat_map(|l| l.nodes[1..].iter())
        .filter(|q| {
            let i = (0..v.len())
                .min_by(|a, b| {
                    v[*a]
                        .distance_squared(**q)
                        .total_cmp(&v[*b].distance_squared(**q))
                })
                .unwrap();
            let d: Vec3 = **q - v[i];
            d.length() < 0.02 && d.dot(n[i]) < -0.001
        })
        .count();
    assert!(bad < 12, "{bad} points of hair under the skin");
}

/// What a reader that knows nothing of `extras.this` is given: each part has its colour where glTF looks for it, every hair is also a line, and an eye has its white.
#[test]
fn any_reader_sees_coloured_hair_and_eyes_with_their_whites() {
    let p = someone(4, -1.0);
    let file = glb::write(&p, &[]).unwrap();
    let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
    let doc: serde_json::Value = serde_json::from_slice(&file[20..20 + long]).unwrap();
    let bin = &file[28 + long..];
    let colours = |i: &serde_json::Value| -> Vec<Vec3> {
        let a = &doc["accessors"][i.as_u64().unwrap() as usize];
        assert_eq!(
            (
                a["componentType"].as_u64(),
                a["type"].as_str(),
                a["normalized"].as_bool()
            ),
            (Some(5123), Some("VEC4"), Some(true)),
            "a colour as glTF takes it"
        );
        let from = doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize]["byteOffset"]
            .as_u64()
            .unwrap() as usize;
        let of = |k: usize| {
            f32::from(u16::from_le_bytes(
                bin[from + 2 * k..from + 2 * k + 2].try_into().unwrap(),
            )) / 65535.0
        };
        (0..a["count"].as_u64().unwrap() as usize)
            .map(|k| Vec3::new(of(4 * k), of(4 * k + 1), of(4 * k + 2)))
            .collect()
    };
    let lightness = |c: &Vec3| c.dot(Vec3::new(0.2126, 0.7152, 0.0722));
    let head = doc["meshes"][0]["primitives"].as_array().unwrap();
    let hairs: Vec<_> = head
        .iter()
        .filter(|q| q["mode"].as_u64().is_some_and(|m| m < 2))
        .collect();
    assert!(
        hairs.iter().filter(|q| q["mode"] == 1).count() >= 2,
        "hairs drawn as lines: short and long"
    );
    for q in &hairs {
        assert!(!colours(&q["attributes"]["COLOR_0"]).is_empty());
        if q["mode"] == 0 {
            assert_eq!(
                doc["accessors"][q["indices"].as_u64().unwrap() as usize]["count"],
                1,
                "a reader that only knows dots is left one, not a face covered in them"
            );
        }
    }
    for eye in 1..=2 {
        let q = &doc["meshes"][eye]["primitives"][0];
        let seen = colours(&q["attributes"]["COLOR_0"]);
        let (white, dark) = (
            seen.iter().filter(|c| lightness(c) > 0.2).count(),
            seen.iter().filter(|c| lightness(c) < 0.01).count(),
        );
        assert!(
            white > seen.len() / 20 && dark > 20,
            "eye {eye}: {white} points of white, {dark} of pupil, of {}",
            seen.len()
        );
        assert!(
            q["attributes"]["_SEEN"].is_number(),
            "what an eye sees is still there, under its own name"
        );
        assert!(
            doc["materials"][q["material"].as_u64().unwrap() as usize]["pbrMetallicRoughness"]
                .get("baseColorFactor")
                .is_none(),
            "the colour of an eye is in its points, once"
        );
    }
}

/// What a point is made of is a number of its own (`_KIND`), never a part of its colour: a reader that knows only glTF is given colours from 0 to 1, and
/// no triangle is of two matters, so that nobody finds a third one half-way between them. With a body, its clothes and its shoes.
#[test]
fn a_matter_is_told_beside_the_colour_and_no_triangle_is_of_two() {
    let p = make(
        &Genes::drawn(11, 1.0, 35.0, 0.3)
            .settled(Model::shipped(), &[])
            .unwrap(),
        &this_3d_people::attire::Attire::drawn(11),
        Finish {
            body: true,
            ..SMALL
        },
    );
    assert_eq!(p.mouth.kinds.len(), p.mouth.places.len());
    let file = glb::write(&p, &[]).unwrap();
    let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
    let doc: serde_json::Value = serde_json::from_slice(&file[20..20 + long]).unwrap();
    let bin = &file[28 + long..];
    // (Numbers as they are written: floats, or whole ones of one, two or four bytes.)
    let read = |i: &serde_json::Value| -> (Vec<f32>, u64) {
        let a = &doc["accessors"][i.as_u64().unwrap() as usize];
        let from = doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize]["byteOffset"]
            .as_u64()
            .unwrap() as usize;
        let wide = match a["type"].as_str().unwrap() {
            "SCALAR" => 1,
            "VEC4" => 4,
            other => panic!("{other}"),
        };
        let kind = a["componentType"].as_u64().unwrap();
        let many = a["count"].as_u64().unwrap() as usize * wide;
        let at = |k: usize, size: usize| &bin[from + size * k..from + size * (k + 1)];
        let numbers = (0..many)
            .map(|k| match kind {
                5126 => f32::from_le_bytes(at(k, 4).try_into().unwrap()),
                5125 => u32::from_le_bytes(at(k, 4).try_into().unwrap()) as f32,
                5123 => f32::from(u16::from_le_bytes(at(k, 2).try_into().unwrap())),
                5121 => f32::from(at(k, 1)[0]),
                other => panic!("{other}"),
            })
            .collect();
        (numbers, kind)
    };
    let mut told = Vec::new();
    for mesh in doc["meshes"].as_array().unwrap() {
        for q in mesh["primitives"].as_array().unwrap() {
            let name = doc["materials"][q["material"].as_u64().unwrap() as usize]["name"]
                .as_str()
                .unwrap();
            let own = &q["attributes"];
            if let Some(c) = own.get("COLOR_0") {
                let (colours, kind) = read(c);
                // (Whole numbers are shares of their greatest: only floats can be out of what a colour is.)
                assert!(
                    kind != 5126 || colours.iter().all(|x| (0.0..=1.0).contains(x)),
                    "{name}: a colour that is no colour to a reader of glTF"
                );
            }
            let Some(k) = own.get("_KIND") else { continue };
            let (kinds, corners) = (read(k).0, read(&q["indices"]).0);
            let mixed = corners
                .as_chunks::<3>()
                .0
                .iter()
                .filter(|t| {
                    let of = t.map(|i| kinds[i as usize]);
                    of[0] != of[1] || of[1] != of[2]
                })
                .count();
            assert_eq!(mixed, 0, "{name}: triangles of two matters");
            let mut all: Vec<u8> = kinds.iter().map(|k| *k as u8).collect();
            all.sort_unstable();
            all.dedup();
            told.push((name.to_owned(), all));
        }
    }
    // A mouth is of its four matters; shoes of leather, of cord, and of the rubber of their soles.
    assert_eq!(told.len(), 2, "{told:?}");
    assert_eq!(told[0], ("mouth".to_owned(), vec![0, 1, 2, 3]));
    assert_eq!(told[1].1, vec![4, 5, 6], "{}", told[1].0);
}
