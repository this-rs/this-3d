//! Reduced same-head witness, not a 3D container boundary.
use this_3d::porous::{Inventory, Patch, UptakeError};

const AREA: f64 = 0.01;
const LIP: f64 = 0.08;
const OUTLET: f64 = 1.5e-4;
const GRAVITY: f64 = 9.81;
const INITIAL_PORE: f64 = 0.0064 * 0.008;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Tank {
    water: Inventory,
    drained: f64,
}

impl Tank {
    fn initial() -> Self {
        Self {
            water: Inventory::new(0.001, INITIAL_PORE).unwrap(),
            drained: 0.,
        }
    }

    fn head(self) -> f64 {
        self.water.available() / AREA
    }

    // Lie splitting: capillary debit first, then integrate the falling head
    // of the point outlet analytically over the remaining substep operator.
    // The outlet cannot spend liquid credited to the coupon. Reversing the
    // ordering gives a different approximation; neither is an exact coupled
    // step. Convergence is tested against an unsplit independent ODE.
    fn step(
        &mut self,
        patch: Patch,
        dt: f64,
        outlet: f64,
        gravity: f64,
    ) -> Result<(), UptakeError> {
        let mut next = *self;
        patch.advance(&mut next.water, dt)?;
        let head = next.head();
        if dt > 0. && outlet > 0. && gravity > 0. && head > LIP {
            let wet = (head - LIP).sqrt();
            let drop = (outlet * (2. * gravity).sqrt() * dt / (2. * AREA)).min(wet);
            // Difference of squares factored to avoid cancellation at small dt.
            let flux = AREA * drop * (2. * wet - drop);
            let remaining = (next.water.available() - flux).max(AREA * LIP);
            let actual = next.water.available() - remaining;
            next.water = Inventory::new(remaining, next.water.absorbed())?;
            next.drained += actual;
        }
        *self = next;
        Ok(())
    }

    fn volumes(self) -> [f64; 3] {
        [
            self.drained,
            self.water.absorbed() - INITIAL_PORE,
            self.water.available(),
        ]
    }
}

fn coupon(permeable: bool) -> Patch {
    let k = if permeable {
        0.32 * 20e-6 * 20e-6 / 8.
    } else {
        0.
    };
    Patch::new(0.02, 0.2, 0.32, k, 7200., 0.001).unwrap()
}

fn run(seconds: f64, steps: usize, permeable: bool, outlet: f64, gravity: f64) -> Tank {
    let mut tank = Tank::initial();
    for _ in 0..steps {
        tank.step(coupon(permeable), seconds / steps as f64, outlet, gravity)
            .unwrap();
    }
    tank
}

fn main() {
    for seconds in [1., 1.5, 2.] {
        let [drained, uptake, remaining] = run(seconds, 8192, true, OUTLET, GRAVITY).volumes();
        println!(
            "t={seconds:.1}s: drained={:.6} mL, newly absorbed={:.6} mL, remaining={:.6} mL",
            drained * 1e6,
            uptake * 1e6,
            remaining * 1e6
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Continuum capillary depth from tube-scale Washburn, plus a separate
    // explicit RK4 on the scalar outlet integral. Does not call the Tank or
    // Patch step and does not split the head evolution.
    fn reference(seconds: f64) -> [f64; 3] {
        let uptake = |t: f64| 0.0064 * ((0.008_f64.powi(2) + 0.00072 * t).sqrt() - 0.008);
        let rhs = |t: f64, drained: f64| {
            let h = 0.100 - (drained + uptake(t)) / AREA;
            OUTLET * (2. * GRAVITY * (h - LIP).max(0.)).sqrt()
        };
        let n = 16384;
        let dt = seconds / n as f64;
        let mut d = 0.;
        for i in 0..n {
            let t = i as f64 * dt;
            let a = rhs(t, d);
            let b = rhs(t + dt / 2., d + dt * a / 2.);
            let c = rhs(t + dt / 2., d + dt * b / 2.);
            let e = rhs(t + dt, d + dt * c);
            d += dt * (a + 2. * b + 2. * c + e) / 6.;
        }
        [d, uptake(seconds), 0.001 - d - uptake(seconds)]
    }

    #[test]
    fn both_destinations_converge_and_fixed_head_fails_with_exact_mass() {
        let target = reference(1.);
        assert!((target[0] * 1e6 - 59.5392).abs() < 0.0001);
        assert!((target[1] * 1e6 - 128.).abs() < 1e-10);
        let errors = [64, 256, 1024].map(|n| {
            let actual = run(1., n, true, OUTLET, GRAVITY).volumes();
            assert!((actual.iter().sum::<f64>() - 0.001).abs() < 1e-16);
            core::array::from_fn::<_, 3, _>(|i| (actual[i] - target[i]).abs())
        });
        for i in 0..3 {
            assert!(errors[1][i] < 0.4 * errors[0][i], "{errors:?}");
            assert!(errors[2][i] < 0.4 * errors[1][i], "{errors:?}");
            assert!(errors[2][i] < 1.0e-7, "{errors:?}");
        }
        let fixed = OUTLET * (2. * GRAVITY * (0.100 - LIP)).sqrt();
        let fake = [fixed, target[1], 0.001 - fixed - target[1]];
        assert!((fake.iter().sum::<f64>() - 0.001).abs() < 1e-16);
        assert!((fake[0] - target[0]).abs() > 3e-5);
        println!("reference={target:?} m³, absolute errors={errors:?} m³");
    }

    #[test]
    fn outlet_drains_until_dry_while_coupon_continues() {
        let mut tank = run(1.5, 1536, true, OUTLET, GRAVITY);
        assert!(tank.head() < LIP);
        assert!((tank.drained - reference(1.5)[0]).abs() < 1e-7);
        let before = tank;
        for _ in 0..512 {
            tank.step(coupon(true), 1. / 1024., OUTLET, GRAVITY)
                .unwrap();
        }
        assert_eq!(tank.drained, before.drained);
        assert!(tank.water.absorbed() > before.water.absorbed());
        assert!((tank.water.available() - reference(2.)[2]).abs() < 1e-7);
    }

    #[test]
    fn closed_zero_gravity_and_impermeable_are_distinct() {
        let sealed = run(1., 1024, true, 0., GRAVITY);
        let weightless = run(1., 1024, true, OUTLET, 0.);
        assert_eq!(sealed, weightless);
        assert_eq!(sealed.drained, 0.);
        assert!(sealed.water.absorbed() > INITIAL_PORE);
        let no_pores = run(1., 1024, false, OUTLET, GRAVITY);
        let wet: f64 = (0.100 - LIP).sqrt() - OUTLET * (2. * GRAVITY).sqrt() / (2. * AREA);
        let analytical = 0.001 - AREA * (LIP + wet.powi(2));
        assert!((no_pores.drained - analytical).abs() < 1e-15);
        assert_eq!(no_pores.water.absorbed(), INITIAL_PORE);
    }

    #[test]
    fn rejected_step_leaves_all_inventories_unchanged() {
        let mut tank = run(1., 128, true, OUTLET, GRAVITY);
        let before = tank;
        assert_eq!(
            tank.step(coupon(true), f64::NAN, OUTLET, GRAVITY),
            Err(UptakeError::TimeStep)
        );
        assert_eq!(tank, before);
    }
}
