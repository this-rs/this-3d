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
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    let (mut many, mut worst, mut turned) = (0, 0.0f32, 0.0f32);
    for (m, _, _) in &p.skins {
        for (q, n) in m.places.iter().zip(&m.normals) {
            let w = this_3d_people::body::seam(*q, &p.body.as_ref().unwrap().line);
            if (0.77..0.81).contains(&w) && (-0.24..-0.05).contains(&q.y) {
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
    let (small, large) = (
        of("woman", r#"{ "weight": 0.0, "bust": -1.5 }"#),
        of("woman", r#"{ "weight": 0.0, "bust": 1.5 }"#),
    );
    assert!(
        (0.006..0.026).contains(&small) && (0.026..0.075).contains(&large) && large > 2.0 * small,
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
    // It is told by a point every eight millimetres, and is knitted: no side of it is two centimetres long. (One of 24 mm was torn by its collar.)
    let long = top
        .mesh
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .flat_map(|t| [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])])
        .map(|(a, b)| top.mesh.places[a as usize].distance(top.mesh.places[b as usize]))
        .fold(0.0, f32::max);
    assert!(long < 0.021, "a side of {long} m");
}

/// What a file holds: its text, and its numbers.
struct File {
    text: serde_json::Value,
    bytes: Vec<u8>,
}
impl File {
    fn of(p: &Person) -> Self {
        let f = this_3d_people::glb::write(p, &[]).unwrap();
        let n = u32::from_le_bytes(f[12..16].try_into().unwrap()) as usize;
        Self {
            text: serde_json::from_slice(&f[20..20 + n]).unwrap(),
            bytes: f[28 + n..].to_vec(),
        }
    }
    fn view(&self, i: &serde_json::Value) -> &[u8] {
        let v = &self.text["bufferViews"][i.as_u64().unwrap() as usize];
        let (at, n) = (
            v["byteOffset"].as_u64().unwrap_or(0),
            v["byteLength"].as_u64().unwrap(),
        );
        &self.bytes[at as usize..(at + n) as usize]
    }
    fn reads(&self, i: &serde_json::Value) -> &serde_json::Value {
        &self.text["accessors"][i.as_u64().unwrap() as usize]
    }
    fn places(&self, i: &serde_json::Value) -> Vec<[f32; 3]> {
        let f = |b: &[u8]| f32::from_le_bytes(b.try_into().unwrap());
        self.view(&self.reads(i)["bufferView"])
            .as_chunks::<12>()
            .0
            .iter()
            .map(|b| [f(&b[..4]), f(&b[4..8]), f(&b[8..])])
            .collect()
    }
    fn links(&self, i: &serde_json::Value) -> Vec<[u16; 4]> {
        self.view(&self.reads(i)["bufferView"])
            .as_chunks::<8>()
            .0
            .iter()
            .map(|b| std::array::from_fn(|k| u16::from_le_bytes([b[2 * k], b[2 * k + 1]])))
            .collect()
    }
    /// What an expression adds to each point, in metres.
    fn adds(&self, i: &serde_json::Value, many: usize) -> Vec<[f32; 3]> {
        let mut out = vec![[0.0; 3]; many];
        let s = &self.reads(i)["sparse"];
        if s.is_null() {
            return out;
        }
        let two = s["indices"]["componentType"] == 5123;
        let at: Vec<usize> = if two {
            self.view(&s["indices"]["bufferView"])
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| usize::from(u16::from_le_bytes([b[0], b[1]])))
                .collect()
        } else {
            self.view(&s["indices"]["bufferView"])
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| u32::from_le_bytes(*b) as usize)
                .collect()
        };
        for (i, b) in at.into_iter().zip(
            self.view(&s["values"]["bufferView"])
                .as_chunks::<6>()
                .0
                .iter(),
        ) {
            out[i] = std::array::from_fn(|k| {
                f32::from(i16::from_le_bytes([b[2 * k], b[2 * k + 1]])) / 32767.0
            });
        }
        out
    }
}
fn far(a: [f32; 3], b: [f32; 3]) -> f32 {
    (0..3).map(|k| (a[k] - b[k]).powi(2)).sum::<f32>().sqrt()
}

#[test]
fn a_body_that_changes_stays_one_skin_on_its_feet() {
    use this_3d_people::live::{Live, NONE, WAY, linked};
    let (_, p) = made(
        r#"{ "seed": 74, "sex": "man", "age": 31, "build": { "weight": -0.6, "muscle": 0.4 }, "wears": { "top": "none", "bottom": "briefs", "shoes": "none" } }"#,
    );
    let f = File::of(&p);
    let live = Live::read(f.view(&f.text["extras"]["this"]["live"])).unwrap();
    assert_eq!(
        live.ways
            .iter()
            .map(|w| w.name.as_str())
            .collect::<Vec<_>>(),
        ["heavier", "lighter", "stronger"]
    );
    let meshes = f.text["meshes"].as_array().unwrap();
    let names: Vec<&str> = meshes[0]["extras"]["targetNames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n.as_str().unwrap())
        .collect();
    let nodes = f.text["nodes"].as_array().unwrap();
    let body = nodes.iter().find(|n| n["name"] == "body").unwrap();
    let body = &meshes[body["mesh"].as_u64().unwrap() as usize];
    let heads = &meshes[0]["primitives"].as_array().unwrap()[..2];
    let worn = body["primitives"].as_array().unwrap();
    // Each point goes with three points of the body that are around it.
    for v in heads.iter().chain(worn) {
        let (places, links) = (
            f.places(&v["attributes"]["POSITION"]),
            f.links(&v["attributes"]["_LIVE"]),
        );
        assert_eq!(places.len(), links.len());
        let mut off: Vec<f32> = places
            .iter()
            .zip(&links)
            .filter(|(_, l)| l[0] != NONE)
            .map(|(q, l)| {
                let on: Vec<[f32; 6]> = live
                    .places
                    .iter()
                    .map(|q| [q[0], q[1], q[2], 0.0, 0.0, 0.0])
                    .collect();
                let o = if l[..3].iter().all(|i| usize::from(*i) < on.len()) {
                    linked(*l, &on)
                } else {
                    [9.0; 6]
                };
                far(*q, [o[0], o[1], o[2]])
            })
            .take(4000)
            .collect();
        off.sort_by(f32::total_cmp);
        if let Some(most) = off.get(off.len() * 9 / 10) {
            assert!(*most < 0.03, "a point {most} m from those it goes with");
        }
    }
    for (k, way) in live.ways.iter().enumerate() {
        let one: Vec<f32> = (0..live.ways.len())
            .map(|j| f32::from(u8::from(j == k)))
            .collect();
        let by = live.moved(&[], &one);
        // Its soles stay on the ground, and its belly says which way it went.
        let low = |more: bool| {
            live.places
                .iter()
                .zip(&by)
                .map(|(q, d)| q[1] + if more { d[1] + way.lift } else { 0.0 })
                .fold(f32::MAX, f32::min)
        };
        assert!(
            (low(true) - low(false)).abs() < 0.003,
            "{}: {} m over the ground",
            way.name,
            low(true) - low(false)
        );
        let navel = 0.6 * live.places.iter().map(|q| q[1]).fold(0.0, f32::max) / 0.87;
        let deep = |more: f32| {
            let z = live
                .places
                .iter()
                .zip(&by)
                .filter(|(q, _)| (q[1] - navel).abs() < 0.03 && q[0].abs() < 0.05)
                .map(|(q, d)| q[2] + d[2] * more);
            let (a, b) = z.fold((f32::MAX, f32::MIN), |(a, b), z| (a.min(z), b.max(z)));
            b - a
        };
        let more = deep(1.0) - deep(0.0);
        match way.name.as_str() {
            "heavier" => assert!((0.02..0.12).contains(&more), "a belly {more} m deeper"),
            "lighter" => assert!((-0.06..-0.005).contains(&more), "a belly {more} m deeper"),
            _ => assert!(more.abs() < 0.03, "a belly {more} m deeper"),
        }
        // Where the skin of the head ends on the body's, the two go together.
        let skin = &worn[0]["attributes"];
        let (on, links) = (f.places(&skin["POSITION"]), f.links(&skin["_LIVE"]));
        let name = format!("{WAY}{}", way.name);
        let target = names.iter().position(|n| *n == name).unwrap();
        let (mut many, mut worst) = (0, 0.0f32);
        for v in heads {
            let (places, l) = (
                f.places(&v["attributes"]["POSITION"]),
                f.links(&v["attributes"]["_LIVE"]),
            );
            let adds = f.adds(&v["targets"][target]["POSITION"], places.len());
            let up = p.body.as_ref().unwrap().lift;
            let line = p.body.as_ref().unwrap().line;
            let seam = |q: [f32; 3]| {
                this_3d_people::body::seam(glam::Vec3::new(q[0], q[1] - up, q[2]), &line)
            };
            // (What the points of the body say of the head is nearly all there is to say: else they do not go with its skin.)
            let more = (0..places.len())
                .filter(|i| l[*i][0] != NONE && seam(places[*i]) > 0.75)
                .map(|i| far(adds[i], [0.0; 3]))
                .fold(0.0, f32::max);
            assert!(
                more < 0.008,
                "{}: {more} m that the body does not say",
                way.name
            );
            for i in 0..places.len() {
                let q = places[i];
                let w = seam(q);
                if !(0.70..0.84).contains(&w) || i % 3 != 0 {
                    continue;
                }
                let (near, d) = (0..on.len())
                    .map(|j| (j, far(on[j], q)))
                    .min_by(|a, b| a.1.total_cmp(&b.1))
                    .unwrap();
                if d > 0.004 {
                    continue;
                }
                let (a, b) = (linked(l[i], &by), linked(links[near], &by));
                many += 1;
                worst = worst.max(far(
                    std::array::from_fn(|k| a[k] + adds[i][k]),
                    [b[0], b[1], b[2]],
                ));
            }
        }
        assert!(
            many > 6,
            "{}: {many} points where the two skins meet",
            way.name
        );
        assert!(
            worst < 0.0035,
            "{}: the two skins part by {worst} m",
            way.name
        );
    }
}

/// How far the nearest place of a skin is under a point, along the way it looks there.
fn over(skin: &this_3d_people::person::Mesh, all: &[[u32; 3]], q: glam::Vec3) -> f32 {
    let near: Vec<[u32; 3]> = all
        .iter()
        .filter(|t| skin.places[t[0] as usize].distance_squared(q) < 0.03f32.powi(2))
        .copied()
        .collect();
    this_3d_people::body::upon(skin, &near, q).map_or(f32::MAX, |(on, n)| (q - on).dot(n))
}

/// A woman in a sports top and leggings, with her hair.
fn sporty() -> &'static (Design, Person) {
    static ONCE: std::sync::OnceLock<(Design, Person)> = std::sync::OnceLock::new();
    ONCE.get_or_init(|| {
        let d = Design::read(
            r#"{ "seed": 31, "sex": "woman", "age": 26, "height": 1.72, "hair": { "top": 0.42, "sides": 0.4, "curl": 0.16 }, "wears": { "top": "sports top", "bottom": "leggings", "shoes": "none" } }"#,
        )
        .unwrap();
        let p = make(
            &d.genes,
            &d.wears,
            Finish {
                side: 512,
                rounds: 0,
                hair: 0.5,
                close: false,
                body: true,
            },
        );
        (d, p)
    })
}

#[test]
fn what_is_worn_close_is_cut_to_a_pattern_and_lies_on_the_skin() {
    // A flat span looks plausible on a shallow fold. Stretch the actual
    // pattern across a 20 mm hollow so a top that bridges it cannot pass.
    use glam::Vec3;
    use this_3d_people::{close, frame::Follows, person::Mesh};
    let patch = Mesh {
        places: vec![
            Vec3::new(-0.04, 1.235, 0.110),
            Vec3::new(0.04, 1.235, 0.110),
            Vec3::new(0.04, 1.265, 0.110),
            Vec3::new(-0.04, 1.265, 0.110),
            Vec3::new(0.0, 1.250, 0.090),
        ],
        normals: vec![Vec3::Z; 5],
        indices: vec![0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4],
        ..Default::default()
    };
    let fitted = close::put(
        close::Piece::Top { under: 1.18 },
        Vec3::ONE,
        &close::On {
            skin: &patch,
            follows: &[Follows::of(vec![(0, 1.0)]); 5],
            mean: &patch.places,
            fat: 0.005,
            over: None,
            side: 32,
            seed: 31,
        },
        |_, _, _, _| 1.0,
    );
    let centre = fitted
        .mesh
        .places
        .iter()
        .find(|p| p.x.abs() < 1e-5)
        .expect("top covers the centre");
    let gap = centre.z - patch.places[4].z;
    assert!((0.002..0.010).contains(&gap), "centre gap {gap} m");

    let (d, p) = sporty();
    let body = p.body.as_ref().unwrap();
    let skin = &body.skin.0;
    let (far, all) = &body.close;
    let of = |n: &str| body.worn.iter().find(|w| w.name == n).unwrap();
    let (top, legs) = (of("sports top"), of("leggings"));
    // It is over the skin everywhere, by its own thickness at least, and nowhere like a tent.
    for w in [top, legs] {
        // (But in the crease of an armpit, where an arm that hangs lies on it, and either side is as good as the other.)
        let high: Vec<f32> = w
            .mesh
            .places
            .iter()
            .step_by(23)
            .filter(|q| !(q.x.abs() > 0.10 && q.y < -0.30 && q.y > -0.37))
            .map(|q| over(skin, all, *q))
            .collect();
        let under = high.iter().filter(|h| **h < -0.0004).count();
        assert!(
            under * 200 < high.len(),
            "{} of {} points of the {} are in the skin",
            under,
            high.len(),
            w.name
        );
        assert!(high.iter().all(|h| *h < 0.034), "a {} off the skin", w.name);
        let maps = w.maps.as_ref().unwrap();
        // It is drawn: its picture has more than one colour, and its relief is not flat.
        let plain = maps
            .normal
            .pixels()
            .filter(|p| p.0[0].abs_diff(128) > 6)
            .count();
        assert!(plain > 500, "a {} without a thread", w.name);
    }
    // Its hands are out of it, and it goes from the waist to the ankle.
    let sole = skin.places.iter().map(|q| q.y).fold(f32::MAX, f32::min);
    let hips = body.joints[this_3d_people::frame::joint("l_upleg")];
    let tall = d.genes.build.height;
    let ends = |w: &this_3d_people::fabric::Worn| {
        w.mesh
            .places
            .iter()
            .fold((f32::MAX, f32::MIN, 0.0f32), |(a, b, x), q| {
                (a.min(q.y), b.max(q.y), x.max(q.x.abs()))
            })
    };
    let (low, high, wide) = ends(legs);
    assert!(wide < 0.24, "leggings {wide} m from the middle");
    assert!(
        (0.03..0.08).contains(&((low - sole) / tall)),
        "{low} {sole}"
    );
    assert!(
        (0.57..0.68).contains(&((high - sole) / tall)),
        "{high} {sole}"
    );
    // Each breast is held on its own side: between them the top comes back towards the breastbone.
    let front = |x: f32| {
        top.mesh
            .places
            .iter()
            .filter(|q| (q.x.abs() - x).abs() < 0.012 && q.y > hips.y + 0.2)
            .map(|q| q.z)
            .fold(f32::MIN, f32::max)
    };
    let back = front(0.095) - front(0.0);
    assert!(
        (0.004..0.05).contains(&back),
        "{back} m between two breasts"
    );
    // No two pieces of its pattern are on the same place of the picture.
    for w in [top, legs] {
        const SIDE: usize = 400;
        let mut on = vec![0u8; SIDE * SIDE];
        for t in w.mesh.indices.as_chunks::<3>().0.iter() {
            let [a, b, c] = [t[0], t[1], t[2]].map(|i| w.mesh.uv[i as usize] * SIDE as f32);
            assert!(a.min(b).min(c).min_element() >= 0.0);
            assert!(a.max(b).max(c).max_element() <= SIDE as f32);
            let det = (b - a).perp_dot(c - a);
            if det.abs() < 1e-6 {
                continue;
            }
            let (low, high) = (a.min(b).min(c).floor(), a.max(b).max(c).ceil());
            for y in low.y as usize..(high.y as usize).min(SIDE) {
                for x in low.x as usize..(high.x as usize).min(SIDE) {
                    let q = glam::Vec2::new(x as f32 + 0.5, y as f32 + 0.5) - a;
                    let u = q.perp_dot(c - a) / det;
                    let v = (b - a).perp_dot(q) / det;
                    if u > 0.0 && v > 0.0 && u + v < 1.0 {
                        on[y * SIDE + x] += 1;
                    }
                }
            }
        }
        let (some, twice) = (
            on.iter().filter(|n| **n > 0).count(),
            on.iter().filter(|n| **n > 1).count(),
        );
        assert!(
            some > 20_000 && twice * 100 < some,
            "{twice} of {some} twice"
        );
    }
    // What it covers well is not drawn; and the edge that it has is the one that was cut.
    let hidden = all.len() - skin.indices.len() / 3;
    assert!(
        hidden * 6 > all.len(),
        "{hidden} hidden triangles of {}",
        all.len()
    );
    assert_eq!(far.len(), skin.places.len());
}

/// Trousers go around hips as a tailor cuts them: at no height do they stand off a side by more than two fingers, however small the waist is.
#[test]
fn trousers_follow_the_hips() {
    let off = off_the_hips(
        r#""seed": 31, "sex": "woman", "age": 26, "height": 1.72, "build": { "waist": -1.0, "hips": 0.8 }"#,
    );
    assert!(off < 0.030, "{off} m off a hip");
}

/// Heavy thighs touch, far under the crotch: what is measured from there is cut a hand too long, and stands out at both sides like what one rides in.
#[test]
fn trousers_follow_heavy_thighs() {
    let off = off_the_hips(
        r#""seed": 49, "sex": "man", "age": 60, "height": 1.76, "build": { "weight": 1.9, "muscle": 0.5 }"#,
    );
    assert!(off < 0.045, "{off} m off a thigh");
}

/// How far jeans stand off someone at the most, at their side, from over the hips to the middle of the thigh.
fn off_the_hips(who: &str) -> f32 {
    let [p, bare] = ["jeans", "briefs"].map(|b| {
        made(&format!(
            r#"{{ {who}, "wears": {{ "top": "tank top", "bottom": "{b}", "shoes": "none" }} }}"#
        ))
        .1
    });
    let (body, skin) = (p.body.as_ref().unwrap(), bare.body.as_ref().unwrap());
    let cloth = &body.worn.iter().find(|w| w.name == "jeans").unwrap().mesh;
    let hip = skin.joints[this_3d_people::frame::joint("l_upleg")];
    let arms = ["l_uparm", "l_lowarm", "l_wrist"].map(this_3d_people::frame::joint);
    let own: Vec<glam::Vec3> = skin
        .skin
        .0
        .places
        .iter()
        .zip(&skin.skin.1)
        // (Nor the bones inside an arm, nor its fingers: what hangs beside a hip is no wider hip.)
        .filter(|(q, f)| {
            let of_arm = |j: usize| {
                let mut j = this_3d_people::frame::limb(j);
                while j > 0 && !arms.contains(&j) {
                    j = this_3d_people::frame::JOINTS[j].1;
                }
                j > 0
            };
            q.x > 0.0 && f.iter().all(|(j, w)| w < 0.05 || !of_arm(j))
        })
        .map(|(q, _)| *q)
        .filter(|q| q.x < 0.26)
        .collect();
    let wide = |v: &[glam::Vec3], y: f32| {
        v.iter()
            .filter(|q| (q.y - y).abs() < 0.008)
            .map(|q| q.x)
            .fold(0.0f32, f32::max)
    };
    let mut worst = 0.0f32;
    for k in 0..26 {
        let y = hip.y + 0.09 - 0.016 * k as f32;
        let (a, b) = (wide(&cloth.places, y), wide(&own, y));
        println!(
            "{:.2}: {:.1} cm of cloth over {:.1}",
            y - hip.y,
            a * 100.0,
            b * 100.0
        );
        worst = worst.max(a - b);
    }
    worst
}

/// Between two breasts that are large and close, a top lies near the breastbone; it does not go across from one to the other as a cloth tied around a chest would.
#[test]
fn between_two_breasts_what_is_worn_comes_back_to_the_skin() {
    let (_, p) = made(
        r#"{ "seed": 31, "sex": "woman", "age": 26, "height": 1.72, "build": { "bust": 3.0, "set": -1.8 }, "wears": { "top": "sports top", "bottom": "leggings", "shoes": "none" } }"#,
    );
    let body = p.body.as_ref().unwrap();
    let (skin, all) = (&body.skin.0, &body.close.1);
    let top = body.worn.iter().find(|w| w.name == "sports top").unwrap();
    let off = top
        .mesh
        .places
        .iter()
        .filter(|q| q.x.abs() < 0.012 && q.z > 0.0 && q.y > -0.45)
        .map(|q| over(skin, all, *q))
        .fold(0.0f32, f32::max);
    assert!((0.002..0.0125).contains(&off), "{off} m off the breastbone");
}

#[test]
fn a_person_who_is_looked_at_has_each_of_its_hairs() {
    let (d, p) = sporty();
    assert!(d.genes.hair.top > 0.3);
    let f = this_3d_people::glb::write_as(p, &[], this_3d_people::glb::Form::Lead).unwrap();
    let n = u32::from_le_bytes(f[12..16].try_into().unwrap()) as usize;
    let f = File {
        text: serde_json::from_slice(&f[20..20 + n]).unwrap(),
        bytes: f[28 + n..].to_vec(),
    };
    let mesh = f.text["meshes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["extras"]["this"]["meches"].is_array())
        .unwrap();
    let set = &mesh["extras"]["this"]["meches"][0];
    let points = set["noeuds"].as_u64().unwrap() as usize;
    let of = |k: &str| &f.text["accessors"][set[k].as_u64().unwrap() as usize];
    let (nodes, tints) = (of("points"), of("teintes"));
    let many = tints["count"].as_u64().unwrap() as usize;
    assert!(many >= 10_000 && nodes["count"].as_u64().unwrap() as usize == many * points);
    let size = set["grand"].as_f64().unwrap() as f32;
    let low = glam::Vec3::from_array(std::array::from_fn(|k| {
        set["de"][k].as_f64().unwrap() as f32
    }));
    let read: Vec<(glam::Vec3, f32)> = f
        .view(&nodes["bufferView"])
        .as_chunks::<8>()
        .0
        .iter()
        .map(|b| {
            let x: [f32; 4] = std::array::from_fn(|k| {
                f32::from(u16::from_le_bytes([b[2 * k], b[2 * k + 1]])) / 65535.0
            });
            (glam::Vec3::new(x[0], x[1], x[2]) * size + low, x[3])
        })
        .collect();
    let hairs: Vec<&[(glam::Vec3, f32)]> = read.chunks_exact(points).collect();
    // Each grows from the head, falls, and is as long as it was asked, more or less.
    let crown = hairs.iter().map(|h| h[0].0.y).fold(f32::MIN, f32::max);
    let long =
        |h: &[(glam::Vec3, f32)]| -> f32 { h.windows(2).map(|w| w[0].0.distance(w[1].0)).sum() };
    assert!(
        hairs.iter().all(|h| h[0].0.y > crown - 0.22),
        "a hair that grows from a shoulder"
    );
    let fall = hairs
        .iter()
        .filter(|h| h[points - 1].0.y < h[0].0.y)
        .count();
    assert!(fall * 100 > many * 97, "{fall} of {many} fall");
    let mean = hairs.iter().map(|h| long(h)).sum::<f32>() / many as f32;
    assert!(
        (0.5..1.05).contains(&(mean / d.genes.hair.top)),
        "{mean} m long"
    );
    // Each has beside it, a few millimetres off, those between which the ones that are not told go.
    let beside = f.view(&of("voisins")["bufferView"]);
    let near = (0..many)
        .filter(|h| {
            let b = &beside[4 * h..4 * h + 4];
            let j = usize::from(u16::from_le_bytes([b[0], b[1]]));
            j != *h && hairs[j][0].0.distance(hairs[*h][0].0) < 0.006
        })
        .count();
    assert!(near * 100 > many * 80, "{near} of {many} have neighbours");
    // What lies on a shoulder goes with it, or with the arm; what is at a root goes with the head.
    let borne = f.view(&of("suit")["bufferView"]);
    let lies = |i: usize| -> f32 {
        borne[4 * i..4 * i + 3]
            .iter()
            .map(|x| f32::from(*x) / 255.0)
            .sum()
    };
    let (mut on, mut with) = (0, 0);
    for (i, (q, _)) in read.iter().enumerate() {
        if i % points == 0 {
            assert!(lies(i) < 0.05, "a root that does not go with the head");
        }
        // (Over a shoulder: out from the neck, and a hand under the jaw.)
        if q.x.abs() > 0.10 && q.x.abs() < 0.17 && (crown - q.y - 0.32).abs() < 0.03 {
            on += 1;
            with += usize::from(borne[4 * i + 1] > 40 || borne[4 * i + 2] > 40);
        }
    }
    println!("{with} of {on} points over the shoulders go with them");
    assert!(on < 200 || with * 100 > on * 30, "{with} of {on}");
    // None of them is broken: one goes on as it went.
    let bent = hairs
        .iter()
        .filter(|h| {
            h.windows(3)
                .any(|w| (w[1].0 - w[0].0).angle_between(w[2].0 - w[1].0) > 1.9)
        })
        .count();
    assert!(bent * 100 < many, "{bent} broken hairs");
    // The first of them are a fair sample of all.
    let middle = |h: &[&[(glam::Vec3, f32)]]| {
        h.iter()
            .flat_map(|h| h.iter())
            .map(|q| q.0)
            .sum::<glam::Vec3>()
            / (h.len() * points) as f32
    };
    let off = middle(&hairs[..many / 20]).distance(middle(&hairs));
    assert!(off < 0.006, "the first ones are {off} m off");
    // A root is in the shade of the others, and hair on the outside sees the sky.
    let mut roots: Vec<f32> = hairs.iter().map(|h| h[1].1).collect();
    let mut out: Vec<f32> = read.iter().map(|q| q.1).collect();
    roots.sort_by(f32::total_cmp);
    out.sort_by(f32::total_cmp);
    assert!(
        roots[many / 2] < 0.6 * out[out.len() * 95 / 100],
        "{} {}",
        roots[many / 2],
        out[out.len() * 95 / 100]
    );
}

/// Clothes are put on a body: they do not make it. Of the same person in briefs and in a shirt and jeans, all that is seen of both is the same skin, to a quarter of a millimetre. (An
/// elastic that drew in what was under it swelled a hip, and what was seen then was neither the hip nor the garment.)
#[test]
fn what_is_worn_changes_nothing_of_a_body() {
    let of = |wears: &str| {
        made(&format!(
            r#"{{ "seed": 23, "sex": "man", "age": 33, "build": {{ "weight": 0.6 }}, "wears": {{ {wears}, "apart": true }} }}"#
        ))
        .1
    };
    let bare = of(r#""top": "none", "bottom": "briefs", "shoes": "none""#);
    let dressed = of(r#""top": "t-shirt", "bottom": "shorts", "shoes": "none""#);
    let (a, b) = (bare.body.as_ref().unwrap(), dressed.body.as_ref().unwrap());
    let all: Vec<[u32; 3]> = a
        .skin
        .0
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    let cloth = this_3d_people::rays::Tree::new(
        b.worn
            .iter()
            .flat_map(|w| {
                let t = w.mesh.indices.as_chunks::<3>().0;
                t.iter().map(|t| t.map(|i| w.mesh.places[i as usize]))
            })
            .collect(),
    );
    let worn: Vec<glam::Vec3> = b
        .worn
        .iter()
        .flat_map(|w| w.mesh.places.iter().copied())
        .collect();
    let (mut many, mut worst) = (0, 0.0f32);
    for (q, n) in b.skin.0.places.iter().zip(&b.skin.0.normals).step_by(37) {
        // (What is under a cloth goes in a little, where nobody sees it, and one sees it there from under a wide hem; and the head has its own.)
        if q.y > -0.25
            || cloth.hit(*q, *n, 0.10).is_some()
            || cloth.hit(*q, -*n, 0.012).is_some()
            || worn.iter().any(|w| w.distance_squared(*q) < 0.07 * 0.07)
        {
            continue;
        }
        let (on, _) = this_3d_people::body::upon(&a.skin.0, &all, *q).unwrap();
        many += 1;
        worst = worst.max(on.distance(*q));
    }
    println!(
        "{many} points of skin that both show: {:.2} mm apart at the most",
        worst * 1000.0
    );
    assert!(many > 100, "{many}");
    assert!(worst < 0.000_25, "{worst} m");
}
