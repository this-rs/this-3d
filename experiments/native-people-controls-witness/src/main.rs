//! Bounded native adult controls; same appearance anchor, explicit alternate profile.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Instant;
use this_3d_people::{
    design::Design,
    fit::{Wish, trait_of},
    model::Model,
    person::{Finish, Person},
    survey::Of,
    tailor::Measures,
};
use this_inert_generator::resolve::{self, Theory};
fn hash(b: &[u8]) -> String {
    Sha256::digest(b)
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}
fn proof(ok: bool, kind: &str) -> Value {
    let spec = json!({"known":[if ok{"valid_native_sheet"}else{"!valid_native_sheet"},kind],"rules":[{"if":["valid_native_sheet",kind],"then":["admitted"]},{"if":["!valid_native_sheet"],"then":["!admitted"]}],"why":["admitted"]});
    let (t, q) = Theory::parse(&spec).unwrap();
    let a = t.resolve(&q, resolve::Limits::DEFAULT).json(&t);
    assert_eq!(a["why"][0]["proved"], true);
    assert_eq!(
        a["why"][0]["verdict"],
        if ok { "follows" } else { "ruled_out" }
    );
    json!({"theory":spec,"answer":a})
}
fn profile(sex: &str) -> Design {
    let mut d=Design::from_value(&json!({"seed":31,"sex":sex,"age":26,"skin":0.28,"hair":{"top":0.025,"sides":0.02,"brown":0.6,"red":0.15,"grey":0.0},"eyes":"green","height":1.72,"build":{"weight":0.0,"muscle":0.0},"wears":{"top":"t-shirt","bottom":"jeans","shoes":"none"},"picture":512,"strands":0.10})).unwrap();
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
// Native parser validates its existing schema and ranges first, but copy only explicit fields
// to the anchored profile. Do NOT redraw correlating defaults for appearance-only updates.
fn change(anchor: &Design, raw: &Value) -> Result<(Design, Value), String> {
    let allowed = [
        "skin", "blood", "freckles", "hair", "eyes", "height", "build", "face",
    ];
    let obj = raw.as_object().ok_or("patch must be an object")?;
    if obj.is_empty() || obj.keys().any(|k| !allowed.contains(&k.as_str())) {
        return Err("unsupported field or identity/profile edit".into());
    }
    let mut validated = raw.clone();
    validated["seed"] = json!(anchor.genes.seed);
    validated["sex"] = json!(anchor.genes.sex);
    validated["age"] = json!(anchor.genes.age);
    let p = Design::from_value(&validated)?;
    let mut d = anchor.clone();
    if raw.get("skin").is_some() {
        d.genes.melanin = p.genes.melanin;
    }
    if raw.get("blood").is_some() {
        d.genes.blood = p.genes.blood;
    }
    if raw.get("freckles").is_some() {
        d.genes.freckles = p.genes.freckles;
    }
    if raw.get("eyes").is_some() {
        d.genes.iris = p.genes.iris;
    }
    if let Some(h) = raw.get("hair") {
        macro_rules! copy_hair{($($f:ident),*)=>{$(if h.get(stringify!($f)).is_some(){d.genes.hair.$f=p.genes.hair.$f;})*};}
        copy_hair!(top, sides, beard, curl, gone, grey, brown, red, brows);
    }
    if raw.get("height").is_some() {
        d.genes.build.height = p.genes.build.height;
    }
    if let Some(b) = raw.get("build") {
        macro_rules! copy_build{($($f:ident),*)=>{$(if b.get(stringify!($f)).is_some(){d.genes.build.$f=p.genes.build.$f;})*};}
        copy_build!(weight, muscle, bust, set, fall);
        for (i, k) in ["shoulders", "waist", "hips"].iter().enumerate() {
            if b.get(k).is_some() {
                d.genes.build.outline[i] = p.genes.build.outline[i];
            }
        }
    }
    if raw.get("face").is_some() {
        for (k, v) in p.face {
            if let Some(row) = d.face.iter_mut().find(|r| r.0 == k) {
                row.1 = v;
            } else {
                d.face.push((k, v));
            }
        }
    }
    assert_eq!(d.genes.seed, anchor.genes.seed);
    assert_eq!(d.genes.sex, anchor.genes.sex);
    assert_eq!(d.genes.age, anchor.genes.age);
    assert_eq!(d.genes.shape, anchor.genes.shape);
    Ok((d, proof(true, "anchored_profile_edit")))
}
fn face_measure(p: &Person, name: &str) -> f32 {
    trait_of(name)
        .unwrap()
        .measure(Model::shipped(), &p.genes.shape)
}
fn raw_points(p: &Person) -> Vec<[u32; 3]> {
    p.skins
        .iter()
        .flat_map(|(m, _, _)| m.places.iter().map(|v| v.to_array().map(f32::to_bits)))
        .collect()
}
fn face_drift(a: &Person, b: &Person) -> f32 {
    let mut max = 0.0f32;
    for ((x, _, _), (y, _, _)) in a.skins.iter().zip(&b.skins) {
        assert_eq!(x.places.len(), y.places.len());
        assert_eq!(x.indices, y.indices);
        for (i, j) in x.places.iter().zip(&y.places) {
            max = max.max(i.distance(*j));
        }
    }
    max
}
fn hair_dye(p: &Person) -> ([f32; 3], usize) {
    let mut sum = [0.0f32; 3];
    let mut n = 0;
    for (_, _, hs) in &p.skins {
        for h in hs {
            let v = h.colour.to_array();
            for i in 0..3 {
                sum[i] += v[i];
            }
            n += 1;
        }
    }
    assert!(n > 0);
    (sum.map(|x| x / n as f32), n)
}
fn metrics(p: &Person) -> Value {
    let b = p.body.as_ref().unwrap();
    let skin = &b.skin.0;
    let head_max = p
        .skins
        .iter()
        .flat_map(|(m, _, _)| m.places.iter().map(|q| q.y))
        .fold(f32::MIN, f32::max);
    let floor = skin.places.iter().map(|q| q.y).fold(f32::MAX, f32::min);
    let ms = Measures::drawn(&p.genes);
    let (hair, n) = hair_dye(p);
    json!({"seed":p.genes.seed,"sex":p.genes.sex,"height_requested_m":p.genes.build.height,"height_mesh_span_m":head_max-floor,"shoulder_model_m":ms.read(Of::Deltoids),"waist_model_m":ms.read(Of::Waist),"body_vertices":skin.places.len(),"body_shape_digest":hash(&serde_json::to_vec(&skin.places.iter().map(|q|q.to_array().map(f32::to_bits)).collect::<Vec<_>>()).unwrap()),"relative_fat_mass_model_not_measured":ms.fat(0.5-0.5*p.genes.sex),"body_triangles":skin.indices.len()/3,"face_positions_digest":hash(&serde_json::to_vec(&raw_points(p)).unwrap()),"face_colour_digest":hash(p.skins[0].1.colour.as_raw()),"body_colour_digest":hash(b.skin.2.colour.as_raw()),"hair_mean_linear_rgb":hair,"hair_strands":n,"nose_width_model_m":face_measure(p,"nose width"),"build_weight_deviations":p.genes.build.weight,"build_muscle_deviations":p.genes.build.muscle})
}
/// Host-facing revision fence: logical cancellation rejects publication, never claims
/// to interrupt the synchronous native People producer mid-call.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Ticket {
    revision: u64,
    profile: &'static str,
}
#[derive(Default)]
struct Preview {
    seq: u64,
    pending: Option<Ticket>,
    current: Option<(Ticket, String)>,
}
impl Preview {
    fn request(&mut self, profile: &'static str) -> Ticket {
        self.seq = self
            .seq
            .checked_add(1)
            .expect("bounded local revision counter");
        let t = Ticket {
            revision: self.seq,
            profile,
        };
        self.pending = Some(t);
        t
    }
    fn cancel(&mut self, t: Ticket) -> bool {
        if self.pending != Some(t) {
            return false;
        }
        self.pending = None;
        true
    }
    fn complete(&mut self, t: Ticket, profile: &str, receipt: &Value) -> bool {
        if self.pending != Some(t)
            || profile != t.profile
            || receipt
                .get("face_positions_digest")
                .and_then(Value::as_str)
                .is_none()
        {
            return false;
        }
        self.current = Some((t, hash(&serde_json::to_vec(receipt).unwrap())));
        self.pending = None;
        true
    }
}
fn revision_witness(a: &Value, b: &Value, c: &Value, e: &Value, alt: &Value) -> Value {
    let mut p = Preview::default();
    let feminine = "iris-feminine-adult-v1";
    let masculine = "iris-masculine-adult-v1";
    let t1 = p.request(feminine);
    assert!(p.complete(t1, feminine, a));
    let before = p.current.clone();
    let t2 = p.request(feminine);
    let t3 = p.request(feminine);
    assert!(!p.complete(t2, feminine, b));
    assert_eq!(p.current, before);
    assert!(p.complete(t3, feminine, c));
    let committed = p.current.clone();
    let t4 = p.request(feminine);
    assert!(p.cancel(t4));
    assert!(!p.complete(t4, feminine, e));
    assert_eq!(p.current, committed);
    let t5 = p.request(feminine);
    assert!(!p.complete(t5, masculine, alt));
    assert!(p.complete(t5, feminine, e));
    let last_feminine = p.current.clone().unwrap();
    // Alternate cannot silently replace the pending feminine profile; explicit new request.
    let t6 = p.request(masculine);
    assert!(p.complete(t6, masculine, alt));
    json!({"stale_rejected":true,"cancelled_rejected":true,"wrong_profile_rejected":true,"prior_visible_model_retained":true,"last_feminine_revision":last_feminine.0.revision,"alternate_revision":p.current.unwrap().0.revision,"cancellation":"logical publication fence; cannot interrupt native synchronous job"})
}
fn run(export: bool) -> Value {
    let anchor = profile("woman");
    let t = Instant::now();
    let baseline = anchor.person().unwrap();
    let ms_baseline = t.elapsed().as_millis();
    let (appearance, p1) = change(
        &anchor,
        &json!({"skin":0.65,"hair":{"brown":0.08,"red":0.7},"eyes":"blue"}),
    )
    .unwrap();
    let t = Instant::now();
    let rendered = appearance.person().unwrap();
    let ms_appearance = t.elapsed().as_millis();
    // The fitted genetic facial anchor is exactly the same for cosmetic field changes.
    assert_eq!(baseline.genes.shape, rendered.genes.shape);
    assert_eq!(baseline.genes.build, rendered.genes.build);
    assert_eq!(baseline.genes.hair.top, rendered.genes.hair.top);
    assert_eq!(baseline.genes.seed, rendered.genes.seed);
    let a = metrics(&baseline);
    let b = metrics(&rendered);
    assert_ne!(a["face_colour_digest"], b["face_colour_digest"]);
    assert_ne!(a["body_colour_digest"], b["body_colour_digest"]);
    assert_ne!(a["hair_mean_linear_rgb"], b["hair_mean_linear_rgb"]);
    let drift = face_drift(&baseline, &rendered);
    assert!(
        drift < 0.001,
        "cosmetic edit moved facial surface by {drift} m"
    );
    let (d, p2) = change(
        &appearance,
        &json!({"height":1.83,"build":{"weight":0.8,"muscle":1.2,"waist":0.5}}),
    )
    .unwrap();
    let t = Instant::now();
    let body = d.person().unwrap();
    let ms_body = t.elapsed().as_millis();
    let c = metrics(&body);
    assert_eq!(body.genes.seed, baseline.genes.seed);
    assert_eq!(body.genes.shape, baseline.genes.shape);
    assert_eq!(body.genes.melanin, rendered.genes.melanin);
    assert!(
        c["height_mesh_span_m"].as_f64().unwrap()
            > b["height_mesh_span_m"].as_f64().unwrap() + 0.05
    );
    assert_ne!(c["shoulder_model_m"], b["shoulder_model_m"]);
    assert_ne!(c["waist_model_m"], b["waist_model_m"]);
    assert_ne!(c["body_shape_digest"], b["body_shape_digest"]);
    let (f, p3) = change(&d, &json!({"face":{"nose width":0.8}})).unwrap();
    let t = Instant::now();
    let face = f.person().unwrap();
    let ms_face = t.elapsed().as_millis();
    let m = Model::shipped();
    let wish = Wish::of(m, "nose width", 0.65, 0.95).unwrap();
    let observed = face_measure(&face, "nose width");
    assert!((wish.least - 0.0002..=wish.most + 0.0002).contains(&observed));
    assert_eq!(face.genes.seed, baseline.genes.seed);
    let e = metrics(&face);
    // Explicit alternate appearance body, not an inconspicuous edit of the same identity.
    assert!(change(&f, &json!({"sex":"man"})).is_err());
    assert!(change(&f, &json!({"seed":77})).is_err());
    for patch in [
        json!({"height":3.0}),
        json!({"skin":-0.1}),
        json!({"build":{"fat_percent":20}}),
        json!({"face":{"not-a-trait":1}}),
        json!({"hair":{"brown":1.1}}),
    ] {
        assert!(change(&f, &patch).is_err());
    }
    let t = Instant::now();
    let alt = profile("man").person().unwrap();
    let ms_alt = t.elapsed().as_millis();
    assert_ne!(alt.genes.sex, baseline.genes.sex);
    assert_ne!(alt.genes.shape, baseline.genes.shape);
    let altm = metrics(&alt);
    let revisions = revision_witness(&a, &b, &c, &e, &altm);
    // Optional diagnostic native artifact. Same generated Person used above, never a fake mesh.
    let artifacts = if export {
        std::fs::create_dir_all("receipts").unwrap();
        let output = |name: &str, d: &Design, p: &Person| {
            let plays = d.plays(p);
            let borrowed = plays
                .iter()
                .map(|(n, p)| (n.as_str(), p.clone()))
                .collect::<Vec<_>>();
            let bytes = this_3d_people::glb::write_as(p, &borrowed, d.form).unwrap();
            std::fs::write(format!("receipts/{name}.glb"), &bytes).unwrap();
            json!({"file":format!("{name}.glb"),"sha256":hash(&bytes),"bytes":bytes.len()})
        };
        json!([
            output("baseline", &anchor, &baseline),
            output("edited", &f, &face),
            output("alternate", &profile("man"), &alt)
        ])
    } else {
        json!([])
    };
    json!({"profile":"iris-feminine-adult-v1","identity_scope":"new diagnostic native profile seeded 31, not the exact archived Iris artifact","alternate_profile":"iris-masculine-adult-v1","baseline":a,"cosmetic":b,"body_edit":c,"face_edit":e,"alternate":altm,"cosmetic_surface_max_drift_m":drift,"native_trait_interval_m":[wish.least,wish.most],"native_trait_measured_m":observed,"proofs":[p1,p2,p3,proof(false,"identity_profile_edit")],"negative_controls":7,"native_cpu_ms":{"baseline":ms_baseline,"cosmetic":ms_appearance,"body":ms_body,"face":ms_face,"alternate":ms_alt},"native_artifacts":artifacts,"revision_fence":revisions,"quality":"512px diagnostic generation, native meshes/maps and hair only; no GPU or real-time claim"})
}
fn main() {
    println!("{}", run(std::env::args().skip(1).any(|s| s == "--export")));
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_anchored_controls() {
        let r = run(false);
        assert_eq!(r["negative_controls"], 7);
    }
}
