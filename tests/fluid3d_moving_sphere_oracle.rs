use this_3d::fluid::StepOptions;
use this_3d::fluid3d::{
    CoupledPhysics, Fields, Grid, MovingSphere, Physics, SphereBody, SphereImpulse,
};

const N: [usize; 3] = [10, 12, 14];
const H: f64 = 0.125;
const DT: f64 = 0.015625;
const DENSITY: f64 = 128.0;
const RADIUS: f64 = 0.269;
const STAGGER_PHASE: [f64; 3] = [0.484375, 0.546875, 0.671875];

fn grid() -> Grid {
    Grid::new(N[0], N[1], N[2], H).unwrap()
}

fn options() -> StepOptions {
    StepOptions {
        tolerance: 1e-11,
        ..Default::default()
    }
}

fn sphere(center: [f64; 3], velocity: [f64; 3], angular_velocity: [f64; 3]) -> MovingSphere {
    MovingSphere {
        center,
        radius: RADIUS,
        relaxation: DT,
        density: DENSITY,
        velocity,
        angular_velocity,
    }
}

type Flow = [Vec<f64>; 3];

fn uniform(g: &Grid, v: [f64; 3]) -> Flow {
    [
        vec![v[0]; g.u_len()],
        vec![v[1]; g.v_len()],
        vec![v[2]; g.w_len()],
    ]
}

fn field([u, v, w]: &mut Flow) -> Fields<'_> {
    Fields { u, v, w }
}

fn index(g: &Grid, c: usize, [i, j, k]: [usize; 3]) -> usize {
    match c {
        0 => g.u_index(i, j, k),
        1 => g.v_index(i, j, k),
        _ => g.w_index(i, j, k),
    }
}

fn cross([a, b, c]: [f64; 3], [x, y, z]: [f64; 3]) -> [f64; 3] {
    [b * z - c * y, c * x - a * z, a * y - b * x]
}

fn points() -> impl Iterator<Item = [usize; 3]> {
    (0..N[2]).flat_map(|z| (0..N[1]).flat_map(move |y| (0..N[0]).map(move |x| [x, y, z])))
}

fn near(a: f64, b: f64, tolerance: f64) {
    assert!(
        (a - b).abs() <= tolerance,
        "{a:e} vs {b:e} (tol {tolerance:e})"
    );
}

fn near_vec(a: [f64; 3], b: [f64; 3], tolerance: f64) {
    for i in 0..3 {
        near(a[i], b[i], tolerance);
    }
}

// Exhaust the entire unique-face lattice, independent of production's
// optimised clipped search box. Compute force as a vector at each face and
// torque by a geometric cross product instead of component index cycling.
fn source_oracle(g: &Grid, s: MovingSphere, flow: [f64; 3]) -> (Flow, SphereImpulse, [usize; 3]) {
    let mut predictor = uniform(g, flow);
    let mut expected = SphereImpulse::default();
    let mut count = [0; 3];
    for q in points() {
        for c in 0..3 {
            let r = core::array::from_fn(|a| {
                let x = q[a] as f64 * H + if a == c { 0.0 } else { H / 2.0 };
                x - s.center[a]
            });
            if r.iter().map(|x| x * x).sum::<f64>() > s.radius * s.radius {
                continue;
            }
            count[c] += 1;
            let target = s.velocity[c] + cross(s.angular_velocity, r)[c];
            let after = (flow[c] + target) / 2.0; // relaxation == dt
            predictor[c][index(g, c, q)] = after;
            let mut reaction = [0.0; 3];
            reaction[c] = DENSITY * H.powi(3) * (flow[c] - after);
            let torque = cross(r, reaction);
            for a in 0..3 {
                expected.linear[a] += reaction[a];
                expected.angular[a] += torque[a];
            }
        }
    }
    // Restore each redundant periodic endpoint before public projection.
    for q in points() {
        for (c, data) in predictor.iter_mut().enumerate() {
            if q[c] == 0 {
                let mut end = q;
                end[c] = N[c];
                data[index(g, c, end)] = data[index(g, c, q)];
            }
        }
    }
    (predictor, expected, count)
}

fn momentum(g: &Grid, flow: &Flow) -> [f64; 3] {
    core::array::from_fn(|c| {
        DENSITY * H.powi(3) * points().map(|q| flow[c][index(g, c, q)]).sum::<f64>()
    })
}

#[test]
fn off_grid_stencils_match_exhaustive_source_and_periodic_projection() {
    let g = grid();
    let fluid = [0.125, -0.1875, 0.0625];
    let velocity = [0.34375, 0.0625, -0.28125];
    let rotation = [0.5, -1.375, 0.75];
    let mut scratch = vec![0.0; g.step_workspace_len()];
    let mut project_scratch = vec![0.0; g.workspace_len()];
    let mut counts = Vec::new();
    let mut max_field: f64 = 0.0;
    for center in [
        STAGGER_PHASE,
        [
            STAGGER_PHASE[0] + H / 8.0,
            STAGGER_PHASE[1],
            STAGGER_PHASE[2],
        ],
        [
            STAGGER_PHASE[0],
            STAGGER_PHASE[1] + H / 4.0,
            STAGGER_PHASE[2] - H / 8.0,
        ],
        [RADIUS + H / 16.0, 0.546875, 0.671875],
        [0.484375, N[1] as f64 * H - RADIUS - H / 16.0, 0.671875],
    ] {
        let s = sphere(center, velocity, rotation);
        let (mut reference, expected, count) = source_oracle(&g, s, fluid);
        counts.push(count);
        let [u, v, w] = &mut reference;
        g.project(u, v, w, &mut project_scratch, options()).unwrap();
        let mut actual = uniform(&g, fluid);
        let (_, receipt) = g
            .step_with_moving_sphere(
                field(&mut actual),
                DT,
                Physics::default(),
                s,
                &mut scratch,
                options(),
            )
            .unwrap();
        near_vec(receipt.linear, expected.linear, 2e-14);
        near_vec(receipt.angular, expected.angular, 2e-15);
        for (a, b) in actual.iter().flatten().zip(reference.iter().flatten()) {
            max_field = max_field.max((a - b).abs());
        }
        let mut dynamic = uniform(&g, fluid);
        let before = momentum(&g, &dynamic);
        let excess_mass = 96.0;
        let inertia = 0.4 * excess_mass * RADIUS.powi(2);
        let mut body = SphereBody {
            sphere: s,
            excess_mass,
        };
        let (_, impulse) = g
            .step_with_sphere_body(
                field(&mut dynamic),
                DT,
                CoupledPhysics::default(),
                &mut body,
                &mut scratch,
                options(),
            )
            .unwrap();
        let after = momentum(&g, &dynamic);
        near_vec(impulse.linear, expected.linear, 2e-14);
        near_vec(impulse.angular, expected.angular, 2e-15);
        near_vec(
            core::array::from_fn(|a| after[a] - before[a]),
            expected.linear.map(|x| -x),
            8e-13,
        );
        near_vec(
            core::array::from_fn(|a| excess_mass * (body.sphere.velocity[a] - velocity[a])),
            expected.linear,
            2e-14,
        );
        near_vec(
            core::array::from_fn(|a| inertia * (body.sphere.angular_velocity[a] - rotation[a])),
            expected.angular,
            2e-15,
        );
        near_vec(
            body.sphere.center,
            core::array::from_fn(|a| center[a] + DT * body.sphere.velocity[a]),
            1e-15,
        );
    }
    assert!(counts.windows(2).any(|p| p[0] != p[1]));
    assert!(max_field < 2e-13);
    eprintln!(
        "off-grid unique-face counts {counts:?}; peak projected field discrepancy {max_field:e} m/s"
    );
}

#[test]
fn lattice_translation_preserves_reaction_and_off_grid_cross_channel_reciprocity() {
    let g = grid();
    let mut scratch = vec![0.0; g.step_workspace_len()];
    let mut evaluate = |center, velocity, spin| {
        let mut actual = uniform(&g, [0.0; 3]);
        let (_, impulse) = g
            .step_with_moving_sphere(
                field(&mut actual),
                DT,
                Physics::default(),
                sphere(center, velocity, spin),
                &mut scratch,
                options(),
            )
            .unwrap();
        (actual, impulse)
    };
    let cell_shift = [1_isize, -1, 2];
    let shifted = core::array::from_fn(|a| STAGGER_PHASE[a] + H * cell_shift[a] as f64);
    let velocity = [0.25, -0.125, 0.0625];
    let spin = [1.25, 0.5, -0.75];
    let (a, ca) = evaluate(STAGGER_PHASE, velocity, spin);
    let (b, cb) = evaluate(shifted, velocity, spin);
    near_vec(ca.linear, cb.linear, 2e-14);
    near_vec(ca.angular, cb.angular, 2e-15);
    for q in points() {
        let shifted_q = core::array::from_fn(|a| {
            (q[a] as isize + cell_shift[a]).rem_euclid(N[a] as isize) as usize
        });
        for c in 0..3 {
            near(a[c][index(&g, c, q)], b[c][index(&g, c, shifted_q)], 2e-13);
        }
    }

    // Discrete off-grid symmetry is not continuum isotropy. A unit
    // translation can create torque, with the reciprocal entry equal to
    // translation reaction under a unit spin, by symmetry of B^T B.
    let mut peak: f64 = 0.0;
    for a in 0..3 {
        let mut translate = [0.0; 3];
        translate[a] = 1.0;
        let (_, p) = evaluate(STAGGER_PHASE, translate, [0.0; 3]);
        for b in 0..3 {
            let mut rotate = [0.0; 3];
            rotate[b] = 1.0;
            let (_, q) = evaluate(STAGGER_PHASE, [0.0; 3], rotate);
            near(p.angular[b], q.linear[a], 2e-15);
            peak = peak.max(p.angular[b].abs());
        }
    }
    assert!(
        peak > 0.001,
        "fixture did not exercise cross-channel response"
    );
    eprintln!("off-grid max translation–spin cross coefficient {peak:e}");
}
