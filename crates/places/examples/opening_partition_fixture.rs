//! Emit bounded native query fixtures from a real certified door partition.
//! Run each JSON through this-3d-native-world; --verify checks its actual traces.
//! One latch cell and one handle only. These are geometric queries, not a
//! dynamic collider, complete-door motion, actuator, or character traversal.
use glam::{DQuat, DVec3};
use serde_json::{Value, json};
use std::{f64::consts::FRAC_PI_2, path::Path};
use this_3d_places::{
    opening::{
        Brief, TimberStyle, generate,
        partition::{Owner, owners},
    },
    parcel_plan::ParcelInteriorPlan,
};

fn document(nodes: Vec<Value>, bodies: Vec<Value>) -> Value {
    json!({"format":"this-3d.native-conformance/1","ticks":1,
        "world":{"format":"this.world/1","scene":{"version":"2","nodes":nodes},
                 "simulation":{"gravity":[0.,0.,0.],"bodies":bodies}}})
}
fn place(o: &Owner, angle: f64, point: DVec3) -> Result<DVec3, String> {
    let (p, q) = o.pose(angle)?;
    Ok(DVec3::from_array(p) + DQuat::from_array(q) * point)
}
fn save(dir: &Path, name: &str, v: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(name), bytes).map_err(|e| e.to_string())
}
fn make(dir: &Path) -> Result<(), String> {
    let f: Value = serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json"))
        .map_err(|e| e.to_string())?;
    let raw = f["parcels"]
        .as_array()
        .ok_or("missing parcels")?
        .iter()
        .find(|r| r["parcel_id"] == "nadir/1/front/15/16383/16384/13721/waterfront/1/2/2")
        .ok_or("missing source Atelier bay")?;
    let plan = ParcelInteriorPlan::read(raw)?;
    let admitted = generate(Brief::from_frontage(
        raw,
        &plan,
        0,
        "section-1-bay-1",
        TimberStyle::Divided,
    )?)
    .map_err(|e| format!("{e:?}"))?;
    let owners = owners(&admitted)?;
    let left = &owners[1];
    let latch = left
        .partitions()
        .iter()
        .find(|p| p.source_part_id().ends_with("/stile-latch"))
        .ok_or("missing native latch stile")?;
    let (cell_id, cell) = latch
        .cells()
        .iter()
        .enumerate()
        .max_by(|(_, a), (_, b)| a.volume_m3().total_cmp(&b.volume_m3()))
        .ok_or("empty latch partition")?;
    let local_center = cell
        .vertices()
        .iter()
        .map(|p| DVec3::from_array(p.map(f64::from)))
        .sum::<DVec3>()
        / cell.vertices().len() as f64;
    let blocker = place(left, FRAC_PI_2 * 0.5, local_center)?.to_array();
    let mut latch_doc = document(
        vec![json!({"id":"actual-blocker","position":blocker})],
        vec![
            json!({"id":"actual-blocker","mode":"fixed","shape":{"kind":"box","halfExtents":[0.009,0.009,0.009]}}),
        ],
    );
    let hull = json!({"kind":"convexHull","points":cell.vertices()});
    let pose_queries = [
        ("closed", 0.),
        ("intermediate", FRAC_PI_2 * 0.5),
        ("open", FRAC_PI_2),
    ]
    .into_iter()
    .map(|(id, alpha)| {
        let (p, q) = left.pose(alpha).unwrap();
        json!({"id":id,"tick":0,"center":p,"rotation":q,"shape":hull,"targets":["bodies"]})
    })
    .collect::<Vec<_>>();
    latch_doc["overlaps"] = json!(pose_queries);
    let (p, q) = left.pose(0.)?;
    latch_doc["sweeps"] = json!([{"id":"turn-into-blocker","tick":0,"center":p,"rotation":q,
        "shape":hull,"turn":[0.,-FRAC_PI_2,0.],"targets":["bodies"]}]);
    save(dir, "latch.json", &latch_doc)?;
    let handle = left
        .partitions()
        .iter()
        .find(|p| p.source_part_id().ends_with("/pull-in"))
        .ok_or("missing native pull handle")?;
    if handle.cells().len() > 256 {
        return Err("one handle exceeds bounded native snapshot bodies".into());
    }
    let part = left
        .parts()
        .iter()
        .zip(left.part_ids())
        .find(|(_, id)| id.as_str() == handle.source_part_id())
        .ok_or("lost handle source")?
        .0;
    if part.mesh.count() != 96 {
        return Err("unexpected native handle rings".into());
    }
    let vertices = (0..part.mesh.count())
        .map(|i| part.mesh.place(i).as_dvec3())
        .collect::<Vec<_>>();
    let void = [0, 2, 3, 5]
        .iter()
        .flat_map(|&r| vertices[r * 16..r * 16 + 16].iter().copied())
        .sum::<DVec3>()
        / 64.;
    let contact_cell = handle
        .cells()
        .iter()
        .max_by(|a, b| a.volume_m3().total_cmp(&b.volume_m3()))
        .ok_or("empty handle partition")?;
    let contact = contact_cell
        .vertices()
        .iter()
        .map(|p| DVec3::from_array(p.map(f64::from)))
        .sum::<DVec3>()
        / contact_cell.vertices().len() as f64;
    for (degrees, alpha) in [(0, 0.), (45, FRAC_PI_2 * 0.5), (90, FRAC_PI_2)] {
        let (p, q) = left.pose(alpha)?;
        let mut nodes = vec![];
        let mut bodies = vec![];
        for (i, c) in handle.cells().iter().enumerate() {
            let id = format!("pull-cell-{i}");
            nodes.push(json!({"id":id,"position":p,"quaternion":q}));
            bodies.push(
                json!({"id":id,"mode":"fixed","shape":{"kind":"convexHull","points":c.vertices()}}),
            );
        }
        let mut doc = document(nodes, bodies);
        doc["overlapSpheres"] = json!([
            {"id":"void","tick":0,"center":place(left,alpha,void)?.to_array(),"radius":0.0015,"targets":["bodies"]},
            {"id":"contact","tick":0,"center":place(left,alpha,contact)?.to_array(),"radius":0.0015,"targets":["bodies"]}
        ]);
        doc["sweepSpheres"] = json!([{"id":"cross-void","tick":0,
            "center":place(left,alpha,void-DVec3::X*0.02)?.to_array(),"radius":0.0015,
            "direction":(DQuat::from_array(q)*DVec3::X).to_array(),"maxDistance":0.04,"targets":["bodies"]}]);
        save(dir, &format!("handle-{degrees}.json"), &doc)?;
    }
    save(
        dir,
        "source-receipt.json",
        &json!({
            "edition":"native-opening-contact-witness/1","source_commit":f["source_commit"],
            "parcel":raw["parcel_id"],"source_aperture":"section-1-bay-1",
            "owner":left.id(),"latch_part":latch.source_part_id(),"latch_cell":cell_id,
            "pull_part":handle.source_part_id(),"pull_cells":handle.cells().len(),
            "scope":"Actual selected latch hull turns against explicit blocker; bounded static handle partition queried at three rigid poses. Not a complete moving door."
        }),
    )
}
fn sample<'a>(trace: &'a Value, field: &str, id: &str) -> Result<&'a Value, String> {
    trace[field]
        .as_array()
        .and_then(|a| a.iter().find(|s| s["id"] == id))
        .ok_or_else(|| format!("missing native {field}/{id}"))
}
fn verify(dir: &Path) -> Result<(), String> {
    let read = |name: &str| -> Result<Value, String> {
        serde_json::from_slice(&std::fs::read(dir.join(name)).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())
    };
    let latch = read("latch.trace.json")?;
    for (id, hit) in [("closed", false), ("intermediate", true), ("open", false)] {
        let hits = sample(&latch, "overlaps", id)?["hits"]
            .as_array()
            .ok_or("invalid overlap receipt")?;
        if hit != (hits.iter().any(|h| h["id"] == "actual-blocker")) {
            return Err(format!("wrong native latch contact {id}"));
        }
        if !hit && !hits.is_empty() {
            return Err("unexpected native latch target".into());
        }
    }
    let h = &sample(&latch, "sweeps", "turn-into-blocker")?["hit"];
    if h["id"] != "actual-blocker"
        || h["initialOverlap"] != false
        || !h["share"].as_f64().is_some_and(|s| s > 0. && s < 0.5)
    {
        return Err(format!(
            "native turn must meet blocker before intermediate pose: {h}"
        ));
    }
    for degrees in [0, 45, 90] {
        let handle = read(&format!("handle-{degrees}.trace.json"))?;
        let hits = |id| {
            sample(&handle, "overlapSpheres", id)?
                .get("hits")
                .and_then(Value::as_array)
                .ok_or("invalid sphere overlap".to_string())
        };
        if !hits("void")?.is_empty() || hits("contact")?.is_empty() {
            return Err(format!("native pull geometry differs at {degrees}"));
        }
        if !sample(&handle, "sweepSpheres", "cross-void")?["hit"].is_null() {
            return Err(format!("native pull void blocked at {degrees}"));
        }
    }
    println!(
        "Actual latch rotation contact and one complete handle partition at 0/45/90: verified native query receipts."
    );
    Ok(())
}
fn main() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [dir] => {
            let p = Path::new(dir);
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
            make(p)
        }
        [flag, dir] if flag == "--verify" => verify(Path::new(dir)),
        _ => Err("opening_partition_fixture [--verify] OUTPUT".into()),
    }
}
