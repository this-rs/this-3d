//! What stands on a piece of ground, and what lies at the foot of each tree: chosen scale after scale by one solver, and kept with what each answer read.
//!
//! A wood is not made by putting trees down one after the other, each where the last one left room. That is how two come to stand with their roots through
//! each other, how a stone comes up in bark, and how moss comes to lie on nothing. Here it is one question, asked at every scale of
//! [`this_inert_generator::descent`]:
//! - of a piece of land: which of the stems that could stand there do, and turned which way. Two whose sampled roots clash cannot both stand, nor two
//!   whose crowns would take each other's light. Of what is left, the stand that is worth the most is taken, and proved to be so where the work allowed is
//!   enough;
//! - of the foot of each tree that stands: which stones, ferns, patches of moss and fallen sticks lie there. None is in wood, none is in another, no fern has its fronds in a
//!   stem. Under beech,
//!   whose leaves bury what lies flat on the soil each autumn, moss is only on what stands out of it, a root or a stone (under spruce and pine it carpets the
//!   soil too).
//!
//! Receipts keep the selected ranks and their worth together with the result, the question and what it read. Only decisions from a scale whose
//! settled parts were all proved best are cached. Reuse checks the inputs and the geometry again. The optional proof ([`Ground::proofs`]) records
//! the provenance of that specific result. The descent reports optimality separately for each scale.

use crate::Dice;
use crate::grow::Tree;
use crate::root::Foot;
use crate::stand::Individual;
use glam::Vec2;
use std::collections::{BTreeMap, BTreeSet};
use std::f32::consts::TAU;
use this_inert_generator::descent::{self, Below, Question, Scales};
/// What a pass may spend, what it did, and why it may have no answer: the descent's own.
pub use this_inert_generator::descent::{Descended, Limits, Refusal};
use this_inert_generator::resolve::{self, Answer, Lit, Query, Rule, Theory};

/// Allowed penetration at root samples, in world metres.
pub const GRAZE: f32 = 0.015;
/// Of two trees, the nearer they are than this much of how tall both are, the more one takes the light of the other, so that it does not grow there. It is
/// what a forester leaves between stems (and Nadir's stand, ground-plan.js).
pub const ELBOW: f32 = 0.048;
/// The ways a tree may be turned on its foot.
pub const TURNS: usize = 6;
/// How wide a bin of the land is, in metres, and how many bins a piece of land has to a side.
const BIN: f32 = 4.0;
const LAND: i32 = 6;
/// How far the foot of a tree goes for what lies there, past where its roots are.
const AROUND: f32 = 0.8;
/// How high the fronds of a fern arch, in metres: over roots, and never into a stem.
const FRONDS: f32 = 0.4;

/// The foot of a tree seen from above: how far each place of the ground is from its wood, less than 0 in it. Where the wood is, is exact at the places of the
/// chart; between them it is read as the chart of Nadir reads it (ground-plan.js).
#[derive(Clone, Debug)]
pub struct Print {
    pub side: usize,
    pub reach: f32,
    pub off: Vec<f32>,
    /// The places of the chart that are in wood, and how deep.
    wood: Vec<(Vec2, f32)>,
}

impl Print {
    /// `side` by `side` places, as far as the roots go and a little more, so that the edge of the chart is out of all wood.
    pub fn of(foot: &Foot, side: usize) -> Print {
        let reach = 1.04 * foot.reach();
        Print::from_chart(side, reach, foot.ground(side, reach))
    }
    /// One kept elsewhere: `side` by `side` places as far as `reach` from the middle, as [`Print::of`] makes them.
    pub fn from_chart(side: usize, reach: f32, off: Vec<f32>) -> Print {
        assert!(side >= 2 && off.len() == side * side && reach > 0.0);
        let at = |i: usize| (2.0 * (i as f32 + 0.5) / side as f32 - 1.0) * reach;
        let wood = (off.iter().enumerate())
            // A shallow sample may be deeper than GRAZE once the tree is scaled.
            .filter(|(_, d)| **d < 0.0)
            .map(|(c, d)| (Vec2::new(at(c % side), at(c / side)), *d))
            .collect();
        Print {
            side,
            reach,
            off,
            wood,
        }
    }
    /// How far a place is from the wood, between the four places of the chart around it. Beyond the chart, how far it is from it as well.
    pub fn off(&self, p: Vec2) -> f32 {
        let (side, reach) = (self.side, self.reach);
        let step = 2.0 * reach / side as f32;
        let u = ((p.x + reach) / step - 0.5).clamp(0.0, (side - 1) as f32);
        let v = ((p.y + reach) / step - 0.5).clamp(0.0, (side - 1) as f32);
        let (i, j) = ((u as usize).min(side - 2), (v as usize).min(side - 2));
        let (s, t, k) = (u - i as f32, v - j as f32, j * side + i);
        let o = &self.off;
        let near = (o[k] * (1.0 - s) + o[k + 1] * s) * (1.0 - t)
            + (o[k + side] * (1.0 - s) + o[k + side + 1] * s) * t;
        near + (p.x.abs() - reach).max(p.y.abs() - reach).max(0.0)
    }
}

/// What may stand: one of the trees of the stand, seen from above.
#[derive(Clone, Debug)]
pub struct Form {
    pub print: Print,
    pub tall: f32,
    /// How far its crown goes out from its stem, at most.
    pub crown: f32,
    /// How far its stem goes out from its middle, at most, as high as the fronds of a fern.
    pub trunk: f32,
    /// 0: spruce, 1: beech, 2: pine.
    pub family: usize,
}

impl Form {
    pub fn of(one: &Individual, side: usize) -> Form {
        let tree = one.grown();
        Form::grown(&tree, &tree.foot(one.seed), one.family, side)
    }
    /// Of a tree that has grown, and its foot.
    pub fn grown(tree: &Tree, foot: &Foot, family: usize, side: usize) -> Form {
        let crown = (tree.axes.iter().flat_map(|a| &a.points))
            .map(|p| Vec2::new(p.x, p.z).length())
            .fold(0.0, f32::max);
        let (_, r) = foot.stem_at(FRONDS);
        let trunk = (0..32)
            .map(|k| r * foot.girth(TAU * k as f32 / 32.0, FRONDS))
            .fold(0.0, f32::max);
        Form {
            print: Print::of(foot, side),
            tall: foot.tall,
            crown,
            trunk,
            family,
        }
    }
}

/// A stem that could stand: where, which form, how much larger or smaller than it, and what it would add to the stand. A forester's mark: the larger, the
/// more it is worth that it stays.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stem {
    pub at: Vec2,
    pub form: usize,
    pub scale: f32,
    pub worth: u32,
}

/// What the ground is like there.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Site {
    pub seed: u64,
    /// How much stone there is in the soil, from 0 to 1.
    pub rock: f32,
    /// Where north is (where the light comes from least), and which way the ground goes down.
    pub north: Vec2,
    pub down: Vec2,
}

/// What lies at the foot of a tree.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Kind {
    Stone,
    Fern,
    Moss,
    Stick,
}

/// One of them: where its middle is; how large it is (the radius of a stone, of a patch of moss, how far the fronds of a fern go, how long a stick is); which
/// way it lies; and what holds a patch of moss.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Thing {
    pub kind: Kind,
    pub at: Vec2,
    pub size: f32,
    pub turn: f32,
    pub on: On,
}

/// What a patch of moss lies on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum On {
    Soil,
    Wood,
    Stone,
}

impl Thing {
    fn words(&self) -> [u64; 6] {
        [
            self.kind as u64,
            self.at.x.to_bits() as u64,
            self.at.y.to_bits() as u64,
            self.size.to_bits() as u64,
            self.turn.to_bits() as u64,
            self.on as u64,
        ]
    }

    /// How much of the ground it takes, around its middle: a fern takes it with its clump, and spreads its fronds over others.
    fn base(&self) -> f32 {
        match self.kind {
            Kind::Stone => self.size,
            Kind::Fern => 0.05 + 0.1 * self.size,
            Kind::Moss => 0.0,
            Kind::Stick => self.thick(),
        }
    }
    fn thick(&self) -> f32 {
        0.008 + 0.012 * self.size
    }
    /// From one end of a stick to the other.
    fn ends(&self) -> (Vec2, Vec2) {
        let half = 0.5 * self.size * Vec2::from_angle(self.turn);
        (self.at - half, self.at + half)
    }
    /// The places that have to be out of wood: its middle, or, for a stick, along it.
    fn places(&self) -> Vec<Vec2> {
        if self.kind == Kind::Stick {
            let (a, b) = self.ends();
            (0..=8).map(|k| a.lerp(b, k as f32 / 8.0)).collect()
        } else {
            vec![self.at]
        }
    }
    /// How near two may come: how far apart they are, less than nothing when they are in each other.
    fn gap(&self, o: &Thing) -> f32 {
        use Kind::*;
        let far = match (self.kind, o.kind) {
            (Stick, Stick) => segments(self.ends(), o.ends()),
            (Stick, _) => segment(self.ends(), o.at),
            (_, Stick) => segment(o.ends(), self.at),
            _ => self.at.distance(o.at),
        };
        match (self.kind, o.kind) {
            // Moss goes over what is under it: only two patches, or a clump that would come up through one, are in each other.
            (Moss, Moss) => far - 0.8 * (self.size + o.size),
            (Moss, Fern) | (Fern, Moss) => {
                far - 0.5 * self.size.max(o.size) - self.base().max(o.base())
            }
            (Moss, _) | (_, Moss) => f32::MAX,
            // Ferns grow apart, their fronds just meeting.
            (Fern, Fern) => far - 0.5 * (self.size + o.size),
            _ => far - self.base() - o.base(),
        }
    }
}

fn segment((a, b): (Vec2, Vec2), p: Vec2) -> f32 {
    let d = b - a;
    let t = ((p - a).dot(d) / d.length_squared().max(1e-9)).clamp(0.0, 1.0);
    (a + t * d).distance(p)
}
fn segments(s: (Vec2, Vec2), o: (Vec2, Vec2)) -> f32 {
    let cross = |a: Vec2, b: Vec2| a.perp_dot(b);
    let (p, r, q, t) = (s.0, s.1 - s.0, o.0, o.1 - o.0);
    let (rt, qp) = (cross(r, t), q - p);
    if rt.abs() > 1e-9 {
        let (u, v) = (cross(qp, t) / rt, cross(qp, r) / rt);
        if (0.0..=1.0).contains(&u) && (0.0..=1.0).contains(&v) {
            return 0.0;
        }
    }
    (segment(s, o.0).min(segment(s, o.1)))
        .min(segment(o, s.0))
        .min(segment(o, s.1))
}

/// A part of the ground that is asked: a piece of land, or the foot of a stem.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Part {
    Land(i32, i32),
    Foot(u32),
}

/// What an answer may read: the site, how many ways a stem may be turned, the stems in a bin of the land, how a stem stands, what lies at its foot.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Key {
    Site,
    Ways,
    Bin(i32, i32),
    Turn(u32),
    Things(u32),
}

/// An answer, as what it is and not as ranks of its question.
#[derive(Clone, Debug, PartialEq)]
pub enum Settled {
    Stand(Vec<(u32, u8)>),
    Lying(Vec<Thing>),
}

impl Settled {
    fn fingerprint(&self) -> u64 {
        match self {
            Self::Stand(s) => mix(s.iter().flat_map(|&(id, turn)| [id as u64, turn as u64])),
            Self::Lying(l) => mix(l.iter().flat_map(Thing::words)),
        }
    }

    // Include the ordered offers: the same ranks can refer to entirely different things.
    fn question_id(&self, q: &Question) -> u64 {
        let ranks = |r: &[u32]| mix(r.iter().map(|&k| k as u64));
        mix([
            self.fingerprint(),
            mix(q.worth.iter().map(|&w| w as u64)),
            mix(q.apart.iter().map(|pair| ranks(pair))),
            mix(q
                .needs
                .iter()
                .flat_map(|(k, choices)| [*k as u64, ranks(choices)])),
            mix(q.one_of.iter().map(|choices| ranks(choices))),
        ])
    }
}

/// A locally optimal answer and its inputs. The optional proof binds the receipt to the result.
#[derive(Clone, Debug)]
pub struct Receipt {
    pub settled: Settled,
    pub seen: BTreeMap<Key, u64>,
    /// Fingerprint of the original offers, objective and constraints.
    pub question: u64,
    /// Original rank and worth of each selected stem or thing, in result order.
    pub selected: Vec<(u32, i64)>,
    pub proof: Option<Answer>,
}

/// What a part is asked, rank by rank.
#[derive(Clone, Debug)]
enum Asked {
    Fresh {
        offer: Settled,
        question: u64,
        worth: Vec<i64>,
    },
    Pending(Box<Receipt>),
    Again(Settled),
}

/// What a descent did, and what of it was given back.
#[derive(Clone, Debug, Default)]
pub struct Pass {
    pub descended: Descended,
    /// Parts asked, and of these, those given back from their receipt.
    pub asked: usize,
    pub again: usize,
    /// Receipts whose answer did not hold on the ground any more although nothing it read had changed. Never, when they read all they depend on.
    pub broken: usize,
}

/// A piece of the world's ground: what could stand there, what stands, what lies at each foot, and the receipts of all of it.
pub struct Ground<'a> {
    forms: &'a [Form],
    stems: Vec<Option<Stem>>,
    site: Site,
    bins: BTreeMap<(i32, i32), Vec<u32>>,
    turns: Vec<Option<u8>>,
    things: Vec<Vec<Thing>>,
    receipts: BTreeMap<Part, Receipt>,
    /// What is being asked of a part, and what it has read.
    asked: BTreeMap<Part, Asked>,
    seen: BTreeMap<Key, u64>,
    /// Parts taken back in this pass: what they were asked then is more than their question says, and their answer is not kept.
    taken_back: BTreeSet<Part>,
    /// Whether receipts are given back, and whether the proof of each is kept and checked too.
    pub reuse: bool,
    pub proofs: bool,
    /// How many of the [`TURNS`] a stem may take: 1 stands each as it comes.
    pub ways: usize,
    pass: Pass,
    /// How far the roots of a form go, and how tall one is, at most.
    reach: f32,
    tall: f32,
}

/// Bits of a number of words, mixed (FNV-1a over them).
fn mix(words: impl IntoIterator<Item = u64>) -> u64 {
    let mut h = 0xCBF2_9CE4_8422_2325u64;
    for w in words {
        for b in w.to_le_bytes() {
            h = (h ^ b as u64).wrapping_mul(0x0100_0000_01B3);
        }
    }
    h
}
fn bin_of(p: Vec2) -> (i32, i32) {
    ((p.x / BIN).floor() as i32, (p.y / BIN).floor() as i32)
}

impl<'a> Ground<'a> {
    pub fn new(forms: &'a [Form], stems: Vec<Stem>, site: Site) -> Self {
        let reach = forms.iter().map(|f| f.print.reach).fold(0.0, f32::max);
        let tall = forms.iter().map(|f| f.tall).fold(0.0, f32::max);
        let n = stems.len();
        let mut g = Ground {
            forms,
            stems: stems.into_iter().map(Some).collect(),
            site,
            bins: BTreeMap::new(),
            turns: vec![None; n],
            things: vec![Vec::new(); n],
            receipts: BTreeMap::new(),
            asked: BTreeMap::new(),
            seen: BTreeMap::new(),
            taken_back: BTreeSet::new(),
            reuse: true,
            proofs: false,
            ways: TURNS,
            pass: Pass::default(),
            reach,
            tall,
        };
        g.binned();
        g
    }
    fn binned(&mut self) {
        self.bins.clear();
        for (id, s) in self.stems.iter().enumerate() {
            if let Some(s) = s {
                self.bins.entry(bin_of(s.at)).or_default().push(id as u32);
            }
        }
    }
    /// The largest a stem's scale is, for how far it may reach.
    fn most_scale(&self) -> f32 {
        (self.stems.iter().flatten())
            .map(|s| s.scale)
            .fold(1.0, f32::max)
    }

    /// A stem is cut, or another comes up there, or it is marked otherwise.
    pub fn set_stem(&mut self, id: u32, stem: Option<Stem>) {
        self.stems[id as usize] = stem;
        self.binned();
    }
    pub fn set_site(&mut self, site: Site) {
        self.site = site;
    }
    pub fn stem(&self, id: u32) -> Option<Stem> {
        self.stems[id as usize]
    }
    pub fn turn(&self, id: u32) -> Option<u8> {
        self.turns[id as usize]
    }
    pub fn things(&self, id: u32) -> &[Thing] {
        &self.things[id as usize]
    }
    pub fn receipt(&self, part: Part) -> Option<&Receipt> {
        self.receipts.get(&part)
    }
    /// What stands, as (stem, turn).
    pub fn standing(&self) -> Vec<(u32, u8)> {
        (self.turns.iter().enumerate())
            .filter_map(|(id, t)| t.map(|t| (id as u32, t)))
            .collect()
    }
    /// The angle of a turn of a stem: the turns of each start somewhere of its own.
    pub fn angle(&self, id: u32, turn: u8) -> f32 {
        let start = Dice::new(self.site.seed ^ 0x7E57 ^ (id as u64).wrapping_mul(0x9E37)).draw();
        TAU * (turn as f32 + start) / TURNS as f32
    }

    // What an answer reads. Everything a question is made of comes through these, so that its receipt has all of it.

    fn print_of(&self, key: Key) -> u64 {
        match key {
            Key::Ways => self.ways as u64,
            Key::Site => mix([
                self.site.seed,
                self.site.rock.to_bits() as u64,
                self.site.north.x.to_bits() as u64,
                self.site.north.y.to_bits() as u64,
                self.site.down.x.to_bits() as u64,
                self.site.down.y.to_bits() as u64,
            ]),
            Key::Bin(i, j) => mix(self
                .bins
                .get(&(i, j))
                .into_iter()
                .flatten()
                .flat_map(|&id| {
                    let s = self.stems[id as usize].unwrap();
                    [
                        id as u64,
                        s.at.x.to_bits() as u64,
                        s.at.y.to_bits() as u64,
                        s.form as u64,
                        s.scale.to_bits() as u64,
                        s.worth as u64,
                    ]
                })),
            Key::Turn(id) => self.turns[id as usize].map_or(0, |t| t as u64 + 1),
            Key::Things(id) => mix(self.things[id as usize].iter().flat_map(Thing::words)),
        }
    }
    fn read(&mut self, key: Key) -> u64 {
        let print = self.print_of(key);
        self.seen.insert(key, print);
        print
    }
    fn read_site(&mut self) -> Site {
        self.read(Key::Site);
        self.site
    }
    /// The stems in a bin.
    fn read_bin(&mut self, b: (i32, i32)) -> Vec<u32> {
        self.read(Key::Bin(b.0, b.1));
        self.bins.get(&b).cloned().unwrap_or_default()
    }
    /// How near two stems have to be to clash.
    fn clashing(&self) -> f32 {
        (2.0 * ELBOW * self.tall).max(2.84 * self.reach) * self.most_scale()
    }
    /// How far from what lies at a foot a stem may stand and have its wood there.
    fn reaching(&self) -> f32 {
        1.42 * self.reach * self.most_scale()
    }
    /// The stems in the bins as far as `r` from `p`.
    fn read_near(&mut self, p: Vec2, r: f32) -> Vec<u32> {
        let (lo, hi) = (bin_of(p - r), bin_of(p + r));
        let mut out = vec![];
        for j in lo.1..=hi.1 {
            for i in lo.0..=hi.0 {
                out.extend(self.read_bin((i, j)));
            }
        }
        out
    }
    fn read_turn(&mut self, id: u32) -> Option<u8> {
        self.read(Key::Turn(id));
        self.turns[id as usize]
    }
    fn read_things(&mut self, id: u32) -> Vec<Thing> {
        self.read(Key::Things(id));
        self.things[id as usize].clone()
    }

    // What is possible, said on the ground itself. A question is made of these, and an answer that is given back is checked again by them.

    /// How far a place is from the wood of a stem that stands turned so.
    fn off(&self, id: u32, turn: u8, p: Vec2) -> f32 {
        let s = self.stems[id as usize].unwrap();
        let local = Vec2::from_angle(-self.angle(id, turn)).rotate(p - s.at) / s.scale;
        s.scale * self.forms[s.form].print.off(local)
    }
    /// Two stems clash when their crowns are too close or a root sample is
    /// deeper than [`GRAZE`] in both trees. Each chart is sampled in turn,
    /// with bilinear interpolation on the opposite chart. Thin roots can
    /// cross between samples, so a clear result gives no continuous bound.
    pub fn clash(&self, a: (u32, u8), b: (u32, u8)) -> bool {
        let (sa, sb) = (
            self.stems[a.0 as usize].unwrap(),
            self.stems[b.0 as usize].unwrap(),
        );
        let (fa, fb) = (&self.forms[sa.form], &self.forms[sb.form]);
        let d = sa.at.distance(sb.at);
        if d < ELBOW * (fa.tall * sa.scale + fb.tall * sb.scale) {
            return true;
        }
        let (ra, rb) = (fa.print.reach * sa.scale, fb.print.reach * sb.scale);
        if d > 1.42 * (ra + rb) {
            return false;
        }
        let into = |x: (u32, u8), s: Stem, f: &Form, y: (u32, u8), ry: f32, at_y: Vec2| {
            let turn = Vec2::from_angle(self.angle(x.0, x.1));
            f.print.wood.iter().any(|(w, depth)| {
                if depth * s.scale >= -GRAZE {
                    return false;
                }
                let p = s.at + turn.rotate(*w * s.scale);
                p.distance(at_y) < 1.42 * ry && self.off(y.0, y.1, p) < -GRAZE
            })
        };
        into(a, sa, fa, b, rb, sb.at) || into(b, sb, fb, a, ra, sa.at)
    }
    /// How far a place is from all wood that stands near it.
    fn wood_off(&self, near: &[u32], p: Vec2) -> f32 {
        (near.iter())
            .filter_map(|&id| self.turns[id as usize].map(|t| self.off(id, t, p)))
            .fold(f32::MAX, f32::min)
    }
    /// What holds a patch of moss there, if anything does: wood under it, a stone that lies there, or the soil itself where needles and not leaves fall.
    fn holds(&self, near: &[u32], lying: &[Thing], t: &Thing, family: usize) -> Option<On> {
        let wood = self.wood_off(near, t.at);
        if (-0.12..0.01).contains(&wood) {
            return Some(On::Wood);
        }
        if wood < 0.0 {
            return None;
        }
        if (lying.iter()).any(|o| o.kind == Kind::Stone && o.at.distance(t.at) < 0.8 * o.size) {
            return Some(On::Stone);
        }
        (family != 1).then_some(On::Soil)
    }
    /// Whether the fronds of a fern go over roots and not into a stem: they arch out as far as it is large.
    fn fronds_free(&self, near: &[u32], t: &Thing) -> bool {
        near.iter().all(|&id| {
            self.turns[id as usize].is_none() || {
                let s = self.stems[id as usize].unwrap();
                s.at.distance(t.at) - self.forms[s.form].trunk * s.scale >= 0.8 * t.size
            }
        })
    }
    /// Whether a patch of moss lies on what it says it lies on.
    fn held(&self, near: &[u32], lying: &[Thing], t: &Thing, family: usize) -> bool {
        let wood = self.wood_off(near, t.at);
        match t.on {
            On::Wood => (-0.12..0.01).contains(&wood),
            On::Stone => {
                wood >= 0.0
                    && (lying.iter())
                        .any(|o| o.kind == Kind::Stone && o.at.distance(t.at) < 0.8 * o.size)
            }
            On::Soil => wood >= 0.0 && family != 1,
        }
    }
    /// Whether a thing can lie there, given the wood near it and what lies there already.
    fn fits(&self, near: &[u32], lying: &[Thing], t: &Thing) -> bool {
        (t.kind != Kind::Fern || self.fronds_free(near, t))
            && (t.kind == Kind::Moss
                || t.places()
                    .iter()
                    .all(|p| self.wood_off(near, *p) >= t.base()))
            && lying.iter().all(|o| t.gap(o) >= 0.0)
    }

    // The questions.

    fn land_question(&mut self, (li, lj): (i32, i32)) -> (Question, Vec<(u32, u8)>) {
        let mut own = vec![];
        for j in lj * LAND..(lj + 1) * LAND {
            for i in li * LAND..(li + 1) * LAND {
                own.extend(self.read_bin((i, j)));
            }
        }
        own.sort_unstable();
        self.read(Key::Ways);
        // The site seed sets the angle of every turn tested by clash.
        self.read(Key::Site);
        // What stands already near them, from other pieces of land.
        let mut standing = vec![];
        for &id in &own {
            let s = self.stems[id as usize].unwrap();
            for n in self.read_near(s.at, self.clashing()) {
                if own.binary_search(&n).is_err()
                    && let Some(t) = self.read_turn(n)
                {
                    standing.push((n, t));
                }
            }
        }
        standing.sort_unstable();
        standing.dedup();
        let mut offer = vec![];
        for &id in &own {
            for turn in 0..self.ways.clamp(1, TURNS) as u8 {
                if standing.iter().all(|o| !self.clash((id, turn), *o)) {
                    offer.push((id, turn));
                }
            }
        }
        let mut q = Question {
            worth: (offer.iter())
                .map(|(id, _)| self.stems[*id as usize].unwrap().worth as i64)
                .collect(),
            ..Default::default()
        };
        for a in 0..offer.len() {
            for b in a + 1..offer.len() {
                if offer[a].0 == offer[b].0 || self.clash(offer[a], offer[b]) {
                    q.apart.push([a as u32, b as u32]);
                }
            }
        }
        (q, offer)
    }

    fn foot_question(&mut self, id: u32) -> (Question, Vec<Thing>) {
        let site = self.read_site();
        let s = self.stems[id as usize].unwrap();
        let form = &self.forms[s.form];
        let (family, crown) = (form.family, form.crown * s.scale);
        let r = form.print.reach * s.scale + AROUND;
        let near = self.read_near(s.at, r + self.reaching().max(1.0));
        for &n in &near {
            self.read_turn(n);
        }
        // What lies already at the feet of others, as far as anything of this one may go.
        let mut lying = vec![];
        for &n in &near {
            if n != id && self.turns[n as usize].is_some() {
                lying.extend(self.read_things(n));
            }
        }
        lying.retain(|o| o.at.distance(s.at) < r + 1.0);
        // How many of each could be there, by square metre. Spruce and pine drop their dead lower branches; a beech wood has more ferns.
        let area = std::f32::consts::PI * r * r;
        let each = [
            (Kind::Stone, 1.4 * site.rock),
            (Kind::Fern, if family == 1 { 0.55 } else { 0.25 }),
            (Kind::Moss, 1.3),
            (Kind::Stick, if family == 1 { 0.3 } else { 0.8 }),
        ];
        let mut offer: Vec<Thing> = vec![];
        let mut worth = vec![];
        for (k, (kind, many)) in each.into_iter().enumerate() {
            let mut dice = Dice::new(
                site.seed ^ (id as u64).wrapping_mul(0xA24B_AED4_963E_E407) ^ (k as u64) << 56,
            );
            for _ in 0..(many * area).round() as usize {
                let (out, round) = (r * dice.draw().sqrt(), dice.between(0.0, TAU));
                let at = s.at + out * Vec2::from_angle(round);
                let u = dice.draw();
                let size = match kind {
                    Kind::Stone => 0.05 + 0.25 * u * u * u,
                    Kind::Fern => 0.3 + 0.4 * u,
                    Kind::Moss => 0.08 + 0.22 * u,
                    Kind::Stick => 0.3 + 1.3 * u * u,
                };
                let mut t = Thing {
                    kind,
                    at,
                    size,
                    turn: dice.between(0.0, TAU),
                    on: On::Soil,
                };
                if !self.fits(&near, &lying, &t) {
                    continue;
                }
                if kind == Kind::Moss {
                    match self.holds(&near, &lying, &t, family) {
                        Some(on) => t.on = on,
                        // It may lie on a stone that this question offers.
                        None if self.wood_off(&near, at) >= 0.0 => t.on = On::Stone,
                        None => continue,
                    }
                }
                // What it is worth there: ferns and moss want shade and the wet side, sticks fall under the crown.
                let from = (at - s.at).normalize_or_zero();
                let shade = (1.0 - (at.distance(s.at) / crown.max(0.5)).powi(2)).max(0.0);
                let north = from.dot(site.north).max(0.0);
                let down = from.dot(site.down).max(0.0);
                let w = match kind {
                    Kind::Stone => 10.0 + 40.0 * site.rock,
                    Kind::Fern => 30.0 + 30.0 * shade + 15.0 * north + 25.0 * down,
                    Kind::Moss => 20.0 + 35.0 * north + if t.on == On::Wood { 25.0 } else { 0.0 },
                    Kind::Stick => 15.0 + if family == 1 { 15.0 } else { 40.0 } * shade,
                };
                offer.push(t);
                worth.push(w.round() as i64);
            }
        }
        let mut q = Question {
            worth,
            ..Default::default()
        };
        for a in 0..offer.len() {
            for b in a + 1..offer.len() {
                if offer[a].gap(&offer[b]) < 0.0 {
                    q.apart.push([a as u32, b as u32]);
                }
            }
        }
        // A patch of moss that only a stone of this question would hold.
        let mut gone = vec![];
        for (m, t) in offer.iter().enumerate() {
            if t.kind == Kind::Moss
                && t.on == On::Stone
                && self.holds(&near, &lying, t, family).is_none()
            {
                let under: Vec<u32> = (offer.iter().enumerate())
                    .filter(|(_, o)| o.kind == Kind::Stone && o.at.distance(t.at) < 0.8 * o.size)
                    .map(|(k, _)| k as u32)
                    .collect();
                if under.is_empty() {
                    gone.push(m);
                } else {
                    q.needs.push((m as u32, under));
                }
            }
        }
        // (One that nothing holds is not there: it is asked as worth nothing and cannot be taken.)
        for m in gone {
            q.worth[m] = 0;
            q.needs.push((m as u32, vec![]));
        }
        (q, offer)
    }

    /// Whether an answer holds on the ground as it is now: every rule of the questions, said again of the answer itself.
    pub fn holds_now(&mut self, part: Part, settled: &Settled) -> bool {
        let keep = std::mem::take(&mut self.seen);
        let ok = match (part, settled) {
            (Part::Land(li, lj), Settled::Stand(stand)) => {
                // Each of them is a stem of this land, there is one turn of each, and none clashes with another of them or with what stands near.
                let mut own = vec![];
                for j in lj * LAND..(lj + 1) * LAND {
                    for i in li * LAND..(li + 1) * LAND {
                        own.extend(self.bins.get(&(i, j)).into_iter().flatten().copied());
                    }
                }
                let ids: BTreeSet<u32> = stand.iter().map(|x| x.0).collect();
                ids.len() == stand.len()
                    && stand
                        .iter()
                        .all(|x| own.contains(&x.0) && (x.1 as usize) < self.ways.clamp(1, TURNS))
                    && stand.iter().enumerate().all(|(k, a)| {
                        let s = self.stems[a.0 as usize].unwrap();
                        let r = self.clashing();
                        let near = self.read_near(s.at, r);
                        stand[k + 1..].iter().all(|b| !self.clash(*a, *b))
                            && near.iter().all(|&n| {
                                ids.contains(&n)
                                    || own.contains(&n)
                                    || self.turns[n as usize]
                                        .is_none_or(|t| !self.clash(*a, (n, t)))
                            })
                    })
            }
            (Part::Foot(id), Settled::Lying(lying)) => {
                let s = self.stems[id as usize];
                s.is_some_and(|s| {
                    let r = self.forms[s.form].print.reach * s.scale + AROUND;
                    let near = self.read_near(s.at, r + self.reaching().max(1.0));
                    let family = self.forms[s.form].family;
                    let others: Vec<Thing> = (near.iter())
                        .filter(|&&n| n != id && self.turns[n as usize].is_some())
                        .flat_map(|&n| self.things[n as usize].clone())
                        .collect();
                    lying.iter().enumerate().all(|(k, t)| {
                        let mut all = others.clone();
                        all.extend(lying[..k].iter().copied());
                        self.fits(&near, &all, t)
                            && (t.kind != Kind::Moss || {
                                all.extend(lying[k + 1..].iter().copied());
                                self.held(&near, &all, t, family)
                            })
                    })
                })
            }
            _ => false,
        };
        self.seen = keep;
        ok
    }

    /// Record the descent's decision as a fact alongside its inputs. This rule
    /// identifies the result of that decision, without repeating the search.
    fn theory(part: Part, receipt: &Receipt) -> (Theory, Lit) {
        let mut t = Theory::new();
        let result = receipt.settled.fingerprint();
        let it = t.claim(&format!("{part:?} result {result:016x}")).unwrap();
        let choice = mix(receipt
            .selected
            .iter()
            .flat_map(|&(rank, worth)| [rank as u64, worth as u64]));
        let decision = t
            .claim(&format!(
                "question {:016x} choice {choice:016x}",
                receipt.question
            ))
            .unwrap();
        t.known(decision).unwrap();
        let mut facts = vec![decision];
        for (key, print) in &receipt.seen {
            let fact = t.claim(&format!("{key:?} reads {print:016x}")).unwrap();
            t.known(fact).unwrap();
            facts.push(fact);
        }
        t.rule(Rule::when(facts).then([it])).unwrap();
        (t, it)
    }
    fn prove(part: Part, receipt: &Receipt) -> Answer {
        let (t, it) = Self::theory(part, receipt);
        t.resolve(
            &Query {
                why: vec![it],
                repairs: 1,
                consequences: false,
            },
            resolve::Limits::DEFAULT,
        )
    }
    /// Whether a receipt can be given back as it is: all that it read is as it was, and its answer holds on the ground; with its proof, that the proof is
    /// one of the theory of what is read now.
    fn still(&mut self, part: Part) -> Option<Settled> {
        if !self.reuse || self.taken_back.contains(&part) {
            return None;
        }
        let r = self.receipts.get(&part)?;
        if !r.seen.iter().all(|(k, p)| self.print_of(*k) == *p) {
            return None;
        }
        if self.proofs {
            let (t, _) = Self::theory(part, r);
            if !r.proof.as_ref()?.matches_theory(&t) {
                return None;
            }
        }
        let settled = r.settled.clone();
        if !self.holds_now(part, &settled) {
            self.pass.broken += 1;
            return None;
        }
        Some(settled)
    }

    /// Asks every piece of land, and the foot of every stem that stands, giving back what still holds. Nothing that stood before stands until it is asked.
    pub fn pass(&mut self, limits: Limits) -> Result<Pass, Refusal> {
        self.turns.iter_mut().for_each(|t| *t = None);
        self.things.iter_mut().for_each(|t| t.clear());
        self.asked.clear();
        self.taken_back.clear();
        self.pass = Pass::default();
        let lands: BTreeSet<(i32, i32)> = (self.bins.keys())
            .map(|(i, j)| (i.div_euclid(LAND), j.div_euclid(LAND)))
            .collect();
        let tops = (lands.into_iter())
            .map(|(i, j)| Below {
                part: Part::Land(i, j),
                left: 1,
                because: vec![],
            })
            .collect();
        let descended = descent::descend(self, tops, limits)?;
        // settle receives ranks only. The descent reports optimality by scale,
        // so a single open choice prevents caching new answers at that scale.
        for (part, asked) in std::mem::take(&mut self.asked) {
            let scale = usize::from(matches!(part, Part::Foot(_)));
            if let Asked::Pending(mut receipt) = asked
                && !self.taken_back.contains(&part)
                && descended.scales[scale].proved == descended.scales[scale].parts
            {
                if self.proofs {
                    receipt.proof = Some(Self::prove(part, &receipt));
                }
                self.receipts.insert(part, *receipt);
            }
        }
        let mut pass = std::mem::take(&mut self.pass);
        pass.descended = descended;
        Ok(pass)
    }

    /// Everything that is there, checked again from nothing: no two trees that stand in each other or too near, nothing in wood or in another, every patch
    /// of moss on what holds it. What fails, said.
    pub fn faults(&self) -> Vec<String> {
        let mut out = vec![];
        let stand = self.standing();
        for (k, a) in stand.iter().enumerate() {
            for b in &stand[k + 1..] {
                if self.clash(*a, *b) {
                    out.push(format!("stems {} and {} stand in each other", a.0, b.0));
                }
            }
        }
        let ids: Vec<u32> = stand.iter().map(|s| s.0).collect();
        let all: Vec<(u32, Thing)> = (ids.iter())
            .flat_map(|&id| self.things[id as usize].iter().map(move |t| (id, *t)))
            .collect();
        for (k, (id, t)) in all.iter().enumerate() {
            if t.kind == Kind::Fern && !self.fronds_free(&ids, t) {
                out.push(format!(
                    "a fern at the foot of {id} has its fronds in a stem"
                ));
            }
            if t.kind != Kind::Moss
                && t.places()
                    .iter()
                    .any(|p| self.wood_off(&ids, *p) < t.base())
            {
                out.push(format!("a {:?} at the foot of {id} is in wood", t.kind));
            }
            for (other, o) in &all[k + 1..] {
                if t.gap(o) < 0.0 {
                    out.push(format!(
                        "a {:?} of {id} and a {:?} of {other} are in each other",
                        t.kind, o.kind
                    ));
                }
            }
            if t.kind == Kind::Moss {
                let lying: Vec<Thing> = all.iter().map(|(_, o)| *o).collect();
                let family = self.forms[self.stems[*id as usize].unwrap().form].family;
                if !self.held(&ids, &lying, t, family) {
                    out.push(format!(
                        "moss at the foot of {id} lies on nothing ({:?})",
                        t.on
                    ));
                }
            }
        }
        out
    }
}

impl Scales for Ground<'_> {
    type Part = Part;
    fn question(&mut self, part: &Part) -> Question {
        self.pass.asked += 1;
        if let Some(settled) = self.still(*part) {
            self.pass.again += 1;
            let selected = &self.receipts[part].selected;
            self.asked.insert(*part, Asked::Again(settled));
            // Replay the original score, including any zero-worth selections.
            return Question {
                worth: selected.iter().map(|&(_, w)| w).collect(),
                one_of: selected
                    .iter()
                    .enumerate()
                    .filter(|(_, (_, w))| *w == 0)
                    .map(|(i, _)| vec![i as u32])
                    .collect(),
                ..Default::default()
            };
        }
        self.receipts.remove(part);
        self.seen.clear();
        let (q, offer) = match *part {
            Part::Land(i, j) => {
                let (q, offer) = self.land_question((i, j));
                (q, Settled::Stand(offer))
            }
            Part::Foot(id) => {
                let (q, offer) = self.foot_question(id);
                (q, Settled::Lying(offer))
            }
        };
        self.asked.insert(
            *part,
            Asked::Fresh {
                question: offer.question_id(&q),
                worth: q.worth.clone(),
                offer,
            },
        );
        q
    }

    fn settle(&mut self, part: &Part, taken: &[u32]) -> Vec<Below<Part>> {
        let asked = self
            .asked
            .get_mut(part)
            .expect("a question before its answer");
        let settled = match asked {
            Asked::Again(s) => s.clone(),
            Asked::Fresh {
                offer,
                question,
                worth,
            } => {
                let settled = match offer {
                    Settled::Stand(s) => {
                        Settled::Stand(taken.iter().map(|&k| s[k as usize]).collect())
                    }
                    Settled::Lying(l) => {
                        Settled::Lying(taken.iter().map(|&k| l[k as usize]).collect())
                    }
                };
                *asked = Asked::Pending(Box::new(Receipt {
                    settled: settled.clone(),
                    seen: std::mem::take(&mut self.seen),
                    question: *question,
                    selected: taken.iter().map(|&k| (k, worth[k as usize])).collect(),
                    proof: None,
                }));
                settled
            }
            Asked::Pending(_) => panic!("{part:?} is already settled"),
        };
        match settled {
            Settled::Stand(stand) => (stand.iter().enumerate())
                .map(|(k, &(id, turn))| {
                    self.turns[id as usize] = Some(turn);
                    let s = self.stems[id as usize].unwrap();
                    let r = self.forms[s.form].print.reach * s.scale + AROUND;
                    Below {
                        part: Part::Foot(id),
                        // Where there is more ground around it, there is more to lie there.
                        left: (100.0 * r * r) as i64,
                        because: vec![taken[k]],
                    }
                })
                .collect(),
            Settled::Lying(lying) => {
                if let Part::Foot(id) = part {
                    self.things[*id as usize] = lying;
                }
                vec![]
            }
        }
    }

    fn unsettle(&mut self, part: &Part, _taken: &[u32]) {
        self.taken_back.insert(*part);
        self.receipts.remove(part);
        let settled = match self.asked.remove(part) {
            Some(Asked::Again(s)) => s,
            Some(Asked::Pending(r)) => r.settled,
            _ => panic!("{part:?} was not settled"),
        };
        match (part, settled) {
            (Part::Land(..), Settled::Stand(stand)) => {
                for (id, _) in stand {
                    self.turns[id as usize] = None;
                }
            }
            (Part::Foot(id), Settled::Lying(_)) => self.things[*id as usize].clear(),
            _ => unreachable!(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::OnceLock;

    /// A grown spruce, beech and pine, inside a wood.
    fn forms() -> &'static [Form] {
        static FORMS: OnceLock<Vec<Form>> = OnceLock::new();
        FORMS.get_or_init(|| {
            let stand = crate::stand::stand();
            [3, 9, 15]
                .iter()
                .map(|&k| Form::of(&stand[k], 96))
                .collect()
        })
    }

    /// Stems that could stand on `across` by `across` metres, `many` by hectare: more than can, as seedlings are.
    fn field(across: f32, many: f32, seed: u64) -> Vec<Stem> {
        let mut dice = Dice::new(seed);
        let n = (many * across * across / 10_000.0) as usize;
        (0..n)
            .map(|_| {
                let form = (dice.draw() * 3.0) as usize % 3;
                let scale = dice.between(0.75, 1.15);
                let tall = forms()[form].tall * scale;
                Stem {
                    at: Vec2::new(dice.draw() * across, dice.draw() * across),
                    form,
                    scale,
                    worth: (tall * tall) as u32,
                }
            })
            .collect()
    }
    fn site(seed: u64) -> Site {
        Site {
            seed,
            rock: 0.5,
            north: Vec2::Y,
            down: Vec2::new(0.6, -0.8),
        }
    }
    fn limits() -> Limits {
        Limits {
            seed: 7,
            ..Limits::default()
        }
    }

    /// Two stems by hectare that stand: nothing in wood or in another, every patch of moss on what holds it, and of each what a wood has at its feet.
    #[test]
    fn nothing_in_wood_nor_in_another() {
        let mut g = Ground::new(forms(), field(48.0, 700.0, 1), site(1));
        let pass = g.pass(limits()).unwrap();
        assert_eq!(g.faults(), Vec::<String>::new());
        let stand = g.standing();
        assert!(stand.len() > 80, "{} stand", stand.len());
        let mut kinds = BTreeMap::new();
        for (id, _) in &stand {
            for t in g.things(*id) {
                *kinds.entry((t.kind, t.on)).or_insert(0) += 1;
                // Under beech, nothing holds moss on the soil.
                if g.forms[g.stem(*id).unwrap().form].family == 1 && t.kind == Kind::Moss {
                    assert_ne!(t.on, On::Soil);
                }
            }
        }
        for kind in [Kind::Stone, Kind::Fern, Kind::Stick] {
            assert!(
                kinds.get(&(kind, On::Soil)).is_some_and(|n| *n > 20),
                "{kinds:?}"
            );
        }
        for on in [On::Wood, On::Stone, On::Soil] {
            assert!(
                kinds.get(&(Kind::Moss, on)).is_some_and(|n| *n > 5),
                "{kinds:?}"
            );
        }
        // Every answer is the best there is.
        for scale in &pass.descended.scales {
            assert_eq!(scale.proved, scale.parts, "{:?}", pass.descended);
        }
    }

    /// Stood as Nadir stands them now, the lower giving way to the taller that is too near (ground-plan.js), and each as it comes, roots go through roots.
    /// The descent stands no fewer, worth no less, and none through another; turning them is what lets their roots go between each other.
    #[test]
    fn roots_between_roots() {
        let stems = field(48.0, 700.0, 2);
        let mut g = Ground::new(forms(), stems.clone(), site(2));
        g.ways = 1;
        // The lower gives way to the taller.
        let mut order: Vec<u32> = (0..stems.len() as u32).collect();
        order.sort_by_key(|&k| std::cmp::Reverse(stems[k as usize].worth));
        let mut greedy: Vec<(u32, u8)> = vec![];
        for k in order {
            let (a, fa) = (stems[k as usize], &forms()[stems[k as usize].form]);
            let near = greedy.iter().any(|(o, _)| {
                let (b, fb) = (stems[*o as usize], &forms()[stems[*o as usize].form]);
                a.at.distance(b.at) < ELBOW * (fa.tall * a.scale + fb.tall * b.scale)
            });
            if !near {
                greedy.push((k, 0));
            }
        }
        let through = (0..greedy.len())
            .flat_map(|i| (i + 1..greedy.len()).map(move |j| (i, j)))
            .filter(|&(i, j)| g.clash(greedy[i], greedy[j]))
            .count();
        let worth = |stand: &[(u32, u8)]| {
            stand
                .iter()
                .map(|(k, _)| stems[*k as usize].worth as u64)
                .sum::<u64>()
        };
        g.pass(limits()).unwrap();
        let (one, one_worth) = (g.standing().len(), worth(&g.standing()));
        g.ways = TURNS;
        g.pass(limits()).unwrap();
        let (turned, turned_worth) = (g.standing().len(), worth(&g.standing()));
        eprintln!(
            "the lower giving way: {} stand, worth {}, {through} pairs with their roots in each other; descent, each as it comes: {one}, {one_worth}; turned: {turned}, {turned_worth}",
            greedy.len(),
            worth(&greedy)
        );
        assert!(through > 0);
        assert_eq!(g.faults(), Vec::<String>::new());
        assert!(turned_worth > one_worth && turned > one);
    }

    /// The same two grown beeches, with their distance scaled with them.
    /// Check every sample of both charts, independently of the wood index.
    #[test]
    fn roots_are_allowed_to_graze_by_a_distance_in_world_metres() {
        let print = &forms()[1].print;
        let at = |i: usize| (2.0 * (i as f32 + 0.5) / print.side as f32 - 1.0) * print.reach;
        for (gap, scale, clash) in [
            (2.97, 1.0, false),
            (2.97, 1.15, true),
            (2.87, 1.0, true),
            (2.87, 0.75, false),
        ] {
            let stems = [0.0, gap].map(|x| Stem {
                at: Vec2::X * x * scale,
                form: 1,
                scale,
                worth: 1,
            });
            let g = Ground::new(forms(), stems.to_vec(), site(5));
            let into = |id: u32| {
                let turn = Vec2::from_angle(g.angle(id, 0));
                print.off.iter().enumerate().any(|(i, depth)| {
                    let local = Vec2::new(at(i % print.side), at(i / print.side));
                    let p = stems[id as usize].at + turn.rotate(local * scale);
                    depth * scale < -GRAZE && g.off(1 - id, 0, p) < -GRAZE
                })
            };
            assert_eq!(into(0) || into(1), clash, "scan at {gap}, {scale}");
            assert_eq!(g.clash((0, 0), (1, 0)), clash, "index at {gap}, {scale}");
        }
    }

    /// Two beeches 2.5 m apart. Changing only the seed turns their roots apart.
    /// The old stand still fits, but now both trees can stand.
    #[test]
    fn a_new_seed_can_make_room_for_another_stem() {
        let beech = Stem {
            at: Vec2::new(4.0, 4.0),
            form: 1,
            scale: 1.0,
            worth: 2,
        };
        let stems = vec![
            beech,
            Stem {
                at: beech.at + Vec2::X * 2.5,
                worth: 1,
                ..beech
            },
        ];
        let mut kept = Ground::new(forms(), stems.clone(), site(5));
        kept.ways = 1;
        kept.pass(limits()).unwrap();
        assert_eq!(kept.standing(), [(0, 0)]);

        kept.set_site(site(2));
        let after = kept.pass(limits()).unwrap();
        let mut fresh = Ground::new(forms(), stems, site(2));
        fresh.ways = 1;
        fresh.pass(limits()).unwrap();
        assert_eq!(fresh.standing(), [(0, 0), (1, 0)]);
        assert_eq!(kept.standing(), fresh.standing());
        for id in 0..2 {
            assert_eq!(kept.things(id), fresh.things(id));
        }
        assert_eq!(after.again, 0);
        assert_eq!(kept.pass(limits()).unwrap().again, after.asked);
    }

    // The middle beech is worth more than either neighbour, but less than both.
    #[test]
    fn a_larger_budget_can_improve_an_unproved_stand() {
        let stems = [(4.0, 2), (5.25, 3), (6.5, 2)].map(|(x, worth)| Stem {
            at: Vec2::new(x, 4.0),
            form: 1,
            scale: 1.0,
            worth,
        });
        let mut g = Ground::new(forms(), stems.to_vec(), site(2));
        g.ways = 1;
        g.proofs = true;
        let mut small = limits();
        small.each.steps = 0;
        let first = g.pass(small).unwrap();
        assert_eq!(g.standing(), [(1, 0)]);
        assert_eq!(first.descended.scales[0].proved, 0);
        assert_eq!(first.descended.scales[0].worth, 3);
        assert!(g.receipt(Part::Land(0, 0)).is_none());

        let better = g.pass(limits()).unwrap();
        assert_eq!(g.standing(), [(0, 0), (2, 0)]);
        assert_eq!(better.descended.scales[0].proved, 1);
        assert_eq!(better.descended.scales[0].worth, 4);
        let again = g.pass(limits()).unwrap();
        assert_eq!(again.again, better.asked);
        assert_eq!(again.descended.scales, better.descended.scales);
    }

    /// After every change, what is given back from receipts and what is asked again is the very ground that asking all of it again gives; and what is not
    /// near the change is given back.
    #[test]
    fn what_is_given_back_is_what_asking_again_gives() {
        let stems = field(48.0, 700.0, 3);
        let mut kept = Ground::new(forms(), stems.clone(), site(3));
        kept.pass(limits()).unwrap();
        let (s5, s77, s100) = (stems[5], stems[77], stems[100]);
        type Change = Box<dyn Fn(&mut Ground)>;
        let changes: Vec<(&str, Change)> = vec![
            ("nothing", Box::new(|_| {})),
            ("cut", Box::new(|g| g.set_stem(5, None))),
            ("cut another", Box::new(|g| g.set_stem(40, None))),
            (
                "moved",
                Box::new(move |g| {
                    g.set_stem(
                        77,
                        Some(Stem {
                            at: s77.at + Vec2::new(1.5, -0.7),
                            ..s77
                        }),
                    )
                }),
            ),
            (
                "marked",
                Box::new(move |g| g.set_stem(100, Some(Stem { worth: 1, ..s100 }))),
            ),
            ("grown again", Box::new(move |g| g.set_stem(5, Some(s5)))),
            (
                "stonier",
                Box::new(|g| {
                    g.set_site(Site {
                        rock: 0.9,
                        ..site(3)
                    })
                }),
            ),
        ];
        let mut fresh = Ground::new(forms(), stems.clone(), site(3));
        fresh.reuse = false;
        for (name, change) in &changes {
            change(&mut kept);
            change(&mut fresh);
            let k = kept.pass(limits()).unwrap();
            let f = fresh.pass(limits()).unwrap();
            assert_eq!(k.broken, 0, "{name}");
            assert_eq!(f.again, 0);
            assert_eq!(kept.standing(), fresh.standing(), "{name}");
            for id in 0..stems.len() as u32 {
                assert_eq!(kept.things(id), fresh.things(id), "{name}: at {id}");
            }
            assert_eq!(kept.faults(), Vec::<String>::new(), "{name}");
            eprintln!(
                "{name}: {} of {} given back, {} steps against {}",
                k.again, k.asked, k.descended.steps, f.descended.steps
            );
            if *name != "stonier" {
                assert!(
                    k.again * 10 > k.asked * 8,
                    "{name}: {} of {}",
                    k.again,
                    k.asked
                );
            }
        }
        // Then one stem after the other is cut, moved or marked otherwise, anywhere.
        let mut dice = Dice::new(33);
        for round in 0..24 {
            let id = (dice.draw() * stems.len() as f32) as u32 % stems.len() as u32;
            let by = Vec2::new(dice.sign(), dice.sign()) * 2.0;
            let s = stems[id as usize];
            let stem = match round % 3 {
                0 => None,
                1 => Some(Stem { at: s.at + by, ..s }),
                _ => Some(Stem {
                    worth: s.worth / 3,
                    ..s
                }),
            };
            for g in [&mut kept, &mut fresh] {
                g.set_stem(id, stem);
            }
            let k = kept.pass(limits()).unwrap();
            fresh.pass(limits()).unwrap();
            assert_eq!(k.broken, 0, "round {round}");
            assert_eq!(kept.standing(), fresh.standing(), "round {round}");
            for id in 0..stems.len() as u32 {
                assert_eq!(kept.things(id), fresh.things(id), "round {round}: at {id}");
            }
        }
    }

    /// A receipt names all that its answer rests on: the foot, how every stem near it stands and what lies at its foot, the site; the land, the bins of its
    /// stems and how many ways they may be turned. Asking again is what gives the rest; this says that nothing it could miss is missed.
    #[test]
    fn each_receipt_names_what_its_answer_rests_on() {
        let mut g = Ground::new(forms(), field(48.0, 700.0, 5), site(5));
        g.pass(limits()).unwrap();
        for (id, _) in g.standing() {
            let s = g.stem(id).unwrap();
            let seen = &g.receipt(Part::Foot(id)).unwrap().seen;
            assert!(seen.contains_key(&Key::Site));
            let r = g.forms[s.form].print.reach * s.scale + AROUND;
            for (n, _) in g.standing() {
                let o = g.stem(n).unwrap();
                if n != id && o.at.distance(s.at) < r + g.reaching() {
                    assert!(seen.contains_key(&Key::Turn(n)), "{id}: how {n} stands");
                    assert!(seen.contains_key(&Key::Things(n)), "{id}: what lies at {n}");
                    let b = bin_of(o.at);
                    assert!(seen.contains_key(&Key::Bin(b.0, b.1)));
                }
            }
        }
        for (id, _) in g.standing() {
            let b = bin_of(g.stem(id).unwrap().at);
            let land = Part::Land(b.0.div_euclid(LAND), b.1.div_euclid(LAND));
            let seen = &g.receipt(land).unwrap().seen;
            assert!(seen.contains_key(&Key::Site));
            assert!(seen.contains_key(&Key::Ways) && seen.contains_key(&Key::Bin(b.0, b.1)));
        }
    }

    /// With proofs, each answer has one: what it read, as known facts, from which it follows for certain; and the proof stops being one of the theory of the
    /// ground once what it read is not so any more.
    #[test]
    fn each_answer_with_its_proof() {
        let mut g = Ground::new(forms(), field(24.0, 700.0, 4), site(4));
        g.proofs = true;
        let first = g.pass(limits()).unwrap();
        let foot = Part::Foot(g.standing()[0].0);
        for part in [Part::Land(0, 0), foot] {
            let r = g.receipt(part).unwrap();
            let proof = r.proof.as_ref().unwrap();
            let reason = &proof.reasons()[0];
            assert_eq!(reason.verdict, resolve::Verdict::Follows, "{part:?}");
            assert_eq!(reason.level, Some(resolve::Level::Certain));
            assert!(reason.proof.is_some());
            let (t, _) = Ground::theory(part, r);
            assert!(proof.matches_theory(&t));
            let mut other = r.clone();
            other.question ^= 1;
            assert!(!proof.matches_theory(&Ground::theory(part, &other).0));
            let mut other = r.clone();
            other.selected[0].1 += 1;
            assert!(!proof.matches_theory(&Ground::theory(part, &other).0));
            let mut other = r.clone();
            match &mut other.settled {
                Settled::Stand(s) => s[0].1 ^= 1,
                Settled::Lying(l) => l[0].size *= 0.9,
            }
            assert!(!proof.matches_theory(&Ground::theory(part, &other).0));
        }
        let again = g.pass(limits()).unwrap();
        assert_eq!(again.again, first.asked);
        assert_eq!(again.descended.scales, first.descended.scales);
        // What the foot read changes: its proof is not one of the ground as it is.
        let mut r = g.receipt(foot).unwrap().clone();
        g.set_site(Site {
            rock: 0.1,
            ..site(4)
        });
        r.seen = r.seen.keys().map(|k| (*k, g.print_of(*k))).collect();
        let (t, _) = Ground::theory(foot, &r);
        assert!(!r.proof.unwrap().matches_theory(&t));
        let after = g.pass(limits()).unwrap();
        assert!(after.again < after.asked);
        assert_eq!(g.faults(), Vec::<String>::new());
    }

    /// What it costs: a hectare asked whole, given back whole, and after a tree is cut; with proofs and without.
    #[test]
    #[ignore]
    fn cost() {
        let t = std::time::Instant::now();
        let f = forms();
        eprintln!("forms {:?}", t.elapsed());
        for proofs in [false, true] {
            let mut g = Ground::new(f, field(100.0, 700.0, 1), site(1));
            g.proofs = proofs;
            let t = std::time::Instant::now();
            let p = g.pass(limits()).unwrap();
            let whole = t.elapsed();
            let t = std::time::Instant::now();
            let q = g.pass(limits()).unwrap();
            let back = t.elapsed();
            g.set_stem(300, None);
            let t = std::time::Instant::now();
            let r = g.pass(limits()).unwrap();
            let cut = t.elapsed();
            eprintln!(
                "proofs {proofs}: {} stand, {} things; whole {whole:?} ({} parts, {} steps); given back {back:?} ({} of {}); a tree cut {cut:?} ({} of {}, {} steps)",
                g.standing().len(),
                p.descended.scales[1].taken,
                p.asked,
                p.descended.steps,
                q.again,
                q.asked,
                r.again,
                r.asked,
                r.descended.steps
            );
            assert!(g.faults().is_empty());
        }
    }
}
