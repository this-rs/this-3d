//! Compose native outfits. The three ports select catalogue cuts only.
//! Dyes and every other authoring field stay with their original person.
use crate::{
    attire::{BOTTOMS, SHOES as SHOE_CUTS, TOPS},
    design::Design,
    realization::{self, AdmittedPerson, PersonRefusal},
};
use std::sync::Arc;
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

fn selected(solution: &Solution<'_, Design>, path: &str) -> Result<Design, Refusal> {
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

/// One verified occurrence enters the normal native producer and measurement gate.
pub fn admit(solution: &Solution<'_, Design>, path: &str) -> Result<AdmittedPerson, PersonRefusal> {
    let d = selected(solution, path)
        .map_err(|e| PersonRefusal::Refused(format!("wardrobe {path}: {e:?}")))?;
    realization::admit(&d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use this_3d_generation::Budget;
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
}
