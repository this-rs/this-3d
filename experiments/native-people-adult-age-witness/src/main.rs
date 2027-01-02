//! Bounded adult age trajectory, native People generation; no unsupported age extrapolation.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Instant;
use this_3d_people::{
    design::Design,
    fit::trait_of,
    frame::joint,
    model::Model,
    person::{Finish, Person},
    survey::Of,
    tailor::Measures,
};
use this_inert_generator::resolve::{self, Theory};
const ANCHOR_AGE: f32 = 26.;
const SEED: u64 = 31;
const AGES: [f32; 5] = [18., 26., 45., 70., 95.];
fn hash(b: &[u8]) -> String {
    Sha256::digest(b)
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}
fn proof(ok: bool) -> Value {
    let spec = json!({"known":[if ok{"native_adult_range"}else{"!native_adult_range"},"anchored_profile"],"rules":[{"if":["native_adult_range","anchored_profile"],"then":["admitted"]},{"if":["!native_adult_range"],"then":["!admitted"]}],"why":["admitted"]});
    let (t, q) = Theory::parse(&spec).unwrap();
    let a = t.resolve(&q, resolve::Limits::DEFAULT).json(&t);
    assert_eq!(a["why"][0]["proved"], true);
    assert_eq!(
        a["why"][0]["verdict"],
        if ok { "follows" } else { "ruled_out" }
    );
    json!({"theory":spec,"answer":a})
}
fn native_defaults(age: f32) -> Result<Design, String> {
    Design::from_value(&json!({"seed":SEED,"sex":"woman","age":age,"skin":0.28,"beauty":0.8}))
}
fn anchor() -> Design {
    let mut d=Design::from_value(&json!({"seed":SEED,"sex":"woman","age":ANCHOR_AGE,"skin":0.28,"hair":{"top":0.025,"sides":0.02,"brown":0.6,"red":0.15,"grey":0.0},"eyes":"green","height":1.72,"build":{"weight":0.0,"muscle":0.0},"wears":{"top":"t-shirt","bottom":"jeans","shoes":"none"},"picture":512,"strands":0.10})).unwrap();
    d.finish = Finish {
        side: 512,
        rounds: 0,
        hair: 0.1,
        close: false,
        body: true,
    };
    d.genes = d.genes.clone().settled(Model::shipped(), &[]).unwrap();
    d
}
// All changes derive from SAME native population-model seed, sex & pigment with age alone varied.
// Transport their delta onto the fixed diagnostic anchor instead of replacing its individual values.
// This explicit host composition policy is not existing native growth law and must be qualified.
fn age_at(a: &Design, age: f32) -> Result<(Design, Value), String> {
    if !age.is_finite() || !(18.0..=95.0).contains(&age) {
        return Err(
            "native adult age unavailable; no clamping or unsupported extrapolation".into(),
        );
    }
    let prior = native_defaults(ANCHOR_AGE)?;
    let next = native_defaults(age)?;
    let mut d = a.clone();
    d.genes.age = age;
    for ((x, p), n) in d
        .genes
        .shape
        .iter_mut()
        .zip(prior.genes.shape)
        .zip(next.genes.shape)
    {
        *x += n - p;
    }
    let old = prior.genes.build;
    let new = next.genes.build;
    macro_rules! delta {($($f:ident),*)=>{$(d.genes.build.$f+=new.$f-old.$f;)*};}
    delta!(height, weight, muscle, bust, set, fall);
    // Pigment and hair-loss fractions saturate physically within their declared native domain.
    // Never saturate the requested chronological age.
    d.genes.hair.grey =
        (d.genes.hair.grey + next.genes.hair.grey - prior.genes.hair.grey).clamp(0.0, 1.0);
    d.genes.hair.gone =
        (d.genes.hair.gone + next.genes.hair.gone - prior.genes.hair.gone).clamp(0.0, 1.0);
    // Check all touched bounded parameters via actual native Design parser. Never clamp the result.
    Design::from_value(
        &json!({"seed":d.genes.seed,"sex":d.genes.sex,"age":d.genes.age,"height":d.genes.build.height,"build":{"weight":d.genes.build.weight,"muscle":d.genes.build.muscle,"bust":d.genes.build.bust,"set":d.genes.build.set,"fall":d.genes.build.fall},"hair":{"grey":d.genes.hair.grey,"gone":d.genes.hair.gone}}),
    )?;
    assert_eq!(d.genes.seed, a.genes.seed);
    assert_eq!(d.genes.sex, a.genes.sex);
    assert_eq!(d.genes.melanin, a.genes.melanin);
    assert_eq!(d.genes.hair.brown, a.genes.hair.brown);
    assert_eq!(d.genes.hair.top, a.genes.hair.top);
    assert_eq!(d.genes.iris, a.genes.iris);
    Ok((d, proof(true)))
}
fn metric(p: &Person) -> Value {
    let b = p.body.as_ref().unwrap();
    let skin = &b.skin.0;
    let top = p
        .skins
        .iter()
        .flat_map(|(m, _, _)| m.places.iter().map(|v| v.y))
        .fold(f32::MIN, f32::max);
    let floor = skin.places.iter().map(|v| v.y).fold(f32::MAX, f32::min);
    let ms = Measures::drawn(&p.genes);
    let limb = |from: &str, to: &str| b.joints[joint(from)].distance(b.joints[joint(to)]);
    let xyz = p
        .skins
        .iter()
        .flat_map(|(m, _, _)| m.places.iter().map(|q| q.to_array().map(f32::to_bits)))
        .collect::<Vec<_>>();
    let body = skin
        .places
        .iter()
        .map(|q| q.to_array().map(f32::to_bits))
        .collect::<Vec<_>>();
    let f = |k: &str| {
        trait_of(k)
            .unwrap()
            .measure(Model::shipped(), &p.genes.shape)
    };
    json!({"seed":p.genes.seed,"age":p.genes.age,"sex":p.genes.sex,"height_requested_m":p.genes.build.height,"height_mesh_span_m":top-floor,"humerus_m":limb("l_uparm","l_lowarm"),"forearm_m":limb("l_lowarm","l_wrist"),"weight_model_deviations":p.genes.build.weight,"muscle_model_deviations":p.genes.build.muscle,"waist_model_m":ms.read(Of::Waist),"relative_fat_mass_model_not_measured":ms.fat(0.5-0.5*p.genes.sex),"grey_fraction_model":p.genes.hair.grey,"hair_loss_fraction_model":p.genes.hair.gone,"face_width_model_m":f("face width"),"nose_length_model_m":f("nose length"),"face_mesh":hash(&serde_json::to_vec(&xyz).unwrap()),"body_mesh":hash(&serde_json::to_vec(&body).unwrap()),"skin_colour":hash(p.skins[0].1.colour.as_raw()),"skin_normal":hash(p.skins[0].1.normal.as_raw()),"body_skin":hash(b.skin.2.colour.as_raw()),"face_vertices":xyz.len(),"body_vertices":body.len(),"body_triangles":skin.indices.len()/3})
}
fn native_file(name: &str, d: &Design, p: &Person) -> Value {
    let plays = d.plays(p);
    let borrowed = plays
        .iter()
        .map(|(n, p)| (n.as_str(), p.clone()))
        .collect::<Vec<_>>();
    let b = this_3d_people::glb::write_as(p, &borrowed, d.form).unwrap();
    std::fs::create_dir_all("receipts").unwrap();
    std::fs::write(format!("receipts/{name}.glb"), &b).unwrap();
    json!({"file":format!("{name}.glb"),"sha":hash(&b),"bytes":b.len()})
}
fn run(export: bool) -> Value {
    let a = anchor();
    let (exact, _) = age_at(&a, ANCHOR_AGE).unwrap();
    assert_eq!(a.genes, exact.genes, "anchor regenerated unchanged");
    let mut refusals = vec![];
    for age in [0., 1., 2., 17.999, 95.001, 100., 120.] {
        assert!(age_at(&a, age).is_err());
        assert!(native_defaults(age).is_err());
        refusals.push(json!({"age":age,"proof":proof(false)}));
    }
    assert!(age_at(&a, f32::NAN).is_err());
    let mut stages = vec![];
    for age in AGES {
        let (d, q) = age_at(&a, age).unwrap();
        let t = Instant::now();
        let p = d.person().unwrap();
        let elapsed = t.elapsed().as_millis();
        assert_eq!(p.genes.seed, SEED);
        assert_eq!(p.genes.sex, a.genes.sex);
        assert_eq!(p.genes.age, age);
        let m = metric(&p);
        let artifact = if export && [18., 26., 95.].contains(&age) {
            native_file(&format!("adult-{age:.0}"), &d, &p)
        } else {
            Value::Null
        };
        stages.push(json!({"age":age,"metrics":m,"proof":q,"generation_cpu_ms":elapsed,"native_artifact":artifact}));
    }
    let young = &stages[1]["metrics"];
    let old = &stages[4]["metrics"];
    assert_ne!(young["face_mesh"], old["face_mesh"]);
    assert_ne!(young["body_mesh"], old["body_mesh"]);
    assert_ne!(young["skin_normal"], old["skin_normal"]);
    assert_ne!(young["skin_colour"], old["skin_colour"]);
    assert!(
        old["grey_fraction_model"].as_f64().unwrap()
            > young["grey_fraction_model"].as_f64().unwrap()
    );
    assert!(
        old["height_requested_m"].as_f64().unwrap() < young["height_requested_m"].as_f64().unwrap()
    );
    let (d, _) = age_at(&a, ANCHOR_AGE).unwrap();
    let p = d.person().unwrap();
    assert_eq!(metric(&p), *young, "exact anchor replay");
    json!({"profile":"iris-feminine-adult-v1 diagnostic seed31, not archived Iris","native_supported_adult_years":[18,95],"stages":stages,"refusals":refusals,"nan_refused":true,"anchor_exact_replayed":true,"limits":"adult deterministic parametric regeneration; no infant skeleton/cranial proof, no 100-year extrapolation, no physiological longitudinal validation, no visual GPU/FPS claim"})
}
fn main() {
    println!("{}", run(std::env::args().skip(1).any(|s| s == "--export")));
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn adult_age_native_continuity() {
        let r = run(false);
        assert_eq!(r["stages"].as_array().unwrap().len(), 5);
        assert_eq!(r["refusals"].as_array().unwrap().len(), 7);
    }
}
