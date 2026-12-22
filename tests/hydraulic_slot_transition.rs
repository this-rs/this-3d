use this_3d::hydraulic::{ExchangeError, RectangularSlot, SubmergedLink};

#[test]
fn slot_wetting_is_continuous_in_both_directions() {
    // At the lip, d(sqrt(head))/dt = -1/8 for these equal tanks.
    let slot = RectangularSlot::new([1.; 2], 0.125, 0.5, 1. / 3., 1., 0.5).unwrap();
    let top = 0.5_f64;
    let adjacent = [
        f64::from_bits(top.to_bits() - 1),
        top,
        f64::from_bits(top.to_bits() + 1),
    ];
    for low in adjacent {
        for reverse in [false, true] {
            let old = if reverse { [low, 0.75] } else { [0.75, low] };
            let mut next = old;
            let v = slot.advance(&mut next, 3.).unwrap().volume_0_to_1_m3;
            let signed = if reverse { -v } else { v };
            assert!((signed - 0.1171875).abs() < 5e-16, "{low:?} {v:?}");
            assert!((next.iter().sum::<f64>() - old.iter().sum::<f64>()).abs() < 4e-16);
        }
    }

    let strict = SubmergedLink::new([1.; 2], top, 0.125, 1., 0.5).unwrap();
    let mut at_lip = [0.75, top];
    assert_eq!(
        strict.advance(&mut at_lip, 3.),
        Err(ExchangeError::UnsubmergedPort)
    );
    assert_eq!(at_lip, [0.75, top]);
}

#[test]
fn slot_crosses_lip_at_implicit_event_time_and_preserves_inventory() {
    // Donor area 2, receiver area 1, high 25/32, low 7/16.
    // At v=1/16, levels are 3/4 and 1/2, so q=1/16 at the lip.
    // The existing implicit segment therefore ends exactly at t=1.
    let slot = RectangularSlot::new([2., 1.], 0.125, 0.5, 1. / 3., 1., 0.5).unwrap();
    let old = [25. / 32., 7. / 16.];
    for dt in [0.99, 1., 1.01, 3., 3600.] {
        let mut next = old;
        let v = slot.advance(&mut next, dt).unwrap().volume_0_to_1_m3;
        assert!((2. * next[0] + next[1] - (2. * old[0] + old[1])).abs() < 5e-16);
        assert!(next[0] >= next[1]);
        if dt < 1. {
            assert!(next[1] < 0.5 && v < 1. / 16.);
        } else {
            // Integrate the remaining wet head as a linear sqrt(head).
            let root = (0.5_f64 - (dt - 1.) * (3. / 32.)).max(0.);
            let expected = 1. / 16. + (0.25 - root * root) / 1.5;
            assert!((v - expected).abs() < 5e-16, "{dt:?} {v:?}");
        }
    }
}

#[test]
fn slot_does_not_wet_when_equilibrium_is_at_or_below_lip() {
    let slot = RectangularSlot::new([1.; 2], 0.125, 0.5, 1. / 3., 1., 0.5).unwrap();
    for old in [[0.625, 0.375], [0.5625, 0.375]] {
        let mut next = old;
        let v = slot.advance(&mut next, 3600.).unwrap().volume_0_to_1_m3;
        assert!(v > 0. && next[1] <= 0.5 && next[1] <= next[0]);
        assert!((next.iter().sum::<f64>() - old.iter().sum::<f64>()).abs() < 4e-16);
    }
}
