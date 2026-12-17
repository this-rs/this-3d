use std::f64::consts::PI;
use this_3d_kinematics::{
    Aim, Chain, IDENTITY, IkError, Quat, TwoBone, Vec3, apply_delta, rotate, solve_aim,
    solve_chain, solve_two_bone, world_delta_to_local,
};

/// Small deterministic generator: the corpus is the same on every machine.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }

    fn range(&mut self, min: f64, max: f64) -> f64 {
        min + (max - min) * self.next()
    }

    fn direction(&mut self) -> Vec3 {
        loop {
            let v = [
                self.range(-1.0, 1.0),
                self.range(-1.0, 1.0),
                self.range(-1.0, 1.0),
            ];
            let l = len(v);
            if l > 0.1 && l <= 1.0 {
                return [v[0] / l, v[1] / l, v[2] / l];
            }
        }
    }
}

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn mul(a: Vec3, k: f64) -> Vec3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn scale(a: Vec3, k: f64) -> Vec3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn len(a: Vec3) -> f64 {
    dot(a, a).sqrt()
}

fn finite(values: &[f64]) -> bool {
    values.iter().all(|v| v.is_finite())
}

/// A random limb: two bones of random lengths in a random animated pose.
fn limb(rng: &mut Rng) -> (Vec3, Vec3, Vec3, f64, f64) {
    let root = mul(rng.direction(), rng.range(0.0, 20.0));
    let la = rng.range(0.05, 2.0);
    let lb = rng.range(0.05, 2.0);
    let mid = add(root, mul(rng.direction(), la));
    let tip = add(mid, mul(rng.direction(), lb));
    (root, mid, tip, la, lb)
}

#[test]
fn a_reachable_target_is_met_and_bone_lengths_are_kept() {
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let (mut worst_reach, mut worst_length) = (0.0f64, 0.0f64);
    for _ in 0..20_000 {
        let (root, mid, tip, la, lb) = limb(&mut rng);
        let distance = rng.range((la - lb).abs(), la + lb);
        let target = add(root, mul(rng.direction(), distance));
        let mut input = TwoBone::new(root, mid, tip, target);
        input.pole = Some(rng.direction());
        let s = solve_two_bone(&input).unwrap();
        worst_reach = worst_reach.max(len(sub(s.tip, target)));
        worst_length = worst_length
            .max((len(sub(s.mid, root)) - la).abs())
            .max((len(sub(s.tip, s.mid)) - lb).abs());
        assert!(s.reached, "residual {}", s.residual);
    }
    println!("two-bone: worst tip error {worst_reach:e}, worst length drift {worst_length:e}");
    assert!(worst_reach <= 1e-9, "{worst_reach}");
    assert!(worst_length <= 1e-12, "{worst_length}");
}

#[test]
fn the_middle_joint_bends_toward_the_pole() {
    let mut rng = Rng(7);
    for _ in 0..5_000 {
        let (root, mid, tip, la, lb) = limb(&mut rng);
        let reach = la + lb;
        let floor = (la - lb).abs();
        let distance = rng.range(floor + 0.1 * (reach - floor), floor + 0.9 * (reach - floor));
        let axis = rng.direction();
        let target = add(root, mul(axis, distance));
        let pole = rng.direction();
        let across = sub(pole, mul(axis, dot(pole, axis)));
        if len(across) < 0.2 {
            continue;
        }
        let mut input = TwoBone::new(root, mid, tip, target);
        input.pole = Some(pole);
        let s = solve_two_bone(&input).unwrap();
        let bend = sub(sub(s.mid, root), mul(axis, dot(sub(s.mid, root), axis)));
        // The joint leaves the root-target axis on the pole's side, in its plane.
        assert!(dot(bend, across) > 0.0);
        let off_plane = len(sub(
            bend,
            mul(across, dot(bend, across) / dot(across, across)),
        ));
        assert!(off_plane <= 1e-9, "{off_plane}");
    }
}

#[test]
fn a_small_move_of_the_target_gives_a_small_move_of_the_pose() {
    let mut rng = Rng(42);
    let step = 1e-6;
    let mut worst = 0.0f64;
    for _ in 0..20_000 {
        let (root, mid, tip, la, lb) = limb(&mut rng);
        let reach = la + lb;
        let floor = (la - lb).abs();
        // Away from full extension, full fold and a pole along the axis, where
        // the pose is not a smooth function of the target.
        let distance = rng.range(floor + 0.2 * (reach - floor), floor + 0.8 * (reach - floor));
        let axis = rng.direction();
        let pole = rng.direction();
        if len(sub(pole, mul(axis, dot(pole, axis)))) < 0.3 {
            continue;
        }
        let target = add(root, mul(axis, distance));
        let mut a = TwoBone::new(root, mid, tip, target);
        a.pole = Some(pole);
        let mut b = a;
        b.target = add(target, mul(rng.direction(), step));
        let (sa, sb) = (solve_two_bone(&a).unwrap(), solve_two_bone(&b).unwrap());
        worst = worst.max(len(sub(sa.mid, sb.mid)) / step);
    }
    println!("two-bone: worst middle-joint move per unit of target move {worst:.3}");
    // Measured about 5 on this corpus; a pole flip would give about 1e6.
    assert!(worst <= 100.0, "{worst}");
}

#[test]
fn an_unreachable_target_gives_full_extension_without_nan() {
    let mut rng = Rng(3);
    for _ in 0..5_000 {
        let (root, mid, tip, la, lb) = limb(&mut rng);
        let axis = rng.direction();
        let target = add(root, mul(axis, (la + lb) * rng.range(1.0, 1e4)));
        let s = solve_two_bone(&TwoBone::new(root, mid, tip, target)).unwrap();
        assert!(finite(&[s.mid, s.tip].concat()) && finite(&s.root_rotation));
        assert!(finite(&s.mid_rotation) && s.bend.is_finite());
        // Straight chain along the root-target axis.
        assert!(len(sub(s.tip, add(root, mul(axis, la + lb)))) <= 1e-9 * (1.0 + la + lb));
        assert!(len(sub(s.mid, add(root, mul(axis, la)))) <= 1e-6 * (1.0 + la + lb));
        assert!(s.bend <= 1e-6 && (!s.reached || s.residual <= 1e-9 * (la + lb).max(1.0)));
    }
    // Too close for unequal bones: folded back as far as the bones allow.
    let s = solve_two_bone(&TwoBone::new(
        [0.0, 0.0, 0.0],
        [0.0, -2.0, 0.0],
        [0.0, -3.0, 0.0],
        [0.0, -0.25, 0.0],
    ))
    .unwrap();
    assert!(!s.reached && (s.residual - 0.75).abs() <= 1e-9);
    assert!(len(sub(s.tip, [0.0, -1.0, 0.0])) <= 1e-9 && (s.bend - PI).abs() <= 1e-6);
}

#[test]
fn degenerate_inputs_have_defined_results() {
    let (root, mid, tip) = ([0.0, 1.0, 0.0], [0.0, 0.5, 0.2], [0.0, 0.0, 0.0]);
    // Target on the root: the chain folds along its animated axis.
    let on_root = solve_two_bone(&TwoBone::new(root, mid, tip, root)).unwrap();
    assert!(finite(&[on_root.mid, on_root.tip].concat()));
    assert!((len(sub(on_root.mid, root)) - len(sub(mid, root))).abs() <= 1e-12);
    assert!((len(sub(on_root.tip, on_root.mid)) - len(sub(tip, mid))).abs() <= 1e-12);
    // Equal bones can reach the root itself.
    let equal = solve_two_bone(&TwoBone::new(
        [0.0, 0.0, 0.0],
        [1.0, 0.0, 0.0],
        [2.0, 0.0, 0.0],
        [0.0, 0.0, 0.0],
    ))
    .unwrap();
    assert!(equal.reached && len(equal.tip) <= 1e-9, "{equal:?}");

    // Pole along the root-target axis: the animated bend side is kept.
    let target = [0.0, 0.2, 0.0];
    let mut collinear = TwoBone::new(root, mid, tip, target);
    collinear.pole = Some([0.0, -3.0, 0.0]);
    let kept = solve_two_bone(&collinear).unwrap();
    let free = solve_two_bone(&TwoBone::new(root, mid, tip, target)).unwrap();
    assert_eq!(kept, free);
    assert!(kept.reached && kept.mid[2] > 0.0 && kept.mid[0].abs() <= 1e-12);

    // Straight animated chain, pole along the axis: a fixed perpendicular.
    let mut straight = TwoBone::new(
        [0.0, 2.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.0, 0.0, 0.0],
        [0.0, 0.5, 0.0],
    );
    straight.pole = Some([0.0, 1.0, 0.0]);
    let s = solve_two_bone(&straight).unwrap();
    assert!(
        s.reached && s.mid[0] > 0.0 && s.mid[2].abs() <= 1e-12,
        "{s:?}"
    );
    assert_eq!(s, solve_two_bone(&straight).unwrap());
}

#[test]
fn refusals_name_their_reason() {
    let ok = TwoBone::new(
        [0.0, 0.0, 0.0],
        [1.0, 0.0, 0.0],
        [2.0, 0.0, 0.0],
        [1.0, 1.0, 0.0],
    );
    let refused = |change: &dyn Fn(&mut TwoBone)| {
        let mut input = ok;
        change(&mut input);
        solve_two_bone(&input).unwrap_err()
    };
    assert_eq!(
        refused(&|i| i.mid = i.root),
        IkError("upper bone has zero length")
    );
    assert_eq!(
        refused(&|i| i.tip = i.mid),
        IkError("lower bone has zero length")
    );
    assert_eq!(
        refused(&|i| i.weight = 1.5),
        IkError("weight must be within 0 and 1")
    );
    assert_eq!(
        refused(&|i| i.target[1] = f64::NAN).to_string(),
        "InverseKinematics: target must be finite and within the coordinate limit"
    );
    assert!(
        refused(&|i| i.pole = Some([f64::INFINITY, 0.0, 0.0]))
            .0
            .starts_with("pole")
    );
    assert!(
        refused(&|i| (i.min_bend, i.max_bend) = (2.0, 1.0))
            .0
            .starts_with("bend limits")
    );
    assert!(refused(&|i| i.max_bend = 4.0).0.starts_with("bend limits"));

    let aim = Aim::new([0.0; 3], IDENTITY, [0.0, 0.0, 5.0]);
    let mut parallel = aim;
    parallel.up = [0.0, 0.0, -2.0];
    assert_eq!(
        solve_aim(&parallel).unwrap_err(),
        IkError("forward and up are parallel")
    );
    let mut flat = aim;
    flat.rotation = [0.0; 4];
    assert_eq!(
        solve_aim(&flat).unwrap_err(),
        IkError("rotation has zero length")
    );
    let mut wide = aim;
    wide.max_angle = 4.0;
    assert!(solve_aim(&wide).is_err());

    let joints = [[0.0; 3], [1.0, 0.0, 0.0], [1.0, 0.0, 0.0]];
    let chain = Chain {
        joints: &joints,
        target: [0.5, 0.5, 0.0],
        weight: 1.0,
        iterations: 16,
        tolerance: 1e-6,
    };
    assert_eq!(
        solve_chain(&chain).unwrap_err(),
        IkError("a chain bone has zero length")
    );
    let mut one = chain;
    one.joints = &joints[..1];
    assert_eq!(
        solve_chain(&one).unwrap_err(),
        IkError("a chain has 2 to 32 joints")
    );
    let mut endless = chain;
    endless.joints = &joints[..2];
    endless.iterations = 65;
    assert!(solve_chain(&endless).is_err());
}

#[test]
fn bend_limits_bound_the_middle_joint() {
    let mut rng = Rng(11);
    for _ in 0..5_000 {
        let (root, mid, tip, la, lb) = limb(&mut rng);
        let min_bend = rng.range(0.0, 1.0);
        let max_bend = rng.range(min_bend, PI);
        let target = add(root, mul(rng.direction(), rng.range(0.0, 1.5 * (la + lb))));
        let mut input = TwoBone::new(root, mid, tip, target);
        input.min_bend = min_bend;
        input.max_bend = max_bend;
        let s = solve_two_bone(&input).unwrap();
        assert!(
            s.bend >= min_bend - 1e-6 && s.bend <= max_bend + 1e-6,
            "{s:?}"
        );
        let (up, low) = (sub(s.mid, root), sub(s.tip, s.mid));
        let measured = (dot(up, low) / (la * lb)).clamp(-1.0, 1.0).acos();
        assert!((measured - s.bend).abs() <= 1e-6, "{measured} {}", s.bend);
    }
}

#[test]
fn weight_blends_from_the_animated_pose_to_the_solution() {
    let mut rng = Rng(5);
    for _ in 0..2_000 {
        let (root, mid, tip, la, lb) = limb(&mut rng);
        let target = add(root, mul(rng.direction(), rng.range(0.0, la + lb)));
        let mut input = TwoBone::new(root, mid, tip, target);
        input.pole = Some(rng.direction());
        input.weight = 0.0;
        let none = solve_two_bone(&input).unwrap();
        assert_eq!((none.mid, none.tip), (mid, tip));
        assert_eq!(
            (none.root_rotation, none.mid_rotation),
            (IDENTITY, IDENTITY)
        );
        input.weight = rng.next();
        let part = solve_two_bone(&input).unwrap();
        assert!((len(sub(part.mid, root)) - la).abs() <= 1e-12);
        assert!((len(sub(part.tip, part.mid)) - lb).abs() <= 1e-12);
        // The deltas are the ones that carry the animated bones to the result.
        let moved = add(root, rotate(part.root_rotation, sub(mid, root)));
        assert!(len(sub(moved, part.mid)) <= 1e-12);
        let moved = add(part.mid, rotate(part.mid_rotation, sub(tip, mid)));
        assert!(len(sub(moved, part.tip)) <= 1e-12);
    }
}

fn quat_mul(a: Quat, b: Quat) -> Quat {
    [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]
}

fn random_rotation(rng: &mut Rng) -> Quat {
    let axis = rng.direction();
    let half = rng.range(-PI, PI) / 2.0;
    let s = half.sin();
    [axis[0] * s, axis[1] * s, axis[2] * s, half.cos()]
}

#[test]
fn aim_points_the_chosen_axis_and_respects_its_limit() {
    let mut rng = Rng(13);
    let mut worst = 0.0f64;
    for _ in 0..20_000 {
        let rotation = random_rotation(&mut rng);
        let forward = rng.direction();
        let up = rng.direction();
        if (dot(forward, up)).abs() > 0.9 {
            continue;
        }
        let position = mul(rng.direction(), rng.range(0.0, 10.0));
        let wanted = rng.direction();
        let target = add(position, mul(wanted, rng.range(0.1, 50.0)));
        let mut input = Aim::new(position, rotation, target);
        input.forward = forward;
        input.up = up;
        let free = solve_aim(&input).unwrap();
        assert!(free.aimed && !free.clamped);
        worst = worst.max(len(sub(rotate(free.rotation, forward), wanted)));

        // With a world up, the up axis lies in the plane of the aim and that up.
        let world_up = rng.direction();
        if len(sub(world_up, mul(wanted, dot(world_up, wanted)))) > 0.2 {
            input.world_up = Some(world_up);
            let level = solve_aim(&input).unwrap();
            worst = worst.max(len(sub(rotate(level.rotation, forward), wanted)));
            let up_now = rotate(level.rotation, up);
            let side = [
                wanted[1] * world_up[2] - wanted[2] * world_up[1],
                wanted[2] * world_up[0] - wanted[0] * world_up[2],
                wanted[0] * world_up[1] - wanted[1] * world_up[0],
            ];
            let across = sub(up_now, mul(wanted, dot(up_now, wanted)));
            assert!(dot(up_now, side).abs() <= 1e-9 && dot(across, world_up) > 0.0);
            input.world_up = None;
        }

        // A limit stops the swing exactly at that angle from the animated axis.
        input.max_angle = rng.range(0.0, PI);
        let limited = solve_aim(&input).unwrap();
        let before = rotate(rotation, forward);
        let after = rotate(limited.rotation, forward);
        let swung = dot(before, after).clamp(-1.0, 1.0).acos();
        assert_eq!(limited.clamped, limited.angle > input.max_angle);
        let expected = limited.angle.min(input.max_angle);
        assert!((swung - expected).abs() <= 1e-6, "{swung} {expected}");

        input.weight = 0.0;
        let none = solve_aim(&input).unwrap();
        assert_eq!(none.delta, IDENTITY);
        assert!(len(sub(rotate(none.rotation, forward), before)) <= 1e-12);
    }
    println!("aim: worst direction error {worst:e}");
    assert!(worst <= 1e-12, "{worst}");

    // Target on the bone, and target straight behind.
    let on_bone = solve_aim(&Aim::new([1.0, 2.0, 3.0], IDENTITY, [1.0, 2.0, 3.0])).unwrap();
    assert!(!on_bone.aimed && on_bone.delta == IDENTITY && on_bone.rotation == IDENTITY);
    let behind = solve_aim(&Aim::new([0.0; 3], IDENTITY, [0.0, 0.0, -4.0])).unwrap();
    assert!(behind.aimed && (behind.angle - PI).abs() <= 1e-12);
    // The half turn is taken about the up axis: up stays up.
    assert!(
        len(sub(
            rotate(behind.rotation, [0.0, 1.0, 0.0]),
            [0.0, 1.0, 0.0]
        )) <= 1e-12
    );
    assert!(
        len(sub(
            rotate(behind.rotation, [0.0, 0.0, 1.0]),
            [0.0, 0.0, -1.0]
        )) <= 1e-12
    );
}

#[test]
fn a_chain_reaches_within_its_tolerance_and_keeps_its_lengths() {
    let mut rng = Rng(17);
    let (mut reached, mut total, mut worst_length, mut most) = (0, 0, 0.0f64, 0);
    for _ in 0..5_000 {
        let count = 3 + (rng.next() * 6.0) as usize;
        let mut joints = vec![mul(rng.direction(), rng.range(0.0, 5.0))];
        let mut reach = 0.0;
        for i in 0..count - 1 {
            let l = rng.range(0.1, 1.0);
            reach += l;
            let bone = mul(rng.direction(), l);
            joints.push(add(joints[i], bone));
        }
        let target = add(joints[0], mul(rng.direction(), rng.range(0.2, 0.9) * reach));
        let input = Chain {
            joints: &joints,
            target,
            weight: 1.0,
            iterations: 32,
            tolerance: 1e-4 * reach,
        };
        let s = solve_chain(&input).unwrap();
        total += 1;
        reached += usize::from(s.reached);
        most = most.max(s.iterations);
        assert_eq!(s.joints[0], joints[0]);
        for i in 0..count - 1 {
            let before = len(sub(joints[i + 1], joints[i]));
            worst_length =
                worst_length.max((len(sub(s.joints[i + 1], s.joints[i])) - before).abs());
            let moved = add(
                s.joints[i],
                rotate(s.rotations[i], sub(joints[i + 1], joints[i])),
            );
            assert!(len(sub(moved, s.joints[i + 1])) <= 1e-12);
        }
        assert_eq!(
            s.reached,
            s.residual <= input.tolerance + 1e-9 * reach.max(1.0)
        );
        assert_eq!(s, solve_chain(&input).unwrap());

        // Out of reach: straight toward the target, no pass needed.
        let far = Chain {
            target: add(
                joints[0],
                mul(rng.direction(), reach * rng.range(1.0, 100.0)),
            ),
            ..input
        };
        let s = solve_chain(&far).unwrap();
        let axis = sub(far.target, joints[0]);
        let axis = mul(axis, 1.0 / len(axis));
        assert_eq!(s.iterations, 0);
        assert!(
            len(sub(s.joints[count - 1], add(joints[0], mul(axis, reach)))) <= 1e-9 * (1.0 + reach)
        );

        let none = solve_chain(&Chain {
            weight: 0.0,
            ..input
        })
        .unwrap();
        assert_eq!(none.joints, joints);
    }
    println!(
        "chain: {reached}/{total} reached within 1e-4 of the reach in at most {most} passes, worst length drift {worst_length:e}"
    );
    // Measured 94.3 % on this corpus: FABRIK converges slowly when the chain
    // must fold; the caller reads `reached` and `residual`.
    assert!(reached * 100 >= total * 90, "{reached}/{total}");
    assert!(worst_length <= 1e-12, "{worst_length}");
}

#[test]
fn world_deltas_become_local_rotations_applied_parent_first() {
    let mut rng = Rng(19);
    let mut worst: f64 = 0.0;
    for _ in 0..2_000 {
        // A rig: pelvis > thigh > shin, with arbitrary animated local rotations
        // and bone offsets expressed in each bone's own frame.
        let pelvis = random_rotation(&mut rng);
        let thigh_local = random_rotation(&mut rng);
        let shin_local = random_rotation(&mut rng);
        let thigh_world = quat_mul(pelvis, thigh_local);
        let shin_world = quat_mul(thigh_world, shin_local);
        let (thigh_offset, shin_offset) = (
            scale(rng.direction(), rng.range(0.2, 1.0)),
            scale(rng.direction(), rng.range(0.2, 1.0)),
        );
        let root = [
            rng.range(-2.0, 2.0),
            rng.range(-2.0, 2.0),
            rng.range(-2.0, 2.0),
        ];
        let mid = add(root, rotate(thigh_world, thigh_offset));
        let tip = add(mid, rotate(shin_world, shin_offset));
        let mut input = TwoBone::new(root, mid, tip, add(root, scale(rng.direction(), 0.7)));
        input.pole = Some(rng.direction());
        input.weight = rng.next();
        let solved = solve_two_bone(&input).unwrap();

        // Parent first: the thigh under the unchanged pelvis, then the shin
        // under the thigh's new world rotation.
        let new_thigh_local = world_delta_to_local(pelvis, thigh_world, solved.root_rotation);
        let new_thigh_world = apply_delta(solved.root_rotation, thigh_world);
        let new_shin_local = world_delta_to_local(new_thigh_world, shin_world, solved.mid_rotation);

        // Forward kinematics of the rig with the new local rotations.
        let fk_thigh = quat_mul(pelvis, new_thigh_local);
        let fk_mid = add(root, rotate(fk_thigh, thigh_offset));
        let fk_tip = add(
            fk_mid,
            rotate(quat_mul(fk_thigh, new_shin_local), shin_offset),
        );
        worst = worst
            .max(len(sub(fk_mid, solved.mid)))
            .max(len(sub(fk_tip, solved.tip)));
    }
    println!("rig: worst distance between the rig's joints and the solution {worst:e}");
    assert!(worst <= 1e-12, "{worst}");
}

#[test]
fn aim_normalizes_finite_quaternions_whose_squared_norm_overflows() {
    for rotation in [[0.0, 0.0, 0.0, 1e200], [f64::MAX, 0.0, 0.0, f64::MAX]] {
        let scale = rotation.into_iter().map(f64::abs).fold(0.0, f64::max);
        for weight in [0.0, 1.0] {
            let at = |rotation| Aim {
                weight,
                ..Aim::new([0.0; 3], rotation, [1.0, 0.0, 0.0])
            };
            let reference = solve_aim(&at(rotation.map(|x| x / scale))).unwrap();
            let found = solve_aim(&at(rotation)).unwrap();
            assert!(found.rotation.into_iter().all(f64::is_finite));
            assert_eq!(found, reference);
            let norm_sq: f64 = found.rotation.into_iter().map(|x| x * x).sum();
            assert!((norm_sq - 1.0).abs() < 1e-12);
        }
    }
}
