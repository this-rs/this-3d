//! What one pose costs a native host, on the machine that runs this.
//! `cargo test --release -p this-3d-pose --test budget -- --nocapture`

use std::time::Instant;
use this_3d_pose::PoseGraph;

/// A chain of bones, three looping clips that pose each of them, and a blend of two reached by a fade.
fn chain(bones: usize) -> PoseGraph {
    let clip = |length: usize, swing: f64| {
        let keys: Vec<_> = (0..5)
            .map(|k| {
                let turn = std::f64::consts::TAU * k as f64 / 4.0;
                let pose: Vec<_> = (0..bones)
                    .map(|i| {
                        let half = swing * (turn + i as f64 * 0.37).sin() / 2.0;
                        format!(
                            r#""bone{i}":{{"rotation":[0,0,{},{}]}}"#,
                            half.sin(),
                            half.cos()
                        )
                    })
                    .collect();
                format!(
                    r#"{{"tick":{},"pose":{{{}}}}}"#,
                    k * length / 4,
                    pose.join(",")
                )
            })
            .collect();
        format!(
            r#"{{"length":{length},"loop":true,"keys":[{}]}}"#,
            keys.join(",")
        )
    };
    let names: Vec<_> = (0..bones)
        .map(|i| match i {
            0 => r#"{"name":"bone0"}"#.to_owned(),
            _ => format!(r#"{{"name":"bone{i}","parent":"bone{}"}}"#, i - 1),
        })
        .collect();
    PoseGraph::read(&format!(
        r#"{{"format":"this.pose-graph/1","rig":{{"bones":[{}]}},"clips":{{"idle":{},"walk":{},"run":{}}},
        "parameters":{{"speed":{{"default":3,"min":0,"max":8}}}},"initial":"idle",
        "states":{{"idle":{{"clip":"idle"}},"move":{{"blend":{{"parameter":"speed","samples":[{{"at":1,"clip":"walk"}},{{"at":5,"clip":"run"}}]}}}}}},
        "transitions":[{{"from":"idle","to":"move","ticks":3600,"afterTicks":1}}]}}"#,
        names.join(","), clip(48, 0.05), clip(40, 0.5), clip(24, 0.9)
    ))
    .unwrap()
}

#[test]
fn a_pose_grows_with_its_bones_and_no_faster() {
    let cost = |bones: usize| {
        let graph = chain(bones);
        let mut state = graph.initial();
        for _ in 0..7 {
            state = graph.advance(&state, &[], &[]).unwrap();
        }
        // The best of several rounds: a busy machine does not inflate it.
        (0..20)
            .map(|_| {
                let start = Instant::now();
                for _ in 0..50 {
                    std::hint::black_box(graph.pose(&state, &[], None).unwrap());
                }
                start.elapsed().as_secs_f64() * 1e6 / 50.0
            })
            .fold(f64::MAX, f64::min)
    };
    let (few, many) = (cost(64), cost(256));
    println!(
        "one pose fading into a blend of two clips: {few:.1} µs for 64 bones, {many:.1} µs for 256"
    );
    if cfg!(debug_assertions) {
        return;
    }
    assert!(many < 200.0, "256 bones: {many} µs");
    assert!(
        many / few < 6.0,
        "four times the bones for {} times the cost",
        many / few
    );
}
