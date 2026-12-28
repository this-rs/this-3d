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
            .chunks_exact(12)
            .map(|b| [f(&b[..4]), f(&b[4..8]), f(&b[8..])])
            .collect()
    }
    fn links(&self, i: &serde_json::Value) -> Vec<[u16; 4]> {
        self.view(&self.reads(i)["bufferView"])
            .chunks_exact(8)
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
                .chunks_exact(2)
                .map(|b| usize::from(u16::from_le_bytes([b[0], b[1]])))
                .collect()
        } else {
            self.view(&s["indices"]["bufferView"])
                .chunks_exact(4)
                .map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize)
                .collect()
        };
        for (i, b) in at
            .into_iter()
            .zip(self.view(&s["values"]["bufferView"]).chunks_exact(6))
        {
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
            let seam =
                |q: [f32; 3]| this_3d_people::body::seam(glam::Vec3::new(q[0], q[1] - up, q[2]));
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
