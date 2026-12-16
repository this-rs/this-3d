//! Exact swept clearance for two spherical proxies around one fixed Y-axis revolute joint.
//! Coordinates and radii are integer micrometres, angles use tan(theta / 2).
//! The proxy contract does not certify deformation, arbitrary meshes, or tolerance allowances
//! not already represented by the submitted proxy dimensions.
const TAN_SCALE: i128 = 1_000_000;
const MEASURE_LIMIT: i32 = 10_000_000;
pub const MAX_HINGE_CHECKS: u8 = 6;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RevoluteSpheres {
    /// Centre of the moving sphere at zero is [orbit_um, moving_y_um, 0].
    pub orbit_um: i32,
    pub moving_y_um: i32,
    pub moving_radius_um: i32,
    pub fixed_center_um: [i32; 3],
    pub fixed_radius_um: i32,
    /// Each bound is tan(theta/2) multiplied by 1,000,000; both endpoints included.
    pub tan_half_bounds: [i32; 2],
    pub required_clearance_um: i32,
    pub max_checks: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TanHalfWitness {
    /// Exact tan(theta/2) = numerator / denominator, not necessarily a grid sample.
    pub numerator: i64,
    pub denominator: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RevoluteAdmission {
    Clear {
        clearance_at_least_um: i32,
        checks: u8,
    },
    InitialOccupied,
    Overlap {
        witness: TanHalfWitness,
    },
    Indeterminate(RevoluteIndeterminate),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RevoluteIndeterminate {
    Tangency,
    ClearanceShortfall,
    Budget,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RevoluteError {
    Dimensions,
    AngularBounds,
    Budget,
}

#[derive(Clone, Copy)]
struct Angle {
    n: i128,
    d: i128,
}

impl Angle {
    fn witness(self) -> TanHalfWitness {
        TanHalfWitness {
            numerator: self.n as i64,
            denominator: self.d as i64,
        }
    }
}

struct Quadratic {
    a: i128,
    b: i128,
    c: i128,
}

impl Quadratic {
    fn at(&self, t: Angle) -> i128 {
        self.a * t.n * t.n + self.b * t.n * t.d + self.c * t.d * t.d
    }

    fn interior_vertex(&self, lo: Angle, hi: Angle) -> Option<Angle> {
        if self.a <= 0 {
            return None;
        }
        let t = Angle {
            n: -self.b,
            d: 2 * self.a,
        };
        (lo.n * t.d < t.n * lo.d && t.n * hi.d < hi.n * t.d).then_some(t)
    }

    fn vertex_sign_numerator(&self) -> i128 {
        // Evaluate via 4ac-b², not direct substitution: the latter would
        // unnecessarily cube dimensional coefficients and exceed the i128 budget.
        4 * self.a * self.c - self.b * self.b
    }
}

fn use_check(checks: &mut u8, maximum: u8) -> bool {
    if *checks == maximum {
        return false;
    }
    *checks += 1;
    true
}

/// Compare exact signs of the squared centre distance minus a squared radius.
/// The motion of [r, y, 0] is [r(1-t²)/(1+t²), y, 2rt/(1+t²)], where
/// t=tan(theta/2). Multiply the inequality by positive (1+t²): it is now an
/// integer quadratic whose minimum sign on the interval can only occur at an
/// endpoint or an interior convex vertex. Inputs are exact as submitted; callers
/// must conservatively inflate proxies if approximating external geometry.
/// Strictly positive tests are required at both the true contact and margin
/// thresholds. Unresolved/borderline results never return Clear.
pub fn admit_revolute_spheres(spec: RevoluteSpheres) -> Result<RevoluteAdmission, RevoluteError> {
    let metric = -MEASURE_LIMIT..=MEASURE_LIMIT;
    if !(0..=MEASURE_LIMIT).contains(&spec.orbit_um)
        || !(1..=MEASURE_LIMIT).contains(&spec.moving_radius_um)
        || !(1..=MEASURE_LIMIT).contains(&spec.fixed_radius_um)
        || !(1..=MEASURE_LIMIT).contains(&spec.required_clearance_um)
        || !metric.contains(&spec.moving_y_um)
        || spec.fixed_center_um.iter().any(|d| !metric.contains(d))
    {
        return Err(RevoluteError::Dimensions);
    }
    let [a, b] = spec.tan_half_bounds;
    if a >= b || a < -(TAN_SCALE as i32) || b > TAN_SCALE as i32 {
        return Err(RevoluteError::AngularBounds);
    }
    if spec.max_checks > MAX_HINGE_CHECKS {
        return Err(RevoluteError::Budget);
    }
    let lo = Angle {
        n: i128::from(a),
        d: TAN_SCALE,
    };
    let hi = Angle {
        n: i128::from(b),
        d: TAN_SCALE,
    };
    let r = i128::from(spec.orbit_um);
    let [x, y, z] = spec.fixed_center_um.map(i128::from);
    let dy = i128::from(spec.moving_y_um) - y;
    let radii = i128::from(spec.moving_radius_um) + i128::from(spec.fixed_radius_um);
    let quad = |limit: i128| {
        let k = r * r + x * x + z * z + dy * dy - limit * limit;
        Quadratic {
            a: k + 2 * r * x,
            b: -4 * r * z,
            c: k - 2 * r * x,
        }
    };
    // Input caps bound |a|,|b|,|c| below 2e15; quadratic endpoint, exact
    // vertex sign, and angular cross-products are therefore well inside i128.
    let budget = RevoluteAdmission::Indeterminate(RevoluteIndeterminate::Budget);
    let tangent = RevoluteAdmission::Indeterminate(RevoluteIndeterminate::Tangency);
    let short = RevoluteAdmission::Indeterminate(RevoluteIndeterminate::ClearanceShortfall);
    let mut checks = 0;
    let contact = quad(radii);
    if !use_check(&mut checks, spec.max_checks) {
        return Ok(budget);
    }
    match contact.at(lo).cmp(&0) {
        core::cmp::Ordering::Less => return Ok(RevoluteAdmission::InitialOccupied),
        core::cmp::Ordering::Equal => return Ok(tangent),
        core::cmp::Ordering::Greater => {}
    }
    let mut touched = false;
    if !use_check(&mut checks, spec.max_checks) {
        return Ok(budget);
    }
    let end = contact.at(hi);
    if end < 0 {
        return Ok(RevoluteAdmission::Overlap {
            witness: hi.witness(),
        });
    }
    touched |= end == 0;
    if let Some(t) = contact.interior_vertex(lo, hi) {
        if !use_check(&mut checks, spec.max_checks) {
            return Ok(budget);
        }
        let value = contact.vertex_sign_numerator();
        if value < 0 {
            return Ok(RevoluteAdmission::Overlap {
                witness: t.witness(),
            });
        }
        touched |= value == 0;
    }
    if touched {
        return Ok(tangent);
    }
    let margin = quad(radii + i128::from(spec.required_clearance_um));
    for t in [lo, hi] {
        if !use_check(&mut checks, spec.max_checks) {
            return Ok(budget);
        }
        if margin.at(t) <= 0 {
            return Ok(short);
        }
    }
    if margin.interior_vertex(lo, hi).is_some() {
        if !use_check(&mut checks, spec.max_checks) {
            return Ok(budget);
        }
        if margin.vertex_sign_numerator() <= 0 {
            return Ok(short);
        }
    }
    Ok(RevoluteAdmission::Clear {
        clearance_at_least_um: spec.required_clearance_um,
        checks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(center: [i32; 3]) -> RevoluteSpheres {
        RevoluteSpheres {
            orbit_um: 300_000,
            moving_y_um: 0,
            moving_radius_um: 35_000,
            fixed_center_um: center,
            fixed_radius_um: 30_000,
            tan_half_bounds: [-400_000, 400_000],
            required_clearance_um: 4_000,
            max_checks: MAX_HINGE_CHECKS,
        }
    }

    #[test]
    fn lid_passes_entire_interval() {
        assert!(matches!(
            admit_revolute_spheres(fixture([450_000, 0, 0])),
            Ok(RevoluteAdmission::Clear {
                clearance_at_least_um: 4_000,
                ..
            })
        ));
    }

    #[test]
    fn jaw_proxies_overlap_despite_clear_endpoints_and_midpoint() {
        let spec = fixture([285_000, 0, 90_000]);
        // Change just the actual queried pose window to tiny intervals around the
        // two endpoints and the midpoint. Each has positive clearance.
        for anchor in [-400_000, 0, 400_000] {
            let check = RevoluteSpheres {
                tan_half_bounds: [anchor - 1, anchor + 1],
                ..spec
            };
            assert!(matches!(
                admit_revolute_spheres(check),
                Ok(RevoluteAdmission::Clear { .. })
            ));
        }
        let Ok(RevoluteAdmission::Overlap { witness }) = admit_revolute_spheres(spec) else {
            panic!("missing interior witness");
        };
        assert!(witness.numerator > 0);
        // Independent squared surrogate using floating point only in the test.
        let t = witness.numerator as f64 / witness.denominator as f64;
        let angle = 2. * t.atan();
        let d = (300_000. * angle.cos() - 285_000.).hypot(300_000. * angle.sin() - 90_000.);
        assert!(d < 65_000.);
    }

    #[test]
    fn exact_tangency_and_small_positive_clearance_do_not_pass() {
        let tangent = RevoluteIndeterminate::Tangency;
        let near = RevoluteIndeterminate::ClearanceShortfall;
        assert_eq!(
            admit_revolute_spheres(fixture([365_000, 0, 0])),
            Ok(RevoluteAdmission::Indeterminate(tangent))
        );
        assert_eq!(
            admit_revolute_spheres(fixture([368_000, 0, 0])),
            Ok(RevoluteAdmission::Indeterminate(near))
        );
        assert_eq!(
            admit_revolute_spheres(fixture([369_000, 0, 0])),
            Ok(RevoluteAdmission::Indeterminate(near))
        );
        assert!(matches!(
            admit_revolute_spheres(fixture([369_001, 0, 0])),
            Ok(RevoluteAdmission::Clear { .. })
        ));
    }

    #[test]
    fn starts_occupied_and_budget_never_behave_as_clear() {
        let mut occupied = fixture([300_000, 0, 0]);
        occupied.tan_half_bounds = [0, 400_000];
        assert_eq!(
            admit_revolute_spheres(occupied),
            Ok(RevoluteAdmission::InitialOccupied)
        );
        let short = RevoluteSpheres {
            max_checks: 1,
            ..fixture([450_000, 0, 0])
        };
        assert_eq!(
            admit_revolute_spheres(short),
            Ok(RevoluteAdmission::Indeterminate(
                RevoluteIndeterminate::Budget
            ))
        );
    }

    #[test]
    fn input_limits_and_axial_separation() {
        let mut spec = fixture([300_000, 120_000, 0]);
        assert!(matches!(
            admit_revolute_spheres(spec),
            Ok(RevoluteAdmission::Clear { .. })
        ));
        spec.tan_half_bounds[1] = 1_000_001;
        assert_eq!(
            admit_revolute_spheres(spec),
            Err(RevoluteError::AngularBounds)
        );
        spec.tan_half_bounds[1] = 400_000;
        spec.fixed_center_um[1] = i32::MIN;
        assert_eq!(admit_revolute_spheres(spec), Err(RevoluteError::Dimensions));
        spec.fixed_center_um[1] = -MEASURE_LIMIT;
        spec.moving_y_um = MEASURE_LIMIT;
        assert!(matches!(
            admit_revolute_spheres(spec),
            Ok(RevoluteAdmission::Clear { .. })
        ));
    }
}
