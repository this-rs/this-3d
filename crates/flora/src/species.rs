//! The numbers of three species, read on photographs and in yield tables.

use crate::grow::{Order, Species};
use crate::root;

const NONE: Order = Order {
    whorl: 0.0,
    along: 0.0,
    angle: 0.8,
    ratio: 0.0,
    rise: 0.0,
    flat: 0.0,
    leaves: 0.0,
    stays: 0,
};

/// Norway spruce, *Picea abies*: a leader that never yields, a whorl a year, branches that hang under their load and turn up at their end. What they bear hangs from them as the
/// teeth of a comb do, and that is what closes its crown to who looks from the side.
pub fn spruce(years: u16) -> Species {
    Species {
        years,
        leader: 0.52,
        reach: 38.0,
        orders: vec![
            Order {
                whorl: 5.6,
                along: 9.0,
                angle: 1.18,
                ratio: 1.0,
                rise: 0.36,
                leaves: 0.25,
                ..NONE
            },
            Order {
                whorl: 1.9,
                along: 7.0,
                angle: 0.95,
                ratio: 0.48,
                rise: -0.10,
                flat: 1.0,
                leaves: 0.45,
                stays: 22,
            },
            Order {
                ratio: 0.60,
                rise: -0.08,
                flat: 1.0,
                leaves: 0.62,
                stays: 3,
                ..NONE
            },
        ],
        leaf: 9,
        shade: 0.08,
        patience: 2,
        full: 0.70,
        seeks: 0.035,
        least: 0.024,
        strays: 0.05,
        yields: 1e9,
        forks: 0.0,
        pipe: 1.5e-4,
        stiff: 8.0e9,
        creep: 1.0,
        weight: 0.75,
        tuft: (0.020, 0.5, 0.104),
        turns: 0.4,
        joints: 0.3,
        roots: root::SPRUCE,
    }
}

/// Scots pine, *Pinus sylvestris*: it wants light, and drops what has none; old, it stops to rise and its crown spreads.
pub fn pine(years: u16) -> Species {
    Species {
        years,
        leader: 0.50,
        reach: 24.0,
        orders: vec![
            Order {
                whorl: 5.2,
                angle: 1.02,
                ratio: 1.0,
                rise: 0.22,
                leaves: 0.4,
                ..NONE
            },
            Order {
                whorl: 2.8,
                along: 1.4,
                angle: 0.78,
                ratio: 0.46,
                rise: 0.06,
                flat: 0.6,
                leaves: 0.75,
                stays: 12,
            },
            Order {
                whorl: 2.3,
                along: 1.3,
                angle: 0.72,
                ratio: 0.70,
                rise: 0.10,
                flat: 0.3,
                leaves: 0.9,
                stays: 4,
            },
            Order {
                whorl: 0.6,
                angle: 0.7,
                ratio: 0.72,
                rise: 0.10,
                leaves: 0.9,
                stays: 2,
                ..NONE
            },
        ],
        leaf: 4,
        shade: 0.24,
        patience: 2,
        full: 0.85,
        seeks: 0.10,
        least: 0.045,
        strays: 0.13,
        yields: 62.0,
        forks: 0.004,
        pipe: 1.2e-4,
        stiff: 7.0e9,
        creep: 1.4,
        weight: 0.7,
        tuft: (0.052, 0.0, 0.052),
        turns: 1.5,
        joints: 0.45,
        roots: root::PINE,
    }
}

/// Beech, *Fagus sylvatica*: no leader for long, a dome of equal branches, and leaves on the short shoots of the last years.
pub fn beech(years: u16) -> Species {
    Species {
        years,
        leader: 0.55,
        reach: 21.0,
        orders: vec![
            Order {
                along: 4.6,
                angle: 0.72,
                ratio: 1.0,
                rise: 0.12,
                leaves: 0.42,
                ..NONE
            },
            Order {
                along: 3.6,
                angle: 0.80,
                ratio: 0.70,
                rise: 0.02,
                flat: 0.3,
                leaves: 0.42,
                stays: 2,
                ..NONE
            },
            Order {
                along: 3.0,
                angle: 0.80,
                ratio: 0.84,
                rise: 0.0,
                flat: 0.5,
                leaves: 0.42,
                stays: 1,
                ..NONE
            },
        ],
        leaf: 3,
        shade: 0.18,
        patience: 1,
        full: 0.85,
        seeks: 0.16,
        least: 0.12,
        strays: 0.16,
        yields: 45.0,
        forks: 0.05,
        pipe: 1.1e-4,
        stiff: 9.0e9,
        creep: 0.7,
        weight: 0.25,
        tuft: (0.080, 0.0, 0.080),
        turns: 0.35,
        joints: 0.6,
        roots: root::BEECH,
    }
}
