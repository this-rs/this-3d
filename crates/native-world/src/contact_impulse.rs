//! Experimental frictionless finite-proxy impulses for selected kinematic actor contacts.
//! No collision discovery, rigid-world mutation, or time advance. All velocities are staged;
//! an unsuccessful solve leaves output untouched. The host supplies actual selected contacts.
//! This is an isolated numerical candidate, not an activated physics reference.
pub type V3 = [f64; 3];
pub const MAX_CONTACTS: usize = 64;
pub const MAX_BODIES: usize = 64;
const MAX_SWEEPS: usize = 256;
const TOL: f64 = 1e-8;
#[derive(Clone, Copy, Debug, Default)]
pub struct Body {
    /// Effective inverse translation masses (per axis, zero on locked axes).
    pub inv_mass: V3,
    /// Effective world inverse inertia, ROW-major symmetric positive semidefinite.
    pub inv_inertia: [V3; 3],
    pub velocity: V3,
    pub angular: V3,
}
#[derive(Clone, Copy, Debug)]
pub struct Contact {
    /// Body index in the host's stable identity order.
    pub body: usize,
    /// Contact point minus current world center of mass.
    pub arm: V3,
    /// Unit normal from the actor toward the body.
    pub normal: V3,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Invalid,
    DuplicateOrUnordered,
    NoConvergence,
    MomentumBudget,
    EnergyBudget,
}
#[derive(Clone, Copy, Debug)]
pub struct Receipt {
    pub proxy_after: V3,
    pub impulse_l1: f64,
    pub body_work: f64,
    pub total_work: f64,
    pub sweeps: usize,
    pub residual: f64,
}
fn dot(a: V3, b: V3) -> f64 {
    (a[0] * b[0] + a[1] * b[1]) + a[2] * b[2]
}
fn plus(a: V3, b: V3) -> V3 {
    core::array::from_fn(|i| a[i] + b[i])
}
fn minus(a: V3, b: V3) -> V3 {
    core::array::from_fn(|i| a[i] - b[i])
}
fn scale(a: V3, s: f64) -> V3 {
    a.map(|x| x * s)
}
fn mul(a: V3, b: V3) -> V3 {
    core::array::from_fn(|i| a[i] * b[i])
}
fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn mv(a: [V3; 3], x: V3) -> V3 {
    a.map(|r| dot(r, x))
}
fn within(a: V3, max: f64) -> bool {
    a.into_iter().all(|v| v.is_finite() && v.abs() <= max)
}
fn body_valid(b: &Body) -> bool {
    if !within(b.inv_mass, 1e6)
        || !within(b.velocity, 400.)
        || !within(b.angular, 400.)
        || b.inv_mass.iter().any(|&v| v < 0.)
        || !b.inv_inertia.into_iter().all(|row| within(row, 1e12))
    {
        return false;
    }
    let a = b.inv_inertia;
    // Refuse asymmetric data or a negative mode; no eigenvalue clipping or tolerance
    // allowing a materially negative inertia. A zero diagonal must have a zero row.
    if (0..3).any(|i| {
        a[i][i] < 0. || (0..3).any(|j| a[i][j] != a[j][i] || (a[i][i] == 0. && a[i][j] != 0.))
    }) {
        return false;
    }
    // Principal minors test for positive semidefiniteness, with scale to prevent overflow.
    // If finite-precision cancellation gives a negative minor, refuse rather than repair.
    let largest = a.iter().flatten().map(|x| x.abs()).fold(1., f64::max);
    let a = a.map(|row| scale(row, 1. / largest));
    for i in 0..3 {
        for j in i + 1..3 {
            if a[i][i] * a[j][j] - a[i][j] * a[j][i] < 0. {
                return false;
            }
        }
    }
    dot(a[0], cross(a[1], a[2])) >= 0.
}
fn cmp(a: &Contact, b: &Contact) -> core::cmp::Ordering {
    a.body.cmp(&b.body).then_with(|| {
        a.arm
            .into_iter()
            .chain(a.normal)
            .zip(b.arm.into_iter().chain(b.normal))
            .map(|(x, y)| {
                if x == y {
                    core::cmp::Ordering::Equal
                } else {
                    x.total_cmp(&y)
                }
            })
            .find(|&v| v != core::cmp::Ordering::Equal)
            .unwrap_or(core::cmp::Ordering::Equal)
    })
}
fn point_velocity(b: &Body, c: &Contact) -> V3 {
    plus(b.velocity, cross(b.angular, c.arm))
}
fn effective(b: &Body, c: &Contact) -> f64 {
    let torque = cross(c.arm, c.normal);
    dot(c.normal, mul(b.inv_mass, c.normal)) + dot(torque, mv(b.inv_inertia, torque))
}
/// Caller sorts bodies by stable identity, then contacts by (body, arm, normal) strictly.
/// Duplicate geometric points are refused, not multiplied. Supply selected contacts
/// only, with normal opposed to commanded actor walk, not support/snap/probe/carry.
/// Initial proxy is commanded horizontal velocity (m/s), mass kg, output N·s.
/// Zero command means zero *actuation impulse*, not a general collision-response guarantee.
/// Explicit experimental admission/work domains are independent of world-wide physics limits.
pub fn solve(
    mass: f64,
    initial_proxy: V3,
    bodies: &[Body],
    contacts: &[Contact],
    out: &mut [f64],
) -> Result<Receipt, Refusal> {
    if !(1e-6..=1e9).contains(&mass)
        || !within(initial_proxy, 400.)
        || initial_proxy[1] != 0.
        || bodies.len() > MAX_BODIES
        || contacts.len() > MAX_CONTACTS
        || out.len() != contacts.len()
        || !bodies.iter().all(body_valid)
    {
        return Err(Refusal::Invalid);
    }
    let budget2 = mass * mass * dot(initial_proxy, initial_proxy);
    let energy0 = 0.5 * mass * dot(initial_proxy, initial_proxy);
    if !budget2.is_finite() || !energy0.is_finite() {
        return Err(Refusal::Invalid);
    }
    if contacts.iter().any(|c| {
        c.body >= bodies.len()
            || !within(c.arm, 1e3)
            || !within(c.normal, 1.000001)
            || (dot(c.normal, c.normal) - 1.).abs() > 1e-6
    }) {
        return Err(Refusal::Invalid);
    }
    if contacts
        .windows(2)
        .any(|w| cmp(&w[0], &w[1]) != core::cmp::Ordering::Less)
    {
        return Err(Refusal::DuplicateOrUnordered);
    }
    let mut virtuals = [Body::default(); MAX_BODIES];
    virtuals[..bodies.len()].copy_from_slice(bodies);
    let mut lambda = [0.; MAX_CONTACTS];
    let mut k = [0.; MAX_CONTACTS];
    let mut active = [false; MAX_CONTACTS];
    for (i, c) in contacts.iter().enumerate() {
        k[i] = effective(&virtuals[c.body], c);
        if !k[i].is_finite() || k[i] < 0. {
            return Err(Refusal::Invalid);
        }
        active[i] = k[i] > 1e-12 && dot(initial_proxy, c.normal) > 0.;
    }
    let mut u = initial_proxy;
    let mut body_work = 0.;
    let mut total_work = 0.;
    for sweeps in 1..=MAX_SWEEPS {
        for (i, c) in contacts.iter().enumerate() {
            if !active[i] {
                continue;
            }
            let b = &mut virtuals[c.body];
            let pv = point_velocity(b, c);
            let g = dot(minus(u, pv), c.normal);
            let kt = k[i] + 1. / mass;
            let next = (lambda[i] + g / kt).max(0.);
            let change = next - lambda[i];
            if !change.is_finite() || !next.is_finite() {
                return Err(Refusal::Invalid);
            }
            lambda[i] = next;
            body_work += change * dot(pv, c.normal) + 0.5 * change * change * k[i];
            total_work += -change * g + 0.5 * change * change * kt;
            let impulse = scale(c.normal, change);
            u = minus(u, scale(impulse, 1. / mass));
            b.velocity = plus(b.velocity, mul(b.inv_mass, impulse));
            b.angular = plus(b.angular, mv(b.inv_inertia, cross(c.arm, impulse)));
            if !within(u, 1e9)
                || !within(b.velocity, 1e9)
                || !within(b.angular, 1e9)
                || !body_work.is_finite()
                || !total_work.is_finite()
            {
                return Err(Refusal::Invalid);
            }
        }
        let mut residual: f64 = 0.;
        for (i, c) in contacts.iter().enumerate() {
            if active[i] {
                let g = dot(minus(u, point_velocity(&virtuals[c.body], c)), c.normal);
                residual = residual.max(if lambda[i] > 0. { g.abs() } else { g.max(0.) });
            }
        }
        if residual > TOL {
            continue;
        }
        let impulse_l1 = lambda[..contacts.len()].iter().sum::<f64>();
        if impulse_l1 * impulse_l1 > budget2 + 1e-7 * budget2.max(1.) {
            return Err(Refusal::MomentumBudget);
        }
        let eps = 1e-7 * energy0.max(body_work.abs()).max(1.);
        let independent_total =
            body_work + 0.5 * mass * (dot(u, u) - dot(initial_proxy, initial_proxy));
        if total_work > eps
            || body_work > energy0 + eps
            || (independent_total - total_work).abs() > eps
        {
            return Err(Refusal::EnergyBudget);
        }
        out.copy_from_slice(&lambda[..contacts.len()]);
        return Ok(Receipt {
            proxy_after: u,
            impulse_l1,
            body_work,
            total_work,
            sweeps,
            residual,
        });
    }
    Err(Refusal::NoConvergence)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn body(m: f64) -> Body {
        Body {
            inv_mass: [1. / m; 3],
            ..Default::default()
        }
    }
    fn c(y: f64) -> Contact {
        Contact {
            body: 0,
            arm: [0., y, 0.],
            normal: [1., 0., 0.],
        }
    }
    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 2e-6, "{a} != {b}");
    }
    #[test]
    fn single_contact_reduced_mass_and_energy() {
        for m in [7., 70., 700.] {
            let mut j = [-1.];
            let b = body(m);
            let r = solve(70., [2., 0., 0.], &[b], &[c(0.)], &mut j).unwrap();
            let expected = 2. / (1. / 70. + 1. / m);
            close(j[0], expected);
            close(r.proxy_after[0], 2. - expected / 70.);
            let actual_body_v = expected / m;
            close(actual_body_v, r.proxy_after[0]);
            close(r.body_work, 0.5 * m * actual_body_v * actual_body_v);
            close(
                r.total_work,
                r.body_work + 0.5 * 70. * (actual_body_v * actual_body_v - 4.),
            );
            assert!(r.total_work <= 0. && r.residual <= TOL);
        }
    }
    #[test]
    fn off_center_and_multiple_points_account_for_angular_response() {
        let mut b = body(70.);
        b.inv_inertia = [[0.5, 0., 0.], [0., 0.5, 0.], [0., 0., 0.5]];
        let mut j = [0.];
        let r = solve(70., [2., 0., 0.], &[b], &[c(1.)], &mut j).unwrap();
        let expected = 2. / (1. / 70. + 1. / 70. + 0.5);
        close(j[0], expected);
        // Angular z = -0.5 * impulse, body point x speed linear + rotational.
        close(r.proxy_after[0], expected / 70. + 0.5 * expected);
        close(
            r.body_work,
            0.5 * 70. * (expected / 70.) * (expected / 70.) + (0.5 * expected) * (0.5 * expected),
        );
        let mut both = [0.; 2];
        let r = solve(70., [2., 0., 0.], &[b], &[c(-1.), c(1.)], &mut both).unwrap();
        close(both[0], 35.);
        close(both[1], 35.);
        close(r.proxy_after[0], 1.);
        assert!((0.5 * (both[0] - both[1])).abs() < 2e-6);
        close(r.body_work, 35.);
        close(r.total_work, -70.);
        assert!(r.sweeps > 1 && r.residual <= TOL);
    }
    #[test]
    fn zero_for_no_walk_away_tangent_and_faster_body() {
        let mut b = body(70.);
        b.velocity = [3., 0., 0.];
        for u in [[0., 0., 0.], [-2., 0., 0.], [0., 0., 2.], [2., 0., 0.]] {
            let mut j = [99.];
            let r = solve(70., u, &[b], &[c(0.)], &mut j).unwrap();
            assert_eq!(j, [0.]);
            assert_eq!(r.body_work, 0.);
        }
        b.velocity = [-3., 0., 0.];
        let mut j = [99.];
        let r = solve(70., [0., 0., 0.], &[b], &[c(0.)], &mut j).unwrap();
        // This is zero actuation, not a collision guarantee for an incoming rigid body.
        assert_eq!(j, [0.]);
        assert_eq!(r.body_work, 0.);
    }
    #[test]
    fn duplicate_invalid_and_budget_refusal_leave_output_untouched() {
        let b = body(70.);
        let mut j = [99.; 2];
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[c(0.), c(0.)], &mut j).unwrap_err(),
            Refusal::DuplicateOrUnordered
        );
        assert_eq!(j, [99.; 2]);
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[c(1.), c(-1.)], &mut j).unwrap_err(),
            Refusal::DuplicateOrUnordered
        );
        assert_eq!(j, [99.; 2]);
        let mut b = b;
        b.velocity = [-100., 0., 0.];
        let mut j = [99.];
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[c(0.)], &mut j).unwrap_err(),
            Refusal::MomentumBudget
        );
        assert_eq!(j, [99.]);
        let malformed = Contact {
            normal: [2., 0., 0.],
            ..c(0.)
        };
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[malformed], &mut j).unwrap_err(),
            Refusal::Invalid
        );
        assert_eq!(j, [99.]);
    }
    #[test]
    fn locked_translation_angular_axes_and_psd_refusal() {
        let mut b = body(70.);
        b.inv_mass[0] = 0.;
        let mut j = [99.];
        let r = solve(70., [2., 0., 0.], &[b], &[c(0.)], &mut j).unwrap();
        assert_eq!(j, [0.]);
        assert_eq!(r.body_work, 0.);
        b.inv_inertia = [[0., 0., 0.], [0., 0., 0.], [0., 0., 0.5]];
        let r = solve(70., [2., 0., 0.], &[b], &[c(1.)], &mut j).unwrap();
        let want = 2. / (1. / 70. + 0.5);
        close(j[0], want);
        close(r.body_work, (0.5 * want) * (0.5 * want));
        b.inv_mass = [1. / 70.; 3];
        b.inv_inertia = [[0.5, 0., 0.], [0., 0.5, 0.], [0., 0., 0.]];
        let r = solve(70., [2., 0., 0.], &[b], &[c(1.)], &mut j).unwrap();
        close(j[0], 70.);
        close(r.body_work, 35.);
        b.inv_inertia = [[1., 2., 0.], [2., 1., 0.], [0., 0., 1.]];
        j = [99.];
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[c(0.)], &mut j).unwrap_err(),
            Refusal::Invalid
        );
        assert_eq!(j, [99.]);
        b.inv_inertia = [[0., 0.1, 0.], [0.1, 1., 0.], [0., 0., 1.]];
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[c(0.)], &mut j).unwrap_err(),
            Refusal::Invalid
        );
        assert_eq!(j, [99.]);
        b.inv_inertia = [[1e300, 0., 0.], [0., 1., 0.], [0., 0., 1.]];
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[c(0.)], &mut j).unwrap_err(),
            Refusal::Invalid
        );
        assert_eq!(j, [99.]);
    }
    #[test]
    fn canonical_input_order_is_permutation_invariant() {
        let mut b = body(70.);
        b.inv_inertia = [[0.5, 0., 0.], [0., 0.5, 0.], [0., 0., 0.5]];
        let canonical = [c(-1.), c(1.)];
        let mut reversed = [c(1.), c(-1.)];
        reversed.sort_unstable_by(cmp);
        let (mut a, mut o) = ([0.; 2], [0.; 2]);
        let x = solve(70., [2., 0., 0.], &[b], &canonical, &mut a).unwrap();
        let y = solve(70., [2., 0., 0.], &[b], &reversed, &mut o).unwrap();
        assert_eq!(a.map(f64::to_bits), o.map(f64::to_bits));
        assert_eq!(x.total_work.to_bits(), y.total_work.to_bits());
    }
    #[test]
    fn ill_conditioned_manifold_refuses_without_partial_output() {
        let mut b = body(70.);
        b.inv_inertia[2][2] = 1e6;
        let mut j = [99.; 2];
        assert_eq!(
            solve(70., [2., 0., 0.], &[b], &[c(-1.), c(1.)], &mut j).unwrap_err(),
            Refusal::NoConvergence
        );
        assert_eq!(j, [99.; 2]);
    }
}
