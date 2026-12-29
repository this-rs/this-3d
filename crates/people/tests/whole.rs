//! Someone whole: looked at from all around, standing and walking; and dressed in clothes that were made apart.
use serde_json::Value;
use std::sync::OnceLock;
use this_3d_people::design::Design;
use this_3d_people::inspect::{Fault, Kind, Someone};
use this_3d_people::wardrobe;

const SHEET: &str = r#""seed": 31, "sex": "woman", "age": 26, "height": 1.74, "hair": { "top": 0.3, "sides": 0.28, "curl": 0.2 }, "for": "lead""#;

fn made(wears: &str) -> Vec<u8> {
    let mut d = Design::read(&format!("{{ {SHEET}, \"wears\": {wears} }}")).unwrap();
    // (Its shape is what is looked at: its pictures are small.)
    d.finish.side = 256;
    d.file().unwrap()
}
fn bare() -> &'static [u8] {
    static ONE: OnceLock<Vec<u8>> = OnceLock::new();
    ONE.get_or_init(|| made("\"nothing\""))
}
fn faults(file: &[u8]) -> Vec<Fault> {
    let who = Someone::read(file).unwrap();
    let walk: Vec<_> = (0..4).map(|k| who.stride(k as f32 / 4.0)).collect();
    who.faults(&walk)
}

/// A file that is open: what it says, and its numbers.
struct Open {
    text: Value,
    bin: Vec<u8>,
}
/// The hairs of a file: where they begin in it, how many points each has, where each grows, and the side of the cube they are parts of (metres).
struct Hairs {
    at: usize,
    each: usize,
    roots: Vec<[i32; 3]>,
    side: f64,
}
impl Hairs {
    fn cm(&self, x: f64) -> i32 {
        (x * 0.01 / self.side * 65535.0) as i32
    }
    fn near(&self, a: [i32; 3], b: [i32; 3], cm: f64) -> bool {
        (0..3)
            .map(|k| f64::from(a[k] - b[k]).powi(2))
            .sum::<f64>()
            .sqrt()
            < f64::from(self.cm(cm))
    }
}
impl Open {
    fn of(file: &[u8]) -> Self {
        let n = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
        Self {
            text: serde_json::from_slice(&file[20..20 + n]).unwrap(),
            bin: file[28 + n..].to_vec(),
        }
    }
    fn closed(&self) -> Vec<u8> {
        let mut text = serde_json::to_vec(&self.text).unwrap();
        while !text.len().is_multiple_of(4) {
            text.push(b' ');
        }
        let mut f = Vec::new();
        for x in [
            0x4654_6C67u32,
            2,
            (28 + text.len() + self.bin.len()) as u32,
            text.len() as u32,
            0x4E4F_534A,
        ] {
            f.extend(x.to_le_bytes());
        }
        f.extend(&text);
        f.extend((self.bin.len() as u32).to_le_bytes());
        f.extend(0x004E_4942u32.to_le_bytes());
        f.extend(&self.bin);
        f
    }
    fn point(&self, h: &Hairs, i: usize, n: usize) -> [i32; 3] {
        std::array::from_fn(|k| {
            let b = h.at + 8 * (i * h.each + n) + 2 * k;
            i32::from(u16::from_le_bytes([self.bin[b], self.bin[b + 1]]))
        })
    }
    fn hairs(&self) -> Hairs {
        let set = self.text["meshes"]
            .as_array()
            .unwrap()
            .iter()
            .find_map(|m| m.pointer("/extras/this/meches/0"))
            .unwrap();
        let each = set["noeuds"].as_u64().unwrap() as usize;
        let (at, many, _) = self.numbers(&set["points"]);
        let mut h = Hairs {
            at,
            each,
            roots: Vec::new(),
            side: set["grand"].as_f64().unwrap(),
        };
        h.roots = (0..many / each).map(|i| self.point(&h, i, 0)).collect();
        h
    }
    fn part(&self, matter: &str) -> &Value {
        let named = |p: &Value| {
            self.text["materials"][p["material"].as_u64().unwrap() as usize]["name"] == matter
        };
        self.text["meshes"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|m| m["primitives"].as_array().unwrap())
            .find(|p| named(p))
            .unwrap()
    }
    /// Where the numbers of an accessor begin, and how many things it tells.
    fn numbers(&self, i: &Value) -> (usize, usize, u64) {
        let a = &self.text["accessors"][i.as_u64().unwrap() as usize];
        let v = &self.text["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let n = |v: &Value| v.as_u64().unwrap_or(0);
        (
            (n(&v["byteOffset"]) + n(&a["byteOffset"])) as usize,
            n(&a["count"]) as usize,
            n(&a["componentType"]),
        )
    }
    fn places(&self, matter: &str) -> Vec<[f32; 3]> {
        let (at, many, kind) = self.numbers(&self.part(matter)["attributes"]["POSITION"]);
        assert_eq!(kind, 5126);
        (0..many)
            .map(|i| {
                std::array::from_fn(|k| {
                    let b = at + 12 * i + 4 * k;
                    f32::from_le_bytes(self.bin[b..b + 4].try_into().unwrap())
                })
            })
            .collect()
    }
    fn move_all(&mut self, matter: &str, by: [f32; 3]) {
        let (at, _, _) = self.numbers(&self.part(matter)["attributes"]["POSITION"]);
        for (i, p) in self.places(matter).into_iter().enumerate() {
            for k in 0..3 {
                let b = at + 12 * i + 4 * k;
                self.bin[b..b + 4].copy_from_slice(&(p[k] + by[k]).to_le_bytes());
            }
        }
    }
    /// Takes out of a part the triangles that are within a few centimetres of a place.
    fn torn(&mut self, matter: &str, at: [f32; 3], far: f32) {
        let places = self.places(matter);
        let (from, many, kind) = self.numbers(&self.part(matter)["indices"]);
        let wide = if kind == 5123 { 2 } else { 4 };
        let read = |bin: &[u8], i: usize| -> usize {
            let b = &bin[from + wide * i..];
            if wide == 2 {
                usize::from(u16::from_le_bytes([b[0], b[1]]))
            } else {
                u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize
            }
        };
        let mut gone = 0;
        for t in 0..many / 3 {
            let near = (0..3).all(|c| {
                let q = places[read(&self.bin, 3 * t + c)];
                (0..3).map(|k| (q[k] - at[k]).powi(2)).sum::<f32>() < far * far
            });
            if near {
                gone += 1;
                let first = self.bin[from + wide * 3 * t..][..wide].to_vec();
                for c in 1..3 {
                    self.bin[from + wide * (3 * t + c)..][..wide].copy_from_slice(&first);
                }
            }
        }
        assert!(gone > 8, "{gone} triangles there");
    }
}

/// Nobody who is made has a fault that shows; and one who is given a fault is found out, whatever it is.
#[test]
fn whoever_is_whole_is_found_so_and_each_fault_is_named() {
    let whole = faults(bare());
    assert!(
        whole.is_empty(),
        "{}",
        whole.iter().map(|f| format!("{f}\n")).collect::<String>()
    );
    let named = |change: &dyn Fn(&mut Open), kind: Kind| {
        let mut f = Open::of(bare());
        change(&mut f);
        let found = faults(&f.closed());
        assert!(
            found.iter().any(|f| f.kind == kind),
            "{kind:?} is not among {}",
            found.iter().map(|f| format!("{f}\n")).collect::<String>()
        );
    };
    let belly = {
        let f = Open::of(bare());
        let hips = f
            .places("briefs")
            .iter()
            .map(|q| q[1])
            .fold(f32::MIN, f32::max);
        f.places("body")
            .into_iter()
            .filter(|q| (q[1] - hips - 0.05).abs() < 0.01 && q[0].abs() < 0.02)
            .max_by(|a, b| a[2].total_cmp(&b[2]))
            .unwrap()
    };
    // A belly that is open, two fingers wide.
    named(&|f| f.torn("body", belly, 0.025), Kind::Hole);
    // A head put on its neck four millimetres too far forward.
    named(
        &|f| {
            for m in ["face", "head"] {
                f.move_all(m, [0.0, 0.0, 0.004]);
            }
        },
        Kind::Step,
    );
    // A forearm held in, and the hand with it: into the thigh.
    named(
        &|f| {
            let all = f.text["nodes"].as_array_mut().unwrap();
            let n = all.iter_mut().find(|n| n["name"] == "LeftForeArm").unwrap();
            let x = n["translation"][0].as_f64().unwrap();
            n["translation"][0] = (x - 0.07).into();
        },
        Kind::Inside,
    );
    // The hair that goes over the top of a head, cut to the skin.
    named(
        &|f| {
            let h = f.hairs();
            let high = h.roots.iter().map(|r| r[1]).max().unwrap();
            let top: Vec<&[i32; 3]> = h.roots.iter().filter(|r| r[1] > high - h.cm(1.0)).collect();
            let mean = |k: usize| top.iter().map(|r| r[k]).sum::<i32>() / top.len() as i32;
            let middle = [mean(0), high, mean(2)];
            for i in 0..h.roots.len() {
                if (0..h.each).any(|n| h.near(f.point(&h, i, n), middle, 3.5)) {
                    let from = h.at + 8 * i * h.each;
                    let root = f.bin[from..from + 8].to_vec();
                    for n in 1..h.each {
                        f.bin[from + 8 * n..from + 8 * n + 8].copy_from_slice(&root);
                    }
                }
            }
        },
        Kind::Bald,
    );
    // A place at the back of it, two centimetres and a half wide, where none grows: what grows higher hides it, until it moves.
    named(
        &|f| {
            let h = f.hairs();
            let high = h.roots.iter().map(|r| r[1]).max().unwrap();
            let back = *h
                .roots
                .iter()
                .filter(|r| (r[1] - high + h.cm(9.0)).abs() < h.cm(0.5))
                .min_by_key(|r| r[2])
                .unwrap();
            let long = 8 * h.each;
            let other = (0..h.roots.len())
                .find(|i| !h.near(h.roots[*i], back, 4.0))
                .unwrap();
            let other = f.bin[h.at + long * other..h.at + long * (other + 1)].to_vec();
            for i in (0..h.roots.len()).filter(|i| h.near(h.roots[*i], back, 1.25)) {
                f.bin[h.at + long * i..h.at + long * (i + 1)].copy_from_slice(&other);
            }
        },
        Kind::Bald,
    );
}

/// Clothes are made apart, for someone who has none on; and once they are on, nothing shows of that.
#[test]
fn clothes_are_made_apart_and_put_on() {
    let apart =
        made(r#"{ "top": "long sleeves", "bottom": "jeans", "shoes": "boots", "apart": true }"#);
    let clothes = wardrobe::clothes(&apart).unwrap();
    let matters = |f: &[u8]| -> Vec<String> {
        let t = Open::of(f).text;
        t["materials"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["name"].as_str().unwrap().to_owned())
            .collect()
    };
    let has = |f: &[u8], n: &str| matters(f).iter().any(|m| m == n);
    assert!(has(&clothes, "jeans") && has(&clothes, "boots") && !has(&clothes, "face"));
    assert!(
        clothes.len() * 2 < apart.len() * 3 && clothes.len() < bare().len(),
        "{} and {}",
        clothes.len(),
        apart.len()
    );
    let dressed = wardrobe::dress(bare(), &clothes).unwrap();
    assert!(has(&dressed, "face") && has(&dressed, "jeans") && !has(&dressed, "briefs"));
    let found = faults(&dressed);
    assert!(
        found.is_empty(),
        "{}",
        found.iter().map(|f| format!("{f}\n")).collect::<String>()
    );
    // (It plays what they played.)
    let (own, one) = (Open::of(bare()).text, Open::of(&dressed).text);
    assert_eq!(
        own["animations"].as_array().unwrap().len(),
        one["animations"].as_array().unwrap().len()
    );
    for a in one["animations"].as_array().unwrap() {
        for c in a["channels"].as_array().unwrap() {
            let n = c["target"]["node"].as_u64().unwrap() as usize;
            assert!(n < one["nodes"].as_array().unwrap().len());
        }
    }
    // What was not made to be put on by someone else is refused, not put on askew.
    let not = made(r#"{ "top": "t-shirt", "bottom": "jeans", "shoes": "boots" }"#);
    assert!(wardrobe::dress(bare(), &wardrobe::clothes(&not).unwrap()).is_err());
}
