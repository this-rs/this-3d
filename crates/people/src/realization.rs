//! Shared continuous admission for the actual People producer.
//! Measures the static native source and material payload; this is not
//! a proof of pose, skinning, physiology, collision, or rendering quality.
use crate::{
    attire::{BOTTOMS, SHOES, TOPS},
    design::Design,
    fabric::Weave,
    fit::{self, SourceMeasure, Wish},
    model::Model,
    person::{Mesh, Person, make},
    skin::Maps,
};
use glam::{Vec2, Vec3};
use sha2::{Digest, Sha256};
use this_3d_generation::{
    Candidate, StageRefusal,
    continuous::{ContinuousAdmitted, realize},
};

#[derive(Debug, Clone, PartialEq)]
pub struct SurfaceMeasure {
    pub part: &'static str,
    pub vertices: usize,
    pub indexed_triangles: usize,
    /// Legacy producer explicitly retains collapsed face triangles under
    /// the body for rank identity. Report any zero-area faces, do not claim
    /// a watertight or fully nondegenerate surface.
    pub zero_area_triangles: usize,
    /// Rank slots with identical three indices (retained explicitly by the
    /// existing head/face producer). Other zero-area triangles are separate.
    pub equal_index_slots: usize,
    pub min_m: [f32; 3],
    pub max_m: [f32; 3],
    pub geometry_sha256: [u8; 32],
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MaterialMeasure {
    pub part: &'static str,
    pub image_sizes: [(u32, u32); 4],
    pub maps_sha256: [u8; 32],
}
#[derive(Debug, Clone, PartialEq)]
pub struct AppearanceReceipt {
    pub edition: &'static str,
    pub face_model_sha256: [u8; 32],
    pub body_model_sha256: Option<[u8; 32]>,
    pub landmarks: Vec<SourceMeasure>,
    pub surfaces: Vec<SurfaceMeasure>,
    pub materials: Vec<MaterialMeasure>,
    pub short_hairs: usize,
    pub long_hairs: usize,
    /// The receipt measures the actual source; no native topological or
    /// collision qualification has been performed on this People output.
    pub native_topology: this_3d_generation::Evidence<()>,
}
pub type AdmittedPerson = ContinuousAdmitted<Design, Person, AppearanceReceipt>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PersonRefusal {
    Refused(String),
    Unknown(String),
    Measurement(String),
}
impl std::fmt::Display for PersonRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Refused(s) => write!(f, "REFUSED: {s}"),
            Self::Unknown(s) => write!(f, "UNKNOWN: {s}"),
            Self::Measurement(s) => write!(f, "UNVERIFIED: {s}"),
        }
    }
}
impl std::error::Error for PersonRefusal {}

pub(crate) fn wishes(d: &Design) -> Result<Vec<Wish>, String> {
    // Design can be constructed directly, not just parsed from JSON.
    // Refuse unknown constraints rather than silently dropping them.
    let g = &d.genes;
    let h = &g.hair;
    let b = &g.build;
    if !g.shape.iter().chain(&g.build.ways).all(|x| x.is_finite())
        || ![
            g.sex,
            g.age,
            g.melanin,
            g.blood,
            g.freckles,
            g.build.height,
            g.build.weight,
            g.build.muscle,
            h.top,
            h.sides,
            h.beard,
            h.curl,
            h.gone,
            h.grey,
            h.brown,
            h.red,
            h.brows,
            h.sun,
        ]
        .iter()
        .all(|x| x.is_finite())
        || !g.iris.is_finite()
        || !(-1.0..=1.0).contains(&g.sex)
        || !(18.0..=95.0).contains(&g.age)
        || !(0.0..=1.0).contains(&g.melanin)
        || !(0.5..=1.6).contains(&g.blood)
        || !(0.0..=1.0).contains(&g.freckles)
        || ![h.curl, h.gone, h.grey, h.brown, h.red, h.sun]
            .iter()
            .all(|v| (0.0..=1.0).contains(v))
        || !(0.4..=1.6).contains(&h.brows)
        || !(-3.2..=2.5).contains(&b.weight)
        || !(-2.0..=4.0).contains(&b.muscle)
        || !(-2.0..=3.0).contains(&b.bust)
        || !(-2.0..=2.0).contains(&b.set)
        || !(-2.0..=3.0).contains(&b.fall)
        || !b.outline.iter().flatten().all(|v| (-2.5..=2.5).contains(v))
        || !(1.45..=2.05).contains(&g.build.height)
        || !(0.0..=0.6).contains(&h.top)
        || !(0.0..=0.6).contains(&h.sides)
        || !(0.0..=0.05).contains(&h.beard)
        || !crate::hairdo::can(h)
        || !d.finish.side.is_power_of_two()
        || !(256..=8192).contains(&d.finish.side)
        || d.finish.rounds > 2
        || !(0.0..=1.0).contains(&d.finish.hair)
        || d.wears.top.0 >= TOPS.len()
        || (TOPS[d.wears.top.0].0 == "none" && g.sex <= 0.0)
        || d.wears.bottom.0 >= BOTTOMS.len()
        || d.wears.shoes.0 >= SHOES.len()
        || ![d.wears.top.1, d.wears.bottom.1, d.wears.shoes.1]
            .iter()
            .all(|v| v.is_finite())
    {
        return Err("invalid or nonfinite People design".into());
    }
    let m = Model::shipped();
    d.face
        .iter()
        .map(|(name, v)| {
            if !(-3.0..=3.0).contains(v) {
                return Err(format!("face.{name}: invalid value"));
            }
            Wish::of(m, name, v - 0.15, v + 0.15)
                .ok_or_else(|| format!("face.{name}: unknown trait"))
        })
        .collect()
}

fn n(h: &mut Sha256, n: usize) {
    h.update((n as u64).to_le_bytes());
}
fn vectors<const N: usize>(h: &mut Sha256, v: impl Iterator<Item = [f32; N]>, count: usize) {
    n(h, count);
    for a in v {
        for x in a {
            h.update(x.to_le_bytes());
        }
    }
}
fn surface(
    part: &'static str,
    p: &[Vec3],
    normals: &[Vec3],
    uv: &[Vec2],
    indices: &[u32],
    colour: &[[f32; 4]],
    kinds: &[u8],
) -> Result<SurfaceMeasure, String> {
    if p.is_empty()
        || normals.len() != p.len()
        || uv.len() != p.len()
        || indices.is_empty()
        || !indices.len().is_multiple_of(3)
        || !p.iter().chain(normals).all(|v| v.is_finite())
        || !uv.iter().all(|v| v.is_finite())
        || indices.iter().any(|i| *i as usize >= p.len())
        || (!colour.is_empty() && colour.len() != p.len())
        || !colour.iter().flatten().all(|v| (0.0..=1.0).contains(v))
        || (!kinds.is_empty() && kinds.len() != p.len())
    {
        return Err(format!("{part}: invalid source surface attributes/indices"));
    }
    if !kinds.is_empty()
        && indices.as_chunks::<3>().0.iter().any(|t| {
            let [a, b, c] = t.map(|i| kinds[i as usize]);
            a != b || a != c
        })
    {
        return Err(format!("{part}: mixed categorical material"));
    }
    let zero = indices
        .as_chunks::<3>()
        .0
        .iter()
        .filter(|t| {
            let [a, b, c] = t.map(|i| p[i as usize].to_array().map(f64::from));
            let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
            [
                u[1] * v[2] - u[2] * v[1],
                u[2] * v[0] - u[0] * v[2],
                u[0] * v[1] - u[1] * v[0],
            ] == [0.0; 3]
        })
        .count();
    let triangles = indices.len() / 3;
    let equal_index_slots = indices
        .as_chunks::<3>()
        .0
        .iter()
        .filter(|t| t[0] == t[1] && t[1] == t[2])
        .count();
    if zero == triangles {
        return Err(format!("{part}: no nondegenerate source triangle"));
    }
    let (a, b) = p
        .iter()
        .copied()
        .fold((Vec3::MAX, Vec3::MIN), |(a, b), v| (a.min(v), b.max(v)));
    let mut h = Sha256::new();
    h.update(b"People/rest-surface/1");
    vectors(&mut h, p.iter().map(|v| v.to_array()), p.len());
    vectors(&mut h, normals.iter().map(|v| v.to_array()), normals.len());
    vectors(&mut h, uv.iter().map(|v| v.to_array()), uv.len());
    n(&mut h, indices.len());
    for i in indices {
        h.update(i.to_le_bytes());
    }
    vectors(&mut h, colour.iter().copied(), colour.len());
    n(&mut h, kinds.len());
    h.update(kinds);
    Ok(SurfaceMeasure {
        part,
        vertices: p.len(),
        indexed_triangles: triangles,
        zero_area_triangles: zero,
        equal_index_slots,
        min_m: a.to_array(),
        max_m: b.to_array(),
        geometry_sha256: h.finalize().into(),
    })
}
fn mesh(part: &'static str, m: &Mesh) -> Result<SurfaceMeasure, String> {
    surface(
        part, &m.places, &m.normals, &m.uv, &m.indices, &m.colours, &m.kinds,
    )
}
fn maps(part: &'static str, m: &Maps) -> Result<MaterialMeasure, String> {
    let images = [&m.colour, &m.normal, &m.sheet, &m.flesh];
    let image_sizes = images.map(|i| i.dimensions());
    let mut h = Sha256::new();
    h.update(b"People/material-maps/1");
    for i in images {
        let (w, hg) = i.dimensions();
        let size = (w as usize)
            .checked_mul(hg as usize)
            .and_then(|v| v.checked_mul(3));
        if w == 0 || hg == 0 || size != Some(i.as_raw().len()) {
            return Err(format!("{part}: invalid material image"));
        }
        h.update(w.to_le_bytes());
        h.update(hg.to_le_bytes());
        h.update(i.as_raw());
    }
    Ok(MaterialMeasure {
        part,
        image_sizes,
        maps_sha256: h.finalize().into(),
    })
}

/// Independent inspection of the exact native value, not of a second
/// generated avatar. Evidence stays scoped to static source measures.
pub(crate) fn measure(d: &Design, p: &Person) -> Result<AppearanceReceipt, String> {
    let mut expected = d.genes.clone();
    expected.shape = p.genes.shape;
    if expected != p.genes || p.body.is_some() != d.finish.body {
        return Err("People source identity differs from brief".into());
    }
    let landmarks = fit::verify_source(Model::shipped(), &p.genes.shape, &wishes(d)?)?;
    let (mut surfaces, mut materials) = (Vec::new(), Vec::new());
    let (mut short_hairs, mut long_hairs) = (0, 0);
    for (k, name) in ["face", "head"].into_iter().enumerate() {
        let (m, maps_, hair) = &p.skins[k];
        surfaces.push(mesh(name, m)?);
        let mat = maps(name, maps_)?;
        let side = d.finish.side / (k + 1);
        if mat.image_sizes[0] != (side as u32, side as u32)
            || mat.image_sizes[1] != mat.image_sizes[0]
        {
            return Err(format!("{name}: texture source size differs from brief"));
        }
        materials.push(mat);
        let on = |i: u32| i == u32::MAX || (i as usize) < m.indices.len() / 3;
        if hair.iter().any(|s| {
            !s.root.is_finite()
                || !s.normal.is_finite()
                || !s.towards.is_finite()
                || !s.colour.is_finite()
                || !s.length.is_finite()
                || s.length < 0.0
                || !s.wide.is_finite()
                || s.wide < 0.0
                || !on(s.on)
        }) || p.locks[k].iter().any(|s| {
            s.nodes.len() < 2
                || !s.nodes.iter().all(|v| v.is_finite())
                || !s.fibre.told().iter().all(|v| v.is_finite())
                || !s.length.is_finite()
                || s.length <= 0.0
                || !s.wide.is_finite()
                || s.wide < 0.0
                || !on(s.on)
        }) {
            return Err(format!("{name}: invalid hair source"));
        }
        short_hairs += hair.len();
        long_hairs += p.locks[k].len();
    }
    surfaces.push(mesh("mouth", &p.mouth)?);
    for (k, name) in ["eye_left", "eye_right"].into_iter().enumerate() {
        let (centre, b) = &p.eyes[k];
        if !centre.is_finite()
            || b.seen.len() != b.places.len()
            || !b.seen.iter().flatten().all(|v| v.is_finite())
        {
            return Err(format!("{name}: invalid source eye attributes"));
        }
        surfaces.push(surface(
            name,
            &b.places,
            &b.normals,
            &b.plane,
            &b.indices,
            &[],
            &[],
        )?);
    }
    if let Some(b) = &p.body {
        surfaces.push(mesh("body", &b.skin.0)?);
        materials.push(maps("body", &b.skin.2)?);
        // Fitted pieces are emitted after shoes. Match the multiset, including
        // the weave and the presence of fabric maps, independently of draw order.
        let (top, _, above) = TOPS[d.wears.top.0];
        let (bottom, _, below) = BOTTOMS[d.wears.bottom.0];
        let shoes = SHOES[d.wears.shoes.0].0;
        let mut expected = vec![(bottom, below, true)];
        if top != "none" {
            expected.push((top, above, true));
        }
        if shoes != "none" {
            expected.push((shoes, Weave::Leather, false));
        }
        for w in &b.worn {
            let item = (w.name, w.weave, w.maps.is_some());
            let Some(index) = expected.iter().position(|&e| e == item) else {
                return Err(format!("unexpected or altered garment: {}", w.name));
            };
            expected.swap_remove(index);
            surfaces.push(mesh(w.name, &w.mesh)?);
            if let Some(m) = &w.maps {
                materials.push(maps(w.name, m)?);
            }
        }
        if let Some((name, _, _)) = expected.first() {
            return Err(format!("missing garment: {name}"));
        }
    }
    Ok(AppearanceReceipt {
        edition: "people/static-source/1",
        face_model_sha256: Sha256::digest(include_bytes!("../data/face.bin")).into(),
        body_model_sha256: d
            .finish
            .body
            .then(|| Sha256::digest(include_bytes!("../data/body.bin")).into()),
        landmarks,
        surfaces,
        materials,
        short_hairs,
        long_hairs,
        native_topology: this_3d_generation::Evidence::Unqualified,
    })
}

pub fn admit(d: &Design) -> Result<AdmittedPerson, PersonRefusal> {
    let mut diagnostic = None;
    let result = realize(
        d.clone(),
        |d| {
            let ws = match wishes(d) {
                Ok(ws) => ws,
                Err(e) => return Candidate::Refused(e),
            };
            let m = Model::shipped();
            let g = match d.genes.clone().settled(m, &ws) {
                Ok(g) => g,
                Err(e) => {
                    // Finite iteration has not produced a verified candidate.
                    // This is not a proof that no mathematical solution exists.
                    diagnostic = Some(e.to_string());
                    return Candidate::Unknown;
                }
            };
            if let Err(e) = fit::verify_source(m, &g.shape, &ws) {
                diagnostic = Some(e);
                return Candidate::Unknown;
            }
            Candidate::Produced(make(&g, &d.wears, d.finish))
        },
        measure,
    );
    match result {
        Ok(v) => Ok(v),
        Err(StageRefusal::Unknown) => Err(PersonRefusal::Unknown(
            diagnostic.unwrap_or_else(|| "no verified shape".into()),
        )),
        Err(StageRefusal::Construction(e)) => Err(PersonRefusal::Refused(e)),
        Err(StageRefusal::Measurement(e)) => Err(PersonRefusal::Measurement(e)),
        Err(StageRefusal::Choice(e)) => Err(PersonRefusal::Refused(format!("{e:?}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_or_unresolved_design_never_becomes_a_person() {
        let mut d = Design::anyone(11);
        d.face.push(("not a trait", 0.0));
        assert!(matches!(admit(&d),Err(PersonRefusal::Refused(s)) if s.contains("unknown trait")));
        d.face = vec![("mouth width", 2.5), ("mouth width", -2.5)];
        assert!(matches!(admit(&d), Err(PersonRefusal::Unknown(_))));
        d.face.clear();
        d.genes.shape[0] = f32::NAN;
        assert!(matches!(admit(&d), Err(PersonRefusal::Refused(_))));
    }

    #[test]
    fn rich_public_design_limits_and_direct_mutants_agree() {
        use serde_json::json;
        // Test both ends of all named controls against the *public* parser,
        // then the independent producer gate. This is a gate test, not yet
        // a guarantee that every extreme combination yields valid geometry.
        let domains = [
            ("build", "weight", -3.2, 2.5),
            ("build", "muscle", -2.0, 4.0),
            ("build", "bust", -2.0, 3.0),
            ("build", "set", -2.0, 2.0),
            ("build", "fall", -2.0, 3.0),
            ("build", "shoulders", -2.5, 2.5),
            ("build", "waist", -2.5, 2.5),
            ("build", "hips", -2.5, 2.5),
        ];
        for (part, key, lo, hi) in domains {
            for value in [lo, hi] {
                let d = Design::from_value(&json!({"seed":11,"sex":"woman",(part):{(key):value}}))
                    .unwrap();
                assert!(wishes(&d).is_ok(), "{part}.{key}={value}");
            }
            for value in [lo - 0.01, hi + 0.01] {
                assert!(
                    Design::from_value(&json!({"seed":11,"sex":"woman",(part):{(key):value}}))
                        .is_err(),
                    "{part}.{key}={value}"
                );
            }
        }
        let direct = Design::anyone(11);
        let mutants: [fn(&mut Design); 7] = [
            |d| d.genes.build.weight = -3.21,
            |d| d.genes.build.muscle = 4.01,
            |d| d.genes.build.bust = f32::NAN,
            |d| d.genes.build.set = 2.01,
            |d| d.genes.build.outline[1] = Some(f32::INFINITY),
            |d| d.genes.hair.sun = 1.01,
            // (Hair that does not coil does not stand.)
            |d| (d.genes.hair.style, d.genes.hair.curl) = (crate::genes::Style::Afro, 0.2),
        ];
        assert!(wishes(&direct).is_ok());
        for mutation in mutants {
            let mut d = direct.clone();
            mutation(&mut d);
            assert!(matches!(admit(&d), Err(PersonRefusal::Refused(_))));
        }
    }

    #[test]
    fn actual_native_person_retains_source_and_rejects_mutated_geometry_and_maps() {
        let mut d=Design::read(r#"{"seed":11,"sex":"man","age":35,"skin":0.3,"face":{"nose width":-1.0,"jaw width":1.0},"picture":512,"strands":0.05,"body":true}"#).unwrap();
        d.finish.side = 256;
        let checked = admit(&d).unwrap();
        let r = checked.evidence();
        assert_eq!(r.landmarks.len(), 7);
        assert!(r.surfaces.iter().any(|s| s.part == "body"));
        assert!(r.surfaces.len() > 5 && r.materials.len() >= 3);
        assert_eq!(
            r.face_model_sha256,
            Sha256::digest(include_bytes!("../data/face.bin")).as_slice()
        );
        assert_eq!(checked.brief().genes, d.genes);
        assert!(r.native_topology.require().is_err());
        println!(
            "model surfaces={} vertices={} triangles={} degenerate={} material sets={} short hairs={} long hairs={}",
            r.surfaces.len(),
            r.surfaces.iter().map(|s| s.vertices).sum::<usize>(),
            r.surfaces
                .iter()
                .map(|s| s.indexed_triangles)
                .sum::<usize>(),
            r.surfaces
                .iter()
                .map(|s| s.zero_area_triangles)
                .sum::<usize>(),
            r.materials.len(),
            r.short_hairs,
            r.long_hairs
        );
        for s in &r.surfaces {
            println!(
                "{} {} {} zero={} equal-index={} bounds {:?} {:?}",
                s.part,
                s.vertices,
                s.indexed_triangles,
                s.zero_area_triangles,
                s.equal_index_slots,
                s.min_m,
                s.max_m
            );
        }
        let (brief, mut native, receipt) = checked.into_parts();
        assert_eq!(measure(&brief, &native).unwrap(), receipt);
        let removed = native.body.as_mut().unwrap().worn.pop().unwrap();
        assert!(
            measure(&brief, &native)
                .unwrap_err()
                .contains("missing garment")
        );
        native.body.as_mut().unwrap().worn.push(removed);
        let cloth = &mut native.body.as_mut().unwrap().worn[0];
        let maps = cloth.maps.take().unwrap();
        assert!(
            measure(&brief, &native)
                .unwrap_err()
                .contains("altered garment")
        );
        native.body.as_mut().unwrap().worn[0].maps = Some(maps);
        assert_eq!(measure(&brief, &native).unwrap(), receipt);
        let old = native.skins[0].0.indices[0];
        native.skins[0].0.indices[0] = u32::MAX;
        assert!(measure(&brief, &native).is_err());
        native.skins[0].0.indices[0] = old;
        native.skins[0].1.normal = image::RgbImage::new(0, 0);
        assert!(measure(&brief, &native).is_err());
        let mut wrong = brief.clone();
        wrong.genes.seed += 1;
        assert!(measure(&wrong, &native).unwrap_err().contains("identity"));
    }
}
