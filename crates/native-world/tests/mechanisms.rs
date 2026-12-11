//! Mechanism qualification through the native adapter's real parser, solver and pose trace.
//! Measurements are inferred from poses, not Rapier's internal velocities or joint impulses.
use serde::Deserialize;
use serde_json::{Value, json};
use std::f64::consts::PI;
use this_3d_native_world::run;

const HZ: f64 = 60.0;
const G: f64 = 9.81;
const Z: [f64; 3] = [0., 0., 1.];

fn hinge() -> Value {
    json!({"kind":"revolute","a":"base","b":"bob","axisA":Z,"axisB":Z,"anchorA":Z,"anchorB":[0,0,0]})
}

fn slider(axis: [f64; 3]) -> Value {
    json!({"kind":"prismatic","a":"base","b":"bob","axis":axis,"anchorA":Z,"anchorB":[0,0,0]})
}

fn fixture(ticks: u32, joint: Value) -> Value {
    let ball = json!({"kind":"sphere","radius":0.1});
    json!({"format":"this-3d.native-mechanisms/1","ticks":ticks,"world":{
        "format":"this.world/1","scene":{"version":"2","nodes":[
            {"id":"base","position":[0,10,0],"primitive":ball},
            {"id":"bob","position":[0,10,1],"primitive":ball}
        ]},"simulation":{"gravity":[0,0,0],"bodies":[
            {"id":"base","mode":"fixed","shape":ball},
            {"id":"bob","mode":"dynamic","shape":ball,"density":1000}
        ],"joints":[joint]}}})
}

#[derive(Deserialize)]
struct Trace {
    frames: Vec<Frame>,
}
#[derive(Deserialize)]
struct Frame {
    tick: usize,
    poses: Vec<Option<Pose>>,
}
#[derive(Deserialize)]
struct Pose {
    id: String,
    position: [f64; 3],
    rotation: [f64; 4],
}

fn track(fixture: Value) -> Vec<Pose> {
    let trace = run(&serde_json::to_vec(&fixture).unwrap()).unwrap();
    let trace: Trace = serde_json::from_value(serde_json::to_value(trace).unwrap()).unwrap();
    assert_eq!(
        trace.frames.len(),
        fixture["ticks"].as_u64().unwrap() as usize
    );
    trace
        .frames
        .into_iter()
        .enumerate()
        .map(|(i, f)| {
            assert_eq!(f.tick, i + 1);
            f.poses
                .into_iter()
                .flatten()
                .find(|p| p.id == "bob")
                .expect("bob must survive")
        })
        .collect()
}

// The test fixtures rotate only around Z and remain inside (-pi, pi).
fn angle(pose: &Pose) -> f64 {
    let [_, _, z, w] = pose.rotation;
    (2. * z * w).atan2(w * w - z * z)
}

fn close(actual: f64, expected: f64, absolute_tolerance: f64) {
    assert!(
        (actual - expected).abs() <= absolute_tolerance,
        "measured {actual}, expected {expected} ± {absolute_tolerance}"
    );
}

#[test]
fn small_angle_physical_pendulum_period() {
    // Homogeneous sphere held at distance L from the fixed pivot. Include its own
    // moment of inertia (2/5 m r²); a point-mass oracle is wrong by almost 5%.
    let (length, radius, theta): (f64, f64, f64) = (1., 0.5, 0.15);
    let mut joint = hinge();
    joint["anchorB"] = json!([0, length, 0]);
    let mut doc = fixture(500, joint);
    doc["world"]["scene"]["nodes"][1]["position"] =
        json!([length * theta.sin(), 10. - length * theta.cos(), 1.]);
    doc["world"]["scene"]["nodes"][1]["quaternion"] =
        json!([0., 0., (theta / 2.).sin(), (theta / 2.).cos()]);
    doc["world"]["simulation"]["gravity"] = json!([0., -G, 0.]);
    doc["world"]["simulation"]["bodies"][1]["shape"]["radius"] = json!(radius);
    let poses = track(doc);
    let mut crossings = Vec::new();
    for (i, pair) in poses.windows(2).enumerate() {
        let (a, b) = (pair[0].position[0], pair[1].position[0]);
        if a >= 0. && b < 0. {
            crossings.push(((i + 1) as f64 + a / (a - b)) / HZ);
        }
    }
    assert!(
        crossings.len() >= 3,
        "negative-going crossings: {crossings:?}"
    );
    let expected = 2. * PI * ((length * length + 0.4 * radius * radius) / (G * length)).sqrt();
    let measured = (crossings.last().unwrap() - crossings[0]) / (crossings.len() - 1) as f64;
    eprintln!("pendulum: T={measured:.8} s, T0={expected:.8} s, crossings={crossings:?}");
    // Small-angle (O(theta²)) approximation, 60 Hz integration, f32 poses.
    close(measured, expected, expected * 0.01);
}

#[test]
fn inclined_slider_acceleration_and_travel_stop() {
    let (s, c) = (PI / 6.).sin_cos();
    let mut joint = slider([c, -s, 0.]);
    joint["options"] = json!({"limits":[-1.,3.]});
    let mut doc = fixture(150, joint);
    doc["world"]["simulation"]["gravity"] = json!([0., -G, 0.]);
    let poses = track(doc);
    let travel = |p: &Pose| c * p.position[0] - s * (p.position[1] - 10.);
    // A second difference rejects both the initial-position and integrator phase offsets.
    let acceleration =
        (travel(&poses[44]) - 2. * travel(&poses[29]) + travel(&poses[14])) / (15. / HZ).powi(2);
    let stop = travel(poses.last().unwrap());
    eprintln!(
        "slider: a={acceleration:.8} m/s², g sin(theta)={:.8} m/s², stop={stop:.8} m",
        G * s
    );
    close(acceleration, G * s, 0.005);
    for p in &poses {
        close(s * p.position[0] + c * (p.position[1] - 10.), 0., 0.001);
        close(p.position[2], 1., 0.001);
        close(p.rotation[3].abs(), 1., 0.0001);
        assert!(travel(p) <= 3.02);
    }
    close(stop, 3., 0.01);
}

#[test]
fn slow_hinge_motor_keeps_driving_beyond_sleep_timeout() {
    let mut j = hinge();
    j["options"] = json!({"motor":{"velocity":0.05,"damping":50.,"maxForce":10.}});
    let p = track(fixture(360, j));
    // Last second of a 6 s trace: a sub-threshold body left asleep reports zero.
    let omega = angle(&p[359]) - angle(&p[299]);
    eprintln!("slow motor: angular speed between ticks 300–360 = {omega:.8} rad/s (target 0.05)");
    close(omega, 0.05, 0.002);
}

#[test]
fn driven_hinge_reaches_speed_then_respects_both_stops() {
    for sign in [-1., 1.] {
        let mut j = hinge();
        j["options"] =
            json!({"limits":[-0.8,0.8],"motor":{"velocity":sign,"damping":50.,"maxForce":10.}});
        let poses = track(fixture(180, j));
        let omega = (angle(&poses[23]) - angle(&poses[11])) / (12. / HZ);
        let end = angle(poses.last().unwrap());
        let peak = poses.iter().map(|p| sign * angle(p)).fold(0., f64::max);
        eprintln!(
            "hinge: omega={omega:.8} rad/s (target {sign}), stop={end:.8} rad, peak={peak:.8} rad"
        );
        close(omega, sign, 0.02);
        close(end, sign * 0.8, 0.015);
        assert!(peak < 0.82, "stop overshoot {peak}");
    }
}

#[test]
fn slider_motor_force_cap_accelerates_known_mass() {
    // Homogeneous sphere: this checks Newtons, not an uncalibrated per-tick impulse.
    let force = 2.;
    let mass = 1000. * 4. * PI * 0.1_f64.powi(3) / 3.;
    let mut j = slider([1., 0., 0.]);
    j["options"] = json!({"motor":{"velocity":5.,"damping":100.,"maxForce":force}});
    let poses = track(fixture(60, j));
    let x = |i: usize| poses[i].position[0];
    let a = (x(59) - 2. * x(39) + x(19)) / (20. / HZ).powi(2);
    eprintln!("capped slider: a={a:.8} m/s², F/m={:.8} m/s²", force / mass);
    close(a, force / mass, 0.005);
}

#[test]
fn slider_position_servo_reaches_target() {
    let mut j = slider([1., 0., 0.]);
    j["options"] = json!({"motor":{"position":1.5,"stiffness":200.,"damping":60.,"maxForce":500.}});
    let p = track(fixture(360, j));
    let end = p.last().unwrap().position[0];
    eprintln!("position servo: end={end:.8} m, target=1.50000000 m");
    close(end, 1.5, 0.01);
}

#[test]
fn linked_contacts_can_block_travel_or_allow_passage() {
    for enabled in [true, false] {
        let mut j = slider([1., 0., 0.]);
        j["anchorA"] = json!([0.7, 0., 0.]);
        j["options"] =
            json!({"limits":[-1.,0.],"motor":{"velocity":-1.,"damping":20.,"maxForce":10.}});
        // Omission tests the compatibility default: contacts on.
        if !enabled {
            j["options"]["contacts"] = json!(false);
        }
        let mut doc = fixture(240, j);
        doc["world"]["scene"]["nodes"][1]["position"] = json!([0.7, 10., 0.]);
        let p = track(doc);
        let end = p.last().unwrap().position[0];
        eprintln!("linked contacts={enabled}: bob x={end:.8} m");
        close(end, if enabled { 0.2 } else { -0.3 }, 0.015);
    }
}

#[test]
fn invalid_options_and_slider_frames_are_not_silently_simulated() {
    for bad_options in [
        json!({"limits":[1.,-1.]}),
        json!({"limits":[0.]}),
        json!({"motor":{"velocity":1.,"position":0.,"damping":20.}}),
        json!({"motor":{"position":1.,"damping":20.}}),
        json!({"motor":{"velocity":1.,"damping":-1.}}),
        json!({"motor":{"velocity":1.,"damping":20.,"maxForce":-5.}}),
        json!({"motor":{"velocity":1.,"damping":0.,"maxForce":-1.}}),
        json!({"motor":{"position":1.,"stiffness":1e-40,"damping":0.}}),
        json!({"motor":{"velocity":1e300,"damping":20.}}),
        json!({"contacts":null}),
        json!({"unexpected":true}),
    ] {
        let mut j = slider([1., 0., 0.]);
        j["options"] = bad_options;
        let f = fixture(1, j);
        assert!(
            run(&serde_json::to_vec(&f).unwrap()).is_err(),
            "accepted {f}"
        );
    }
    for (field, val) in [
        ("axis", json!([0., 0., 0.])),
        ("axis", json!([2., 0., 0.])),
        ("anchorB", json!([0., 1., 0.])),
        ("b", json!("base")),
    ] {
        let mut j = slider([1., 0., 0.]);
        j[field] = val;
        let f = fixture(1, j);
        assert!(
            run(&serde_json::to_vec(&f).unwrap()).is_err(),
            "accepted {f}"
        );
    }
    // A roll about the axis leaves the directions aligned but twists the two slider frames.
    let mut f = fixture(1, slider([1., 0., 0.]));
    f["world"]["scene"]["nodes"][1]["quaternion"] = json!([0.5_f64.sin(), 0., 0., 0.5_f64.cos()]);
    assert!(
        run(&serde_json::to_vec(&f).unwrap()).is_err(),
        "accepted mismatched slider frames"
    );
}

#[test]
fn hinge_motor_torque_cap_accelerates_known_inertia() {
    // Rotation is about the sphere's centre, so no parallel-axis correction here.
    let radius = 0.1_f64;
    let mass = 1000. * 4. * PI * radius.powi(3) / 3.;
    let inertia = 0.4 * mass * radius.powi(2);
    let torque = 0.02;
    let mut j = hinge();
    j["options"] = json!({"motor":{"velocity":5.,"damping":100.,"maxForce":torque}});
    let p = track(fixture(60, j));
    let alpha = (angle(&p[59]) - 2. * angle(&p[39]) + angle(&p[19])) / (20. / HZ).powi(2);
    eprintln!(
        "capped hinge: alpha={alpha:.8} rad/s², torque/I={:.8} rad/s²",
        torque / inertia
    );
    close(alpha, torque / inertia, 0.01);
}

#[test]
fn rotated_hinge_zero_is_the_authored_mounting_pose() {
    // The local Z axes already agree in world space, but there is a 0.7 rad
    // initial twist between the two bodies. Coordinates must start at zero,
    // not inherit that twist from the solver's independently chosen bases.
    let mut j = hinge();
    j["options"] = json!({"limits":[-0.1,0.3],
        "motor":{"velocity":1.,"damping":50.,"maxForce":10.}});
    let mut f = fixture(180, j);
    let initial = 1.1_f64;
    for (node, yaw) in [(0, 0.4_f64), (1, initial)] {
        f["world"]["scene"]["nodes"][node]["quaternion"] =
            json!([0., 0., (yaw / 2.).sin(), (yaw / 2.).cos()]);
    }
    let p = track(f);
    let turn = angle(p.last().unwrap()) - initial;
    eprintln!("rotated hinge: relative travel from authored pose={turn:.8} rad (stop +0.3)");
    close(turn, 0.3, 0.01);
    assert!(
        p.iter()
            .all(|p| (-0.005..=0.31).contains(&(angle(p) - initial)))
    );
}

#[test]
fn mechanisms_are_opt_in_and_the_trace_echoes_the_contract() {
    let mut configured = hinge();
    configured["options"] = json!({"limits":[-0.5,0.5]});
    for j in [slider([1., 0., 0.]), configured] {
        let mut f = fixture(1, j);
        let trace = run(&serde_json::to_vec(&f).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(trace).unwrap()["format"],
            "this-3d.native-mechanisms/1"
        );
        f["format"] = json!("this-3d.native-conformance/1");
        assert!(
            run(&serde_json::to_vec(&f).unwrap()).is_err(),
            "v1 silently accepted {f}"
        );
    }
}
