//! Native sewn cloth state retained next to its immutable render embedding.
//! The render mesh is not a pattern: UV splits, hems and inner strips may
//! name the same physical point several times. Rest metric, friction and
//! hinge memory belong to this state, never to inferred render UV lengths.

use crate::cut::Garment;
use crate::drape::{Cloth, Drape, History, Stuff};
use glam::{Vec2, Vec3};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

/// (The second edition: what is turned in at an end is three strips, laid under the cloth where it is.)
const MAGIC: &[u8; 8] = b"THISCLT2";
const MAX_BYTES: usize = 64 * 1024 * 1024;

/// Entry rank is the exported render vertex rank (including UV duplicates).
/// Row 0 is the outside surface; rows 1–5 are the exact five turned hem
/// positions from fabric::finish. Flat point and UV are retained separately.
#[derive(Clone, Debug, PartialEq)]
pub struct RenderPoint {
    pub vertex: u32,
    pub row: u8,
    pub part: u8,
    pub flat: Vec2,
    pub uv: Vec2,
}

/// Exact final exported bind geometry, separate from the pre-render physical
/// cloth (neck accommodation and grounding may have changed render positions).
/// These are identities and a frame translation, not a dynamic contact law.
#[derive(Clone, Debug)]
pub struct RenderBind {
    pub positions: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub cloth_to_export_translation: Vec3,
}

#[derive(Clone, Debug)]
pub struct Record {
    pub cloth: Cloth,
    pub stuff: Stuff,
    pub history: History,
    pub pins: Vec<(u32, Vec3, usize, f32)>,
    pub spread: Vec<Vec3>,
    pub part: Vec<u8>,
    /// Whether its third and its fourth pieces are sleeves: a hem is never laid under the cloth of another limb.
    pub sleeves: bool,
    pub free: Vec<Vec<u32>>,
    pub lines: Vec<(u8, bool, Vec<Vec2>)>,
    pub render: Vec<RenderPoint>,
    pub bind: Option<RenderBind>,
}

impl Record {
    pub fn from_garment(g: &Garment, render: Vec<RenderPoint>) -> Option<Self> {
        Some(Self {
            cloth: g.cloth.clone(),
            stuff: g.stuff,
            history: g.history.clone()?,
            pins: g.pins.clone(),
            spread: g.spread.clone(),
            part: g.part.clone(),
            sleeves: g.name == "top",
            free: g.free.clone(),
            lines: g.lines.clone(),
            render,
            bind: None,
        })
    }

    /// Keep the native rest pattern, constraints and dynamic memory.
    pub fn resume(&self) -> Result<Drape, &'static str> {
        Drape::resume(self.cloth.clone(), self.stuff, self.history.clone())
    }

    /// The same render topology and UV ranks on a new set of physical cloth
    /// positions. This reproduces the original geometric hem construction,
    /// not a second drape, and does not change texture or skin identities.
    /// The caller owns pose spaces and must not skin an already-posed cloth twice.
    pub fn surface_on(&self, cloth: &Cloth) -> Result<(Vec<Vec3>, Vec<Vec3>), &'static str> {
        if cloth.triangles != self.cloth.triangles
            || cloth.flat != self.cloth.flat
            || cloth.places.len() != self.cloth.places.len()
            || !cloth.places.iter().all(|v| v.is_finite())
        {
            return Err("changed cloth embedding");
        }
        let p = &cloth.places;
        if !cloth
            .triangles
            .iter()
            .flatten()
            .all(|i| (*i as usize) < p.len())
        {
            return Err("invalid cloth triangle");
        }
        let n = crate::body::normals(p, &cloth.triangles);
        let mut edges = BTreeMap::<(u32, u32), u32>::new();
        for t in &cloth.triangles {
            for c in 0..3 {
                let (a, b, o) = (t[c], t[(c + 1) % 3], t[(c + 2) % 3]);
                if [a, b, o].iter().any(|i| *i as usize >= p.len()) {
                    return Err("invalid cloth triangle");
                }
                if edges.remove(&(b, a)).is_none() {
                    edges.insert((a, b), o);
                }
            }
        }
        let mut inward = HashMap::<u32, Vec3>::new();
        for ((a, b), o) in edges {
            let d = p[o as usize] - (p[a as usize] + p[b as usize]) * 0.5;
            for i in [a, b] {
                *inward.entry(i).or_default() += d;
            }
        }
        let thick = self.stuff.thick * 0.55;
        let (mut positions, mut normals) = (
            Vec::with_capacity(self.render.len()),
            Vec::with_capacity(self.render.len()),
        );
        for r in &self.render {
            let i = r.vertex as usize;
            let at = *p.get(i).ok_or("invalid render point")?;
            let normal = n[i];
            let (q, v) = if r.row == 0 {
                (at, normal)
            } else {
                let d = *inward.get(&r.vertex).ok_or("hem has no boundary")?;
                let d = (d - normal * d.dot(normal)).normalize_or_zero();
                match r.row {
                    1 => (at, (normal - d).normalize_or(normal)),
                    2 => (at - normal * thick, (-normal - d).normalize_or(normal)),
                    row => {
                        let (far, more) = *crate::fabric::STRIPS
                            .get(usize::from(row) - 3)
                            .ok_or("invalid hem row")?;
                        let (q, deep) = (at + d * far, thick + more);
                        crate::fabric::inside(
                            cloth,
                            &self.part,
                            self.sleeves,
                            &n,
                            q,
                            normal,
                            r.part,
                        )
                        .map_or((q - normal * deep, -normal), |(on, n, _)| {
                            (on - n * deep, -n)
                        })
                    }
                }
            };
            positions.push(q);
            normals.push(v);
        }
        Ok((positions, normals))
    }

    /// Compressed versioned buffer, integers and f32 values losslessly encoded
    /// in JSON's numeric roundtrip. Order of sewn edges is canonicalized.
    /// GLB exporters may retain it as an opaque, optional bufferView.
    pub fn write(&self) -> Result<Vec<u8>, String> {
        let b = self.bind.as_ref().ok_or("missing final render binding")?;
        self.write_bound(&b.positions, &b.normals, b.cloth_to_export_translation)
    }

    /// Bind the native hem and UV ranks to the mesh actually being exported.
    pub fn write_for_mesh(&self, m: &crate::person::Mesh, lift: Vec3) -> Result<Vec<u8>, String> {
        if self.render.len() != m.places.len()
            || m.uv.len() != self.render.len()
            || self.render.iter().zip(&m.uv).any(|(r, u)| r.uv != *u)
        {
            return Err("native cloth embedding rank mismatch".into());
        }
        self.write_bound(&m.places, &m.normals, lift)
    }

    pub fn write_bound(
        &self,
        positions: &[Vec3],
        normals: &[Vec3],
        translation: Vec3,
    ) -> Result<Vec<u8>, String> {
        if positions.len() != self.render.len()
            || normals.len() != self.render.len()
            || !translation.is_finite()
            || !positions.iter().chain(normals).all(|p| p.is_finite())
        {
            return Err("invalid final render binding".into());
        }

        let c = &self.cloth;
        let s = &self.stuff;
        let mut drawn: Vec<_> = c.drawn.iter().copied().collect();
        drawn.sort_unstable();
        let data = json!({
            "places":c.places.iter().map(|p|p.to_array()).collect::<Vec<_>>(),
            "triangles":c.triangles,
            "flat":c.flat.iter().map(|f|f.map(|p|p.to_array())).collect::<Vec<_>>(),
            "stiff":c.stiff,"eased":c.eased,"drawn":drawn,"tethers":c.tethers,
            "levels":c.levels.iter().map(|(i,p,x,g)|(*i,p.to_array(),*x,*g)).collect::<Vec<_>>(),
            "holds":c.holds.iter().map(|(i,p,g)|(*i,p.to_array(),*g)).collect::<Vec<_>>(),
            "stuff":[s.weight,s.threads,s.bias,s.fold,s.thick,s.grip,s.keeps],
            "speed":self.history.speed.iter().map(|p|p.to_array()).collect::<Vec<_>>(),
            "hinges":self.history.hinges,
            "pins":self.pins.iter().map(|(i,p,j,g)|(*i,p.to_array(),*j,*g)).collect::<Vec<_>>(),
            "spread":self.spread.iter().map(|p|p.to_array()).collect::<Vec<_>>(),
            "part":self.part,"sleeves":self.sleeves,"free":self.free,
            "lines":self.lines.iter().map(|(i,b,p)|(*i,*b,p.iter().map(|q|q.to_array()).collect::<Vec<_>>())).collect::<Vec<_>>(),
            "render":self.render.iter().map(|r|(r.vertex,r.row,r.part,r.flat.to_array(),r.uv.to_array())).collect::<Vec<_>>(),
            "bind_positions":positions.iter().map(|q|q.to_array()).collect::<Vec<_>>(),
            "bind_normals":normals.iter().map(|q|q.to_array()).collect::<Vec<_>>(),
            "cloth_to_export_translation":translation.to_array(),
        });
        let bytes = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
        if bytes.len() > MAX_BYTES {
            return Err("cloth state exceeds bounds".into());
        }
        let mut out = MAGIC.to_vec();
        out.extend((bytes.len() as u32).to_le_bytes());
        out.extend(miniz_oxide::deflate::compress_to_vec(&bytes, 6));
        Ok(out)
    }

    pub fn read(file: &[u8]) -> Result<Self, String> {
        if file.len() < 12 || file.len() > MAX_BYTES || &file[..8] != MAGIC {
            return Err("not a cloth state of this edition".into());
        }
        let size = u32::from_le_bytes(file[8..12].try_into().unwrap()) as usize;
        if size > MAX_BYTES {
            return Err("cloth state exceeds bounds".into());
        }
        let bytes = miniz_oxide::inflate::decompress_to_vec_with_limit(&file[12..], size)
            .map_err(|e| format!("cloth state does not unpack: {e}"))?;
        if bytes.len() != size {
            return Err("cloth state cut short".into());
        }
        let mut v: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        if !v.is_object() {
            return Err("invalid cloth state object".into());
        }
        macro_rules! field {
            ($name:literal,$ty:ty) => {
                serde_json::from_value::<$ty>(v[$name].take())
                    .map_err(|e| format!("cloth {}: {e}", $name))?
            };
        }
        let cloth = Cloth {
            places: field!("places", Vec<[f32; 3]>)
                .into_iter()
                .map(Vec3::from_array)
                .collect(),
            triangles: field!("triangles", Vec<[u32; 3]>),
            flat: field!("flat", Vec<[[f32; 2]; 3]>)
                .into_iter()
                .map(|f| f.map(Vec2::from_array))
                .collect(),
            stiff: field!("stiff", Vec<f32>),
            drawn: field!("drawn", Vec<(u32, u32)>).into_iter().collect(),
            eased: field!("eased", Vec<f32>),
            tethers: field!("tethers", Vec<(u32, u32, f32)>),
            levels: field!("levels", Vec<(u32, [f32; 3], f32, f32)>)
                .into_iter()
                .map(|(i, p, x, g)| (i, Vec3::from_array(p), x, g))
                .collect(),
            holds: field!("holds", Vec<(u32, [f32; 3], f32)>)
                .into_iter()
                .map(|(i, p, g)| (i, Vec3::from_array(p), g))
                .collect(),
        };
        let [weight, threads, bias, fold, thick, grip, keeps] = field!("stuff", [f32; 7]);
        let r = Self {
            cloth,
            stuff: Stuff {
                weight,
                threads,
                bias,
                fold,
                thick,
                grip,
                keeps,
            },
            history: History {
                speed: field!("speed", Vec<[f32; 3]>)
                    .into_iter()
                    .map(Vec3::from_array)
                    .collect(),
                hinges: field!("hinges", Vec<([u32; 4], f32)>),
            },
            pins: field!("pins", Vec<(u32, [f32; 3], usize, f32)>)
                .into_iter()
                .map(|(i, p, j, g)| (i, Vec3::from_array(p), j, g))
                .collect(),
            spread: field!("spread", Vec<[f32; 3]>)
                .into_iter()
                .map(Vec3::from_array)
                .collect(),
            part: field!("part", Vec<u8>),
            sleeves: field!("sleeves", bool),
            free: field!("free", Vec<Vec<u32>>),
            lines: field!("lines", Vec<(u8, bool, Vec<[f32; 2]>)>)
                .into_iter()
                .map(|(i, b, p)| (i, b, p.into_iter().map(Vec2::from_array).collect()))
                .collect(),
            bind: Some(RenderBind {
                positions: field!("bind_positions", Vec<[f32; 3]>)
                    .into_iter()
                    .map(Vec3::from_array)
                    .collect(),
                normals: field!("bind_normals", Vec<[f32; 3]>)
                    .into_iter()
                    .map(Vec3::from_array)
                    .collect(),
                cloth_to_export_translation: Vec3::from_array(field!(
                    "cloth_to_export_translation",
                    [f32; 3]
                )),
            }),
            render: field!("render", Vec<(u32, u8, u8, [f32; 2], [f32; 2])>)
                .into_iter()
                .map(|(vertex, row, part, flat, uv)| RenderPoint {
                    vertex,
                    row,
                    part,
                    flat: Vec2::from_array(flat),
                    uv: Vec2::from_array(uv),
                })
                .collect(),
        };
        let n = r.cloth.places.len();
        let valid = |i: u32| (i as usize) < n;
        if r.spread.len() != n
            || !r.spread.iter().all(|p| p.is_finite())
            || r.part.len() != r.cloth.triangles.len()
            || !r.free.iter().flatten().copied().all(valid)
            || !r.pins.iter().all(|(i, p, j, g)| {
                valid(*i)
                    && p.is_finite()
                    && *j < crate::frame::JOINTS.len()
                    && g.is_finite()
                    && *g >= 0.
            })
            || !r
                .lines
                .iter()
                .all(|(_, _, p)| p.iter().all(|q| q.is_finite()))
            || r.render.len() > 4_000_000
            || !r
                .render
                .iter()
                .all(|p| valid(p.vertex) && p.row <= 5 && p.flat.is_finite() && p.uv.is_finite())
        {
            return Err("invalid native cloth binding".into());
        }
        let b = r.bind.as_ref().ok_or("missing final render binding")?;
        if b.positions.len() != r.render.len()
            || b.normals.len() != r.render.len()
            || !b.cloth_to_export_translation.is_finite()
            || !b.positions.iter().chain(&b.normals).all(|p| p.is_finite())
        {
            return Err("invalid final render binding".into());
        }
        r.resume().map_err(str::to_owned)?;
        r.surface_on(&r.cloth).map_err(str::to_owned)?;
        Ok(r)
    }
}
