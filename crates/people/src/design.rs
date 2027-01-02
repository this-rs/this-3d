//! The design of a person: everything someone may ask of it, in one sheet, and nothing they have to. What the sheet leaves out is drawn, what it asks is granted, and what no
//! living face can be all at once is said. From it, a file any engine reads: the face, its skin, its hair, its eyes, its teeth and its tongue, every expression, and the
//! performances the sheet asks for.
//!
//! ```json
//! { "seed": 11, "sex": "man", "age": 46, "skin": 0.25, "hair": { "top": 0.03, "grey": 0.4 }, "face": { "nose width": 1.5 }, "feels": { "joy": 0.3 }, "says": "Bonjour !" }
//! ```

use crate::attire::{self, Attire};
use crate::fit::TRAITS;
use crate::genes::{Comb, Dice, Genes, Style};
use crate::glb;
use crate::inspect::{Fault, Someone};
use crate::mood;
use crate::person::{Finish, Person};
use crate::speech::{self, Play, Reads};
use crate::wardrobe;
use glam::Vec3;
use serde_json::{Map, Value};

/// A person as it is asked for.
#[derive(Debug, Clone, PartialEq)]
pub struct Design {
    pub genes: Genes,
    pub wears: Attire,
    /// Traits of the face, in deviations from the ordinary (−3 to 3).
    pub face: Vec<(&'static str, f32)>,
    /// What it feels, more or less (0 to 1).
    pub feels: Vec<(String, f32)>,
    pub says: Option<String>,
    pub reads: Reads,
    pub finish: Finish,
    /// What the file is for: `glb::Form::Scene` is a tenth of the triangles.
    pub form: glb::Form,
}

/// What is made for a file that stands in a scene: its pictures and its hair are its own.
const SCENE: Finish = Finish {
    side: 1024,
    // (As fine as a lid needs to close well, before triangles are folded away.)
    rounds: 1,
    hair: 1.0,
    close: false,
    body: true,
};
/// And for one that the scene is about: the eye comes near it.
const LEAD: Finish = Finish {
    side: 2048,
    ..SCENE
};

/// Every key of the sheet, and what it takes.
pub const KEYS: [(&str, &str); 20] = [
    (
        "seed",
        "a whole number: who is drawn; the same sheet always gives the same person",
    ),
    ("sex", "\"woman\", \"man\" or a number from -1 to 1"),
    ("age", "years, 18 to 95"),
    ("skin", "its pigment, 0 (the fairest) to 1 (the darkest)"),
    ("blood", "how red it is, 0.5 to 1.6 (1 is ordinary)"),
    ("freckles", "0 to 1"),
    (
        "hair",
        "{ top, sides, beard: metres, as long as each hair is; curl, gone, grey, brown, red, sun: 0 to 1; brows: 0.4 to 1.6; style: \"loose\", \"afro\" (top and sides are how far it stands off the head) or \"locks\"; body, what grows on it: 0 (nothing) to 1; combed, where it is short: \"forward\", \"back\", \"left\" or \"right\" }",
    ),
    (
        "eyes",
        "\"brown\", \"hazel\", \"green\", \"blue\", \"grey\" or \"black\"",
    ),
    (
        "beauty",
        "0 to 1: from anyone, as people are, to someone cast for a film (0.8 if nothing is said)",
    ),
    ("height", "metres, 1.45 to 2.05"),
    (
        "build",
        "{ weight (-3.2, a model's, to 2.5), muscle (-2 to 4), shoulders, waist, hips (-2.5 to 2.5: for that height and weight), and of a woman's breasts bust (-2 to 3: their size), set (-2 to 2: how far apart) and fall (-2 to 3): deviations from the ordinary; posture (0 as most people stand, 1 straight, to 1.4; less than 0 bent, to -1) }",
    ),
    (
        "wears",
        "{ top: \"t-shirt\", \"loose t-shirt\", \"long sleeves\", \"sweater\", \"sports top\", \"tank top\" or, on a man, \"none\"; bottom: \"jeans\", \"loose jeans\", \"trousers\", \"shorts\", \"leggings\", \"cycling shorts\" or \"briefs\"; shoes: \"trainers\", \"boots\" or \"none\"; top_colour, bottom_colour, shoes_colour: \"#rrggbb\"; apart: true for clothes that someone else of the same sheet will put on }; or \"nothing\": what is under clothes, and bare feet",
    ),
    (
        "body",
        "false: a head on its shoulders only, for a portrait",
    ),
    ("face", "{ a trait: deviations from the ordinary, -3 to 3 }"),
    ("feels", "a feeling, or { a feeling: 0 to 1 }"),
    ("says", "a text that it speaks"),
    ("reads", "\"french\" or \"english\": how that text is read"),
    (
        "picture",
        "the side of the picture of its face, in points: 512 (a crowd), 2048 (a conversation), 4096 (a hand away) to 8192",
    ),
    ("strands", "the part of its hair that is drawn, 0.05 to 1"),
    (
        "for",
        "\"portrait\" (the default: all there is, for an engine that knows these people), \"lead\" (the one that a scene is about: plain glTF, eight expressions, and each of its hairs) or \"scene\" (light enough to stand in a scene of this-3d: a tenth of the triangles, eight expressions, plain glTF)",
    ),
];

fn number(
    o: &Map<String, Value>,
    of: &str,
    k: &str,
    least: f32,
    most: f32,
) -> Result<Option<f32>, String> {
    let Some(v) = o.get(k) else { return Ok(None) };
    let v = v
        .as_f64()
        .ok_or_else(|| format!("{of}{k}: a number is expected, not {v}"))? as f32;
    if (least..=most).contains(&v) {
        Ok(Some(v))
    } else {
        Err(format!("{of}{k}: {v} is not between {least} and {most}"))
    }
}
fn known<'a>(
    o: &Map<String, Value>,
    of: &str,
    keys: impl Iterator<Item = &'a str> + Clone,
) -> Result<(), String> {
    match o.keys().find(|k| !keys.clone().any(|x| x == *k)) {
        Some(k) => Err(format!(
            "{of}{k}: not known; known: {}",
            keys.collect::<Vec<_>>().join(", ")
        )),
        None => Ok(()),
    }
}

/// A colour as pages write it, in light.
fn colour(s: &str) -> Option<Vec3> {
    let h = s.strip_prefix('#').filter(|h| h.len() == 6)?;
    let v = u32::from_str_radix(h, 16).ok()?;
    let light = |c: u32| {
        let c = (c & 255) as f32 / 255.0;
        if c < 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    Some(Vec3::new(light(v >> 16), light(v >> 8), light(v)))
}

impl Design {
    /// Anyone, out of everyone.
    pub fn anyone(seed: u64) -> Self {
        Self {
            genes: Genes::anyone(seed),
            wears: Attire::drawn(seed),
            face: vec![],
            feels: vec![],
            says: None,
            reads: Reads::French,
            finish: Finish::default(),
            form: glb::Form::Portrait,
        }
    }

    /// Reads a sheet. Whatever is wrong with it is said, with what would be right.
    pub fn read(sheet: &str) -> Result<Self, String> {
        Self::from_value(
            &serde_json::from_str(sheet).map_err(|e| format!("this sheet does not read: {e}"))?,
        )
    }

    pub fn from_value(sheet: &Value) -> Result<Self, String> {
        let o = sheet.as_object().ok_or("a sheet is an object")?;
        known(o, "", KEYS.iter().map(|k| k.0))?;
        let part = |k: &str| -> Result<Option<&Map<String, Value>>, String> {
            o.get(k)
                .map(|v| {
                    v.as_object()
                        .ok_or_else(|| format!("{k}: an object is expected, not {v}"))
                })
                .transpose()
        };
        let seed = match o.get("seed") {
            Some(v) => v
                .as_u64()
                .ok_or_else(|| format!("seed: a whole number is expected, not {v}"))?,
            None => 1,
        };
        let any = Genes::anyone(seed);
        let sex = match o.get("sex") {
            None => any.sex,
            Some(Value::String(s)) => match s.as_str() {
                "woman" => -1.0,
                "man" => 1.0,
                s => {
                    return Err(format!(
                        "sex: « {s} » is neither woman nor man, nor a number"
                    ));
                }
            },
            Some(_) => number(o, "", "sex", -1.0, 1.0)?.unwrap_or(0.0),
        };
        let mut g = Genes::drawn(
            seed,
            sex,
            number(o, "", "age", 18.0, 95.0)?.unwrap_or(any.age),
            number(o, "", "skin", 0.0, 1.0)?.unwrap_or(any.melanin),
        );
        // (Whoever is made to be looked at is good to look at, unless a sheet says that they are anyone.)
        g = g.graced(number(o, "", "beauty", 0.0, 1.0)?.unwrap_or(0.8));
        if let Some(v) = number(o, "", "blood", 0.5, 1.6)? {
            g.blood = v;
        }
        if let Some(v) = number(o, "", "freckles", 0.0, 1.0)? {
            g.freckles = v;
        }
        if let Some(h) = part("hair")? {
            known(
                h,
                "hair.",
                [
                    "top", "sides", "beard", "curl", "gone", "grey", "brown", "red", "brows",
                    "sun", "style", "body", "combed",
                ]
                .into_iter(),
            )?;
            if let Some(v) = h.get("combed") {
                g.hair.combed = match v.as_str().unwrap_or_default() {
                    "forward" => Comb::Forward,
                    "back" => Comb::Back,
                    "left" => Comb::Aside(1.0),
                    "right" => Comb::Aside(-1.0),
                    _ => {
                        return Err(format!(
                            "hair.combed: {v} is none of forward, back, left, right"
                        ));
                    }
                };
            }
            let to = &mut g.hair;
            for (k, least, most, v) in [
                ("top", 0.0, 0.6, &mut to.top),
                ("sides", 0.0, 0.6, &mut to.sides),
                ("beard", 0.0, 0.05, &mut to.beard),
                ("curl", 0.0, 1.0, &mut to.curl),
                ("gone", 0.0, 1.0, &mut to.gone),
                ("grey", 0.0, 1.0, &mut to.grey),
                ("brown", 0.0, 1.0, &mut to.brown),
                ("red", 0.0, 1.0, &mut to.red),
                ("brows", 0.4, 1.6, &mut to.brows),
                ("sun", 0.0, 1.0, &mut to.sun),
                ("body", 0.0, 1.0, &mut to.body),
            ] {
                if let Some(x) = number(h, "hair.", k, least, most)? {
                    *v = x;
                }
            }
            // (Whoever says how curly or how long it is, and not how it is worn, wants it loose.)
            let told = h.get("style");
            if told.is_some() || ["top", "sides", "curl"].iter().any(|k| h.get(*k).is_some()) {
                to.style = match told.map(|v| v.as_str().unwrap_or_default()) {
                    None | Some("loose") => Style::Loose,
                    Some("afro") => Style::Afro,
                    Some("locks") => Style::Locks,
                    Some(_) => {
                        return Err(format!(
                            "hair.style: {} is none of loose, afro, locks",
                            told.unwrap()
                        ));
                    }
                };
                // (An afro or locks of hair that does not coil: it does.)
                if to.style != Style::Loose {
                    to.curl = to.curl.max(0.88);
                    if to.style == Style::Afro {
                        to.top = to.top.clamp(0.02, 0.12);
                        to.sides = to.sides.clamp(0.012, to.top);
                    } else {
                        to.top = to.top.max(0.09);
                        to.sides = to.sides.max(0.08);
                    }
                }
            }
        }
        if let Some(v) = o.get("eyes") {
            let c = match v.as_str().unwrap_or_default() {
                "black" => Vec3::new(0.014, 0.0065, 0.0035),
                "brown" => crate::genes::BROWN,
                "hazel" => Vec3::new(0.054, 0.034, 0.014),
                "green" => Vec3::new(0.049, 0.054, 0.031),
                "blue" => Vec3::new(0.052, 0.078, 0.108),
                "grey" => Vec3::new(0.072, 0.082, 0.09),
                _ => {
                    return Err(format!(
                        "eyes: {v} is none of black, brown, hazel, green, blue, grey"
                    ));
                }
            };
            g.iris = c * Dice(seed ^ 0xE7E).within(0.8, 1.2);
        }
        if let Some(v) = number(o, "", "height", 1.45, 2.05)? {
            g.build.height = v;
        }
        if let Some(b) = part("build")? {
            known(
                b,
                "build.",
                [
                    "weight",
                    "muscle",
                    "bust",
                    "set",
                    "fall",
                    "posture",
                    "shoulders",
                    "waist",
                    "hips",
                ]
                .into_iter(),
            )?;
            if let Some(v) = number(b, "build.", "weight", -3.2, 2.5)? {
                g.build.weight = v;
            }
            if let Some(v) = number(b, "build.", "muscle", -2.0, 4.0)? {
                g.build.muscle = v;
            }
            if let Some(v) = number(b, "build.", "bust", -2.0, 3.0)? {
                g.build.bust = v;
            }
            if let Some(v) = number(b, "build.", "set", -2.0, 2.0)? {
                g.build.set = v;
            }
            if let Some(v) = number(b, "build.", "posture", -1.0, 1.4)? {
                g.build.tall = v;
            }
            if let Some(v) = number(b, "build.", "fall", -2.0, 3.0)? {
                g.build.fall = v;
            }
            for (k, name) in ["shoulders", "waist", "hips"].into_iter().enumerate() {
                if let Some(v) = number(b, "build.", name, -2.5, 2.5)? {
                    g.build.outline[k] = Some(v);
                }
            }
        }
        let mut wears = Attire::drawn(seed);
        // (Nothing on: what is under clothes. Nobody is given without that.)
        let bare = o.get("wears").and_then(Value::as_str);
        match bare {
            None => {}
            Some("nothing") => {
                let of = |names: &[&str], n: &str| names.iter().position(|x| *x == n).unwrap_or(0);
                let own = if g.sex > 0.0 { "none" } else { "sports top" };
                wears.top.0 = of(&attire::TOPS.map(|t| t.0), own);
                wears.bottom.0 = of(&attire::BOTTOMS.map(|t| t.0), "briefs");
                wears.shoes.0 = of(&attire::SHOES.map(|t| t.0), "none");
                wears.top.1 = Vec3::new(0.022, 0.023, 0.026);
                wears.bottom.1 = wears.top.1;
                wears.apart = true;
            }
            Some(v) => return Err(format!("wears: {v} is not \"nothing\", nor what is worn")),
        }
        if bare.is_none()
            && let Some(w) = part("wears")?
        {
            known(
                w,
                "wears.",
                [
                    "top",
                    "bottom",
                    "shoes",
                    "top_colour",
                    "bottom_colour",
                    "shoes_colour",
                    "apart",
                ]
                .into_iter(),
            )?;
            wears.apart = match w.get("apart") {
                None => false,
                Some(Value::Bool(b)) => *b,
                Some(v) => {
                    return Err(format!("wears.apart: true or false is expected, not {v}"));
                }
            };
            let one = |k: &str, names: &[&str], to: &mut usize| -> Result<(), String> {
                if let Some(v) = w.get(k) {
                    *to = names
                        .iter()
                        .position(|n| Some(*n) == v.as_str())
                        .ok_or_else(|| format!("wears.{k}: {v} is none of {}", names.join(", ")))?;
                }
                Ok(())
            };
            one("top", &attire::TOPS.map(|t| t.0), &mut wears.top.0)?;
            if attire::TOPS[wears.top.0].0 == "none" && g.sex <= 0.0 {
                return Err("wears.top: none is for men".into());
            }
            one("bottom", &attire::BOTTOMS.map(|t| t.0), &mut wears.bottom.0)?;
            if w.get("bottom").is_some() {
                wears.dyed(seed);
            }
            one("shoes", &attire::SHOES.map(|t| t.0), &mut wears.shoes.0)?;
            for (k, to) in [
                ("top_colour", &mut wears.top.1),
                ("bottom_colour", &mut wears.bottom.1),
                ("shoes_colour", &mut wears.shoes.1),
            ] {
                if let Some(v) = w.get(k) {
                    *to = colour(v.as_str().unwrap_or_default()).ok_or_else(|| {
                        format!("wears.{k}: a colour is expected, as \"#4a5b6c\", not {v}")
                    })?;
                }
            }
        }
        let mut face = vec![];
        if let Some(f) = part("face")? {
            known(f, "face.", TRAITS.iter().map(|t| t.name))?;
            for t in TRAITS {
                if let Some(v) = number(f, "face.", t.name, -3.0, 3.0)? {
                    face.push((t.name, v));
                }
            }
        }
        let feels = match o.get("feels") {
            None => vec![],
            Some(Value::String(s)) => vec![(s.clone(), 1.0)],
            Some(Value::Object(f)) => f
                .keys()
                .map(|k| Ok((k.clone(), number(f, "feels.", k, 0.0, 1.0)?.unwrap_or(0.0))))
                .collect::<Result<_, String>>()?,
            Some(v) => {
                return Err(format!(
                    "feels: a feeling or an object is expected, not {v}"
                ));
            }
        };
        if let Some((f, _)) = feels.iter().find(|(f, _)| mood::feeling(f).is_none()) {
            return Err(format!(
                "feels.{f}: not known; known: {}",
                mood::FEELINGS.map(|f| f.0).join(", ")
            ));
        }
        let says = o
            .get("says")
            .map(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| format!("says: a text is expected, not {v}"))
            })
            .transpose()?;
        let reads = match o.get("reads").map(|v| v.as_str().unwrap_or_default()) {
            None | Some("french") => Reads::French,
            Some("english") => Reads::English,
            Some(_) => return Err("reads: french or english".into()),
        };
        let mut finish = Finish::default();
        if let Some(v) = number(o, "", "picture", 512.0, 8192.0)? {
            finish.side = (v as usize).next_power_of_two();
            finish.close = finish.side >= 4096;
        }
        finish.body = match o.get("body") {
            None => true,
            Some(Value::Bool(b)) => *b,
            Some(v) => return Err(format!("body: true or false is expected, not {v}")),
        };
        // (From further away, a fifth of its long hair, each hair wider, looks the same.)
        finish.hair = number(o, "", "strands", 0.05, 1.0)?.unwrap_or(
            if finish.close || g.hair.top < crate::hair::LONG {
                1.0
            } else {
                0.22
            },
        );
        let form = match o.get("for").map(|v| v.as_str().unwrap_or_default()) {
            None | Some("portrait") => glb::Form::Portrait,
            Some("scene") => glb::Form::Scene,
            Some("lead") => glb::Form::Lead,
            Some(_) => return Err("for: portrait, lead or scene".into()),
        };
        if form != glb::Form::Portrait {
            if let Some(k) = ["picture", "strands"]
                .into_iter()
                .find(|k| o.contains_key(*k))
            {
                return Err(format!(
                    "{k}: a person for a scene has its own; leave it out"
                ));
            }
            finish = Finish {
                body: finish.body,
                ..if form == glb::Form::Lead { LEAD } else { SCENE }
            };
        }
        Ok(Self {
            genes: g,
            wears,
            face,
            feels,
            says,
            reads,
            finish,
            form,
        })
    }

    /// Keep the native geometry and the independently measured source together.
    pub fn admitted_person(
        &self,
    ) -> Result<crate::realization::AdmittedPerson, crate::realization::PersonRefusal> {
        crate::realization::admit(self)
    }

    /// The person. An unresolved fitting or invalid source returns a diagnostic.
    pub fn person(&self) -> Result<Person, String> {
        // Preserve the public producer's historical subdivision cap for
        // direct Rust callers. Strict admission still checks the original brief.
        let mut effective = self.clone();
        effective.finish.rounds = effective.finish.rounds.min(2);
        effective
            .admitted_person()
            .map(|admitted| admitted.into_parts().1)
            .map_err(|e| e.to_string())
    }

    /// What it plays: `rest`, a face that lives; `speak`, what it says; and each feeling, held.
    pub fn plays(&self, p: &Person) -> Vec<(String, Play)> {
        let feels: Vec<(&str, f32)> = self.feels.iter().map(|(n, w)| (n.as_str(), *w)).collect();
        let spirit = mood::mixed(&feels);
        let mut v = vec![(
            "rest".to_owned(),
            speech::live(12.0, &p.names, &spirit, self.genes.seed),
        )];
        if let Some(t) = &self.says {
            v.push((
                "speak".into(),
                speech::speak(t, self.reads, &p.names, &spirit, self.genes.seed),
            ));
        }
        v.extend(
            mood::FEELINGS
                .iter()
                .map(|(n, s)| ((*n).to_owned(), mood::held(&p.names, s))),
        );
        v
    }

    /// The person and all it plays, in one binary glTF.
    pub fn file(&self) -> Result<Vec<u8>, String> {
        let p = self.person()?;
        glb::write_as(
            &p,
            &self
                .plays(&p)
                .iter()
                .map(|(n, p)| (n.as_str(), p.clone()))
                .collect::<Vec<_>>(),
            self.form,
        )
    }

    /// The same, looked at from all around as they stand, walk and hold their arms up (`inspect`): with it, whatever is still wrong, and how many times they were dressed again. Whoever was not
    /// told what to wear (`dressed`) wears something else, up to three times, when what they were given does not hold as they move: bones carry a loose cloth, and it does not give way to an
    /// elbow as it would. What they wore is a choice that the solver makes (`wardrobe`): what was seen not to hold is one that it may not make again, and it keeps the rest, colours too.
    pub fn sound(&mut self, dressed: bool) -> Result<(Vec<u8>, Vec<Fault>, u64), String> {
        let mut turn = 0;
        let mut others: Option<wardrobe::Others> = None;
        loop {
            let f = self.file()?;
            let who = Someone::read(&f)?;
            let faults = who.faults(&who.moves());
            if faults.is_empty() || dressed || turn == 3 {
                return Ok((f, faults, turn));
            }
            turn += 1;
            let plan = match &mut others {
                Some(plan) => plan,
                None => others.insert(wardrobe::Others::of(self)?),
            };
            match plan.but(&self.wears, &faults)? {
                Some(wears) => self.wears = wears,
                None => return Ok((f, faults, turn - 1)),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sheet_says_what_it_wants_and_is_told_what_is_wrong() {
        let d = Design::read(r#"{ "seed": 4, "sex": "woman", "age": 31, "hair": { "top": 0.2, "red": 0.9 }, "eyes": "green", "face": { "nose width": -1.0, "jaw width": 1.0 }, "feels": { "joy": 0.4 }, "says": "Bonjour", "picture": 1024 }"#).unwrap();
        assert!(
            d.genes.sex == -1.0
                && d.genes.age == 31.0
                && d.genes.hair.red == 0.9
                && d.face.len() == 2
                && d.finish.side == 1024
        );
        assert_eq!(d.genes, Design::read(r#"{ "seed": 4, "sex": "woman", "age": 31, "hair": { "top": 0.2, "red": 0.9 }, "eyes": "green" }"#).unwrap().genes);
        // How hair is worn: as it was asked, whoever was drawn; and what is asked for coils.
        let worn = |hair: &str| {
            let sheet = format!(r#"{{ "seed": 9, "skin": 0.8, "hair": {{ {hair} }} }}"#);
            Design::read(&sheet).unwrap().genes.hair
        };
        let afro = worn(r#""style": "afro", "top": 0.3, "sides": 0.05, "curl": 0.1"#);
        assert!(afro.style == Style::Afro && afro.curl > 0.8 && afro.top < 0.13);
        assert_eq!(worn(r#""top": 0.2"#).style, Style::Loose);
        // Whoever is drawn, whatever they are cast for, an afro is one that a head can wear.
        let mut ways = [0; 3];
        for seed in 0..240 {
            let sex = if seed % 2 == 0 { "woman" } else { "man" };
            let sheet = format!(r#"{{ "seed": {seed}, "sex": "{sex}", "skin": 0.85 }}"#);
            let h = Design::read(&sheet).unwrap().genes.hair;
            ways[h.style as usize] += 1;
            assert!(
                h.style != Style::Afro || h.top < 0.13 && h.sides <= h.top,
                "{seed}: {h:?}"
            );
        }
        assert!(ways.iter().all(|n| *n > 20), "each way is worn: {ways:?}");
        for (sheet, why) in [
            (r#"{ "nose": 1 }"#, "known: seed"),
            (r#"{ "age": 900 }"#, "between 18 and 95"),
            (r#"{ "face": { "ears": 1 } }"#, "known: face width"),
            (r#"{ "feels": "hunger" }"#, "known: joy"),
            (r#"{ "eyes": "red" }"#, "none of"),
            (r#"{ "hair": { "style": "bun" } }"#, "none of loose"),
            (r#"{ "hair": { "sun": 3 } }"#, "between 0 and 1"),
            ("[]", "object"),
            ("{", "does not read"),
        ] {
            let e = Design::read(sheet).unwrap_err();
            assert!(e.contains(why), "{sheet}: {e}");
        }
    }
}
