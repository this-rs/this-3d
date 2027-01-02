//! A person in a file: a GLB that any engine opens — the skin and its pictures, the mouth, the eyes, an expression per morph target, what it plays as animations —, and
//! what an engine that knows it can do more with, under `extras.this`: hair as points with a direction, what an eye sees, what a mouth is made of.

use crate::fibre::{Grown, Shade};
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
/// How heavy a file the asset catalogue of a scene takes (`ASSET_LIMITS.bytes`), and what is kept of it for the text, which is written last.
const SCENE_BYTES: usize = 8 * 1024 * 1024;
const SCENE_TEXT: usize = 96 * 1024;

/// The pictures, each as `write` writes it at its quality, in no more than `room` altogether. Those of a scene are written without loss, and the last bits of a skin are its heaviest: when
/// there is no room for them they go, one after the other and from all pictures alike, before anything that one sees does.
fn pictures(
    asked: &[(&RgbImage, u8)],
    room: usize,
    write: impl Fn(&RgbImage, u8) -> Result<Vec<u8>, String>,
) -> Result<Vec<Vec<u8>>, String> {
    let mut takes = 0;
    for bits in 0..4 {
        let v = asked
            .iter()
            .map(|(i, q)| {
                if bits == 0 {
                    return write(i, *q);
                }
                let mut i = (*i).clone();
                // (Rounded, not cut: it would be darker. What is flat, at 128, stays flat.)
                let half = 1 << (bits - 1);
                for c in i.iter_mut() {
                    *c = c.saturating_add(half) >> bits << bits;
                }
                write(&i, *q)
            })
            .collect::<Result<Vec<_>, _>>()?;
        takes = v.iter().map(Vec::len).sum();
        if takes <= room {
            return Ok(v);
        }
    }
    Err(format!(
        "pictures of {takes} bytes, where a scene has room for {room}"
    ))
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
    fn put_shared_fit(
        &mut self,
        shares: &mut std::collections::BTreeMap<[u8; 32], usize>,
        key: [u8; 32],
        bytes: Vec<u8>,
    ) -> Result<usize, &'static str> {
        if let Some(&v) = shares.get(&key) {
            let view = &self.views[v];
            let start = view["byteOffset"].as_u64().ok_or("shared fit offset")? as usize;
            let len = view["byteLength"].as_u64().ok_or("shared fit length")? as usize;
            let end = start.checked_add(len).ok_or("shared fit range")?;
            if self.bin.get(start..end) != Some(bytes.as_slice()) {
                return Err("shared fit digest collision");
            }
            return Ok(v);
        }
        let v = self.put(bytes);
        shares.insert(key, v);
        Ok(v)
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
        let mut result = json!({"noeuds": h.points, "points": nodes, "teintes": colours, "voisins": beside, "suit": borne, "de": h.low.to_array(), "grand": h.size, "vaut": h.stands_for});
        if let Some(anchors) = &h.root_anchors {
            let count = h.colours.len();
            result["rootAnchors"] = if let Some((ints, floats)) =
                crate::hair_anchor::encode(anchors, count)
            {
                let ids = self.read(ints, 5125, count * 8, "SCALAR");
                let fields = self.read(floats, 5126, count * 8, "SCALAR");
                let eligible = anchors.iter().filter(|a| a.locally_eligible()).count();
                json!({"version":2,"status":"source-ground-only","count":count,"locallyEligibleCount":eligible,"localMaskRejectedCount":count-eligible,"ids":ids,"fields":fields,
                    "idLayout":["part","triangle","vertex0","vertex1","vertex2","seedLo","seedHi","sourceOrdinal"],
                    "fieldLayout":["bary0","bary1","bary2","normalX","normalY","normalZ","scalpMaskAtTriangleCentre","scalpMaskAtBarycentricRoot"],
                    "sourceDomain":"Ground.triangles before skin export; requires verified correspondence",
                    "rootOffsetM":-0.0004,"rootMaskProfile":"continuous-74-88-v1","physicalAttachmentQualified":false})
            } else {
                json!({"version":2,"status":"invalid-or-missing-source-anchor","physicalAttachmentQualified":false})
            };
        }
        result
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
    /// Long hair: as many points each, one after the other — their place, their colour and width, how they bend light —, and, for each hair, the triangle that holds it.
    fn locks(&mut self, s: &[Long], own: &Grown, material: usize, on: usize) -> [Value; 2] {
        let each = s[0].nodes.len();
        let nodes: Vec<Vec3> = s.iter().flat_map(|l| l.nodes.iter().copied()).collect();
        // (At each point: what it is, how wide, and the chance of its hair.)
        type Point = (Shade, f32, f32);
        let shades: Vec<Point> = s
            .iter()
            .enumerate()
            .flat_map(|(i, l)| {
                let (fibre, long) = (own.at(l.nodes[0]), l.length());
                // (Its own chance, the same all along it.)
                let chance = crate::noise::draw(glam::IVec3::new(i as i32, 0, 0), 77);
                (0..each).map(move |k| {
                    let t = k as f32 / (each - 1) as f32;
                    // (It thins towards its tip.)
                    let wide = l.wide * (1.0 - 0.55 * t.powi(3));
                    (fibre.at(t * long), wide, chance)
                })
            })
            .collect();
        let mut small = |v: &dyn Fn(&Point) -> [f32; 4]| {
            let bytes = shades
                .iter()
                .flat_map(v)
                .map(|x| (x.clamp(0.0, 1.0) * 255.0).round() as u8)
                .collect();
            let i = self.read(bytes, 5121, nodes.len(), "VEC4");
            self.reads[i]["normalized"] = json!(true);
            i
        };
        // (Its colour by its square root; its width in parts of four tenths of a millimetre.)
        let c = small(&|(s, wide, _)| {
            [
                s.colour.x.sqrt(),
                s.colour.y.sqrt(),
                s.colour.z.sqrt(),
                wide / 0.0004,
            ]
        });
        // (How much it bends light, from 1.4 to 1.6; how worn it is; how much goes through it; and its chance.)
        let f = small(&|(s, _, chance)| [(s.index - 1.4) / 0.2, s.worn, s.clear, *chance]);
        let t = self.read(
            s.iter().flat_map(|l| l.on.to_le_bytes()).collect(),
            5125,
            s.len(),
            "SCALAR",
        );
        let places = self.places(&nodes);
        let plain = self.colours(shades.iter().map(|s| s.0.colour), nodes.len());
        let points = json!({"mode": 0, "attributes": {"POSITION": places, "COLOR_0": plain, "_COULEUR": c, "_FIBRE": f}, "indices": self.indices(&[0], nodes.len()), "material": material, "extras": {"this": {"sur": on, "noeuds": each, "triangles": t}}});
        // (The same points, joined from the root to the tip, for a reader that only knows lines.)
        let joined: Vec<u32> = (0..s.len())
            .flat_map(|i| {
                (0..each - 1).flat_map(move |k| {
                    let a = (i * each + k) as u32;
                    [a, a + 1]
                })
            })
            .collect();
        let lines = json!({"mode": 1, "attributes": {"POSITION": places, "COLOR_0": plain}, "indices": self.indices(&joined, nodes.len()), "material": material});
        [points, lines]
    }
}

pub(crate) fn translate_positions(points: &mut [Vec3], offset: Vec3) {
    for q in points {
        *q += offset;
    }
}

/// The person with its feet on the ground.
fn raised(p: &Person) -> std::borrow::Cow<'_, Person> {
    let Some(up) = p.body.as_ref().map(|b| Vec3::Y * b.lift) else {
        return std::borrow::Cow::Borrowed(p);
    };
    let mut p = p.clone();
    let lift = |v: &mut [Vec3]| translate_positions(v, up);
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
    write_impl(p, plays, form, ExportPlan::legacy())
}

/// Separate opt-in export; the legacy write path never emits root metadata.
pub fn write_with_root_anchors(
    owner: &crate::person::PersonWithRootAnchors,
    plays: &[(&str, Play)],
    form: Form,
) -> Result<Vec<u8>, String> {
    write_impl(
        owner.person(),
        plays,
        form,
        ExportPlan {
            head: HeadExport::Normal,
            roots: Some(owner),
        },
    )
}

fn validate_root_sidecar(
    guides: &[Vec<Long>; 2],
    roots: &[Vec<crate::hair_anchor::RootAnchor>; 2],
) -> Result<(), String> {
    for (part, (guides, roots)) in guides.iter().zip(roots).enumerate() {
        if guides.len() != roots.len()
            || roots
                .iter()
                .zip(guides)
                .any(|(a, l)| a.part != part as u32 || a.triangle != l.on)
            || (!guides.is_empty() && crate::hair_anchor::encode(roots, guides.len()).is_none())
        {
            return Err("invalid or mismatched root sidecar".into());
        }
    }
    Ok(())
}
#[cfg(test)]
mod root_sidecar_tests {
    use super::*;
    use crate::hair_anchor::RootAnchor;
    #[test]
    fn refuses_wrong_rank_part_count_and_invalid_source() {
        let l = Long {
            nodes: vec![Vec3::ZERO; crate::locks::NODES],
            colour: Vec3::ONE,
            wide: 0.0001,
            on: 9,
        };
        let a = RootAnchor {
            part: 0,
            triangle: 9,
            vertices: [1, 2, 3],
            seed: 1,
            ordinal: 7,
            bary: [1., 0., 0.],
            normal: [0., 1., 0.],
            scalp_mask: 0.4,
            root_mask: 0.3,
        };
        let guides = [vec![l], vec![]];
        assert!(validate_root_sidecar(&guides, &[vec![a], vec![]]).is_ok());
        assert!(validate_root_sidecar(&guides, &[vec![], vec![]]).is_err());
        for bad in [
            RootAnchor { triangle: 8, ..a },
            RootAnchor { part: 1, ..a },
            RootAnchor {
                bary: [1., 1., 1.],
                ..a
            },
        ] {
            assert!(validate_root_sidecar(&guides, &[vec![bad], vec![]]).is_err());
        }
    }
}
/// Both GLBs are made from one native Person and one source hair draw.
/// The two head skins are kept at their complete native tessellation in
/// BOTH members. All other Lead prepasses stay on the original Person.
/// This is a geometry diagnostic, not admission of physical attachment.
pub struct LeadTransitionPair {
    pub source: Vec<u8>,
    pub conforming: Vec<u8>,
}

/// Opt-in diagnostic only. Head-only is explicit: body-cut / post-lift
/// correspondence and LIVE skin are separate gates, not silently omitted.
pub fn write_lead_transition_pair(
    genes: &crate::genes::Genes,
    wears: &crate::attire::Attire,
    finish: crate::person::Finish,
    plays: &[(&str, Play)],
) -> Result<LeadTransitionPair, String> {
    if finish.body {
        return Err("lead transition pair requires head-only source".into());
    }
    let (person, render) = crate::person::make_with_render_topology(genes, wears, finish);
    let render = render.map_err(|why| format!("render transition refused: {why:?}"))?;
    write_pair(&person, plays, &render, None)
}

/// Explicit combined diagnostic; root metadata remains the original source
/// ground in both pair members. No claim that a split render triangle owns it.
pub fn write_lead_transition_pair_with_root_anchors(
    genes: &crate::genes::Genes,
    wears: &crate::attire::Attire,
    finish: crate::person::Finish,
    plays: &[(&str, Play)],
    admit: bool,
) -> Result<LeadTransitionPair, String> {
    if finish.body {
        return Err("lead transition pair requires head-only source".into());
    }
    let (owner, render) =
        crate::person::make_with_root_anchors_and_render_topology(genes, wears, finish, admit);
    let render = render.map_err(|why| format!("render transition refused: {why:?}"))?;
    write_pair(owner.person(), plays, &render, Some(&owner))
}

fn write_pair(
    person: &Person,
    plays: &[(&str, Play)],
    render: &crate::render_topology::RenderTopology,
    roots: Option<&crate::person::PersonWithRootAnchors>,
) -> Result<LeadTransitionPair, String> {
    if person.body.is_some() || render.transitions.is_empty() {
        return Err("no qualified source transition for this head".into());
    }
    // Both optional products were generated synchronously from this producer.
    let source = write_impl(
        person,
        plays,
        Form::Lead,
        ExportPlan {
            head: HeadExport::Source,
            roots,
        },
    )?;
    let conforming = write_impl(
        person,
        plays,
        Form::Lead,
        ExportPlan {
            head: HeadExport::Conforming(render),
            roots,
        },
    )?;
    Ok(LeadTransitionPair { source, conforming })
}

#[derive(Clone, Copy)]
enum HeadExport<'a> {
    Normal,
    Source,
    Conforming(&'a crate::render_topology::RenderTopology),
}

// One export dispatcher; additional physical source sidecars must be
// composed here against the same immutable Person rather than a second owner.
#[derive(Clone, Copy)]
struct ExportPlan<'a> {
    head: HeadExport<'a>,
    roots: Option<&'a crate::person::PersonWithRootAnchors>,
}

impl ExportPlan<'_> {
    fn legacy() -> Self {
        Self {
            head: HeadExport::Normal,
            roots: None,
        }
    }
}

fn write_impl(
    p: &Person,
    plays: &[(&str, Play)],
    form: Form,
    export: ExportPlan<'_>,
) -> Result<Vec<u8>, String> {
    let head_export = export.head;
    if let Some(owner) = export.roots {
        if !std::ptr::eq(owner.person(), p) {
            return Err("root sidecar belongs to a different source Person".into());
        }
        validate_root_sidecar(&p.locks, owner.root_anchors())?;
    }
    let full_head = !matches!(head_export, HeadExport::Normal);
    if full_head && (form != Form::Lead || p.body.is_some()) {
        return Err("invalid head transition export domain".into());
    }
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
    let low = if full_head {
        Some(crate::stage::lighter_full_head(p)?)
    } else {
        stage.then(|| crate::stage::lighter(p, form)).transpose()?
    };
    let p = low.as_ref().map_or(&**p, |l| &l.0);
    let to = if p.body.is_some() {
        [frame::NECK as u8 - 1, frame::NECK as u8, frame::HEAD as u8]
    } else {
        [0, 1, 2]
    };
    // (The skin of a head goes on over a neck and the top of a chest: it moves there as they do.)
    let own = match head_export {
        HeadExport::Conforming(render) => [&render.skins[0].mesh, &render.skins[1].mesh],
        _ => [&p.skins[0].0, &p.skins[1].0],
    };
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
    // Source-domain triangle ranks are not visible triangle indices. Keep
    // these extras independent from all existing hair attributes and only
    // emit them for the opt-in paired Lead geometry.
    match head_export {
        HeadExport::Normal => {}
        HeadExport::Source => {
            for primitive in &mut primitives[..2] {
                primitive["extras"]["this"]["renderTopology"] = json!({
                    "version":1,"status":"source-topology-unreduced",
                    "physicalAttachmentQualified":false,
                });
            }
        }
        HeadExport::Conforming(render) => {
            for (k, primitive) in primitives[..2].iter_mut().enumerate() {
                let skin = &render.skins[k];
                let bytes = |values: &[u32]| {
                    values
                        .iter()
                        .flat_map(|x| x.to_le_bytes())
                        .collect::<Vec<_>>()
                };
                let source = f.read(
                    bytes(&skin.source_vertices),
                    5125,
                    skin.source_vertices.len(),
                    "SCALAR",
                );
                let parents = f.read(
                    bytes(&skin.parent_ranks),
                    5125,
                    skin.parent_ranks.len(),
                    "SCALAR",
                );
                let bary = f.read(
                    numbers(skin.parent_barycentrics.iter().flatten().flatten().copied()),
                    5126,
                    9 * skin.parent_barycentrics.len(),
                    "SCALAR",
                );
                let transport: Vec<u32> = skin
                    .anchor_transport
                    .iter()
                    .flat_map(|state| {
                        use crate::render_topology::AnchorTransport::*;
                        match state {
                            Unchanged { render_rank } => [0, *render_rank],
                            NeedsRequalification => [1, u32::MAX],
                            Hidden => [2, u32::MAX],
                        }
                    })
                    .collect();
                let transport_id = f.read(bytes(&transport), 5125, transport.len(), "SCALAR");
                primitive["extras"]["this"]["renderTopology"] = json!({
                    "version":1,"status":"render-topology-candidate",
                    "sourceDomain":"native Ground/Surface before skin export; not render rank",
                    "physicalAttachmentQualified":false,
                    "sourceVertexIds":source,"parentSourceRanks":parents,
                    "parentBarycentrics":bary,"sourceTransport":transport_id,
                    "transportStatusLayout":["unchanged","needs-requalification","hidden"],
                    "transportStride":2,"noRenderRank":u32::MAX,
                    "transitions":render.transitions.iter().filter(|t| t.coarse == k).map(|t|
                        json!({"ends":t.ends,"middle":t.middle})
                    ).collect::<Vec<_>>(),
                });
            }
        }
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
        let own = Grown::of(&p.genes);
        for (k, l) in p.locks.iter().enumerate() {
            if !l.is_empty() {
                let [points, lines] = f.locks(l, &own, 3, k);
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
    let life = crate::eyes::Life::of(&p.genes);
    for (k, (centre, b)) in p.eyes.iter().enumerate() {
        let places: Vec<Vec3> = b.places.iter().map(|q| *q - *centre).collect();
        let mut a = json!({"POSITION": f.places(&places), "NORMAL": f.vectors(&b.normals), "TEXCOORD_0": f.read(numbers(b.plane.iter().flat_map(|u| u.to_array())), 5126, b.plane.len(), "VEC2"),
            // (Its colours, for any reader: the white, the iris and the pupil, darkened where the lids are over them.)
            "COLOR_0": f.colours(b.colours(p.genes.iris, &life, centre.x.signum()).into_iter(), b.places.len())});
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
        let mut fitted_supports = std::collections::BTreeMap::new();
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
            if !stage {
                if k > 0
                    && let Some(cloth) = &b.worn[k - 1].native_cloth
                {
                    let state = match cloth.write_for_mesh(m, Vec3::Y * b.lift) {
                        Ok(bytes) => {
                            json!({"status":"retained","schema":"THISCLT2","bufferView":f.put(bytes),"renderVertices":cloth.render.len()})
                        }
                        Err(reason) => json!({"status":"refused","reason":reason}),
                    };
                    v["extras"]["this"]["cloth"] = state;
                }
                if k > 0
                    && let Some(fit) = &b.worn[k - 1].fitted_cloth
                {
                    let state = match fit.write_bound(m, follows, Vec3::Y * b.lift).and_then(|bytes|{
                        let raw_hex=crate::close_fit::digest_hex(&bytes);
                        let packed=crate::close_fit::Packed::from_raw(&bytes)?;
                        let support_sha=crate::close_fit::digest(&packed.support);
                        let support_hex=crate::close_fit::digest_hex(&packed.support);
                        let garment_hex=crate::close_fit::digest_hex(&packed.garment);
                        let shared=f.put_shared_fit(&mut fitted_supports,support_sha,packed.support)?;
                        Ok(json!({"status":"retained","schema":"THISFIT3-PACK1","sha256":raw_hex,"packedSha256":garment_hex,"supportSha256":support_hex,"supportBufferView":shared,"bufferView":f.put(packed.garment),"rawBytes":packed.raw_bytes,"renderVertices":fit.render_rank.len(),"semantics":"static-native-fit-only"}))
                    }) {
                        Ok(state)=>state,
                        Err(reason)=>json!({"status":"refused","reason":reason}),
                    };
                    v["extras"]["this"]["fittedCloth"] = state;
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
            let sets: Vec<Value> = crate::stage::hairs(p, export.roots.map(|s| s.root_anchors()))
                .iter()
                .map(|h| f.hairs(h))
                .collect();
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
    let mut asked: Vec<(&RgbImage, u8)> = Vec::new();
    for m in p
        .skins
        .iter()
        .map(|(_, m, _)| m)
        .chain(p.body.iter().map(|b| &b.skin.2))
    {
        asked.extend(
            [
                (&m.colour, 92),
                (&m.normal, 92),
                (&m.sheet, 90),
                (&m.flesh, 88),
            ]
            .into_iter()
            .take(per),
        );
    }
    for m in p
        .body
        .iter()
        .flat_map(|b| &b.worn)
        .filter_map(|w| w.maps.as_ref())
    {
        asked.extend([(&m.colour, 90), (&m.normal, 90), (&m.sheet, 88)]);
    }
    // (The last picture of a scene: its hair.)
    let cards = if stage {
        let mut v = Vec::new();
        crate::stage::sheet()
            .write_with_encoder(image::codecs::png::PngEncoder::new(&mut v))
            .map_err(|e| e.to_string())?;
        Some(v)
    } else {
        None
    };
    let room = if small {
        SCENE_BYTES.saturating_sub(SCENE_TEXT + f.bin.len() + cards.as_ref().map_or(0, Vec::len))
    } else {
        usize::MAX
    };
    let mut images = Vec::new();
    for v in pictures(&asked, room, picture)? {
        let v = f.put(v);
        images.push(json!({"bufferView": v, "mimeType": mime}));
    }
    let locks = cards.map(|v| {
        let v = f.put(v);
        images.push(json!({"bufferView": v, "mimeType": "image/png"}));
        images.len() - 1
    });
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
        json!({"name": "eyes", "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.1}, "extras": {"this": {"oeil": {"seen": "_SEEN", "iris": [g.iris.x, g.iris.y, g.iris.z],
            "vecu": {"blanc": life.white.to_array(), "vaisseaux": life.vessels, "anneau": life.ring, "bord": life.rim, "fane": life.faded, "pupille": life.pupil, "trouble": life.haze, "taches": life.stain}}}}}),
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
    if let Some(receipts) = export.roots.and_then(|s| s.hair_admission()) {
        doc["extras"]["this"]["longHairAdmission"] = json!({
            "status":"source-ground-only",
            "rootMaskProfile":"continuous-74-88-v1",
            "parts": receipts.iter().map(|r| json!({
                "sourceCount":r.source_count,"keptCount":r.kept_count,
                "rejectedCount":r.rejected.len(),"widthAdjusted":r.width_adjusted,
                "outsideMask":r.rejected.iter().filter(|(_,why)|*why == crate::locks::RootRejection::OutsideMask).count(),
                "densityTransition":r.rejected.iter().filter(|(_,why)|*why == crate::locks::RootRejection::DensityTransition).count(),
                "invalidAnchor":r.rejected.iter().filter(|(_,why)|*why == crate::locks::RootRejection::InvalidAnchor).count(),
            })).collect::<Vec<_>>(),
        });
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
    if small && 28 + text.len() + f.bin.len() > SCENE_BYTES {
        return Err(format!(
            "a person of {} bytes: a scene takes {SCENE_BYTES}",
            28 + text.len() + f.bin.len()
        ));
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

#[cfg(test)]
mod lead_transition_tests {
    use super::*;
    use crate::{attire::Attire, genes::Genes, person::Finish};

    fn document(blob: &[u8]) -> (Value, &[u8]) {
        assert_eq!(&blob[..4], b"glTF");
        let length = u32::from_le_bytes(blob[12..16].try_into().unwrap()) as usize;
        assert_eq!(&blob[16..20], b"JSON");
        let doc = serde_json::from_slice(&blob[20..20 + length]).unwrap();
        assert_eq!(&blob[24 + length..28 + length], b"BIN\0");
        (doc, &blob[28 + length..])
    }

    fn rank(v: &Value) -> usize {
        usize::try_from(v.as_u64().unwrap()).unwrap()
    }

    fn view<'a>(doc: &Value, bin: &'a [u8], id: &Value) -> &'a [u8] {
        let v = &doc["bufferViews"][rank(id)];
        let offset = rank(&v["byteOffset"]);
        let length = rank(&v["byteLength"]);
        &bin[offset..offset + length]
    }

    fn data<'a>(doc: &Value, bin: &'a [u8], id: &Value) -> &'a [u8] {
        let a = &doc["accessors"][rank(id)];
        assert!(a.get("sparse").is_none());
        assert_eq!(
            a.get("byteOffset")
                .and_then(Value::as_u64)
                .unwrap_or_default(),
            0
        );
        view(doc, bin, &a["bufferView"])
    }

    fn u32s(bytes: &[u8]) -> Vec<u32> {
        let (array, rest) = bytes.as_chunks::<4>();
        assert!(rest.is_empty());
        array.iter().copied().map(u32::from_le_bytes).collect()
    }

    fn f32s(bytes: &[u8]) -> Vec<f32> {
        let (array, rest) = bytes.as_chunks::<4>();
        assert!(rest.is_empty());
        array.iter().copied().map(f32::from_le_bytes).collect()
    }

    fn indices(doc: &Value, bin: &[u8], primitive: &Value) -> Vec<u32> {
        let id = &primitive["indices"];
        let bytes = data(doc, bin, id);
        match rank(&doc["accessors"][rank(id)]["componentType"]) {
            5121 => bytes.iter().map(|x| u32::from(*x)).collect(),
            5123 => bytes
                .as_chunks::<2>()
                .0
                .iter()
                .copied()
                .map(u16::from_le_bytes)
                .map(u32::from)
                .collect(),
            5125 => u32s(bytes),
            _ => panic!("unexpected index component"),
        }
    }

    fn same_data(a: &Value, ba: &[u8], ia: &Value, b: &Value, bb: &[u8], ib: &Value) {
        assert_eq!(data(a, ba, ia), data(b, bb, ib));
    }

    fn hair_mesh(doc: &Value) -> &Value {
        let node = doc["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["name"] == "hair")
            .unwrap();
        &doc["meshes"][rank(&node["mesh"])]
    }

    fn metadata(p: &Value) -> &Value {
        &p["extras"]["this"]["renderTopology"]
    }

    #[test]
    fn actual_native_lead_pair_only_changes_head_render_topology() {
        let seed = 31;
        let g = Genes::drawn(seed, -1.0, 26.0, 0.4);
        let wear = Attire::drawn(seed);
        let finish = Finish {
            side: 256,
            rounds: 0,
            hair: 0.03,
            close: false,
            body: false,
        };
        let pair = write_lead_transition_pair(&g, &wear, finish, &[]).unwrap();
        let (a, ba) = document(&pair.source);
        let (b, bb) = document(&pair.conforming);
        let pa = a["meshes"][0]["primitives"].as_array().unwrap();
        let pb = b["meshes"][0]["primitives"].as_array().unwrap();
        assert_eq!(pa.len(), pb.len());
        let mut added = 0;
        for k in 0..2 {
            assert_eq!(metadata(&pa[k])["status"], "source-topology-unreduced");
            let info = metadata(&pb[k]);
            assert_eq!(info["status"], "render-topology-candidate");
            assert_eq!(info["physicalAttachmentQualified"], false);
            let va = rank(&a["accessors"][rank(&pa[k]["attributes"]["POSITION"])]["count"]);
            let vb = rank(&b["accessors"][rank(&pb[k]["attributes"]["POSITION"])]["count"]);
            assert!(vb >= va);
            added += vb - va;
            // Each existing source attribute survives byte for byte.
            for field in ["POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"] {
                let x = data(&a, ba, &pa[k]["attributes"][field]);
                let y = data(&b, bb, &pb[k]["attributes"][field]);
                assert_eq!(x, &y[..x.len()]);
            }
            let ta = pa[k]["targets"].as_array().unwrap();
            let tb = pb[k]["targets"].as_array().unwrap();
            assert_eq!(ta.len(), 8);
            assert_eq!(ta.len(), tb.len());
            for (x, y) in ta.iter().zip(tb) {
                let x = data(&a, ba, &x["POSITION"]);
                let y = data(&b, bb, &y["POSITION"]);
                assert_eq!(x, &y[..x.len()]);
            }
            let source = u32s(data(&b, bb, &info["sourceVertexIds"]));
            let parents = u32s(data(&b, bb, &info["parentSourceRanks"]));
            let params = f32s(data(&b, bb, &info["parentBarycentrics"]));
            let transport = u32s(data(&b, bb, &info["sourceTransport"]));
            let old = indices(&a, ba, &pa[k]);
            let new = indices(&b, bb, &pb[k]);
            assert_eq!(source.len(), vb);
            assert_eq!(old.len() / 3, transport.len() / 2);
            assert_eq!(new.len() / 3, parents.len());
            assert_eq!(params.len(), parents.len() * 9);
            let mut covered = vec![0usize; old.len() / 3];
            let old_uv = f32s(data(&a, ba, &pa[k]["attributes"]["TEXCOORD_0"]));
            let new_uv = f32s(data(&b, bb, &pb[k]["attributes"]["TEXCOORD_0"]));
            for (rank, &parent) in parents.iter().enumerate() {
                let parent = parent as usize;
                covered[parent] += 1;
                for corner in 0..3 {
                    let vertex = new[rank * 3 + corner] as usize;
                    let w = &params[rank * 9 + corner * 3..rank * 9 + corner * 3 + 3];
                    assert!((w.iter().sum::<f32>() - 1.0).abs() < 1e-6);
                    for j in 0..2 {
                        let expect: f32 = (0..3)
                            .map(|i| w[i] * old_uv[old[parent * 3 + i] as usize * 2 + j])
                            .sum();
                        assert!((new_uv[vertex * 2 + j] - expect).abs() < 2e-6);
                    }
                }
            }
            assert!(covered.iter().all(|n| *n > 0));
            for (parent, t) in transport.as_chunks::<2>().0.iter().enumerate() {
                match t[0] {
                    0 => {
                        assert_eq!(covered[parent], 1);
                        let child = t[1] as usize;
                        assert_eq!(parents[child] as usize, parent);
                        assert_eq!(
                            &old[parent * 3..parent * 3 + 3],
                            &new[child * 3..child * 3 + 3]
                        );
                    }
                    1 => {
                        assert_eq!(t[1], u32::MAX);
                        assert!(covered[parent] > 1);
                    }
                    2 => assert_eq!(t[1], u32::MAX),
                    _ => panic!("invented transport state"),
                }
            }
            // Appended coarse points consume the actual shared fine sample:
            // all fields except the coarse chart must agree at the new point.
            let fine = 1 - k;
            let fine_ids = u32s(data(&b, bb, &metadata(&pb[fine])["sourceVertexIds"]));
            for (i, &sample) in source.iter().enumerate().skip(va) {
                let j = fine_ids.iter().position(|v| *v == sample).unwrap();
                for (field, stride) in [
                    ("POSITION", 12),
                    ("NORMAL", 12),
                    ("JOINTS_0", 4),
                    ("WEIGHTS_0", 4),
                ] {
                    let coarse = data(&b, bb, &pb[k]["attributes"][field]);
                    let fine = data(&b, bb, &pb[fine]["attributes"][field]);
                    assert_eq!(
                        &coarse[i * stride..i * stride + stride],
                        &fine[j * stride..j * stride + stride]
                    );
                }
                for (x, y) in pb[k]["targets"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .zip(pb[fine]["targets"].as_array().unwrap())
                {
                    let coarse = data(&b, bb, &x["POSITION"]);
                    let fine = data(&b, bb, &y["POSITION"]);
                    assert_eq!(&coarse[i * 12..i * 12 + 12], &fine[j * 12..j * 12 + 12]);
                }
            }
        }
        assert!(added > 0);
        // All textures and material values, not just textures on the face,
        // come from the same original native prepass.
        assert_eq!(a["materials"], b["materials"]);
        assert_eq!(
            a["images"].as_array().unwrap().len(),
            b["images"].as_array().unwrap().len()
        );
        for (x, y) in a["images"]
            .as_array()
            .unwrap()
            .iter()
            .zip(b["images"].as_array().unwrap())
        {
            assert_eq!(
                view(&a, ba, &x["bufferView"]),
                view(&b, bb, &y["bufferView"])
            );
        }
        // Hair ribbons and every packed guide are unchanged. No source on
        // rank is overwritten or interpreted as a render triangle.
        let ha = hair_mesh(&a);
        let hb = hair_mesh(&b);
        assert_eq!(
            ha["primitives"].as_array().unwrap().len(),
            hb["primitives"].as_array().unwrap().len()
        );
        for (x, y) in ha["primitives"]
            .as_array()
            .unwrap()
            .iter()
            .zip(hb["primitives"].as_array().unwrap())
        {
            assert_eq!(
                x["attributes"].as_object().unwrap().len(),
                y["attributes"].as_object().unwrap().len()
            );
            for (name, id) in x["attributes"].as_object().unwrap() {
                same_data(&a, ba, id, &b, bb, &y["attributes"][name]);
            }
            assert_eq!(indices(&a, ba, x), indices(&b, bb, y));
        }
        let ca = ha["extras"]["this"]["meches"].as_array().unwrap();
        let cb = hb["extras"]["this"]["meches"].as_array().unwrap();
        assert_eq!(ca.len(), cb.len());
        for (x, y) in ca.iter().zip(cb) {
            for field in ["points", "teintes"] {
                same_data(&a, ba, &x[field], &b, bb, &y[field]);
            }
            for field in ["noeuds", "de", "grand", "vaut"] {
                assert_eq!(x[field], y[field]);
            }
            // Legacy paired producer remains opt-out. Combined explicit
            // source-root export is independently exercised below.
            assert!(x.get("rootAnchors").is_none());
            assert!(y.get("rootAnchors").is_none());
            match (x.get("rootAnchors"), y.get("rootAnchors")) {
                (Some(ra), Some(rb)) => {
                    let mut xa = ra.clone();
                    let mut xb = rb.clone();
                    for field in ["ids", "fields"] {
                        if !ra[field].is_null() {
                            same_data(&a, ba, &ra[field], &b, bb, &rb[field]);
                            xa.as_object_mut().unwrap().remove(field);
                            xb.as_object_mut().unwrap().remove(field);
                        }
                    }
                    assert_eq!(xa, xb);
                }
                (None, None) => {}
                _ => panic!("root provenance changed"),
            }
        }
    }

    #[test]
    fn combined_pair_preserves_source_root_sidecar_across_render_transition() {
        let seed = 31;
        let g = Genes::drawn(seed, -1.0, 26.0, 0.4);
        let wear = Attire::drawn(seed);
        let finish = Finish {
            side: 256,
            rounds: 0,
            hair: 0.03,
            close: false,
            body: false,
        };
        let pair =
            write_lead_transition_pair_with_root_anchors(&g, &wear, finish, &[], true).unwrap();
        let (a, ba) = document(&pair.source);
        let (b, bb) = document(&pair.conforming);
        let ca = hair_mesh(&a)["extras"]["this"]["meches"]
            .as_array()
            .unwrap();
        let cb = hair_mesh(&b)["extras"]["this"]["meches"]
            .as_array()
            .unwrap();
        assert_eq!(ca.len(), cb.len());
        let mut long = 0;
        for (x, y) in ca.iter().zip(cb) {
            for field in ["points", "teintes"] {
                same_data(&a, ba, &x[field], &b, bb, &y[field]);
            }
            // (Short ones have fewer points than any long one: those have no root to tell.)
            if rank(&x["noeuds"]) < 20 {
                assert!(x.get("rootAnchors").is_none() && y.get("rootAnchors").is_none());
                continue;
            }
            long += 1;
            let (ra, rb) = (&x["rootAnchors"], &y["rootAnchors"]);
            assert_eq!(ra["status"], "source-ground-only");
            assert_eq!(rb["status"], "source-ground-only");
            assert_eq!(ra["physicalAttachmentQualified"], false);
            assert_eq!(rb["physicalAttachmentQualified"], false);
            assert_eq!(ra["localMaskRejectedCount"], 0);
            assert_eq!(ra["count"], rb["count"]);
            assert!(rank(&ra["count"]) > 0);
            for field in ["ids", "fields"] {
                same_data(&a, ba, &ra[field], &b, bb, &rb[field]);
            }
        }
        assert_eq!(long, 1);
        assert_eq!(
            a["extras"]["this"]["longHairAdmission"],
            b["extras"]["this"]["longHairAdmission"]
        );
        assert_eq!(
            a["extras"]["this"]["longHairAdmission"]["status"],
            "source-ground-only"
        );
        // Source-ground roots are not rewritten to the candidate visible ranks.
        let pa = a["meshes"][0]["primitives"].as_array().unwrap();
        let pb = b["meshes"][0]["primitives"].as_array().unwrap();
        for k in 0..2 {
            assert_eq!(metadata(&pa[k])["status"], "source-topology-unreduced");
            assert_eq!(metadata(&pb[k])["status"], "render-topology-candidate");
            assert_eq!(metadata(&pb[k])["physicalAttachmentQualified"], false);
        }
    }

    #[test]
    fn lead_transition_pair_refuses_unqualified_body_domain() {
        let g = Genes::drawn(31, -1.0, 26.0, 0.4);
        let wear = Attire::drawn(31);
        assert!(write_lead_transition_pair(&g, &wear, Finish::default(), &[]).is_err());
        assert!(
            write_lead_transition_pair_with_root_anchors(&g, &wear, Finish::default(), &[], true)
                .is_err()
        );
    }
}

#[cfg(test)]
mod picture_tests {
    use super::*;

    #[test]
    fn the_pictures_of_a_scene_take_the_room_that_is_left_or_say_so() {
        // A flat one, and one as grainy as a skin.
        let mut d = crate::genes::Dice(5);
        let flat = RgbImage::from_pixel(64, 64, image::Rgb([128, 128, 255]));
        let grain = RgbImage::from_fn(64, 64, |x, _| {
            image::Rgb([0; 3].map(|_| (90.0 + x as f32 + 24.0 * d.both()) as u8))
        });
        let asked = [(&flat, 92), (&grain, 92)];
        let png = |i: &RgbImage, _: u8| {
            let mut v = Vec::new();
            use image::codecs::png::{CompressionType, FilterType, PngEncoder};
            let to =
                PngEncoder::new_with_quality(&mut v, CompressionType::Best, FilterType::Adaptive);
            i.write_with_encoder(to).map_err(|e| e.to_string())?;
            Ok(v)
        };
        let read = |v: &[u8]| image::load_from_memory(v).unwrap().to_rgb8();
        let all: usize = asked.iter().map(|(i, q)| png(i, *q).unwrap().len()).sum();
        // With room enough, nothing is lost.
        let v = pictures(&asked, all, png).unwrap();
        assert!(read(&v[0]) == flat && read(&v[1]) == grain);
        // With less, they fit, and no more than the last bits went.
        for (share, off) in [(0.90, 2), (0.80, 4)] {
            let room = (all as f32 * share) as usize;
            let v = pictures(&asked, room, png).unwrap();
            assert!(v.iter().map(Vec::len).sum::<usize>() <= room);
            assert_eq!(read(&v[0]).get_pixel(3, 3).0[..2], [128, 128]);
            let most = read(&v[1])
                .iter()
                .zip(grain.iter())
                .map(|(a, b)| a.abs_diff(*b))
                .max();
            assert_eq!(most, Some(off), "{share}");
        }
        assert!(pictures(&asked, all / 9, png).is_err_and(|e| e.contains("room for")));
    }
}

#[cfg(test)]
mod shared_fit_tests {
    use super::*;
    #[test]
    fn exact_share_and_forced_collision_refused() {
        let mut f = File::default();
        let mut shared = std::collections::BTreeMap::new();
        let key = [42; 32];
        let first = f.put_shared_fit(&mut shared, key, vec![1, 2, 3]).unwrap();
        assert_eq!(f.put_shared_fit(&mut shared, key, vec![1, 2, 3]), Ok(first));
        assert!(f.put_shared_fit(&mut shared, key, vec![1, 9, 3]).is_err());
        assert_eq!(f.views.len(), 1);
    }
}
