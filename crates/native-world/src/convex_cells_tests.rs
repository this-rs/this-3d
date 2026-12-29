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
