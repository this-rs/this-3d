//! Compose native outfits. The three ports select catalogue cuts only.
//! Dyes and every other authoring field stay with their original person.
use crate::{
    attire::{Attire, BOTTOMS, SHOES as SHOE_CUTS, TOPS},
    design::Design,
    inspect::{Fault, Layer},
    realization::{self, AdmittedPerson, PersonRefusal},
};
use std::sync::Arc;
use this_3d_generation::Budget;
use this_3d_generation::choice::{
    ChoiceModel, Refusal,
    bouture::{Bouture, Solution},
};

pub const TOP: usize = 0;
pub const BOTTOM: usize = 1;
pub const SHOES: usize = 2;

fn model(d: &Design) -> Result<ChoiceModel, Refusal> {
    if !d.finish.body || realization::wishes(d).is_err() {
        return Err(Refusal::Invalid);
    }
    ChoiceModel::new(vec![
        (0..TOPS.len() as i32)
            .filter(|&i| TOPS[i as usize].0 != "none" || d.genes.sex > 0.0)
            .collect(),
        (0..BOTTOMS.len() as i32).collect(),
        (0..SHOE_CUTS.len() as i32).collect(),
    ])
}

/// Opt into alternate cuts. Use require on a port to pin a mandatory choice.
pub fn leaf(d: Arc<Design>) -> Result<Bouture<Design>, Refusal> {
    let m = model(&d)?;
    let w = d.wears;
    Bouture::leaf(
        d,
        m,
        vec![w.top.0 as i32, w.bottom.0 as i32, w.shoes.0 as i32],
    )
}

pub(crate) fn selected(solution: &Solution<'_, Design>, path: &str) -> Result<Design, Refusal> {
    let checked = solution.project(path)?;
    let source = checked.brief();
    // A caller can also put a Design in an unrelated finite model.
    checked.verify_for(source, &model(source)?)?;
    let cuts = &checked.resolved().values;
    let mut d = source.clone();
    d.wears.top.0 = cuts[TOP] as usize;
    d.wears.bottom.0 = cuts[BOTTOM] as usize;
    d.wears.shoes.0 = cuts[SHOES] as usize;
    Ok(d)
}

/// What someone could wear instead of what was seen not to hold: the same choice, asked again with one more thing that it may not be.
pub struct Others(Bouture<Design>);
impl Others {
    /// Among the clothes that are drawn by lot: nobody is undressed for want of a shirt that holds.
    pub fn of(d: &Design) -> Result<Self, String> {
        let mut plan = leaf(Arc::new(d.clone())).map_err(|e| format!("{e:?}"))?;
        for (port, many) in [TOP, BOTTOM, SHOES].into_iter().zip(crate::attire::DRAWN) {
            plan.require(&[("", port)], |v| (v[0] as usize) < many)
                .map_err(|e| format!("{e:?}"))?;
        }
        Ok(Self(plan))
    }

    /// Not these again: those of them that the faults name, together. (A hole in a skin names nothing that is worn: then it is all of them.) None when nothing is left to wear.
    pub fn but(&mut self, wears: &Attire, faults: &[Fault]) -> Result<Option<Attire>, String> {
        const B: Budget = Budget {
            conflicts: 1_000,
            decisions: 5_000,
            propagations: 100_000,
            steps: 100_000,
        };
        let now = [wears.top.0, wears.bottom.0, wears.shoes.0].map(|i| i as i32);
        let named = |of: Layer| faults.iter().any(|f| f.what.0 == of || f.what.1 == of);
        let mut ports: Vec<usize> = [
            (TOP, Layer::Top),
            (BOTTOM, Layer::Bottom),
            (SHOES, Layer::Shoe),
        ]
        .into_iter()
        .filter(|(_, l)| named(*l))
        .map(|(p, _)| p)
        .collect();
        if ports.is_empty() {
            ports = vec![TOP, BOTTOM, SHOES];
        }
        let on: Vec<(&str, usize)> = ports.iter().map(|p| ("", *p)).collect();
        self.0
            .require(&on, |v| v.iter().zip(&ports).any(|(v, p)| *v != now[*p]))
            .map_err(|e| format!("{e:?}"))?;
        match self.0.solve(0, B) {
            Ok(s) => Ok(Some(selected(&s, "").map_err(|e| format!("{e:?}"))?.wears)),
            Err(Refusal::Refuted) => Ok(None),
            Err(e) => Err(format!("{e:?}")),
        }
    }
}

/// One verified occurrence enters the normal native producer and measurement gate.
pub fn admit(solution: &Solution<'_, Design>, path: &str) -> Result<AdmittedPerson, PersonRefusal> {
    let d = selected(solution, path)
        .map_err(|e| PersonRefusal::Refused(format!("wardrobe {path}: {e:?}")))?;
    realization::admit(&d)
}

/// Retain the native bindings for all cloth pieces of a verified occurrence.
/// Shoes have no textile state. A missing or ambiguous garment aborts the set.
#[derive(PartialEq, Eq)]
pub enum Textile {
    Sewn { name: &'static str, bytes: Vec<u8> },
    Fitted { name: &'static str, bytes: Vec<u8> },
}

pub fn textiles(person: &AdmittedPerson) -> Result<Vec<Textile>, PersonRefusal> {
    let body = person
        .geometry()
        .body
        .as_ref()
        .ok_or_else(|| PersonRefusal::Refused("textiles require a body".into()))?;
    retain(body).map_err(PersonRefusal::Measurement)
}

fn retain(body: &crate::attire::Dressed) -> Result<Vec<Textile>, String> {
    let mut out = Vec::new();
    let lift = glam::Vec3::Y * body.lift;
    for item in &body.worn {
        let name = item.name;
        let close = crate::close::NAMES.contains(&name);
        if SHOE_CUTS.iter().any(|s| s.0 == name) {
            if item.native_cloth.is_some() || item.fitted_cloth.is_some() {
                return Err("unexpected textile state on shoes".into());
            }
            continue;
        }
        // The GLB binds the grounded mesh. Keep the original solver and
        // skin coordinates untouched, and move only the exported copy.
        let mut mesh = item.mesh.clone();
        crate::glb::translate_positions(&mut mesh.places, lift);
        match (&item.native_cloth, &item.fitted_cloth) {
            (Some(sewn), None) if !close => out.push(Textile::Sewn {
                name,
                bytes: sewn.write_for_mesh(&mesh, lift)?,
            }),
            (None, Some(fit)) if close && fit.piece.name() == name => out.push(Textile::Fitted {
                name,
                bytes: fit.write_bound(&mesh, &item.follows, lift)?,
            }),
            _ => return Err(format!("missing or inconsistent native textile for {name}")),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    const B: Budget = Budget {
        conflicts: 1000,
        decisions: 5000,
        propagations: 100000,
        steps: 100000,
    };

    #[test]
    fn composed_outfits_preserve_the_entire_sheet_and_measure_the_actual_fitted_cuts() {
        let mut d = Design::read(
            r##"{"seed":11,"sex":"man","age":35,"skin":0.3,
            "face":{"nose width":-1.0,"jaw width":1.0},"feels":{"joy":0.3},
            "says":"Hello","reads":"english","picture":512,"strands":0.05,"body":true,
            "wears":{"top":"sweater","bottom":"jeans","shoes":"boots",
                "top_colour":"#123abc","bottom_colour":"#bb4567","shoes_colour":"#442233"}}"##,
        )
        .unwrap();
        d.finish.side = 256;
        let original = leaf(Arc::new(d.clone())).unwrap();
        let mut pair = Bouture::compose(&[("street", &original), ("gym", &original)]).unwrap();
        let mut expected = d.clone();
        let w = &mut expected.wears;
        w.top.0 = TOPS.iter().position(|t| t.0 == "tank top").unwrap();
        w.bottom.0 = BOTTOMS.iter().position(|t| t.0 == "leggings").unwrap();
        w.shoes.0 = SHOE_CUTS.iter().position(|s| s.0 == "none").unwrap();
        for (port, old, new) in [
            (TOP, d.wears.top.0, w.top.0),
            (BOTTOM, d.wears.bottom.0, w.bottom.0),
            (SHOES, d.wears.shoes.0, w.shoes.0),
        ] {
            pair.require(&[("street", port), ("gym", port)], |v| {
                v == [old as i32, new as i32]
            })
            .unwrap();
        }
        let solution = pair.solve(11, B).unwrap();
        assert_eq!(selected(&solution, "street").unwrap(), d);
        assert!(admit(&solution, "missing").is_err());
        let gym = admit(&solution, "gym").unwrap();
        assert_eq!(gym.brief(), &expected);
        for name in ["tank top", "leggings"] {
            assert!(gym.evidence().surfaces.iter().any(|s| s.part == name));
            assert!(gym.evidence().materials.iter().any(|m| m.part == name));
        }
        assert!(!gym.evidence().surfaces.iter().any(|s| s.part == "boots"));

        // Solving the cuts together must preserve the exact native garment,
        // including the retained skin, seam order and UV split ranks.
        let direct = realization::admit(&expected).unwrap();
        assert_eq!(gym.evidence(), direct.evidence());
        let fitted = textiles(&gym).unwrap();
        assert_eq!(fitted.len(), 2);
        assert!(fitted == textiles(&direct).unwrap());
    }

    #[test]
    fn what_does_not_hold_is_not_worn_again_and_nobody_is_undressed_for_it() {
        let d = Design::read(r#"{"seed":11,"sex":"woman","age":35,"body":true}"#).unwrap();
        let mut others = Others::of(&d).unwrap();
        let through = |a, b| Fault {
            kind: crate::inspect::Kind::Through,
            pose: 5,
            doing: String::new(),
            at: glam::Vec3::ZERO,
            by: String::new(),
            what: (a, b),
            from: (0.0, 0.0),
            much: 300.0,
        };
        let (mut wears, mut had) = (d.wears, vec![d.wears.top.0]);
        // A skin comes through a sleeve: another top, and nothing else of it changes.
        while let Some(next) = others
            .but(&wears, &[through(Layer::Skin, Layer::Top)])
            .unwrap()
        {
            assert!(!had.contains(&next.top.0) && next.top.0 < crate::attire::DRAWN[TOP]);
            assert_eq!((next.bottom, next.shoes), (d.wears.bottom, d.wears.shoes));
            assert_eq!(next.top.1, d.wears.top.1);
            had.push(next.top.0);
            wears = next;
        }
        // Each once; then the solver proves that there is none left.
        assert_eq!(had.len(), crate::attire::DRAWN[TOP]);
    }

    #[test]
    fn illegal_direct_and_solved_outfits_and_foreign_models_are_rejected() {
        let mut d = Design::read(r#"{"sex":"woman","seed":11,"body":true}"#).unwrap();
        let none = TOPS.iter().position(|t| t.0 == "none").unwrap();
        let mut plan = leaf(Arc::new(d.clone())).unwrap();
        plan.require(&[("", TOP)], |v| v[0] == none as i32).unwrap();
        assert!(matches!(plan.solve(11, B), Err(Refusal::Refuted)));
        let foreign = Bouture::leaf(
            Arc::new(d.clone()),
            ChoiceModel::new(vec![vec![0]; 3]).unwrap(),
            vec![0; 3],
        )
        .unwrap();
        assert_eq!(
            selected(&foreign.solve(11, B).unwrap(), ""),
            Err(Refusal::Unverified)
        );
        d.wears.top.0 = none;
        assert!(leaf(Arc::new(d)).is_err());
    }
    #[test]
    fn native_seams_and_fitted_ranks_survive_one_mixed_projection() {
        let mut d=Design::read(r#"{"seed":31,"sex":"woman","age":26,"wears":{"top":"t-shirt","bottom":"leggings","shoes":"boots"},"picture":512,"strands":0.05,"body":true}"#).unwrap();
        d.finish.side = 256;
        let plan = leaf(Arc::new(d.clone())).unwrap();
        let solution = plan.solve(d.genes.seed, B).unwrap();
        let person = admit(&solution, "").unwrap();
        assert_eq!(person.brief(), &d);
        let saved = textiles(&person).unwrap();
        let (_, mut p, _) = person.into_parts();
        let body = p.body.as_mut().unwrap();
        let [
            Textile::Sewn {
                name: "t-shirt",
                bytes: sewn,
            },
            Textile::Fitted {
                name: "leggings",
                bytes: fit,
            },
        ] = saved.as_slice()
        else {
            panic!("missing native textile")
        };
        let shirt = crate::cloth_state::Record::read(sewn).unwrap();
        shirt.resume().unwrap();
        assert_eq!(shirt.render.len(), body.worn[0].mesh.places.len());
        let leg = body.worn.iter().find(|i| i.name == "leggings").unwrap();
        let neighbours = &leg.fitted_cloth.as_ref().unwrap().around;
        assert!(neighbours.iter().any(|row| row.len() == 2));
        assert!(neighbours.iter().all(|row| row.is_sorted()));
        let lift = glam::Vec3::Y * body.lift;
        assert_ne!(body.lift, 0.0);
        let binding = shirt.bind.as_ref().unwrap();
        assert_eq!(binding.cloth_to_export_translation, lift);
        assert!(
            binding
                .positions
                .iter()
                .zip(&body.worn[0].mesh.places)
                .all(|(q, p)| *q == *p + lift)
        );
        let read = |mesh: &crate::person::Mesh| {
            crate::close_fit::Record::read_bound(
                fit,
                crate::close_fit::digest(fit),
                mesh,
                &leg.follows,
                lift,
            )
        };
        assert!(read(&leg.mesh).is_err());
        let mut export = leg.mesh.clone();
        for p in &mut export.places {
            *p += lift;
        }
        let data = read(&export).unwrap();
        data.verify_static_replay(250_000_000).unwrap();
        let original = body.worn[0].mesh.uv[0];
        body.worn[0].mesh.uv[0].x += 0.1;
        assert!(retain(body).is_err());
        body.worn[0].mesh.uv[0] = original;
        body.worn
            .iter_mut()
            .find(|i| i.name == "leggings")
            .unwrap()
            .fitted_cloth = None;
        assert!(retain(body).is_err());
    }
}
