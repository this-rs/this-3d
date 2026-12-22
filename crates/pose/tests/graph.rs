//! What a native host gets from a document of the web package. Every expected
//! value is worked out here by hand, or is what the web package prints.

use std::f64::consts::PI;
use this_3d_pose::{
    BonePose, Entry, GraphState, Layer, Pose, PoseGraph, Quat, blend_poses, resolve_rig_pose,
};

/// An arm that turns in a plane: its angle is all there is to know.
const ARM: &str = r#"{"format":"this.pose-graph/1",
 "rig":{"bones":[{"name":"arm"},{"name":"hand","parent":"arm","rest":{"position":[1,0,0]}}]},
 "clips":{
  "idle":{"length":1,"keys":[{"tick":0,"pose":{"arm":{"rotation":[0,0,0,1]}}}]},
  "wave":{"length":40,"loop":true,"keys":[{"tick":0,"pose":{"arm":{"rotation":[0,0,0,1]}}},{"tick":20,"pose":{"arm":{"rotation":[0,0,0.6,0.8]}}},{"tick":40,"pose":{"arm":{"rotation":[0,0,0,1]}}}]},
  "hit":{"length":10,"keys":[{"tick":0,"pose":{"arm":{"rotation":[0,0,1,0]}}},{"tick":10,"pose":{"arm":{"rotation":[0,0,0.6,0.8]}}}]}},
 "parameters":{"speed":{"default":0,"min":0,"max":4,"smooth":5}},
 "events":["hit"],
 "states":{"stand":{"clip":"idle"},"go":{"clip":"wave"},"strike":{"clip":"hit"}},
 "initial":"stand",
 "transitions":[
  {"from":"*","to":"strike","ticks":4,"when":[{"event":"hit"}],"restart":true},
  {"from":"stand","to":"go","ticks":10,"ease":"smooth","when":[{"parameter":"speed","above":2}]},
  {"from":"strike","to":"stand","ticks":5,"atEnd":true}]}"#;

fn angle(pose: &Pose) -> f64 {
    let q = pose.get("arm").unwrap().rotation.unwrap();
    2.0 * q[2].atan2(q[3])
}
fn close(a: f64, b: f64, what: &str) {
    assert!((a - b).abs() < 1e-12, "{what}: {a} for {b}");
}
/// The states from tick 0 to `ticks`, the arm struck on those of `hits`.
fn run(graph: &PoseGraph, speed: f64, hits: &[u32], ticks: u32) -> Vec<GraphState> {
    let mut states = vec![graph.initial()];
    for tick in 1..=ticks {
        let events: &[&str] = if hits.contains(&tick) { &["hit"] } else { &[] };
        let next = graph.advance(&states[tick as usize - 1], &[("speed", speed)], events);
        states.push(next.unwrap());
    }
    states
}

#[test]
fn a_document_of_the_web_package_plays_the_same() {
    let graph = PoseGraph::read(ARM).unwrap();
    // As `admitPoseGraph` and `encodeGraphState` print them in Node 22.
    assert_eq!(graph.signature(), "01ea3e6ecd9ff54e");
    let states = run(&graph, 4.0, &[9], 40);
    assert_eq!(
        graph.encode(&states[12]).unwrap(),
        concat!(
            r#"{"graph":"01ea3e6ecd9ff54e","tick":12,"state":"strike","since":9,"fade":{"ticks":4,"ease":"linear","#,
            r#""from":{"state":"go","since":4,"fade":{"ticks":10,"ease":"smooth","from":{"state":"stand","since":0,"fade":null}}}},"#,
            r#""smoothed":{"speed":3.725122093056}}"#
        )
    );
    // By hand. The speed goes a fifth of the way on each tick: 4·(1 − 0.8ⁿ) passes 2 on the fourth. Two fades are then
    // under way at tick 12: from rest to the wave, 8 ticks of 10, eased; and from there to the blow, 3 of 4.
    let a = 2.0 * 0.6_f64.atan2(0.8);
    let eased = 0.8 * 0.8 * (3.0 - 2.0 * 0.8);
    let going = eased * (0.4 * a);
    let blow = PI + 0.3 * (a - PI);
    let posed = graph.pose(&states[12], &[], None).unwrap();
    close(angle(&posed.pose), going + 0.75 * (blow - going), "tick 12");
    assert_eq!((posed.state.as_str(), posed.elapsed), ("strike", 3));
    let fade = posed.transition.unwrap();
    assert_eq!((fade.from.as_deref(), fade.progress), (Some("go"), 0.75));
    // The blow ends ten ticks after it began, and five more bring the arm to rest; from there it goes on.
    let names: Vec<_> = [18, 19, 20]
        .map(|tick| graph.pose(&states[tick], &[], None).unwrap().state)
        .to_vec();
    assert_eq!(names, ["strike", "stand", "go"]);
    // The hand is where the arm points.
    let world = resolve_rig_pose(graph.rig(), &posed.pose).unwrap();
    let hand = world.get("hand").unwrap().position.unwrap();
    close(hand[0], angle(&posed.pose).cos(), "hand, x");
    close(hand[1], angle(&posed.pose).sin(), "hand, y");
}

#[test]
fn a_state_goes_through_its_text_and_a_journal_rebuilds_it() {
    let graph = PoseGraph::read(ARM).unwrap();
    let states = run(&graph, 4.0, &[9, 12], 60);
    // Struck again while struck: the blow starts anew, from itself.
    let again = graph.pose(&states[13], &[], None).unwrap();
    assert_eq!((again.state.as_str(), again.elapsed), ("strike", 1));
    let mut state = graph.decode(&graph.encode(&states[13]).unwrap()).unwrap();
    assert_eq!(state, states[13]);
    while state.tick() < 60 {
        state = graph.advance(&state, &[("speed", 4.0)], &[]).unwrap();
    }
    assert_eq!(state, states[60]);
    let hit = |tick| Entry {
        tick,
        parameters: None,
        events: vec!["hit".into()],
    };
    let first = Entry {
        tick: 1,
        parameters: Some(vec![("speed".into(), 4.0)]),
        events: vec![],
    };
    assert_eq!(graph.replay(&[first, hit(9), hit(12)], 60).unwrap(), state);
}

#[test]
fn gaits_matched_in_phase_do_not_slide() {
    // A foot on the ground for half a cycle, seen from the hips: back at a steady pace, then forward through the air.
    let gait = |length: u32, stride: f64| {
        let place = |k: u32| [0.5, 0.0, -0.5, 0.0, 0.5][k as usize] * stride;
        let keys: Vec<_> = (0..5)
            .map(|k| {
                let lift = if k == 3 { 0.2 } else { 0.0 };
                format!(
                    r#"{{"tick":{},"pose":{{"foot":{{"position":[{},{lift},0]}}}}}}"#,
                    k * length / 4,
                    place(k)
                )
            })
            .collect();
        format!(
            r#"{{"length":{length},"loop":true,"keys":[{}]}}"#,
            keys.join(",")
        )
    };
    let slide = |sync: &str| {
        let graph = PoseGraph::read(&format!(
            r#"{{"format":"this.pose-graph/1","rig":{{"bones":[{{"name":"foot"}}]}},"clips":{{"walk":{},"run":{}}},
            "parameters":{{"pace":{{"default":0.5,"min":0,"max":1}}}},"initial":"move",
            "states":{{"move":{{"blend":{{"parameter":"pace","samples":[{{"at":0,"clip":"walk"}},{{"at":1,"clip":"run"}}]{sync}}}}}}}}}"#,
            gait(40, 1.2),
            gait(24, 2.0)
        ))
        .unwrap();
        // Halfway between the two: a cycle of 32 ticks and a stride of 1.6 m, half a cycle on the ground.
        let (cycle, stride) = (32, 1.6);
        let mut state = graph.initial();
        let foot = |state: &GraphState| {
            let posed = graph.pose(state, &[], None).unwrap();
            posed.pose.get("foot").unwrap().position.unwrap()[0]
        };
        let mut worst: f64 = 0.0;
        for tick in 1..=320 {
            let before = foot(&state);
            state = graph.advance(&state, &[], &[]).unwrap();
            if (tick - 1) % cycle < cycle / 2 {
                let body = 2.0 * stride / f64::from(cycle);
                worst = worst.max((foot(&state) - before + body).abs());
            }
        }
        worst
    };
    let (matched, loose) = (slide(r#","sync":true"#), slide(""));
    println!("largest slide in a tick: {matched:e} m in phase, {loose:.2} m on one count of ticks");
    assert!(matched < 1e-12);
    assert!(loose > 0.05);
}

#[test]
fn a_turn_about_three_axes_lands_on_whole_fractions() {
    // About (1, 2, 2)/3 by the angle whose half has the sine 4/5: x goes to (−31, 208, −80)/225, and halfway there to
    // (29, 28, −20)/45. Worked out on paper.
    let turn = |q: Quat| {
        let bone = BonePose {
            rotation: Some(q),
            ..BonePose::default()
        };
        Pose(vec![("arm".into(), bone)])
    };
    let whole = turn([4.0 / 15.0, 8.0 / 15.0, 8.0 / 15.0, 0.6]);
    let graph = PoseGraph::read(ARM).unwrap();
    let hand = |weight: f64| {
        let layer = Layer {
            pose: whole.clone(),
            weight: Some(weight),
            ..Layer::default()
        };
        let pose = blend_poses(&turn([0.0, 0.0, 0.0, 1.0]), &[layer], None).unwrap();
        let world = resolve_rig_pose(graph.rig(), &pose).unwrap();
        world.get("hand").unwrap().position.unwrap()
    };
    for (at, expected) in hand(1.0)
        .iter()
        .zip([-31.0 / 225.0, 208.0 / 225.0, -80.0 / 225.0])
    {
        close(*at, expected, "the whole turn");
    }
    for (at, expected) in hand(0.5)
        .iter()
        .zip([29.0 / 45.0, 28.0 / 45.0, -20.0 / 45.0])
    {
        close(*at, expected, "half of it");
    }
}

#[test]
fn what_does_not_hold_together_is_refused_with_the_place_of_the_fault() {
    let refused = |from: &str, to: &str, reason: &str| {
        assert_eq!(ARM.matches(from).count(), 1, "{from}");
        let error = PoseGraph::read(&ARM.replace(from, to)).unwrap_err();
        assert_eq!(error.to_string(), format!("pose-graph: {reason}"));
    };
    refused(
        r#""clip":"wave""#,
        r#""clip":"jump""#,
        "graph.states.go.clip: unknown clip",
    );
    refused(
        r#""above":2"#,
        r#""above":2,"below":3"#,
        "graph.transitions[1].when[0]: expected exactly one finite bound, above or below",
    );
    refused(
        "[0,0,1,0]",
        "[0,0,1,1]",
        "graph.clips.hit.keys[0].pose.arm.rotation: expected a unit quaternion",
    );
    refused(
        r#""parent":"arm""#,
        r#""parent":"hand""#,
        "graph.rig.bones[1].parent: a parent is listed before its children",
    );
    let graph = PoseGraph::read(ARM).unwrap();
    let told =
        |result: Result<GraphState, this_3d_pose::PoseError>| result.unwrap_err().to_string();
    let first = graph.initial();
    assert_eq!(
        told(graph.advance(&first, &[("pace", 1.0)], &[])),
        "pose-graph: parameters.pace: unknown field"
    );
    assert_eq!(
        told(graph.advance(&first, &[], &["jump"])),
        "pose-graph: events.jump: unknown event"
    );
    let other = PoseGraph::read(&ARM.replace(r#""smooth":5"#, r#""smooth":6"#)).unwrap();
    assert_eq!(
        told(other.advance(&first, &[], &[])),
        "pose-graph: state.graph: this state belongs to another graph"
    );
}
