//! Exact signs of small sums of products of finite binary64 values.
//!
//! Each finite input is an integer significand (<2^53) times 2^e,
//! -1074 <= e <= 971, including subnormals and signed zero. Five factors
//! therefore occupy bits [-5370,5120). 166 limbs (10624 bits) from -5370
//! cover that range plus carries from our at-most-four terms. Neither an
//! intermediate floating product nor heap allocation is used.
use super::AxialSpec;
use core::cmp::Ordering;
const MIN_EXP: i32 = -5370;
const LIMBS: usize = 166;

fn add_word(sum: &mut [u64; LIMBS], mut at: usize, mut word: u64) {
    while word != 0 {
        let (value, carry) = sum[at].overflowing_add(word);
        sum[at] = value;
        word = u64::from(carry);
        at += 1;
    }
}

/// Private callers supply at most four terms with at most five finite factors.
pub(super) fn sign(terms: &[&[f64]]) -> Ordering {
    debug_assert!(terms.len() <= 4);
    let mut positive = [0; LIMBS];
    let mut negative = [0; LIMBS];
    for &term in terms {
        debug_assert!(term.len() <= 5);
        let mut product = [0_u64; 5];
        product[0] = 1;
        let mut exponent = 0;
        let mut minus = false;
        for &x in term {
            debug_assert!(x.is_finite());
            let bits = x.to_bits();
            minus ^= bits >> 63 != 0;
            let encoded = ((bits >> 52) & 2047) as i32;
            let mantissa =
                (bits & ((1_u64 << 52) - 1)) | if encoded == 0 { 0 } else { 1_u64 << 52 };
            exponent += if encoded == 0 { -1074 } else { encoded - 1075 };
            let mut carry = 0_u128;
            for limb in &mut product {
                let p = u128::from(*limb) * u128::from(mantissa) + carry;
                *limb = p as u64;
                carry = p >> 64;
            }
            debug_assert_eq!(carry, 0);
        }
        let shift = (exponent - MIN_EXP) as usize;
        let sum = if minus { &mut negative } else { &mut positive };
        for (i, &limb) in product.iter().enumerate() {
            let at = shift / 64 + i;
            add_word(sum, at, limb << (shift % 64));
            if !shift.is_multiple_of(64) {
                add_word(sum, at + 1, limb >> (64 - shift % 64));
            }
        }
    }
    positive.iter().rev().cmp(negative.iter().rev())
}

pub(super) fn acceleration_zero(s: AxialSpec, q: f64, f: [f64; 2], intact: bool) -> bool {
    let [m0, m1] = s.masses_kg;
    if intact {
        let l = s.rest_length_m;
        let e = s.material.young_pa;
        let a = s.area_m2;
        // Numerator of (f1/m1-f0/m0) - EA/L*(1/m0+1/m1)*q.
        sign(&[
            &[f[1], m0, l],
            &[-f[0], m1, l],
            &[-e, a, q, m0],
            &[-e, a, q, m1],
        ]) == Ordering::Equal
    } else {
        sign(&[&[f[1], m0], &[-f[0], m1]]) == Ordering::Equal
    }
}

pub(super) fn within_domain(s: AxialSpec, h: f64) -> bool {
    let [m0, m1] = s.masses_kg;
    let e = s.material.young_pa;
    let a = s.area_m2;
    // The API's 0.2 is the binary64 constant, equality included. No rounded
    // EA, reciprocal mass, h*h or omega² can move this input-domain decision.
    sign(&[
        &[h, h, e, a, m0],
        &[h, h, e, a, m1],
        &[-0.2, 0.2, s.rest_length_m, m0, m1],
    ]) != Ordering::Greater
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn full_exponent_span_signed_zero_and_carry() {
        let tiny = f64::from_bits(1);
        assert_eq!(sign(&[&[tiny, tiny, tiny, tiny, tiny]]), Ordering::Greater);
        assert_eq!(sign(&[&[-tiny, tiny, tiny, tiny, tiny]]), Ordering::Less);
        assert_eq!(
            sign(&[
                &[f64::MAX; 5],
                &[-f64::MAX, f64::MAX, f64::MAX, f64::MAX, f64::MAX],
                &[tiny; 5]
            ]),
            Ordering::Greater
        );
        assert_eq!(sign(&[&[-0., f64::MAX], &[0.]]), Ordering::Equal);
        assert_eq!(sign(&[&[1.], &[-1., tiny], &[-1.]]), Ordering::Less);
        assert_eq!(sign(&[&[f64::MAX; 5][..]; 4]), Ordering::Greater);
    }
}
