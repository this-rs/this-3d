//! Shared-inventory witness for a finite slit and a horizontal porous coupon.
#[path = "support/rectangular_outlet.rs"]
mod outlet;

use this_3d::porous::{Inventory, Patch, UptakeError};

const AREA: f64 = 0.010;
const INITIAL_VOLUME: f64 = 0.001;
const WIDTH: f64 = 0.030;
const HEIGHT: f64 = 0.005;
const LIP: f64 = 0.09875;
const G: f64 = 9.81;
const VOID_AREA: f64 = 0.001 * 0.32;
const PREWET: f64 = VOID_AREA * 0.008;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Tank {
    inventory: Inventory,
    drained: f64,
}

impl Tank {
    fn new() -> Self {
        Self {
            inventory: Inventory::new(INITIAL_VOLUME, PREWET).unwrap(),
            drained: 0.,
        }
    }

    fn step(&mut self, patch: Patch, dt: f64, width: f64, gravity: f64) -> Result<(), UptakeError> {
        let mut next = *self;
        patch.advance(&mut next.inventory, dt)?;
        // Validate the second boundary only after privately staging uptake.
        if !(0. ..=WIDTH).contains(&width) || !(0. ..=G).contains(&gravity) {
            return Err(UptakeError::Material);
        }
        let available = next.inventory.available();
        let above_lip = (available - AREA * LIP).max(0.);
        let (_, proposed) = outlet::step(above_lip / AREA, dt, width, HEIGHT, gravity, AREA);
        let remaining = (available - proposed.min(above_lip)).max(available - above_lip);
        next.inventory = Inventory::new(remaining, next.inventory.absorbed())?;
        next.drained += available - remaining;
        *self = next;
        Ok(())
    }

    fn volumes(self) -> [f64; 3] {
        [
            self.drained,
            self.inventory.absorbed() - PREWET,
            self.inventory.available(),
        ]
    }
}

fn coupon(permeable: bool) -> Patch {
    let k = if permeable {
        0.32 * 20e-6 * 20e-6 / 8.
    } else {
        0.
    };
    Patch::new(0.001, 0.2, 0.32, k, 7200., 0.001).unwrap()
}

fn run(seconds: f64, steps: usize, permeable: bool, width: f64, gravity: f64) -> Tank {
    let mut tank = Tank::new();
    for _ in 0..steps {
        tank.step(coupon(permeable), seconds / steps as f64, width, gravity)
            .unwrap();
    }
    tank
}

fn main() {
    for second in [1, 3, 4] {
        let seconds = second as f64;
        let [drained, uptake, remaining] = run(seconds, second * 2048, true, WIDTH, G)
            .volumes()
            .map(|v| v * 1e6);
        println!(
            "t={seconds:.1}s: drained={drained:.6} mL, newly absorbed={uptake:.6} mL, remaining={remaining:.6} mL"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Do not call either of the production/example step functions. Use
    // continuous Washburn storage from the tube law and an unsplit RK4 on
    // outlet accumulation. The slit stays in the strictly partial/dry domain;
    // substitution y = h(1-u²) converts the wet-strip velocity to a quadratic
    // in u, for which Simpson integration is exact.
    fn reference(seconds: f64, n: usize) -> [f64; 3] {
        let uptake = |t: f64| 0.00032 * ((0.008_f64.powi(2) + 0.00072 * t).sqrt() - 0.008);
        let rhs = |t: f64, drained: f64| {
            let wet = ((0.001 - drained - uptake(t)) / 0.01 - 0.09875).max(0.);
            assert!(wet < 0.005);
            let strip = |u: f64| 2. * wet * u * (2. * 9.81 * wet).sqrt() * u;
            0.030 * (strip(0.) + 4. * strip(0.5) + strip(1.)) / 6.
        };
        let dt = seconds / n as f64;
        let mut drained = 0.;
        for i in 0..n {
            let t = i as f64 * dt;
            let a = rhs(t, drained);
            let b = rhs(t + dt / 2., drained + dt * a / 2.);
            let c = rhs(t + dt / 2., drained + dt * b / 2.);
            let d = rhs(t + dt, drained + dt * c);
            drained += dt * (a + 2. * b + 2. * c + d) / 6.;
        }
        [drained, uptake(seconds), 0.001 - drained - uptake(seconds)]
    }

    #[test]
    fn both_destinations_converge_to_unsplit_reference_before_and_after_closure() {
        for t in [1., 4.] {
            let expected = reference(t, 32768);
            let ref_error = reference(t, 65536)
                .iter()
                .zip(expected)
                .map(|(x, y)| (x - y).abs())
                .fold(0., f64::max);
            assert!(ref_error < 2e-15);
            let errors = [64, 256, 1024].map(|n| {
                let v = run(t, n, true, WIDTH, G).volumes();
                assert!((v.iter().sum::<f64>() - INITIAL_VOLUME).abs() < 5e-18);
                std::array::from_fn::<_, 3, _>(|i| (v[i] - expected[i]).abs())
            });
            for i in 0..3 {
                assert!(errors[1][i] < 0.36 * errors[0][i], "{errors:?}");
                assert!(errors[2][i] < 0.36 * errors[1][i], "{errors:?}");
                assert!(errors[2][i] < 3e-8, "{errors:?}");
            }
            println!(
                "t={t}s, oracle mL={:?}, per-volume errors (mL)={:?}",
                expected.map(|v| v * 1e6),
                errors.map(|row| row.map(|v| v * 1e6))
            );
        }
        assert!(reference(1., 32768)[2] > AREA * LIP);
        assert!(reference(4., 32768)[2] < AREA * LIP);
    }

    #[test]
    fn closes_below_lip_during_capillary_uptake_and_resumes_exactly() {
        let mut tank = run(3., 3072, true, WIDTH, G);
        assert!(tank.inventory.available() < AREA * LIP);
        let saved = tank;
        for _ in 0..1024 {
            tank.step(coupon(true), 1. / 1024., WIDTH, G).unwrap();
            assert_eq!(tank.drained.to_bits(), saved.drained.to_bits());
        }
        assert!(tank.inventory.absorbed() > saved.inventory.absorbed());
        assert_eq!(tank, run(4., 4096, true, WIDTH, G));
    }

    #[test]
    fn conservatively_wrong_controls_and_rejected_second_boundary() {
        let open = run(4., 1024, true, WIDTH, G);
        let sealed = run(4., 1024, true, 0., G);
        let weightless = run(4., 1024, true, WIDTH, 0.);
        let impermeable = run(4., 1024, false, WIDTH, G);
        for tank in [sealed, weightless, impermeable] {
            assert!((tank.volumes().iter().sum::<f64>() - INITIAL_VOLUME).abs() < 5e-18);
        }
        // Sampling at the center would incorrectly turn this entirely partial opening into a wall.
        assert!(INITIAL_VOLUME / AREA - LIP < HEIGHT / 2.);
        assert_eq!(sealed, weightless);
        assert_eq!(sealed.drained, 0.);
        assert_eq!(sealed.inventory.absorbed(), open.inventory.absorbed());
        assert!((open.drained - reference(4., 32768)[0]).abs() < 1e-8);
        assert!(open.drained > 2e-6);
        assert_eq!(impermeable.inventory.absorbed(), PREWET);
        assert!(
            impermeable.drained > open.drained && impermeable.inventory.available() > AREA * LIP
        );
        let mut unchanged = Tank::new();
        assert_eq!(
            unchanged.step(coupon(true), 0.1, WIDTH, f64::NAN),
            Err(UptakeError::Material)
        );
        assert_eq!(unchanged, Tank::new());
        assert_eq!(
            unchanged.step(coupon(true), -0.1, WIDTH, G),
            Err(UptakeError::TimeStep)
        );
        assert_eq!(unchanged, Tank::new());
    }
}
