use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
mod catalogue;
use this_3d_mesh_edit::{
    Limits, measure,
    poly::{Maillage, tri},
    stack,
};
use this_inert_generator::descent::{self, Below, Limits as DL, Question, Scales};
use this_inert_generator::resolve::{self, Query, Rule, Theory};
type R<T> = Result<T, String>;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct ObjectRef {
    project: String,
    scene: String,
    object: String,
    title: String,
    source_digest: String,
    facets: BTreeSet<String>,
    radius_mm: u32,
}
impl ObjectRef {
    fn id(&self) -> String {
        format!("{}/{}/{}", self.project, self.scene, self.object)
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Selector {
    project: String,
    scene: Option<String>,
    object: Option<String>,
    title: Option<String>,
    facets: BTreeSet<String>,
}
fn select<'a>(objects: &'a [ObjectRef], s: &Selector) -> R<&'a ObjectRef> {
    let mut ids = BTreeSet::new();
    for o in objects {
        if !ids.insert(o.id()) {
            return Err("duplicate identity".into());
        }
    }
    let mut a = objects.iter().filter(|o| {
        o.project == s.project
            && s.scene.as_ref().is_none_or(|x| x == &o.scene)
            && s.object.as_ref().is_none_or(|x| x == &o.object)
            && s.title
                .as_ref()
                .is_none_or(|x| x.to_lowercase() == o.title.to_lowercase())
            && s.facets.iter().all(|wanted| {
                o.facets.iter().any(|f| {
                    f == wanted
                        || f.strip_prefix(wanted)
                            .is_some_and(|rest| rest.starts_with('/'))
                })
            })
    });
    let Some(first) = a.next() else {
        return Err("not_found".into());
    };
    if a.next().is_some() {
        return Err("ambiguous".into());
    }
    Ok(first)
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Candidate {
    segments: u32,
    rings: u32,
    triangles: usize,
    vertices: usize,
    error_ppm: u64,
    area_error_ppm: u64,
    radial_error_nm: u64,
    mesh_sha: String,
    ops: Vec<Value>,
}
fn digest(b: &[u8]) -> String {
    Sha256::digest(b)
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}
fn views(o: &ObjectRef) -> R<Vec<Candidate>> {
    if o.radius_mm == 0 || o.radius_mm > 100000 || !o.facets.contains("geometry/sphere") {
        return Err("shape contract".into());
    }
    let radius = o.radius_mm as f64 / 1000.;
    let lim = Limits {
        max_vertices: 10000,
        max_faces: 20000,
    };
    let mut out = Vec::new();
    for segments in [8, 16, 32, 64, 128] {
        let rings = segments / 2;
        let ops = vec![json!({"op":"sphere","radius":radius,"segments":segments,"rings":rings})];
        let result =
            stack::apply_stack(Maillage::default(), &ops, lim, false).map_err(|e| e.to_string())?;
        let mesh = tri::to_mesh(&result.mesh);
        let m = measure::measure(&mesh, lim).map_err(|e| e.to_string())?;
        if m.boundary_edges != 0 || m.components != 1 {
            return Err("non closed".into());
        }
        let exact = 4. * std::f64::consts::PI * radius.powi(3) / 3.;
        let actual = m.signed_volume_m3.ok_or("no volume")?;
        let area = 4. * std::f64::consts::PI * radius * radius;
        let error_ppm = ((1. - actual.abs() / exact).abs() * 1e6).ceil() as u64;
        let area_error_ppm = ((1. - m.surface_m2 / area).abs() * 1e6).ceil() as u64;
        let radial_error_nm = (mesh
            .positions
            .iter()
            .map(|p| ((p.iter().map(|v| v * v).sum::<f64>()).sqrt() - radius).abs())
            .fold(0., f64::max)
            * 1e9)
            .ceil() as u64;
        let mut raw = Vec::new();
        for p in &mesh.positions {
            for x in p {
                raw.extend(x.to_le_bytes())
            }
        }
        for f in &mesh.faces {
            for i in f.vertices {
                raw.extend(i.to_le_bytes())
            }
        }
        out.push(Candidate {
            segments,
            rings,
            triangles: m.triangles,
            vertices: m.used_vertices,
            error_ppm,
            area_error_ppm,
            radial_error_nm,
            mesh_sha: digest(&raw),
            ops,
        });
    }
    Ok(out)
}
struct Host {
    question: Question,
    chosen: Option<usize>,
}
impl Scales for Host {
    type Part = ();
    fn question(&mut self, _: &()) -> Question {
        self.question.clone()
    }
    fn settle(&mut self, _: &(), taken: &[u32]) -> Vec<Below<()>> {
        self.chosen = if taken.len() == 1 {
            Some(taken[0] as usize)
        } else {
            None
        };
        vec![]
    }
    fn unsettle(&mut self, _: &(), _: &[u32]) {
        self.chosen = None
    }
}
fn qualify(c: &[Candidate], error_ppm: u64, max_triangles: usize) -> R<Value> {
    let eligible: Vec<_> = c
        .iter()
        .enumerate()
        .filter(|(_, r)| r.error_ppm <= error_ppm && r.triangles <= max_triangles)
        .map(|(i, _)| i)
        .collect();
    let mut t = Theory::new();
    let target = t.claim("qualified")?;
    let mut labels = Vec::new();
    for (i, _) in c.iter().enumerate() {
        let l = t.claim(&format!("eligible_{i}"))?;
        t.known(if eligible.contains(&i) { l } else { !l })?;
        t.implies(l, target)?;
        labels.push(l)
    }
    // Completeness of finite candidate bank: if no eligible variant, qualification cannot hold.
    if eligible.is_empty() {
        for l in &labels {
            t.implies(target, *l)?;
        }
    } else {
        t.rule(Rule::when([target]).then_any(labels.iter().copied()))?;
    }
    let answer = t.resolve(
        &Query {
            why: vec![target],
            ..Query::default()
        },
        resolve::Limits::DEFAULT,
    );
    let sem = answer.json(&t);
    if !answer.known_holds() || !answer.matches_theory(&t) {
        return Err("proof mismatch".into());
    }
    let w = &sem["why"][0];
    if eligible.is_empty() {
        assert_eq!(w["verdict"], "ruled_out");
        assert_eq!(w["proved"], true);
        return Ok(json!({"state":"refused","reason":"no_eligible_level","proof":sem}));
    }
    assert_eq!(w["verdict"], "follows");
    assert_eq!(w["proved"], true);
    // Resolve smallest eligible representation by bounded native fractal descent.
    let ids: Vec<_> = (0..eligible.len() as u32).collect();
    let worth: Vec<_> = eligible
        .iter()
        .map(|&i| 100000 - c[i].triangles as i64)
        .collect();
    let mut host = Host {
        question: Question {
            worth: worth.clone(),
            apart: ids
                .iter()
                .flat_map(|&a| ids.iter().filter(move |&&b| b > a).map(move |&b| [a, b]))
                .collect(),
            needs: vec![],
            one_of: vec![ids],
        },
        chosen: None,
    };
    let out = descent::descend(
        &mut host,
        vec![Below {
            part: (),
            left: 1,
            because: vec![],
        }],
        DL {
            steps: 100000,
            parts: 8,
            enough: 1,
            ..Default::default()
        },
    )
    .map_err(|e| format!("{e:?}"))?;
    let i = host.chosen.ok_or("choice absent")?;
    let scale = out.scales.first().ok_or("scale absent")?;
    if scale.proved != 1
        || scale.worth != scale.most
        || scale.worth != worth[i]
        || Some(&scale.worth) != worth.iter().max()
    {
        return Err("unproved choice".into());
    }
    let id = eligible[i];
    let independent = eligible.iter().min_by_key(|&&j| c[j].triangles).unwrap();
    assert_eq!(id, *independent);
    Ok(
        json!({"state":"qualified","selected":id,"representation":c[id],"proof":sem,"descent":{"steps":out.steps,"proved":scale.proved,"worth":scale.worth,"most":scale.most,"eligible":eligible}}),
    )
}
#[derive(Deserialize)]
struct Request {
    objects: Vec<ObjectRef>,
    selector: Selector,
    error_ppm: u64,
    max_triangles: usize,
}
fn run(r: Request, cache: &mut BTreeMap<String, Vec<Candidate>>) -> R<Value> {
    let object = select(&r.objects, &r.selector)?;
    let key = serde_json::to_string(object).map_err(|e| e.to_string())?;
    let hit = cache.contains_key(&key);
    if !hit {
        cache.insert(key.clone(), views(object)?);
    }
    let c = cache.get(&key).ok_or("cache")?;
    let qual = qualify(c, r.error_ppm, r.max_triangles)?;
    Ok(
        json!({"identity":object.id(),"source_digest":object.source_digest,"facets":object.facets,"candidates":c,"result":qual,"cache_hit":hit,"generated_levels":if hit{0}else{c.len()}}),
    )
}
fn main() -> R<()> {
    println!(
        "{}",
        serde_json::to_string(&catalogue::demonstrate()?).map_err(|e| e.to_string())?
    );
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn object(scene: &str) -> ObjectRef {
        ObjectRef {
            project: "demo".into(),
            scene: scene.into(),
            object: "sphere-01".into(),
            title: "Marker".into(),
            source_digest: scene.into(),
            facets: ["geometry/sphere", "purpose/marker"]
                .into_iter()
                .map(str::to_owned)
                .collect(),
            radius_mm: 310,
        }
    }
    fn selector() -> Selector {
        Selector {
            project: "demo".into(),
            scene: None,
            object: None,
            title: Some("Marker".into()),
            facets: ["geometry/sphere", "purpose/marker"]
                .into_iter()
                .map(str::to_owned)
                .collect(),
        }
    }
    #[test]
    fn facets_do_not_conflate_identical_labels() {
        let a = [object("north"), object("south")];
        let mut s = selector();
        assert_eq!(select(&a, &s).unwrap_err(), "ambiguous");
        s.scene = Some("north".into());
        s.facets = ["geometry".to_owned()].into_iter().collect();
        assert_eq!(select(&a, &s).unwrap().id(), "demo/north/sphere-01");
        s.project = "unknown".into();
        assert_eq!(select(&a, &s).unwrap_err(), "not_found")
    }
    #[test]
    fn native_levels_and_caps() {
        let o = object("north");
        let v = views(&o).unwrap();
        assert_eq!(v.len(), 5);
        assert!(
            v.windows(2)
                .all(|p| p[1].error_ppm < p[0].error_ppm && p[1].triangles > p[0].triangles)
        );
        for (e, t, i) in [(100000, 1000, 1), (20000, 2000, 2), (5000, 5000, 3)] {
            let r = qualify(&v, e, t).unwrap();
            assert_eq!(r["selected"], i)
        }
        assert_eq!(qualify(&v, 100, 500).unwrap()["state"], "refused")
    }
    #[test]
    fn stale_source_cannot_reuse_measurements() {
        let mut o = object("north");
        let mut s = selector();
        s.scene = Some("north".into());
        let mut c = BTreeMap::new();
        let request = |o: ObjectRef, s: Selector| Request {
            objects: vec![o],
            selector: s,
            error_ppm: 20000,
            max_triangles: 2000,
        };
        let a = run(request(o.clone(), s.clone()), &mut c).unwrap();
        let b = run(request(o.clone(), s.clone()), &mut c).unwrap();
        assert_eq!(b["generated_levels"], 0);
        o.radius_mm = 340;
        o.source_digest = "revision".into();
        let d = run(request(o, s), &mut c).unwrap();
        assert_eq!(d["generated_levels"], 5);
        assert_eq!(a["identity"], d["identity"]);
        assert_ne!(
            a["result"]["representation"]["mesh_sha"],
            d["result"]["representation"]["mesh_sha"]
        );
    }
}
