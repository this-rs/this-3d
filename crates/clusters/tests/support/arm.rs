//! An arm that bends, for whoever judges what is made of it.
use crate::support::{Dice, P};
use this_3d_clusters::{Bone, Skin};

/// How long the arm is, how thick, and where it bends.
const LONG: f32 = 2.;
const THICK: f32 = 0.16;
const JOINTS: [f32; 5] = [0., 0.45, 0.9, 1.3, 1.65];

/// An arm with bumps, closed at both ends, that five bones carry: around each joint, some of it by the one and some by the other.
pub fn arm(around: u32, along: u32) -> (Vec<P>, Vec<[u32; 3]>, Vec<Skin>) {
    let mut places = Vec::new();
    let mut skins = Vec::new();
    for i in 0..=along {
        let x = LONG * i as f32 / along as f32;
        for k in 0..around {
            let a = std::f32::consts::TAU * k as f32 / around as f32;
            let bump = (9. * x + 3. * a).sin() * 0.02 + (31. * x).sin() * (5. * a).cos() * 0.006;
            // The ends are round.
            let end = (1. - (2. * x / LONG - 1.).powi(8)).max(0.).sqrt();
            let r = (THICK + bump) * end.max(1e-3);
            places.push([x, r * a.cos(), r * a.sin()]);
            let part = |joint: f32| ((x - joint) / 0.16 + 0.5).clamp(0., 1.);
            let held = (0..5).map(|b| {
                let own = if b == 0 { 1. } else { part(JOINTS[b]) };
                let next = JOINTS.get(b + 1).map_or(0., |joint| part(*joint));
                (b as u16, own - next)
            });
            skins.push(Skin::new(held));
        }
    }
    let at = |i: u32, k: u32| i * around + k % around;
    let mut triangles = Vec::new();
    for i in 0..along {
        for k in 0..around {
            let (a, b, c, d) = (at(i, k), at(i, k + 1), at(i + 1, k), at(i + 1, k + 1));
            triangles.extend([[a, b, c], [b, d, c]]);
        }
    }
    // Shut by two more places, as whatever is nearest to them.
    for (i, x, turned) in [(0, 0., false), (along, LONG, true)] {
        let middle = places.len() as u32;
        places.push([x, 0., 0.]);
        skins.push(skins[at(i, 0) as usize]);
        for k in 0..around {
            let (a, b) = (at(i, k), at(i, k + 1));
            triangles.push(if turned {
                [middle, a, b]
            } else {
                [middle, b, a]
            });
        }
    }
    (places, triangles, skins)
}

/// The arm bent at each joint by up to so much, about any axis.
pub fn pose(dice: &mut Dice, most: f32) -> Vec<Bone> {
    // Rows of a turn and where it goes, one after the other from the shoulder on.
    let mut turn = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    let (mut at, mut out) = ([0.; 3], Vec::new());
    let mut before = 0.;
    for joint in JOINTS {
        for k in 0..3 {
            at[k] += turn[k][0] * (joint - before);
        }
        before = joint;
        let axis = [0; 3].map(|_| dice.between(-1., 1.));
        let long = axis.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-6);
        let ([x, y, z], (s, c)) = (axis.map(|x| x / long), dice.between(0., most).sin_cos());
        let d = 1. - c;
        let own = [
            [c + x * x * d, x * y * d - z * s, x * z * d + y * s],
            [y * x * d + z * s, c + y * y * d, y * z * d - x * s],
            [z * x * d - y * s, z * y * d + x * s, c + z * z * d],
        ];
        turn = [0, 1, 2].map(|i| [0, 1, 2].map(|j| (0..3).map(|k| turn[i][k] * own[k][j]).sum()));
        out.push(std::array::from_fn(|k| match k % 4 {
            3 => at[k / 4] - turn[k / 4][0] * joint,
            j => turn[k / 4][j],
        }));
    }
    out
}
