//! Single-instance WebAssembly interface. Each studio owns a fresh instance.
//! Include the engine source unchanged, without additional JS dependencies.
#[path = "../../../src/clockwork.rs"]
mod clockwork;

use clockwork::{Movement, STEPS_PER_SECOND};
use std::cell::Cell;

thread_local! {
    static WATCH: Cell<Movement> = Cell::new(Movement::default());
}

fn update(edit: impl FnOnce(&mut Movement)) {
    WATCH.with(|slot| {
        let mut m = slot.get();
        edit(&mut m);
        slot.set(m);
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn frequency() -> u32 {
    STEPS_PER_SECOND
}

#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    WATCH.set(Movement::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn advance(steps: u32) {
    update(|m| m.advance(steps));
}

// Pause at the first substep after release of a locked pallet. A weak
// train can stall mid-lift, so never assume that another release occurs.
#[unsafe(no_mangle)]
pub extern "C" fn next_lift() -> u32 {
    let mut steps = 0;
    update(|m| {
        let mut p = m.pose();
        while !p.stopped && !p.braked && steps < STEPS_PER_SECOND {
            let locked = p.locked;
            m.advance(1);
            steps += 1;
            p = m.pose();
            if locked && !p.locked {
                break;
            }
        }
    });
    steps
}

#[unsafe(no_mangle)]
pub extern "C" fn wind(fraction: f64) {
    update(|m| {
        m.wind(fraction);
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn empty() {
    update(|m| {
        m.discharge();
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn brake(applied: bool) {
    update(|m| m.brake(applied));
}

#[unsafe(no_mangle)]
pub extern "C" fn value(field: u32) -> f64 {
    let pose = WATCH.get().pose();
    match field {
        0 => pose.escape,
        1 => pose.balance,
        2 => pose.lever,
        3 => pose.beats as f64,
        4 => pose.winding,
        5 => pose.energy,
        6 => pose.speed,
        7 => pose.braked as u8 as f64,
        8 => pose.stopped as u8 as f64,
        9 => pose.locked as u8 as f64,
        _ => f64::NAN,
    }
}
