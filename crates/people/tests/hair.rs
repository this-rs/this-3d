//! Heads of hair, looked at by their numbers: what coils, what stands, what is wound, and what the sun did to it.
use glam::Vec3;
use std::sync::Arc;
use this_3d_generation::Budget;
use this_3d_people::{
    design::Design,
    fibre::Grown,
    glb,
    hairdo::{self, CURL, SIDES, STYLE, TOP},
    inspect::Someone,
    locks::Long,
    person::Person,
};

fn someone(hair: &str) -> Person {
    Design::read(&format!(
        r#"{{ "seed": 7, "sex": "woman", "age": 34, "skin": 0.7, "body": false, "picture": 512, "hair": {{ "grey": 0, "gone": 0, {hair} }} }}"#
    ))
    .unwrap()
    .person()
    .unwrap()
}
/// The same person, with the hair of a cutting that was asked for these four.
fn planted(style: i32, curl: i32, top: i32, sides: i32) -> Person {
    let of = Design::read(
        r#"{ "seed": 7, "sex": "woman", "age": 34, "skin": 0.7, "body": false, "picture": 512, "hair": { "grey": 0, "gone": 0, "top": 0.15 } }"#,
    )
    .unwrap();
    let mut plan = hairdo::leaf(Arc::new(of)).unwrap();
    for (port, asked) in [(STYLE, style), (CURL, curl), (TOP, top), (SIDES, sides)] {
        plan.require(&[("", port)], |v| v[0] == asked).unwrap();
    }
    let budget = Budget {
        conflicts: 1_000,
        decisions: 10_000,
        propagations: 1_000_000,
        steps: 1_000_000,
    };
    let solution = plan.solve(1, budget).unwrap();
    let made = hairdo::admit(&solution, "", None).unwrap();
    assert!(made.evidence().long_hairs > 4_000);
    made.into_parts().1
}
fn all(p: &Person) -> Vec<&Long> {
    p.locks.iter().flatten().collect()
}
/// What no hair does, however it is worn: go under the skin, be torn, lie in and out of a cheek.
fn is_sound(p: &Person, what: &str) {
    let hair = all(p);
    let points: usize = hair.iter().map(|l| l.nodes.len()).sum();
    assert!(
        hair.len() > 4_000 && points < 2_900_000,
        "{what}: {} hairs, {points} points",
        hair.len()
    );
    let n = hair[0].nodes.len();
    assert!(hair.iter().all(|l| l.nodes.len() == n));
    // (Down to the skin below each point, on some of them.)
    let (mut v, mut normals) = (Vec::<Vec3>::new(), Vec::<Vec3>::new());
    for s in &p.skins {
        v.extend(&s.0.places);
        normals.extend(&s.0.normals);
    }
    let some: Vec<Vec3> = hair
        .iter()
        .step_by(hair.len() / 90)
        .flat_map(|l| l.nodes[1..].iter().step_by(3).copied())
        .collect();
    let under = some
        .iter()
        .filter(|q| {
            let near = (0..v.len())
                .min_by(|a, b| {
                    v[*a]
                        .distance_squared(**q)
                        .total_cmp(&v[*b].distance_squared(**q))
                })
                .unwrap();
            let d: Vec3 = **q - v[near];
            d.length() < 0.02 && d.dot(normals[near]) < -0.0012
        })
        .count();
    assert!(
        under * 100 < some.len(),
        "{what}: {under} of {} points under the skin",
        some.len()
    );
    // None turns back on itself, nor is heaped on its end.
    let broken = hair
        .iter()
        .filter(|l| {
            // (Past the first centimetre, where it is pushed off the skin it comes from.)
            let from = l.nodes.iter().position(|q| q.distance(l.nodes[0]) > 0.01);
            l.nodes[from.unwrap_or(l.nodes.len())..]
                .windows(3)
                .any(|w| {
                    let (a, b) = (w[1] - w[0], w[2] - w[1]);
                    b.length() < 1e-5 || a.angle_between(b) > 2.1
                })
        })
        .count();
    assert!(
        broken * 100 < 3 * hair.len(),
        "{what}: {broken} of {} broken",
        hair.len()
    );
    for l in &hair {
        let long: f32 = l.nodes.windows(2).map(|w| w[0].distance(w[1])).sum();
        let most = l
            .nodes
            .windows(2)
            .map(|w| w[0].distance(w[1]))
            .fold(0.0, f32::max);
        assert!(
            most < 2.2 * l.length() / (n - 1) as f32 + 0.0041,
            "{what}: a hair of {long} is drawn out by {most}"
        );
    }
}

#[test]
fn a_ringlet_is_drawn_out_where_more_of_it_hangs() {
    let p = someone(r#""top": 0.32, "sides": 0.30, "curl": 0.45, "brown": 0.8, "sun": 0.9"#);
    is_sound(&p, "ringlets");
    // How far a hair goes off its own way, in the first third of it and in the last.
    let (mut root, mut tip, mut many) = (0.0f32, 0.0f32, 0.0f32);
    for l in all(&p).iter().filter(|l| l.length() > 0.24) {
        let n = l.nodes.len();
        let off = |from: usize, to: usize| {
            (from..to)
                .map(|k| {
                    let t = k as f32 / (n - 1) as f32;
                    l.nodes[k].distance(l.way(t))
                })
                .sum::<f32>()
                / (to - from) as f32
        };
        root += off(n / 6, n / 3);
        tip += off(2 * n / 3, n - 4);
        many += 1.0;
    }
    assert!(many > 1000.0);
    assert!(tip > 1.15 * root, "{} {}", root / many, tip / many);
    // The sun had two years at its tips, and none at its roots.
    let own = Grown::of(&p.genes);
    let light = |t: f32| {
        all(&p)
            .iter()
            .map(|l| l.at(&own, t).colour.dot(Vec3::new(0.21, 0.72, 0.07)))
            .sum::<f32>()
            / all(&p).len() as f32
    };
    let l = [0.0, 0.33, 0.66, 1.0].map(light);
    assert!(
        l.windows(2).all(|w| w[1] > 1.05 * w[0]) && l[3] > 1.6 * l[0],
        "{l:?}"
    );
    let index = |t: f32| all(&p)[0].at(&own, t).index;
    assert!(index(0.0) > index(0.5) + 0.01 && index(0.5) > index(1.0) + 0.005);

    // And a file says it, point by point, for whoever draws it.
    let file = glb::write(&p, &[]).unwrap();
    let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
    let told: serde_json::Value = serde_json::from_slice(&file[20..20 + long]).unwrap();
    let sets: Vec<&serde_json::Value> = told["meshes"][0]["primitives"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| !s["attributes"]["_FIBRE"].is_null())
        .collect();
    assert!(!sets.is_empty());
    for s in sets {
        let of = |name: &str| {
            told["accessors"][s["attributes"][name].as_u64().unwrap() as usize]["count"]
                .as_u64()
                .unwrap()
        };
        assert_eq!(of("_FIBRE"), of("POSITION"));
        let each = s["extras"]["this"]["noeuds"].as_u64().unwrap();
        assert_eq!(each as usize, all(&p)[0].nodes.len());
        assert_eq!(of("POSITION") % each, 0);
    }
}

#[test]
fn in_a_scene_a_coil_keeps_its_turns() {
    let sheet = r#"{ "seed": 7, "sex": "woman", "age": 34, "skin": 0.7, "body": false, "picture": 512, "for": "lead",
        "hair": { "grey": 0, "gone": 0, "curl": 0.75, "top": 0.3, "sides": 0.28 } }"#;
    let d = Design::read(sheet).unwrap();
    let p = d.person().unwrap();
    let grown = all(&p).iter().map(|l| l.length()).sum::<f32>() / all(&p).len() as f32;
    let who = Someone::read(&d.file().unwrap()).unwrap();
    let told = who.measures()["hair 0 long"] * 0.001;
    // (From point to point, a turn is a little shorter than it is round.)
    assert!(told > 0.8 * grown, "{told} of {grown}");
}

#[test]
fn an_afro_is_round_and_stands_as_far_as_it_was_asked() {
    let p = someone(r#""style": "afro", "top": 0.08, "sides": 0.08"#);
    is_sound(&p, "an afro");
    // How far its longest hairs stand off where they leave the head.
    let mut far: Vec<f32> = all(&p)
        .iter()
        .map(|l| l.nodes[0].distance(*l.nodes.last().unwrap()))
        .collect();
    far.sort_by(f32::total_cmp);
    let most = far[far.len() * 9 / 10];
    assert!((0.066..0.090).contains(&most), "{most}");
    // It goes everywhere but over the face: above, behind, on both sides.
    let middle = Vec3::new(0.0, 0.05, -0.01);
    for way in [Vec3::Y, Vec3::NEG_Z, Vec3::X, Vec3::NEG_X] {
        let reach = all(&p)
            .iter()
            .flat_map(|l| l.nodes.last())
            .map(|q| *q - middle)
            .filter(|d| d.normalize().dot(way) > 0.9)
            .map(|d| d.length())
            .fold(0.0, f32::max);
        assert!(reach > 0.13, "{way}: {reach}");
    }
    // And coils: each hair is more than twice as long as it looks.
    let l = all(&p)
        .into_iter()
        .max_by(|a, b| a.length().total_cmp(&b.length()))
        .unwrap();
    assert!(l.length() > 2.0 * l.nodes[0].distance(*l.nodes.last().unwrap()));
}

#[test]
fn what_is_wound_hangs_in_ropes_and_short_hair_coils_on_the_head() {
    let p = planted(2, 90, 220, 220);
    is_sound(&p, "locks");
    // Half-way down, a hair has many others within a rope's width, and few just past it.
    let half: Vec<Vec3> = all(&p)
        .iter()
        .filter(|l| l.length() > 0.15)
        .map(|l| l.place(0.6))
        .filter(|q| q.y < 0.04)
        .collect();
    let (mut inside, mut past) = (0usize, 0usize);
    for a in half.iter().step_by(40) {
        for b in &half {
            let d = a.distance(*b);
            inside += usize::from(d < 0.006);
            past += usize::from((0.012..0.0134).contains(&d));
        }
    }
    // (The two take as much room: a ball of six millimetres, and a shell.)
    assert!(inside > 2 * past, "{inside} {past}");

    let p = someone(r#""top": 0.02, "sides": 0.012, "curl": 0.95"#);
    is_sound(&p, "short coils");
    let far = all(&p)
        .iter()
        .map(|l| l.nodes[0].distance(*l.nodes.last().unwrap()))
        .fold(0.0, f32::max);
    assert!(far < 0.014, "it looks shorter than it is: {far}");
}
