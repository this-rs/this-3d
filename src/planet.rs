//! Nadir's height field in metres. Both stereographic charts and all
//! refinement levels use the same integer lattice, including on the CPU.
//! Preserve the f64 operation order of descent/site.js and world.js:
//! rounding a direction near a chart seam can change a whole lattice cell.

pub const RADIUS: f64 = 6_371_000.0;

/// Supply the caller's scalar math for bitwise parity with the host engine.
/// A native caller can use f64::sin and f64::sqrt from std.
pub trait Math {
    fn sin(x: f64) -> f64;
    fn sqrt(x: f64) -> f64;
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Detail {
    Fine,
    Relief,
    Orbit,
}

#[inline]
fn smooth(t: f64) -> f64 {
    let a = t.clamp(0.0, 1.0);
    a * a * (3.0 - 2.0 * a)
}

#[inline]
fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

// Every sample in the two finite charts, including the finest grain,
// fits a signed 32-bit lattice. Truncation alone misses negative cells.
#[inline]
fn floor(x: f64) -> i32 {
    let i = x as i32;
    i.wrapping_sub(i32::from(x < f64::from(i)))
}

#[inline]
fn value(i: i32, j: i32) -> f64 {
    let mut k = (i as u32).wrapping_mul(1_597_334_677) ^ (j as u32).wrapping_mul(3_812_015_801);
    k = (k ^ (k >> 16)).wrapping_mul(2_246_822_507);
    k = (k ^ (k >> 13)).wrapping_mul(3_266_489_909);
    f64::from(k ^ (k >> 16)) / 2_147_483_648.0 - 1.0
}

#[inline]
fn noise(x: f64, z: f64) -> f64 {
    let (i, j) = (floor(x), floor(z));
    let (a, b) = (smooth(x - f64::from(i)), smooth(z - f64::from(j)));
    let (u, v) = (i.wrapping_add(1), j.wrapping_add(1));
    mix(
        mix(value(i, j), value(u, j), a),
        mix(value(i, v), value(u, v), a),
        b,
    )
}

#[inline]
fn octave(x: f64, z: f64) -> (f64, f64) {
    (1.79 * x - 1.09 * z + 3.2, 1.09 * x + 1.79 * z - 11.3)
}

fn folds(mut x: f64, mut z: f64, bands: usize, bias: f64, gain: f64) -> f64 {
    let (mut sum, mut amplitude) = (0.0, 1.0);
    for _ in 0..bands {
        sum += amplitude * (bias - noise(x, z).abs());
        (x, z) = octave(x, z);
        amplitude *= gain;
    }
    sum
}

fn massif<M: Math>(mut x: f64, mut z: f64) -> f64 {
    let (mut sum, mut amplitude) = (0.0, 1.0);
    for i in 0..10 {
        let n = noise(x, z);
        let crown = 0.135 / (1.0 + 0.24 * f64::from(i));
        sum += amplitude * (0.50 + crown * 0.27 - M::sqrt(n * n + crown * crown));
        (x, z) = octave(x, z);
        amplitude *= 0.458;
    }
    sum
}

fn shelf_and_continent(x: f64, z: f64, r: f64) -> f64 {
    let shelf = 390.0
        + 760.0 * noise(x / 144000.0 - 18.0, z / 167000.0 + 8.0)
        + 310.0 * noise(x / 52000.0, z / 43000.0)
        + 430.0 * folds(x / 24000.0, z / 43000.0, 6, 0.50, 0.507)
        + (x * 0.005 + z * 0.007).min(700.0);
    if r <= 63000.0 {
        return shelf;
    }
    let (a, b) = (x / 1400000.0 + 3.53, z / 1400000.0 - 1.84);
    let (c, d) = (a + 0.32 * noise(1.7 * a, b), b + 0.41 * noise(2.0 * b, a));
    let continent = noise(c, d)
        + 0.47 * noise(2.6 * d, 2.6 * c)
        + 0.24 * noise(7.0 * c, 7.0 * d)
        + 0.12 * noise(d * 17.0, c * 17.0)
        + 0.055 * noise(39.0 * c, 39.0 * d)
        - 0.11;
    let region = 3400.0 * continent
        + 1100.0 * folds(x / 138000.0 + 12.0, z / 138000.0 - 7.0, 6, 0.50, 0.507)
        - 290.0;
    mix(shelf, region, smooth((r - 63000.0) / 470000.0))
}

fn inlet<M: Math>(x: f64, z: f64) -> f64 {
    let (a, b) = (x / 2650.0, z / 2650.0);
    let inlet = (x + 220.0 * M::sin(z * 0.0017) + 0.09 * z).abs()
        + 360.0 * noise(2.0 * a + 12.0, b * 2.0 + 9.0);
    let wall = (inlet - 820.0).max(-z - 3550.0).max(z - 1120.0);
    let water = (wall * 0.23).clamp(-220.0, -16.0);
    if wall <= -490.0 {
        return water;
    }
    let ridge = massif::<M>(
        a + 0.28 * noise(2.0 * b, a) + 0.063 * noise(a * 6.0, b * 5.0) + 6.71,
        b + 0.21 * noise(a, 2.0 * b) + 0.064 * noise(b * 4.0, a * 5.0) - 3.4,
    );
    let spines = folds(a * 0.33 - 3.0, b * 0.43 + 7.0, 7, 0.50, 0.507);
    let cirque = (wall * 0.52).clamp(-370.0, 930.0) + 1450.0 * ridge - 550.0 + 680.0 * spines;
    mix(water, cirque, smooth((wall + 490.0) / 1250.0))
}

fn shore(x: f64, z: f64, r: f64) -> f64 {
    let rise = 4.1 + 0.19 * z + 0.022 * x + 0.018 * r;
    let broad = 0.13 * noise(x * 0.012 + 14.0, z * 0.018 - 17.0);
    let bank = rise
        + r.min(300.0)
            * (broad
                + 0.052 * noise(x * 0.048 - 31.0, z * 0.05 + 6.0)
                + 0.016 * noise(x * 0.13, z * 0.14 + 4.0));
    // Keep the entire floodplain. On dry ground the amplitude of the
    // shortest folds stays bounded even at the outer edge of the inlet.
    let mut shore = bank;
    if r > 54.0 && bank > 5.0 && bank < 180.0 {
        let u = 0.867 * x - 0.498 * z;
        let v = 0.498 * x + 0.867 * z;
        let bend = noise(0.009 * u - 7.0, 0.011 * v + 13.0);
        let spur = noise(0.014 * u + 0.37 * bend + 3.0, 0.009 * v - 0.23 * bend - 8.0);
        let run = noise(
            0.029 * x + 0.018 * z + 0.49 * spur,
            0.024 * z - 0.014 * x - 0.31 * bend,
        );
        let ribs = noise(0.064 * v + 0.18 * run, 0.058 * u - 0.27 * spur);
        let mound = rise + r.min(280.0) * (0.093 * spur + 0.042 * bend + 0.023 * run) + 1.08 * ribs;
        // Use the full excursion of the short bands to separate the dry
        // slopes from the waterline without feeding them back into the mask.
        let mean = rise + r.min(300.0) * broad;
        let spread = 0.068 * r.min(300.0);
        let dry = smooth((r - 54.0) / 112.0)
            * smooth(((mean - spread).min(mound) - 5.0) / 28.0)
            * (1.0 - smooth(((mean + spread).max(mound) - 138.0) / 42.0));
        shore = mix(bank, mound, dry);
    }
    let grit = 0.14 * noise(x * 0.42 + 8.0, z * 0.37 - 9.0)
        + 0.038 * noise(z * 1.65, x * 1.45)
        + 0.011 * noise(x * 5.7, z * 6.8);
    shore + grit
}

/// Regional elevation before applying the planetary drainage network.
pub fn elevation<M: Math>(x: f64, z: f64) -> f64 {
    let r = M::sqrt(x * x + z * z);
    // Skip only zero-weight terms. At the opposite endpoint, a + (b-a)
    // can differ from b by an ulp, so retain the original arithmetic.
    if r <= 280.0 {
        return shore(x, z, r);
    }
    let scale =
        1.0 + 0.44 * noise(x / 19600.0 - 23.0, z / 22000.0) + 0.23 * noise(z / 7000.0, x / 8900.0);
    let perimeter = M::sqrt(0.61 * x * x + 1.24 * z * z) / scale;
    let mut region = 0.0;
    if perimeter > 16000.0 {
        region = shelf_and_continent(x, z, r);
        if perimeter >= 76000.0 {
            return region;
        }
    }
    let mountains = inlet::<M>(x, z);
    let valley = mix(mountains, region, smooth((perimeter - 16000.0) / 60000.0));
    if r >= 1350.0 {
        return valley;
    }
    floodplain(
        x,
        z,
        mix(shore(x, z, r), valley, smooth((r - 280.0) / 1070.0)),
    )
}

// Western reach joining the two arms of the lake. Keep the order of the
// binary64 operations in web/presentation/alluvial-valley.js.
fn floodplain(x: f64, z: f64, base: f64) -> f64 {
    if x <= -790.0 || x >= -314.0 || z <= -40.0 || z >= 910.0 {
        return base;
    }
    let axis = -552.0
        + 47.0 * noise(z / 149.0, 12.41)
        + 18.0 * noise(z / 67.0, -18.63)
        + 5.0 * noise(z / 31.0, 5.47);
    let width = 12.0
        + 5.0 * noise(z / 75.0, 2.1)
        + 2.0 * noise(z / 19.0, -6.8)
        + 7.0 * smooth((186.0 - z) / 160.0);
    let dx = x - axis;
    let distance = dx.abs() - width;
    if distance >= 134.0 {
        return base;
    }
    let weight = smooth((z + 40.0) / 142.0) * smooth((910.0 - z) / 170.0);
    let bench = 2.3 + 0.0028 * z + 1.15 * noise(z / 85.0, dx / 78.0);
    let bed = -2.7 + 0.0019 * z + 0.25 * noise(x / 6.0, z / 9.0);
    let gravel = 0.24 * noise(x / 5.0, z / 6.0) + 0.065 * noise(x * 0.87, z * 0.89);
    let surface = mix(bed, bench, smooth((distance + 9.0) / 21.0)) + gravel;
    let toe = 48.0 + 9.0 * noise(z / 86.0, x / 125.0);
    mix(
        base,
        surface,
        weight * (1.0 - smooth((distance - toe) / (134.0 - toe))),
    )
}

fn grain(x: f64, z: f64) -> f64 {
    0.36 * noise(x / 4.0, z / 5.0)
        + 0.095 * noise(x * 0.42, z * 0.37)
        + 0.027 * noise(z * 1.65, x * 1.45)
        + 0.008 * noise(x * 5.7, z * 6.8)
}

fn drainage(x: f64, z: f64, base: f64, detail: Detail, latitude: f64, inland: f64) -> f64 {
    let a = (0.843 * x + 0.53 * z) / 8954.0 + 13.8;
    let b = (0.53 * x - 0.85 * z) / 11660.0 - 9.5;
    let alpine = smooth((base - 150.0) / 1200.0);
    let summit = 0.79 * base + 80.0;
    if detail == Detail::Orbit {
        if alpine == 0.0 {
            return base;
        }
        let flank = smooth(noise(a, b).abs() / 0.42);
        return base + alpine * (summit * (0.33 + 0.63 * flank) - base);
    }
    let climate = noise(a * 0.28, b * 0.23);
    let side = noise(a * 2.1 + b * 0.73, b * 2.61 - a * 0.85);
    let minor = noise(a * 5.31 - b * 1.1, b * 5.7 + a * 2.1);
    let main = noise(
        a + 0.10 * side + 0.012 * minor,
        b + 0.12 * side + 0.018 * minor,
    );
    let (stem, branch, gully) = (main.abs(), side.abs(), minor.abs());
    let relief = stem * (0.72 + 0.28 * smooth(branch * 1.65));
    let mut flank = smooth(relief / 0.42);
    let ribs = 0.94 + 0.06 * smooth(gully / 0.47);
    let ridge = summit * (0.33 + 0.67 * flank * ribs);
    let mut height = base + alpine * (ridge - base);
    let mut crags = 1.0;
    if base > 1500.0 && inland > 0.0 {
        // The glacial share depends on uplift, moisture, absolute sine
        // latitude and a broad, independent field of bedrock resistance.
        let uplift = inland * smooth((base - 1500.0) / 1100.0);
        let bed = noise(a * 0.41 - b * 0.32 + 41.0, b * 0.44 + a * 0.21 - 13.0);
        let ice =
            smooth((base - 1700.0) / 2450.0 + 0.82 * (latitude - 0.4) + 0.44 * climate - 0.2 * bed);
        let fault = noise(1.63 * a - 2.37 * b, 1.82 * b + 2.21 * a);
        // Narrow river sections grade into broad glacial troughs.
        let q = (main + 0.037 * fault + 0.01 * minor).abs()
            * (1.0 + 0.12 * bed + 0.20 * side - 0.12 * climate);
        let river = 1.31 * q * q / (q * q + 0.22 * q + 0.006);
        let trough = 1.12 * q * q / (q * q + 0.048);
        let wall = mix(river, trough, ice);
        // Hanging tributaries and secondary ravines between spurs.
        let feeder = side + 0.22 * fault - 0.21 * minor + main * (0.15 + 0.18 * bed);
        let spur = minor - 0.29 * fault + 0.26 * side - 0.31 * main;
        let cut = (0.50 - 0.14 * ice) / (1.0 + 24.0 * feeder * feeder);
        let chute = (0.05 + 0.02 * bed) / (1.0 + 15.0 * spur * spur);
        let bank = wall * (1.0 - cut * (1.0 - 0.37 * wall) - chute);
        let floor = 0.275 - 0.048 * ice + 0.048 * climate + 0.029 * bed;
        height += uplift * (summit * mix(floor, 1.05, bank) - ridge);
        flank += uplift * (bank - flank);
        crags += uplift * (0.29 * bed + 0.27 * bank - 0.25 * ice * (1.0 - bank));
    }
    let mut valley = 0.0;
    if base > -80.0 && base < 450.0 {
        let bend = 0.018 * noise((x - 0.6 * z) / 901.0, (z + 0.6 * x) / 635.0)
            + 0.004 * noise(x / 127.0, z / 106.0);
        // Deflect the thalweg across the grid. Tributaries lose
        // incision away from their parent, instead of carving each
        // closed noise contour all the way down to sea level.
        let fault = noise(1.63 * a - 2.37 * b, 1.82 * b + 2.21 * a);
        let upland = smooth((base - 92.0) / 144.0);
        let trunk = (main + 0.14 * fault + bend + upland * (0.13 * side - 0.09 * minor)).abs();
        let feeder = (side - 0.21 * minor - 2.0 * bend + 0.29 * upland * fault).abs();
        let channel = trunk
            .min(feeder + 0.30 * trunk)
            .min((minor + 0.28 * fault + 3.0 * bend).abs() + 0.41 * feeder + 0.34 * trunk);
        let basin = smooth((climate + 0.42 * side - 0.08) / 0.53);
        let flood = smooth((base + 80.0) / 80.0) * (1.0 - smooth((base - 170.0) / 280.0));
        let connection = 1.0 - smooth((trunk - 0.04) / 0.41);
        valley = flood
            * (1.0 - smooth((channel - 0.012 - 0.056 * basin) / 0.19))
            * (1.0 - upland * (0.86 - 0.43 * connection));
        height -= valley * (base + 3.0 + 18.0 * basin).max(0.0);
    }
    let u = (x + 0.48 * z) / 2950.0 + 0.12 * side;
    let v = (z - 0.48 * x) / 3720.0 + 0.13 * minor;
    let rock = folds(u, v, 8, 0.33, 0.435);
    let strength = (116.0 + alpine * (345.0 + 140.0 * climate)) * (0.36 + 0.64 * flank) * crags;
    height += (1.0 - 0.96 * valley) * strength * rock;
    height += 2.7 * noise(x / 26.0, z / 31.0);
    height
        + if detail == Detail::Fine {
            grain(x, z)
        } else {
            0.0
        }
}

fn region<M: Math>(x: f64, z: f64, detail: Detail, front: bool, latitude: f64) -> f64 {
    let base = elevation::<M>(x, z);
    // Keep the entire old inlet inside the unmodified core. A smooth
    // watershed replaces the diagonal crease from max(abs(x), abs(z)).
    let r2 = x * x + z * z;
    if !front || r2 >= 50000.0 * 50000.0 {
        return drainage(x, z, base, detail, latitude, 1.0);
    }
    if r2 <= 6510.0 * 6510.0 {
        return base;
    }
    let local = 4600.0
        + (M::sqrt(r2) - 6510.0)
            * (1.05 + 0.095 * noise((x + 0.4 * z) / 12400.0, (z - 0.4 * x) / 9580.0));
    if local < 41000.0 {
        let strength = 48.0 + 96.0 * smooth((base - 24.0) / 1160.0);
        let detail_height = strength * folds(x / 3581.0 + 7.0, z / 3581.0 - 19.0, 9, 0.50, 0.507)
            + 2.7 * noise(x / 26.0, z / 31.0);
        let grain = if detail == Detail::Fine {
            grain(x, z)
        } else {
            0.0
        };
        let familiar = base + smooth((local - 4600.0) / 17500.0) * (detail_height + grain);
        if local <= 22100.0 {
            return familiar;
        }
        return mix(
            familiar,
            drainage(x, z, base, detail, latitude, 1.0),
            smooth((local - 22100.0) / 18900.0),
        );
    }
    drainage(x, z, base, detail, latitude, 1.0)
}

/// Height on a unit direction expressed in the global frame.
pub fn height<M: Math>([x, y, z]: [f64; 3], detail: Detail) -> f64 {
    let blend = smooth((0.16 - y) / 0.32);
    if blend > 0.0 && blend < 1.0 && detail != Detail::Orbit {
        // A mountain in one chart can meet a submerged shelf in the
        // other. Keep both original profiles near the blended coast.
        let f = 2.0 * RADIUS / (1.0 + y);
        let g = 2.0 * RADIUS / (1.0 - y);
        let (ax, az) = (x * f, z * f);
        let (bx, bz) = (23871921.0 - x * g, 19143832.0 + z * g);
        let (a, b) = (elevation::<M>(ax, az), elevation::<M>(bx, bz));
        let low_a = (a - 170.0).min(0.25 * a - 250.0).min(0.118 * a - 113.0);
        let low_b = (b - 170.0).min(0.25 * b - 250.0).min(0.118 * b - 113.0);
        let inland = smooth(mix(low_a, low_b, blend) / 64.0);
        return mix(
            drainage(ax, az, a, detail, z.abs(), inland),
            drainage(bx, bz, b, detail, z.abs(), inland),
            blend,
        );
    }
    let mut front = 0.0;
    let mut back = 0.0;
    if blend < 1.0 {
        let f = 2.0 * RADIUS / (1.0 + y);
        front = region::<M>(x * f, z * f, detail, true, z.abs());
    }
    if blend > 0.0 {
        let f = 2.0 * RADIUS / (1.0 - y);
        back = region::<M>(
            23871921.0 - x * f,
            19143832.0 + z * f,
            detail,
            false,
            z.abs(),
        );
    }
    mix(front, back, blend)
}

/// Query the local tangent chart of a landing site. The caller computes
/// `[cos(latitude), sin(latitude), sin(longitude), cos(longitude)]` once.
pub fn sample<M: Math>(x: f64, z: f64, [c, s, u, v]: [f64; 4], detail: Detail) -> f64 {
    let d = (x * x + z * z) / (4.0 * RADIUS * RADIUS);
    let k = 1.0 / (RADIUS * (1.0 + d));
    let h = RADIUS * (1.0 - d);
    height::<M>(
        [
            k * (x * v + h * (u * c) + z * (u * s)),
            k * (-x * u + h * (v * c) + z * (v * s)),
            k * (z * c - h * s),
        ],
        detail,
    )
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    struct Native;
    impl Math for Native {
        fn sin(x: f64) -> f64 {
            x.sin()
        }
        fn sqrt(x: f64) -> f64 {
            x.sqrt()
        }
    }

    #[test]
    fn native_matches_nadir_on_the_shore_and_between_charts() {
        // References from elevation and globalHeight in the JS renderer.
        assert_eq!(elevation::<Native>(-31.25, 4.125), 5.774792227814427);
        assert_eq!(elevation::<Native>(32.75, 247.125), 49.16274097426968);
        assert_eq!(elevation::<Native>(-51.5, 184.75), 50.29363628869747);
        let basis = [0.6, -0.8, -1.0, 0.0];
        for (detail, expected) in [
            (Detail::Fine, -602.8206803710807),
            (Detail::Relief, -602.7403567575923),
            (Detail::Orbit, -592.8318440865032),
        ] {
            assert_eq!(height::<Native>([-0.6, 0.0, 0.8], detail), expected);
            assert_eq!(sample::<Native>(0.0, 0.0, basis, detail), expected);
        }
    }
}
