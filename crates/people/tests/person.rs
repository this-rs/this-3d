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
    aged(seed, sex, 35.0)
}
fn aged(seed: u64, sex: f32, age: f32) -> Person {
    make(
        &Genes::drawn(seed, sex, age, 0.3)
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
    // (An eye of eighty-six has gone back in its orbit: its lids went with it.)
    for (seed, age) in [(1, 35.0), (2, 35.0), (3, 86.0)] {
        let p = aged(seed, 1.0, age);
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
            // And they lie on it, wherever it is: from the ball outwards, the skin is at hand.
            let off: Vec<f32> = (0..35)
                .filter_map(|k| {
                    let (x, y) = (
                        (k % 7) as f32 * 0.0015 - 0.0045,
                        (k / 7) as f32 * 0.0015 - 0.003,
                    );
                    let z = (0.012f32.powi(2) - x * x - y * y).sqrt();
                    tree.hit(*c + Vec3::new(x, y, z - 0.001), Vec3::Z, 0.02)
                        .map(|far| far - 0.001)
                })
                .collect();
            let mean = off.iter().sum::<f32>() / off.len() as f32;
            // (A cornea stands a millimetre out of that ball and a shut lid is held up to two off it; the lid of someone old is a millimetre thicker, for all that hangs over it.)
            let most = if age > 60.0 { 0.0032 } else { 0.0022 };
            println!("seed {seed}: a shut lid is {:.2} mm off", mean * 1000.0);
            assert!(
                off.len() > 30 && mean < most,
                "seed {seed}: a shut lid is {mean} m off its eye"
            );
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
fn an_eye_at_rest_does_not_stare_and_the_skin_beside_it_is_whole() {
    for (seed, sex) in [(1, 1.0), (2, -1.0), (3, -1.0)] {
        let p = someone(seed, sex);
        let face = &p.skins[0].0;
        let tree = this_3d_people::rays::Tree::new(
            face.indices
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| [t[0], t[1], t[2]].map(|i| face.places[i as usize]))
                .collect(),
        );
        let deep = |x: f32, y: f32| {
            tree.hit(Vec3::new(x, y, 0.2), Vec3::NEG_Z, 0.3)
                .map(|h| 0.2 - h)
        };
        for (c, _) in &p.eyes {
            // Over and under the middle of the pupil: the lids are the first skin met, in front of the ball. (An iris goes to 5.8 millimetres.)
            let shut = |y: f32| deep(c.x, c.y + y).is_some_and(|z| z > c.z + 0.009);
            let to = |way: f32| {
                (0..60)
                    .map(|k| 0.000_2 * k as f32)
                    .find(|y| shut(way * y))
                    .unwrap_or(0.012)
            };
            let (over, under) = (to(1.0), to(-1.0));
            assert!(
                (0.001_2..0.004_8).contains(&over),
                "seed {seed}: the upper lid is {over} m over the pupil"
            );
            assert!(
                (0.003_6..0.005_8).contains(&under),
                "seed {seed}: the lower lid is {under} m under the pupil"
            );
            // From the eye to the temple, the skin goes back without a step.
            let out = c.x.signum();
            for y in [0.006f32, -0.008, -0.010] {
                let line: Vec<f32> = (0..30)
                    .filter_map(|k| deep(c.x + out * (0.0165 + 0.000_3 * k as f32), c.y + y))
                    .collect();
                let bent = line
                    .windows(3)
                    .map(|w| (w[0] + w[2] - 2.0 * w[1]).abs())
                    .fold(0.0, f32::max);
                assert!(
                    bent < 0.000_16,
                    "seed {seed}: a step of {bent} m by the eye"
                );
            }
        }
    }
}

#[test]
fn two_halves_of_a_face_are_almost_the_same() {
    use this_3d_people::genes::LOPSIDED;
    use this_3d_people::model::Part;
    let m = Model::shipped();
    let mut on = vec![false; m.neutral.len()];
    for q in m.quads.iter().filter(|q| q.part == Part::Face) {
        for a in q.at {
            on[a as usize] = true;
        }
    }
    let kept: Vec<usize> = (0..on.len())
        .filter(|i| on[*i] && m.neutral[*i].z > 0.02 && i % 7 == 0)
        .collect();
    let flip = Vec3::new(-1.0, 1.0, 1.0);
    let twin: Vec<usize> = kept
        .iter()
        .map(|i| {
            let q = m.neutral[*i] * flip;
            (0..on.len())
                .filter(|j| on[*j])
                .min_by(|a, b| {
                    m.neutral[*a]
                        .distance_squared(q)
                        .total_cmp(&m.neutral[*b].distance_squared(q))
                })
                .unwrap()
        })
        .collect();
    // How far a face is from its image in a mirror, on average, in metres.
    let apart = |shape: &[f32]| {
        let own = |i: usize| -> Vec3 { shape.iter().zip(&m.modes).map(|(x, d)| d[i] * *x).sum() };
        let all: f32 = kept
            .iter()
            .zip(&twin)
            .map(|(i, j)| own(*i).distance(own(*j) * flip))
            .sum();
        all / kept.len() as f32
    };
    for k in 0..m.modes.len() {
        let mut one = vec![0.0; m.modes.len()];
        one[k] = 1.0;
        assert_eq!(apart(&one) > 0.000_02, LOPSIDED.contains(&k), "way {k}");
    }
    let all: Vec<f32> = (0..40)
        .map(|s| apart(&Genes::drawn(s, 1.0, 30.0, 0.2).shape))
        .collect();
    let mean = all.iter().sum::<f32>() / 40.0;
    assert!(
        (0.000_3..0.000_9).contains(&mean),
        "two halves of a face are {mean} m apart"
    );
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
    // The lines are apart, borne by the head: a reader that knows no roots moves them with it.
    let nodes = doc["nodes"].as_array().unwrap();
    let crown = nodes.iter().position(|n| n["name"] == "hair").unwrap();
    let skull = doc["skins"][0]["joints"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()
        .as_u64()
        .unwrap() as usize;
    assert!(
        nodes[crown].get("skin").is_none()
            && nodes[skull]["children"]
                .as_array()
                .unwrap()
                .iter()
                .any(|c| c.as_u64() == Some(crown as u64)),
        "the hair is on the head"
    );
    let lines = doc["meshes"][nodes[crown]["mesh"].as_u64().unwrap() as usize]["primitives"]
        .as_array()
        .unwrap();
    assert!(
        lines.len() >= 2 && lines.iter().all(|q| q["mode"] == 1),
        "hairs drawn as lines: short and long"
    );
    let hairs: Vec<_> = head
        .iter()
        .chain(lines)
        .filter(|q| q["mode"].as_u64().is_some_and(|m| m < 2))
        .collect();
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

fn json_of(file: &[u8]) -> (serde_json::Value, &[u8]) {
    let n = u32::from_le_bytes([file[12], file[13], file[14], file[15]]) as usize;
    (
        serde_json::from_slice(&file[20..20 + n]).unwrap(),
        &file[28 + n..],
    )
}

/// Independent exported-geometry ray witness; sampled Scene LOD gate, not a proof of perfect occlusion.
fn scene_lid_witness(doc: &serde_json::Value, bin: &[u8]) -> Result<(), String> {
    use this_3d_people::rays::Tree;
    let data = |ix: &serde_json::Value| {
        let a = &doc["accessors"][ix.as_u64().unwrap() as usize];
        let v = &doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let start = v["byteOffset"].as_u64().unwrap_or(0) as usize
            + a["byteOffset"].as_u64().unwrap_or(0) as usize;
        (a, start, a["count"].as_u64().unwrap() as usize)
    };
    let vectors = |ix: &serde_json::Value| {
        let (a, at, n) = data(ix);
        assert_eq!(a["componentType"], 5126);
        assert_eq!(a["type"], "VEC3");
        bin[at..at + n * 12]
            .as_chunks::<12>()
            .0
            .iter()
            .map(|b| {
                Vec3::from_array(std::array::from_fn(|i| {
                    f32::from_le_bytes(b[i * 4..i * 4 + 4].try_into().unwrap())
                }))
            })
            .collect::<Vec<_>>()
    };
    let indices = |ix: &serde_json::Value| {
        let (a, at, n) = data(ix);
        assert_eq!(a["type"], "SCALAR");
        match a["componentType"].as_u64().unwrap() {
            5123 => bin[at..at + n * 2]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u32::from(u16::from_le_bytes(*b)))
                .collect::<Vec<_>>(),
            5125 => bin[at..at + n * 4]
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| u32::from_le_bytes(*b))
                .collect::<Vec<_>>(),
            _ => panic!("scene triangle indices"),
        }
    };
    let tree = |v: &[Vec3], i: &[u32]| {
        Tree::new(
            i.as_chunks::<3>()
                .0
                .iter()
                .map(|t| t.map(|j| v[j as usize]))
                .collect(),
        )
    };
    let face = &doc["meshes"][0]["primitives"][0];
    let blink = doc["meshes"][0]["extras"]["targetNames"]
        .as_array()
        .unwrap()
        .iter()
        .position(|v| v == "eye-blink")
        .unwrap();
    let rest = vectors(&face["attributes"]["POSITION"]);
    let moved = vectors(&face["targets"][blink]["POSITION"]);
    let closed = rest
        .iter()
        .zip(moved)
        .map(|(r, m)| *r + m)
        .collect::<Vec<_>>();
    let fi = indices(&face["indices"]);
    let r = tree(&rest, &fi);
    let c = tree(&closed, &fi);
    let nodes = doc["nodes"].as_array().unwrap();
    let mut parent = vec![None; nodes.len()];
    for (i, n) in nodes.iter().enumerate() {
        for child in n["children"].as_array().into_iter().flatten() {
            parent[child.as_u64().unwrap() as usize] = Some(i);
        }
    }
    for name in ["eye_left", "eye_right"] {
        let Some(i) = nodes.iter().position(|n| n["name"] == name) else {
            return Err(format!("missing {name}"));
        };
        let n = &nodes[i];
        let mut centre = Vec3::ZERO;
        let mut next = Some(i);
        while let Some(j) = next {
            let at = &nodes[j];
            assert!(
                at.get("matrix").is_none()
                    && at.get("rotation").is_none()
                    && at.get("scale").is_none(),
                "scene eye rest is translated"
            );
            if let Some(t) = at["translation"].as_array() {
                centre += Vec3::from_array(std::array::from_fn(|k| t[k].as_f64().unwrap() as f32));
            }
            next = parent[j];
        }
        let eye = &doc["meshes"][n["mesh"].as_u64().unwrap() as usize]["primitives"][0];
        let e_v = vectors(&eye["attributes"]["POSITION"])
            .into_iter()
            .map(|v| v + centre)
            .collect::<Vec<_>>();
        let e = tree(&e_v, &indices(&eye["indices"]));
        let (mut total, mut open, mut exposed, mut gap) = (0usize, 0usize, 0usize, 0.0f32);
        for x in -20i32..=20 {
            for y in -20i32..=20 {
                if x * x + y * y > 400 {
                    continue;
                }
                let origin = centre + Vec3::new(x as f32 * 0.00035, y as f32 * 0.00030, 0.05);
                let Some(on_eye) = e.hit(origin, Vec3::NEG_Z, 0.1) else {
                    continue;
                };
                total += 1;
                let rest_gap = r.hit(origin, Vec3::NEG_Z, 0.1).unwrap_or(f32::INFINITY) - on_eye;
                let closed_gap = c.hit(origin, Vec3::NEG_Z, 0.1).unwrap_or(f32::INFINITY) - on_eye;
                open += usize::from(rest_gap > 0.0001);
                exposed += usize::from(closed_gap > 0.0001);
                gap = gap.max(closed_gap);
            }
        }
        println!(
            "{name}: {total} rays, {open} at rest, {exposed} at blink, max contact gap {gap:e} m"
        );
        // A broad central eye is visible at rest but nearly closed at blink.
        // Count residual exposed samples separately; do not call the Scene
        // LOD's finite sub-mm envelope a watertight anatomical closure.
        // (Made on the coarse surface, a lid hangs over a third of it.)
        if total < 1000 || open * 100 < 75 * total || exposed != 0 || gap > 0.0001 {
            return Err(format!(
                "{name}: {open}/{total} open, {exposed}/{total} blink, gap {gap:e} m"
            ));
        }
    }
    Ok(())
}

#[test]
fn a_heavy_person_still_fits_the_catalogue_of_a_scene() {
    // Long hair, a skin of seventy-two years, and a bare top where down is left: each of them alone has been too much.
    use this_3d_people::design::Design;
    let d = Design::read(
        r#"{"seed":4,"sex":"man","age":72,"for":"scene","skin":0.7,"hair":{"top":0.3,"sides":0.28,"curl":0.1}}"#,
    )
    .unwrap();
    assert!(d.genes.hair.gone > 0.5);
    let file = d.file().unwrap();
    // (`ASSET_LIMITS.bytes` of web/src/asset-catalog.js; a scene takes three such people, of 240,000 corners in all.)
    assert!(file.len() <= 8 * 1024 * 1024, "{} bytes", file.len());
    let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
    let told: serde_json::Value = serde_json::from_slice(&file[20..20 + long]).unwrap();
    let corners: u64 = told["meshes"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|m| m["primitives"].as_array().unwrap())
        .map(|p| {
            let k = p["attributes"]["POSITION"].as_u64().unwrap() as usize;
            told["accessors"][k]["count"].as_u64().unwrap()
        })
        .sum();
    assert!(corners <= 80_000, "{corners} corners");
}

/// A person asked for a scene is within what the asset catalogue of `this-3d` admits, in core glTF, and still lives: it blinks, and its feelings differ.
#[test]
fn for_a_scene_a_person_is_light_plain_and_still_expressive() {
    use this_3d_people::{design::Design, mood, stage};
    let d = Design::read(r#"{ "seed": 7, "sex": "woman", "age": 31, "for": "scene" }"#).unwrap();
    let p = d.person().unwrap();
    for g in &stage::GROUPS {
        for (e, _) in g.shape.iter().chain(g.from) {
            assert!(
                p.names.iter().any(|n| n == e),
                "{}: no expression is called {e}",
                g.name
            );
        }
    }
    let feelings: Vec<(&str, speech::Play)> = mood::FEELINGS
        .iter()
        .map(|(n, pose)| (*n, mood::held(&p.names, pose)))
        .collect();
    let file = glb::write_as(&p, &feelings, d.form).unwrap();
    let (doc, bin) = json_of(&file);
    let read = |a: usize| -> (Vec<f32>, usize) {
        let a = &doc["accessors"][a];
        let v = &doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let wide = match a["type"].as_str().unwrap() {
            "SCALAR" => 1,
            "VEC3" => 3,
            "VEC4" => 4,
            t => panic!("{t}"),
        };
        let at = v["byteOffset"].as_u64().unwrap() as usize;
        assert_eq!(a["componentType"], 5126);
        (
            bin[at..at + 4 * wide * a["count"].as_u64().unwrap() as usize]
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect(),
            wide,
        )
    };
    // The budgets of `ASSET_LIMITS`, and nothing that its reader refuses.
    assert!(file.len() <= 8 << 20, "{} bytes", file.len());
    assert!(doc.get("extensionsUsed").is_none() && doc.get("extensionsRequired").is_none());
    assert!(
        doc["images"].as_array().unwrap().len() <= 16
            && doc["images"]
                .as_array()
                .unwrap()
                .iter()
                .all(|i| i["mimeType"] == "image/png")
    );
    let count = |a: &serde_json::Value| {
        doc["accessors"][a.as_u64().unwrap() as usize]["count"]
            .as_u64()
            .unwrap()
    };
    let (mut triangles, mut vertices) = (0, 0);
    for mesh in doc["meshes"].as_array().unwrap() {
        for q in mesh["primitives"].as_array().unwrap() {
            assert!(q.get("mode").is_none_or(|m| m == 4));
            triangles += count(&q["indices"]) / 3;
            vertices += count(&q["attributes"]["POSITION"]);
        }
    }
    assert!(
        (40_000..=110_000).contains(&triangles) && vertices <= 90_000,
        "{triangles} triangles, {vertices} vertices"
    );
    // Eight expressions, told for every vertex of each skin; the hair apart, on the head.
    let names: Vec<&str> = doc["meshes"][0]["extras"]["targetNames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n.as_str().unwrap())
        .collect();
    assert!(
        names.len() == 8
            && names
                .iter()
                .all(|n| n.bytes().all(|c| c.is_ascii_lowercase() || c == b'-')),
        "{names:?}"
    );
    for q in doc["meshes"][0]["primitives"].as_array().unwrap() {
        for t in q["targets"].as_array().unwrap() {
            assert_eq!(count(&t["POSITION"]), count(&q["attributes"]["POSITION"]));
        }
    }
    let nodes = doc["nodes"].as_array().unwrap();
    let hair = nodes.iter().position(|n| n["name"] == "hair").unwrap();
    let head = nodes.iter().find(|n| n["name"] == "Head").unwrap();
    assert!(
        nodes[hair].get("skin").is_none()
            && head["children"]
                .as_array()
                .unwrap()
                .iter()
                .any(|c| c.as_u64() == Some(hair as u64))
    );
    assert!(
        count(
            &doc["meshes"][nodes[hair]["mesh"].as_u64().unwrap() as usize]["primitives"][0]["indices"]
        ) > 9_000
    );
    // The blink still shuts a lid: a centimetre of way, or nearly. (On the coarse surface it goes three millimetres further: a beak, under the other one.)
    let blink = names.iter().position(|n| *n == "eye-blink").unwrap();
    let (moved, _) = read(
        doc["meshes"][0]["primitives"][0]["targets"][blink]["POSITION"]
            .as_u64()
            .unwrap() as usize,
    );
    let most = moved
        .as_chunks::<3>()
        .0
        .iter()
        .map(|d| (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt())
        .fold(0.0, f32::max);
    assert!(
        (0.005..0.0125).contains(&most),
        "a lid moves by {most}: it shuts, and does not go past the other one"
    );
    scene_lid_witness(&doc, bin).unwrap();
    // The lashes are on the lids, and go down with them.
    let on_lids = doc["meshes"][0]["primitives"]
        .as_array()
        .unwrap()
        .iter()
        .find(|q| q["material"] == 3)
        .unwrap();
    let (moved, _) = read(on_lids["targets"][blink]["POSITION"].as_u64().unwrap() as usize);
    let most = moved
        .as_chunks::<3>()
        .0
        .iter()
        .map(|d| -d[1])
        .fold(0.0, f32::max);
    assert!(most > 0.005, "lashes go down by {most}");
    // A brow is painted: under it, the skin of this dark-haired woman is much darker than her forehead.
    let face = &d.person().unwrap().skins[0];
    let bare = face.1.colour.clone();
    let mut painted = face.1.clone();
    stage::plant(&face.0, &mut painted, &face.2, &[], 1.0);
    let light = |i: &image::RgbImage| i.pixels().filter(|p| p.0[1] < 70).count();
    assert!(
        light(&painted.colour) > light(&bare) + 2_000,
        "{} dark points, {} once her brows are painted",
        light(&bare),
        light(&painted.colour)
    );
    // Each feeling asks something of the face, and no two ask the same.
    let held: Vec<Vec<f32>> = doc["animations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| {
            let s = a["channels"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["target"]["path"] == "weights")
                .unwrap()["sampler"]
                .as_u64()
                .unwrap() as usize;
            read(a["samplers"][s]["output"].as_u64().unwrap() as usize).0[..8].to_vec()
        })
        .collect();
    assert_eq!(held.len(), 11);
    // What a face is read by is there: a smile in joy, lowered brows in anger.
    for (feeling, name) in [
        ("joy", "mouth-smile"),
        ("sorrow", "mouth-frown"),
        ("sorrow", "brow-up"),
        ("surprise", "brow-up"),
        ("surprise", "jaw-open"),
        ("anger", "brow-down"),
        ("effort", "brow-down"),
    ] {
        let much = held[mood::FEELINGS.iter().position(|f| f.0 == feeling).unwrap()]
            [names.iter().position(|n| *n == name).unwrap()];
        assert!(much > 0.25, "{feeling}: {name} {much}");
    }
    for (i, a) in held.iter().enumerate() {
        assert!(
            a.iter().any(|w| *w > 0.15),
            "{}: {a:?}",
            mood::FEELINGS[i].0
        );
        for (j, b) in held.iter().enumerate().take(i) {
            assert!(
                a.iter().zip(b).any(|(x, y)| (x - y).abs() > 0.12),
                "{} and {}: {a:?} {b:?}",
                mood::FEELINGS[j].0,
                mood::FEELINGS[i].0
            );
        }
    }
    // What a scene has its own of is not asked of it.
    let e = Design::read(r#"{ "for": "scene", "picture": 2048 }"#).unwrap_err();
    assert!(e.contains("leave it out"), "{e}");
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
    // This existing public generated adult wears a sewn top and trousers.
    // The exported optional native cloth record must match the final render
    // vertex ranks, UVs and bind geometry without making a second person.
    let body = p.body.as_ref().unwrap();
    let node = doc["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "body")
        .unwrap();
    let mesh = &doc["meshes"][node["mesh"].as_u64().unwrap() as usize];
    let read_f32 = |accessor: &serde_json::Value| {
        let a = &doc["accessors"][accessor.as_u64().unwrap() as usize];
        assert_eq!(a["componentType"], 5126);
        let v = &doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let from = v["byteOffset"].as_u64().unwrap() as usize;
        let size = v["byteLength"].as_u64().unwrap() as usize;
        bin[from..from + size]
            .as_chunks::<4>()
            .0
            .iter()
            .map(|p| f32::from_le_bytes(*p))
            .collect::<Vec<_>>()
    };
    let mut retained = 0;
    for (i, w) in body.worn.iter().enumerate() {
        let primitive = &mesh["primitives"][i + 1];
        let Some(native) = &w.native_cloth else {
            continue;
        };
        let ref_ = &primitive["extras"]["this"]["cloth"];
        assert_eq!(ref_["status"], "retained");
        assert_eq!(ref_["schema"], "THISCLT2");
        let v = &doc["bufferViews"][ref_["bufferView"].as_u64().unwrap() as usize];
        let from = v["byteOffset"].as_u64().unwrap() as usize;
        let size = v["byteLength"].as_u64().unwrap() as usize;
        let saved = this_3d_people::cloth_state::Record::read(&bin[from..from + size]).unwrap();
        assert_eq!(saved.cloth.flat, native.cloth.flat);
        assert_eq!(saved.cloth.triangles, native.cloth.triangles);
        assert_eq!(saved.stuff, native.stuff);
        assert_eq!(saved.history, native.history);
        assert_eq!(saved.pins, native.pins);
        assert_eq!(saved.render, native.render);
        let bind = saved.bind.as_ref().unwrap();
        assert_eq!(bind.cloth_to_export_translation, Vec3::Y * body.lift);
        let positions = read_f32(&primitive["attributes"]["POSITION"]);
        let normals = read_f32(&primitive["attributes"]["NORMAL"]);
        let uv = read_f32(&primitive["attributes"]["TEXCOORD_0"]);
        assert_eq!(
            positions,
            bind.positions
                .iter()
                .flat_map(|p| p.to_array())
                .collect::<Vec<_>>()
        );
        assert_eq!(
            normals,
            bind.normals
                .iter()
                .flat_map(|p| p.to_array())
                .collect::<Vec<_>>()
        );
        assert_eq!(
            uv,
            saved
                .render
                .iter()
                .flat_map(|r| r.uv.to_array())
                .collect::<Vec<_>>()
        );
        assert!(saved.render.iter().any(|r| r.row > 0));
        retained += 1;
    }
    assert!(retained >= 2, "native sewn top and trousers retained");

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
