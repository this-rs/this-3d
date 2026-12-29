//! A person in a file: a GLB that any engine opens — the skin and its pictures, the mouth, the eyes, an expression per morph target, what it plays as animations —, and
//! what an engine that knows it can do more with, under `extras.this`: hair as points with a direction, what an eye sees, what a mouth is made of.

use crate::frame::{self, Follows};
use crate::hair::Strand;
use crate::live::{WAY, linked};
use crate::locks::Long;
use crate::neck;
use crate::person::{Mesh, Moved, Person};
use crate::speech::Play;
use glam::Vec3;
use image::RgbImage;
use serde_json::{Value, json};

#[derive(Default)]
struct File {
    bin: Vec<u8>,
    views: Vec<Value>,
    reads: Vec<Value>,
}

fn numbers(v: impl Iterator<Item = f32>) -> Vec<u8> {
    v.flat_map(f32::to_le_bytes).collect()
}
/// Ranks among `many`, in two bytes each when they fit.
fn ranks(v: &[u32], many: usize) -> (Vec<u8>, u32) {
    if many <= 65_535 {
        (
            v.iter().flat_map(|i| (*i as u16).to_le_bytes()).collect(),
            5123,
        )
    } else {
        (v.iter().flat_map(|i| i.to_le_bytes()).collect(), 5125)
    }
}
fn bounds(v: impl Iterator<Item = Vec3>) -> (Vec3, Vec3) {
    v.fold((Vec3::MAX, Vec3::MIN), |(a, b), p| (a.min(p), b.max(p)))
}

impl File {
    fn put(&mut self, bytes: Vec<u8>) -> usize {
        while !self.bin.len().is_multiple_of(4) {
            self.bin.push(0);
        }
        self.views
            .push(json!({"buffer": 0, "byteOffset": self.bin.len(), "byteLength": bytes.len()}));
        self.bin.extend(bytes);
        self.views.len() - 1
    }
    fn read(&mut self, bytes: Vec<u8>, kind: u32, many: usize, of: &str) -> usize {
        let v = self.put(bytes);
        self.reads
            .push(json!({"bufferView": v, "componentType": kind, "count": many, "type": of}));
        self.reads.len() - 1
    }
    fn places(&mut self, p: &[Vec3]) -> usize {
        let (a, b) = bounds(p.iter().copied());
        let i = self.read(
            numbers(p.iter().flat_map(|p| p.to_array())),
            5126,
            p.len(),
            "VEC3",
        );
        self.reads[i]["min"] = json!(a.to_array());
        self.reads[i]["max"] = json!(b.to_array());
        i
    }
    fn vectors(&mut self, p: &[Vec3]) -> usize {
        self.read(
            numbers(p.iter().flat_map(|p| p.to_array())),
            5126,
            p.len(),
            "VEC3",
        )
    }
    /// Colours as any reader of glTF takes them: linear, in sixteen bits.
    fn colours(&mut self, c: impl Iterator<Item = Vec3>, many: usize) -> usize {
        let i = self.read(
            c.flat_map(|c| [c.x, c.y, c.z, 1.0])
                .flat_map(|x| ((x.clamp(0.0, 1.0) * 65535.0).round() as u16).to_le_bytes())
                .collect(),
            5123,
            many,
            "VEC4",
        );
        self.reads[i]["normalized"] = json!(true);
        i
    }
    fn indices(&mut self, v: &[u32], many: usize) -> usize {
        let (bytes, kind) = ranks(v, many);
        self.read(bytes, kind, v.len(), "SCALAR")
    }
    /// What each expression adds to a few vertices out of `many`; the others have nothing. In whole steps (`KHR_mesh_quantization`): places in parts of a metre by 32767 (three
    /// hundredths of a millimetre), slopes by 127. A face has sixty expressions, and most of the file is here.
    fn targets(&mut self, shapes: &[Moved], many: usize) -> Vec<Value> {
        shapes.iter().map(|s| {
            let at = (!s.at.is_empty()).then(|| { let (bytes, kind) = ranks(&s.at, many); (self.put(bytes), kind) });
            let mut few = |kind: u32, most: f32, v: &[Vec3]| {
                let steps: Vec<[i32; 3]> = v.iter().map(|p| p.to_array().map(|x| (x.clamp(-1.0, 1.0) * most).round() as i32)).collect();
                let (low, high) = steps.iter().fold(([0i32; 3], [0i32; 3]), |(a, b), p| (std::array::from_fn(|k| a[k].min(p[k])), std::array::from_fn(|k| b[k].max(p[k]))));
                let mut r = json!({"componentType": kind, "normalized": true, "count": many, "type": "VEC3", "min": low, "max": high});
                if let Some((i, of)) = at { let w = self.put(steps.iter().flatten().flat_map(|x| if kind == 5122 { (*x as i16).to_le_bytes().to_vec() } else { vec![*x as i8 as u8] }).collect()); r["sparse"] = json!({"count": v.len(), "indices": {"bufferView": i, "componentType": of}, "values": {"bufferView": w}}); }
                self.reads.push(r);
                self.reads.len() - 1
            };
            let (p, n) = (few(5122, 32767.0, &s.places), few(5120, 127.0, &s.normals));
            json!({"POSITION": p, "NORMAL": n})
        }).collect()
    }
    /// What each point of the skin of a head goes with (`to`: which joints of the file its chest, its neck and its head are). Where it goes on over the shoulders it goes with what is
    /// there: a collarbone that rises takes the foot of a neck along, and the two skins that meet there stay one.
    fn borne(p: &Person, m: &Mesh, to: [u8; 3]) -> Vec<Follows> {
        let mut all: Vec<Follows> = (0..m.places.len())
            .map(|i| {
                let [chest, neck, head] = m.follows.get(i).copied().unwrap_or([0.0, 0.0, 1.0]);
                Follows::of(vec![(to[2], head), (to[1], neck), (to[0], chest)])
            })
            .collect();
        let Some(b) = &p.body else { return all };
        let low: Vec<usize> = (0..m.follows.len())
            .filter(|i| m.follows[*i][0] > 0.0)
            .collect();
        let (at, own): (Vec<Vec3>, Vec<Follows>) =
            low.iter().map(|i| (m.places[*i], all[*i])).unzip();
        let on: Vec<Vec3> = b.live.places.iter().map(|q| Vec3::from(*q)).collect();
        let under = crate::flesh::upon(&on, &b.live.triangles, &b.bears, (&at, &own), 0.03);
        for (i, u) in low.iter().zip(under) {
            let Some((t, k)) = u else { continue };
            let there = Follows::between([
                (&b.bears[t[0] as usize], k.x),
                (&b.bears[t[1] as usize], k.y),
                (&b.bears[t[2] as usize], k.z),
            ]);
            let much = crate::genes::lisse(0.0, 0.25, m.follows[*i][0]);
            all[*i] = Follows::between([(&all[*i], 1.0 - much), (&there, much)]);
        }
        all
    }
    fn mesh(&mut self, m: &Mesh, material: usize, follows: &[Follows]) -> Value {
        let mut p = self.bare(m, material);
        let follows: Vec<([u8; 4], [f32; 4])> = follows.iter().map(|f| (f.who, f.much)).collect();
        self.follow(&mut p, &follows);
        if !m.shapes.is_empty() {
            p["targets"] = json!(self.targets(&m.shapes, m.places.len()));
        }
        p
    }
    /// The two skins of a head with, among their expressions, where each way their body can go takes them: what the points of the body that they go with do not already say.
    fn becoming(p: &Person, skins: [&Mesh; 2], links: &[Vec<[u16; 4]>; 2]) -> [Mesh; 2] {
        let mut out = skins.map(Clone::clone);
        let Some(b) = &p.body else { return out };
        // (Seen as one surface: they meet along a line that no light should show.)
        let places: Vec<Vec3> = skins
            .iter()
            .flat_map(|m| m.places.iter().copied())
            .collect();
        let first = skins[0].places.len() as u32;
        let mut indices = skins[0].indices.clone();
        indices.extend(skins[1].indices.iter().map(|i| i + first));
        let was = crate::attire::welded(&places, &places, &indices);
        for (k, by) in p.became.iter().enumerate() {
            let one: Vec<f32> = (0..p.became.len())
                .map(|j| f32::from(u8::from(j == k)))
                .collect();
            let body = b.live.moved(&[], &one);
            let now: Vec<Vec3> = places
                .iter()
                .zip(by.iter().flatten())
                .map(|(q, d)| *q + *d)
                .collect();
            let is = crate::attire::welded(&now, &places, &indices);
            let mut at = 0;
            for (m, links) in out.iter_mut().zip(links) {
                let mut s = Moved::default();
                for (i, l) in links.iter().enumerate() {
                    let [x, y, z, a, b, c] = linked(*l, &body);
                    let (d, n) = (
                        now[at] - places[at] - Vec3::new(x, y, z),
                        is[at] - was[at] - Vec3::new(a, b, c),
                    );
                    at += 1;
                    if d.length() > 6e-5 || n.length() > 0.01 {
                        s.at.push(i as u32);
                        s.places.push(d);
                        s.normals.push(n);
                    }
                }
                m.shapes.push(s);
            }
        }
        out
    }
    /// Which points of its body each of its own goes with (`live::link`).
    fn links(b: &crate::attire::Dressed, what: (&[Vec3], &[Follows]), most: f32) -> Vec<[u16; 4]> {
        let on: Vec<Vec3> = b.live.places.iter().map(|q| Vec3::from(*q)).collect();
        crate::flesh::links(&on, &b.live.triangles, &b.bears, what, most)
    }
    fn lives(&mut self, p: &mut Value, l: &[[u16; 4]]) {
        let bytes = l.iter().flatten().flat_map(|x| x.to_le_bytes()).collect();
        p["attributes"]["_LIVE"] = json!(self.read(bytes, 5123, l.len(), "VEC4"));
    }
    /// The same, with the eight expressions of a scene, told for every vertex, in reals.
    fn grouped(
        &mut self,
        m: &Mesh,
        names: &[String],
        material: usize,
        follows: &[Follows],
    ) -> Value {
        let mut bare = m.clone();
        bare.shapes = Vec::new();
        let mut p = self.mesh(&bare, material, follows);
        let targets: Vec<Value> = crate::stage::grouped(m, names)
            .iter()
            .map(|d| json!({"POSITION": self.places(d)}))
            .collect();
        p["targets"] = json!(targets);
        p
    }
    fn ribbons(&mut self, r: &crate::stage::Ribbons, material: usize) -> Value {
        let a = json!({"POSITION": self.places(&r.places), "NORMAL": self.vectors(&r.normals), "TEXCOORD_0": self.read(numbers(r.uv.iter().flat_map(|u| u.to_array())), 5126, r.uv.len(), "VEC2"),
            "COLOR_0": self.colours(r.colours.iter().map(|c| Vec3::new(c[0], c[1], c[2])), r.colours.len())});
        json!({"attributes": a, "indices": self.indices(&r.indices, r.places.len()), "material": material})
    }
    /// The joints that each point follows, and how much. (In bytes, whose sum stays 255: the first one takes what rounding left.)
    fn follow(&mut self, p: &mut Value, follows: &[([u8; 4], [f32; 4])]) {
        let (mut bones, mut much) = (
            Vec::with_capacity(4 * follows.len()),
            Vec::with_capacity(4 * follows.len()),
        );
        for (who, w) in follows {
            let b: [u8; 3] = std::array::from_fn(|k| (w[k + 1] * 255.0).round() as u8);
            bones.extend(who);
            much.push(255 - b.iter().fold(0u8, |a, x| a.saturating_add(*x)));
            much.extend(b);
        }
        p["attributes"]["JOINTS_0"] = json!(self.read(bones, 5121, follows.len(), "VEC4"));
        let w = self.read(much, 5121, follows.len(), "VEC4");
        self.reads[w]["normalized"] = json!(true);
        p["attributes"]["WEIGHTS_0"] = json!(w);
    }
    /// A part of a body, or something worn on it.
    fn worn(&mut self, m: &Mesh, follows: &[crate::frame::Follows], material: usize) -> Value {
        let mut p = self.bare(m, material);
        let f: Vec<([u8; 4], [f32; 4])> = follows.iter().map(|f| (f.who, f.much)).collect();
        self.follow(&mut p, &f);
        p
    }
    fn bare(&mut self, m: &Mesh, material: usize) -> Value {
        let mut a = json!({"POSITION": self.places(&m.places), "NORMAL": self.vectors(&m.normals), "TEXCOORD_0": self.read(numbers(m.uv.iter().flat_map(|u| u.to_array())), 5126, m.uv.len(), "VEC2")});
        if !m.colours.is_empty() {
            a["COLOR_0"] = json!(self.read(
                numbers(m.colours.iter().flatten().copied()),
                5126,
                m.colours.len(),
                "VEC4"
            ));
        }
        // (What each point is made of is a number of its own, not a part of its colour: a reader that knows only glTF is given colours from 0 to 1.)
        if !m.kinds.is_empty() {
            a["_KIND"] = json!(self.read(
                numbers(m.kinds.iter().map(|k| f32::from(*k))),
                5126,
                m.kinds.len(),
                "SCALAR"
            ));
        }
        json!({"attributes": a, "indices": self.indices(&m.indices, m.places.len()), "material": material})
    }
    /// Hair: a point each — its root, the skin it stands on, its way and width, its colour and length, the triangle that holds it.
    fn hair(&mut self, s: &[Strand], material: usize, on: usize) -> Vec<Value> {
        let small = |v: Vec3, w: f32| {
            [v.x, v.y, v.z, w].map(|x| (x.clamp(-1.0, 1.0) * 127.0).round() as i8 as u8)
        };
        let roots: Vec<Vec3> = s.iter().map(|s| s.root).collect();
        let mut signed = |v: Vec<u8>| {
            let i = self.read(v, 5120, s.len(), "VEC4");
            self.reads[i]["normalized"] = json!(true);
            i
        };
        let (n, d) = (
            signed(s.iter().flat_map(|s| small(s.normal, 0.0)).collect()),
            signed(
                s.iter()
                    .flat_map(|s| small(s.towards, s.wide / 0.0002))
                    .collect(),
            ),
        );
        // (Its colour by its square root; its length in parts of six centimetres, by its square root too.)
        let c = self.read(
            s.iter()
                .flat_map(|s| {
                    [s.colour.x, s.colour.y, s.colour.z, s.length / 0.06]
                        .map(|x| (x.clamp(0.0, 1.0).sqrt() * 255.0).round() as u8)
                })
                .collect(),
            5121,
            s.len(),
            "VEC4",
        );
        self.reads[c]["normalized"] = json!(true);
        let t = self.read(
            s.iter().flat_map(|s| s.on.to_le_bytes()).collect(),
            5125,
            s.len(),
            "SCALAR",
        );
        // (A reader that knows nothing of roots would draw each as a dot: the one index leaves it a single one. One that does reads the attributes, not the indices.)
        let points = json!({"mode": 0, "attributes": {"POSITION": self.places(&roots), "COLOR_0": self.colours(s.iter().map(|s| s.colour), s.len()), "_NORMALE": n, "_VERS": d, "_COULEUR": c, "_TRIANGLE": t}, "indices": self.indices(&[0], s.len()), "material": material, "extras": {"this": {"sur": on}}});
        // (For a reader that does not know what a root and a direction are: each hair as a line, lying a little on its skin. One that does skips lines. The down is left
        // out: thinner than a line can be, it would show as specks on the skin.)
        let thick: Vec<&Strand> = s.iter().filter(|s| s.wide > crate::hair::DOWN).collect();
        let ends: Vec<Vec3> = thick
            .iter()
            .flat_map(|s| {
                let flat = (s.towards - s.normal * s.towards.dot(s.normal)).normalize_or(s.towards);
                [
                    s.root,
                    s.root + s.towards.lerp(flat, 0.3).normalize_or(s.towards) * s.length,
                ]
            })
            .collect();
        let lines = json!({"mode": 1, "attributes": {"POSITION": self.places(&ends), "COLOR_0": self.colours(thick.iter().flat_map(|s| [s.colour * 0.7, s.colour]), ends.len())}, "material": material});
        if thick.is_empty() {
            vec![points]
        } else {
            vec![points, lines]
        }
    }
    /// Hairs, one by one: see `stage::Hairs`.
    fn hairs(&mut self, h: &crate::stage::Hairs) -> Value {
        let nodes = self.read(
            h.nodes
                .iter()
                .flatten()
                .flat_map(|x| x.to_le_bytes())
                .collect(),
            5123,
            h.nodes.len(),
            "VEC4",
        );
        let colours = self.read(
            h.colours.iter().flatten().copied().collect(),
            5121,
            h.colours.len(),
            "VEC4",
        );
        for i in [nodes, colours] {
            self.reads[i]["normalized"] = json!(true);
        }
        let beside = self.read(
            h.beside
                .iter()
                .flatten()
                .flat_map(|x| x.to_le_bytes())
                .collect(),
            5123,
            h.beside.len(),
            "VEC2",
        );
        let borne = self.read(
            h.borne.iter().flatten().copied().collect(),
            5121,
            h.borne.len(),
            "VEC4",
        );
        self.reads[borne]["normalized"] = json!(true);
        json!({"noeuds": h.points, "points": nodes, "teintes": colours, "voisins": beside, "suit": borne, "de": h.low.to_array(), "grand": h.size, "vaut": h.stands_for})
    }
    /// The hair of a body: for each, its root, which way and how far it goes (in parts of six centimetres), how it bends (in parts of its length) and how wide it is (in parts of a tenth of a
    /// millimetre), its colour (by its square root), what it follows and which of its flesh.
    fn down(&mut self, b: &crate::attire::Dressed) -> Value {
        let d = &b.down;
        let byte = |x: f32| (x.clamp(-1.0, 1.0) * 127.0).round() as i8 as u8;
        let roots: Vec<Vec3> = d.iter().map(|h| h.root).collect();
        let ways = d
            .iter()
            .flat_map(|h| {
                let long = h.towards.length().max(1e-6);
                let w = h.towards / long;
                [byte(w.x), byte(w.y), byte(w.z), byte(long / 0.06)]
            })
            .collect();
        let bends = d
            .iter()
            .flat_map(|h| {
                let w = h.bend / h.towards.length().max(1e-6) * 0.5;
                [byte(w.x), byte(w.y), byte(w.z), byte(h.wide / 0.000_1)]
            })
            .collect();
        let tones = d
            .iter()
            .flat_map(|h| {
                let c = h
                    .colour
                    .to_array()
                    .map(|c| (c.clamp(0.0, 1.0).sqrt() * 255.0).round() as u8);
                [c[0], c[1], c[2], 255]
            })
            .collect();
        let mut own = json!({"attributes": {}});
        let worn: Vec<([u8; 4], [f32; 4])> =
            d.iter().map(|h| (h.follows.who, h.follows.much)).collect();
        self.follow(&mut own, &worn);
        let links: Vec<[u16; 4]> = d.iter().map(|h| h.link).collect();
        self.lives(&mut own, &links);
        let own = &own["attributes"];
        let (roots, ways, bends, tones) = (
            self.places(&roots),
            self.read(ways, 5120, d.len(), "VEC4"),
            self.read(bends, 5120, d.len(), "VEC4"),
            self.read(tones, 5121, d.len(), "VEC4"),
        );
        for i in [ways, bends, tones] {
            self.reads[i]["normalized"] = json!(true);
        }
        json!({"racines": roots, "sens": ways, "plis": bends, "teintes": tones, "os": own["JOINTS_0"], "poids": own["WEIGHTS_0"], "chair": own["_LIVE"]})
    }
    /// Long hair: as many points each, one after the other — their place, their colour and width —, and, for each of them, the triangle that holds the hair.
    fn locks(&mut self, s: &[Long], material: usize, on: usize) -> [Value; 2] {
        let nodes: Vec<Vec3> = s.iter().flat_map(|l| l.nodes.iter().copied()).collect();
        let many = s.first().map_or(1, |l| l.nodes.len());
        // (Its colour by its square root; its width in parts of four tenths of a millimetre. It thins towards its tip.)
        let c = self.read(
            s.iter()
                .flat_map(|l| {
                    (0..many)
                        .flat_map(move |k| {
                            let t = k as f32 / (many - 1) as f32;
                            let c = l.at(t);
                            [
                                c.x.sqrt(),
                                c.y.sqrt(),
                                c.z.sqrt(),
                                l.wide * (1.0 - 0.55 * t.powi(3)) / 0.0004,
                            ]
                        })
                        .map(|x| (x.clamp(0.0, 1.0) * 255.0).round() as u8)
                })
                .collect(),
            5121,
            nodes.len(),
            "VEC4",
        );
        self.reads[c]["normalized"] = json!(true);
        let t = self.read(
            s.iter().flat_map(|l| l.on.to_le_bytes()).collect(),
            5125,
            s.len(),
            "SCALAR",
        );
        let places = self.places(&nodes);
        let plain = self.colours(
            s.iter().flat_map(|l| std::iter::repeat_n(l.colour, many)),
            nodes.len(),
        );
        let points = json!({"mode": 0, "attributes": {"POSITION": places, "COLOR_0": plain, "_COULEUR": c}, "indices": self.indices(&[0], nodes.len()), "material": material, "extras": {"this": {"sur": on, "noeuds": many, "triangles": t}}});
        // (The same points, joined from the root to the tip, for a reader that only knows lines.)
        let joined: Vec<u32> = (0..s.len())
            .flat_map(|i| {
                (0..many - 1).flat_map(move |k| {
                    let a = (i * many + k) as u32;
                    [a, a + 1]
                })
            })
            .collect();
        let lines = json!({"mode": 1, "attributes": {"POSITION": places, "COLOR_0": plain}, "indices": self.indices(&joined, nodes.len()), "material": material});
        [points, lines]
    }
}

/// The person with its feet on the ground.
fn raised(p: &Person) -> std::borrow::Cow<'_, Person> {
    let Some(up) = p.body.as_ref().map(|b| Vec3::Y * b.lift) else {
        return std::borrow::Cow::Borrowed(p);
    };
    let mut p = p.clone();
    let lift = |v: &mut [Vec3]| {
        for q in v {
            *q += up;
        }
    };
    for (m, _, s) in &mut p.skins {
        lift(&mut m.places);
        for s in s {
            s.root += up;
        }
    }
    for l in p.locks.iter_mut().flatten() {
        lift(&mut l.nodes);
    }
    lift(&mut p.mouth.places);
    lift(&mut p.joints);
    for (c, b) in &mut p.eyes {
        *c += up;
        lift(&mut b.places);
    }
    if let Some(b) = &mut p.body {
        lift(&mut b.skin.0.places);
        lift(&mut b.joints);
        for q in &mut b.live.places {
            q[1] += up.y;
        }
        for d in &mut b.down {
            d.root += up;
        }
        for w in &mut b.worn {
            lift(&mut w.mesh.places);
        }
    }
    std::borrow::Cow::Owned(p)
}

/// How a body that waits moves: its chest with its breath, its shoulders with its chest, and a slow sway. By joint, at each of these times; it ends as it began.
fn idle(times: &[f32]) -> Vec<(usize, Vec<glam::Quat>)> {
    use std::f32::consts::TAU;
    let whole = times[times.len() - 1].max(1e-3);
    let wave = |t: f32, every: f32, off: f32| {
        (TAU * ((whole / every).round().max(1.0) * t / whole + off)).sin()
    };
    let turn = |x: f32, y: f32, z: f32| glam::Quat::from_euler(glam::EulerRot::XYZ, x, y, z);
    let of = |n: &str, by: &dyn Fn(f32) -> glam::Quat| {
        (
            frame::joint(n),
            times.iter().map(|t| by(*t)).collect::<Vec<_>>(),
        )
    };
    vec![
        of("spine0", &|t| {
            turn(0.0, 0.006 * wave(t, 9.0, 0.1), 0.010 * wave(t, 7.0, 0.0))
        }),
        of("spine2", &|t| {
            turn(-0.009 * wave(t, 3.8, 0.0), 0.0, -0.007 * wave(t, 7.0, 0.05))
        }),
        of("l_clavicle", &|t| {
            turn(0.0, 0.0, 0.011 * wave(t, 3.8, -0.04))
        }),
        of("r_clavicle", &|t| {
            turn(0.0, 0.0, -0.011 * wave(t, 3.8, -0.04))
        }),
        of("l_uparm", &|t| {
            turn(0.012 * wave(t, 7.0, 0.2), 0.0, 0.006 * wave(t, 3.8, 0.1))
        }),
        of("r_uparm", &|t| {
            turn(-0.010 * wave(t, 7.0, 0.15), 0.0, -0.006 * wave(t, 3.8, 0.1))
        }),
        of("l_lowarm", &|t| turn(0.014 * wave(t, 7.0, 0.3), 0.0, 0.0)),
        of("r_lowarm", &|t| turn(-0.012 * wave(t, 7.0, 0.27), 0.0, 0.0)),
    ]
}

/// What a file is for: to be looked at closely, with all that an engine that knows it can do with it; or to stand in a scene (`stage`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    Portrait,
    /// One that a scene is about: the eye comes near it.
    Lead,
    Scene,
}

/// Writes it. `plays`: what it can play, by name.
pub fn write(p: &Person, plays: &[(&str, Play)]) -> Result<Vec<u8>, String> {
    write_as(p, plays, Form::Portrait)
}

/// Writes it for this use.
pub fn write_as(p: &Person, plays: &[(&str, Play)], form: Form) -> Result<Vec<u8>, String> {
    let stage = form != Form::Portrait;
    // (Few points, and each as it is; or many, and none of them alone.)
    let small = form == Form::Scene;
    // (What its flesh does as it moves goes with all but the smallest.)
    let lives = !small;
    let picture = |i: &RgbImage, q: u8| -> Result<Vec<u8>, String> {
        let mut s = Vec::new();
        if small {
            use image::codecs::png::{CompressionType, FilterType, PngEncoder};
            i.write_with_encoder(PngEncoder::new_with_quality(
                &mut s,
                CompressionType::Best,
                FilterType::Adaptive,
            ))
        } else {
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut s, q).encode_image(i)
        }
        .map_err(|e| e.to_string())?;
        Ok(s)
    };
    let mime = if small { "image/png" } else { "image/jpeg" };
    let mut f = File::default();
    // (Whoever has a body stands on the ground; a head alone is where it was made.)
    let p = &raised(p);
    let low = stage.then(|| crate::stage::lighter(p, form)).transpose()?;
    let p = low.as_ref().map_or(&**p, |l| &l.0);
    let to = if p.body.is_some() {
        [frame::NECK as u8 - 1, frame::NECK as u8, frame::HEAD as u8]
    } else {
        [0, 1, 2]
    };
    // (The skin of a head goes on over a neck and the top of a chest: it moves there as they do.)
    let own = [&p.skins[0].0, &p.skins[1].0];
    let links = p.body.as_ref().filter(|_| lives).map(|b| {
        own.map(|m| {
            // (No further up than a jaw: a cheek does not go with a shoulder.)
            File::links(b, (&m.places, &File::borne(p, m, to)), 0.03)
        })
    });
    let grown = links.as_ref().filter(|_| !stage).map(|l| {
        let mut mouth = p.mouth.clone();
        mouth
            .shapes
            .extend(p.became.iter().map(|_| Moved::default()));
        let [face, scalp] = File::becoming(p, own, l);
        [face, scalp, mouth]
    });
    let skins = grown
        .as_ref()
        .map_or([own[0], own[1], &p.mouth], |g| [&g[0], &g[1], &g[2]]);
    let mut primitives: Vec<Value> = [(skins[0], 0), (skins[1], 1), (skins[2], 2)]
        .map(|(m, material)| {
            let follows = File::borne(p, m, to);
            if stage {
                f.grouped(m, &p.names, material, &follows)
            } else {
                f.mesh(m, material, &follows)
            }
        })
        .into();
    for (v, l) in primitives.iter_mut().zip(links.iter().flatten()) {
        f.lives(v, l);
    }
    // (Lashes go with the lids: they are among the skins, and have their expressions.)
    if let Some((_, lashes)) = &low {
        let follows = File::borne(p, lashes, to);
        primitives.push(f.grouped(lashes, &p.names, 3, &follows));
    }
    // Hair as data, among the skins, for an engine that knows it; and, apart, rigid on the head, as any reader draws it.
    let mut hair = Vec::new();
    if stage {
        let r = crate::stage::ribbons(p);
        if !r.indices.is_empty() {
            hair.push(f.ribbons(&r, 3));
        }
    } else {
        for (k, (_, _, s)) in p.skins.iter().enumerate() {
            if !s.is_empty() {
                let mut v = f.hair(s, 3, k);
                hair.extend(v.drain(1..));
                primitives.extend(v);
            }
        }
        for (k, l) in p.locks.iter().enumerate() {
            if !l.is_empty() {
                let [points, lines] = f.locks(l, 3, k);
                primitives.push(points);
                hair.push(lines);
            }
        }
    }
    // The person, its eyes, then its joints, each in the frame of the one that bears it; the eyes are in the head.
    let bones: Vec<(String, usize, Vec3)> = match &p.body {
        Some(b) => b
            .joints
            .iter()
            .enumerate()
            .map(|(k, at)| (crate::body::name(k), frame::JOINTS[k].1, *at))
            .collect(),
        None => p
            .joints
            .iter()
            .enumerate()
            .map(|(k, at)| (neck::NAMES[k].to_owned(), k.saturating_sub(1), *at))
            .collect(),
    };
    let first = if p.body.is_some() { 4 } else { 3 };
    let (neck, head) = (usize::from(to[1]), usize::from(to[2]));
    let mut nodes = vec![json!({"name": "person", "mesh": 0, "skin": 0})];
    let unbound: Vec<f32> = bones
        .iter()
        .flat_map(|j| glam::Mat4::from_translation(-j.2).to_cols_array())
        .collect();
    let unbound = f.read(numbers(unbound.into_iter()), 5126, bones.len(), "MAT4");
    // (After its expressions, the ways its body can go: no play goes any of them.)
    let ways: Vec<String> = links
        .iter()
        .flat_map(|_| p.body.iter().flat_map(|b| &b.live.ways))
        .map(|w| format!("{WAY}{}", w.name))
        .collect();
    let names: Vec<&str> = if stage {
        crate::stage::GROUPS.iter().map(|g| g.name).collect()
    } else {
        p.names.iter().chain(&ways).map(String::as_str).collect()
    };
    let mut meshes = vec![
        json!({"primitives": primitives, "weights": vec![0.0; names.len()], "extras": {"targetNames": names}}),
    ];
    for (k, (centre, b)) in p.eyes.iter().enumerate() {
        let places: Vec<Vec3> = b.places.iter().map(|q| *q - *centre).collect();
        let mut a = json!({"POSITION": f.places(&places), "NORMAL": f.vectors(&b.normals), "TEXCOORD_0": f.read(numbers(b.plane.iter().flat_map(|u| u.to_array())), 5126, b.plane.len(), "VEC2"),
            // (Its colours, for any reader: the white, the iris and the pupil, darkened where the lids are over them.)
            "COLOR_0": f.colours(b.colours(p.genes.iris).into_iter(), b.places.len())});
        // (What it sees of the outside, for an engine that draws it live: whereto, then how much.)
        if !small {
            a["_SEEN"] = json!(f.read(
                numbers(b.seen.iter().flat_map(|[x, y, z, w]| [
                    x * 0.5 + 0.5,
                    y * 0.5 + 0.5,
                    z * 0.5 + 0.5,
                    *w
                ])),
                5126,
                b.seen.len(),
                "VEC4"
            ));
        }
        meshes.push(json!({"primitives": [{"attributes": a, "indices": f.indices(&b.indices, b.places.len()), "material": 4}]}));
        nodes.push(json!({"name": (if k == 0 { "eye_left" } else { "eye_right" }), "mesh": meshes.len() - 1, "translation": (*centre - bones[head].2).to_array()}));
    }
    // What it wears and the skin that shows, on the same joints.
    if let Some(b) = &p.body {
        let mut primitives = Vec::new();
        for (k, (m, follows)) in [(&b.skin.0, &b.skin.1)]
            .into_iter()
            .chain(b.worn.iter().map(|w| (&w.mesh, &w.follows)))
            .enumerate()
        {
            let mut v = f.worn(m, follows, 5 + k);
            if lives {
                let links = k.checked_sub(1).map_or(&b.links, |w| &b.worn[w].links);
                f.lives(&mut v, links);
                // (How far a garment goes with it: told where only a part of it does.)
                if let Some(w) = k.checked_sub(1).map(|w| &b.worn[w])
                    && w.holds.iter().any(|h| *h < 1.0)
                {
                    v["attributes"]["_HELD"] = json!(f.read(
                        numbers(w.holds.iter().copied()),
                        5126,
                        w.holds.len(),
                        "SCALAR"
                    ));
                }
            }
            primitives.push(v);
        }
        let mut m = json!({"primitives": primitives});
        if form == Form::Lead && !b.down.is_empty() {
            // (And each hair of it, for one that draws them.)
            m["extras"] = json!({"this": {"duvet": f.down(b)}});
        }
        meshes.push(m);
        nodes.push(json!({"name": "body", "mesh": meshes.len() - 1, "skin": 0}));
    }
    // (The hair that any reader draws, borne by the head: its node comes after the joints.)
    let crown = (!hair.is_empty()).then(|| {
        let mut m = json!({"primitives": hair});
        if form == Form::Lead {
            // (And each hair, for one that draws them.)
            let sets: Vec<Value> = crate::stage::hairs(p).iter().map(|h| f.hairs(h)).collect();
            m["extras"] = json!({"this": {"meches": sets}});
        }
        meshes.push(m);
        (json!({"name": "hair", "mesh": meshes.len() - 1, "translation": (-bones[head].2).to_array()}), first + bones.len())
    });
    for (k, (name, by, at)) in bones.iter().enumerate() {
        let mut holds: Vec<usize> = (1..bones.len())
            .filter(|c| bones[*c].1 == k)
            .map(|c| first + c)
            .collect();
        if k == head {
            holds.extend([1, 2]);
            holds.extend(crown.as_ref().map(|c| c.1));
        }
        let mut n = json!({"name": name, "translation": (if k == 0 { *at } else { *at - bones[*by].2 }).to_array()});
        if !holds.is_empty() {
            n["children"] = json!(holds);
        }
        nodes.push(n);
    }
    nodes.extend(crown.map(|c| c.0));
    let mut animations = Vec::new();
    for (name, play) in plays.iter().filter(|(_, p)| p.times.len() > 1) {
        let t = f.read(
            numbers(play.times.iter().copied()),
            5126,
            play.times.len(),
            "SCALAR",
        );
        f.reads[t]["min"] = json!([play.times[0]]);
        f.reads[t]["max"] = json!([play.times[play.times.len() - 1]]);
        let w = if stage {
            numbers(crate::stage::parts(&play.weights, &p.names).into_iter())
        } else {
            let none = vec![0.0; ways.len()];
            numbers(
                play.weights
                    .iter()
                    .flat_map(|w| w.iter().chain(&none).copied()),
            )
        };
        let w = f.read(w, 5126, play.times.len() * names.len(), "SCALAR");
        let q = f.read(
            numbers(play.gaze.iter().flat_map(|[side, up]| {
                glam::Quat::from_euler(glam::EulerRot::YXZ, *side, -*up, 0.0).to_array()
            })),
            5126,
            play.times.len(),
            "VEC4",
        );
        // (A head that turns does it with its neck as much as with itself.)
        let turns = neck::SHARES.map(|s| {
            f.read(
                numbers(play.head.iter().flat_map(|[side, up, lean]| {
                    glam::Quat::from_euler(glam::EulerRot::YXZ, side * s, -up * s, lean * s)
                        .to_array()
                })),
                5126,
                play.times.len(),
                "VEC4",
            )
        });
        animations.push(json!({"name": name, "samplers": [{"input": t, "output": w}, {"input": t, "output": q}, {"input": t, "output": turns[0]}, {"input": t, "output": turns[1]}], "channels": [{"sampler": 2, "target": {"node": first + neck, "path": "rotation"}}, {"sampler": 3, "target": {"node": first + head, "path": "rotation"}}, {"sampler": 0, "target": {"node": 0, "path": "weights"}}, {"sampler": 1, "target": {"node": 1, "path": "rotation"}}, {"sampler": 1, "target": {"node": 2, "path": "rotation"}}]}));
    }
    // (A body that waits breathes, and is never quite still.)
    if p.body.is_some() {
        for (a, (_, play)) in animations
            .iter_mut()
            .zip(plays.iter().filter(|(_, p)| p.times.len() > 1))
        {
            for (joint, turns) in idle(&play.times) {
                let t = a["samplers"][0]["input"].clone();
                let q = f.read(
                    numbers(turns.iter().flat_map(|q| q.to_array())),
                    5126,
                    turns.len(),
                    "VEC4",
                );
                if let Some(s) = a["samplers"].as_array_mut() {
                    s.push(json!({"input": t, "output": q}));
                    let k = s.len() - 1;
                    if let Some(c) = a["channels"].as_array_mut() {
                        c.push(json!({"sampler": k, "target": {"node": first + joint, "path": "rotation"}}));
                    }
                }
            }
        }
    }
    // (A skin has a fourth picture, of the light that goes through it, for an engine that knows it.)
    let per = if stage { 3 } else { 4 };
    let mut images = Vec::new();
    for m in p
        .skins
        .iter()
        .map(|(_, m, _)| m)
        .chain(p.body.iter().map(|b| &b.skin.2))
    {
        for (i, q) in [
            (&m.colour, 92),
            (&m.normal, 92),
            (&m.sheet, 90),
            (&m.flesh, 88),
        ]
        .into_iter()
        .take(per)
        {
            let v = f.put(picture(i, q)?);
            images.push(json!({"bufferView": v, "mimeType": mime}));
        }
    }
    for m in p
        .body
        .iter()
        .flat_map(|b| &b.worn)
        .filter_map(|w| w.maps.as_ref())
    {
        for (i, q) in [(&m.colour, 90), (&m.normal, 90), (&m.sheet, 88)] {
            let v = f.put(picture(i, q)?);
            images.push(json!({"bufferView": v, "mimeType": mime}));
        }
    }
    // (The last picture of a scene: its hair.)
    let locks = if stage {
        let mut v = Vec::new();
        crate::stage::sheet()
            .write_with_encoder(image::codecs::png::PngEncoder::new(&mut v))
            .map_err(|e| e.to_string())?;
        let v = f.put(v);
        images.push(json!({"bufferView": v, "mimeType": "image/png"}));
        Some(images.len() - 1)
    } else {
        None
    };
    // (A body that lives: what its flesh does when it moves, `live`.)
    let living = p.body.as_ref().filter(|_| lives).map(|b| {
        // (One that a scene is about does not change its body: the one way it goes is to draw its muscles tight.)
        let live = crate::live::Live {
            ways: if stage {
                vec![b.tense.clone()]
            } else {
                b.live.ways.clone()
            },
            ..b.live.clone()
        };
        f.put(live.write())
    });
    let g = &p.genes;
    let skin = |name: &str, k: usize| {
        let mut m = json!({"name": name, "pbrMetallicRoughness": {"baseColorTexture": {"index": k}, "metallicFactor": 0.0, "metallicRoughnessTexture": {"index": k + 2}}, "normalTexture": {"index": k + 1}, "occlusionTexture": {"index": k + 2}, "extras": {"this": {"corps": true, "teint": true, "age": g.age, "plis": name == "face"}}});
        if per == 4 {
            m["emissiveTexture"] = json!({"index": k + 3});
        }
        m
    };
    let mut materials = vec![
        skin("face", 0),
        skin("head", per),
        json!({"name": "mouth", "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.3}, "extras": {"this": {"bouche": true}}}),
        json!({"name": "hair", "doubleSided": stage, "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": if stage { 0.78 } else { 0.4 }}, "extras": {"this": {"fil": !stage}}}),
        json!({"name": "eyes", "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.1}, "extras": {"this": {"oeil": {"seen": "_SEEN", "iris": [g.iris.x, g.iris.y, g.iris.z]}}}}),
    ];
    if let Some(b) = &p.body {
        materials.push(skin("body", 2 * per));
        let mut k = 3 * per;
        for w in &b.worn {
            // (`toile`: its weave. What has no picture says the weave of each point in `_KIND`, and how much each sees of the outside in the opacity of its colour.)
            let mut m = json!({"name": w.name, "doubleSided": true, "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 1.0}, "extras": {"this": {"toile": w.weave as u8}}});
            // (What is worn close goes with the flesh, as the skin under it does; the rest, with its bones.)
            if crate::close::NAMES.contains(&w.name) {
                m["extras"]["this"]["colle"] = json!(true);
            }
            if w.maps.is_some() {
                m["pbrMetallicRoughness"]["baseColorTexture"] = json!({"index": k});
                m["pbrMetallicRoughness"]["metallicRoughnessTexture"] = json!({"index": k + 2});
                m["normalTexture"] = json!({"index": k + 1});
                m["occlusionTexture"] = json!({"index": k + 2});
                k += 3;
            } else {
                m["pbrMetallicRoughness"]["roughnessFactor"] = json!(0.6);
                m["extras"]["this"]["points"] = json!(true);
            }
            materials.push(m);
        }
    }
    if let Some(k) = locks {
        materials[3]["pbrMetallicRoughness"]["baseColorTexture"] = json!({"index": k});
        materials[3]["alphaMode"] = json!("MASK");
        materials[3]["alphaCutoff"] = json!(0.4);
    }
    let mut doc = json!({
        "asset": {"version": "2.0", "generator": "this-3d people", "copyright": "Face shapes: ICT-FaceKit, (c) 2020 USC Institute for Creative Technologies, MIT. Body shapes: Momentum Human Rig, (c) Meta Platforms, Inc., Apache 2.0"},
        "scene": 0, "scenes": [{"nodes": if p.body.is_some() { vec![0, 3, 4] } else { vec![0, 3] }}], "nodes": nodes, "skins": [{"joints": (first..first + bones.len()).collect::<Vec<_>>(), "skeleton": first, "inverseBindMatrices": unbound}], "meshes": meshes, "animations": animations,
        "accessors": f.reads, "images": images, "textures": (0..images.len()).map(|i| json!({"source": i})).collect::<Vec<_>>(),
        "materials": materials,
        "bufferViews": f.views, "buffers": [{"byteLength": f.bin.len()}],
    });
    // (Only the expressions of the close file are written in whole steps.)
    if !stage {
        doc["extensionsUsed"] = json!(["KHR_mesh_quantization"]);
        doc["extensionsRequired"] = json!(["KHR_mesh_quantization"]);
    }
    if let Some(v) = living {
        doc["extras"] =
            json!({"this": {"live": v, "forme": if stage { "lead" } else { "portrait" }}});
    }
    if animations.is_empty() {
        doc.as_object_mut().map(|o| o.remove("animations"));
    }
    let mut text = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
    while !text.len().is_multiple_of(4) {
        text.push(b' ');
    }
    while !f.bin.len().is_multiple_of(4) {
        f.bin.push(0);
    }
    let mut s = Vec::with_capacity(28 + text.len() + f.bin.len());
    for x in [
        0x4654_6C67u32,
        2,
        (28 + text.len() + f.bin.len()) as u32,
        text.len() as u32,
        0x4E4F_534A,
    ] {
        s.extend(x.to_le_bytes());
    }
    s.extend(&text);
    for x in [f.bin.len() as u32, 0x004E_4942] {
        s.extend(x.to_le_bytes());
    }
    s.extend(&f.bin);
    Ok(s)
}
