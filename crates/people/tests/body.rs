//! A whole body: one skin from its head to its toes, the measures of people, and clothes that hold.
use glam::FloatExt;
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
    // The end of its shoulder is as high as that of people like it, and from there a slope goes up to its neck.
    let line = |x: f32| {
        skin.places
            .iter()
            .filter(|q| (q.x.abs() - x).abs() < 0.006)
            .map(|q| q.y)
            .fold(f32::MIN, f32::max)
    };
    let sole = skin.places.iter().map(|q| q.y).fold(f32::MAX, f32::min);
    let own = Measures::drawn(&d.genes);
    let end = 0.5 * own.read(Of::Shoulders);
    let off = line(end) - sole - own.read(Of::AcromionHigh);
    assert!(off.abs() < 0.016, "a shoulder {off} m too high");
    let slope = line(0.10) - line(end);
    assert!(
        (0.020..0.058).contains(&slope),
        "{slope} m from the shoulder to the neck"
    );
    // An arm lies against the ribs: a hand under the armpit, there is no more than a finger between them.
    let of = |n: &str| body.joints[this_3d_people::frame::joint(n)];
    let y = of("l_uparm").y.lerp(of("l_lowarm").y, 0.55);
    let mut across: Vec<f32> = skin
        .places
        .iter()
        .filter(|q| q.x > 0.0 && (q.y - y).abs() < 0.006)
        .map(|q| q.x)
        .collect();
    across.sort_by(f32::total_cmp);
    let gap = across.windows(2).map(|w| w[1] - w[0]).fold(0.0, f32::max);
    assert!(gap < 0.022, "{gap} m between an arm and the ribs");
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

/// How far a chest comes forward on each side of its breastbone, at most (metres).
fn comes_forward(p: &Person) -> f32 {
    let body = p.body.as_ref().unwrap();
    let skin = &body.skin.0;
    let high = body.joints[this_3d_people::frame::joint("l_uparm")].y;
    (0..18)
        .map(|k| {
            let y = high - 0.05 - 0.01 * k as f32;
            let most = |from: f32, to: f32| {
                skin.places
                    .iter()
                    .filter(|q| (q.y - y).abs() < 0.005 && (from..to).contains(&q.x))
                    .map(|q| q.z)
                    .fold(f32::MIN, f32::max)
            };
            most(0.05, 0.12) - most(-0.006, 0.006)
        })
        .fold(0.0, f32::max)
}

#[test]
fn a_strong_man_has_a_chest_and_a_woman_has_breasts() {
    let of = |sex: &str, build: &str| {
        let top = if sex == "man" { "none" } else { "sports top" };
        comes_forward(
            &made(&format!(
                r#"{{ "seed": 19, "sex": "{sex}", "age": 29, "build": {build}, "wears": {{ "top": "{top}", "bottom": "briefs", "shoes": "none" }} }}"#
            ))
            .1,
        )
    };
    let (thin, strong) = (
        of("man", r#"{ "weight": -0.5, "muscle": -0.5 }"#),
        of("man", r#"{ "weight": 0.5, "muscle": 3.0 }"#),
    );
    assert!(thin < 0.020, "a thin man's chest comes {thin} m forward");
    assert!(
        (0.015..0.040).contains(&strong),
        "a strong man's chest comes {strong} m forward"
    );
    eprintln!("ZZ {thin} {strong}");
    let (small, large) = (
        of("woman", r#"{ "weight": 0.0, "bust": -1.5 }"#),
        of("woman", r#"{ "weight": 0.0, "bust": 1.5 }"#),
    );
    eprintln!("ZZ {small} {large}");
    assert!(
        (0.012..0.034).contains(&small) && (0.034..0.075).contains(&large),
        "breasts come {small} m and {large} m forward"
    );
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
    assert!(long < 0.034, "a side of {long} m");
}
