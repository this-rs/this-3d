//! Trees that grow, year after year, instead of being drawn.
//!
//! Every live bud makes a shoot each spring, as long as the light that it had allows. The light is worked out: what is left of the sky after the leaves that are
//! there (Beer and Lambert, along rays over the whole of it), and what neighbours leave of it. An axis that has too little for some years dies, and stays as dead
//! wood for a while: that is how a spruce at the edge of a wood has a bare foot, and one that stands alone has none. Wood is as thick as what it feeds asks for
//! (Shinozaki's pipes, 1964), and bends under what it carries, a little more each year, as a rod does.
//!
//! A species is a set of numbers for these same rules ([`Species`]), and not a model of its own.

pub mod bark;
pub mod far;
#[cfg(feature = "glb")]
pub mod glb;
pub mod ground;
pub mod grow;
pub mod leaf;
pub mod light;
pub mod litter;
pub mod mesh;
pub mod model;
pub mod pack;
pub mod root;
pub mod species;
pub mod stand;
pub mod twig;

pub use grow::{Site, Species, Tree, grow};

/// Numbers drawn one after the other, that can be drawn again.
#[derive(Clone)]
pub struct Dice(u64);
impl Dice {
    pub fn new(seed: u64) -> Self {
        Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03)
    }
    fn bits(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// From 0 to 1 (exclusive), with the original 24-bit precision.
    pub fn draw(&mut self) -> f32 {
        (self.bits() >> 40) as f32 / 16_777_216.0
    }
    /// An integer in [0, bound), with no floating-point comparison or modulo
    /// bias. Multiply-high maps the full 64-bit draw; reject the short tail.
    pub(crate) fn below(&mut self, bound: usize) -> usize {
        assert!(bound > 0);
        let bound = bound as u64;
        loop {
            let product = u128::from(self.bits()) * u128::from(bound);
            let low = product as u64;
            if low >= bound || low >= bound.wrapping_neg() % bound {
                return (product >> 64) as usize;
            }
        }
    }
    /// From −1 to 1.
    pub fn sign(&mut self) -> f32 {
        2.0 * self.draw() - 1.0
    }
    pub fn between(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.draw()
    }
}

#[test]
fn bounded_draw_rejects_the_short_tail() {
    // For a bound of three, the low product zero must be redrawn.
    let mut dice = Dice(0_u64.wrapping_sub(0x9E37_79B9_7F4A_7C15));
    assert_eq!(dice.clone().bits(), 0);
    assert_eq!(dice.below(3), 2);
}
