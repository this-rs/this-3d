//! Synthetic native Obrain witness. An isolated store hosts existing collection,
//! version and receipt records; no production catalogue or scene mutation.
use super::*;
use obrain_common::types::{NodeId, Value as ObValue};
use obrain_engine::ObrainDB;
use std::path::PathBuf;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn text(v: &ObValue) -> R<String> {
    match v {
        ObValue::String(s) => Ok(s.to_string()),
        _ => Err("expected string".into()),
    }
}
fn row_id(v: &ObValue) -> R<NodeId> {
    match v {
        ObValue::Int64(i) => Ok(NodeId(u64::try_from(*i).map_err(err)?)),
        _ => Err("expected id".into()),
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
struct Link {
    kind: String,
    to: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Record {
    key: String,
    role: String,
    links: Vec<Link>,
    data: Value,
}
fn link(k: &str, to: &str) -> Link {
    Link {
        kind: k.into(),
        to: to.into(),
    }
}
fn rec(k: &str, role: &str, data: Value, links: Vec<Link>) -> Record {
    Record {
        key: k.into(),
        role: role.into(),
        links,
        data,
    }
}
type Snapshot = BTreeMap<String, Record>;
struct Store {
    path: PathBuf,
    db: ObrainDB,
}
impl Store {
    fn new(path: PathBuf) -> R<Self> {
        let db = ObrainDB::open_substrate(&path).map_err(err)?;
        Ok(Self { path, db })
    }
    fn snapshot(&self) -> R<(Snapshot, BTreeMap<String, NodeId>)> {
        let mut records = Snapshot::new();
        let mut ids = BTreeMap::new();
        for r in self
            .db
            .execute("MATCH (n:Catalogue) RETURN id(n),n.key,n.payload,n.digest")
            .map_err(err)?
            .rows
        {
            let id = row_id(&r[0])?;
            let k = text(&r[1])?;
            let payload = text(&r[2])?;
            let checksum = text(&r[3])?;
            let record: Record = serde_json::from_str(&payload).map_err(err)?;
            if record.key != k
                || serde_json::to_string(&record).map_err(err)? != payload
                || digest(payload.as_bytes()) != checksum
                || ids.insert(k.clone(), id).is_some()
                || records.insert(k, record).is_some()
            {
                return Err("duplicate or changed record".into());
            }
        }
        let mut actual = vec![];
        for r in self
            .db
            .execute("MATCH (a:Catalogue)-[r]->(b:Catalogue) RETURN a.key,type(r),b.key")
            .map_err(err)?
            .rows
        {
            actual.push((text(&r[0])?, text(&r[1])?, text(&r[2])?))
        }
        let mut expected = vec![];
        for (k, r) in &records {
            for l in &r.links {
                if !records.contains_key(&l.to) {
                    return Err("missing target".into());
                }
                expected.push((k.clone(), l.kind.clone(), l.to.clone()))
            }
        }
        actual.sort();
        expected.sort();
        if actual != expected {
            return Err("graph edges differ".into());
        }
        Ok((records, ids))
    }
    fn append(&self, r: Record) -> R<()> {
        let (records, ids) = self.snapshot()?;
        if records.contains_key(&r.key) {
            return Err("immutable version".into());
        }
        if !["Collection", "SkillVersion", "EvidenceReceipt"].contains(&r.role.as_str())
            || r.links.iter().any(|l| {
                !ids.contains_key(&l.to)
                    || ![
                        "IN_COLLECTION",
                        "REQUIRES_A",
                        "QUALIFIES",
                        "REFUSED",
                        "SUPERSEDES",
                        "INVALIDATES",
                    ]
                    .contains(&l.kind.as_str())
            })
        {
            return Err("invalid role/link".into());
        }
        let raw = serde_json::to_string(&r).map_err(err)?;
        let id = self.db.create_node_with_props(
            &["Catalogue", r.role.as_str()],
            [
                ("key", ObValue::from(r.key)),
                ("payload", ObValue::from(raw.clone())),
                ("digest", ObValue::from(digest(raw.as_bytes()))),
            ],
        );
        for l in &r.links {
            self.db.create_edge(id, ids[&l.to], &l.kind);
        }
        Ok(())
    }
    fn reopen(self) -> R<(Self, Snapshot)> {
        let before = self.snapshot()?.0;
        self.db.flush_wal().map_err(err)?;
        let path = self.path.clone();
        drop(self);
        let next = Self::new(path)?;
        let after = next.snapshot()?.0;
        if before != after {
            return Err("WAL reopen changed snapshot".into());
        }
        Ok((next, after))
    }
}
fn object(project: &str, scene: &str, radius_mm: u32) -> ObjectRef {
    let mut o = ObjectRef {
        project: project.into(),
        scene: scene.into(),
        object: "sphere-01".into(),
        title: "Marker".into(),
        source_digest: String::new(),
        facets: [
            "geometry/sphere".to_owned(),
            "purpose/marker".into(),
            "physics/volume".into(),
            format!("scene/{scene}"),
        ]
        .into_iter()
        .collect(),
        radius_mm,
    };
    o.source_digest = object_digest(&o);
    o
}
fn object_digest(o: &ObjectRef) -> String {
    let mut o = o.clone();
    o.source_digest.clear();
    digest(serde_json::to_string(&o).unwrap().as_bytes())
}
fn put_object(s: &Store, o: &ObjectRef, version: u32, old: Option<&str>) -> R<String> {
    let key = format!("object/{}@{version}", o.id());
    let mut ls = o
        .facets
        .iter()
        .map(|f| link("IN_COLLECTION", f))
        .collect::<Vec<_>>();
    if let Some(old) = old {
        ls.push(link("SUPERSEDES", old))
    }
    s.append(rec(
        &key,
        "SkillVersion",
        json!({"kind":"object_ref","object":o,"version":version,"authority":false}),
        ls,
    ))?;
    Ok(key)
}
#[derive(Debug)]
struct View {
    objects: Vec<ObjectRef>,
    invalid: BTreeSet<String>,
    superseded: BTreeSet<String>,
}
fn view(s: &Snapshot) -> R<View> {
    let superseded = s
        .values()
        .flat_map(|r| r.links.iter())
        .filter(|l| l.kind == "SUPERSEDES")
        .map(|l| l.to.clone())
        .collect::<BTreeSet<_>>();
    let mut invalid = s
        .values()
        .flat_map(|r| r.links.iter())
        .filter(|l| l.kind == "INVALIDATES")
        .map(|l| l.to.clone())
        .collect::<BTreeSet<_>>();
    loop {
        let more = s
            .values()
            .filter(|r| {
                !invalid.contains(&r.key)
                    && r.links
                        .iter()
                        .any(|l| l.kind == "REQUIRES_A" && invalid.contains(&l.to))
            })
            .map(|r| r.key.clone())
            .collect::<Vec<_>>();
        if more.is_empty() {
            break;
        }
        invalid.extend(more)
    }
    let objects = s
        .values()
        .filter(|r| {
            r.data["kind"] == "object_ref"
                && !superseded.contains(&r.key)
                && !invalid.contains(&r.key)
        })
        .map(|r| -> R<ObjectRef> {
            let o: ObjectRef = serde_json::from_value(r.data["object"].clone()).map_err(err)?;
            let facets = r
                .links
                .iter()
                .filter(|l| l.kind == "IN_COLLECTION")
                .map(|l| l.to.clone())
                .collect::<BTreeSet<_>>();
            if facets != o.facets || object_digest(&o) != o.source_digest {
                return Err("object evidence mismatch".into());
            }
            Ok(o)
        })
        .collect::<R<Vec<_>>>()?;
    Ok(View {
        objects,
        invalid,
        superseded,
    })
}
fn requests(objects: &[ObjectRef], s: Selector, error_ppm: u64, max_triangles: usize) -> Request {
    Request {
        objects: objects.to_vec(),
        selector: s,
        error_ppm,
        max_triangles,
    }
}
fn canonical_selector() -> Selector {
    Selector {
        project: "demo".into(),
        scene: Some("north".into()),
        object: Some("sphere-01".into()),
        title: Some("Marker".into()),
        facets: ["geometry", "purpose/marker", "physics/volume"]
            .into_iter()
            .map(str::to_owned)
            .collect(),
    }
}
fn qualify_state(r: &Value) -> R<()> {
    if r["result"]["state"] != "qualified"
        || r["result"]["proof"]["why"][0]["proved"] != true
        || r["result"]["descent"]["proved"] != 1
    {
        return Err("native qualification absent".into());
    }
    Ok(())
}
pub(super) fn demonstrate() -> R<Value> {
    let dir = tempfile::tempdir().map_err(err)?;
    let mut s = Store::new(dir.path().join("facets"))?;
    let categories = [
        "geometry",
        "geometry/sphere",
        "purpose",
        "purpose/marker",
        "physics",
        "physics/volume",
        "scene",
        "scene/north",
        "scene/south",
    ];
    for c in categories {
        let links = c
            .split_once('/')
            .map(|(p, _)| vec![link("IN_COLLECTION", p)])
            .unwrap_or_default();
        s.append(rec(
            c,
            "Collection",
            json!({"schema":"faceted-reference/1","path":c}),
            links,
        ))?
    }
    let lens = "sphere-detail@1";
    s.append(rec(lens,"SkillVersion",json!({"kind":"lens","contract":"native mesh-edit closed volume detail criteria v1","producer":"this-3d/mesh-edit","authority":false}),vec![link("IN_COLLECTION","geometry/sphere"),link("IN_COLLECTION","physics/volume")]))?;
    let root = object("demo", "north", 310);
    let first = put_object(&s, &root, 1, None)?;
    put_object(&s, &object("demo", "south", 290), 1, None)?;
    put_object(&s, &object("other", "north", 340), 1, None)?;
    let (next, snap) = s.reopen()?;
    s = next;
    let initial = view(&snap)?;
    assert_eq!(initial.objects.len(), 3);
    let base = canonical_selector();
    let mut any = base.clone();
    any.scene = None;
    any.object = None;
    assert_eq!(select(&initial.objects, &any).unwrap_err(), "ambiguous");
    let mut absent = base.clone();
    absent.project = "absent".into();
    assert_eq!(select(&initial.objects, &absent).unwrap_err(), "not_found");
    let mut nofacet = base.clone();
    nofacet.facets.insert("geometry/unknown".into());
    assert_eq!(select(&initial.objects, &nofacet).unwrap_err(), "not_found");
    let mut cache = BTreeMap::new();
    let mut receipts = Vec::new();
    let mut previous: Option<String> = None;
    for (i, (error, budget)) in [(100000, 1000), (20000, 2000), (5000, 5000)]
        .into_iter()
        .enumerate()
    {
        let r = run(
            requests(&initial.objects, base.clone(), error, budget),
            &mut cache,
        )?;
        qualify_state(&r)?;
        assert_eq!(r["identity"], root.id());
        assert_eq!(r["source_digest"], root.source_digest);
        let key = format!("zoom/{}", i + 1);
        let mut links = vec![link("REQUIRES_A", &first), link("REQUIRES_A", lens)];
        if let Some(ref p) = previous {
            links.push(link("SUPERSEDES", p))
        }
        s.append(rec(&key,"SkillVersion",json!({"kind":"representation","identity":root.id(),"source_digest":root.source_digest,"selector":base,"threshold":error,"budget":budget,"selected":r["result"]["representation"]}),links))?;
        s.append(rec(
            &format!("receipt/{}", i + 1),
            "EvidenceReceipt",
            r["result"].clone(),
            vec![link("QUALIFIES", &key)],
        ))?;
        previous = Some(key);
        receipts.push(r);
    }
    assert_eq!(receipts[0]["generated_levels"], 5);
    assert_eq!(receipts[1]["generated_levels"], 0);
    assert_eq!(receipts[2]["generated_levels"], 0);
    assert_eq!(receipts[0]["result"]["representation"]["triangles"], 224);
    assert_eq!(receipts[1]["result"]["representation"]["triangles"], 960);
    assert_eq!(receipts[2]["result"]["representation"]["triangles"], 3968);
    let refused = run(
        requests(&initial.objects, base.clone(), 100, 500),
        &mut cache,
    )?;
    assert_eq!(refused["result"]["state"], "refused");
    assert_eq!(refused["generated_levels"], 0);
    assert_eq!(refused["result"]["proof"]["why"][0]["verdict"], "ruled_out");
    s.append(rec(
        "refused/4",
        "EvidenceReceipt",
        refused["result"].clone(),
        vec![link("REFUSED", "zoom/3")],
    ))?;
    let bank = format!("bank/{}", root.source_digest);
    s.append(rec(&bank,"EvidenceReceipt",json!({"kind":"candidate_bank","candidates":receipts[0]["candidates"],"source_digest":root.source_digest}),vec![link("REQUIRES_A",&first),link("REQUIRES_A",lens)]))?;
    let (next, history) = s.reopen()?;
    s = next;
    // Explicit source correction: same stable reference, new verified immutable source definition.
    let new = object("demo", "north", 340);
    let second = put_object(&s, &new, 2, Some(&first))?;
    s.append(rec(
        "counterexample/source",
        "EvidenceReceipt",
        json!({"kind":"source_revision","old_radius_mm":310,"new_radius_mm":340}),
        vec![link("INVALIDATES", &first)],
    ))?;
    let (next, revised_snap) = s.reopen()?;
    s = next;
    let revised = view(&revised_snap)?;
    let expected = [
        first.clone(),
        bank,
        "zoom/1".into(),
        "zoom/2".into(),
        "zoom/3".into(),
    ]
    .into_iter()
    .collect::<BTreeSet<_>>();
    assert_eq!(revised.invalid, expected);
    assert_eq!(select(&revised.objects, &base)?.id(), root.id());
    assert_eq!(
        select(&revised.objects, &base)?.source_digest,
        new.source_digest
    );
    let r = run(
        requests(&revised.objects, base.clone(), 20000, 2000),
        &mut cache,
    )?;
    qualify_state(&r)?;
    assert_eq!(r["generated_levels"], 5);
    assert_ne!(
        r["result"]["representation"]["mesh_sha"],
        receipts[1]["result"]["representation"]["mesh_sha"]
    );
    s.append(rec("zoom/revised","SkillVersion",json!({"kind":"representation","identity":new.id(),"source_digest":new.source_digest,"selector":base,"threshold":20000,"budget":2000,"selected":r["result"]["representation"]}),vec![link("REQUIRES_A",&second),link("REQUIRES_A",lens),link("SUPERSEDES","zoom/3")]))?;
    s.append(rec(
        "receipt/revised",
        "EvidenceReceipt",
        r["result"].clone(),
        vec![link("QUALIFIES", "zoom/revised")],
    ))?;
    let (_, final_snap) = s.reopen()?;
    let latest = view(&final_snap)?;
    for (k, v) in history {
        assert_eq!(final_snap[&k], v)
    }
    let mut fresh = BTreeMap::new();
    let replay = run(
        requests(&latest.objects, base.clone(), 20000, 2000),
        &mut fresh,
    )?;
    assert_eq!(replay, r);
    let facets = categories
        .into_iter()
        .map(|f| {
            let count = latest
                .objects
                .iter()
                .filter(|o| {
                    o.project == "demo"
                        && o.facets.iter().any(|p| {
                            p == f || p.strip_prefix(f).is_some_and(|x| x.starts_with('/'))
                        })
                })
                .count();
            (f, count)
        })
        .collect::<BTreeMap<_, _>>();
    assert_eq!(facets["geometry"], 2);
    assert_eq!(facets["scene/north"], 1);
    let versions=final_snap.values().filter(|v|v.data["kind"]=="representation").map(|v|{let key=&v.key;let evidence=final_snap.values().filter(|r|r.links.iter().any(|l|l.kind=="QUALIFIES"&&l.to==*key)).map(|r|r.key.clone()).collect::<Vec<_>>();assert_eq!(evidence.len(),1);json!({"key":key,"current":!latest.superseded.contains(key)&&!latest.invalid.contains(key),"invalid":latest.invalid.contains(key),"evidence":evidence})}).collect::<Vec<_>>();
    assert_eq!(versions.iter().filter(|x| x["current"] == true).count(), 1);
    assert_eq!(versions.iter().filter(|x| x["invalid"] == true).count(), 3);
    let edge_count: usize = final_snap.values().map(|r| r.links.len()).sum();
    assert_eq!(final_snap.len(), 25);
    assert_eq!(edge_count, 43);
    Ok(
        json!({"scope":"public synthetic catalogue witness","nodes":final_snap.len(),"edges":edge_count,"facets":facets,"versions":versions,"initial":receipts.iter().map(|r|json!({"identity":r["identity"],"source_digest":r["source_digest"],"representation":r["result"]["representation"],"descent":r["result"]["descent"]})).collect::<Vec<_>>(),"refused":refused["result"],"revised":r,"invalidated":latest.invalid,"measured_levels":5,"avoided_levels":15,"reopened_exact":true,"history_preserved":true}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_missing_duplicate_and_corrupted_graph() {
        let temp = tempfile::tempdir().unwrap();
        let s = Store::new(temp.path().join("negative")).unwrap();
        let c = rec(
            "collection",
            "Collection",
            json!({"synthetic":true}),
            vec![],
        );
        s.append(c.clone()).unwrap();
        assert!(s.append(c).is_err());
        assert!(
            s.append(rec(
                "bad",
                "SkillVersion",
                json!({}),
                vec![link("REQUIRES_A", "absent")]
            ))
            .is_err()
        );
        s.db.create_node_with_props(
            &["Catalogue", "Collection"],
            [
                ("key", ObValue::from("corrupt".to_owned())),
                ("payload", ObValue::from("{}".to_owned())),
                ("digest", ObValue::from("invalid".to_owned())),
            ],
        );
        assert!(s.snapshot().is_err());
    }
    #[test]
    fn native_faceted_catalogue() {
        let r = demonstrate().unwrap();
        println!("FACET_WITNESS_TEST={}", serde_json::to_string(&r).unwrap())
    }
}
