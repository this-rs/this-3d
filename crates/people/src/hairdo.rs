//! A way to wear hair, taken from one head to be planted on others. It has four ports — how it is worn, how it coils, how long it is on top and at the sides —, and carries with it what no
//! head can do: hair that does not coil does not stand, and what is a finger long cannot be wound. Whoever composes it with others (the same through the years, no two alike in a crowd,
//! under the clothes of a `wardrobe`) gets heads that exist, or is told that there are none.
//!
//! Its pigments, its sun, its grey and where it is lost stay those of the head it is planted on: they are what this person has, not what they do with it.

use crate::design::Design;
use crate::genes::{Hair, Style};
use crate::realization::{self, AdmittedPerson, PersonRefusal};
use crate::wardrobe;
use std::sync::Arc;
use this_3d_generation::choice::{
    ChoiceModel, Refusal,
    bouture::{Bouture, Solution},
};

/// How it is worn: a `Style`, as a number.
pub const STYLE: usize = 0;
/// How it coils, in hundredths.
pub const CURL: usize = 1;
/// How long it is on top and at the sides, in millimetres. (Of an afro: how far it stands.)
pub const TOP: usize = 2;
pub const SIDES: usize = 3;

const STYLES: [Style; 3] = [Style::Loose, Style::Afro, Style::Locks];
/// The lengths one is offered beside its own (millimetres).
const LENGTHS: [i32; 22] = [
    0, 3, 6, 9, 15, 22, 30, 40, 50, 65, 80, 100, 120, 150, 180, 220, 260, 300, 350, 400, 450, 500,
];

/// How much hair coils at least, to be worn so: under that it falls, and slips out of what it is wound in.
pub const COILS: f32 = 0.62;
/// How far an afro stands at most: past that its own weight brings it down.
pub const STANDS: f32 = 0.125;
/// How long hair is at least, to be wound.
pub const WOUND: f32 = 0.08;

fn coils(style: i32, curl: i32) -> bool {
    STYLES[style as usize] == Style::Loose || curl >= (COILS * 100.0).round() as i32
}
fn is_cut(style: i32, top: i32, sides: i32) -> bool {
    let most = (STANDS * 1000.0) as i32;
    let least = (WOUND * 1000.0) as i32;
    match STYLES[style as usize] {
        Style::Loose => true,
        Style::Afro => (12..=most).contains(&top) && (10..=top).contains(&sides),
        Style::Locks => top >= least && sides >= least,
    }
}

/// The four of this hair, as the ports say them.
fn told(h: &Hair) -> [i32; 4] {
    let mm = |x: f32| (x * 1000.0).round() as i32;
    [
        STYLES.iter().position(|s| *s == h.style).unwrap_or(0) as i32,
        (h.curl * 100.0).round() as i32,
        mm(h.top),
        mm(h.sides),
    ]
}
/// Whether a head can wear this.
pub fn can(h: &Hair) -> bool {
    let [style, curl, top, sides] = told(h);
    coils(style, curl) && is_cut(style, top, sides)
}

fn model(d: &Design) -> Result<ChoiceModel, Refusal> {
    let h = &d.genes.hair;
    // (Which says too whether a head can wear it.)
    if realization::wishes(d).is_err() {
        return Err(Refusal::Invalid);
    }
    // (Its own numbers are among those on offer: a head that is not asked for anything else is left as it is.)
    let with = |it: &mut dyn Iterator<Item = i32>, own: i32| {
        let mut v: Vec<i32> = it.chain([own]).collect();
        v.sort_unstable();
        v.dedup();
        v
    };
    let [_, curl, top, sides] = told(h);
    let mut m = ChoiceModel::new(vec![
        (0..STYLES.len() as i32).collect(),
        with(&mut (0..=100).step_by(5), curl),
        with(&mut LENGTHS.into_iter(), top),
        with(&mut LENGTHS.into_iter(), sides),
    ])?;
    m.require(&[STYLE, CURL], |v| coils(v[0], v[1]))?;
    m.require(&[STYLE, TOP, SIDES], |v| is_cut(v[0], v[1], v[2]))?;
    Ok(m)
}

/// The hair of this person, to be planted. Refused if no head could wear it.
pub fn leaf(d: Arc<Design>) -> Result<Bouture<Design>, Refusal> {
    let m = model(&d)?;
    let own = told(&d.genes.hair).to_vec();
    Bouture::leaf(d, m, own)
}

/// The person of this path, wearing what was found for them.
pub fn worn(solution: &Solution<'_, Design>, path: &str) -> Result<Design, Refusal> {
    let checked = solution.project(path)?;
    let source = checked.brief();
    // (A design may come from a model that is not this one.)
    checked.verify_for(source, &model(source)?)?;
    let found = &checked.resolved().values;
    let own = told(&source.genes.hair);
    let mut d = source.clone();
    let h = &mut d.genes.hair;
    // (What was kept is kept to the last digit, not to the millimetre.)
    let differs = |port: usize| (found[port] != own[port]).then_some(found[port] as f32);
    if found[STYLE] != own[STYLE] {
        h.style = STYLES[found[STYLE] as usize];
    }
    for (port, per, to) in [
        (CURL, 100.0, &mut h.curl),
        (TOP, 1000.0, &mut h.top),
        (SIDES, 1000.0, &mut h.sides),
    ] {
        if let Some(x) = differs(port) {
            *to = x / per;
        }
    }
    Ok(d)
}

/// The same, made and measured as anyone is. `wears`: the path of their clothes, if these were composed too, from the same person.
pub fn admit(
    solution: &Solution<'_, Design>,
    path: &str,
    wears: Option<&str>,
) -> Result<AdmittedPerson, PersonRefusal> {
    let refused = |p: &str, e: Refusal| PersonRefusal::Refused(format!("hairdo {p}: {e:?}"));
    let mut d = worn(solution, path).map_err(|e| refused(path, e))?;
    if let Some(p) = wears {
        let dressed = wardrobe::selected(solution, p).map_err(|e| refused(p, e))?;
        let mut same = dressed.clone();
        same.genes.hair = d.genes.hair;
        same.wears = d.wears;
        if same != d {
            return Err(PersonRefusal::Refused(format!(
                "hairdo {path}: {p} is someone else's"
            )));
        }
        d.wears = dressed.wears;
    }
    realization::admit(&d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::genes::Genes;
    use this_3d_generation::Budget;
    const B: Budget = Budget {
        conflicts: 4_000,
        decisions: 40_000,
        propagations: 4_000_000,
        steps: 4_000_000,
    };

    fn someone(more: &str) -> Arc<Design> {
        let sheet = format!(
            r#"{{ "seed": 7, "sex": "woman", "age": 34, "skin": 0.7, "body": false {more} }}"#
        );
        Arc::new(Design::read(&sheet).unwrap())
    }

    #[test]
    fn whoever_is_drawn_or_asked_for_wears_what_a_head_can() {
        for seed in 0..400 {
            let sex = if seed % 2 == 0 { -1.0 } else { 1.0 };
            let g = Genes::drawn(seed, sex, 18.0 + (seed % 70) as f32, seed as f32 / 400.0);
            assert!(can(&g.hair), "{seed}: {:?}", g.hair);
            assert!(can(&g.clone().graced(0.8).hair), "{seed}, graced");
            let other = Genes::drawn(seed + 1_000, -sex, 40.0, 0.9);
            let child = Genes::born_of(&g, &other, seed, sex, 20.0);
            assert!(can(&child.hair), "{seed}, their child: {:?}", child.hair);
        }
        for hair in [
            r#""style": "afro", "top": 0.3, "curl": 0.1"#,
            r#""style": "locks", "top": 0.01, "sides": 0.0"#,
            r#""curl": 1.0, "top": 0.5"#,
        ] {
            let d = someone(&format!(r#", "hair": {{ {hair} }}"#));
            assert!(can(&d.genes.hair), "{:?}", d.genes.hair);
        }
        // And what none can is not one to take a cutting from.
        let mut d = (*someone(r#", "hair": { "style": "afro" }"#)).clone();
        d.genes.hair.curl = 0.1;
        assert!(!can(&d.genes.hair) && realization::admit(&d).is_err());
        assert!(leaf(Arc::new(d)).is_err());
    }

    #[test]
    fn no_two_heads_of_a_crowd_are_alike_and_none_is_impossible() {
        let of = leaf(someone(
            r#", "hair": { "top": 0.1234, "sides": 0.1, "curl": 0.3 }"#,
        ))
        .unwrap();
        // Alone and asked for nothing, it is what it was, to the last digit.
        let alone = of.solve(1, B).unwrap();
        assert_eq!(worn(&alone, "").unwrap(), *of.items().next().unwrap().1);
        let names = ["a", "b", "c", "d", "e", "f"];
        let mut crowd = Bouture::compose(&names.map(|n| (n, &of))).unwrap();
        for (i, a) in names.iter().enumerate() {
            for b in &names[i + 1..] {
                // Another way to wear it, or a quarter more or less of a coil.
                crowd
                    .require(&[(a, STYLE), (a, CURL), (b, STYLE), (b, CURL)], |v| {
                        v[0] != v[2] || (v[1] - v[3]).abs() >= 25
                    })
                    .unwrap();
            }
        }
        // (And each way is worn by someone.)
        for (n, style) in [("b", 1), ("e", 2)] {
            crowd.require(&[(n, STYLE)], |v| v[0] == style).unwrap();
        }
        let solution = crowd.solve(3, B).unwrap();
        let heads = names.map(|n| worn(&solution, n).unwrap().genes.hair);
        for (i, a) in heads.iter().enumerate() {
            assert!(can(a), "{a:?}");
            for b in &heads[i + 1..] {
                assert!(a.style != b.style || (a.curl - b.curl).abs() > 0.24);
            }
        }
        assert!(heads[1].style == Style::Afro && heads[4].style == Style::Locks);
        // One that would be worn out and hardly coil: there is none, and that is proved.
        let mut none = leaf(someone("")).unwrap();
        none.require(&[("", STYLE), ("", CURL)], |v| v[0] == 1 && v[1] < 50)
            .unwrap();
        assert!(matches!(none.solve(1, B), Err(Refusal::Refuted)));
    }

    #[test]
    fn a_hairdo_goes_through_the_years_and_under_clothes() {
        let at = |age: u32| {
            let sheet = format!(
                r#"{{ "seed": 7, "sex": "woman", "age": {age}, "skin": 0.7, "body": true, "hair": {{ "top": 0.2, "sides": 0.2, "curl": 0.9 }} }}"#
            );
            Arc::new(Design::read(&sheet).unwrap())
        };
        let (young, old) = (at(30), at(80));
        let (a, b) = (leaf(young.clone()).unwrap(), leaf(old.clone()).unwrap());
        let clothes = wardrobe::leaf(old.clone()).unwrap();
        let mut life =
            Bouture::compose(&[("young", &a), ("old", &b), ("clothes", &clothes)]).unwrap();
        for port in [STYLE, CURL, TOP, SIDES] {
            life.require(&[("young", port), ("old", port)], |v| v[0] == v[1])
                .unwrap();
        }
        life.require(&[("old", STYLE)], |v| v[0] == 2).unwrap();
        let other = old.wears.bottom.0 as i32;
        life.require(&[("clothes", wardrobe::BOTTOM)], |v| v[0] != other)
            .unwrap();
        let solution = life.solve(5, B).unwrap();
        let (y, o) = (
            worn(&solution, "young").unwrap(),
            worn(&solution, "old").unwrap(),
        );
        let way = |d: &Design| {
            let h = &d.genes.hair;
            (h.style, h.curl, h.top, h.sides)
        };
        assert!(way(&y) == way(&o) && y.genes.hair.style == Style::Locks);
        // What years do stays with whom they did it to.
        assert!(y.genes.hair.grey < o.genes.hair.grey);
        assert_eq!(o.genes.hair.grey, old.genes.hair.grey);
        assert_eq!(o.genes.hair.brown, old.genes.hair.brown);
        // Those clothes are of the same person, at eighty: not of the one of thirty.
        assert!(admit(&solution, "young", Some("clothes")).is_err());
        let dressed = wardrobe::selected(&solution, "clothes").unwrap();
        assert!(dressed.wears.bottom.0 as i32 != other);
    }
}
