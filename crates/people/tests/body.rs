//! A whole body: one skin from its head to its toes, the measures of people, and clothes that hold.
use this_3d_people::design::Design;
use this_3d_people::person::{Finish, Person, make};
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

#[test]
fn a_bare_body_is_one_skin_with_five_toes_and_the_shoulders_of_people() {
    let (d, p) = made(
        r#"{ "seed": 19, "sex": "man", "age": 31, "build": { "weight": -0.5, "muscle": 0.8 }, "wears": { "top": "none", "bottom": "briefs", "shoes": "none" } }"#,
    );
    let body = p.body.as_ref().unwrap();
    let skin = &body.skin.0;
    // Where the skin of the head ends, it is on the body's, to a quarter of a millimetre, and looks where that one looks.
    let sides: Vec<[u32; 3]> = skin
        .indices
        .chunks_exact(3)
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    let (mut many, mut worst, mut turned) = (0, 0.0f32, 0.0f32);
    for (m, _, _) in &p.skins {
        for (q, n) in m.places.iter().zip(&m.normals) {
            let w = this_3d_people::body::seam(*q);
            if (0.77..0.81).contains(&w) && q.y > -0.24 {
                let (on, looks) = this_3d_people::body::upon(skin, &sides, *q).unwrap();
                many += 1;
                worst = worst.max(on.distance(*q));
                turned = turned.max(looks.angle_between(*n).to_degrees());
            }
        }
    }
    assert!(many > 12, "{many} points where the two skins meet");
    assert!(worst < 0.000_25, "{worst} m between the two skins");
    assert!(turned < 6.0, "{turned} degrees between the two skins");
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
    // From its neck to its arms goes a slope: how far under the top of its head it is, ten centimetres from its middle and sixteen, on a body of 1.77 m that no part of this one comes from.
    let head = p
        .skins
        .iter()
        .flat_map(|(m, _, _)| &m.places)
        .map(|q| q.y)
        .fold(f32::MIN, f32::max);
    for (x, low) in [(0.10, 0.267), (0.16, 0.300)] {
        let line = skin
            .places
            .iter()
            .filter(|q| (q.x.abs() - x).abs() < 0.006)
            .map(|q| q.y)
            .fold(f32::MIN, f32::max);
        let is = (head - line) * 1.77 / d.genes.build.height;
        assert!(
            (is - low).abs() < 0.018,
            "{x} m from the middle, its shoulders are {is} m under the top of its head"
        );
    }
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
            // (They go back from the first to the last: against that line.)
            let z = |k: usize| front[k] + 0.0015 * k as f32;
            front[*k] > f32::MIN
                && z(*k) >= z(k - 1)
                && z(*k) > z(k + 1)
                && z(*k) - z(k - 2).min(z(k + 2)) > 0.0015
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
