//! Surfaces that bend: which bones carry each of their vertices, and where to.
use crate::geometry::{P, sub};

/// What a bone does with the surface as it is at rest: three rows of a matrix, that turn it, move it and may make it larger.
pub type Bone = [f32; 12];

/// Four bones that carry a vertex, and how much of it each: 255 parts in all. Those that carry the most come first, and those that carry
/// nothing are the first of all bones.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Skin {
    pub bones: [u16; 4],
    pub weights: [u8; 4],
}

impl Skin {
    /// Of any number of bones, with whatever they weigh, the four that carry the most.
    pub fn new(held: impl IntoIterator<Item = (u16, f32)>) -> Self {
        let mut own: Vec<(u16, f32)> = Vec::with_capacity(8);
        for (bone, weight) in held {
            if weight > 0. && weight.is_finite() {
                match own.iter_mut().find(|own| own.0 == bone) {
                    Some(own) => own.1 += weight,
                    None => own.push((bone, weight)),
                }
            }
        }
        own.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        own.truncate(4);
        let whole: f32 = own.iter().map(|own| own.1).sum();
        if whole <= 0. {
            return Self {
                bones: [0; 4],
                weights: [255, 0, 0, 0],
            };
        }
        // Whole parts, and what is left over to those that lost the most by it.
        let exact: Vec<f32> = own.iter().map(|own| own.1 / whole * 255.).collect();
        let mut parts: Vec<u32> = exact.iter().map(|x| *x as u32).collect();
        let mut order: Vec<usize> = (0..own.len()).collect();
        order.sort_by(|&a, &b| {
            exact[b]
                .fract()
                .total_cmp(&exact[a].fract())
                .then(a.cmp(&b))
        });
        let left = 255_u32.saturating_sub(parts.iter().sum()) as usize;
        for k in 0..left {
            parts[order[k % order.len()]] += 1;
        }
        let mut told: Vec<(u16, u8)> = (own.iter().zip(&parts))
            .filter(|(_, part)| **part > 0)
            .map(|(own, part)| (own.0, *part as u8))
            .collect();
        told.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        let mut out = Self::default();
        for (k, (bone, part)) in told.into_iter().enumerate() {
            out.bones[k] = bone;
            out.weights[k] = part;
        }
        out
    }
    /// The bones that carry some of it, and how much of it, of one.
    pub fn held(&self) -> impl Iterator<Item = (u16, f32)> + '_ {
        (self.bones.iter().zip(&self.weights))
            .filter(|(_, weight)| **weight > 0)
            .map(|(bone, weight)| (*bone, f32::from(*weight) / 255.))
    }
    /// What carries a place between two vertices: as much as `t` of the second.
    pub fn between(&self, other: &Self, t: f32) -> Self {
        if self == other {
            return *self;
        }
        Self::new(
            (self.held().map(|(bone, own)| (bone, own * (1. - t))))
                .chain(other.held().map(|(bone, own)| (bone, own * t))),
        )
    }
    /// Where its bones carry a place.
    pub fn carries(&self, pose: &[Bone], p: P) -> P {
        let mut out = [0.; 3];
        for (bone, weight) in self.held() {
            let own = moved(&pose[usize::from(bone)], p);
            for k in 0..3 {
                out[k] += weight * own[k];
            }
        }
        out
    }
}

/// Where one bone carries a place.
pub fn moved(bone: &Bone, p: P) -> P {
    [0, 4, 8].map(|k| bone[k] * p[0] + bone[k + 1] * p[1] + bone[k + 2] * p[2] + bone[k + 3])
}

/// The square of how far two places are apart.
pub fn apart(a: P, b: P) -> f32 {
    let d = sub(a, b);
    d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_bones_carry_all_of_a_vertex() {
        let mut state = 7_u32;
        let mut chance = || {
            state = state.wrapping_mul(48271) % 0x7fff_ffff;
            state as f32 / 0x7fff_ffff as f32
        };
        for _ in 0..2_000 {
            let many = 1 + (chance() * 7.) as u16;
            let held: Vec<(u16, f32)> = (0..many).map(|b| (b * 3 % 11, chance())).collect();
            let skin = Skin::new(held.iter().copied());
            assert_eq!(skin.weights.iter().map(|w| u32::from(*w)).sum::<u32>(), 255);
            assert!(skin.weights.is_sorted_by(|a, b| a >= b));
            if many <= 4 {
                let whole: f32 = held.iter().map(|own| own.1).sum();
                for (bone, weight) in held {
                    let told = skin
                        .held()
                        .find(|own| own.0 == bone)
                        .map_or(0., |own| own.1);
                    assert!((told - weight / whole).abs() < 1. / 254., "{skin:?}");
                }
            }
            assert_eq!(Skin::new(skin.held()), skin);
        }
        assert_eq!(Skin::new([]).weights, [255, 0, 0, 0]);
    }
}
