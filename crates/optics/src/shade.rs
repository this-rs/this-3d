//! The shadow of the one lamp that casts any, as a page has it from a map: in a box around the origin, and mixed over a disc
//! where its edge is asked to be soft. `web/src/shade.js` says the same to the materials of Three, and `rays-shader.js` to rays.

use glam::DVec3 as V;

/// At how many places of its disc a soft shadow asks whether the lamp is seen.
pub(crate) const PLACES: usize = 64;
/// The angle from one of them to the next: the disc is as full everywhere.
const GOLDEN: f64 = 2.399_963_229_728_653;
/// These places are in the plane of the surface, for every one as far as this from the light; a steeper one is taken for that.
const STEEP: f64 = 20.;
/// How much nearer to the lamp than that plane they are, by how far aside they are: a surface that is a little hollow does not
/// shade itself.
const RISE: f64 = 1. / 16.;
/// And how much whatever that is, by how deep the box is: what a map tells apart.
const HAIR: f64 = 4e-6;

#[derive(Debug, PartialEq, Clone, Copy)]
pub(crate) struct Shade {
    /// The way to the lamp, and across its light: right and up.
    toward: V,
    across: [V; 2],
    /// Half of the square that it shades, and half of how deep that is along the light.
    extent: f64,
    deep: f64,
    /// Over how many metres each way its edge is mixed. None, and it is sharp.
    pub wide: f64,
}
impl Shade {
    /// `softness` is told in the parts of a map of so many a side.
    pub fn new(toward: V, extent: f64, parts: f64, softness: f64) -> Self {
        let right = V::Y.cross(toward).try_normalize().unwrap_or(V::X);
        Self {
            toward,
            across: [right, toward.cross(right)],
            extent,
            deep: 4. * extent + 10.,
            wide: softness * 2. * extent / parts,
        }
    }

    /// How far on its way to the lamp something may stand before `p`, if that is where shadows are.
    pub fn reach(&self, p: V) -> Option<f64> {
        let high = p.dot(self.toward);
        let within = self.across.map(|axis| p.dot(axis).abs() <= self.extent) == [true; 2];
        (within && high.abs() <= self.deep).then_some(self.deep - high)
    }

    /// How much nearer to the lamp the plane of a face through a point is, for each metre aside.
    pub fn slope(&self, face: V) -> [f64; 2] {
        let falls = face.dot(self.toward);
        let falls = falls.abs().max(1e-9).copysign(falls);
        let slope = self.across.map(|axis| -face.dot(axis) / falls);
        let steep = slope[0].hypot(slope[1]);
        slope.map(|s| s * (STEEP / steep.max(STEEP)))
    }

    /// Where the lamp is looked for around a point of a surface that rises like that.
    pub fn places(self, p: V, slope: [f64; 2]) -> impl Iterator<Item = V> {
        (0..PLACES).map(move |k| {
            let far = self.wide * ((k as f64 + 0.5) / PLACES as f64).sqrt();
            let (y, x) = (GOLDEN * k as f64).sin_cos();
            let [x, y] = [far * x, far * y];
            let high = slope[0] * x + slope[1] * y + RISE * far + HAIR * 2. * self.deep;
            p + self.across[0] * x + self.across[1] * y + self.toward * high
        })
    }

    /// What a page is told of it: half of its square, and how wide its edge is.
    #[cfg(feature = "gpu")]
    pub fn told(&self) -> [f64; 2] {
        [self.extent, self.wide]
    }
}
