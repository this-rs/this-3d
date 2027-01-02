//! The versioned shape is a union of explicit convex cells; it is not an
//! assertion that the visual asset matches unless its producer certifies it.
use super::*;
use serde_json::json;
use std::time::Instant;
fn cell() -> Value {
    json!({"shape":{"kind":"convexCellV1","points":[[0.,0.,0.],[0.2,0.,0.],[0.,0.2,0.],[0.,0.,0.2]],"triangles":[[0,2,1],[0,1,3],[0,3,2],[1,2,3]]}})
}
fn world(parts: Vec<Value>) -> Value {
    json!({"format":"this.world/1","scene":{"version":"2","nodes":[{"id":"owner","position":[0.,1.,0.]}]},"simulation":{"gravity":[0.,0.,0.],"bodies":[{"id":"owner","mode":"kinematic","shape":{"kind":"convexCellsV1","parts":parts}}]}})
}
fn validate(v: Value) -> Result<(), Error> {
    let d: Document = serde_json::from_value(v).map_err(unreadable)?;
    d.validate(false, true).map(|_| ())
}
#[test]
fn exact_cell_contract_is_bounded_and_explicit() {
    // Ground consumes one of the unchanged 1024 proxies.
    assert!(validate(world(vec![cell(); 1023])).is_ok());
    assert!(
        validate(world(vec![cell(); 1024]))
            .unwrap_err()
            .to_string()
            .contains("proxy budget")
    );
    assert!(validate(world(vec![])).is_err());
    for (field, val) in [
        ("mode", json!("dynamic")),
        ("sensor", json!(true)),
        ("activation", json!("streamed")),
        ("velocity", json!([0., 0., 0.])),
    ] {
        let mut v = world(vec![cell()]);
        v["simulation"]["bodies"][0][field] = val;
        assert!(validate(v).is_err());
    }
    let mut v = world(vec![cell()]);
    v["simulation"]["bodies"][0]["shape"]["parts"][0]["position"] = json!([0.1, 0., 0.]);
    assert!(validate(v).is_err());
    let mut v = world(vec![cell()]);
    v["simulation"]["bodies"][0]["shape"]["kind"] = json!("convexCellsV2");
    assert!(validate(v).is_err());
    let mut v = world(vec![cell()]);
    v["simulation"]["bodies"][0]["shape"]["kind"] = json!("compound");
    assert!(validate(v).is_err()); // old compound never admits hull children.
    let mut v = world(vec![cell()]);
    v["simulation"]["bodies"][0]["shape"]["parts"][0]["shape"]["points"][3] = json!([0., 0., 0.]);
    assert!(validate(v).is_err());
    // Same vertices, but omitted, reversed, duplicated or invalid faces are not cells.
    for faces in [
        json!([[0, 2, 1], [0, 1, 3], [0, 3, 2]]),
        json!([[0, 1, 2], [0, 1, 3], [0, 3, 2], [1, 2, 3]]),
        json!([[0, 2, 1], [0, 2, 1], [0, 3, 2], [1, 2, 3]]),
        json!([[0, 2, 1], [0, 1, 3], [0, 3, 4], [1, 2, 3]]),
    ] {
        let mut v = world(vec![cell()]);
        v["simulation"]["bodies"][0]["shape"]["parts"][0]["shape"]["triangles"] = faces;
        assert!(validate(v).is_err());
    }
    let mut v = world(vec![cell(); 1022]);
    v["scene"]["nodes"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"other"}));
    v["simulation"]["bodies"].as_array_mut().unwrap().push(
        json!({"id":"other","mode":"fixed","shape":{"kind":"box","halfExtents":[0.1,0.1,0.1]}}),
    );
    assert!(validate(v.clone()).is_ok());
    v["simulation"]["bodies"][0]["shape"]["parts"]
        .as_array_mut()
        .unwrap()
        .push(cell());
    assert!(
        validate(v)
            .unwrap_err()
            .to_string()
            .contains("proxy budget")
    );
}
/// Replay a source-generated fixture. This test is intentionally opt-in and
/// fails if the source is missing. No synthetic replacement of the actual bay.
#[test]
#[ignore = "generate opening_compound_fixture.rs and set THIS_NATIVE_DOOR_CELLS"]
fn true_door_construction_and_rapier_pose_query() {
    let path = std::env::var_os("THIS_NATIVE_DOOR_CELLS").expect("source fixture required");
    let f: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert_eq!(f["format"], "native-door-cells/1");
    let owners = f["owners"].as_array().unwrap();
    assert_eq!(owners.len(), 3);
    let mut nodes = vec![];
    let mut bodies = vec![];
    for o in owners {
        let parts: Vec<_> = o["cells"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| json!({"shape":{"kind":"convexCellV1","points":c["points"],"triangles":c["triangles"]}}))
            .collect();
        nodes.push(json!({"id":o["id"],"position":o["closed"][0],"quaternion":o["closed"][1]}));
        bodies.push(json!({"id":o["id"],"mode":if o["id"]=="frame"{"fixed"}else{"kinematic"},"shape":{"kind":"convexCellsV1","parts":parts}}));
    }
    let d:Document=serde_json::from_value(json!({"format":"this.world/1","scene":{"version":"2","nodes":nodes},"simulation":{"gravity":[0.,0.,0.],"bodies":bodies}})).unwrap();
    let prepared = d.validate(false, true).unwrap();
    let mut physics = PhysicsWorld::new();
    physics.gravity = Vector::ZERO;
    let mut watch = Watch::default();
    let (ground, _) = prepared.ground;
    physics.insert(RigidBodyBuilder::fixed(), ground);
    let start = Instant::now();
    let mut handles = vec![];
    for b in &d.simulation.bodies {
        handles.push(
            insert(
                &mut physics,
                &mut watch,
                b,
                None,
                prepared.nodes[b.id.as_str()].pose,
                None,
                false,
            )
            .unwrap(),
        );
    }
    println!(
        "insert_three_ms={} rigid_bodies_including_ground={} colliders_including_ground={}",
        start.elapsed().as_secs_f64() * 1000.,
        physics.bodies.len(),
        physics.colliders.len()
    );
    assert_eq!(physics.bodies.len(), 4);
    assert_eq!(physics.colliders.len(), 926);
    // Inspect the actual shape accepted by Rapier. Report all retained input
    // coordinates; do not disguise a simplified backend hull as exact.
    let mut missing = 0;
    let mut foreign = 0;
    let mut input_points = 0;
    let mut max_loss_m = 0.0f64;
    for (o, &handle) in owners.iter().zip(&handles) {
        for (c, &ch) in o["cells"]
            .as_array()
            .unwrap()
            .iter()
            .zip(physics.bodies[handle].colliders())
        {
            let pts: Vec<V> = serde_json::from_value(c["points"].clone()).unwrap();
            let input: Vec<_> = pts.into_iter().map(vec3).collect();
            let actual = physics.colliders[ch]
                .shape()
                .as_convex_polyhedron()
                .unwrap()
                .points();
            input_points += input.len();
            missing += input.iter().filter(|p| !actual.contains(p)).count();
            foreign += actual.iter().filter(|p| !input.contains(p)).count();
            let vertices: Vec<V> = actual.iter().map(|p| p.to_array().map(f64::from)).collect();
            for lost in input.iter().filter(|p| !actual.contains(p)) {
                let x = lost.to_array().map(f64::from);
                let mut loss = 0.0f64;
                for i in 0..vertices.len() {
                    for j in i + 1..vertices.len() {
                        for k in j + 1..vertices.len() {
                            let a = vertices[i];
                            let b = vertices[j];
                            let d = vertices[k];
                            let normal = convex::cross(convex::minus(b, a), convex::minus(d, a));
                            let len = convex::hypot(&normal);
                            if len <= 1e-20 {
                                continue;
                            }
                            let n = normal.map(|z| z / len);
                            // A truly supporting plane must contain all actual points
                            // on its inside. The 1e-12 guard covers f64 round-off only.
                            let ps: Vec<_> = vertices
                                .iter()
                                .map(|v| convex::dot(n, convex::minus(*v, a)))
                                .collect();
                            let lo = ps.iter().copied().fold(f64::INFINITY, f64::min);
                            let hi = ps.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                            let dx = convex::dot(n, convex::minus(x, a));
                            if hi <= 1e-12 {
                                loss = loss.max(dx - hi);
                            }
                            if lo >= -1e-12 {
                                loss = loss.max(lo - dx);
                            }
                        }
                    }
                }
                max_loss_m = max_loss_m.max(loss);
                println!(
                    "missing owner={} source={} ordinal={} point={x:?} outside_support_m={loss:e}",
                    o["id"], c["sourcePart"], c["ordinal"]
                );
            }
        }
    }
    println!(
        "rapier_input_points={input_points} absent_input_points={missing} new_backend_points={foreign} max_lost_support_m={max_loss_m:e}"
    );
    // Use real latch blocker at the largest certified stiles cell centroid.
    let left = &owners[1];
    let latch = left["cells"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .filter(|(_, c)| c["sourcePart"].as_str().unwrap().ends_with("/stile-latch"))
        .max_by(|(_, a), (_, b)| {
            a["volumeM3"]
                .as_f64()
                .unwrap()
                .total_cmp(&b["volumeM3"].as_f64().unwrap())
        })
        .unwrap();
    let points: Vec<V> = serde_json::from_value(latch.1["points"].clone()).unwrap();
    let center = points.iter().copied().map(vec3).sum::<Vector>() / points.len() as f32;
    let pose = |o: &Value, at: &str| {
        let p: V = serde_json::from_value(o[at][0].clone()).unwrap();
        let q: [f64; 4] = serde_json::from_value(o[at][1].clone()).unwrap();
        rapier3d::math::Pose::from_parts(vec3(p), normalized_quaternion(q).unwrap())
    };
    let blocker_pose = rapier3d::math::Pose::translation(
        (pose(left, "middle").transform_point(center)).x,
        (pose(left, "middle").transform_point(center)).y,
        (pose(left, "middle").transform_point(center)).z,
    );
    let (_, blocker_id) = physics.insert(
        RigidBodyBuilder::fixed().pose(blocker_pose),
        ColliderBuilder::cuboid(0.009, 0.009, 0.009),
    );
    assert_eq!(physics.bodies.len(), 5);
    assert_eq!(physics.colliders.len(), 927);
    let mut overlaps = vec![];
    for at in ["closed", "middle", "open"] {
        let mark = Instant::now();
        for (o, &h) in owners.iter().zip(&handles).skip(1) {
            physics.bodies[h].set_next_kinematic_position(pose(o, at));
        }
        physics.step();
        let step_ms = mark.elapsed().as_secs_f64() * 1000.;
        let blocker = &physics.colliders[blocker_id];
        let cell = physics.bodies[handles[1]].colliders()[latch.0];
        let collider = &physics.colliders[cell];
        let hit = rapier3d::parry::query::intersection_test(
            collider.position(),
            collider.shape(),
            blocker.position(),
            blocker.shape(),
        )
        .unwrap()
        .intersecting;
        overlaps.push(hit);
        let pull = &left["pullWitness"];
        let handle_id = pull["sourcePart"].as_str().unwrap();
        let local_void: V = serde_json::from_value(pull["void"].clone()).unwrap();
        let local_contact: V = serde_json::from_value(pull["contact"].clone()).unwrap();
        let center_pose = |local: V| {
            let v = pose(left, at).transform_point(vec3(local));
            rapier3d::math::Pose::translation(v.x, v.y, v.z)
        };
        let sphere = ColliderBuilder::ball(0.0015).build();
        let mut void_hits = 0;
        let mut material_hits = 0;
        let mut sweep_hits = 0;
        let mut cells = 0;
        for (source, &ch) in left["cells"]
            .as_array()
            .unwrap()
            .iter()
            .zip(physics.bodies[handles[1]].colliders())
        {
            if source["sourcePart"] != handle_id {
                continue;
            }
            cells += 1;
            let c = &physics.colliders[ch];
            let overlaps = |pt: V| {
                rapier3d::parry::query::intersection_test(
                    c.position(),
                    c.shape(),
                    &center_pose(pt),
                    sphere.shape(),
                )
                .unwrap()
                .intersecting
            };
            void_hits += usize::from(overlaps(local_void));
            material_hits += usize::from(overlaps(local_contact));
            let mut start = local_void;
            start[0] -= 0.02;
            let vel = pose(left, at).rotation * Vector::X;
            let options = rapier3d::parry::query::ShapeCastOptions {
                max_time_of_impact: 0.04,
                ..Default::default()
            };
            sweep_hits += usize::from(
                rapier3d::parry::query::cast_shapes(
                    &center_pose(start),
                    vel,
                    sphere.shape(),
                    c.position(),
                    Vector::ZERO,
                    c.shape(),
                    options,
                )
                .unwrap()
                .is_some(),
            );
        }
        assert_eq!(cells, 152);
        assert_eq!(void_hits, 0);
        assert_eq!(sweep_hits, 0);
        assert!(material_hits > 0);
        println!(
            "angle={at} handle_cells={cells} void_hits={void_hits} sweep_hits={sweep_hits} material_hits={material_hits}"
        );
        println!(
            "angle={at} benchmark_step_ms={step_ms} pose_and_queries_ms={} latch_overlap={hit}",
            mark.elapsed().as_secs_f64() * 1000.
        );
    }
    assert_eq!(overlaps, [false, true, false]);
    // Exactness is stricter than successful insertion and overlap: any lost
    // extreme or introduced point requires a separate geometric proof.
    assert_eq!(foreign, 0, "Rapier changed source points");
    assert_eq!(
        missing, 0,
        "Backend dropped source coordinates; prove containment before claiming exact union"
    );
}

#[test]
fn native_reader_reports_owner_and_cell_ordinal_not_a_bounding_box() {
    let mut second = cell();
    let points = second["shape"]["points"].as_array_mut().unwrap();
    for p in points {
        p[0] = json!(p[0].as_f64().unwrap() + 0.5);
    }
    let mut d = world(vec![cell(), second]);
    d["scene"]["nodes"][0]["primitive"] =
        json!({"kind":"box","width":0.01,"height":0.01,"depth":0.01}); // parser witness only; no visual asset claimed.
    let fixture = json!({"format":CONTRACT,"ticks":1,"world":d,"overlapSpheres":[{"id":"material-a","tick":0,"center":[0.05,1.05,0.05],"radius":0.005,"targets":["bodies"]},{"id":"gap","tick":0,"center":[0.35,1.05,0.05],"radius":0.005,"targets":["bodies"]},{"id":"material-b","tick":0,"center":[0.55,1.05,0.05],"radius":0.005,"targets":["bodies"]}]});
    let bytes = serde_json::to_vec(&fixture).unwrap();
    let result = serde_json::to_value(run(&bytes).unwrap()).unwrap();
    let rows = result["overlapSpheres"].as_array().unwrap();
    let find = |id: &str| rows.iter().find(|r| r["id"] == id).unwrap()["hits"].clone();
    let a = find("material-a");
    let b = find("material-b");
    assert_eq!(a[0]["id"], "owner");
    assert_eq!(a[0]["parts"], json!([0]));
    assert_eq!(b[0]["id"], "owner");
    assert_eq!(b[0]["parts"], json!([1]));
    assert_eq!(find("gap"), json!([]));
}

// Native hierarchy qualification only: actual source door fixtures, no
// decorative primitive or renderer stand-in. The drawn flag below allows
// native root pose records, not a claim that visual admission was performed.
fn real_door_source(var: &str) -> Value {
    let path = std::env::var_os(var).expect("real source door fixture required");
    let v: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert_eq!(v["format"], "native-door-cells/1");
    v
}
fn owner_pose(o: &Value, at: &str) -> rapier3d::math::Pose {
    let p: V = serde_json::from_value(o[at][0].clone()).unwrap();
    let q: [f64; 4] = serde_json::from_value(o[at][1].clone()).unwrap();
    rapier3d::math::Pose::from_parts(vec3(p), normalized_quaternion(q).unwrap())
}
fn wide_v(p: Vector) -> V {
    p.to_array().map(f64::from)
}
fn source_document(sources: &[(usize, &Value)], at: &str, kind: &str, shift: Vector) -> Value {
    let (mut nodes, mut bodies) = (vec![], vec![]);
    for (i, f) in sources {
        for o in f["owners"].as_array().unwrap() {
            let id = format!("door-{i}-{}", o["id"].as_str().unwrap());
            let pose = owner_pose(o, at);
            let parts=o["cells"].as_array().unwrap().iter().map(|c|json!({"shape":{"kind":"convexCellV1","points":c["points"],"triangles":c["triangles"]}})).collect::<Vec<_>>();
            nodes.push(json!({"id":id,"position":wide_v(pose.translation+shift),"quaternion":pose.rotation.to_array()}));
            bodies.push(json!({"id":id,"mode":if o["id"]=="frame"{"fixed"}else{"kinematic"},"shape":{"kind":kind,"parts":parts}}));
        }
    }
    json!({"format":"this.world/1","scene":{"version":"2","nodes":nodes},"simulation":{"gravity":[0.,-9.81,0.],"bodies":bodies}})
}
fn actual_door_queries(
    sources: &[(usize, &Value)],
    at: &str,
) -> (Vec<Value>, Vec<Value>, Vec<Value>) {
    let (mut rays, mut overlaps, mut sweeps) = (vec![], vec![], vec![]);
    for (i, f) in sources {
        let o = &f["owners"][1];
        let pose = owner_pose(o, at);
        let pull = &o["pullWitness"];
        let void: V = serde_json::from_value(pull["void"].clone()).unwrap();
        let contact: V = serde_json::from_value(pull["contact"].clone()).unwrap();
        let pt = |p: V| wide_v(pose.transform_point(vec3(p)));
        let direction = wide_v(pose.rotation * Vector::X);
        for (name, p) in [("void", void), ("material", contact)] {
            overlaps.push(json!({"id":format!("d{i}-{name}"),"tick":0,"center":pt(p),"radius":0.0015,"targets":["bodies"]}));
            let mut start = p;
            start[0] -= 0.02;
            rays.push(json!({"id":format!("d{i}-{name}-ray"),"tick":0,"origin":pt(start),"direction":direction,"maxDistance":0.04,"targets":["bodies"]}));
            sweeps.push(json!({"id":format!("d{i}-{name}-sweep"),"tick":0,"center":pt(start),"radius":0.0015,"direction":direction,"maxDistance":0.04,"targets":["bodies"]}));
        }
        let left = owner_pose(&f["owners"][1], "closed").translation;
        let right = owner_pose(&f["owners"][2], "closed").translation;
        let center = (left + right) * 0.5 + Vector::Y * 0.9 + (right - left).normalize() * 0.22;
        let direction = owner_pose(&f["owners"][0], "closed").rotation * Vector::Z;
        rays.push(json!({"id":format!("d{i}-aperture"),"tick":0,"origin":wide_v(center-direction),"direction":wide_v(direction),"maxDistance":2.,"targets":["bodies"]}));
        sweeps.push(json!({"id":format!("d{i}-aperture-sweep"),"tick":0,"center":wide_v(center-direction),"radius":0.15,"direction":wide_v(direction),"maxDistance":2.,"targets":["bodies"]}));
    }
    (rays, overlaps, sweeps)
}
fn actual_trace(sources: &[(usize, &Value)], at: &str, kind: &str) -> Value {
    let (rays, overlaps, sweeps) = actual_door_queries(sources, at);
    let doc = source_document(sources, at, kind, Vector::ZERO);
    let req:Fixture=serde_json::from_value(json!({"format":CONTRACT,"ticks":1,"world":doc,"rays":rays,"overlapSpheres":overlaps,"sweepSpheres":sweeps})).unwrap();
    serde_json::to_value(simulate(req, None, true).unwrap()).unwrap()
}
fn build_source_world(doc: Value) -> (PhysicsWorld, Vec<RigidBodyHandle>) {
    let d: Document = serde_json::from_value(doc).unwrap();
    let prepared = d.validate(false, true).unwrap();
    let mut physics = PhysicsWorld::new();
    physics.gravity = Vector::ZERO;
    let mut watch = Watch::default();
    physics.insert(RigidBodyBuilder::fixed(), prepared.ground.0);
    let mut handles = vec![];
    for b in &d.simulation.bodies {
        handles.push(
            insert(
                &mut physics,
                &mut watch,
                b,
                None,
                prepared.nodes[b.id.as_str()].pose,
                None,
                false,
            )
            .unwrap(),
        );
    }
    (physics, handles)
}
#[test]
#[ignore = "two actual source-generated door fixtures required"]
fn exact_two_doors_hierarchy_budget_queries_and_original_children() {
    let a = real_door_source("THIS_NATIVE_DOOR_CELLS");
    let b = real_door_source("THIS_NATIVE_SECOND_DOOR_CELLS");
    assert_ne!(a["parcel"], b["parcel"]);
    assert_ne!(a["aperture"], b["aperture"]);
    let both = [(0, &a), (1, &b)];
    let cells = both
        .iter()
        .flat_map(|(_, f)| f["owners"].as_array().unwrap())
        .map(|o| o["cells"].as_array().unwrap().len())
        .sum::<usize>();
    assert!(
        cells > 1024 && cells <= 2048,
        "actual source logical size {cells}"
    );
    let v1 = source_document(&both, "closed", "convexCellsV1", Vector::ZERO);
    assert!(
        validate(v1)
            .unwrap_err()
            .to_string()
            .contains("proxy budget")
    );
    let v2 = source_document(&both, "closed", "convexHierarchyV1", Vector::ZERO);
    validate(v2.clone()).unwrap();
    let (mut h, handles) = build_source_world(v2);
    assert_eq!(h.colliders.len(), 7);
    assert_eq!(h.bodies.len(), 7);
    let mut actual_points = 0;
    for (source, &handle) in both
        .iter()
        .flat_map(|(_, f)| f["owners"].as_array().unwrap())
        .zip(&handles)
    {
        let collider = &h.colliders[h.bodies[handle].colliders()[0]];
        let actual = collider.shape().as_compound().unwrap();
        let source_cells = source["cells"].as_array().unwrap();
        assert_eq!(actual.shapes().len(), source_cells.len());
        for ((local, shape), src) in actual.shapes().iter().zip(source_cells) {
            assert_eq!(*local, rapier3d::math::Pose::IDENTITY);
            let input: Vec<V> = serde_json::from_value(src["points"].clone()).unwrap();
            let input: Vec<_> = input.into_iter().map(vec3).collect();
            let points = shape.as_convex_polyhedron().unwrap().points();
            assert!(
                points.iter().all(|p| input.contains(p))
                    && input.iter().all(|p| points.contains(p))
            );
            actual_points += points.len();
        }
    }
    eprintln!(
        "two genuine doors logical cells {cells}, physical proxies including ground {}, backend points {actual_points}",
        h.colliders.len()
    );
    for at in ["closed", "middle", "open"] {
        let together = actual_trace(&both, at, "convexHierarchyV1");
        for (i, source) in both {
            let one = actual_trace(&[(i, source)], at, "convexCellsV1");
            for field in ["rays", "overlapSpheres", "sweepSpheres"] {
                let subset = together[field]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|v| v["id"].as_str().unwrap().starts_with(&format!("d{i}-")))
                    .cloned()
                    .collect::<Vec<_>>();
                assert_eq!(
                    subset,
                    *one[field].as_array().unwrap(),
                    "{at} door-{i} {field} native query/cell ordinal"
                );
            }
        }
        // Actual backend compound collision queries vs per-child exact cells,
        // and actual moving owner poses. Include the real latch blocker.
        for (o, &handle) in both
            .iter()
            .flat_map(|(_, f)| f["owners"].as_array().unwrap())
            .zip(&handles)
        {
            if o["id"] != "frame" {
                h.bodies[handle].set_next_kinematic_position(owner_pose(o, at));
            }
        }
        h.step();
        for (j, (_, f)) in both.iter().enumerate() {
            let o = &f["owners"][1];
            let p = owner_pose(o, at);
            let collider = &h.colliders[h.bodies[handles[j * 3 + 1]].colliders()[0]];
            assert_eq!(*collider.position(), p);
            let compound = collider.shape().as_compound().unwrap();
            let pull = &o["pullWitness"];
            for name in ["void", "contact"] {
                let local: V = serde_json::from_value(pull[name].clone()).unwrap();
                let center = p.transform_point(vec3(local));
                let sphere = ColliderBuilder::ball(0.0015).build();
                let probe = rapier3d::math::Pose::from_translation(center);
                let actual = rapier3d::parry::query::intersection_test(
                    collider.position(),
                    collider.shape(),
                    &probe,
                    sphere.shape(),
                )
                .unwrap()
                .intersecting;
                let expected = compound.shapes().iter().any(|(local, shape)| {
                    rapier3d::parry::query::intersection_test(
                        &(*collider.position() * *local),
                        shape.as_ref(),
                        &probe,
                        sphere.shape(),
                    )
                    .unwrap()
                    .intersecting
                });
                assert_eq!(actual, expected, "actual backend door-{j} {at} {name}");
                let start =
                    rapier3d::math::Pose::from_translation(center - p.rotation * Vector::X * 0.02);
                let dir = p.rotation * Vector::X;
                let opts = rapier3d::parry::query::ShapeCastOptions {
                    max_time_of_impact: 0.04,
                    ..Default::default()
                };
                let actual = rapier3d::parry::query::cast_shapes(
                    &start,
                    dir,
                    sphere.shape(),
                    collider.position(),
                    Vector::ZERO,
                    collider.shape(),
                    opts,
                )
                .unwrap()
                .map(|h| h.time_of_impact);
                let expected = compound
                    .shapes()
                    .iter()
                    .filter_map(|(local, shape)| {
                        rapier3d::parry::query::cast_shapes(
                            &start,
                            dir,
                            sphere.shape(),
                            &(*collider.position() * *local),
                            Vector::ZERO,
                            shape.as_ref(),
                            opts,
                        )
                        .unwrap()
                        .map(|h| h.time_of_impact)
                    })
                    .reduce(f32::min);
                match (actual, expected) {
                    (Some(a), Some(b)) => assert!((a - b).abs() < 2e-6),
                    (None, None) => {}
                    other => panic!("backend sweep mismatch {other:?}"),
                };
            }
        }
    }
    // Explicit, distinct storage and proximal-query caps. Never relax V1.
    let mut invalid = source_document(&both, "closed", "convexHierarchyV1", Vector::ZERO);
    invalid["simulation"]["bodies"][0]["mode"] = json!("dynamic");
    assert!(validate(invalid).is_err());
    let mut invalid = source_document(&both, "closed", "convexHierarchyV1", Vector::ZERO);
    let parts = invalid["simulation"]["bodies"][0]["shape"]["parts"]
        .as_array_mut()
        .unwrap();
    let one = parts[0].clone();
    parts.resize(1025, one);
    assert!(validate(invalid).is_err());
}

fn original_child_points_match(
    physics: &PhysicsWorld,
    owner: RigidBodyHandle,
    source: &Value,
) -> bool {
    let handles = physics.bodies[owner].colliders();
    if handles.len() != 1 {
        return false;
    }
    let Some(actual) = physics.colliders[handles[0]].shape().as_compound() else {
        return false;
    };
    let Some(cells) = source["cells"].as_array() else {
        return false;
    };
    actual.shapes().len() == cells.len()
        && actual
            .shapes()
            .iter()
            .zip(cells)
            .all(|((local, shape), src)| {
                if *local != rapier3d::math::Pose::IDENTITY {
                    return false;
                }
                let Ok(input) = serde_json::from_value::<Vec<V>>(src["points"].clone()) else {
                    return false;
                };
                let input: Vec<_> = input.into_iter().map(vec3).collect();
                let Some(polyhedron) = shape.as_convex_polyhedron() else {
                    return false;
                };
                let points = polyhedron.points();
                input.len() == points.len()
                    && input.iter().all(|p| points.contains(p))
                    && points.iter().all(|p| input.contains(p))
            })
}

/// The native shape reader validates geometric convexity. A separately
/// supplied authored-source claim also needs the independent exact identity
/// witness; silently replacing a valid cell or reordering child IDs fails it.
#[test]
#[ignore = "two actual source-generated door fixtures required"]
fn hierarchy_refuses_budgets_and_detects_source_geometry_or_ordinal_substitution() {
    let a = real_door_source("THIS_NATIVE_DOOR_CELLS");
    let b = real_door_source("THIS_NATIVE_SECOND_DOOR_CELLS");
    let both = [(0, &a), (1, &b)];
    let exact = source_document(&both, "closed", "convexHierarchyV1", Vector::ZERO);
    let (w, handles) = build_source_world(exact.clone());
    assert!(original_child_points_match(&w, handles[0], &a["owners"][0]));
    let mut invalid = exact.clone();
    invalid["simulation"]["bodies"][0]["shape"]["parts"][0]["shape"]["triangles"]
        .as_array_mut()
        .unwrap()
        .pop();
    assert!(validate(invalid).is_err(), "native malformed actual cell");
    let mut invalid = exact.clone();
    invalid["simulation"]["bodies"][0]["shape"]["parts"][0]["position"] = json!([0.001, 0., 0.]);
    assert!(
        validate(invalid).is_err(),
        "native owner-local pose must remain identity"
    );
    let mut invalid = exact.clone();
    invalid["simulation"]["bodies"][0]["shape"]["parts"]
        .as_array_mut()
        .unwrap()
        .swap(0, 20);
    let (w, handles) = build_source_world(invalid);
    assert!(
        !original_child_points_match(&w, handles[0], &a["owners"][0]),
        "same union but wrong original ordinal must not be certified"
    );
    let mut invalid = exact.clone();
    // Translation of an entire cell leaves it a legitimate convex shape, but
    // it no longer matches the original source witness. It is not certified.
    let points = invalid["simulation"]["bodies"][0]["shape"]["parts"][0]["shape"]["points"]
        .as_array_mut()
        .unwrap();
    for p in points {
        p[0] = json!(p[0].as_f64().unwrap() + 0.001);
    }
    let (w, handles) = build_source_world(invalid);
    assert!(
        !original_child_points_match(&w, handles[0], &a["owners"][0]),
        "source vertex substitution"
    );
    let third = [(0, &a), (1, &b), (2, &a)];
    let too_many = source_document(&third, "closed", "convexHierarchyV1", Vector::ZERO);
    assert!(
        validate(too_many)
            .unwrap_err()
            .to_string()
            .contains("logical-cell budget")
    );
}
fn walk_actual_doors(sources: &[(usize, &Value)], at: &str, kind: &str) -> Vec<f64> {
    let doc = source_document(sources, at, kind, Vector::ZERO);
    let (mut world, doors) = build_source_world(doc);
    let mut walkers = vec![];
    let mut centres = vec![];
    let mut directions = vec![];
    for (_, f) in sources {
        let left = owner_pose(&f["owners"][1], "closed").translation;
        let right = owner_pose(&f["owners"][2], "closed").translation;
        let center = (left + right) * 0.5 + (right - left).normalize() * 0.10;
        let direction = owner_pose(&f["owners"][0], "closed").rotation * Vector::Z;
        let feet = center - direction * 1.1;
        walkers.push(ActorWalker::insert(&mut world, wide_v(feet), 0.35, 0.2));
        centres.push(center);
        directions.push(direction);
    }
    world.integration_parameters.dt = 0.;
    world.step();
    world.integration_parameters.dt = 1. / 60.;
    for tick in 0..110 {
        let before: Vec<_> = walkers
            .iter()
            .map(|w| world.bodies[w.body].translation())
            .collect();
        for (i, d) in directions.iter().enumerate() {
            let asked = wide_v(*d * 0.025 + Vector::new(0., -9.81 / 3600., 0.));
            advance_actor(&mut world, &walkers, i, asked).unwrap();
        }
        world.step();
        for (i, w) in walkers.iter().enumerate() {
            let after = world.bodies[w.body].translation();
            assert!(
                (after - before[i]).length() < 0.05,
                "teleport/motion step {kind} {at} tick{tick}"
            );
            let actor = &world.colliders[w.collider];
            for &owner in &doors {
                for &c in world.bodies[owner].colliders() {
                    let actual = &world.colliders[c];
                    // Broad-phase rejection is allowed here only to avoid
                    // needless independent exact narrow-phase checks.
                    if !actual.compute_aabb().intersects(&actor.compute_aabb()) {
                        continue;
                    }
                    assert!(
                        !rapier3d::parry::query::intersection_test(
                            actor.position(),
                            actor.shape(),
                            actual.position(),
                            actual.shape()
                        )
                        .unwrap()
                        .intersecting,
                        "actor intersects exact source geometry {kind} {at} tick{tick} at {:?}",
                        after
                    );
                }
            }
        }
    }
    walkers
        .iter()
        .enumerate()
        .map(|(i, w)| {
            f64::from((world.bodies[w.body].translation() - centres[i]).dot(directions[i]))
        })
        .collect()
}
#[test]
#[ignore = "two actual source-generated door fixtures required"]
fn actual_actor_walk_closed_and_open_hierarchy_and_v1() {
    let a = real_door_source("THIS_NATIVE_DOOR_CELLS");
    let b = real_door_source("THIS_NATIVE_SECOND_DOOR_CELLS");
    let both = [(0, &a), (1, &b)];
    for at in ["closed", "open"] {
        let joined = walk_actual_doors(&both, at, "convexHierarchyV1");
        for (i, f) in both {
            let ref_value = walk_actual_doors(&[(i, f)], at, "convexCellsV1")[0];
            eprintln!(
                "real actor door-{i} {at}: hierarchy {:.9}m, V1 {:.9}m relative to centre",
                joined[i], ref_value
            );
            if at == "closed" {
                assert!(
                    joined[i] < -0.25 && ref_value < -0.25,
                    "closed real leaf did not stop capsule"
                );
            } else {
                assert!(
                    joined[i] > 1.4 && ref_value > 1.4,
                    "open real leaf did not admit capsule"
                );
            }
            assert!(
                (joined[i] - ref_value).abs() < 0.002,
                "hierarchy changed endpoint by >2mm"
            );
        }
    }
}
