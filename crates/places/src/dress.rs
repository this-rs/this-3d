//! What a place looks like, in words that belong to no engine: parts and where each stands, lamps, beams of daylight, water.
//!
//! Whoever draws it has three things to know. A stand says from how far it is seen ([`Stand::range`]) and whether it goes away
//! when the place is looked at from above ([`Seen`]). A matter names its surface ([`Surface`]) and its kind ([`Kind`]): a
//! flame, lava and water are only told, the engine makes them move. What grows is not made here: [`Green`] says where light
//! would make it grow.

pub mod cave;
pub mod halls;
pub mod props;

use crate::shapes::{Mesh, STRIDE};
use glam::Vec3;

/// What a matter is a picture of. The engine has its own pictures: a photograph, or worked out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Surface {
    Rock,
    CutStone,
    Gravel,
    Sand,
    Snow,
    Wood,
    Plaster,
    Paper,
    BookCloth,
    BookLeather,
    BookBoard,
}

/// How a matter behaves in the light.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    Solid,
    /// Without any gloss, light goes a little through it.
    Cloth,
    /// The envelope of a flame, one high at its scale: the fire is worked out inside.
    Flame,
    /// Gives the light of the tint of its vertices: embers, crystals.
    Glow,
    /// A flat sheet: its crust is worked out.
    Lava,
    /// The sky at the end of a shaft. A beam already counts its light: whoever bakes light leaves it out.
    Sky,
}

/// What a part is made of. Colours are linear; each copy takes one between the two.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Matter {
    pub colours: [[f32; 3]; 2],
    pub roughness: f32,
    pub metal: f32,
    pub varnish: f32,
    pub surface: Option<Surface>,
    /// If it is stone, which: as `halls::STONES`.
    pub stone: usize,
    /// What covers it where the weight of its vertices says so, and how many times tighter its picture is.
    pub second: Option<Surface>,
    pub tighter: f32,
    /// How many metres the picture of its surface covers.
    pub metres: f32,
    /// What it gives of its own colour.
    pub emission: f32,
    pub kind: Kind,
}
impl Matter {
    pub const fn plain(a: [f32; 3], b: [f32; 3]) -> Self {
        Matter {
            colours: [a, b],
            roughness: 0.9,
            metal: 0.0,
            varnish: 0.0,
            surface: None,
            stone: 1,
            second: None,
            tighter: 1.0,
            metres: 1.0,
            emission: 0.0,
            kind: Kind::Solid,
        }
    }
    pub const fn of(mut self, surface: Surface, metres: f32) -> Self {
        self.surface = Some(surface);
        self.metres = metres;
        self
    }
    pub const fn from(mut self, stone: usize) -> Self {
        self.stone = stone;
        self
    }
}

#[derive(Debug, Clone)]
pub struct Part {
    pub mesh: Mesh,
    pub matter: Matter,
}

/// Where a copy of a part stands: turned around y, then moved. `tone`: which colour it takes, between the two of its matter.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Spot {
    pub p: Vec3,
    pub turn: f32,
    pub scale: Vec3,
    pub tone: f32,
}

/// From where something is seen. Heights are counted from the floor under the eye ([`Levels`]).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Seen {
    Always,
    /// By an eye lower than this: the vault, which goes away when the place is looked at from above.
    FromBelow(f32),
    /// By an eye higher than this: the rock that has been cut.
    FromAbove(f32),
}

/// The copies of a part.
#[derive(Debug, Clone)]
pub struct Stand {
    pub part: usize,
    pub spots: Vec<Spot>,
    /// Whether it casts a shadow. A version for afar may cast that of the near one, which is then not asked to.
    pub shadow: bool,
    /// Between which distances from the eye to its spot a copy is seen.
    pub range: [f32; 2],
    pub seen: Seen,
}

/// A lamp that shines all around, and the closed room where it burns, from one corner to the other: farther than its shadow is
/// drawn, it lights nothing beyond.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Lamp {
    pub place: Vec3,
    pub colour: [f32; 3],
    /// Half as wide as what shines: the edges of its shadow are as soft.
    pub radius: f32,
    pub reach: f32,
    pub room: Option<(Vec3, Vec3)>,
}

/// The light of a flame, that has the colour of what glows at 2,400 degrees (Planck); `light`: how much of it.
pub fn of_fire(light: f32) -> [f32; 3] {
    [2.11 * light, 0.76 * light, 0.125 * light]
}

/// Daylight that falls through a hole: from where, toward where, and the cosine of its edge.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Beam {
    pub place: Vec3,
    pub toward: Vec3,
    pub colour: [f32; 3],
    pub reach: f32,
    pub edge: f32,
    /// Half as wide as the hole.
    pub radius: f32,
}

/// A lake: the height of its water, and the squares of a metre that it covers (their smallest corner).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Water {
    pub height: f32,
    pub squares: Vec<[f32; 2]>,
}

/// What would grow there, and which of its kin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Plant {
    Tuft,
    Fern,
    Flower,
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Green {
    pub plant: Plant,
    pub kin: u32,
    pub spot: Spot,
}

/// All that is seen of a place.
#[derive(Debug, Clone, Default)]
pub struct Dressing {
    pub parts: Vec<Part>,
    pub stands: Vec<Stand>,
    pub lamps: Vec<Lamp>,
    pub beams: Vec<Beam>,
    pub waters: Vec<Water>,
    pub greens: Vec<Green>,
    /// Where the height of the eye is counted from, one for each place.
    pub floors: Vec<Levels>,
    /// From where what is being laid is seen.
    seen: Option<Seen>,
    // Original local grain slot per part when combining existing banks.
    // Uncombined dressings always use the bank index directly.
    material_slots: Vec<usize>,
}
impl Dressing {
    pub(crate) fn material_slot(&self, part: usize) -> usize {
        self.material_slots.get(part).copied().unwrap_or(part)
    }

    pub(crate) fn append_bank(&mut self, src: &Self) -> usize {
        let start = self.parts.len();
        self.material_slots.extend(self.material_slots.len()..start);
        self.material_slots
            .extend((0..src.parts.len()).map(|i| src.material_slot(i)));
        self.parts.extend_from_slice(&src.parts);
        start
    }

    /// What is laid by `f` is seen from there.
    fn seen(&mut self, seen: Seen, f: impl FnOnce(&mut Self)) {
        let before = self.seen.replace(seen);
        f(self);
        self.seen = before;
    }
    fn stand(&mut self, part: Part, spots: Vec<Spot>, shadow: bool, range: [f32; 2]) {
        self.parts.push(part);
        self.stands.push(Stand {
            part: self.parts.len() - 1,
            spots,
            shadow,
            range,
            seen: self.seen.unwrap_or(Seen::Always),
        });
    }
    /// A part laid once, where its vertices say.
    fn once(&mut self, mesh: Mesh, matter: Matter, shadow: bool) {
        self.once_between(mesh, matter, shadow, [0.0, 400.0]);
    }
    /// The same, between these distances from the eye to the edge of the ball that holds it.
    fn once_between(
        &mut self,
        mut mesh: Mesh,
        matter: Matter,
        shadow: bool,
        [near, far]: [f32; 2],
    ) {
        if mesh.indices.is_empty() {
            return;
        }
        let (low, high) = (0..mesh.count())
            .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(b, h), i| {
                (b.min(mesh.place(i)), h.max(mesh.place(i)))
            });
        let centre = (low + high) / 2.0;
        for s in mesh.vertices.as_chunks_mut::<STRIDE>().0 {
            for k in 0..3 {
                s[k] -= centre[k];
            }
        }
        let radius = (high - low).length() / 2.0;
        self.stand(
            Part { mesh, matter },
            vec![Spot {
                p: centre,
                turn: 0.0,
                scale: Vec3::ONE,
                tone: 0.5,
            }],
            shadow,
            [if near > 0.0 { near + radius } else { 0.0 }, far + radius],
        );
    }
    /// Parts repeated at these places, seen up to `far`.
    fn sow(&mut self, parts: Vec<Part>, spots: &[Spot], shadow: bool, far: f32) {
        if spots.is_empty() {
            return;
        }
        for part in parts {
            self.stand(part, spots.to_vec(), shadow, [0.0, far]);
        }
    }
    /// How many triangles are laid, all copies counted.
    pub fn triangles(&self) -> usize {
        self.stands
            .iter()
            .map(|s| self.parts[s.part].mesh.triangles() * s.spots.len())
            .sum()
    }
}

/// The height of the floor of a place, every two metres: whether an eye is under the vault or above depends on it.
#[derive(Debug, Clone, Default)]
pub struct Levels {
    x0: f32,
    z0: f32,
    wide: usize,
    y: Vec<f32>,
}
impl Levels {
    const PITCH: f32 = 2.0;
    /// In this frame (the smallest x and z, then the largest), the floor that `y` tells.
    pub(crate) fn of(c: [f32; 4], y: impl Fn(f32, f32) -> f32) -> Self {
        let (l, p) = (
            ((c[2] - c[0]) / Self::PITCH) as usize + 1,
            ((c[3] - c[1]) / Self::PITCH) as usize + 1,
        );
        Levels {
            x0: c[0],
            z0: c[1],
            wide: l,
            y: (0..l * p)
                .map(|k| {
                    y(
                        c[0] + (k % l) as f32 * Self::PITCH,
                        c[1] + (k / l) as f32 * Self::PITCH,
                    )
                })
                .collect(),
        }
    }
    /// How far this point is out of its extent, and the height of the floor nearest to it.
    pub fn at(&self, x: f32, z: f32) -> (f32, f32) {
        let (u, v) = ((x - self.x0) / Self::PITCH, (z - self.z0) / Self::PITCH);
        let (a, b) = (
            u.round().clamp(0.0, (self.wide - 1) as f32),
            v.round().clamp(0.0, (self.y.len() / self.wide - 1) as f32),
        );
        (
            (u - a).hypot(v - b),
            self.y[b as usize * self.wide + a as usize],
        )
    }
}
