use serde_json::{Value, json};
use this_3d_native_world::{MAX_INPUT_BYTES, run};

const FIXTURE: &[u8] = include_bytes!("../../../web/examples/native-conformance/fixture.json");

fn document() -> Value {
    serde_json::from_slice(FIXTURE).unwrap()
}
fn rejected(mutator: impl FnOnce(&mut Value), expected: &str) {
    let mut source = document();
    mutator(&mut source);
    let error = run(&serde_json::to_vec(&source).unwrap())
        .unwrap_err()
        .to_string();
    assert!(error.contains(expected), "got: {error}");
}

#[test]
fn same_build_fresh_runs_produce_identical_trace() {
    let first = serde_json::to_vec(&run(FIXTURE).unwrap()).unwrap();
    let second = serde_json::to_vec(&run(FIXTURE).unwrap()).unwrap();
    assert_eq!(first, second);
}

#[test]
fn unsupported_world_capabilities_are_rejected() {
    for field in ["weather", "liquids"] {
        rejected(
            |doc| doc["world"]["simulation"][field] = json!([]),
            "unknown field",
        );
    }
    // What it would read without doing anything of it is refused as well.
    for (field, value) in [("sight", json!(8)), ("mood", json!("calm"))] {
        rejected(
            |doc| {
                let mut actor = json!({"id": "landmark"});
                actor[field] = value.clone();
                doc["world"]["simulation"]["actors"] = json!([actor]);
            },
            "unknown field",
        );
    }
    rejected(
        |d| d["world"]["scene"]["nodes"][0]["asset"] = json!("tree"),
        "unknown field",
    );
    rejected(
        |d| d["world"]["simulation"]["bodies"][0]["shape"]["kind"] = json!("cone"),
        "unknown variant",
    );
    rejected(
        |d| d["world"]["simulation"]["bodies"][1]["shape"]["halfExtents"] = json!([101, 1, 1]),
        "unsupported native body",
    );
}

/// Refused once: a box wider than six metres that a path moves, and a capsule
/// among the parts of such a body.
#[test]
fn wide_floors_and_capsule_parts_move() {
    for shape in [
        json!({"kind": "box", "halfExtents": [4, 1, 1]}),
        json!({"kind": "compound", "parts": [{"shape": {"kind": "capsule", "radius": 0.2, "halfHeight": 0.4}}]}),
    ] {
        let mut d: Value = serde_json::from_slice(FIXTURE).unwrap();
        assert_eq!(d["world"]["simulation"]["bodies"][1]["mode"], "kinematic");
        d["world"]["simulation"]["bodies"][1]["shape"] = shape;
        let trace = run(&serde_json::to_vec(&d).unwrap()).unwrap();
        let trace = serde_json::to_value(trace).unwrap();
        assert_eq!(trace["frames"].as_array().unwrap().len(), 120);
    }
}

#[test]
fn malformed_documents_are_rejected_before_simulation() {
    rejected(
        |d| d["world"]["format"] = json!("this.world/2"),
        "Expected this.world/1",
    );
    rejected(
        |d| d["world"]["simulation"]["paths"][0]["keys"] = json!([]),
        "Invalid native path",
    );
    rejected(
        |d| d["world"]["simulation"]["paths"][0]["keys"][2]["tick"] = json!(60),
        "Invalid native path",
    );
    rejected(
        |d| d["world"]["simulation"]["paths"][0]["keys"][0]["position"][1] = json!(0.9),
        "Invalid native path",
    );
    rejected(
        |d| d["world"]["simulation"]["bodies"][1]["id"] = json!("ball"),
        "unsupported native body",
    );
    rejected(
        |d| d["world"]["scene"]["nodes"][0]["primitive"]["radius"] = json!(0),
        "Invalid or duplicate native node",
    );
    rejected(|d| d["ticks"] = json!(3601), "tick count");
    let oversized = vec![b' '; MAX_INPUT_BYTES + 1];
    assert!(
        run(&oversized)
            .unwrap_err()
            .to_string()
            .contains("byte limit")
    );
}

#[test]
fn visual_scene_limits_match_web_without_tightening_physics() {
    rejected(
        |d| {
            d["world"]["scene"]["nodes"] = json!([]);
            d["world"]["simulation"]["bodies"] = json!([]);
            d["world"]["simulation"]["paths"] = json!([]);
        },
        "at least one native scene node",
    );
    rejected(
        |d| d["world"]["scene"]["nodes"][0]["primitive"]["radius"] = json!(0.009),
        "Invalid or duplicate native node",
    );
    rejected(
        |d| d["world"]["scene"]["nodes"][1]["primitive"]["width"] = json!(0.009),
        "Invalid or duplicate native node",
    );

    let mut source = document();
    source["world"]["scene"]["nodes"][0]["primitive"]["radius"] = json!(0.01);
    source["world"]["scene"]["nodes"][1]["primitive"]["width"] = json!(0.01);
    source["world"]["simulation"]["bodies"][0]["shape"]["radius"] = json!(0.001);
    source["world"]["simulation"]["bodies"][1]["shape"]["halfExtents"][0] = json!(0.001);
    run(&serde_json::to_vec(&source).unwrap()).unwrap();
}

#[test]
fn spherical_joint_rejects_bad_endpoints_and_anchors() {
    let joint = json!({"a":"ball", "b":"landmark", "anchorA":[0,0,0], "anchorB":[0,0,0]});
    for (field, value) in [
        ("a", json!("landmark")),
        ("b", json!("unknown")),
        ("anchorA", json!([100.001, 0, 0])),
        ("anchorB", json!([0, -100.001, 0])),
    ] {
        rejected(
            |d| {
                let mut bad = joint.clone();
                bad[field] = value;
                d["world"]["simulation"]["joints"] = json!([bad]);
            },
            "Invalid native spherical joint",
        );
    }
    rejected(
        |d| {
            let mut bad = joint.clone();
            bad["anchorA"] = json!([1, 2]);
            d["world"]["simulation"]["joints"] = json!([bad]);
        },
        "expected an array of length 3",
    );
    rejected(
        |d| {
            let mut bad = joint.clone();
            bad["motor"] = json!(true);
            d["world"]["simulation"]["joints"] = json!([bad]);
        },
        "unknown field",
    );
}

#[test]
fn spherical_joint_limits_are_inclusive() {
    let joint = json!({"a":"ball", "b":"landmark", "anchorA":[-100,0,0], "anchorB":[100,0,0]});
    rejected(
        |d| d["world"]["simulation"]["joints"] = json!(vec![joint.clone(); 65]),
        "Native joint limit exceeded (64)",
    );
    let mut at_limit = document();
    at_limit["ticks"] = json!(1);
    at_limit["world"]["simulation"]["joints"] = json!(vec![joint; 64]);
    run(&serde_json::to_vec(&at_limit).unwrap()).unwrap();
}

#[test]
fn explicit_rotation_rejects_dual_fields_bad_values_and_null() {
    for rotation in [json!([361, 0, 0]), json!([0, -361, 0])] {
        rejected(
            |d| d["world"]["scene"]["nodes"][0]["rotation"] = rotation,
            "Invalid or ambiguous native rotation",
        );
    }
    for quaternion in [
        json!([0, 0, 0, 0]),
        json!([0, 1, 0, 0.1]),
        json!([0, 0, 0, 1.00001]),
    ] {
        rejected(
            |d| d["world"]["scene"]["nodes"][0]["quaternion"] = quaternion,
            "Invalid or ambiguous native rotation",
        );
    }
    rejected(
        |d| {
            d["world"]["scene"]["nodes"][0]["rotation"] = json!([0, 0, 0]);
            d["world"]["scene"]["nodes"][0]["quaternion"] = json!([0, 0, 0, 1]);
        },
        "Invalid or ambiguous native rotation",
    );
    for field in ["rotation", "quaternion"] {
        rejected(
            |d| d["world"]["scene"]["nodes"][0][field] = json!(null),
            "Unsupported or invalid native fixture JSON",
        );
    }
}

#[test]
fn revolute_preflight_rejects_bad_axis_frames_and_unsupported_constraints() {
    const HINGE: &[u8] =
        include_bytes!("../../../web/examples/native-conformance/revolute-joint.json");
    for (field, value) in [
        ("axisA", json!([0, 0, 0])),
        ("axisA", json!([0, 0, 1])),
        ("axisB", json!([0, 0, -1])),
        ("axisB", json!([0, 0, 0.9])),
        ("axisB", json!(null)),
        ("anchorB", json!([0, 1, -0.4])),
        ("anchorB", json!([-0.498, 1, -0.4])),
        (
            "axisB",
            json!([0.0004_f64, 0, (1.0_f64 - 0.0004_f64.powi(2)).sqrt()]),
        ),
        ("motor", json!(true)),
        ("limits", json!([0, 1])),
    ] {
        let mut bad: Value = serde_json::from_slice(HINGE).unwrap();
        bad["world"]["simulation"]["joints"][0][field] = value;
        let error = run(&serde_json::to_vec(&bad).unwrap())
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("Invalid native revolute joint")
                || error.contains("Unsupported or invalid native fixture JSON"),
            "{field}: {error}"
        );
    }
    let mut bad: Value = serde_json::from_slice(HINGE).unwrap();
    bad["world"]["simulation"]["bodies"][1]["mode"] = json!("fixed");
    assert!(
        run(&serde_json::to_vec(&bad).unwrap())
            .unwrap_err()
            .to_string()
            .contains("Invalid native revolute joint")
    );
}

#[test]
fn solver_and_initial_motion_follow_the_world_document_contract() {
    for profile in [json!("precision"), json!("standard")] {
        let mut d = document();
        let sim = &mut d["world"]["simulation"];
        sim["solver"] = profile;
        sim["bodies"][0]["spin"] = json!([0, 0, 5]);
        sim["bodies"][0]["linearDamping"] = json!(0.7);
        sim["bodies"][0]["angularDamping"] = json!(0.3);
        run(&serde_json::to_vec(&d).unwrap()).unwrap();
    }
    for invalid in [
        json!("precise"),
        json!(null),
        json!(4),
        json!({"precision":null}),
    ] {
        let mut d = document();
        d["world"]["simulation"]["solver"] = invalid;
        assert!(run(&serde_json::to_vec(&d).unwrap()).is_err());
    }
    for (index, field, invalid) in [
        (0, "linearDamping", json!(-0.1)),
        (0, "angularDamping", json!(1001)),
        (0, "spin", json!([0, 1001, 0])),
        (1, "spin", json!([1, 0, 0])),
        (2, "linearDamping", json!(0)),
    ] {
        rejected(
            |d| d["world"]["simulation"]["bodies"][index][field] = invalid,
            "Invalid dynamic body spin or damping",
        );
    }
}

#[test]
fn initial_velocity_is_bounded_by_speed_like_the_web_runtime() {
    // The limit is on the norm: each component alone may reach it.
    for velocity in [
        json!([400, 0, 0]),
        json!([0, -400, 0]),
        json!([230, 230, 230]),
    ] {
        let mut d = document();
        d["world"]["simulation"]["bodies"][0]["velocity"] = velocity;
        run(&serde_json::to_vec(&d).unwrap()).unwrap();
    }
    for velocity in [
        json!([400.001, 0, 0]),
        json!([0, 0, -401]),
        json!([300, 300, 0]),
        json!([231, 231, 231]),
    ] {
        rejected(
            |d| d["world"]["simulation"]["bodies"][0]["velocity"] = velocity.clone(),
            "Invalid or unsupported native body",
        );
    }
    assert_eq!(this_3d_native_world::LINEAR_VELOCITY_LIMIT, 400.);
}

#[test]
fn fast_spheres_are_held_by_a_thin_dynamic_plate() {
    // Every dynamic body has Rapier's CCD flag, and two flagged bodies are
    // never swept against each other: without the sweep of `fast.rs` both
    // shots pass through the 2 cm plate.
    let trace = run(include_bytes!(
        "../../../web/examples/native-conformance/fast-shot.json"
    ))
    .unwrap();
    let trace = serde_json::to_value(&trace).unwrap();
    let x = |tick: usize, body: usize| {
        trace["frames"][tick - 1]["poses"][body]["position"][0]
            .as_f64()
            .unwrap()
    };
    for tick in 1..=12 {
        assert!(x(tick, 0).abs() < 1e-3, "plate at tick {tick}");
        assert!((x(tick, 1) + 0.06).abs() < 1e-3, "400 m/s at tick {tick}");
        let flight = -3. + 25. * tick as f64 / 60.;
        let expected = if tick <= 7 { flight } else { -0.06 };
        assert!(
            (x(tick, 2) - expected).abs() < 1e-3,
            "25 m/s at tick {tick}"
        );
        let clear = -3. + 400. * tick as f64 / 60.;
        assert!(
            (x(tick, 3) - clear).abs() < 2e-4,
            "clear lane at tick {tick}"
        );
    }
}

#[test]
fn capsule_admits_bounded_segment_dimensions_and_rejects_unsupported_shape_properties() {
    for (field, invalid_value) in [
        ("halfHeight", json!(null)),
        ("halfHeight", json!(0.0009)),
        ("halfHeight", json!(100.001)),
        ("radius", json!(0)),
        ("radius", json!(100.001)),
        ("axis", json!([0, 0, 1])),
    ] {
        rejected(
            |d| {
                let mut shape = json!({"kind":"capsule","radius":0.2,"halfHeight":0.5});
                shape[field] = invalid_value.clone();
                d["world"]["simulation"]["bodies"][0]["shape"] = shape;
            },
            if field == "axis" || field == "halfHeight" && invalid_value.is_null() {
                "Unsupported or invalid native fixture JSON"
            } else {
                "Invalid or unsupported native body"
            },
        );
    }
    rejected(
        |d| d["world"]["simulation"]["bodies"][0]["shape"] = json!({"kind":"capsule","radius":0.2}),
        "missing field `halfHeight`",
    );
    for n in [0.001, 100.] {
        let mut fixture = document();
        fixture["ticks"] = json!(1);
        fixture["world"]["scene"]["nodes"] = json!([{"id":"bound","position":[500,500,500],"primitive":{"kind":"sphere","radius":1}}]);
        fixture["world"]["simulation"] = json!({"bodies":[
            {"id":"bound","mode":"fixed","shape":{"kind":"capsule","radius":n,"halfHeight":n}}
        ]});
        run(&serde_json::to_vec(&fixture).unwrap()).unwrap();
    }
}

#[test]
fn compound_requires_a_bounded_non_nested_primitive_list_and_valid_local_pose() {
    let sphere = json!({"kind":"sphere","radius":0.2});
    let part = json!({"shape":sphere,"position":[0,0,0],"rotation":[0,0,0,1]});
    for parts in [vec![], vec![part.clone(); 17]] {
        rejected(
            |d| {
                d["world"]["simulation"]["bodies"][0]["shape"] =
                    json!({"kind":"compound","parts":parts})
            },
            "Expected 1–16 native compound parts",
        );
    }
    for (field, value) in [
        ("position", json!([100.001, 0, 0])),
        ("position", json!(null)),
        ("rotation", json!([0, 0, 0, 0.9])),
        ("rotation", json!(null)),
        ("angle", json!(45)),
        ("shape", json!({"kind":"compound","parts":[part.clone()]})),
        ("shape", json!({"kind":"convexHull","vertices":[[0,0,0]]})),
        ("shape", json!({"kind":"sphere","radius":0.0009})),
    ] {
        let mut bad = part.clone();
        bad[field] = value;
        let mut d = document();
        d["world"]["simulation"]["bodies"][0]["shape"] = json!({"kind":"compound","parts":[bad]});
        let error = run(&serde_json::to_vec(&d).unwrap())
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("Invalid or unsupported native compound part")
                || error.contains("Unsupported or invalid native fixture JSON"),
            "{field}: {error}"
        );
    }
    rejected(
        |d| {
            d["world"]["simulation"]["bodies"][1]["shape"] = json!({"kind":"compound","parts":[{"shape":{"kind":"box","halfExtents":[1,3.001,1]}}]})
        },
        "Invalid or unsupported native compound part",
    );
    rejected(
        |d| {
            d["world"]["simulation"]["bodies"][1]["shape"] =
                json!({"kind":"compound","parts":[{"shape":{"kind":"plane","normal":[0,1,0]}}]})
        },
        "Unsupported or invalid native fixture JSON",
    );
    rejected(
        |d| {
            d["world"]["simulation"]["bodies"][2]["shape"] = json!({"kind":"compound","parts":[{"shape":{"kind":"box","halfExtents":[3.001,1,1]}}]})
        },
        "Invalid or unsupported native compound part",
    );
}

#[test]
fn aggregate_compound_proxy_limit_matches_web_at_1024() {
    fn fixture(count: usize) -> Value {
        let mut source = document();
        source["ticks"] = json!(1);
        source["world"]["scene"]["nodes"] = json!((0..count).map(|i|json!({
            "id":format!("part{i}"),"position":[i*10,3,0],"primitive":{"kind":"sphere","radius":1}
        })).collect::<Vec<_>>());
        source["world"]["simulation"] = json!({"bodies":(0..count).map(|i|json!({
            "id":format!("part{i}"),"mode":"fixed","shape":{"kind":"compound","parts":vec![
                json!({"shape":{"kind":"sphere","radius":0.2},"position":[0,0,0]});16
            ]}
        })).collect::<Vec<_>>()});
        source
    }
    run(&serde_json::to_vec(&fixture(64)).unwrap()).unwrap();
    let error = run(&serde_json::to_vec(&fixture(65)).unwrap())
        .unwrap_err()
        .to_string();
    assert!(
        error.contains("Native collision proxy budget exceeded (1024)"),
        "{error}"
    );
}

#[test]
fn prismatic_rejects_bad_limits_axes_endpoints_and_reference_frames() {
    const SLIDE: &[u8] =
        include_bytes!("../../../web/examples/native-conformance/prismatic-joint.json");
    for (field, value) in [
        ("limits", json!(null)),
        ("limits", json!([0.1, 0.7])),
        ("limits", json!([0, 0.0001])),
        ("limits", json!([-0.4, 101])),
        ("limits", json!([0.7, -0.4])),
        ("axis", json!([0, 0.9, 0])),
        ("axis", json!([0, 0, 0])),
        ("axisA", json!([0, 1, 0])),
        ("anchorB", json!([0, 0, 0.01])),
        ("motor", json!(true)),
    ] {
        let mut d: Value = serde_json::from_slice(SLIDE).unwrap();
        d["world"]["simulation"]["joints"][0][field] = value;
        let error = run(&serde_json::to_vec(&d).unwrap())
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("prismatic joint") || error.contains("invalid native fixture"),
            "{field}: {error}"
        );
    }
    for (path, value) in [
        ("/world/scene/nodes/1/rotation", json!([89, 0, 0])),
        ("/world/simulation/bodies/0/mode", json!("kinematic")),
        ("/world/simulation/bodies/1/mode", json!("fixed")),
    ] {
        let mut d: Value = serde_json::from_slice(SLIDE).unwrap();
        *d.pointer_mut(path).unwrap() = value;
        assert!(
            run(&serde_json::to_vec(&d).unwrap())
                .unwrap_err()
                .to_string()
                .contains("prismatic joint"),
            "{path}"
        );
    }
}

#[test]
fn sensors_validate_shape_endpoint_flags_budget_and_transit() {
    // Fixture body 2 is a fixed box; 0 is dynamic.
    for (value, message) in [
        (json!(false), "fixed primitive"),
        (json!(null), "expected a boolean"),
        (json!("yes"), "expected a boolean"),
    ] {
        rejected(
            |d| d["world"]["simulation"]["bodies"][2]["sensor"] = value,
            message,
        );
    }
    rejected(
        |d| d["world"]["simulation"]["bodies"][0]["sensor"] = json!(true),
        "fixed primitive",
    );
    rejected(
        |d| {
            d["world"]["simulation"]["bodies"][2]["shape"] =
                json!({"kind":"compound","parts":[{"shape":{"kind":"sphere","radius":0.2}}]});
            d["world"]["simulation"]["bodies"][2]["sensor"] = json!(true);
        },
        "fixed primitive",
    );
    rejected(
        |d| {
            let b = &mut d["world"]["simulation"]["bodies"][2];
            b["sensor"] = json!(true);
            b["transit"] = json!("kinematic-sphere");
        },
        "unknown field",
    );
    rejected(
        |d| {
            let world = &mut d["world"]["simulation"];
            world["bodies"][2]["sensor"] = json!(true);
            let id = world["bodies"][2]["id"].clone();
            world["joints"] = json!([{"a":id,"b":"ball","anchorA":[0,0,0],"anchorB":[0,0,0]}]);
        },
        "sensor may not be a joint endpoint",
    );
}

#[test]
fn native_sensor_caps_bound_admission_and_complete_trace_size() {
    let shape = json!({"kind":"sphere","radius":0.2});
    let mut nodes = Vec::new();
    let mut bodies = Vec::new();
    let mut paths = Vec::new();
    let n_scene = |id: &str, x: f64| json!({"id":id,"position":[x,2,0],"primitive":shape});
    for n in 0..16 {
        let id = format!("zone-{n}");
        nodes.push(n_scene(&id, 0.));
        bodies.push(json!({"id":id,"mode":"fixed","sensor":true,"shape":shape}));
    }
    for n in 0..17 {
        let id = format!("probe-{n}");
        nodes.push(n_scene(&id, 1.));
        bodies.push(json!({"id":id,"mode":"kinematic","shape":shape}));
        let keys: Vec<_> = (0..256)
            .map(|tick| json!({"tick":tick,"position":[1 - tick % 2,2,0]}))
            .collect();
        paths.push(json!({"id":id,"keys":keys}));
    }
    let mut d = json!({"format":"this-3d.native-conformance/1","ticks":1,"world":{
        "format":"this.world/1","scene":{"version":"2","nodes":nodes},
        "simulation":{"gravity":[0,0,0],"bodies":bodies,"paths":paths}
    }});
    let run_doc = |doc: &Value| run(&serde_json::to_vec(doc).unwrap());
    let one = serde_json::to_value(run_doc(&d).unwrap()).unwrap();
    assert_eq!(
        one["frames"][0]["sensorEvents"].as_array().unwrap().len(),
        16 * 17
    );
    d["ticks"] = json!(255);
    let error = run_doc(&d).unwrap_err().to_string();
    assert!(error.contains("sensor-event budget"), "{error}");
    d["world"]["scene"]["nodes"]
        .as_array_mut()
        .unwrap()
        .push(n_scene("zone-extra", 0.));
    d["world"]["simulation"]["bodies"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"zone-extra","mode":"fixed","sensor":true,"shape":shape}));
    let error = run_doc(&d).unwrap_err().to_string();
    assert!(error.contains("sensor budget"), "{error}");
}

#[test]
fn classic_sensor_free_trace_omits_the_new_field() {
    let trace = serde_json::to_value(run(FIXTURE).unwrap()).unwrap();
    for frame in trace["frames"].as_array().unwrap() {
        assert!(frame.get("sensorEvents").is_none());
    }
}

#[test]
fn native_ray_queries_are_bounded_and_fail_closed() {
    let ray = json!({"id":"query","tick":0,"origin":[0,3,0],"direction":[0,-1,0],"maxDistance":20});
    for (field, value) in [
        ("id", json!("")),
        ("tick", json!(121)),
        ("origin", json!([10001, 0, 0])),
        ("direction", json!([0, 0, 0])),
        ("direction", json!([1e-10, 0, 0])),
        ("maxDistance", json!(0.)),
        ("maxDistance", json!(10000.1)),
    ] {
        rejected(
            |d| {
                let mut malformed = ray.clone();
                malformed[field] = value;
                d["rays"] = json!([malformed]);
            },
            "Invalid or duplicate native ray",
        );
    }
    rejected(
        |d| d["rays"] = json!([ray, ray]),
        "Invalid or duplicate native ray",
    );
    rejected(
        |d| d["rays"] = json!(vec![ray.clone(); 65]),
        "ray query budget",
    );
    rejected(
        |d| {
            let mut malformed = ray.clone();
            malformed["unrecognized"] = json!(true);
            d["rays"] = json!([malformed]);
        },
        "unknown field",
    );

    let mut admitted = document();
    admitted["rays"] = json!(
        (0..64)
            .map(|i| {
                let mut query = ray.clone();
                query["id"] = json!(format!("ray-{i:02}"));
                query
            })
            .collect::<Vec<_>>()
    );
    let trace =
        serde_json::to_value(run(&serde_json::to_vec(&admitted).unwrap()).unwrap()).unwrap();
    assert_eq!(trace["rays"].as_array().unwrap().len(), 64);
}

#[test]
fn omitting_rays_and_using_an_empty_query_list_leave_trace_identical() {
    let mut d = document();
    d["rays"] = json!([]);
    let a = serde_json::to_vec(&run(FIXTURE).unwrap()).unwrap();
    let b = serde_json::to_vec(&run(&serde_json::to_vec(&d).unwrap()).unwrap()).unwrap();
    assert_eq!(a, b);
}

#[test]
fn native_sphere_overlaps_are_bounded_and_fail_closed() {
    let probe = json!({"id":"query","tick":0,"center":[0,3,0],"radius":1});
    for (field, value) in [
        ("id", json!("")),
        ("tick", json!(121)),
        ("center", json!([10001, 0, 0])),
        ("radius", json!(0.0009)),
        ("radius", json!(10000.1)),
        ("maxHits", json!(0)),
        ("maxHits", json!(257)),
        ("excludeBodyIds", json!(["not-in-fixture"])),
    ] {
        rejected(
            |d| {
                let mut malformed = probe.clone();
                malformed[field] = value;
                d["overlapSpheres"] = json!([malformed]);
            },
            "Invalid or duplicate native sphere overlap",
        );
    }
    rejected(
        |d| {
            let id = d["world"]["simulation"]["bodies"][0]["id"].clone();
            let mut malformed = probe.clone();
            malformed["excludeBodyIds"] = json!([id, id]);
            d["overlapSpheres"] = json!([malformed]);
        },
        "Invalid or duplicate native sphere overlap",
    );
    rejected(
        |d| d["overlapSpheres"] = json!([probe, probe]),
        "Invalid or duplicate native sphere overlap",
    );
    rejected(
        |d| d["overlapSpheres"] = json!(vec![probe.clone(); 65]),
        "sphere overlap query budget",
    );
    for (key, value, message) in [
        ("unexpected", json!(true), "unknown field"),
        ("mode", json!(null), "expected value"),
    ] {
        rejected(
            |d| {
                let mut malformed = probe.clone();
                malformed[key] = value.clone();
                d["overlapSpheres"] = json!([malformed]);
            },
            message,
        );
    }
    let mut admitted = document();
    admitted["overlapSpheres"] = json!([]);
    assert_eq!(
        serde_json::to_vec(&run(FIXTURE).unwrap()).unwrap(),
        serde_json::to_vec(&run(&serde_json::to_vec(&admitted).unwrap()).unwrap()).unwrap()
    );
    admitted["overlapSpheres"] = json!(
        (0..64)
            .rev()
            .map(|i| {
                let mut query = probe.clone();
                query["id"] = json!(format!("probe-{i:02}"));
                query
            })
            .collect::<Vec<_>>()
    );
    let trace =
        serde_json::to_value(run(&serde_json::to_vec(&admitted).unwrap()).unwrap()).unwrap();
    let samples = trace["overlapSpheres"].as_array().unwrap();
    assert_eq!(samples.len(), 64);
    assert_eq!(samples[0]["id"], "probe-00");
    assert_eq!(samples[63]["id"], "probe-63");
}

#[test]
fn native_sphere_sweeps_are_bounded_and_fail_closed() {
    let probe = json!({"id":"query","tick":0,"center":[0,3,0],"radius":1,"direction":[0,-1,0],"maxDistance":2});
    for (field, value) in [
        ("id", json!("")),
        ("tick", json!(121)),
        ("center", json!([10001, 0, 0])),
        ("radius", json!(0.0009)),
        ("radius", json!(10000.1)),
        ("direction", json!([0, 0, 0])),
        ("direction", json!([0, 1e-10, 0])),
        ("direction", json!([0, 10001, 0])),
        ("maxDistance", json!(0)),
        ("maxDistance", json!(10000.1)),
        ("excludeBodyIds", json!(["not-in-fixture"])),
    ] {
        rejected(
            |d| {
                let mut query = probe.clone();
                query[field] = value;
                d["sweepSpheres"] = json!([query]);
            },
            "Invalid or duplicate native sphere sweep",
        );
    }
    rejected(
        |d| d["sweepSpheres"] = json!([probe, probe]),
        "Invalid or duplicate native sphere sweep",
    );
    rejected(
        |d| d["sweepSpheres"] = json!(vec![probe.clone(); 65]),
        "sphere sweep query budget",
    );
    rejected(
        |d| {
            let id = d["world"]["simulation"]["bodies"][0]["id"].clone();
            let mut query = probe.clone();
            query["excludeBodyIds"] = json!([id, id]);
            d["sweepSpheres"] = json!([query]);
        },
        "Invalid or duplicate native sphere sweep",
    );
    rejected(
        |d| {
            let mut q = probe.clone();
            q["unexpected"] = json!(0);
            d["sweepSpheres"] = json!([q]);
        },
        "unknown field",
    );
    let mut admitted = document();
    admitted["sweepSpheres"] = json!([]);
    assert_eq!(
        serde_json::to_vec(&run(FIXTURE).unwrap()).unwrap(),
        serde_json::to_vec(&run(&serde_json::to_vec(&admitted).unwrap()).unwrap()).unwrap()
    );
    admitted["sweepSpheres"] = json!(
        (0..64)
            .rev()
            .map(|i| {
                let mut q = probe.clone();
                q["id"] = json!(format!("probe-{i:02}"));
                q
            })
            .collect::<Vec<_>>()
    );
    let trace =
        serde_json::to_value(run(&serde_json::to_vec(&admitted).unwrap()).unwrap()).unwrap();
    let samples = trace["sweepSpheres"].as_array().unwrap();
    assert_eq!(samples.len(), 64);
    assert_eq!(samples[0]["id"], "probe-00");
    assert_eq!(samples[63]["id"], "probe-63");
}

#[test]
fn explicit_cylinder_shape_rejects_bad_dimensions_and_visual_spelling() {
    for shape in [
        json!({"kind":"cylinder","radius":0.0009,"halfHeight":1}),
        json!({"kind":"cylinder","radius":1,"halfHeight":100.1}),
        json!({"kind":"cylinder","radius":1,"halfHeight":1,"halfExtents":[1,1,1]}),
        json!({"kind":"cylinder","radius":1,"height":2}),
    ] {
        rejected(
            |d| d["world"]["simulation"]["bodies"][0]["shape"] = shape,
            "native",
        );
    }
}
