//! What is wrong with someone, looked for in their file as an engine reads it, and by none of the ways they were made: they are looked at from all around, each pixel is asked
//! what it meets and what is behind it, and what no one ever sees on a person is a fault. A skin seen from its inside is a hole. A skin before the cloth that covers it came
//! through. A lining seen from outside is a cloth that turned over. An arm that is only left through a thigh is in it. Hair that goes into a shirt comes out of it.
//!
//! It knows nothing of what it should find: it does not say that someone looks well, only that nothing of that is there.

use crate::attire::{BOTTOMS, SHOES, TOPS};
use crate::rays::{Tree, each};
use glam::{Mat4, Quat, Vec3};
use serde_json::Value;

/// What a surface is, from the inside out: what is of a higher rank is worn over what is of a lower one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Layer {
    /// Eyes and mouth.
    Within,
    Skin,
    /// What is worn against the skin.
    Close,
    Shoe,
    Bottom,
    Top,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    /// A skin, or a shoe, is seen from its inside.
    Hole,
    /// A cloth shows its lining on its outside.
    Turned,
    /// What is worn, or is, under something is seen before it.
    Through,
    /// Two skins that should go on into one another do not: there is a step between them.
    Step,
    /// A limb is in the body, or in the other one.
    Inside,
    /// A skin is folded on itself, as paper is and flesh is not.
    Crumpled,
    /// A limb is thinner, or thicker, than when it hangs: its bones have crushed it.
    Crushed,
    /// Hair goes through a cloth.
    HairThrough,
    /// Hair stands off the head, by itself.
    HairOff,
    /// Hair grows there, and one sees none.
    Bald,
}

/// Something that no one has.
#[derive(Debug, Clone, PartialEq)]
pub struct Fault {
    pub kind: Kind,
    /// In which pose, by its rank; the first is the one of the file.
    pub pose: usize,
    /// What its face does then: nothing, most often.
    pub doing: String,
    /// Where, in the world (metres), and by which bone.
    pub at: Vec3,
    pub by: String,
    /// What is seen there, and what should have been.
    pub what: (Layer, Layer),
    /// From where it was seen: how far round (0 before them, a quarter turn at their left), and how high (radians).
    pub from: (f32, f32),
    /// How much of it is seen (square millimetres); how deep it goes (millimetres) for a limb, or how much of it is left (of a hundred); how many hairs in a thousand.
    pub much: f32,
}
impl std::fmt::Display for Fault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (a, b) = self.what;
        let what = match self.kind {
            Kind::Hole => format!("a hole of {:.0} mm² in its {a:?}", self.much),
            Kind::Turned => format!("the lining of its {a:?} outside, over {:.0} mm²", self.much),
            Kind::Through => format!("{:.0} mm² of {a:?} through its {b:?}", self.much),
            Kind::Step => format!("a step in its {a:?}, along {:.0} mm", self.much),
            Kind::Inside => format!("a limb {:.0} mm inside its {b:?}", self.much),
            Kind::Crumpled => format!("{:.0} mm² of crumpled {a:?}", self.much),
            Kind::Crushed => format!("a limb that has {:.0} % of its flesh", self.much),
            Kind::HairThrough => format!("{:.1} ‰ of its hair through its {b:?}", self.much),
            Kind::HairOff => format!("hair that stands {:.0} mm off the head", self.much),
            Kind::Bald => format!("{:.0} mm of bare skin where hair grows", self.much),
        };
        write!(
            f,
            "{what}, by {} ({:.2}, {:.2}, {:.2}), pose {}{}, seen from ({:.2}, {:.2})",
            self.by,
            self.at.x,
            self.at.y,
            self.at.z,
            self.pose,
            if self.doing.is_empty() {
                String::new()
            } else {
                format!(" ({})", self.doing)
            },
            self.from.0,
            self.from.1
        )
    }
}

struct Part {
    layer: Layer,
    /// Whether it is the skin of a body, that goes on into that of a head.
    body: bool,
    places: Vec<Vec3>,
    /// (Up to four bones.)
    follows: Vec<[(u16, f32); 4]>,
    triangles: Vec<[u32; 3]>,
    /// Which three points of the body that lives each goes with (`live::link`); empty: none.
    links: Vec<[u16; 4]>,
    /// How far each goes with that flesh.
    holds: Vec<f32>,
    /// Where each point is on its picture.
    on: Vec<glam::Vec2>,
    ways: Vec<Vec<Vec3>>,
}
struct Strands {
    /// Each hair: its points, one hair after the other.
    points: Vec<Vec3>,
    each: usize,
    /// How wide what one of them stands for is (metres).
    wide: Vec<f32>,
}
/// The four nearest things that each pixel meets: how near (the larger, the nearer), and the rank of the triangle.
const DEEP: usize = 4;
struct View {
    w: usize,
    h: usize,
    low: Vec3,
    right: Vec3,
    up: Vec3,
    eye: Vec3,
    met: Vec<[(f32, u32); DEEP]>,
    /// What is wrong there, if something is.
    wrong: Vec<Option<(Kind, Layer, Layer)>>,
}
/// Someone, as their file tells them.
pub struct Someone {
    parts: Vec<Part>,
    /// What its flesh does as its joints turn, if the file says it.
    live: Option<crate::live::Live>,
    hair: Vec<Strands>,
    /// Lashes and brows, where they are blades: their triangles; and how high its eyes are.
    blades: Vec<[Vec3; 3]>,
    eyes: f32,
    /// Two of its triangles (square millimetres), if it is made for a scene: it is looked at from some metres, and what is smaller than they are as it moves is what being light costs.
    light: f32,
    /// Where its lips meet.
    lips: Vec3,
    names: Vec<String>,
    /// What its face can do.
    faces: Vec<String>,
    parents: Vec<Option<usize>>,
    /// Where each bone is, held by the one before it; and the way back from the pose of the file.
    rest: Vec<Vec3>,
    back: Vec<Mat4>,
}

struct Told<'a> {
    text: Value,
    bytes: &'a [u8],
}
impl<'a> Told<'a> {
    fn of(f: &'a [u8]) -> Result<Self, String> {
        let long = |at: usize| -> Option<usize> {
            Some(u32::from_le_bytes(f.get(at..at + 4)?.try_into().ok()?) as usize)
        };
        let n = long(12).ok_or("not a binary glTF")?;
        Ok(Self {
            text: serde_json::from_slice(f.get(20..20 + n).ok_or("cut short")?)
                .map_err(|e| e.to_string())?,
            bytes: f.get(28 + n..).unwrap_or(&[]),
        })
    }
    /// The numbers of an accessor, as they count, and how many each of its elements has.
    fn numbers(&self, i: &Value) -> Result<(Vec<f32>, usize), String> {
        let a = &self.text["accessors"][i.as_u64().ok_or("no accessor")? as usize];
        let wide = match a["type"].as_str() {
            Some("SCALAR") => 1,
            Some("VEC2") => 2,
            Some("VEC3") => 3,
            Some("VEC4") => 4,
            Some("MAT4") => 16,
            _ => return Err("an accessor of no known type".into()),
        };
        let many = a["count"].as_u64().unwrap_or(0) as usize;
        let of = |kind: &Value, view: &Value, start: u64, n: usize| -> Result<Vec<f32>, String> {
            let v = &self.text["bufferViews"][view.as_u64().ok_or("no view")? as usize];
            let from = (v["byteOffset"].as_u64().unwrap_or(0) + start) as usize;
            let kind = kind.as_u64().unwrap_or(0);
            let size = match kind {
                5120 | 5121 => 1,
                5122 | 5123 => 2,
                _ => 4,
            };
            let step = v["byteStride"].as_u64().map_or(size * wide, |s| s as usize);
            let per = if n.is_multiple_of(wide) { wide } else { 1 };
            let mut out = Vec::with_capacity(n);
            for e in 0..n / per {
                for c in 0..per {
                    let at = from + e * step + c * size;
                    let b = self.bytes.get(at..at + size).ok_or("cut short")?;
                    out.push(match kind {
                        5120 => f32::from(b[0] as i8),
                        5121 => f32::from(b[0]),
                        5122 => f32::from(i16::from_le_bytes([b[0], b[1]])),
                        5123 => f32::from(u16::from_le_bytes([b[0], b[1]])),
                        5125 => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32,
                        _ => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
                    });
                }
            }
            Ok(out)
        };
        let full = |kind: &Value| match kind.as_u64() {
            Some(5120) => 127.0,
            Some(5121) => 255.0,
            Some(5122) => 32767.0,
            Some(5123) => 65535.0,
            _ => 1.0,
        };
        let start = a["byteOffset"].as_u64().unwrap_or(0);
        let mut out = if a["bufferView"].is_null() {
            vec![0.0; many * wide]
        } else {
            of(&a["componentType"], &a["bufferView"], start, many * wide)?
        };
        let s = &a["sparse"];
        if !s.is_null() {
            let n = s["count"].as_u64().unwrap_or(0) as usize;
            let v = &s["values"];
            let new = of(
                &a["componentType"],
                &v["bufferView"],
                v["byteOffset"].as_u64().unwrap_or(0),
                n * wide,
            )?;
            // (Which ones: whole numbers, side by side.)
            let k = &s["indices"];
            let view =
                &self.text["bufferViews"][k["bufferView"].as_u64().ok_or("no view")? as usize];
            let from = (view["byteOffset"].as_u64().unwrap_or(0)
                + k["byteOffset"].as_u64().unwrap_or(0)) as usize;
            for e in 0..n {
                let at = if k["componentType"] == 5123 {
                    let b = self
                        .bytes
                        .get(from + 2 * e..from + 2 * e + 2)
                        .ok_or("cut short")?;
                    usize::from(u16::from_le_bytes([b[0], b[1]]))
                } else {
                    let b = self
                        .bytes
                        .get(from + 4 * e..from + 4 * e + 4)
                        .ok_or("cut short")?;
                    u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize
                };
                out.get_mut(at * wide..(at + 1) * wide)
                    .ok_or("a sparse point of no element")?
                    .copy_from_slice(&new[e * wide..(e + 1) * wide]);
            }
        }
        if a["normalized"] == true {
            let k = 1.0 / full(&a["componentType"]);
            out.iter_mut().for_each(|x| *x = (*x * k).max(-1.0));
        }
        Ok((out, wide))
    }
    fn places(&self, i: &Value) -> Result<Vec<Vec3>, String> {
        let (n, wide) = self.numbers(i)?;
        Ok(n.chunks_exact(wide).map(Vec3::from_slice).collect())
    }
}

fn three(v: &Value) -> Vec3 {
    Vec3::from_array(std::array::from_fn(|k| v[k].as_f64().unwrap_or(0.0) as f32))
}

impl Someone {
    /// Reads them.
    pub fn read(file: &[u8]) -> Result<Self, String> {
        let t = Told::of(file)?;
        let nodes = t.text["nodes"].as_array().ok_or("no nodes")?;
        let joints: Vec<usize> = t.text["skins"][0]["joints"]
            .as_array()
            .ok_or("no bones")?
            .iter()
            .map(|j| j.as_u64().unwrap_or(0) as usize)
            .collect();
        let names: Vec<String> = joints
            .iter()
            .map(|j| nodes[*j]["name"].as_str().unwrap_or("").to_string())
            .collect();
        let mut parents = vec![None; joints.len()];
        for (k, j) in joints.iter().enumerate() {
            for c in nodes[*j]["children"].as_array().into_iter().flatten() {
                if let Some(c) = joints.iter().position(|x| Some(*x as u64) == c.as_u64()) {
                    parents[c] = Some(k);
                }
            }
        }
        let rest = joints
            .iter()
            .map(|j| three(&nodes[*j]["translation"]))
            .collect();
        let back = t
            .numbers(&t.text["skins"][0]["inverseBindMatrices"])?
            .0
            .as_chunks::<16>()
            .0
            .iter()
            .map(Mat4::from_cols_array)
            .collect();
        let head = names.iter().position(|n| n == "Head").ok_or("no head")?;
        let mut me = Self {
            parts: Vec::new(),
            live: t.text["extras"]["this"]["live"]
                .as_u64()
                .map(|k| {
                    let v = &t.text["bufferViews"][k as usize];
                    let n = |x: &Value| x.as_u64().unwrap_or(0) as usize;
                    let from = n(&v["byteOffset"]);
                    t.bytes
                        .get(from..from + n(&v["byteLength"]))
                        .ok_or_else(|| "cut short".to_string())
                        .and_then(crate::live::Live::read)
                })
                .transpose()?,
            hair: Vec::new(),
            blades: Vec::new(),
            eyes: 0.0,
            light: 0.0,
            lips: Vec3::MAX,
            names,
            faces: t.text["meshes"][0]["extras"]["targetNames"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|n| n.as_str().unwrap_or("").to_string())
                .collect(),
            parents,
            rest,
            back,
        };
        let worn = |name: &str| -> Option<Layer> {
            Some(match name {
                "face" | "head" | "body" => Layer::Skin,
                "eyes" | "mouth" => Layer::Within,
                n if crate::close::NAMES.contains(&n) => Layer::Close,
                n if SHOES.iter().any(|s| s.0 == n) => Layer::Shoe,
                n if BOTTOMS.iter().any(|s| s.0 == n) => Layer::Bottom,
                n if TOPS.iter().any(|s| s.0 == n) => Layer::Top,
                _ => return None,
            })
        };
        let first = me.placed(&[]);
        for n in nodes.iter().filter(|n| !n["mesh"].is_null()) {
            let mesh = &t.text["meshes"][n["mesh"].as_u64().unwrap_or(0) as usize];
            // (What is hung on a bone instead of following several.)
            let on = me.names.iter().position(|_| n["skin"].is_null()).map(|_| {
                let who = nodes.iter().position(|x| std::ptr::eq(x, n));
                let by = joints.iter().position(|j| {
                    nodes[*j]["children"]
                        .as_array()
                        .is_some_and(|c| c.iter().any(|c| c.as_u64() == who.map(|w| w as u64)))
                });
                (by.unwrap_or(head), by.map_or(Mat4::IDENTITY, |b| first[b]))
            });
            let moved = on.map_or(Mat4::IDENTITY, |(_, by)| {
                by * Mat4::from_translation(three(&n["translation"]))
            });
            for p in mesh["primitives"].as_array().into_iter().flatten() {
                let name =
                    t.text["materials"][p["material"].as_u64().unwrap_or(0) as usize]["name"]
                        .as_str()
                        .unwrap_or("");
                if name == "eyes" {
                    me.eyes = moved.w_axis.y;
                }
                if name == "hair" && on.is_none() {
                    let q = t.places(&p["attributes"]["POSITION"])?;
                    let (i, _) = t.numbers(&p["indices"])?;
                    me.blades.extend(
                        i.as_chunks::<3>()
                            .0
                            .iter()
                            .map(|t| t.map(|i| q[i as usize])),
                    );
                }
                let Some(layer) = worn(name) else { continue };
                let places: Vec<Vec3> = t
                    .places(&p["attributes"]["POSITION"])?
                    .into_iter()
                    .map(|q| moved.transform_point3(q))
                    .collect();
                if name == "mouth" {
                    me.lips = places
                        .iter()
                        .copied()
                        .max_by(|a, b| a.z.total_cmp(&b.z))
                        .unwrap_or(Vec3::MAX);
                }
                let follows = if let Some((bone, _)) = on {
                    vec![[(bone as u16, 1.0), (0, 0.0), (0, 0.0), (0, 0.0)]; places.len()]
                } else {
                    let (j, _) = t.numbers(&p["attributes"]["JOINTS_0"])?;
                    let (w, _) = t.numbers(&p["attributes"]["WEIGHTS_0"])?;
                    j.as_chunks::<4>()
                        .0
                        .iter()
                        .zip(w.as_chunks::<4>().0)
                        .map(|(j, w)| std::array::from_fn(|k| (j[k] as u16, w[k])))
                        .collect()
                };
                let triangles = t
                    .numbers(&p["indices"])?
                    .0
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .map(|t| t.map(|i| i as u32))
                    .collect();
                // (A head that was put on other clothes has its own skin, on the same joints: where its points are in the frame of the first one.)
                let own = n["skin"].as_u64().unwrap_or(0) as usize;
                let (places, follows) = if own == 0 || on.is_some() {
                    (places, follows)
                } else {
                    let s = &t.text["skins"][own];
                    let to: Vec<usize> = s["joints"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|j| {
                            joints
                                .iter()
                                .position(|x| Some(*x as u64) == j.as_u64())
                                .ok_or("a joint of another body")
                        })
                        .collect::<Result<_, _>>()?;
                    let into: Vec<Mat4> = t
                        .numbers(&s["inverseBindMatrices"])?
                        .0
                        .as_chunks::<16>()
                        .0
                        .iter()
                        .zip(&to)
                        .map(|(m, j)| me.back[*j].inverse() * Mat4::from_cols_array(m))
                        .collect();
                    places
                        .iter()
                        .zip(&follows)
                        .map(|(q, f)| {
                            let sum: f32 = f.iter().map(|x| x.1).sum();
                            (
                                f.iter()
                                    .map(|(j, w)| {
                                        into[*j as usize].transform_point3(*q) * (*w / sum)
                                    })
                                    .sum::<Vec3>(),
                                f.map(|(j, w)| (to[j as usize] as u16, w)),
                            )
                        })
                        .unzip()
                };
                let ways = p["targets"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|w| t.places(&w["POSITION"]))
                    .collect::<Result<_, _>>()?;
                let many = places.len();
                me.parts.push(Part {
                    layer,
                    body: name == "body",
                    places,
                    follows,
                    triangles,
                    links: if p["attributes"]["_LIVE"].is_null() {
                        Vec::new()
                    } else {
                        t.numbers(&p["attributes"]["_LIVE"])?
                            .0
                            .as_chunks::<4>()
                            .0
                            .iter()
                            .map(|l| l.map(|x| x as u16))
                            .collect()
                    },
                    holds: if matches!(layer, Layer::Skin | Layer::Close) {
                        vec![1.0; many]
                    } else if p["attributes"]["_HELD"].is_null() {
                        vec![0.0; many]
                    } else {
                        t.numbers(&p["attributes"]["_HELD"])?.0
                    },
                    on: t
                        .numbers(&p["attributes"]["TEXCOORD_0"])
                        .map(|(n, _)| {
                            n.as_chunks::<2>()
                                .0
                                .iter()
                                .map(|q| glam::Vec2::from(*q))
                                .collect()
                        })
                        .unwrap_or_default(),
                    ways,
                });
            }
            for s in mesh["extras"]["this"]["meches"]
                .as_array()
                .into_iter()
                .flatten()
            {
                let points = s["noeuds"].as_u64().unwrap_or(0) as usize;
                let (at, _) = t.numbers(&s["points"])?;
                let (look, _) = t.numbers(&s["teintes"])?;
                let (low, size) = (three(&s["de"]), s["grand"].as_f64().unwrap_or(0.0) as f32);
                let stands = s["vaut"].as_f64().unwrap_or(1.0) as f32;
                // (Told in whole numbers, normalised or not.)
                let full = if at.iter().any(|x| *x > 1.0) {
                    65535.0
                } else {
                    1.0
                };
                let deep = if look.iter().any(|x| *x > 1.0) {
                    255.0
                } else {
                    1.0
                };
                me.hair.push(Strands {
                    points: at
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .map(|q| {
                            moved.transform_point3(Vec3::new(q[0], q[1], q[2]) / full * size + low)
                        })
                        .collect(),
                    each: points,
                    wide: look
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .map(|c| c[3] / deep * 0.000_3 * stands)
                        .collect(),
                });
            }
        }
        // (Only one that has no flesh of its own is made for a scene.)
        if me.live.is_none() {
            me.light = me
                .parts
                .iter()
                .filter(|p| (p.body || p.layer > Layer::Skin) && !p.triangles.is_empty())
                .map(|p| {
                    let all: f32 = p
                        .triangles
                        .iter()
                        .map(|t| {
                            let [a, b, c] = t.map(|i| p.places[i as usize]);
                            (b - a).cross(c - a).length() * 0.5e6
                        })
                        .sum();
                    2.0 * all / p.triangles.len() as f32
                })
                .fold(0.0, f32::max);
        }
        Ok(me)
    }

    /// The bone of this name.
    pub fn bone(&self, name: &str) -> Option<usize> {
        self.names.iter().position(|n| n == name)
    }
    /// Where the bones are once these have turned, each in what holds it.
    pub fn placed(&self, turns: &[(usize, Quat)]) -> Vec<Mat4> {
        let mut own = vec![crate::live::STILL; self.rest.len()];
        for (k, q) in turns {
            own[*k] = (*q * Quat::from_array(own[*k])).to_array();
        }
        if let Some(l) = &self.live {
            l.roll(&mut own);
        }
        let mut out: Vec<Mat4> = vec![Mat4::IDENTITY; self.rest.len()];
        let mut done = vec![false; self.rest.len()];
        while let Some(k) =
            (0..done.len()).find(|k| !done[*k] && self.parents[*k].is_none_or(|p| done[p]))
        {
            let own = Mat4::from_rotation_translation(Quat::from_array(own[k]), self.rest[k]);
            out[k] = self.parents[k].map_or(own, |p| out[p] * own);
            done[k] = true;
        }
        out
    }
    /// A stride: how the bones turn at `t` of it, from 0 to 1.
    pub fn stride(&self, t: f32) -> Vec<Mat4> {
        let a = t * std::f32::consts::TAU;
        let mut turns = Vec::new();
        for (side, a) in [("Left", a), ("Right", a + std::f32::consts::PI)] {
            for (bone, x) in [
                ("UpLeg", -0.42 * a.sin() - 0.06),
                ("Leg", 0.12 + 0.75 * (a.cos()).max(0.0).powi(2)),
                ("Arm", 0.34 * a.sin()),
                ("ForeArm", -0.22 - 0.16 * (1.0 - a.sin())),
            ] {
                if let Some(b) = self.bone(&format!("{side}{bone}")) {
                    turns.push((b, Quat::from_rotation_x(x)));
                }
            }
        }
        self.placed(&turns)
    }

    /// What they are looked at doing: a stride; then their arms out, up, turned about themselves with their elbows bent, and before them with their palms turned.
    pub fn moves(&self) -> Vec<Vec<Mat4>> {
        let mut all: Vec<Vec<Mat4>> = (0..4).map(|k| self.stride(k as f32 / 4.0)).collect();
        // (How far out, how far forward, how much about itself, the elbow, the palm: degrees.)
        for [out, front, about, elbow, palm] in [
            [78.0f32, 0.0, 0.0, 10.0, 0.0],
            [145.0, 0.0, 25.0, 15.0, 0.0],
            [75.0, 0.0, -75.0, 95.0, 40.0],
            [8.0, 80.0, 30.0, 25.0, -60.0],
        ] {
            let mut turns = Vec::new();
            for (side, s) in [("Left", 1.0f32), ("Right", -1.0)] {
                let bones = ["Shoulder", "Arm", "ForeArm", "Hand"]
                    .map(|n| self.bone(&format!("{side}{n}")));
                let [Some(collar), Some(arm), Some(fore), Some(hand)] = bones else {
                    continue;
                };
                // (As crates/people `arm::rhythm`: a collarbone goes up a degree for five.)
                let up = Quat::from_rotation_z((0.2 * (out - 20.0).max(0.0) * s).to_radians());
                let goes = Quat::from_rotation_x(-front.to_radians())
                    * Quat::from_rotation_z((out * s).to_radians());
                let [upper, lower] = [fore, hand].map(|k| self.rest[k].normalize());
                turns.push((collar, up));
                turns.push((
                    arm,
                    up.conjugate() * goes * Quat::from_axis_angle(upper, (about * s).to_radians()),
                ));
                turns.push((fore, Quat::from_rotation_x(-elbow.to_radians())));
                turns.push((hand, Quat::from_axis_angle(lower, (palm * s).to_radians())));
            }
            all.push(self.placed(&turns));
        }
        all
    }

    /// Everything that is wrong with them: in the pose of their file, with each expression of their face, and in each of these poses (where each bone is, in the world).
    pub fn faults(&self, poses: &[Vec<Mat4>]) -> Vec<Fault> {
        let rest = self.placed(&[]);
        let mut all = Vec::new();
        self.look(&self.stood(&rest, &[]), 0, None, &mut all);
        self.limbs(&self.stood(&rest, &[]), 0, &mut all);
        self.smooth(&self.stood(&rest, &[]), 0, &mut all);
        // (And with their arms out: what was closed on itself is open then, and is seen.)
        for (k, bones) in poses.iter().enumerate().skip(4) {
            self.smooth(&self.stood(bones, &[]), k + 1, &mut all);
        }
        self.combed(&mut all);
        let head = rest[self.bone("Head").unwrap_or(0)].w_axis.truncate();
        for face in self.faces() {
            let mut found = Vec::new();
            self.look(&self.stood(&rest, &face), 0, Some(head), &mut found);
            let doing = face
                .iter()
                .map(|(k, w)| format!("{} {w}", self.faces[*k]))
                .collect::<Vec<_>>()
                .join(", ");
            for mut f in found {
                // (At the end of an expression, what is seen into a nostril is not asked to the millimetre.)
                if !doing.is_empty() && f.much < 30.0 {
                    continue;
                }
                f.doing.clone_from(&doing);
                // (What is there whatever a face does is told once.)
                match all.iter_mut().find(|o: &&mut Fault| {
                    o.kind == f.kind
                        && o.what == f.what
                        && o.pose == 0
                        && o.at.distance(f.at) < 0.02
                }) {
                    Some(o) if f.much > o.much => *o = f,
                    Some(_) => {}
                    None => all.push(f),
                }
            }
        }
        let hangs = self.slices(&rest);
        for (k, pose) in poses.iter().enumerate() {
            let p = self.stood(pose, &[]);
            self.look(&p, k + 1, None, &mut all);
            self.limbs(&p, k + 1, &mut all);
            self.crushed(&hangs, pose, k + 1, &mut all);
        }
        all.sort_by(|a, b| {
            (a.pose, a.kind)
                .cmp(&(b.pose, b.kind))
                .then(b.much.total_cmp(&a.much))
        });
        all
    }

    /// What a face does: each of its expressions as far as it goes, those that go together together, and a lid half way down.
    fn faces(&self) -> Vec<Vec<(usize, f32)>> {
        let of = |n: &str| self.faces.iter().position(|x| x == n);
        let set = |s: &[(&str, f32)]| -> Option<Vec<(usize, f32)>> {
            s.iter().map(|(n, w)| Some((of(n)?, *w))).collect()
        };
        let mut all: Vec<Vec<(usize, f32)>> = vec![vec![]];
        // (Lips that are kept closed are over a jaw that is open: alone, that is no face.)
        all.extend(
            (0..self.faces.len())
                .filter(|k| {
                    !self.faces[*k].starts_with("mouth-close")
                        && !self.faces[*k].starts_with("mouthClose")
                        // (A tongue that is out is before the lips.)
                        && !self.faces[*k].starts_with("tongue")
                })
                .map(|k| vec![(k, 1.0)]),
        );
        all.extend(
            [
                set(&[("jaw-open", 0.5), ("mouth-close", 0.5)]),
                set(&[("jaw-open", 0.4), ("mouth-round", 0.8)]),
                set(&[("jaw-open", 0.3), ("mouth-smile", 1.0), ("eye-blink", 0.3)]),
                set(&[("eye-blink", 0.6)]),
                set(&[("eye-blink", 1.0), ("brow-down", 1.0)]),
            ]
            .into_iter()
            .flatten(),
        );
        all
    }

    fn stood(&self, bones: &[Mat4], face: &[(usize, f32)]) -> Vec<Vec<Vec3>> {
        let by: Vec<Mat4> = bones.iter().zip(&self.back).map(|(b, k)| *b * *k).collect();
        // (What each of the points of its flesh has more, before its bones carry it; and where they stand once they do.)
        let flesh = self.live.as_ref().map(|l| {
            let turns: Vec<[f32; 4]> = bones
                .iter()
                .zip(&self.parents)
                .map(|(b, p)| {
                    let own = p.map_or(*b, |p| bones[p].inverse() * *b);
                    Quat::from_mat4(&own).normalize().to_array()
                })
                .collect();
            let gone = l.moved(&turns, &[]);
            let rows: Vec<crate::live::Row> = by
                .iter()
                .map(|m| {
                    let m = m.transpose().to_cols_array_2d();
                    [m[0], m[1], m[2]]
                })
                .collect();
            let held = l.held(&gone, &rows);
            (gone, held)
        });
        self.parts
            .iter()
            .map(|p| {
                let add: Vec<(&Vec<Vec3>, f32)> = face
                    .iter()
                    .filter_map(|(k, w)| Some((p.ways.get(*k)?, *w)))
                    .collect();
                each(p.places.len(), |i| {
                    let (mut there, mut much) = (Vec3::ZERO, 0.0f32);
                    let mut q = p.places[i] + add.iter().map(|(a, w)| a[i] * *w).sum::<Vec3>();
                    if let (Some((f, held)), Some(l)) = (&flesh, p.links.get(i)) {
                        // (A skin goes with its flesh, and so does what is worn close; the rest, with its bones, and by as much as the flesh under it: but as far as it is held.)
                        much = p.holds.get(i).copied().unwrap_or(0.0);
                        if much > 0.0
                            && let Some((at, _)) = crate::live::on(*l, q.to_array(), held)
                        {
                            there = Vec3::from(at);
                            if much >= 1.0 {
                                return there;
                            }
                        } else {
                            much = 0.0;
                        }
                        let d = crate::live::linked(*l, f);
                        q += Vec3::new(d[0], d[1], d[2]);
                    }
                    let sum: f32 = p.follows[i].iter().map(|f| f.1).sum();
                    let borne: Vec3 = p.follows[i]
                        .iter()
                        .filter(|f| f.1 > 0.0)
                        .map(|(j, w)| by[usize::from(*j)].transform_point3(q) * (*w / sum))
                        .sum();
                    borne.lerp(there, much)
                })
            })
            .collect()
    }

    /// How large each limb is, cut across from one end of its bone to the other (square metres), where its skin is whole there: which bone, where, and how much.
    fn slices(&self, bones: &[Mat4]) -> Vec<Option<(usize, Vec3, f32)>> {
        let mut all = Vec::new();
        let p = self.stood(bones, &[]);
        for side in ["Left", "Right"] {
            for (from, to, first, last) in [
                ("Arm", "ForeArm", 0.50, 0.80),
                ("ForeArm", "Hand", 0.25, 0.92),
                ("UpLeg", "Leg", 0.45, 0.85),
                ("Leg", "Foot", 0.25, 0.85),
            ] {
                let [a, b] = [from, to].map(|n| self.bone(&format!("{side}{n}")));
                let (Some(a), Some(b)) = (a, b) else { continue };
                let of: Vec<bool> = self
                    .names
                    .iter()
                    .map(|n| {
                        n.strip_prefix(side).is_some_and(|n| {
                            let n = n.split("Roll").next().unwrap_or(n);
                            let arm = from.contains("Arm");
                            let mine = ["Arm", "ForeArm", "Hand"].contains(&n) == arm;
                            mine && n != "Shoulder"
                        })
                    })
                    .collect();
                let own: Vec<bool> = self
                    .names
                    .iter()
                    .map(|n| {
                        n.strip_prefix(side)
                            .is_some_and(|n| n.split("Roll").next() == Some(from))
                    })
                    .collect();
                let (start, end) = (bones[a].w_axis.truncate(), bones[b].w_axis.truncate());
                let along = (end - start).normalize_or(Vec3::Y);
                for k in 0..7 {
                    let c = start.lerp(end, first + (last - first) * k as f32 / 6.0);
                    let cut =
                        self.parts
                            .iter()
                            .zip(&p)
                            .filter(|(q, _)| q.body)
                            .find_map(|(q, p)| {
                                let mine: Vec<[u32; 3]> = q
                                    .triangles
                                    .iter()
                                    .copied()
                                    // (A forearm that is folded back lies beside its arm: it is not of it.)
                                    .filter(|t| {
                                        t.iter().all(|i| {
                                            let f = &q.follows[*i as usize];
                                            self.share(f, &of) > 0.5 && self.share(f, &own) > 0.3
                                        })
                                    })
                                    .collect();
                                crate::tailor::section(p, &mine, c, along)
                            });
                    all.push(cut.map(|s| (a, c, s)));
                }
            }
        }
        all
    }
    /// Whether a limb keeps its flesh as its joints turn: a muscle that works makes it a fifth thicker there, and nothing makes it much thinner.
    fn crushed(
        &self,
        hangs: &[Option<(usize, Vec3, f32)>],
        bones: &[Mat4],
        pose: usize,
        all: &mut Vec<Fault>,
    ) {
        for (was, is) in hangs.iter().zip(self.slices(bones)) {
            let (Some((_, _, was)), Some((bone, at, is))) = (was, is) else {
                continue;
            };
            let much = is / was;
            if !(0.80..1.35).contains(&much) {
                all.push(Fault {
                    kind: Kind::Crushed,
                    pose,
                    doing: String::new(),
                    at,
                    by: self.names[bone].clone(),
                    what: (Layer::Skin, Layer::Skin),
                    from: (0.0, 0.0),
                    much: 100.0 * much,
                });
            }
        }
    }

    /// Skin that is folded on itself: two of its triangles that share a side look away from each other. Some of it is under an arm that hangs and between toes; there is none on a finger.
    fn smooth(&self, p: &[Vec<Vec3>], pose: usize, all: &mut Vec<Fault>) {
        for (rank, (part, p)) in self.parts.iter().zip(p).enumerate() {
            if !part.body {
                continue;
            }
            // (Points that are at one place are one, whatever their pictures.)
            let mut ranks: std::collections::HashMap<glam::IVec3, u32> =
                std::collections::HashMap::new();
            let one: Vec<u32> = p
                .iter()
                .map(|q| {
                    let next = ranks.len() as u32;
                    *ranks
                        .entry((*q * 50_000.0).round().as_ivec3())
                        .or_insert(next)
                })
                .collect();
            let looks: Vec<Vec3> = part
                .triangles
                .iter()
                .map(|t| {
                    let [a, b, c] = t.map(|i| p[i as usize]);
                    (b - a).cross(c - a) * 0.5
                })
                .collect();
            let mut sides: std::collections::HashMap<(u32, u32), [u32; 3]> =
                std::collections::HashMap::new();
            for (k, t) in part.triangles.iter().enumerate() {
                let t = t.map(|i| one[i as usize]);
                for c in 0..3 {
                    let (a, b) = (t[c], t[(c + 1) % 3]);
                    let s = sides.entry((a.min(b), a.max(b))).or_insert([0, 0, 0]);
                    if s[2] < 2 {
                        s[s[2] as usize] = k as u32;
                    }
                    s[2] += 1;
                }
            }
            let mut folded = vec![false; looks.len()];
            for [a, b, _] in sides.values().filter(|s| s[2] == 2) {
                let (m, n) = (looks[*a as usize], looks[*b as usize]);
                if m.length() > 2e-8
                    && n.length() > 2e-8
                    && m.normalize().dot(n.normalize()) < -0.17
                {
                    folded[*a as usize] = true;
                    folded[*b as usize] = true;
                }
            }
            let mut of: std::collections::BTreeMap<String, (f32, Vec3)> =
                std::collections::BTreeMap::new();
            for (k, t) in part
                .triangles
                .iter()
                .enumerate()
                .filter(|(k, _)| folded[*k])
            {
                let much = looks[k].length() * 1e6;
                // (A limb is one, whatever the bones inside it.)
                let mut by = self.nearest_bone(rank, t[0] as usize);
                by.truncate(by.find("Roll").unwrap_or(by.len()));
                let o = of.entry(by).or_default();
                o.0 += much;
                o.1 += p[t[0] as usize] * much;
            }
            for (by, (much, sum)) in of {
                let least = if by.contains("Hand") {
                    50.0
                } else if ["Arm", "Shoulder", "Spine", "ToeBase"]
                    .iter()
                    .any(|n| by.ends_with(n) || by.contains("Spine"))
                    && !by.ends_with("ForeArm")
                {
                    // (Under an arm that hangs no one sees it; with that arm out, one does.)
                    if pose == 0 { 1_200.0 } else { 900.0 }
                } else if pose > 0 && by.ends_with("ForeArm") {
                    // (In the bend of an elbow.)
                    1000.0
                } else {
                    150.0
                };
                if much > least {
                    all.push(Fault {
                        kind: Kind::Crumpled,
                        pose,
                        doing: String::new(),
                        at: sum / much,
                        by,
                        what: (part.layer, part.layer),
                        from: (0.0, 0.0),
                        much,
                    });
                }
            }
        }
    }
    /// How much of a point is of this limb.
    fn share(&self, f: &[(u16, f32); 4], of: &[bool]) -> f32 {
        f.iter()
            .filter(|(j, _)| of[usize::from(*j)])
            .map(|(_, w)| w)
            .sum()
    }
    fn nearest_bone(&self, part: usize, i: usize) -> String {
        self.parts[part].follows[i]
            .iter()
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .map_or(String::new(), |(j, _)| self.names[usize::from(*j)].clone())
    }

    /// What an eye that far sees, each pixel `size` wide.
    fn view(
        &self,
        p: &[Vec<Vec3>],
        list: &[(u8, [u32; 3])],
        (a, b): (f32, f32),
        size: f32,
        near: Option<Vec3>,
    ) -> View {
        // (To the eye.)
        let eye = Vec3::new(a.sin() * b.cos(), b.sin(), a.cos() * b.cos());
        let right = Vec3::Y.cross(eye).normalize();
        let up = eye.cross(right);
        let flat = |q: Vec3| Vec3::new(q.dot(right) / size, q.dot(up) / size, q.dot(eye));
        let (mut low, mut high) = (Vec3::MAX, Vec3::MIN);
        if let Some(c) = near {
            let (c, r) = (flat(c + Vec3::Y * 0.05), Vec3::splat(0.15 / size));
            (low, high) = (c - r, c + r);
        } else {
            for (k, t) in list {
                for i in t {
                    let q = flat(p[usize::from(*k)][*i as usize]);
                    low = low.min(q);
                    high = high.max(q);
                }
            }
        }
        let (w, h) = ((high.x - low.x) as usize + 2, (high.y - low.y) as usize + 2);
        let mut met = vec![[(f32::MIN, u32::MAX); DEEP]; w * h];
        let mut faces = vec![0.0f32; list.len()];
        for (rank, (k, t)) in list.iter().enumerate() {
            let [a, b, c] = t.map(|i| {
                let q = flat(p[usize::from(*k)][i as usize]) - low;
                Vec3::new(q.x, q.y, q.z + low.z)
            });
            let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            if area.abs() < 1e-6 {
                continue;
            }
            let world = t.map(|i| p[usize::from(*k)][i as usize]);
            faces[rank] = (world[1] - world[0])
                .cross(world[2] - world[0])
                .normalize_or_zero()
                .dot(eye);
            let (lo, hi) = (a.min(b).min(c), a.max(b).max(c));
            if hi.x < 0.0 || hi.y < 0.0 {
                continue;
            }
            for y in lo.y.ceil().max(0.0) as usize..=(hi.y.floor().max(0.0) as usize).min(h - 1) {
                for x in lo.x.ceil().max(0.0) as usize..=(hi.x.floor().max(0.0) as usize).min(w - 1)
                {
                    let (fx, fy) = (x as f32, y as f32);
                    let u = ((b.x - fx) * (c.y - fy) - (b.y - fy) * (c.x - fx)) / area;
                    let v = ((c.x - fx) * (a.y - fy) - (c.y - fy) * (a.x - fx)) / area;
                    let s = 1.0 - u - v;
                    if u < 0.0 || v < 0.0 || s < 0.0 {
                        continue;
                    }
                    let deep = u * a.z + v * b.z + s * c.z;
                    let m = &mut met[y * w + x];
                    if deep > m[DEEP - 1].0 {
                        m[DEEP - 1] = (deep, rank as u32);
                        let mut i = DEEP - 1;
                        while i > 0 && m[i].0 > m[i - 1].0 {
                            m.swap(i, i - 1);
                            i -= 1;
                        }
                    }
                }
            }
        }
        // What is wrong with each pixel, if something is.
        let wrong: Vec<Option<(Kind, Layer, Layer)>> = met
            .iter()
            .map(|m| {
                let of = |k: usize| {
                    let (deep, rank) = m[k];
                    (rank != u32::MAX).then(|| {
                        let part = usize::from(list[rank as usize].0);
                        (deep, part, self.parts[part].layer, faces[rank as usize])
                    })
                };
                let (deep, part, layer, face) = of(0)?;
                // (Seen edgewise, a surface shows little, and its triangles do not tell which side.)
                if face.abs() < 0.17 {
                    return None;
                }
                let next = of(1);
                if face < 0.0 {
                    return match layer {
                        Layer::Skin | Layer::Shoe => Some((Kind::Hole, layer, layer)),
                        Layer::Close | Layer::Bottom | Layer::Top => {
                            let (d, q, _, f) = next?;
                            (q == part && f > 0.17 && deep - d < 0.005).then_some((
                                Kind::Turned,
                                layer,
                                layer,
                            ))
                        }
                        Layer::Within => None,
                    };
                }
                let (d, _, over, f) = next?;
                // (An arm that lies against a side covers what is worn there: whether it is in it is asked apart.)
                let covers = layer == Layer::Skin
                    && self.of_arm(&list[m[0].1 as usize])
                    && !self.of_arm(&list[m[1].1 as usize]);
                // (Nor is an arm through its sleeve that is before what is turned in at the end of it: that looks at it, not away from it.)
                let along = |rank: u32| {
                    let (k, t) = list[rank as usize];
                    let [a, b, c] = t.map(|i| p[usize::from(k)][i as usize]);
                    (b - a).cross(c - a).normalize_or_zero()
                };
                (over > layer
                    && !covers
                    && f > 0.17
                    && deep - d < 0.012
                    && deep - d > 0.000_05
                    && along(m[0].1).dot(along(m[1].1)) > -0.1)
                    .then_some((Kind::Through, layer, over))
            })
            .collect();
        // Where a skin goes on into another — a head into a neck —, the one is as high as the other: a millimetre more, and there is a seam.
        let mut wrong = wrong;
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let i = y * w + x;
                let ((z, r), f) = (met[i][0], |r: u32| faces[r as usize]);
                if r == u32::MAX || wrong[i].is_some() || f(r) < 0.45 {
                    continue;
                }
                let (k, t) = list[r as usize];
                if self.parts[usize::from(k)].layer != Layer::Skin {
                    continue;
                }
                for (j, d) in [(i + 1, Vec3::X), (i + w, Vec3::Y)] {
                    let (y, s) = met[j][0];
                    if s == u32::MAX || list[s as usize].0 == k || f(s) < 0.45 {
                        continue;
                    }
                    let q = usize::from(list[s as usize].0);
                    if self.parts[q].layer != Layer::Skin
                        || self.parts[q].body == self.parts[usize::from(k)].body
                    {
                        continue;
                    }
                    // (What the plane of the one says of the place of the other.)
                    let [a, b, c] = t.map(|i| p[usize::from(k)][i as usize]);
                    let n = (b - a).cross(c - a).normalize_or_zero();
                    let n = Vec3::new(n.dot(right), n.dot(up), n.dot(eye));
                    let says = z - size * n.truncate().dot(d.truncate()) / n.z;
                    if (0.001..0.012).contains(&(y - says).abs()) {
                        wrong[i] = Some((Kind::Step, Layer::Skin, Layer::Skin));
                    }
                }
            }
        }
        View {
            w,
            h,
            low,
            right,
            up,
            eye,
            met,
            wrong,
        }
    }

    /// Whether a triangle is of an arm more than of anything else.
    fn of_arm(&self, (k, t): &(u8, [u32; 3])) -> bool {
        let f = &self.parts[usize::from(*k)].follows[t[0] as usize];
        f.iter()
            .filter(|(j, _)| {
                let n = &self.names[usize::from(*j)];
                n.contains("Arm") || n.contains("Hand")
            })
            .map(|(_, w)| w)
            .sum::<f32>()
            > 0.4
    }

    /// Whether a ray meets anything of them before it has gone that far.
    fn meets(p: &[Vec<Vec3>], list: &[(u8, [u32; 3])], from: Vec3, way: Vec3, far: f32) -> bool {
        list.iter().any(|(k, t)| {
            let [a, b, c] = t.map(|i| p[usize::from(*k)][i as usize]);
            let (u, v) = (b - a, c - a);
            let h = way.cross(v);
            let det = u.dot(h);
            if det.abs() < 1e-14 {
                return false;
            }
            let s = from - a;
            let x = s.dot(h) / det;
            let q = s.cross(u);
            let y = way.dot(q) / det;
            x >= 0.0 && y >= 0.0 && x + y <= 1.0 && (0.0..far).contains(&(v.dot(q) / det))
        })
    }

    /// Whether one goes from this triangle to that one over their surface without going far: two centimetres and a half, in the pose of the file.
    fn beside(&self, list: &[(u8, [u32; 3])], (a, b): (u32, u32)) -> bool {
        let ((k, a), (q, b)) = (list[a as usize], list[b as usize]);
        if k != q {
            return false;
        }
        let part = &self.parts[usize::from(k)];
        // (A lining is that of the cloth that is over it, on the same piece: two pieces that are sewn have the same places there, not the same place on their picture.)
        let key = |i: u32| -> [i32; 5] {
            let q = (part.places[i as usize] * 1e5).round().as_ivec3();
            let on = part
                .on
                .get(i as usize)
                .map_or(glam::IVec2::ZERO, |q| (*q * 1e5).round().as_ivec2());
            [q.x, q.y, q.z, on.x, on.y]
        };
        let from = part.places[a[0] as usize];
        // (The triangles that are near, by their corners.)
        let mut of: std::collections::HashMap<[i32; 5], Vec<[i32; 5]>> =
            std::collections::HashMap::new();
        for t in &part.triangles {
            if t.iter()
                .all(|i| part.places[*i as usize].distance(from) < 0.035)
            {
                for c in 0..3 {
                    of.entry(key(t[c]))
                        .or_default()
                        .extend([key(t[(c + 1) % 3]), key(t[(c + 2) % 3])]);
                }
            }
        }
        let mut far: std::collections::HashMap<[i32; 5], f32> = std::collections::HashMap::new();
        let mut next = vec![(key(a[0]), 0.0f32)];
        let to: Vec<[i32; 5]> = b.iter().map(|i| key(*i)).collect();
        while let Some((at, d)) = next.pop() {
            if d > 0.025 || far.get(&at).is_some_and(|f| *f <= d) {
                continue;
            }
            if to.contains(&at) {
                return true;
            }
            far.insert(at, d);
            for n in of.get(&at).into_iter().flatten() {
                let long = glam::IVec3::new(n[0] - at[0], n[1] - at[1], n[2] - at[2]);
                next.push((*n, d + long.as_vec3().length() * 1e-5));
            }
        }
        false
    }

    /// A picture of them from there, in this pose: each thing they wear in its colour, and what is wrong in red. As it is written: its width, its height, three bytes a pixel.
    /// (`face`: of their face alone, and closer; with the expression of this rank, if there is one.)
    pub fn picture(
        &self,
        bones: &[Mat4],
        from: (f32, f32),
        face: Option<Option<usize>>,
    ) -> (usize, usize, Vec<u8>) {
        let p = self.stood(
            bones,
            &face.flatten().map_or(vec![], |k| self.faces()[k].clone()),
        );
        let list = self.list();
        let head = bones[self.bone("Head").unwrap_or(0)].w_axis.truncate();
        let size = if face.is_some() { 0.000_4 } else { 0.001_5 };
        let v = self.view(&p, &list, from, size, face.map(|_| head));
        let mut out = Vec::with_capacity(3 * v.w * v.h);
        for y in (0..v.h).rev() {
            for x in 0..v.w {
                let i = y * v.w + x;
                let (_, rank) = v.met[i][0];
                if rank == u32::MAX {
                    out.extend([235; 3]);
                    continue;
                }
                let (k, t) = list[rank as usize];
                let [a, b, c] = t.map(|i| p[usize::from(k)][i as usize]);
                let n = (b - a).cross(c - a).normalize_or_zero().dot(v.eye);
                let lit = 0.35 + 0.65 * n.abs();
                let colour = match self.parts[usize::from(k)].layer {
                    _ if v.wrong[i].is_some() => [255.0, 20.0, 20.0],
                    Layer::Within => [240.0, 240.0, 210.0],
                    // (That of a body a little apart from that of a head: one sees where they meet.)
                    Layer::Skin if self.parts[usize::from(k)].body => [206.0, 176.0, 160.0],
                    Layer::Skin => [226.0, 170.0, 140.0],
                    Layer::Close => [200.0, 160.0, 60.0],
                    Layer::Shoe => [120.0, 90.0, 60.0],
                    Layer::Bottom => [80.0, 110.0, 170.0],
                    Layer::Top => [110.0, 170.0, 110.0],
                };
                // (What is seen from its inside is darker.)
                let lit = if n < 0.0 { 0.45 * lit } else { lit };
                out.extend(colour.map(|c| (c * lit) as u8));
            }
        }
        (v.w, v.h, out)
    }
    /// Each triangle that counts: its part, its corners.
    fn list(&self) -> Vec<(u8, [u32; 3])> {
        self.parts
            .iter()
            .enumerate()
            .flat_map(|(k, q)| q.triangles.iter().map(move |t| (k as u8, *t)))
            .collect()
    }

    /// From all around: what each pixel meets first, and what is behind it. (`near`: only what is by it, and closer.)
    fn look(&self, p: &[Vec<Vec3>], pose: usize, near: Option<Vec3>, all: &mut Vec<Fault>) {
        // (A pixel: a millimetre and a half; seven tenths of one on a face.)
        let size = if near.is_some() { 0.000_7 } else { 0.001_5 };
        let turns: Vec<(f32, f32)> = if near.is_some() {
            vec![(0.0, 0.0), (0.7, 0.0), (-0.7, 0.0), (0.0, 0.5), (0.0, -0.5)]
        } else {
            (0..8)
                .flat_map(|k| {
                    let a = k as f32 * std::f32::consts::FRAC_PI_4;
                    [(a, 0.0), (a + 0.39, 0.6), (a + 0.2, -0.35)]
                })
                .collect()
        };
        let list = self.list();
        let found: Vec<Vec<Fault>> = each(turns.len(), |v| {
            let View {
                w,
                h,
                low,
                right,
                up,
                eye,
                met,
                wrong,
            } = self.view(p, &list, turns[v], size, near);
            // Those that touch are one fault.
            let mut out = Vec::new();
            let mut seen = vec![false; wrong.len()];
            for i in 0..wrong.len() {
                let (false, Some(what)) = (seen[i], wrong[i]) else {
                    continue;
                };
                let (mut stack, mut many) = (vec![i], Vec::new());
                seen[i] = true;
                while let Some(k) = stack.pop() {
                    many.push(k);
                    let (x, y) = (k % w, k / w);
                    for (dx, dy) in [
                        (-1i32, 0i32),
                        (1, 0),
                        (0, -1),
                        (0, 1),
                        (1, 1),
                        (-1, 1),
                        (1, -1),
                        (-1, -1),
                    ] {
                        let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                        if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                            continue;
                        }
                        let n = ny as usize * w + nx as usize;
                        if !seen[n] && wrong[n] == Some(what) {
                            seen[n] = true;
                            stack.push(n);
                        }
                    }
                }
                // (A step is a line.)
                let much = if what.0 == Kind::Step {
                    many.len() as f32 * size * 1e3
                } else {
                    many.len() as f32 * size * size * 1e6
                };
                if much < 12.0 {
                    continue;
                }
                // (A jaw that drops as far as it can goes past a collar: it is a face that is looked at here.)
                if near.is_some() && what.0 == Kind::Through && what.2 > Layer::Skin {
                    continue;
                }
                // (In a stride, what is as small as a nail is behind what moves.)
                // (And one sees into a shoe, past an ankle.)
                let least: f32 = match (
                    what.1.min(what.2) == Layer::Shoe || what.2 == Layer::Shoe,
                    pose,
                ) {
                    (true, 0) => 60.0,
                    // (And a hem that lies on a shoe is lifted by it at each step.)
                    (true, _) => 250.0,
                    (false, 0) => 0.0,
                    (false, 1..=4) => 30.0,
                    // (Under an arm that is up, the skin beside an edge that is drawn tight comes over it: that is what flesh does there.)
                    (false, _) if what.2 == Layer::Close => 200.0,
                    // (And a loose cloth that is only carried by bones does not give way to an elbow as it would: a fingertip of it is not looked at.)
                    (false, _) if what.0 == Kind::Through && what.2 == Layer::Top => 130.0,
                    (false, _) => 45.0,
                };
                let least = if pose > 0 {
                    least.max(self.light)
                } else {
                    least
                };
                if much < least {
                    continue;
                }
                // (One sees into a sleeve, and past it the side of the shirt: a lining that comes out is before the cloth it lines, a finger away along it, not before another.)
                if what.0 == Kind::Turned {
                    let lines = [1, 3, 5, 7, 9]
                        .iter()
                        .filter(|n| {
                            let m = met[many[many.len() * **n / 10]];
                            self.beside(&list, (m[0].1, m[1].1))
                        })
                        .count();
                    // (It has the colour of the cloth: one sees it once it is a fingertip wide, or two fingers while it moves. And what hung folded under an arm comes out in creases as the arm
                    // rises: there, once it is as wide as a palm.)
                    let least = match pose {
                        0 => 40.0,
                        1..=4 => 400.0,
                        _ => 1500.0,
                    };
                    if lines < 3 || much < least {
                        continue;
                    }
                    // (And into one whose mouth is wide one sees its far side, past the near one, and behind that there is nothing. One that turned over has what it is worn on behind it.)
                    let behind = [1, 3, 5, 7, 9]
                        .iter()
                        .filter(|n| {
                            let k = many[many.len() * **n / 10];
                            let from = right * ((k % w) as f32 + 0.5 + low.x) * size
                                + up * ((k / w) as f32 + 0.5 + low.y) * size
                                + eye * (met[k][1].0 - 0.004);
                            Self::meets(p, &list, from, -eye, 0.06)
                        })
                        .count();
                    if behind < 3 {
                        continue;
                    }
                }
                let at = many[many.len() / 2];
                let (deep, rank) = met[at][0];
                let place = right * ((at % w) as f32 + low.x) * size
                    + up * ((at / w) as f32 + low.y) * size
                    + eye * deep;
                // (Between two lips that hardly touch it is dark: a line as thin as a thread there is where they meet.)
                if what.0 == Kind::Hole {
                    let d = place - self.lips;
                    let wide = many
                        .iter()
                        .map(|i| i % w)
                        .fold((usize::MAX, 0), |(a, b), x| (a.min(x), b.max(x)));
                    let long = (wide.1 - wide.0 + 1) as f32 * size * 1e3;
                    if d.x.abs() < 0.035
                        && d.y.abs() < 0.015
                        && d.z.abs() < 0.03
                        && much / long < if near.is_some() { 1.8 } else { 2.4 }
                    {
                        continue;
                    }
                }
                let (part, t) = list[rank as usize];
                out.push(Fault {
                    kind: what.0,
                    pose,
                    doing: String::new(),
                    at: place,
                    by: self.nearest_bone(usize::from(part), t[0] as usize),
                    what: (what.1, what.2),
                    from: turns[v],
                    much,
                });
            }
            out
        });
        // (Of what several eyes see of one place, the largest.)
        for f in found.into_iter().flatten() {
            if let Some(o) = all.iter_mut().find(|o| {
                o.kind == f.kind && o.pose == pose && o.what == f.what && o.at.distance(f.at) < 0.04
            }) {
                if f.much > o.much {
                    *o = f;
                }
            } else {
                all.push(f);
            }
        }
    }

    /// Whether a limb is in what it is beside. From a point of an arm, one goes away from the middle of the body: to go out of it, one would have had to be in it.
    fn limbs(&self, p: &[Vec<Vec3>], pose: usize, all: &mut Vec<Fault>) {
        for (side, sign) in [("Left", 1.0f32), ("Right", -1.0)] {
            let of = |names: &[&str]| -> Vec<bool> {
                self.names
                    .iter()
                    .map(|n| {
                        n.strip_prefix(side)
                            .is_some_and(|n| names.iter().any(|m| n.starts_with(m)))
                    })
                    .collect()
            };
            let (arm, hand) = (of(&["Arm", "ForeArm", "Hand"]), of(&["ForeArm", "Hand"]));
            let (mut enters, mut leaves) = (Vec::new(), Vec::new());
            for (k, q) in self.parts.iter().enumerate() {
                if q.layer == Layer::Within {
                    continue;
                }
                for t in &q.triangles {
                    if t.iter()
                        .any(|i| self.share(&q.follows[*i as usize], &arm) > 0.05)
                    {
                        continue;
                    }
                    let t = t.map(|i| p[k][i as usize]);
                    let n = (t[1] - t[0]).cross(t[2] - t[0]).x * sign;
                    if n > 0.0 {
                        leaves.push(t);
                    } else {
                        enters.push(t);
                    }
                }
            }
            let (enters, leaves) = (Tree::new(enters), Tree::new(leaves));
            for (k, q) in self.parts.iter().enumerate() {
                if q.layer == Layer::Within {
                    continue;
                }
                let deep = each(q.places.len(), |i| {
                    if self.share(&q.follows[i], &hand) < 0.9 {
                        return 0.0;
                    }
                    let way = Vec3::X * sign;
                    let Some(out) = leaves.hit(p[k][i], way, 0.5) else {
                        return 0.0;
                    };
                    if enters.hit(p[k][i], way, out).is_some() {
                        0.0
                    } else {
                        out
                    }
                });
                if let Some((i, d)) = deep
                    .iter()
                    .enumerate()
                    .max_by(|a, b| a.1.total_cmp(b.1))
                    .filter(|(_, d)| **d > 0.002)
                {
                    all.push(Fault {
                        kind: Kind::Inside,
                        pose,
                        doing: String::new(),
                        at: p[k][i],
                        by: self.nearest_bone(k, i),
                        what: (q.layer, Layer::Bottom),
                        from: (0.0, 0.0),
                        much: d * 1000.0,
                    });
                }
            }
        }
    }

    /// Whether its hair goes through what it wears, and whether it covers the head it grows on.
    fn combed(&self, all: &mut Vec<Fault>) {
        let head = self.bone("Head").unwrap_or(0) as u16;
        let cloth: Vec<[Vec3; 3]> = self
            .parts
            .iter()
            .filter(|p| p.layer > Layer::Skin)
            .flat_map(|p| p.triangles.iter().map(|t| t.map(|i| p.places[i as usize])))
            .collect();
        let cloth = Tree::new(cloth);
        for s in &self.hair {
            let many = s.wide.len();
            let through = each(many, |i| {
                let h = &s.points[i * s.each..(i + 1) * s.each];
                h.windows(2)
                    .position(|w| {
                        let d = w[1] - w[0];
                        let l = d.length();
                        l > 1e-6 && cloth.hit(w[0], d / l, l).is_some()
                    })
                    .map(|k| h[k])
            });
            let who: Vec<Vec3> = through.iter().flatten().copied().collect();
            let much = who.len() as f32 / many as f32 * 1000.0;
            if much > 2.0 {
                all.push(Fault {
                    kind: Kind::HairThrough,
                    pose: 0,
                    doing: String::new(),
                    at: who[who.len() / 2],
                    by: "Head".into(),
                    what: (Layer::Skin, Layer::Top),
                    from: (0.0, 0.0),
                    much,
                });
            }
        }
        // How far over the skull it stands: from the middle of its roots, further than those are by so much. (Some hairs may; one in a thousand is a lock.)
        for s in self.hair.iter().filter(|s| s.wide.len() > 2000) {
            let tops = || s.points.chunks_exact(s.each).map(|h| h[0]);
            let low = tops().fold(Vec3::MAX, Vec3::min);
            let high = tops().fold(Vec3::MIN, Vec3::max);
            let middle = Vec3::new(0.0, high.y - 0.095, (low.z + high.z) * 0.5);
            let mut over: Vec<(f32, Vec3)> = s
                .points
                .chunks_exact(s.each)
                .map(|h| {
                    h.iter()
                        .filter(|q| q.y > middle.y)
                        .map(|q| (q.distance(middle) - (h[0].distance(middle)).max(0.090), *q))
                        .max_by(|a, b| a.0.total_cmp(&b.0))
                        .unwrap_or((0.0, h[0]))
                })
                .collect();
            over.sort_by(|a, b| b.0.total_cmp(&a.0));
            let (far, at) = over[over.len() / 1000];
            // (Curls stand further, all of them.)
            let all_do = over[over.len() / 5].0;
            if far > 0.045_f32.max(0.028 + 1.6 * all_do) {
                all.push(Fault {
                    kind: Kind::HairOff,
                    pose: 0,
                    doing: String::new(),
                    at,
                    by: "Head".into(),
                    what: (Layer::Skin, Layer::Skin),
                    from: (0.0, 0.0),
                    much: far * 1000.0,
                });
            }
        }
        // Where hair grows thick: as many roots around as anywhere.
        let roots: Vec<Vec3> = self
            .hair
            .iter()
            .flat_map(|s| s.points.chunks_exact(s.each))
            // (Hair that is cut to a few millimetres hides nothing, and is not asked to.)
            .filter(|h| h.windows(2).map(|w| w[0].distance(w[1])).sum::<f32>() > 0.014)
            .map(|h| h[0])
            // (Those of a head: what is as low as a mouth and before the back of an ear is a beard, and neither a nose nor an ear is asked to be covered by it.)
            .filter(|q| q.y > 0.0)
            .filter(|q| q.y > self.lips.y + 0.050 || q.z < self.lips.z - 0.125)
            .collect();
        if roots.len() < 2000 {
            return;
        }
        let cell = |q: Vec3| (q / 0.008).floor().as_ivec3();
        let mut grid: std::collections::HashMap<glam::IVec3, u32> =
            std::collections::HashMap::new();
        for q in &roots {
            *grid.entry(cell(*q)).or_default() += 1;
        }
        let around = |q: Vec3| -> u32 {
            let c = cell(q);
            (0..27)
                .filter_map(|i| {
                    grid.get(&(c + glam::IVec3::new(i % 3 - 1, i / 3 % 3 - 1, i / 9 - 1)))
                })
                .sum()
        };
        let skin: Vec<[Vec3; 3]> = self
            .parts
            .iter()
            .filter(|p| p.layer == Layer::Skin)
            .flat_map(|p| {
                p.triangles
                    .iter()
                    .filter(|t| {
                        t.iter().all(|i| {
                            p.follows[*i as usize]
                                .iter()
                                .any(|f| f.0 == head && f.1 > 0.5)
                        })
                    })
                    .map(|t| t.map(|i| p.places[i as usize]))
            })
            .collect();
        let mut counts: Vec<u32> = skin
            .iter()
            .map(|t| around((t[0] + t[1] + t[2]) / 3.0))
            .collect();
        let own = counts.clone();
        // (And where none grows at all, however short it is: within a few millimetres.)
        let near = {
            const CELL: f32 = 0.003;
            let cell = |q: Vec3| (q / CELL).floor().as_ivec3();
            let mut grid: std::collections::HashMap<glam::IVec3, u32> =
                std::collections::HashMap::new();
            for s in &self.hair {
                // (Those of a head: between them and a beard there is a forehead.)
                let of_beard = |q: Vec3| q.z > self.lips.z - 0.085 && q.y < self.lips.y + 0.050;
                for h in s
                    .points
                    .chunks_exact(s.each)
                    .filter(|h| h[0].y > 0.0 && !of_beard(h[0]))
                {
                    if h.windows(2).map(|w| w[0].distance(w[1])).sum::<f32>() > 0.003 {
                        *grid.entry(cell(h[0])).or_default() += 1;
                    }
                }
            }
            each(skin.len(), |i| {
                let c = cell((skin[i][0] + skin[i][1] + skin[i][2]) / 3.0);
                (0..27)
                    .filter_map(|i| {
                        grid.get(&(c + glam::IVec3::new(i % 3 - 1, i / 3 % 3 - 1, i / 9 - 1)))
                    })
                    .sum::<u32>()
            })
        };
        let often = {
            let mut n: Vec<u32> = near.iter().copied().filter(|n| *n > 0).collect();
            n.sort_unstable();
            n.get(n.len() / 2).copied().unwrap_or(1).max(1) as f32
        };
        counts.sort_unstable();
        let grown: Vec<u32> = counts.into_iter().filter(|c| *c > 0).collect();
        let usual = grown.get(grown.len() * 3 / 4).copied().unwrap_or(0) as f32;
        const SIZE: f32 = 0.001;
        // (Cropped to some millimetres, it is mostly told by the picture of the skin under it: there one sees skin between hairs everywhere.)
        let cropped = {
            let mut long: Vec<f32> = self
                .hair
                .iter()
                .flat_map(|s| s.points.chunks_exact(s.each))
                .filter(|h| h[0].y > 0.0)
                .map(|h| h.windows(2).map(|w| w[0].distance(w[1])).sum::<f32>())
                .collect();
            long.sort_by(f32::total_cmp);
            long.get(long.len() / 2).is_none_or(|l| *l < 0.008)
        };
        if cropped {
            return;
        }
        for (a, b) in [
            (0.0f32, 0.25f32),
            (0.0, 0.9),
            (0.9, 0.4),
            (-0.9, 0.4),
            (std::f32::consts::PI, 0.3),
            (1.6, 0.2),
            (-1.6, 0.2),
        ] {
            let eye = Vec3::new(a.sin() * b.cos(), b.sin(), a.cos() * b.cos());
            let right = Vec3::Y.cross(eye).normalize();
            let up = eye.cross(right);
            let middle = roots.iter().sum::<Vec3>() / roots.len() as f32;
            const W: usize = 360;
            let flat = |q: Vec3| {
                let q = q - middle;
                Vec3::new(
                    q.dot(right) / SIZE + 180.0,
                    q.dot(up) / SIZE + 180.0,
                    q.dot(eye),
                )
            };
            // The skin that is seen, and whether hair grows there.
            let mut deep = vec![(f32::MIN, 0.0f32); W * W];
            let mut grows = vec![0.0f32; W * W];
            for ((t, n), m) in skin.iter().zip(&own).zip(&near) {
                let [a, b, c] = t.map(flat);
                let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
                if area <= 1e-6 {
                    continue;
                }
                let (lo, hi) = (a.min(b).min(c).max(Vec3::ZERO), a.max(b).max(c));
                for y in lo.y.ceil() as usize..=(hi.y.max(0.0) as usize).min(W - 1) {
                    for x in lo.x.ceil() as usize..=(hi.x.max(0.0) as usize).min(W - 1) {
                        let (fx, fy) = (x as f32, y as f32);
                        let u = ((b.x - fx) * (c.y - fy) - (b.y - fy) * (c.x - fx)) / area;
                        let v = ((c.x - fx) * (a.y - fy) - (c.y - fy) * (a.x - fx)) / area;
                        if u < 0.0 || v < 0.0 || u + v > 1.0 {
                            continue;
                        }
                        let z = u * a.z + v * b.z + (1.0 - u - v) * c.z;
                        if z > deep[y * W + x].0 {
                            deep[y * W + x] = (z, *n as f32 / usual.max(1.0));
                            grows[y * W + x] = *m as f32 / often;
                        }
                    }
                }
            }
            // How much of each pixel hairs cover, before it.
            let mut over = vec![0.0f32; W * W];
            for s in &self.hair {
                for (h, wide) in s.points.chunks_exact(s.each).zip(&s.wide) {
                    for w in h.windows(2) {
                        let (a, b) = (flat(w[0]), flat(w[1]));
                        let l = (b - a).truncate().length();
                        let steps = l.ceil().max(1.0) as usize;
                        for k in 0..steps {
                            let q = a.lerp(b, (k as f32 + 0.5) / steps as f32);
                            if q.x < 0.0 || q.y < 0.0 || q.x >= W as f32 || q.y >= W as f32 {
                                continue;
                            }
                            let i = q.y as usize * W + q.x as usize;
                            if q.z > deep[i].0 - 0.002 {
                                over[i] += wide / SIZE * l / steps as f32;
                            }
                        }
                    }
                }
            }
            // (Hair grows there; or none does, and it grows thick all around, a few centimetres off: who loses their hair loses it little by little, or from the brow.)
            let should: Vec<bool> = (0..W * W)
                .map(|i| {
                    let (_, much) = deep[i];
                    much > 0.45
                })
                .collect();
            let none: Vec<bool> = (0..W * W)
                .map(|i| {
                    if deep[i].0 == f32::MIN || grows[i] > 0.04 {
                        return false;
                    }
                    let (x, y) = ((i % W) as i32, (i / W) as i32);
                    [
                        (1, 0),
                        (1, 1),
                        (0, 1),
                        (-1, 1),
                        (-1, 0),
                        (-1, -1),
                        (0, -1),
                        (1, -1),
                    ]
                    .iter()
                    .all(|(dx, dy)| {
                        (1..=30).any(|k| {
                            let (nx, ny) = (x + 2 * k * dx, y + 2 * k * dy);
                            (0..W as i32).contains(&nx)
                                && (0..W as i32).contains(&ny)
                                && grows[ny as usize * W + nx as usize] > 0.5
                        })
                    })
                })
                .collect();
            // The largest round of it that is bare: how far each such pixel is from what is not.
            let bare: Vec<bool> = (0..W * W)
                .map(|i| {
                    let (x, y) = (i % W, i / W);
                    if x < 1 || y < 1 || x > W - 2 || y > W - 2 {
                        return false;
                    }
                    if none[i] {
                        return true;
                    }
                    if !should[i] {
                        return false;
                    }
                    let sum: f32 = [0, 1, 2]
                        .iter()
                        .flat_map(|dy| [0, 1, 2].map(|dx| over[(y + dy - 1) * W + x + dx - 1]))
                        .sum();
                    (-sum / 9.0).exp() > 0.5
                })
                .collect();
            let mut far: Vec<f32> = bare.iter().map(|b| if *b { 1e9 } else { 0.0 }).collect();
            for back in [false, true] {
                for n in 0..W * W {
                    let i = if back { W * W - 1 - n } else { n };
                    let (x, y) = ((i % W) as i32, (i / W) as i32);
                    let s = if back { 1 } else { -1 };
                    for (dx, dy, d) in [(s, 0, 1.0f32), (0, s, 1.0), (s, s, 1.414), (-s, s, 1.414)]
                    {
                        let (nx, ny) = (x + dx, y + dy);
                        if nx >= 0 && ny >= 0 && nx < W as i32 && ny < W as i32 {
                            far[i] = far[i].min(far[ny as usize * W + nx as usize] + d);
                        }
                    }
                }
            }
            let (i, most) = far
                .iter()
                .copied()
                .enumerate()
                .max_by(|a, b| a.1.total_cmp(&b.1))
                .unwrap_or((0, 0.0));
            let across = 2.0 * most * SIZE * 1000.0;
            // (A parting is a few millimetres wide, and opens at the brow. Where there is not one root, half of that is enough.)
            if across > if none[i] { 8.0 } else { 16.0 } {
                let at = middle
                    + right * ((i % W) as f32 - 180.0) * SIZE
                    + up * ((i / W) as f32 - 180.0) * SIZE
                    + eye * deep[i].0;
                if let Some(o) = all
                    .iter_mut()
                    .find(|o| o.kind == Kind::Bald && o.at.distance(at) < 0.05)
                {
                    o.much = o.much.max(across);
                } else {
                    all.push(Fault {
                        kind: Kind::Bald,
                        pose: 0,
                        doing: String::new(),
                        at,
                        by: "Head".into(),
                        what: (Layer::Skin, Layer::Skin),
                        from: (a, b),
                        much: across,
                    });
                }
            }
        }
    }
}

/// What someone measures, by name (millimetres, unless it says otherwise): what is written down of those a change is not to touch.
pub type Measures = std::collections::BTreeMap<String, f32>;

impl Someone {
    /// Their outline, their limbs, their chest, their face, and all that grows on them: enough for a change of any of these to be seen. What they wear counts as they do.
    pub fn measures(&self) -> Measures {
        let mut m = Measures::new();
        let rest = self.placed(&[]);
        let p = self.stood(&rest, &[]);
        let arm = self.bones_of(&["Arm", "ForeArm", "Hand"]);
        let points = |p: &[Vec<Vec3>], keep: &dyn Fn(&Part, usize) -> bool| -> Vec<Vec3> {
            self.parts
                .iter()
                .zip(p)
                .filter(|(q, _)| q.layer != Layer::Within)
                .flat_map(|(q, p)| {
                    q.triangles
                        .iter()
                        .filter(|t| keep(q, t[0] as usize))
                        .flat_map(|t| {
                            let [a, b, c] = t.map(|i| p[i as usize]);
                            [a, b, c, (a + b) * 0.5, (b + c) * 0.5, (c + a) * 0.5]
                        })
                        .collect::<Vec<_>>()
                })
                .collect()
        };
        let trunk = points(&p, &|q, i| self.share(&q.follows[i], &arm) < 0.3);
        let tall = trunk.iter().map(|q| q.y).fold(f32::MIN, f32::max);
        m.insert("height".into(), tall * 1000.0);
        // (How far a slice goes to each side.)
        let slice = |v: &[Vec3], low: f32, high: f32| -> (Vec3, Vec3) {
            v.iter()
                .filter(|q| q.y > low && q.y < high)
                .fold((Vec3::MAX, Vec3::MIN), |(a, b), q| (a.min(*q), b.max(*q)))
        };
        for k in 0..24 {
            let y = tall * (0.03 + 0.04 * k as f32);
            let (a, b) = slice(&trunk, y - 0.004, y + 0.004);
            if a.x > b.x {
                continue;
            }
            m.insert(format!("outline {k:02} wide"), (b.x - a.x) * 1000.0);
            m.insert(format!("outline {k:02} before"), b.z * 1000.0);
            m.insert(format!("outline {k:02} behind"), a.z * 1000.0);
        }
        // A chest: how far forward it is, in the line of each breast and between them, from the collarbones to the waist.
        let (neck, hips) = (self.at(&rest, "Neck"), self.at(&rest, "Hips"));
        for k in 0..12 {
            let y = neck.y - 0.06 - (neck.y - hips.y - 0.10) * k as f32 / 12.0;
            for (name, x) in [
                ("middle", 0.0f32),
                ("in", 0.045),
                ("line", 0.080),
                ("out", 0.115),
            ] {
                let z = trunk
                    .iter()
                    .filter(|q| (q.y - y).abs() < 0.006 && (q.x.abs() - x).abs() < 0.006)
                    .map(|q| q.z)
                    .fold(f32::MIN, f32::max);
                if z > f32::MIN {
                    m.insert(format!("chest {k:02} {name}"), z * 1000.0);
                }
            }
        }
        // Each limb, how thick it is along it, standing and in a stride: what a joint does when it bends shows there.
        for (pose, name) in [
            (None, "standing"),
            (Some(0.25), "stride"),
            (Some(0.75), "other stride"),
        ] {
            let bones = pose.map_or_else(|| self.placed(&[]), |t| self.stride(t));
            let p = self.stood(&bones, &[]);
            for (a, b) in [
                ("Arm", "ForeArm"),
                ("ForeArm", "Hand"),
                ("UpLeg", "Leg"),
                ("Leg", "Foot"),
                ("HandThumb2", "HandThumb3"),
                ("HandIndex1", "HandIndex2"),
                ("HandMiddle1", "HandMiddle2"),
                ("HandRing1", "HandRing2"),
                ("HandPinky1", "HandPinky2"),
            ] {
                let (from, to) = (
                    self.at(&bones, &format!("Left{a}")),
                    self.at(&bones, &format!("Left{b}")),
                );
                let who = self.bones_of(&[a, b]);
                let left: Vec<bool> = who
                    .iter()
                    .zip(&self.names)
                    .map(|(w, n)| *w && n.starts_with("Left"))
                    .collect();
                let v = points(&p, &|q, i| self.share(&q.follows[i], &left) > 0.5);
                let way = to - from;
                for t in [0.15f32, 0.5, 0.85, 1.0] {
                    let on = from + way * t;
                    let far: Vec<f32> = v
                        .iter()
                        .map(|q| *q - on)
                        .filter(|d| d.dot(way.normalize_or_zero()).abs() < 0.004)
                        .map(|d| {
                            (d - way.normalize_or_zero() * d.dot(way.normalize_or_zero())).length()
                        })
                        .filter(|d| *d < 0.18)
                        .collect();
                    if far.len() > 12 {
                        let mean = far.iter().sum::<f32>() / far.len() as f32;
                        m.insert(format!("{name} {a} {t:.2}"), mean * 1000.0);
                    }
                }
            }
        }
        // A face, from the front and from the side; its ears, its eyes.
        let head = self.at(&rest, "Head");
        let skull = points(&p, &|q, _| q.layer == Layer::Skin && !q.body);
        for k in 0..16 {
            let y = head.y - 0.10 + 0.018 * k as f32;
            let (a, b) = slice(&skull, y - 0.003, y + 0.003);
            if a.x > b.x {
                continue;
            }
            m.insert(format!("face {k:02} wide"), (b.x - a.x) * 1000.0);
            m.insert(format!("face {k:02} before"), (b.z - head.z) * 1000.0);
            m.insert(format!("face {k:02} behind"), (a.z - head.z) * 1000.0);
        }
        // What grows: how much of it, how long, how wide, how far it goes.
        for (k, s) in self.hair.iter().enumerate() {
            let many = s.wide.len() as f32;
            let long: f32 = s
                .points
                .chunks_exact(s.each)
                .map(|h| h.windows(2).map(|w| w[0].distance(w[1])).sum::<f32>())
                .sum();
            // (But for one in two hundred on each side: where a single hair ends is chance, and not the same on two processors.)
            let most = |of: fn(&Vec3) -> f32| {
                let mut v: Vec<f32> = s.points.iter().map(of).collect();
                v.sort_by(f32::total_cmp);
                let off = v.len() / 200;
                let at = |i: usize| v.get(i).copied().unwrap_or(0.0);
                (at(off), at(v.len().saturating_sub(1 + off)))
            };
            let (across, high) = (most(|q| q.x), most(|q| q.y));
            m.insert(format!("hair {k} hairs"), many);
            m.insert(format!("hair {k} long"), long / many * 1000.0);
            m.insert(
                format!("hair {k} wide (µm)"),
                s.wide.iter().sum::<f32>() / many * 1e6,
            );
            m.insert(format!("hair {k} spreads"), (across.1 - across.0) * 1000.0);
            m.insert(format!("hair {k} stands"), (high.1 - tall) * 1000.0);
            m.insert(format!("hair {k} falls"), high.0 * 1000.0);
        }
        // (Lashes and brows: blades, each on its own.)
        let eyes = |low: f32, high: f32| {
            let v: Vec<&[Vec3; 3]> = self
                .blades
                .iter()
                .filter(|t| {
                    let y = (t[0].y + t[1].y + t[2].y) / 3.0 - head.y;
                    y > low && y < high
                })
                .collect();
            let area: f32 = v
                .iter()
                .map(|[a, b, c]| (*b - *a).cross(*c - *a).length() * 0.5)
                .sum();
            (v.len() as f32, area * 1e6)
        };
        if !self.blades.is_empty() {
            let eye = self.eyes - head.y;
            for (name, low, high) in [
                ("lashes", eye - 0.016, eye + 0.0155),
                ("brows", eye + 0.0155, eye + 0.050),
            ] {
                let (many, area) = eyes(low, high);
                m.insert(format!("{name} (triangles)"), many);
                m.insert(format!("{name} (mm²)"), area);
            }
        }
        m
    }
    fn at(&self, bones: &[Mat4], name: &str) -> Vec3 {
        bones[self.bone(name).unwrap_or(0)].w_axis.truncate()
    }
    /// The bones of these names, on either side.
    fn bones_of(&self, names: &[&str]) -> Vec<bool> {
        self.names
            .iter()
            .map(|n| {
                ["Left", "Right"].iter().any(|s| {
                    n.strip_prefix(s).is_some_and(|n| {
                        names
                            .iter()
                            // (With those inside a limb, and the fingers of a hand.)
                            .any(|m| {
                                n.split("Roll").next() == Some(m)
                                    || *m == "Hand" && n.starts_with("Hand")
                            })
                    })
                })
            })
            .collect()
    }
}

/// Where each bone is, told as an engine tells it: a list of poses, each a list of sixteen numbers a bone, column by column, in the order of the file.
pub fn poses(text: &str) -> Result<Vec<Vec<Mat4>>, String> {
    let v: Vec<Vec<[f32; 16]>> = serde_json::from_str(text).map_err(|e| e.to_string())?;
    Ok(v.iter()
        .map(|p| p.iter().map(Mat4::from_cols_array).collect())
        .collect())
}
