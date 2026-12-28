//! A whole body: one skin from its head to its toes, the measures of people, and clothes that hold.
use glam::Vec3;
use this_3d_people::design::Design;
use this_3d_people::person::{Finish, Mesh, Person, make};
use this_3d_people::survey::Of;
use this_3d_people::tailor::Measures;

fn made(sheet: &str) -> (Design, Person) {
    let d = Design::read(sheet).unwrap();
    let plain = Finish {
        side: 256,
        rounds: 0,
        hair: 0.0,
        close: false,
        body: true,
    };
    let p = make(&d.genes, &d.wears, plain);
    (d, p)
}
fn to_plane(m: &Mesh, q: Vec3) -> f32 {
    let i = (0..m.places.len())
        .min_by(|a, b| {
            m.places[*a]
                .distance_squared(q)
                .total_cmp(&m.places[*b].distance_squared(q))
        })
        .unwrap();
    (q - m.places[i]).dot(m.normals[i])
}

#[test]
fn a_bare_body_is_one_skin_with_five_toes_and_the_shoulders_of_people() {
    let (d, p) = made(
        r#"{ "seed": 19, "sex": "man", "age": 31, "build": { "weight": -0.5, "muscle": 0.8 }, "wears": { "top": "none", "bottom": "briefs", "shoes": "none" } }"#,
    );
    let body = p.body.as_ref().unwrap();
    let skin = &body.skin.0;
    // Where the skin of the head ends, it is on the body's, to half a millimetre.
    let (mut many, mut worst) = (0, 0.0f32);
    for (m, _, _) in &p.skins {
        for q in &m.places {
            let w = this_3d_people::body::seam(*q);
            if (0.77..0.81).contains(&w) && q.y > -0.24 {
                many += 1;
                worst = worst.max(to_plane(skin, *q).abs());
            }
        }
    }
    assert!(many > 12, "{many} points where the two skins meet");
    assert!(worst < 0.000_5, "{worst} m between the two skins");
    // Its shoulders, over their muscles, are as wide as those of people of its height, its weight and its strength.
    let wide = 2.0
        * skin
            .places
            .iter()
            .filter(|q| q.y > -0.29 && q.y < -0.14)
            .map(|q| q.x.abs())
            .fold(0.0, f32::max);
    let people = Measures::drawn(&d.genes).read(Of::Deltoids);
    assert!((wide / people - 1.0).abs() < 0.05, "{wide} m, for {people}");
    // Its bones end where those of people do: its elbow, its wrist and its knee, as parts of its height (means of 4,082 men), and its arms hang beside it.
    let of = |n: &str| body.joints[this_3d_people::frame::joint(n)];
    let ground = skin.places.iter().map(|q| q.y).fold(f32::MAX, f32::min);
    let tall = d.genes.build.height;
    for (joint, high) in [("l_lowarm", 0.632), ("l_wrist", 0.479), ("l_lowleg", 0.281)] {
        let is = (of(joint).y - ground) / tall;
        assert!(
            (is - high).abs() < 0.018,
            "{joint} at {is} of its height, not {high}"
        );
    }
    assert!(
        (of("l_wrist").x - of("l_uparm").x).abs() < 0.09,
        "an arm held out"
    );
    // Five toes: five places that come forward of what is beside them, on each foot.
    let floor = skin.places.iter().map(|q| q.y).fold(f32::MAX, f32::min);
    let front: Vec<f32> = (0..60)
        .map(|k| {
            let x = 0.08 + 0.0025 * k as f32;
            skin.places
                .iter()
                .filter(|q| (q.x - x).abs() < 0.0016 && q.y - floor < 0.03)
                .map(|q| q.z)
                .fold(f32::MIN, f32::max)
        })
        .collect();
    let toes = (2..58)
        .filter(|k| {
            let z = front[*k];
            z > f32::MIN
                && z >= front[k - 1]
                && z > front[k + 1]
                && z - front[k - 2].min(front[k + 2]) > 0.0015
        })
        .count();
    assert!((4..=6).contains(&toes), "{toes} toes: {front:.3?}");
}

#[test]
fn a_shirt_is_not_torn_by_the_arms_that_come_down_in_it() {
    let (_, p) = made(
        r#"{ "seed": 7, "sex": "woman", "age": 29, "wears": { "top": "sweater", "bottom": "jeans" } }"#,
    );
    let worn = &p.body.as_ref().unwrap().worn;
    let top = worn.iter().find(|w| w.name == "sweater").unwrap();
    // It is told by a point every centimetre: where one of its threads is three, it broke.
    let long = top
        .mesh
        .indices
        .chunks_exact(3)
        .flat_map(|t| [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])])
        .map(|(a, b)| top.mesh.places[a as usize].distance(top.mesh.places[b as usize]))
        .fold(0.0, f32::max);
    assert!(long < 0.030, "a side of {long} m");
}
