//! The muscles and the bones that show under the skin of a body, all of them on the ordinary one, arms out, left side (the right mirrors it): each goes from where it holds to
//! where it pulls, with its belly and its tendon. Skin does not lie on a muscle but on the fat over it, and fat fills hollows first: two neighbours meet in a groove as deep as
//! what is over them is thin. So a body is not drawn lean or soft; it is the same muscles, more or less covered.

use crate::genes::{Genes, lisse};
use glam::{Vec2, Vec3};

/// Where a man's nipples are on the ordinary body, from the front.
pub const NIPPLE: [f32; 2] = [0.103, 1.272];

/// Whether it is flesh that work makes bigger, or bone and tendon.
#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Flesh,
    Bone,
}
/// One of them: its way over the skin, how wide it is at its start, its belly and its end (metres, to each side), how high it stands, where it looks.
struct Strand {
    way: &'static [[f32; 3]],
    wide: [f32; 3],
    high: f32,
    /// Where along its way its belly is (0 to 1), and how much of its height is left at its ends.
    belly: f32,
    ends: [f32; 2],
    looks: [f32; 3],
    kind: Kind,
    /// How much of it a woman has, against a man.
    woman: f32,
}

const fn flesh(
    way: &'static [[f32; 3]],
    wide: [f32; 3],
    high: f32,
    belly: f32,
    ends: [f32; 2],
    looks: [f32; 3],
    woman: f32,
) -> Strand {
    Strand {
        way,
        wide,
        high,
        belly,
        ends,
        looks,
        kind: Kind::Flesh,
        woman,
    }
}
const fn bone(
    way: &'static [[f32; 3]],
    wide: [f32; 3],
    high: f32,
    ends: [f32; 2],
    looks: [f32; 3],
) -> Strand {
    Strand {
        way,
        wide,
        high,
        belly: 0.5,
        ends,
        looks,
        kind: Kind::Bone,
        woman: 1.0,
    }
}

/// A muscle that is a sheet, thick and with an edge: where its edges are (seen from the front or from the back, turning as a clock does not), how gently it goes down at each of
/// them, how thick it is, and where it is thickest. A band is round; a sheet is not: it is by its edges that a chest is known.
struct Plate {
    edge: &'static [[f32; 2]],
    soft: &'static [f32],
    high: f32,
    full: [f32; 2],
    looks: [f32; 3],
    woman: f32,
}
const PLATES: &[Plate] = &[
    // The chest: from the breastbone and the inner half of the collarbone to the front fold of the armpit. Steep at its lower edge, lost under the collarbone.
    Plate {
        edge: &[
            [0.010, 1.300],
            [0.030, 1.254],
            [0.092, 1.237],
            [0.150, 1.264],
            [0.186, 1.338],
            [0.150, 1.392],
            [0.060, 1.408],
            [0.010, 1.392],
        ],
        // (The last one runs along the breastbone: a slope, or the two sides make a gully of it.)
        soft: &[0.024, 0.026, 0.026, 0.028, 0.030, 0.050, 0.055, 0.030],
        high: 0.0125,
        full: [0.108, 1.292],
        looks: FRONT,
        woman: 0.12,
    },
    // The belly: four pairs of blocks, each cut from the next by a tendon.
    Plate {
        edge: &[
            [0.005, 1.182],
            [0.060, 1.176],
            [0.064, 1.214],
            [0.030, 1.226],
            [0.005, 1.224],
        ],
        soft: &[0.011, 0.014, 0.016, 0.014, 0.008],
        high: 0.0050,
        full: [0.034, 1.200],
        looks: FRONT,
        woman: 0.35,
    },
    Plate {
        edge: &[
            [0.005, 1.130],
            [0.061, 1.126],
            [0.062, 1.170],
            [0.005, 1.175],
        ],
        soft: &[0.011, 0.014, 0.011, 0.008],
        high: 0.0054,
        full: [0.034, 1.150],
        looks: FRONT,
        woman: 0.35,
    },
    Plate {
        edge: &[
            [0.005, 1.066],
            [0.058, 1.066],
            [0.061, 1.120],
            [0.005, 1.123],
        ],
        soft: &[0.014, 0.014, 0.011, 0.008],
        high: 0.0050,
        full: [0.033, 1.096],
        looks: FRONT,
        woman: 0.35,
    },
    // The wing of the back, from the loins to the arm: seen from the front, it is what makes a trunk wider at the armpits than at the waist.
    Plate {
        edge: &[
            [0.040, 1.040],
            [0.120, 1.100],
            [0.172, 1.240],
            [0.186, 1.320],
            [0.120, 1.300],
            [0.040, 1.200],
        ],
        soft: &[0.050, 0.030, 0.022, 0.030, 0.040, 0.040],
        high: 0.0130,
        full: [0.140, 1.240],
        looks: [0.6, 0.0, -0.8],
        woman: 0.35,
    },
];

const FRONT: [f32; 3] = [0.0, 0.0, 1.0];
const BACK: [f32; 3] = [0.0, 0.0, -1.0];
const SIDE: [f32; 3] = [1.0, 0.0, 0.0];
const INNER: [f32; 3] = [-1.0, 0.0, 0.2];
const ABOVE: [f32; 3] = [0.7, 0.7, 0.0];
const UNDER: [f32; 3] = [-0.7, -0.7, 0.2];

const STRANDS: &[Strand] = &[
    // The chest: a fan, from the collarbone and the breastbone to the arm.
    flesh(
        &[
            [0.045, 1.392, 0.09],
            [0.115, 1.385, 0.07],
            [0.190, 1.365, 0.03],
        ],
        [0.014, 0.024, 0.014],
        0.0020,
        0.45,
        [0.2, 0.3],
        FRONT,
        0.6,
    ),
    flesh(
        &[
            [0.014, 1.350, 0.10],
            [0.095, 1.350, 0.09],
            [0.190, 1.358, 0.03],
        ],
        [0.020, 0.028, 0.013],
        0.0030,
        0.45,
        [0.45, 0.3],
        FRONT,
        0.35,
    ),
    flesh(
        &[
            [0.014, 1.305, 0.11],
            [0.090, 1.308, 0.10],
            [0.185, 1.350, 0.03],
        ],
        [0.020, 0.028, 0.012],
        0.0034,
        0.45,
        [0.5, 0.25],
        FRONT,
        0.10,
    ),
    flesh(
        &[
            [0.020, 1.262, 0.12],
            [0.085, 1.272, 0.11],
            [0.180, 1.340, 0.03],
        ],
        [0.016, 0.022, 0.011],
        0.0034,
        0.42,
        [0.45, 0.2],
        FRONT,
        0.0,
    ),
    // The shoulder: three heads that meet half-way down the arm.
    flesh(
        &[
            [0.135, 1.432, 0.02],
            [0.192, 1.392, 0.02],
            [0.258, 1.322, 0.00],
        ],
        [0.014, 0.024, 0.009],
        0.0060,
        0.42,
        [0.15, 0.1],
        [0.4, 0.3, 0.9],
        0.45,
    ),
    flesh(
        &[
            [0.172, 1.455, -0.03],
            [0.222, 1.408, -0.03],
            [0.266, 1.330, -0.02],
        ],
        [0.018, 0.026, 0.010],
        0.0060,
        0.42,
        [0.15, 0.1],
        ABOVE,
        0.5,
    ),
    flesh(
        &[
            [0.120, 1.432, -0.09],
            [0.196, 1.388, -0.08],
            [0.260, 1.322, -0.04],
        ],
        [0.014, 0.024, 0.009],
        0.0060,
        0.45,
        [0.1, 0.1],
        [0.4, 0.3, -0.9],
        0.45,
    ),
    // The arm.
    flesh(
        &[
            [0.212, 1.360, 0.02],
            [0.268, 1.300, 0.03],
            [0.332, 1.232, 0.03],
        ],
        [0.011, 0.021, 0.007],
        0.0095,
        0.55,
        [0.1, 0.15],
        [0.1, 0.1, 1.0],
        0.45,
    ),
    flesh(
        &[
            [0.268, 1.308, -0.01],
            [0.310, 1.262, 0.00],
            [0.342, 1.232, 0.01],
        ],
        [0.007, 0.011, 0.007],
        0.0050,
        0.55,
        [0.1, 0.2],
        ABOVE,
        0.5,
    ),
    flesh(
        &[
            [0.180, 1.352, -0.07],
            [0.245, 1.290, -0.06],
            [0.300, 1.240, -0.05],
        ],
        [0.012, 0.018, 0.009],
        0.0080,
        0.45,
        [0.1, 0.05],
        [-0.4, -0.4, -0.9],
        0.5,
    ),
    flesh(
        &[
            [0.232, 1.372, -0.07],
            [0.272, 1.325, -0.06],
            [0.3175, 1.272, -0.05],
        ],
        [0.010, 0.016, 0.008],
        0.0080,
        0.45,
        [0.1, 0.05],
        [0.4, 0.4, -0.9],
        0.5,
    ),
    bone(
        &[[0.330, 1.242, -0.06], [0.352, 1.216, -0.06]],
        [0.008, 0.009, 0.008],
        0.0040,
        [0.7, 0.7],
        BACK,
    ),
    bone(
        &[[0.366, 1.240, -0.02], [0.370, 1.236, -0.02]],
        [0.007, 0.008, 0.007],
        0.0020,
        [0.8, 0.8],
        ABOVE,
    ),
    bone(
        &[[0.330, 1.205, -0.02], [0.334, 1.202, -0.02]],
        [0.007, 0.008, 0.007],
        0.0030,
        [0.8, 0.8],
        UNDER,
    ),
    // The forearm: what lifts the hand, outside; what closes it, inside.
    flesh(
        &[
            [0.322, 1.272, 0.01],
            [0.392, 1.222, 0.05],
            [0.475, 1.160, 0.10],
        ],
        [0.009, 0.017, 0.006],
        0.0072,
        0.32,
        [0.2, 0.0],
        [0.6, 0.7, 0.5],
        0.5,
    ),
    flesh(
        &[
            [0.362, 1.238, -0.02],
            [0.420, 1.200, 0.02],
            [0.500, 1.145, 0.09],
        ],
        [0.009, 0.014, 0.006],
        0.0070,
        0.32,
        [0.2, 0.0],
        [0.7, 0.6, -0.4],
        0.5,
    ),
    flesh(
        &[
            [0.332, 1.206, 0.00],
            [0.388, 1.172, 0.05],
            [0.490, 1.120, 0.11],
        ],
        [0.010, 0.018, 0.006],
        0.0068,
        0.32,
        [0.2, 0.0],
        [-0.5, -0.8, 0.3],
        0.5,
    ),
    bone(
        &[
            [0.352, 1.212, -0.05],
            [0.440, 1.150, 0.02],
            [0.528, 1.105, 0.10],
        ],
        [0.004, 0.004, 0.005],
        0.0014,
        [0.8, 0.9],
        [-0.1, -0.5, -0.9],
    ),
    bone(
        &[[0.536, 1.124, 0.112], [0.538, 1.122, 0.114]],
        [0.007, 0.008, 0.007],
        0.0030,
        [0.9, 0.9],
        [0.5, 0.5, -0.7],
    ),
    // The belly: two columns, cut by three tendons, and the navel's own.
    flesh(
        &[[0.034, 1.222, 0.12], [0.034, 1.184, 0.12]],
        [0.022, 0.026, 0.024],
        0.0060,
        0.5,
        [0.45, 0.35],
        FRONT,
        0.55,
    ),
    flesh(
        &[[0.034, 1.166, 0.12], [0.034, 1.126, 0.12]],
        [0.022, 0.026, 0.024],
        0.0066,
        0.5,
        [0.35, 0.35],
        FRONT,
        0.55,
    ),
    flesh(
        &[[0.034, 1.108, 0.12], [0.033, 1.062, 0.12]],
        [0.022, 0.026, 0.023],
        0.0064,
        0.5,
        [0.35, 0.35],
        FRONT,
        0.55,
    ),
    flesh(
        &[
            [0.032, 1.044, 0.12],
            [0.030, 0.975, 0.11],
            [0.018, 0.900, 0.09],
        ],
        [0.022, 0.026, 0.014],
        0.0052,
        0.35,
        [0.35, 0.1],
        FRONT,
        0.7,
    ),
    // The flank: a sheet that ends in a fold over the hip, and the fingers that hold the ribs.
    flesh(
        &[
            [0.128, 1.165, 0.06],
            [0.132, 1.100, 0.05],
            [0.140, 1.025, 0.05],
        ],
        [0.026, 0.034, 0.028],
        0.0045,
        0.6,
        [0.2, 0.5],
        [0.9, 0.0, 0.5],
        0.45,
    ),
    flesh(
        &[[0.095, 1.232, 0.10], [0.142, 1.268, 0.04]],
        [0.007, 0.010, 0.009],
        0.0050,
        0.45,
        [0.1, 0.2],
        [0.8, 0.0, 0.6],
        0.3,
    ),
    flesh(
        &[[0.100, 1.205, 0.10], [0.146, 1.240, 0.03]],
        [0.007, 0.010, 0.009],
        0.0052,
        0.45,
        [0.1, 0.2],
        [0.8, 0.0, 0.6],
        0.3,
    ),
    flesh(
        &[[0.105, 1.178, 0.09], [0.148, 1.212, 0.03]],
        [0.007, 0.010, 0.009],
        0.0048,
        0.45,
        [0.1, 0.2],
        [0.8, 0.0, 0.6],
        0.3,
    ),
    flesh(
        &[[0.110, 1.150, 0.08], [0.148, 1.182, 0.02]],
        [0.007, 0.010, 0.008],
        0.0042,
        0.45,
        [0.1, 0.2],
        [0.8, 0.0, 0.6],
        0.3,
    ),
    // The collarbone, bent like an S from the breastbone to the end of the shoulder.
    bone(
        &COLLARBONE,
        [0.0120, 0.0085, 0.0100],
        0.0085,
        [1.0, 0.7],
        [0.0, 0.5, 0.85],
    ),
    // The edge of the ribs, and the front of the hip bone.
    bone(
        &[
            [0.012, 1.236, 0.12],
            [0.062, 1.200, 0.12],
            [0.112, 1.125, 0.08],
        ],
        [0.007, 0.008, 0.009],
        0.0036,
        [0.3, 0.2],
        FRONT,
    ),
    bone(
        &[
            [0.108, 0.985, 0.10],
            [0.130, 1.010, 0.07],
            [0.152, 1.022, 0.02],
        ],
        [0.008, 0.009, 0.010],
        0.0040,
        [1.0, 0.2],
        [0.6, 0.2, 0.8],
    ),
    // The back: two ropes along the spine, the great wing from the arm to the loins, the slope of the neck, what covers the shoulder blade.
    flesh(
        &[
            [0.032, 0.965, -0.08],
            [0.034, 1.070, -0.08],
            [0.036, 1.220, -0.11],
            [0.034, 1.340, -0.12],
        ],
        [0.018, 0.022, 0.016],
        0.0085,
        0.35,
        [0.4, 0.05],
        BACK,
        0.65,
    ),
    flesh(
        &[
            [0.182, 1.310, -0.05],
            [0.150, 1.235, -0.08],
            [0.095, 1.130, -0.09],
            [0.040, 1.030, -0.08],
        ],
        [0.020, 0.034, 0.018],
        0.0105,
        0.32,
        [0.4, 0.0],
        [0.6, 0.0, -0.8],
        0.4,
    ),
    flesh(
        &[
            [0.012, 1.420, -0.10],
            [0.070, 1.436, -0.09],
            [0.145, 1.440, -0.06],
        ],
        [0.022, 0.024, 0.012],
        0.0035,
        0.5,
        [0.4, 0.2],
        [0.0, 0.5, -0.9],
        0.45,
    ),
    flesh(
        &[
            [0.012, 1.370, -0.12],
            [0.060, 1.390, -0.12],
            [0.115, 1.415, -0.10],
        ],
        [0.018, 0.022, 0.010],
        0.0050,
        0.45,
        [0.4, 0.2],
        BACK,
        0.45,
    ),
    flesh(
        &[
            [0.012, 1.200, -0.12],
            [0.040, 1.290, -0.12],
            [0.075, 1.370, -0.12],
        ],
        [0.010, 0.022, 0.012],
        0.0045,
        0.65,
        [0.1, 0.3],
        BACK,
        0.45,
    ),
    flesh(
        &[
            [0.085, 1.350, -0.13],
            [0.130, 1.345, -0.11],
            [0.180, 1.365, -0.08],
        ],
        [0.022, 0.026, 0.012],
        0.0055,
        0.4,
        [0.35, 0.2],
        BACK,
        0.5,
    ),
    flesh(
        &[
            [0.095, 1.285, -0.13],
            [0.135, 1.305, -0.10],
            [0.178, 1.340, -0.07],
        ],
        [0.012, 0.018, 0.012],
        0.0050,
        0.45,
        [0.3, 0.2],
        BACK,
        0.5,
    ),
    bone(
        &[
            [0.066, 1.372, -0.13],
            [0.120, 1.408, -0.11],
            [0.170, 1.438, -0.07],
        ],
        [0.006, 0.006, 0.008],
        0.0030,
        [0.7, 0.9],
        [0.0, 0.3, -0.9],
    ),
    bone(
        &[
            [0.064, 1.372, -0.13],
            [0.070, 1.310, -0.13],
            [0.088, 1.252, -0.12],
        ],
        [0.006, 0.006, 0.008],
        0.0034,
        [0.6, 0.8],
        BACK,
    ),
    // The seat.
    flesh(
        &[
            [0.040, 0.985, -0.09],
            [0.078, 0.915, -0.13],
            [0.128, 0.835, -0.09],
        ],
        [0.030, 0.048, 0.024],
        0.0120,
        0.5,
        [0.1, 0.05],
        BACK,
        0.9,
    ),
    flesh(
        &[
            [0.110, 1.000, -0.05],
            [0.145, 0.950, -0.04],
            [0.165, 0.895, -0.01],
        ],
        [0.026, 0.030, 0.014],
        0.0080,
        0.4,
        [0.2, 0.1],
        [0.8, 0.0, -0.5],
        0.8,
    ),
    bone(
        &[[0.172, 0.892, 0.00], [0.174, 0.886, 0.00]],
        [0.014, 0.016, 0.014],
        0.0025,
        [0.9, 0.9],
        SIDE,
    ),
    // The thigh, in front: four heads that pull the knee, and the long one that crosses them.
    flesh(
        &[
            [0.105, 0.905, 0.08],
            [0.108, 0.740, 0.09],
            [0.128, 0.560, 0.05],
        ],
        [0.014, 0.024, 0.010],
        0.0110,
        0.42,
        [0.1, 0.1],
        FRONT,
        0.6,
    ),
    flesh(
        &[
            [0.165, 0.820, 0.02],
            [0.168, 0.690, 0.04],
            [0.156, 0.535, 0.03],
        ],
        [0.020, 0.028, 0.012],
        0.0110,
        0.55,
        [0.1, 0.15],
        [0.9, 0.0, 0.5],
        0.6,
    ),
    flesh(
        &[
            [0.075, 0.700, 0.05],
            [0.088, 0.610, 0.05],
            [0.104, 0.520, 0.03],
        ],
        [0.014, 0.022, 0.014],
        0.0125,
        0.72,
        [0.05, 0.25],
        [-0.6, 0.0, 0.8],
        0.6,
    ),
    flesh(
        &[
            [0.125, 0.965, 0.07],
            [0.075, 0.780, 0.05],
            [0.066, 0.640, -0.01],
            [0.092, 0.480, -0.02],
        ],
        [0.007, 0.010, 0.006],
        0.0040,
        0.4,
        [0.5, 0.2],
        [-0.4, 0.0, 0.8],
        0.6,
    ),
    flesh(
        &[
            [0.030, 0.860, 0.04],
            [0.045, 0.760, 0.02],
            [0.072, 0.640, 0.00],
        ],
        [0.020, 0.028, 0.012],
        0.0080,
        0.4,
        [0.2, 0.05],
        INNER,
        0.8,
    ),
    // The thigh, behind.
    flesh(
        &[
            [0.085, 0.820, -0.09],
            [0.128, 0.690, -0.09],
            [0.166, 0.520, -0.05],
        ],
        [0.014, 0.022, 0.008],
        0.0100,
        0.45,
        [0.1, 0.35],
        [0.3, 0.0, -0.9],
        0.7,
    ),
    flesh(
        &[
            [0.072, 0.820, -0.09],
            [0.080, 0.690, -0.10],
            [0.098, 0.505, -0.06],
        ],
        [0.014, 0.021, 0.007],
        0.0100,
        0.45,
        [0.1, 0.35],
        [-0.3, 0.0, -0.9],
        0.7,
    ),
    // The knee.
    bone(
        &[[0.131, 0.530, 0.05], [0.133, 0.500, 0.05]],
        [0.018, 0.022, 0.016],
        0.0060,
        [0.7, 0.6],
        FRONT,
    ),
    bone(
        &[[0.134, 0.480, 0.04], [0.137, 0.440, 0.04]],
        [0.007, 0.006, 0.008],
        0.0042,
        [0.7, 1.0],
        FRONT,
    ),
    bone(
        &[[0.092, 0.498, -0.01], [0.093, 0.488, -0.01]],
        [0.012, 0.014, 0.012],
        0.0030,
        [0.8, 0.8],
        INNER,
    ),
    bone(
        &[[0.176, 0.450, -0.03], [0.177, 0.444, -0.03]],
        [0.007, 0.008, 0.007],
        0.0035,
        [0.9, 0.9],
        SIDE,
    ),
    // The leg: the shin, what lifts the foot, the two heads of the calf and what is under them, the great tendon.
    bone(
        &[
            [0.137, 0.440, 0.03],
            [0.146, 0.300, 0.01],
            [0.158, 0.120, -0.03],
        ],
        [0.005, 0.0045, 0.005],
        0.0030,
        [0.9, 0.7],
        [-0.3, 0.0, 0.9],
    ),
    flesh(
        &[
            [0.152, 0.440, 0.02],
            [0.164, 0.340, 0.01],
            [0.166, 0.160, -0.01],
        ],
        [0.009, 0.013, 0.005],
        0.0065,
        0.3,
        [0.3, 0.1],
        [0.4, 0.0, 0.9],
        0.6,
    ),
    flesh(
        &[
            [0.172, 0.430, -0.03],
            [0.186, 0.330, -0.03],
            [0.190, 0.160, -0.06],
        ],
        [0.008, 0.012, 0.005],
        0.0050,
        0.3,
        [0.3, 0.1],
        SIDE,
        0.6,
    ),
    flesh(
        &[
            [0.112, 0.475, -0.07],
            [0.116, 0.375, -0.09],
            [0.150, 0.270, -0.08],
        ],
        [0.012, 0.023, 0.010],
        0.0130,
        0.48,
        [0.1, 0.05],
        [-0.5, 0.0, -0.8],
        0.7,
    ),
    flesh(
        &[
            [0.152, 0.475, -0.08],
            [0.168, 0.385, -0.09],
            [0.170, 0.290, -0.08],
        ],
        [0.012, 0.021, 0.010],
        0.0110,
        0.48,
        [0.1, 0.05],
        [0.4, 0.0, -0.9],
        0.7,
    ),
    flesh(
        &[
            [0.186, 0.360, -0.05],
            [0.186, 0.260, -0.07],
            [0.180, 0.170, -0.09],
        ],
        [0.007, 0.011, 0.006],
        0.0045,
        0.4,
        [0.1, 0.1],
        [0.8, 0.0, -0.5],
        0.7,
    ),
    bone(
        &[
            [0.170, 0.240, -0.10],
            [0.176, 0.140, -0.11],
            [0.178, 0.060, -0.11],
        ],
        [0.010, 0.006, 0.010],
        0.0055,
        [0.1, 0.8],
        BACK,
    ),
    // The ankle and the foot.
    bone(
        &[[0.144, 0.088, -0.05], [0.145, 0.082, -0.05]],
        [0.012, 0.013, 0.012],
        0.0055,
        [0.9, 0.9],
        INNER,
    ),
    bone(
        &[[0.210, 0.074, -0.07], [0.211, 0.068, -0.07]],
        [0.011, 0.012, 0.011],
        0.0055,
        [0.9, 0.9],
        SIDE,
    ),
    bone(
        &[
            [0.170, 0.095, -0.01],
            [0.168, 0.055, 0.05],
            [0.160, 0.030, 0.10],
        ],
        [0.004, 0.003, 0.003],
        0.0022,
        [0.8, 0.2],
        [0.0, 1.0, 0.3],
    ),
];

/// Where the left collarbone goes on the ordinary body: from the breastbone to the end of the shoulder.
pub const COLLARBONE: [[f32; 3]; 5] = [
    [0.022, 1.403, 0.088],
    [0.058, 1.417, 0.080],
    [0.104, 1.437, 0.050],
    [0.150, 1.456, 0.012],
    [0.180, 1.463, -0.018],
];

/// A furrow: where two bodies of muscle hold on the same line, or a fold.
struct Furrow {
    way: &'static [[f32; 3]],
    wide: f32,
    deep: f32,
    looks: [f32; 3],
}
const FURROWS: &[Furrow] = &[
    // The hollow over a collarbone, and the one under it, between the chest and the shoulder.
    Furrow {
        way: &[[0.046, 1.436, 0.060], [0.110, 1.462, 0.012]],
        wide: 0.013,
        deep: 0.0052,
        looks: [0.0, 0.7, 0.7],
    },
    Furrow {
        way: &[
            [0.092, 1.412, 0.066],
            [0.128, 1.420, 0.045],
            [0.158, 1.386, 0.042],
        ],
        wide: 0.011,
        deep: 0.0042,
        looks: [0.2, 0.3, 0.9],
    },
    // Between the two halves of the chest, and of the belly; the spine; the groin; under the seat; beside the kneecap; before the great tendon.
    Furrow {
        way: &[[0.0, 1.375, 0.10], [0.0, 1.240, 0.12]],
        wide: 0.010,
        deep: 0.0035,
        looks: FRONT,
    },
    Furrow {
        way: &[[0.0, 1.225, 0.12], [0.0, 1.070, 0.12]],
        wide: 0.009,
        deep: 0.0040,
        looks: FRONT,
    },
    Furrow {
        way: &[
            [0.066, 1.190, 0.11],
            [0.070, 1.090, 0.11],
            [0.060, 0.990, 0.10],
        ],
        wide: 0.010,
        deep: 0.0032,
        looks: FRONT,
    },
    Furrow {
        way: &[
            [0.0, 1.400, -0.12],
            [0.0, 1.200, -0.12],
            [0.0, 1.000, -0.08],
        ],
        wide: 0.012,
        deep: 0.0065,
        looks: BACK,
    },
    Furrow {
        way: &[
            [0.118, 0.975, 0.10],
            [0.070, 0.915, 0.09],
            [0.030, 0.872, 0.07],
        ],
        wide: 0.009,
        deep: 0.0050,
        looks: FRONT,
    },
    Furrow {
        way: &[
            [0.030, 0.822, -0.09],
            [0.080, 0.815, -0.10],
            [0.125, 0.828, -0.09],
        ],
        wide: 0.007,
        deep: 0.0055,
        looks: BACK,
    },
    Furrow {
        way: &[[0.108, 0.520, 0.04], [0.112, 0.480, 0.04]],
        wide: 0.009,
        deep: 0.0030,
        looks: FRONT,
    },
    Furrow {
        way: &[[0.156, 0.520, 0.04], [0.154, 0.480, 0.04]],
        wide: 0.008,
        deep: 0.0025,
        looks: FRONT,
    },
    Furrow {
        way: &[[0.160, 0.150, -0.09], [0.158, 0.085, -0.09]],
        wide: 0.010,
        deep: 0.0045,
        looks: INNER,
    },
    Furrow {
        way: &[[0.198, 0.150, -0.10], [0.200, 0.085, -0.10]],
        wide: 0.010,
        deep: 0.0045,
        looks: SIDE,
    },
];

/// How far `q` is from this way, along the skin whose normal is `n`; how far along it (0 to 1); how much it is on the same side of the flesh.
fn along(way: &[[f32; 3]], q: Vec3, n: Vec3) -> (f32, f32, f32) {
    let mut best = (f32::MAX, 0.0, 0.0);
    let whole = (way.len() - 1) as f32;
    for (k, w) in way.windows(2).enumerate() {
        let (a, b) = (Vec3::from(w[0]), Vec3::from(w[1]));
        let e = b - a;
        let t = ((q - a).dot(e) / e.length_squared()).clamp(0.0, 1.0);
        let d = q - a - e * t;
        let deep = d.dot(n);
        let far = (d - n * deep).length();
        // (What is deeper than a hand's breadth is on the other side.)
        let far = far + (deep.abs() - 0.05).max(0.0);
        if far < best.0 {
            best = (far, (k as f32 + t) / whole, lisse(0.09, 0.05, deep.abs()));
        }
    }
    best
}

/// Which muscle of an arm or of a shoulder each of these is, by the name `arm` gives it: of the strands, by their rank, then of the plates.
const OF_ARM: &[(&str, &[usize], &[usize])] = &[
    ("chest, high", &[0], &[]),
    ("chest, middle", &[1], &[0]),
    ("chest, low", &[2, 3], &[]),
    ("deltoid, front", &[4], &[]),
    ("deltoid, side", &[5], &[]),
    ("deltoid, back", &[6], &[]),
    ("biceps", &[7], &[]),
    ("under the biceps", &[8], &[]),
    ("triceps, long", &[9], &[]),
    ("triceps, side", &[10], &[]),
    ("forearm, thumb", &[14], &[]),
    ("forearm, back", &[15], &[]),
    ("forearm, inside", &[16], &[]),
    ("wing", &[32], &[WING]),
    ("neck, high", &[33], &[]),
    ("neck, middle", &[34], &[]),
    ("neck, low", &[35], &[]),
    ("under the spine", &[36], &[]),
    ("round", &[37], &[]),
];
/// The last of the plates.
const WING: usize = PLATES.len() - 1;

/// How much of everything there is on this person.
#[derive(Debug, Clone, Copy)]
pub struct Covered {
    /// How big the muscles are (1: someone who does not train), and how thick the fat is over them, in metres.
    pub flesh: f32,
    pub fat: f32,
    pub woman: f32,
}

impl Covered {
    pub fn of(g: &Genes) -> Self {
        let woman = lisse(0.3, -0.5, g.sex);
        let old = ((g.age - 30.0) / 50.0).clamp(0.0, 1.0);
        let fat = crate::tailor::Measures::drawn(g).thick(woman);
        Self {
            flesh: ((0.95 + 0.27 * g.build.muscle) * (1.0 - 0.3 * old)).clamp(0.25, 1.95),
            // (A part of it: on the belly there is more than over a shin.)
            fat: (0.42 * fat).clamp(0.0010, 0.016),
            woman,
        }
    }

    /// How much what is under it raises the skin (metres), at this point of the ordinary body.
    pub fn raise(&self, q: Vec3, n: Vec3) -> f32 {
        self.raised(q, n, None)
    }
    /// How much more, when this muscle (of those `arm` names) stands higher by a tenth.
    pub fn swells(&self, q: Vec3, n: Vec3, muscle: &str) -> f32 {
        let Some(m) = OF_ARM.iter().find(|m| m.0 == muscle) else {
            return 0.0;
        };
        self.raised(q, n, Some((m.1, m.2))) - self.raised(q, n, None)
    }
    /// (`works`: which strands and which plates stand higher by a tenth.)
    fn raised(&self, q: Vec3, n: Vec3, works: Option<(&[usize], &[usize])>) -> f32 {
        let side = |v: Vec3| Vec3::new(if q.x < 0.0 { -v.x } else { v.x }, v.y, v.z);
        let (q, n) = (side(q), side(n));
        // (Fat fills between two shapes as far as it is thick: a soft greatest of them all.)
        let soft = 0.35 * self.fat + 0.0006;
        let mut sum = 1.0f32;
        let more = |on: bool| if on { 1.1 } else { 1.0 };
        for (k, s) in STRANDS.iter().enumerate() {
            let faces = lisse(-0.05, 0.4, n.dot(Vec3::from(s.looks).normalize()));
            if faces <= 0.0 {
                continue;
            }
            let (far, t, same) = along(s.way, q, n);
            let wide = if t < s.belly {
                s.wide[0] + (s.wide[1] - s.wide[0]) * lisse(0.0, s.belly, t)
            } else {
                s.wide[1] + (s.wide[2] - s.wide[1]) * lisse(s.belly, 1.0, t)
            };
            let x = far / wide;
            if x > 1.6 || same <= 0.0 {
                continue;
            }
            // (Round on top, and down to the bone at its edge.)
            let round = (1.0 - (x / 1.6).powi(2)).max(0.0).powf(1.5);
            let rise = if t < s.belly {
                s.ends[0] + (1.0 - s.ends[0]) * lisse(0.0, s.belly, t)
            } else {
                s.ends[1] + (1.0 - s.ends[1]) * lisse(1.0, s.belly, t)
            };
            let much = match s.kind {
                // (An arm is as big around as its measure says: with bellies that stood out twice as far it was pinched at both ends. The larger its muscles, the more of it they are, all along.)
                Kind::Flesh if (7..=10).contains(&k) => {
                    self.flesh.min(1.0 + 0.40 * (self.flesh - 1.0))
                        * (1.0 + (s.woman - 1.0) * self.woman)
                }
                Kind::Flesh => self.flesh * (1.0 + (s.woman - 1.0) * self.woman),
                Kind::Bone => 0.8 - 0.25 * self.woman,
            };
            let works = more(works.is_some_and(|w| w.0.contains(&k)));
            sum += (s.high * much * works * round * rise * faces * same / soft).exp() - 1.0;
        }
        for (rank, s) in PLATES.iter().enumerate() {
            let faces = lisse(-0.05, 0.45, n.dot(Vec3::from(s.looks).normalize()));
            if faces <= 0.0 || q.z * s.looks[2] < -0.02 {
                continue;
            }
            let p = Vec2::new(q.x, q.y);
            let mut on = 1.0f32;
            for (k, soft) in s.soft.iter().enumerate() {
                let (a, b) = (
                    Vec2::from(s.edge[k]),
                    Vec2::from(s.edge[(k + 1) % s.edge.len()]),
                );
                let d = (b - a).normalize().perp_dot(p - a);
                on *= lisse(-0.15 * soft, *soft, d);
            }
            if on <= 0.0 {
                continue;
            }
            let full = 1.0 - 0.35 * lisse(0.0, 0.10, p.distance(Vec2::from(s.full)));
            let much = self.flesh * (1.0 + (s.woman - 1.0) * self.woman);
            let works = more(works.is_some_and(|w| w.1.contains(&rank)));
            sum += (s.high * much * works * on * full * faces / soft).exp() - 1.0;
        }
        let mut h = soft * sum.ln();
        // What is over it all: less of it shows as it thickens.
        let shows = (0.0042 / (0.0030 + self.fat)).clamp(0.12, 1.0);
        for f in FURROWS {
            let faces = lisse(-0.05, 0.4, n.dot(Vec3::from(f.looks).normalize()));
            let (far, t, same) = along(f.way, q, n);
            h -= f.deep
                * faces
                * same
                * (-(far / f.wide).powi(2)).exp()
                * (4.0 * t * (1.0 - t)).max(0.0).sqrt()
                * (0.4 + 0.6 * self.flesh.min(1.4));
        }
        h * shows
    }

    /// How many times the relief is let go to the mean of what is around it, on a skin that has a point every four millimetres.
    pub fn softens(&self) -> usize {
        ((0.0048 + 0.6 * self.fat) / 0.002).powi(2).round() as usize
    }

    /// What is in the skin itself, and that nothing under it makes softer: the navel, and a man's nipples.
    pub fn marks(&self, q: Vec3, n: Vec3) -> f32 {
        if n.z < 0.2 || q.y < 1.0 || q.y > 1.35 {
            return 0.0;
        }
        let at = |x: f32, y: f32, wide: f32, high: f32| {
            (-Vec2::new((q.x.abs() - x) / wide, (q.y - y) / high).length_squared()).exp()
        };
        let navel = 0.0018 * at(0.0, 1.049, 0.016, 0.018) - 0.0125 * at(0.0, 1.048, 0.0062, 0.0085);
        let [x, y] = NIPPLE;
        navel
            + (0.0011 * at(x, y, 0.0105, 0.0105) + 0.0026 * at(x, y, 0.0034, 0.0034))
                * (1.0 - self.woman)
    }

    /// The same for each of these points.
    pub fn over(&self, mean: &[Vec3], looks: &[Vec3]) -> Vec<f32> {
        crate::rays::each(mean.len(), |i| self.raise(mean[i], looks[i]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_way_lies_on_the_body() {
        let f = crate::frame::Frame::shipped();
        for (k, w) in STRANDS
            .iter()
            .map(|s| s.way)
            .chain(FURROWS.iter().map(|f| f.way))
            .enumerate()
        {
            for p in w {
                let p = Vec3::from(*p);
                let far = f
                    .mean
                    .iter()
                    .map(|q| q.distance(p))
                    .fold(f32::MAX, f32::min);
                assert!(far < 0.06, "way {k}: {p} is {far} from the skin");
            }
        }
    }
}
