//! The face every face is made of: one neutral head, the ways heads differ, and the ways one moves. The shapes are those of ICT-FaceKit
//! (`data/NOTICE.md`), whose hundred modes come from scans of real people, packed here in metres and in whole steps of a thousandth of a millimetre.

use glam::{Vec2, Vec3};
use std::sync::OnceLock;

/// How many of the hundred modes are kept: what is left out moves no point by a tenth of a millimetre.
pub const MODES: usize = 64;
const MAGIC: &[u8; 8] = b"T3DFACE1";
/// A step of a stored shape, in metres.
pub const STEP: f32 = 1e-6;

/// What a stretch of the surface is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Part {
    Face,
    Scalp,
    Mouth,
    Socket,
    Gums,
    Teeth,
}
pub const PARTS: [Part; 6] = [
    Part::Face,
    Part::Scalp,
    Part::Mouth,
    Part::Socket,
    Part::Gums,
    Part::Teeth,
];

/// Some points moved, each by so much.
#[derive(Debug, Clone, Default)]
pub struct Shape {
    pub at: Vec<u32>,
    pub by: Vec<Vec3>,
}

/// A face of the surface: four corners (a triangle repeats its last), each a point and a place in the picture of its part.
#[derive(Debug, Clone, Copy)]
pub struct Quad {
    pub at: [u32; 4],
    pub uv: [u32; 4],
    pub part: Part,
}

pub struct Model {
    /// The neutral head, then the centres of the left and the right eye.
    pub neutral: Vec<Vec3>,
    pub modes: Vec<Vec<Vec3>>,
    pub expressions: Vec<(String, Shape)>,
    pub quads: Vec<Quad>,
    pub uv: Vec<Vec2>,
}

/// The points of a face a hand would look for, by the numbering of Multi-PIE: 0–16 the jaw, 17–26 the brows, 27–35 the nose, 36–47 the eyes,
/// 48–67 the lips.
pub const LANDMARKS: [u32; 68] = [
    1225, 1888, 1052, 367, 1719, 1722, 2199, 1447, 966, 3661, 4390, 3927, 3924, 2608, 3272, 4088,
    3443, 268, 493, 1914, 2044, 1401, 3615, 4240, 4114, 2734, 2509, 978, 4527, 4942, 4857, 1140,
    2075, 1147, 4269, 3360, 1507, 1542, 1537, 1528, 1518, 1511, 3742, 3751, 3756, 3721, 3725, 3732,
    5708, 5695, 2081, 0, 4275, 6200, 6213, 6346, 6461, 5518, 5957, 5841, 5702, 5711, 5533, 6216,
    6207, 6470, 5517, 5966,
];

impl Model {
    /// The one that ships with this crate.
    pub fn shipped() -> &'static Self {
        static ONE: OnceLock<Model> = OnceLock::new();
        ONE.get_or_init(|| {
            let mut m = Self::read(include_bytes!("../data/face.bin"))
                .expect("the face that ships with this crate reads");
            // (Its tongue only followed its jaw.)
            let tongue = crate::tongue::shapes(&m);
            m.expressions.extend(tongue);
            m
        })
    }

    pub fn eyes(&self) -> [usize; 2] {
        [self.neutral.len() - 2, self.neutral.len() - 1]
    }
    pub fn expression(&self, name: &str) -> Option<usize> {
        self.expressions.iter().position(|(n, _)| n == name)
    }

    pub fn write(&self) -> Vec<u8> {
        let mut o: Vec<u8> = Vec::new();
        let steps = |v: f32| (v / STEP).round() as i32;
        let mut n = |x: usize| o.extend((x as u32).to_le_bytes());
        for x in [
            self.neutral.len(),
            self.modes.len(),
            self.expressions.len(),
            self.quads.len(),
            self.uv.len(),
        ] {
            n(x);
        }
        // Each axis on its own, each value against the one before it, low bytes then high ones: neighbours move together, and it packs well.
        let mut axis = |v: &mut dyn Iterator<Item = i32>| {
            let mut last = 0;
            let d: Vec<u32> = v
                .map(|x| {
                    let e = x - last;
                    last = x;
                    ((e << 1) ^ (e >> 31)) as u32
                })
                .collect();
            for b in 0..3 {
                o.extend(d.iter().map(|x| (x >> (8 * b)) as u8));
            }
        };
        for shape in std::iter::once(&self.neutral).chain(&self.modes) {
            for k in 0..3 {
                axis(&mut shape.iter().map(|p| steps(p[k])));
            }
        }
        for (_, s) in &self.expressions {
            axis(&mut std::iter::once(s.at.len() as i32));
            axis(&mut s.at.iter().map(|i| *i as i32));
            for k in 0..3 {
                axis(&mut s.by.iter().map(|p| steps(p[k])));
            }
        }
        for c in 0..4 {
            axis(&mut self.quads.iter().map(|q| q.at[c] as i32));
            axis(&mut self.quads.iter().map(|q| q.uv[c] as i32));
        }
        axis(
            &mut self
                .quads
                .iter()
                .map(|q| PARTS.iter().position(|p| *p == q.part).unwrap_or(0) as i32),
        );
        for k in 0..2 {
            axis(&mut self.uv.iter().map(|p| (p[k] * 1e6).round() as i32));
        }
        for (name, _) in &self.expressions {
            o.push(name.len() as u8);
            o.extend(name.as_bytes());
        }
        let mut file = MAGIC.to_vec();
        file.extend((o.len() as u32).to_le_bytes());
        file.extend(miniz_oxide::deflate::compress_to_vec(&o, 9));
        file
    }

    pub fn read(file: &[u8]) -> Result<Self, String> {
        if file.len() < 12 || &file[..8] != MAGIC {
            return Err("not a face of this edition".into());
        }
        let size = u32::from_le_bytes([file[8], file[9], file[10], file[11]]) as usize;
        let o = miniz_oxide::inflate::decompress_to_vec_with_limit(&file[12..], size.min(1 << 28))
            .map_err(|e| format!("the face does not unpack: {e}"))?;
        if o.len() != size {
            return Err("the face is cut short".into());
        }
        let mut at = 0usize;
        let mut take = |n: usize| -> Result<&[u8], String> {
            let s = o.get(at..at + n).ok_or("the face is cut short")?;
            at += n;
            Ok(s)
        };
        let mut counts = [0usize; 5];
        for c in &mut counts {
            let b = take(4)?;
            *c = u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
        }
        let [points, modes, expressions, quads, uvs] = counts;
        let mut axis = |n: usize| -> Result<Vec<i32>, String> {
            let b = take(3 * n)?;
            let mut last = 0i32;
            Ok((0..n)
                .map(|i| {
                    let z =
                        u32::from(b[i]) | u32::from(b[n + i]) << 8 | u32::from(b[2 * n + i]) << 16;
                    last += (z >> 1) as i32 ^ -((z & 1) as i32);
                    last
                })
                .collect())
        };
        let three = |n: usize,
                     axis: &mut dyn FnMut(usize) -> Result<Vec<i32>, String>|
         -> Result<Vec<Vec3>, String> {
            let (x, y, z) = (axis(n)?, axis(n)?, axis(n)?);
            Ok((0..n)
                .map(|i| Vec3::new(x[i] as f32, y[i] as f32, z[i] as f32) * STEP)
                .collect())
        };
        let neutral = three(points, &mut axis)?;
        let modes = (0..modes)
            .map(|_| three(points, &mut axis))
            .collect::<Result<Vec<_>, _>>()?;
        let mut shapes = Vec::new();
        for _ in 0..expressions {
            let n = axis(1)?[0] as usize;
            let who = axis(n)?;
            if who.iter().any(|i| *i < 0 || *i as usize >= points) {
                return Err("an expression moves a point that is not there".into());
            }
            shapes.push(Shape {
                at: who.into_iter().map(|i| i as u32).collect(),
                by: three(n, &mut axis)?,
            });
        }
        let corners: Vec<Vec<i32>> = (0..9).map(|_| axis(quads)).collect::<Result<_, _>>()?;
        let quads = (0..quads)
            .map(|i| {
                let q = Quad {
                    at: [0, 2, 4, 6].map(|k| corners[k][i] as u32),
                    uv: [1, 3, 5, 7].map(|k| corners[k][i] as u32),
                    part: *PARTS
                        .get(corners[8][i] as usize)
                        .ok_or("a part that is not known")?,
                };
                if q.at.iter().any(|a| *a as usize >= points)
                    || q.uv.iter().any(|a| *a as usize >= uvs)
                {
                    return Err("a face of points that are not there");
                }
                Ok(q)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let (u, v) = (axis(uvs)?, axis(uvs)?);
        let uv = u
            .iter()
            .zip(&v)
            .map(|(u, v)| Vec2::new(*u as f32, *v as f32) * 1e-6)
            .collect();
        let mut named = Vec::new();
        for s in shapes {
            let n = take(1)?[0] as usize;
            named.push((
                String::from_utf8(take(n)?.to_vec()).map_err(|e| e.to_string())?,
                s,
            ));
        }
        Ok(Self {
            neutral,
            modes,
            expressions: named,
            quads,
            uv,
        })
    }
}
