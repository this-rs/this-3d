//! Exponentials, logarithms, powers and sines that end on the same bit in every
//! engine: the twin of `web/src/portable-math.js`. Good to a few units in the
//! last place. And what JavaScript makes of the least, the greatest and the
//! nearest of what it is given.

use std::f64::consts::{FRAC_PI_2, LN_2, SQRT_2};

const LN2_HIGH: f64 = 0.6931471803691238;
const LN2_LOW: f64 = 1.9082149292705877e-10;
const QUARTER_HIGH: f64 = 1.5707963267341256;
const QUARTER_LOW: f64 = 6.077100506506192e-11;

/// 2 to a whole power.
fn two_to(n: f64) -> f64 {
    let mut left = n.abs();
    let mut base: f64 = if n < 0. { 0.5 } else { 2. };
    let mut result = 1.;
    while left > 0. {
        if left % 2. == 1. {
            result *= base;
        }
        base *= base;
        left = (left / 2.).floor();
    }
    result
}

pub fn exponential(x: f64) -> f64 {
    if x > 709.7 {
        return f64::INFINITY;
    }
    if x < -745. {
        return 0.;
    }
    let n = (x / LN_2 + 0.5).floor();
    let r = x - n * LN2_HIGH - n * LN2_LOW;
    let mut y = 1.;
    for k in (1..=14).rev() {
        y = 1. + r * y / f64::from(k);
    }
    // In two goes, so that what is nearly nothing is not nothing.
    let half = (n / 2.).floor();
    y * two_to(half) * two_to(n - half)
}

/// Of what is above nothing.
pub fn logarithm(mut x: f64) -> f64 {
    let mut e = 0.;
    if x < f64::MIN_POSITIVE {
        x *= 18_014_398_509_481_984.;
        e = -54.;
    }
    let bits = x.to_bits();
    e += f64::from((bits >> 52) as u32) - 1023.;
    let mut m = f64::from_bits((bits & 0x000f_ffff_ffff_ffff) | 0x3ff0_0000_0000_0000);
    if m > SQRT_2 {
        m /= 2.;
        e += 1.;
    }
    let s = (m - 1.) / (m + 1.);
    let z = s * s;
    let mut y = 0.;
    for k in (0..=13).rev() {
        y = 1. / (2. * f64::from(k) + 1.) + z * y;
    }
    e * LN2_LOW + 2. * s * y + e * LN2_HIGH
}

/// Of what is not below nothing.
pub fn power(x: f64, y: f64) -> f64 {
    if y == 0. {
        1.
    } else if x == 0. {
        0.
    } else {
        exponential(y * logarithm(x))
    }
}

fn turn(x: f64, quarter: f64) -> f64 {
    let k = (x / FRAC_PI_2 + 0.5).floor();
    let r = x - k * QUARTER_HIGH - k * QUARTER_LOW;
    let z = r * r;
    let which = ((k + quarter) % 4. + 4.) % 4.;
    let mut y = 1.;
    if which % 2. == 0. {
        for i in (1..=9).rev() {
            let i = f64::from(i);
            y = 1. - z * y / ((2. * i) * (2. * i + 1.));
        }
        y *= r;
    } else {
        for i in (1..=9).rev() {
            let i = f64::from(i);
            y = 1. - z * y / ((2. * i - 1.) * (2. * i));
        }
    }
    if which < 2. { y } else { -y }
}
/// Of an angle in radians, up to some thousands of them.
pub fn sine(x: f64) -> f64 {
    turn(x, 0.)
}
pub fn cosine(x: f64) -> f64 {
    turn(x, 1.)
}

/// `Math.min`: nothing is less than what is no number, and a negative zero is less than a positive one.
pub fn least(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b || (a == b && a.is_sign_negative()) {
        a
    } else {
        b
    }
}
/// `Math.max`.
pub fn most(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b || (a == b && a.is_sign_positive()) {
        a
    } else {
        b
    }
}
/// `Math.round`: half way goes up.
pub fn nearest(x: f64) -> f64 {
    let low = x.floor();
    if x - low >= 0.5 { low + 1. } else { low }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn they_are_what_the_system_has_to_a_few_units_in_the_last_place() {
        let close = |a: f64, b: f64| (a - b).abs() <= 4e-16 * b.abs().max(1e-300) * 4.;
        for k in 1..2000 {
            let x = f64::from(k) * 0.0137;
            assert!(close(exponential(x), x.exp()) && close(exponential(-x), (-x).exp()));
            assert!(close(logarithm(x), x.ln()) || (logarithm(x) - x.ln()).abs() < 1e-15);
            assert!(close(power(x, 0.37), x.powf(0.37)));
            assert!((sine(x) - x.sin()).abs() < 1e-15 && (cosine(x) - x.cos()).abs() < 1e-15);
        }
        assert_eq!(power(0., 0.), 1.);
        assert_eq!(power(0., 2.), 0.);
        assert_eq!(exponential(-746.), 0.);
        assert_eq!(exponential(710.), f64::INFINITY);
    }

    #[test]
    fn the_least_the_greatest_and_the_nearest_are_those_of_javascript() {
        assert!(least(0., -0.).is_sign_negative() && most(-0., 0.).is_sign_positive());
        assert!(least(1., f64::NAN).is_nan() && most(f64::NAN, 1.).is_nan());
        assert_eq!(
            [nearest(2.5), nearest(-2.5), nearest(0.49999999999999994)],
            [3., -2., 0.]
        );
    }
}
