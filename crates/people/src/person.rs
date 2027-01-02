//! A person, made: the shape its genes give, eyes that fit its lids, lids that close on them, teeth, skin, hair, and all that moves.

use crate::age;
use crate::attire::{Attire, dress};
use crate::body::{self, Stand};
use crate::eyes::{self, Ball, Life};
use crate::genes::{Dice, Genes, lisse};
use crate::hair::{self, Ground, Strand};
use crate::locks::{self, Long};
use crate::model::{LANDMARKS, Model, Part, Quad};
use crate::mouth::{self, Matter};
use crate::muscles::Bones;
use crate::neck;
use crate::rays::{Tree, each, flesh, sky};
use crate::relief::{self, Ring};
use crate::skin::{Body, Maps, paint};
use crate::surface::{Surface, finer, normals, rounded};
use crate::zones::{self, SIDE};
use glam::{Vec2, Vec3};
use std::collections::HashMap;
use std::sync::OnceLock;

/// The depth of flesh past which nothing goes through.
const THICK: f32 = 0.02;
/// How high over the middle of the eye an upper lid rests, a man's and what a woman's has more (metres): the iris goes to 5.8 mm, and it covers two of them.
const LID: (f32, f32) = (0.003_9, 0.000_5);
/// How low under it the other lid rests: at the edge of the iris. (White seen under an iris is a stare.)
const UNDER: f32 = 0.005_1;
/// What fills the corners of an eye: by the nose, by the temple (metres).
const MOUND: Vec3 = Vec3::new(0.0024, 0.0019, 0.0021);
const FILLS: Vec3 = Vec3::new(0.0034, 0.0034, 0.0030);
/// What a face does when it does nothing: the corners of its mouth are held, its eyes look.
const RESTS: [(&str, f32); 6] = [
    ("mouthSmile_L", 0.13),
    ("mouthSmile_R", 0.10),
    ("cheekSquint_L", 0.08),
    ("cheekSquint_R", 0.08),
    ("mouthPress_L", 0.05),
    ("mouthPress_R", 0.05),
];

/// A mesh as it is drawn: each vertex a point of the surface and a place on its picture.
#[derive(Debug, Clone, Default)]
/// (`follows`: how much each vertex follows each joint of `neck`; empty: the head alone.)
pub struct Mesh {
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub uv: Vec<Vec2>,
    /// The colour of each point, as a colour is: its red, its green and its blue, then how much it sees of the outside, all from 0 to 1.
    pub colours: Vec<[f32; 4]>,
    /// What each point is made of, where a mesh is of several matters (`mouth::Matter`, `fabric::Weave`). Empty: of one. A whole number of its
    /// own, that no colour carries: between two points, half-way from one matter to another is a third one.
    pub kinds: Vec<u8>,
    pub indices: Vec<u32>,
    pub shapes: Vec<Moved>,
    pub follows: Vec<[f32; 3]>,
}
impl Mesh {
    /// Afterwards no triangle is of two matters: each is of the least of those of its corners (in a mouth a point is of the greatest of what
    /// touches it, so that is what the triangle is), and the corners that are of another are told again for it, as they are but for their
    /// matter. Says, for each point added, the one it was told from, for whoever keeps something else by point.
    pub fn apart(&mut self) -> Vec<u32> {
        if self.kinds.is_empty() {
            return Vec::new();
        }
        assert_eq!(
            self.kinds.len(),
            self.places.len(),
            "a matter for each point"
        );
        let first = self.places.len();
        // (What follows joints is told for every point, or left to who draws it.)
        let follows = self.follows.len() == first;
        let mut told: Vec<(u32, u8)> = Vec::new();
        let mut again: HashMap<(u32, u8), u32> = HashMap::new();
        for t in self.indices.as_chunks_mut::<3>().0 {
            let least = t
                .iter()
                .map(|i| self.kinds[*i as usize])
                .min()
                .unwrap_or_default();
            for i in t.iter_mut() {
                if self.kinds[*i as usize] != least {
                    let old = *i;
                    *i = *again.entry((old, least)).or_insert_with(|| {
                        told.push((old, least));
                        (first + told.len() - 1) as u32
                    });
                }
            }
        }
        for (old, kind) in &told {
            let old = *old as usize;
            self.places.push(self.places[old]);
            self.normals.push(self.normals[old]);
            self.uv.push(self.uv[old]);
            self.colours.push(self.colours[old]);
            self.kinds.push(*kind);
            if follows {
                self.follows.push(self.follows[old]);
            }
        }
        // (What an expression adds to a point it adds to those told from it. They come after all others, in their order: the ranks stay in theirs.)
        for s in &mut self.shapes {
            let at: HashMap<u32, usize> = s.at.iter().enumerate().map(|(k, i)| (*i, k)).collect();
            for (k, (old, _)) in told.iter().enumerate() {
                if let Some(of) = at.get(old).copied() {
                    s.at.push((first + k) as u32);
                    s.places.push(s.places[of]);
                    s.normals.push(s.normals[of]);
                }
            }
        }
        told.into_iter().map(|(old, _)| old).collect()
    }
}
/// What an expression, done fully, adds to a mesh: to these vertices, so much to their place and to their normal.
#[derive(Debug, Clone, Default)]
pub struct Moved {
    pub at: Vec<u32>,
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
}

/// A person ready to be drawn. The two skins are the face and the rest of the head; each carries its hair.
#[derive(Clone)]
pub struct Person {
    pub genes: Genes,
    pub names: Vec<String>,
    pub skins: [(Mesh, Maps, Vec<Strand>); 2],
    /// The long hair of each skin.
    pub locks: [Vec<Long>; 2],
    pub mouth: Mesh,
    pub eyes: [(Vec3, Ball); 2],
    /// Where the joints of its neck are (`neck::NAMES`).
    pub joints: [Vec3; 3],
    /// Its body, dressed; none: a head and its shoulders.
    pub body: Option<crate::attire::Dressed>,
    /// For each way its body can go (`live::Live::ways`), where each point of the two skins of its head goes.
    pub became: Vec<[Vec<Vec3>; 2]>,
}

/// Opt-in read-only owner of the source-root sidecar. Discarding the sidecar
/// restores the old standalone Person; no mutable access can detach its ranks.
#[derive(Clone)]
pub struct PersonWithRootAnchors {
    person: Person,
    sidecar: RootSidecarV2,
}
#[derive(Clone)]
struct RootSidecarV2 {
    roots: [Vec<crate::hair_anchor::RootAnchor>; 2],
    admission: Option<[locks::AdmissionReceipt; 2]>,
}
impl PersonWithRootAnchors {
    pub fn person(&self) -> &Person {
        &self.person
    }
    pub fn into_person(self) -> Person {
        self.person
    }
    pub fn root_anchors(&self) -> &[Vec<crate::hair_anchor::RootAnchor>; 2] {
        &self.sidecar.roots
    }
    pub fn hair_admission(&self) -> Option<&[locks::AdmissionReceipt; 2]> {
        self.sidecar.admission.as_ref()
    }
    /// A detached snapshot of one part for inspection; never modifies the owner.
    pub fn source_guides(&self, part: usize) -> Option<Vec<locks::AnchoredLong>> {
        let guides = self.person.locks.get(part)?;
        let roots = self.sidecar.roots.get(part)?;
        if guides.len() != roots.len() {
            return None;
        }
        Some(
            guides
                .iter()
                .zip(roots)
                .map(|(long, anchor)| locks::AnchoredLong {
                    long: long.clone(),
                    anchor: *anchor,
                    admission_applied: self.sidecar.admission.is_some(),
                })
                .collect(),
        )
    }
}

/// How fine a person is made: the side of the picture of its face (a power of two), how many times its surface is rounded, the part of its hair that is kept, and whether its lips,
/// its lids and its nostrils are cut finer still, to be seen from a hand away (the file then doubles: they are what moves the most).
#[derive(Debug, Clone, Copy, PartialEq)]
/// (`body`: whether it has one, or is a head on its shoulders.)
pub struct Finish {
    pub side: usize,
    pub rounds: usize,
    pub hair: f32,
    pub close: bool,
    pub body: bool,
}
impl Default for Finish {
    fn default() -> Self {
        Self {
            side: 4096,
            rounds: 1,
            hair: 1.0,
            close: true,
            body: true,
        }
    }
}

fn surface(rounds: usize, close: bool) -> &'static Surface {
    static ALL: [OnceLock<Surface>; 6] = [const { OnceLock::new() }; 6];
    let r = rounds.min(2);
    ALL[2 * r + usize::from(close)].get_or_init(|| {
        let m = Model::shipped();
        // (What lines the socket of an eye does not follow a lid that closes: without it, a lid ends at its edge, on the ball.)
        let s = rounded(
            &m.quads
                .iter()
                .filter(|q| q.part != Part::Socket)
                .copied()
                .collect::<Vec<_>>(),
            &m.uv,
            m.neutral.len(),
            if close { r } else { 0 },
        );
        // (From further away, its teeth are fine as they are.)
        let s = if close {
            s
        } else {
            (0..r).fold(s, |s, _| {
                finer(&s, &|part, _| !matches!(part, Part::Teeth | Part::Gums))
            })
        };
        // (Finer still where a face is finest: the ears, the lids, the lips, the nostrils.)
        finer(&s, &|part, at| {
            let p = at * SIDE;
            let m = p.x.min(SIDE - p.x);
            part == Part::Face
                && (zones::ear(p) > 0.0
                    || close
                        && (zones::lips(p) > -8.0
                            || ((m - 366.0) / 74.0).hypot((p.y - 280.0) / 40.0) < 1.0
                            || ((m - 455.0) / 62.0).hypot((p.y - 452.0) / 34.0) < 1.0))
        })
    })
}

fn triangles(q: &[Quad]) -> impl Iterator<Item = [[usize; 2]; 3]> + '_ {
    q.iter().flat_map(|q| {
        [[0usize, 1, 2], [0, 2, 3]]
            .into_iter()
            .filter(|t| q.at[t[1]] != q.at[t[2]])
            .map(|t| t.map(|k| [q.at[k] as usize, q.uv[k] as usize]))
    })
}

/// The edge of a lid, from the nose to the temple: in each half millimetre of the opening, the lowest point of the lid above, or the highest of the one below. (The skin goes
/// on behind it, folded in, and ends where it is not seen.)
/// (`front`: its front edge, where the lashes are, a millimetre before the one that touches the ball.)
fn rim(s: &Surface, side: f32, above: bool, front: bool) -> Vec<u32> {
    let m = Model::shipped();
    let corner = |k: usize| m.neutral[LANDMARKS[k] as usize];
    let (nose, temple) = if side < 0.0 {
        (corner(39), corner(36))
    } else {
        (corner(42), corner(45))
    };
    let neutral = neutral(s);
    const COLUMNS: usize = 44;
    let mut best: Vec<Option<(f32, u32)>> = vec![None; COLUMNS];
    for a in s
        .quads
        .iter()
        .filter(|q| q.part == Part::Face)
        .flat_map(|q| q.at)
    {
        let q = neutral[a as usize];
        let t = (q.x - nose.x) / (temple.x - nose.x);
        let over = q.y - (nose.y + (temple.y - nose.y) * t);
        if !(0.0..1.0).contains(&t)
            || over.abs() > 0.012
            || (over > 0.0) != above
            || q.z < nose.z - 0.012
        {
            continue;
        }
        let b = &mut best[(t * COLUMNS as f32) as usize];
        let far = over.abs() - if front { 1.1 * q.z } else { 0.0 };
        if b.is_none_or(|(o, k)| (far, a) < (o, k)) {
            *b = Some((far, a));
        }
    }
    best.into_iter().flatten().map(|b| b.1).collect()
}

fn neutral(s: &Surface) -> Vec<Vec3> {
    s.sums.apply(&Model::shipped().neutral)
}

fn smooth(v: &mut [Vec3], times: usize) {
    let n = v.len();
    for _ in 0..times {
        let a = v.to_vec();
        for i in 1..n.saturating_sub(1) {
            v[i] = a[i] * 0.5 + (a[i - 1] + a[i + 1]) * 0.25;
        }
    }
}

/// A line of points at this abscissa; its ends go on level.
fn along(line: &[Vec3], x: f32) -> Option<Vec3> {
    let (a, b) = (line.first()?, line.last()?);
    if (x - a.x) * (b.x - a.x) <= 0.0 {
        return Some(*a);
    }
    if (x - b.x) * (a.x - b.x) <= 0.0 {
        return Some(*b);
    }
    line.windows(2)
        .find(|w| (w[0].x - x) * (w[1].x - x) <= 0.0)
        .map(|w| {
            w[0].lerp(
                w[1],
                if (w[1].x - w[0].x).abs() < 1e-9 {
                    0.0
                } else {
                    (x - w[0].x) / (w[1].x - w[0].x)
                },
            )
        })
}
/// The height of a line of points at this abscissa.
fn read(line: &[Vec3], x: f32) -> Option<f32> {
    along(line, x).map(|p| p.y)
}

/// Makes the person that these genes tell. (They are taken as they are: `Genes::settled` first.)
pub fn make(g: &Genes, wears: &Attire, finish: Finish) -> Person {
    make_internal(g, wears, finish, CaptureRoots::None, |_, _, _, _| ())
        .0
        .person
}

/// Opt-in provenance without changing the legacy guide population.
pub fn make_with_root_anchors(g: &Genes, wears: &Attire, finish: Finish) -> PersonWithRootAnchors {
    make_internal(g, wears, finish, CaptureRoots::Provenance, |_, _, _, _| ())
        .0
        .into_owner()
}

/// Opt-in continuous anatomical root admission; source geometry only.
pub fn make_with_root_admission(
    g: &Genes,
    wears: &Attire,
    finish: Finish,
) -> PersonWithRootAnchors {
    make_internal(g, wears, finish, CaptureRoots::Admission, |_, _, _, _| ())
        .0
        .into_owner()
}

/// Produce the original Person and an independent conforming render candidate.
/// The original source support and hair ranks are never replaced. A split
/// triangle has no automatic anchor transport admission.
pub fn make_with_render_topology(
    g: &Genes,
    wears: &Attire,
    finish: Finish,
) -> (
    Person,
    Result<crate::render_topology::RenderTopology, crate::render_topology::Refusal>,
) {
    let (made, render) = make_internal(
        g,
        wears,
        finish,
        CaptureRoots::None,
        |person, s, points, _| {
            crate::render_topology::RenderTopology::from_person(person, s, points)
        },
    );
    (made.person, render)
}

/// Keep attachment triangles as they were before the body cut. A hidden
/// source triangle remains unavailable as a visible render attachment.
pub fn make_with_support(
    g: &Genes,
    wears: &Attire,
    finish: Finish,
) -> Result<(Person, crate::source_support::SupportAtlas), crate::source_support::SupportRefusal> {
    let (made, support) = make_internal(g, wears, finish, CaptureRoots::None, |p, _, _, source| {
        crate::source_support::capture(source, p)
    });
    Ok((made.person, support?))
}

/// Combined native source owner, used only by the explicit paired exporter.
/// Both optional products come from the same generation, not a second Person.
pub(crate) fn make_with_root_anchors_and_render_topology(
    g: &Genes,
    wears: &Attire,
    finish: Finish,
    admit: bool,
) -> (
    PersonWithRootAnchors,
    Result<crate::render_topology::RenderTopology, crate::render_topology::Refusal>,
) {
    let (made, render) = make_internal(
        g,
        wears,
        finish,
        CaptureRoots::anchored(admit),
        |person, s, points, _| {
            crate::render_topology::RenderTopology::from_person(person, s, points)
        },
    );
    (made.into_owner(), render)
}

/// Capture the roots and their original attachment triangles in one generation.
/// With `admit` false every legacy guide is retained. A true value applies the
/// continuous mask. Neither mode treats a body cut as a visible attachment.
pub fn make_with_root_anchors_and_support(
    g: &Genes,
    wears: &Attire,
    finish: Finish,
    admit: bool,
) -> Result<
    (PersonWithRootAnchors, crate::source_support::SupportAtlas),
    crate::source_support::SupportRefusal,
> {
    use crate::source_support::{SkinPart, SupportRefusal};
    let (made, support) = make_internal(
        g,
        wears,
        finish,
        CaptureRoots::anchored(admit),
        |p, _, _, source| crate::source_support::capture(source, p),
    );
    let owner = made.into_owner();
    let support = support?;
    for (i, part) in [SkinPart::Face, SkinPart::Scalp].into_iter().enumerate() {
        let guides = &owner.person().locks[i];
        let roots = &owner.root_anchors()[i];
        if roots.len() != guides.len() {
            return Err(SupportRefusal::Identity);
        }
        for (root, guide) in roots.iter().zip(guides) {
            let slot = support
                .slots(part)
                .get(guide.on as usize)
                .ok_or(SupportRefusal::MissingRank)?;
            if root.seed != g.seed
                || root.part != i as u32
                || root.triangle != guide.on
                || root.vertices != slot.source_vertices()
                || !root.valid()
            {
                return Err(SupportRefusal::Identity);
            }
        }
    }
    Ok((owner, support))
}

/// Capture of evidence is distinct from changing the admitted guide population.
#[derive(Clone, Copy, PartialEq, Eq)]
enum CaptureRoots {
    None,
    Provenance,
    Admission,
}
impl CaptureRoots {
    fn anchored(admit: bool) -> Self {
        if admit {
            Self::Admission
        } else {
            Self::Provenance
        }
    }
}
struct MadePerson {
    person: Person,
    sidecar: Option<RootSidecarV2>,
}
impl MadePerson {
    fn into_owner(self) -> PersonWithRootAnchors {
        PersonWithRootAnchors {
            person: self.person,
            sidecar: self.sidecar.expect("root capture requested"),
        }
    }
}

// One thinning sequence for either guide representation, over both parts of a head.
fn finish_long<T>(long: &mut [Vec<T>; 2], fraction: f32, field: impl Fn(&mut T) -> &mut Long) {
    if fraction < 1.0 {
        let mut d = Dice(9);
        for l in long {
            l.retain(|_| d.one() < fraction);
            for l in l {
                field(l).wide *= fraction.powf(-0.5);
            }
        }
    }
}

type SkinWithSupport = ((Mesh, Maps, Vec<Strand>), Vec<[u32; 3]>);

fn make_internal<T>(
    g: &Genes,
    wears: &Attire,
    finish: Finish,
    capture: CaptureRoots,
    inspect: impl FnOnce(&Person, &Surface, &[Vec<u32>], crate::source_support::SourceInput<'_>) -> T,
) -> (MadePerson, T) {
    let m = Model::shipped();
    let s = surface(finish.rounds, finish.close);
    let mut base = m.neutral.clone();
    for (k, x) in g.shape.iter().enumerate() {
        for (p, d) in base.iter_mut().zip(&m.modes[k]) {
            *p += *d * *x;
        }
    }
    // What the years brought down, and back.
    let life = Life::of(g);
    let down = age::come_down(g, &base);
    for (p, d) in base.iter_mut().zip(&down) {
        *p += *d;
    }
    let centres = m.eyes().map(|i| {
        let p = base[i];
        Vec3::new(p.x, p.y, p.z - 0.002_1)
    });
    let mut p = s.sums.apply(&base);
    let neutral = neutral(s);
    // (A heavy body has a full face.)
    let full: Vec<Vec3> = normals(&p, &s.quads)
        .iter()
        .zip(&neutral)
        .map(|(n, q)| *n * relief::fullness(*q))
        .collect();
    for (q, d) in p.iter_mut().zip(&full) {
        *q += *d * g.build.weight.clamp(-1.4, 3.0);
    }
    let unborne = p.clone();
    let ring = Ring::of(&s.quads, p.len());
    // (Where it goes onto a body its points are told one by one: among their neighbours, they settle.)
    let settled = |was: &[Vec3], p: &mut [Vec3]| {
        let moved: Vec<Vec3> = was
            .iter()
            .zip(p.iter())
            .map(|(a, b)| Vec3::splat(lisse(0.0, 0.002, a.distance(*b))))
            .collect();
        let (much, even) = (ring.smooth(&moved, 4), ring.smooth(p, 12));
        for ((q, e), m) in p.iter_mut().zip(even).zip(&much) {
            *q = q.lerp(e, m.x);
        }
    };
    let filled = |was: &[Vec3], p: &mut [Vec3]| {
        let moved: Vec<Vec3> = was
            .iter()
            .zip(p.iter())
            .map(|(a, b)| Vec3::splat(lisse(0.0, 0.002, a.distance(*b))))
            .collect();
        let much = ring.smooth(&moved, 4);
        // (And a throat goes from a chin to a neck in one line: where that neck stands further out than this throat, what is between them is filled, as fat fills it.)
        let (broad, n) = (ring.smooth(p, 45), normals(p, &s.quads));
        let fills: Vec<Vec3> = (0..p.len())
            .map(|i| {
                let q = neutral[i];
                let here = lisse(-0.185, -0.150, q.y)
                    * lisse(-0.055, -0.080, q.y)
                    * lisse(-0.020, 0.015, q.z);
                Vec3::splat((broad[i] - p[i]).dot(n[i]).max(0.0) * here)
            })
            .collect();
        let fills = ring.smooth(&fills, 6);
        for i in 0..p.len() {
            p[i] += n[i] * fills[i].x * 1.2 * lisse(0.05, 0.4, much[i].x);
        }
    };
    // (The points where the skin of a head ends, down on the chest and the shoulders.)
    let last: Vec<u32> = {
        let mut sides: HashMap<(u32, u32), u32> = HashMap::new();
        for q in s
            .quads
            .iter()
            .filter(|q| matches!(q.part, Part::Face | Part::Scalp))
        {
            for k in 0..4 {
                let (a, b) = (q.at[k], q.at[(k + 1) % 4]);
                if a != b {
                    *sides.entry((a.min(b), a.max(b))).or_default() += 1;
                }
            }
        }
        let mut v: Vec<u32> = sides
            .into_iter()
            .filter(|(e, n)| *n == 1 && neutral[e.0 as usize].y < -0.09)
            .flat_map(|(e, _)| [e.0, e.1])
            .collect();
        v.sort_unstable();
        v.dedup();
        v
    };
    let bearer = finish.body.then(|| {
        let mut b = vec![false; p.len()];
        for q in &s.quads {
            if matches!(q.part, Part::Face | Part::Scalp) {
                for i in q.at {
                    b[i as usize] = true;
                }
            }
        }
        let top = (0..p.len())
            .filter(|i| b[*i])
            .map(|i| p[i].y)
            .fold(f32::MIN, f32::max);
        let mut posed = body::Posed::with_room(g, top, wears.room());
        posed.bears(&neutral, &mut p, settled);
        filled(&unborne, &mut p);
        posed.line.over(last.iter().map(|i| p[*i as usize]));
        (posed, top)
    });
    let borne = p.clone();
    let line = bearer
        .as_ref()
        .map_or_else(body::Line::default, |b| b.0.line);
    let raised = relief::carve(g, s, &ring, &neutral, &mut p);
    // The skin rests on the balls: never inside, wherever a lid goes.
    let near = |i: usize| {
        centres
            .iter()
            .enumerate()
            .find(|(_, c)| {
                let d = p_of(&neutral, i)
                    - (**c - (base_eye(&base, m, **c) - base_eye(&m.neutral, m, **c)));
                d.x.abs() < 0.021 && d.y.abs() < 0.017 && d.z > -0.003
            })
            .map(|(k, _)| k)
    };
    fn p_of(p: &[Vec3], i: usize) -> Vec3 {
        p[i]
    }
    fn base_eye(p: &[Vec3], m: &Model, c: Vec3) -> Vec3 {
        p[m.eyes()[usize::from(c.x < 0.0)]]
    }
    let of_eye: Vec<Option<usize>> = {
        let kept: Vec<bool> = {
            let mut k = vec![false; neutral.len()];
            for q in &s.quads {
                if q.part == Part::Face {
                    for a in q.at {
                        k[a as usize] = true;
                    }
                }
            }
            k
        };
        (0..neutral.len())
            .map(|i| kept[i].then(|| near(i)).flatten())
            .collect()
    };
    let rest_on = |p: Vec3, eye: usize, over: f32| -> Vec3 {
        let c = centres[eye];
        let i = eyes::inside(c, p) + over;
        if i > 0.0 {
            p + (p - c).normalize_or(Vec3::Z) * i
        } else {
            p
        }
    };
    // (A lid has two sides, and a millimetre between them: the one that is seen does not come down on the ball as low as the one that lies on it, or a closed eye would show through.)
    let over: Vec<f32> = {
        let n = normals(&p, &s.quads);
        (0..p.len())
            .map(|i| {
                of_eye[i].map_or(0.0, |e| {
                    let out = n[i].dot((p[i] - centres[e]).normalize_or(Vec3::Z));
                    0.000_2 + 0.000_9 * lisse(-0.1, 0.7, out)
                })
            })
            .collect()
    };
    for (i, q) in p.iter_mut().enumerate() {
        if let Some(e) = of_eye[i] {
            *q = rest_on(*q, e, over[i]);
        }
    }

    // The lower lid comes up to the iris, and the skin under it goes along, less and less.
    for (e, side) in [(0, 1.0), (1, -1.0)] {
        let centre = centres[e];
        let mut edge: Vec<Vec3> = rim(s, side, false, false)
            .iter()
            .map(|i| p[*i as usize])
            .collect();
        smooth(&mut edge, 4);
        let near: Vec<f32> = edge
            .iter()
            .filter(|q| (q.x - centre.x).abs() < 0.004)
            .map(|q| q.y - centre.y)
            .collect();
        if near.is_empty() {
            continue;
        }
        let lacks = (-UNDER - life.lids[1] - near.iter().sum::<f32>() / near.len() as f32)
            .clamp(0.0, 0.003);
        for (i, q) in p.iter_mut().enumerate() {
            if of_eye[i] != Some(e) {
                continue;
            }
            let Some(line) = along(&edge, q.x) else {
                continue;
            };
            let under = line.y - q.y;
            let much = lisse(-0.001_2, 0.0, under)
                * lisse(0.012, 0.001, under)
                * lisse(0.015, 0.006, (q.x - centre.x).abs());
            q.y += lacks * much;
            *q = rest_on(*q, e, over[i]);
        }
    }

    // What each expression moves, on this face.
    let mut moves: Vec<Vec<(u32, Vec3)>> = m
        .expressions
        .iter()
        .map(|(_, shape)| s.sums.shape(shape, m.neutral.len()))
        .collect();
    // (An ear is cartilage: no expression bends it. The mean of many scans did move it, a little, with everything else.)
    let still: Vec<f32> = relief::on_picture(s)
        .iter()
        .zip(&neutral)
        .map(|(at, n)| 1.0 - crate::ear::leaf(*n, at.map(|q| Vec2::new(q.x.min(SIDE - q.x), q.y))))
        .collect();
    for v in &mut moves {
        v.retain_mut(|(i, d)| {
            *d *= still[*i as usize];
            d.length_squared() > 1e-10
        });
    }
    for (k, (name, _)) in m.expressions.iter().enumerate() {
        let side = if name.ends_with("_L") { 1.0 } else { -1.0 };
        // A lid that closes meets the other one, whatever the eye.
        if name.starts_with("eyeBlink") {
            let (above, below) = (rim(s, side, true, false), rim(s, side, false, false));
            let by: HashMap<u32, Vec3> = moves[k].iter().copied().collect();
            let to = |i: u32| p[i as usize] + by.get(&i).copied().unwrap_or_default();
            let mut low: Vec<Vec3> = below.iter().map(|i| to(*i)).collect();
            smooth(&mut low, 4);
            // Along the edge above: where it is, what it lacks to meet the other, how far it goes.
            let mut miss: Vec<Vec3> = above
                .iter()
                .filter_map(|i| {
                    let q = to(*i);
                    Some(Vec3::new(
                        p[*i as usize].x,
                        q.y - read(&low, q.x)? + 0.000_3,
                        by.get(i).map_or(0.0, |d| -d.y),
                    ))
                })
                .collect();
            smooth(&mut miss, 6);
            for (i, d) in &mut moves[k] {
                if d.y >= 0.0 {
                    continue;
                }
                // (Each point of the lid takes its part of what its edge lacks.)
                let Some(m) = along(&miss, p[*i as usize].x) else {
                    continue;
                };
                if m.z > 0.000_5 {
                    d.y -= m.y * (-d.y / m.z).clamp(0.0, 1.0);
                }
            }
        }
        for (i, d) in &mut moves[k] {
            if let Some(e) = of_eye[*i as usize] {
                let i = *i as usize;
                // (Shut, it is held off a little more: it goes there in a straight line, over a ball.)
                let off = if name.starts_with("eyeBlink") {
                    0.000_8
                } else {
                    0.0
                };
                *d = rest_on(p[i] + *d, e, over[i] + off) - p[i];
            }
        }
    }
    // A face at rest is not a mask either: it holds itself, a little.
    for (name, much) in RESTS {
        let Some(k) = m.expression(name) else {
            continue;
        };
        for (i, d) in &mut moves[k] {
            let i = *i as usize;
            let was = p[i];
            p[i] += *d * much;
            if let Some(e) = of_eye[i] {
                p[i] = rest_on(p[i], e, over[i]);
            }
            *d -= p[i] - was;
        }
    }
    // An eye at rest is not a stare: its upper lid covers the top of the iris. What it goes down for that, a blink has no longer to go.
    for (k, (name, _)) in m.expressions.iter().enumerate() {
        if !name.starts_with("eyeBlink") {
            continue;
        }
        let side = if name.ends_with("_L") { 1.0 } else { -1.0 };
        let centre = centres[usize::from(side < 0.0)];
        let by: HashMap<u32, Vec3> = moves[k].iter().copied().collect();
        let (mut high, mut goes, mut many) = (0.0, 0.0, 0.0f32);
        for i in rim(s, side, true, false) {
            if (p[i as usize].x - centre.x).abs() < 0.004 {
                high += p[i as usize].y - centre.y;
                goes -= by.get(&i).map_or(0.0, |d| d.y);
                many += 1.0;
            }
        }
        if many == 0.0 || goes <= 0.0 {
            continue;
        }
        let rests = LID.0 + LID.1 * (0.5 - 0.5 * g.sex) - life.lids[0];
        let t = ((high / many - rests) / (goes / many)).clamp(0.0, 0.5);
        for (i, d) in &mut moves[k] {
            let i = *i as usize;
            let was = p[i];
            p[i] += *d * t;
            if let Some(e) = of_eye[i] {
                p[i] = rest_on(p[i], e, over[i]);
            }
            *d -= p[i] - was;
        }
    }
    nostrils(s, &neutral, &mut p);
    within_cheeks(s, &neutral, &mut p);
    let n = normals(&p, &s.quads);
    let posed = |weights: &[(&str, f32)]| {
        let mut q = p.clone();
        for (name, w) in weights {
            if let Some(k) = m.expression(name) {
                for (i, d) in &moves[k] {
                    q[*i as usize] += *d * *w;
                }
            }
        }
        q
    };
    let bent: Vec<Vec<(u32, Vec3, Vec3)>> = each(moves.len(), |k| {
        let mut q = p.clone();
        for (i, d) in &moves[k] {
            q[*i as usize] += *d;
        }
        let to = normals(&q, &s.quads);
        (0..p.len())
            .filter_map(|i| {
                let (d, t) = (q[i] - p[i], to[i] - n[i]);
                (d.length() > 6e-5 || t.length() > 0.04).then_some((i as u32, d, t))
            })
            .collect()
    });

    let mut balls = centres.map(eyes::ball);
    let of = |parts: &[Part], q: &[Vec3]| -> Vec<[Vec3; 3]> {
        triangles(
            &s.quads
                .iter()
                .filter(|x| parts.contains(&x.part))
                .copied()
                .collect::<Vec<_>>(),
        )
        .map(|t| t.map(|v| q[v[0]]))
        .collect()
    };
    let skin_only = Tree::new(of(&[Part::Face, Part::Scalp], &p));
    for b in &mut balls {
        b.look(&skin_only);
    }
    let mut whole = of(&[Part::Face, Part::Scalp, Part::Mouth], &p);
    whole.extend(balls.iter().flat_map(Ball::triangles));
    let whole = Tree::new(whole);
    let is_skin: Vec<bool> = {
        let mut k = vec![false; p.len()];
        for q in &s.quads {
            if matches!(q.part, Part::Face | Part::Scalp) {
                for a in q.at {
                    k[a as usize] = true;
                }
            }
        }
        k
    };
    let measured: Vec<Vec2> = each(p.len(), |i| {
        if is_skin[i] {
            Vec2::new(
                sky(&whole, p[i], n[i], 64, 0.06, i as f32 * 1.7).0,
                flesh(&skin_only, p[i], n[i], THICK) / THICK,
            )
        } else {
            Vec2::ZERO
        }
    });
    // (Behind a lid there is a ball, not air.)
    let (seen, depth): (Vec<f32>, Vec<f32>) = measured
        .iter()
        .enumerate()
        // (And it is white: what it takes from the edge of a lid of the light outside, it gives back a third of.)
        .map(|(i, v)| {
            let Some(e) = of_eye[i] else {
                return (v.x, v.y);
            };
            let d = p[i] - centres[e];
            let much = lisse(0.0205, 0.014, d.x.abs()) * lisse(0.0165, 0.010, d.y.abs());
            (v.x + 0.33 * much * (1.0 - v.x), v.y + (1.0 - v.y) * much)
        })
        .unzip();

    let mesh = |parts: &[Part]| -> (Mesh, Vec<u32>, HashMap<u32, Vec<u32>>) {
        let (mut out, mut who, mut ranks, mut copies) = (
            Mesh::default(),
            Vec::new(),
            HashMap::new(),
            HashMap::<u32, Vec<u32>>::new(),
        );
        for t in triangles(
            &s.quads
                .iter()
                .filter(|x| parts.contains(&x.part))
                .copied()
                .collect::<Vec<_>>(),
        ) {
            // (What a body covers is not drawn, but keeps its rank: hair knows the triangle it grows on by it.)
            let t = if finish.body
                && matches!(parts, [Part::Face | Part::Scalp])
                && !body::over(&p, t.map(|v| v[0] as u32), &line)
            {
                [t[0]; 3]
            } else {
                t
            };
            for [a, u] in t {
                let r = *ranks.entry((a, u)).or_insert_with(|| {
                    out.places.push(p[a]);
                    out.normals.push(n[a]);
                    out.uv.push(s.uv[u]);
                    who.push(a as u32);
                    copies
                        .entry(a as u32)
                        .or_default()
                        .push(who.len() as u32 - 1);
                    who.len() as u32 - 1
                });
                out.indices.push(r);
            }
        }
        out.shapes = bent
            .iter()
            .map(|b| {
                let mut v: Vec<(u32, Vec3, Vec3)> = b
                    .iter()
                    .flat_map(|(a, d, t)| {
                        copies
                            .get(a)
                            .into_iter()
                            .flatten()
                            .map(move |r| (*r, *d, *t))
                    })
                    .collect();
                v.sort_by_key(|x| x.0);
                Moved {
                    at: v.iter().map(|x| x.0).collect(),
                    places: v.iter().map(|x| x.1).collect(),
                    normals: v.iter().map(|x| x.2).collect(),
                }
            })
            .collect();
        (out, who, copies)
    };
    let body = Body {
        neutral: &neutral,
        places: &p,
        normals: &n,
        seen: &seen,
        flesh: &depth,
        stands: &relief::stands(&ring, &p, &n),
        raised: &raised,
    };
    let dyes = hair::dye(g.hair.brown, g.hair.red);
    let mut dice = Dice(g.seed ^ 0x1A5);
    let points = std::cell::RefCell::new(Vec::new());
    let skin = |part: Part, side: usize, dice: &mut Dice| -> SkinWithSupport {
        let (mut mesh, who, _) = mesh(&[part]);
        points.borrow_mut().push(who.clone());
        // Where it ends, over the body, it ends along a line: each corner past it comes back to it.
        if finish.body {
            let far: Vec<f32> = mesh.places.iter().map(|q| body::seam(*q, &line)).collect();
            let mut to: HashMap<u32, u32> = HashMap::new();
            for t in mesh
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .filter(|t| t[0] != t[1])
            {
                for a in t {
                    for b in t {
                        if far[*a as usize] < body::EDGE
                            && far[*b as usize] > body::EDGE
                            && to
                                .get(a)
                                .is_none_or(|c| far[*c as usize] < far[*b as usize])
                        {
                            to.insert(*a, *b);
                        }
                    }
                }
            }
            let was = (mesh.places.clone(), mesh.uv.clone());
            for (a, b) in to {
                let (a, b) = (a as usize, b as usize);
                let (mut low, mut high) = (0.0f32, 1.0f32);
                for _ in 0..12 {
                    let t = 0.5 * (low + high);
                    if body::seam(was.0[a].lerp(was.0[b], t), &line) < body::EDGE {
                        low = t;
                    } else {
                        high = t;
                    }
                }
                mesh.places[a] = was.0[a].lerp(was.0[b], high);
                mesh.uv[a] = was.1[a].lerp(was.1[b], high);
            }
        }
        mesh.follows = who
            .iter()
            .map(|a| neck::follows(neutral[*a as usize]))
            .collect();
        let quads: Vec<Quad> = s.quads.iter().filter(|q| q.part == part).copied().collect();
        let of: Vec<[[usize; 2]; 3]> = triangles(&quads).collect();
        let (corners, uv): (Vec<[u32; 3]>, Vec<[Vec2; 3]>) = of
            .iter()
            .map(|t| (t.map(|v| v[0] as u32), t.map(|v| s.uv[v[1]])))
            .unzip();
        let ground = Ground {
            part,
            triangles: &corners,
            uv: &uv,
            places: &p,
            normals: &n,
            neutral: &neutral,
            seen: &seen,
        };
        let mut strands = hair::grow(g, &ground, &m.eyes().map(|i| m.neutral[i]), part as u64);
        if finish.hair < 1.0 {
            let mut d = Dice(7); // (Brows and lashes are too few to be thinned.)
            let few = |s: &Strand| {
                part == Part::Face
                    && s.on != u32::MAX
                    && neutral[corners[s.on as usize][0] as usize].y > 0.018
                    && neutral[corners[s.on as usize][0] as usize].z > 0.06
            };
            strands.retain(|s| few(s) || d.one() < finish.hair);
            for s in &mut strands {
                if !few(s) {
                    s.wide *= finish.hair.powf(-0.5);
                }
            }
        }
        if part == Part::Face {
            let mut on: HashMap<u32, u32> = HashMap::new();
            for (k, t) in corners.iter().enumerate() {
                for a in t {
                    on.entry(*a).or_insert(k as u32);
                }
            }
            let dark = dyes * 0.22 + Vec3::new(0.004, 0.003, 0.002);
            for side in [1.0, -1.0] {
                for above in [true, false] {
                    let mut touches: Vec<Vec3> = rim(s, side, above, false)
                        .into_iter()
                        .map(|i| p[i as usize])
                        .collect();
                    smooth(&mut touches, 6);
                    // (They leave from the thickness of the lid, not from over it.)
                    let line: Vec<(Vec3, u32)> = rim(s, side, above, true)
                        .into_iter()
                        .filter_map(|i| {
                            let q = p[i as usize];
                            let low = read(&touches, q.x).unwrap_or(q.y);
                            Some((Vec3::new(q.x, q.y + (low - q.y) * 0.85, q.z), *on.get(&i)?))
                        })
                        .collect();
                    strands.extend(eyes::lashes(
                        &line,
                        above,
                        side,
                        dark.min(Vec3::splat(if g.sex < 0.0 { 0.014 } else { 0.05 })),
                        if g.sex < 0.0 { 1.28 } else { 0.92 },
                        &life,
                        dice,
                    ));
                }
            }
        }
        // (In any order: a part of them, taken from the start, is a part of them everywhere.)
        for i in (1..strands.len()).rev() {
            let j = (dice.one() * (i + 1) as f32) as usize;
            strands.swap(i, j.min(i));
        }
        (
            (mesh, paint(g, part, &quads, &s.uv, &body, side), strands),
            corners,
        )
    };
    let ((face, original_face), (head, original_head)) = (
        skin(Part::Face, finish.side, &mut dice),
        skin(Part::Scalp, finish.side / 2, &mut dice),
    );
    let mut skins = [face, head];
    // Long hair: that of the brow and that of the back fall together.
    let over = [Part::Face, Part::Scalp].map(|part| {
        let quads: Vec<Quad> = s.quads.iter().filter(|q| q.part == part).copied().collect();
        triangles(&quads)
            .map(|t| (t.map(|v| v[0] as u32), t.map(|v| s.uv[v[1]])))
            .unzip::<_, _, Vec<[u32; 3]>, Vec<[Vec2; 3]>>()
    });
    let grounds = [(Part::Face, &over[0]), (Part::Scalp, &over[1])].map(|(part, of)| Ground {
        part,
        triangles: &of.0,
        uv: &of.1,
        places: &p,
        normals: &n,
        neutral: &neutral,
        seen: &seen,
    });
    let has = g.hair.winds();
    let (locks, sidecar) = if capture == CaptureRoots::None {
        let mut long = if has {
            locks::grow(g, &grounds, &is_skin)
        } else {
            [Vec::new(), Vec::new()]
        };
        finish_long(&mut long, finish.hair, |l| l);
        (long, None)
    } else {
        let mut long = if has {
            locks::grow_anchored(g, &grounds, &is_skin)
        } else {
            [Vec::new(), Vec::new()]
        };
        finish_long(&mut long, finish.hair, |l| &mut l.long);
        let admission =
            (capture == CaptureRoots::Admission).then(|| long.each_mut().map(locks::admit_long));
        let roots = long
            .each_ref()
            .map(|l| l.iter().map(|l| l.anchor).collect());
        let long = long.map(|l| l.into_iter().map(locks::AnchoredLong::into_long).collect());
        (long, Some(RootSidecarV2 { roots, admission }))
    };

    // The mouth: what each point of it sees of the outside when it is open.
    let (mut inner, who, _) = mesh(&[Part::Mouth, Part::Gums, Part::Teeth]);
    let kinds = {
        let mut k = vec![Matter::Lining; p.len()];
        for q in &s.quads {
            for c in 0..4 {
                let w = mouth::matter(q.part, s.uv[q.uv[c] as usize]);
                let a = q.at[c] as usize;
                if (w as u8) > (k[a] as u8) {
                    k[a] = w;
                }
            }
        }
        k
    };
    let in_mouth = {
        let mut k = vec![false; p.len()];
        for q in &s.quads {
            if matches!(q.part, Part::Mouth | Part::Gums | Part::Teeth) {
                for a in q.at {
                    k[a as usize] = true;
                }
            }
        }
        k
    };
    // (Wide open, and in a smile: what either shows is what it can show.)
    let mut shows = vec![0.05f32; p.len()];
    for pose in [
        &[
            ("jawOpen", 0.42),
            ("mouthLowerDown_L", 0.35),
            ("mouthLowerDown_R", 0.35),
            ("mouthUpperUp_L", 0.35),
            ("mouthUpperUp_R", 0.35),
        ][..],
        &[
            ("mouthSmile_L", 0.9),
            ("mouthSmile_R", 0.9),
            ("mouthUpperUp_L", 0.45),
            ("mouthUpperUp_R", 0.45),
            ("mouthLowerDown_L", 0.45),
            ("mouthLowerDown_R", 0.45),
            ("jawOpen", 0.08),
        ][..],
    ] {
        let open = posed(pose);
        let (tree, turned) = (
            Tree::new(of(
                &[
                    Part::Face,
                    Part::Scalp,
                    Part::Mouth,
                    Part::Gums,
                    Part::Teeth,
                ],
                &open,
            )),
            normals(&open, &s.quads),
        );
        let now: Vec<f32> = each(p.len(), |i| {
            if in_mouth[i] {
                sky(&tree, open[i], turned[i], 96, 0.09, i as f32 * 1.3).0
            } else {
                0.0
            }
        });
        for (a, b) in shows.iter_mut().zip(now) {
            *a = a.max(b);
        }
    }
    // Each tooth: how high each of its points is, from the gum to its edge.
    let teeth = teeth(s, &p, m.neutral.len());
    // (Light goes through enamel and comes out all over the tooth: between two of them it is not as dark as what is there sees of the outside.)
    let mut of_tooth: HashMap<u32, (f32, f32)> = HashMap::new();
    for (i, (_, _, own)) in &teeth {
        let t = of_tooth.entry(own.to_bits()).or_default();
        t.0 = t.0.max(shows[*i]);
        t.1 = 1.0;
    }
    for (i, (_, _, own)) in &teeth {
        shows[*i] += (of_tooth[&own.to_bits()].0 * 0.8 - shows[*i]).max(0.0) * 0.6;
    }
    let near: Vec<f32> = {
        let t: Vec<Vec3> = mouth::TEETH
            .iter()
            .map(|(a, b, _)| (*a..=*b).map(|i| base[i as usize]).sum::<Vec3>() / (b - a + 1) as f32)
            .collect();
        each(p.len(), |i| {
            if kinds[i] == Matter::Gum {
                t.iter()
                    .map(|c| 1.0 - ((p[i] - *c).length() - 0.004) / 0.006)
                    .fold(0.0f32, f32::max)
                    .clamp(0.0, 1.0)
            } else {
                0.0
            }
        })
    };
    inner.colours = who
        .iter()
        .map(|a| {
            let i = *a as usize;
            let c = match (kinds[i], teeth.get(&i)) {
                (Matter::Tooth, Some((up, back, own))) => {
                    mouth::tooth(g, *up, *back, *own, neutral[i])
                }
                (k, _) => {
                    let c = mouth::soft(g, k, near[i], neutral[i]);
                    if k == Matter::Tongue {
                        c.lerp(
                            mouth::soft(g, Matter::Lining, 0.0, neutral[i]),
                            lisse(0.35, -0.35, n[i].y),
                        )
                    } else {
                        c
                    }
                }
            };
            [c.x, c.y, c.z, shows[i].clamp(0.0, 1.0)]
        })
        .collect();
    inner.kinds = who.iter().map(|a| kinds[*a as usize] as u8).collect();
    // In the corner of each eye, by the nose: a small pink mound, wet, that the lids close around. In the other corner, that goes further out than the ball, the wet skin that
    // goes from the ball to the lids: without it, an eye that looks in shows a hole there.
    for (e, side, mark, back, size, colour) in [
        (0usize, 1.0f32, 42, 0.0026, MOUND, [0.47, 0.215, 0.18]),
        (1, -1.0, 39, 0.0026, MOUND, [0.47, 0.215, 0.18]),
        // (And behind it, the same as by the temple: seen from the side, the ball is not all that is there.)
        (0, 1.0, 42, 0.0052, FILLS, [0.41, 0.25, 0.21]),
        (1, -1.0, 39, 0.0052, FILLS, [0.41, 0.25, 0.21]),
        (0, -1.0, 45, 0.0034, FILLS, [0.41, 0.29, 0.25]),
        (1, 1.0, 36, 0.0034, FILLS, [0.41, 0.29, 0.25]),
    ] {
        let c = centres[e];
        let corner = base[LANDMARKS[mark] as usize];
        let to = (c - corner) * Vec3::new(1.0, 1.0, 0.0);
        let at = corner + to.normalize_or(Vec3::X) * 0.0036 + Vec3::NEG_Z * back;
        append_eye_corner(&mut inner, at, side, size, colour, g.seed as u32 + e as u32);
    }
    // And behind the lids, all around, the skin that goes from where theirs ends to the ball: whatever the eye, and from wherever one looks, nothing opens between them.
    for (c, side) in centres.iter().zip([1.0f32, -1.0]) {
        let mut ends: HashMap<(u32, u32), (u32, u32, u32)> = HashMap::new();
        for q in s.quads.iter().filter(|q| q.part == Part::Face) {
            for k in 0..4 {
                let (a, b) = (q.at[k], q.at[(k + 1) % 4]);
                if a != b {
                    ends.entry((a.min(b), a.max(b))).or_insert((a, b, 0)).2 += 1;
                }
            }
        }
        let of_it = |i: u32| {
            let d = neutral[i as usize] - m.neutral[m.eyes()[usize::from(side < 0.0)]];
            d.x.hypot(d.y) < 0.022 && d.z > -0.012
        };
        let mut line: Vec<(u32, u32)> = ends
            .values()
            .filter(|(a, b, many)| *many == 1 && of_it(*a) && of_it(*b))
            .map(|(a, b, _)| (*a, *b))
            .collect();
        line.sort_unstable();
        let first = inner.places.len() as u32;
        let mut rank: HashMap<u32, u32> = HashMap::new();
        for i in line.iter().flat_map(|(a, b)| [*a, *b]) {
            let many = rank.len() as u32;
            if rank.contains_key(&i) {
                continue;
            }
            rank.insert(i, first + 3 * many);
            let b = p[i as usize];
            let out = ((b - *c) * Vec3::new(1.0, 1.0, 0.0)).normalize_or(Vec3::X);
            for (q, n) in [
                (b + out * 0.000_6 + Vec3::NEG_Z * 0.003, Vec3::Z),
                (b, Vec3::Z),
                (
                    *c + out * (eyes::BALL * 0.001 - 0.000_1) + Vec3::NEG_Z * 0.001,
                    (Vec3::Z + out).normalize(),
                ),
            ] {
                inner.places.push(q);
                inner.normals.push(n);
                inner.uv.push(Vec2::new(0.7, 0.2));
                inner.colours.push([0.41, 0.25, 0.21, 0.8]);
                inner.kinds.push(Matter::Lining as u8);
            }
        }
        for (a, b) in line {
            let (a, b) = (rank[&a], rank[&b]);
            for k in 0..2 {
                for t in [[a + k, b + k, a + k + 1], [b + k, b + k + 1, a + k + 1]] {
                    let [u, v, w] = t.map(|i| inner.places[i as usize]);
                    // (It faces the one who looks in.)
                    inner.indices.extend(if (v - u).cross(w - u).z >= 0.0 {
                        t
                    } else {
                        [t[0], t[2], t[1]]
                    });
                }
            }
        }
    }
    // (Where gum meets lining, or tongue, a triangle is of one of them.)
    inner.apart();
    let [left, right] = balls;
    // (Its joints are where this head and this neck are: off the neutral ones by as much as the skin around them.)
    let joints = std::array::from_fn(|k| {
        let near: Vec<Vec3> = (0..m.neutral.len())
            .filter(|i| {
                (m.neutral[*i].y - neck::JOINTS[k].y).abs() < 0.02 && m.neutral[*i].z < 0.05
            })
            .map(|i| base[i] - m.neutral[i])
            .collect();
        neck::JOINTS[k]
            + near.iter().sum::<Vec3>() / near.len().max(1) as f32 * Vec3::new(0.0, 1.0, 1.0)
    });
    // What it can become: the same person again on another body, and where that takes each point of it; for the head, that is told on its own points.
    let points = points.into_inner();
    let mut became: Vec<[Vec<Vec3>; 2]> = Vec::new();
    let mut dressed = bearer.map(|(posed, top)| {
        let skin: Vec<[u32; 3]> = triangles(
            &s.quads
                .iter()
                .filter(|x| matches!(x.part, Part::Face | Part::Scalp))
                .copied()
                .collect::<Vec<_>>(),
        )
        .map(|t| t.map(|v| v[0] as u32))
        .collect();
        let stand = Stand::new(posed, &p, &neutral, &skin, joints);
        let mut d = dress(
            g,
            wears,
            &stand,
            (&p, &skin),
            [finish.side.min(4096), (finish.side / 2).clamp(512, 2048)],
        );
        for (name, build) in body::ways(&g.build) {
            let more = build.weight.clamp(-1.4, 3.0) - g.build.weight.clamp(-1.4, 3.0);
            let g = Genes { build, ..g.clone() };
            let mut posed = body::Posed::with_room(&g, top, wears.room());
            let mut q: Vec<Vec3> = unborne
                .iter()
                .zip(&full)
                .map(|(q, d)| *q + *d * more)
                .collect();
            let bare = q.clone();
            posed.bears(&neutral, &mut q, settled);
            filled(&bare, &mut q);
            posed.line.over(last.iter().map(|i| q[*i as usize]));
            // (A skin that is brought onto one neck, then onto another, does not go smoothly from the one to the other under a chin: flesh does.)
            let by: Vec<Vec3> = q.iter().zip(&borne).map(|(a, b)| *a - *b).collect();
            let by = ring.smooth(&by, 60);
            let q: Vec<Vec3> = p.iter().zip(&by).map(|(a, b)| *a + *b).collect();
            let to = Stand::new(posed, &q, &neutral, &skin, joints);
            d.live.ways.push(stand.towards(&to, name, (&p, &skin, &by)));
            became.push(std::array::from_fn(|k| {
                points[k].iter().map(|i| by[*i as usize]).collect()
            }));
        }
        d
    });
    // What is under the skin of the neck shows through it, and its end goes under the body.
    if let Some(d) = &dressed {
        let on: Vec<Vec3> = d.live.places.iter().map(|q| Vec3::from(*q)).collect();
        let bones = Bones::of(g, &on);
        for (m, _, _) in &mut skins {
            bones.under(&mut m.places, &mut m.normals);
        }
        // The two skins are one: where the head's ends, it is on the body's, and looks where that one looks.
        let near: Vec<[u32; 3]> = d
            .skin
            .0
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| [t[0], t[1], t[2]])
            .filter(|t| {
                t.iter().all(|i| {
                    let q = d.skin.0.places[*i as usize];
                    q.y > -0.26 && q.x.abs() < 0.17
                })
            })
            .collect();
        // (Where the body ends, at the top of its neck: on who leans that is no higher than where the head's skin ends, and that one has nothing to go under there.)
        let top: Vec<Vec3> = {
            let places = &d.skin.0.places;
            let one = crate::close::weld(places);
            let mut sides: HashMap<(u32, u32), u32> = HashMap::new();
            for t in &near {
                let t = t.map(|i| one[i as usize]);
                for k in 0..3 {
                    let (a, b) = (t[k], t[(k + 1) % 3]);
                    *sides.entry((a.min(b), a.max(b))).or_default() += 1;
                }
            }
            sides
                .into_iter()
                .filter(|(_, n)| *n == 1)
                .flat_map(|(e, _)| [e.0, e.1])
                .map(|i| places[i as usize])
                .filter(|q| body::seam(*q, &line) > 0.4)
                .collect()
        };
        for (m, _, _) in &mut skins {
            let joined = each(m.places.len(), |i| {
                let q = m.places[i];
                if q.y > -0.07 || q.y < -0.25 {
                    return None;
                }
                let (on_it, n) = body::upon(&d.skin.0, &near, q)?;
                // (Told by where it will be: that is where the other skin was told.)
                let w = body::seam(on_it, &line);
                let (on, under) = (lisse(0.87, 0.79, w), 0.004 * lisse(0.76, 0.60, w));
                let end = top
                    .iter()
                    .map(|p| p.distance_squared(on_it))
                    .fold(f32::MAX, f32::min)
                    .sqrt();
                let under = under * lisse(0.003, 0.010, end);
                // (What is past that top comes down to it, and less and less further up: all of it brought there would lie on one line, drawn out and turned over.)
                let past = {
                    let off = q - on_it;
                    let beside = (off - n * off.dot(n)).length();
                    lisse(0.006, 0.028, beside)
                        * lisse(0.6, 0.85, beside / off.length().max(1e-6))
                        * lisse(0.008, 0.005, end)
                };
                let on = on * (1.0 - past);
                (on > 0.0 && q.distance(on_it) < 0.03).then(|| {
                    (
                        q.lerp(on_it, on) - n * under,
                        m.normals[i].lerp(n, on).normalize_or(n),
                    )
                })
            });
            for (i, j) in joined.into_iter().enumerate() {
                if let Some((q, n)) = j {
                    (m.places[i], m.normals[i]) = (q, n);
                }
            }
        }
    }
    // (And under what is worn close: it is over the two skins.)
    if let Some(d) = &dressed {
        let (far, all) = &d.close;
        let place = |i: u32| d.skin.0.places[i as usize];
        let near: Vec<[u32; 3]> = all
            .iter()
            .filter(|t| {
                t.iter().any(|i| far[*i as usize] > -0.004)
                    && t.iter()
                        .all(|i| place(*i).y > -0.30 && place(*i).x.abs() < 0.2)
            })
            .copied()
            .collect();
        for (m, _, _) in &mut skins {
            let under = each(m.places.len(), |i| {
                let q = m.places[i];
                if q.y > -0.07 || near.is_empty() {
                    return 0.0;
                }
                body::told(&d.skin.0, &near, q, far)
                    .filter(|(on, _)| on.distance(q) < 0.012)
                    .map_or(0.0, |(_, far)| lisse(-0.001, 0.005, far))
            });
            for (i, under) in under.into_iter().enumerate() {
                let n = m.normals[i];
                m.places[i] -= n * (0.0032 * under);
            }
        }
    }
    // What is worn lies on the skin, not in it: it fell on a body told by few points, and this one has all its bones. Each of its points that would be under goes back over.
    if let Some(d) = &mut dressed {
        use crate::frame::{Follows, HEAD, NECK, joint};
        let (chest, sole) = (joint("spine3"), |k: usize| Follows {
            who: [k as u8, 0, 0, 0],
            much: [1.0, 0.0, 0.0, 0.0],
        });
        let of = [sole(chest), sole(NECK), sole(HEAD)];
        let flesh: Vec<(Vec3, Vec3, Follows)> = skins
            .iter()
            .flat_map(|(m, _, _)| {
                m.places
                    .iter()
                    .zip(&m.normals)
                    .enumerate()
                    .map(|(i, (q, n))| {
                        let w = m.follows.get(i).copied().unwrap_or([0.0, 0.0, 1.0]);
                        (
                            *q,
                            *n,
                            Follows::between([(&of[0], w[0]), (&of[1], w[1]), (&of[2], w[2])]),
                        )
                    })
            })
            .chain(
                (0..d.skin.0.places.len())
                    .map(|i| (d.skin.0.places[i], d.skin.0.normals[i], d.skin.1[i])),
            )
            // (As high as a collar goes: at the back, up a nape that age bends; in front, under a chin that weight brings down on it.)
            .filter(|(q, _, _)| q.y < if q.z < -0.03 { -0.015 } else { -0.060 })
            .collect();
        // (By slices, two centimetres high: only what is as high can touch.)
        let slice = |y: f32| ((-y * 50.0) as usize).min(255);
        let mut at: Vec<Vec<u32>> = vec![Vec::new(); 258];
        for (k, (q, _, _)) in flesh.iter().enumerate() {
            at[slice(q.y) + 1].push(k as u32);
        }
        // (What is worn close was drawn over this very skin.)
        for w in d
            .worn
            .iter_mut()
            .filter(|w| w.maps.is_some() && !crate::close::NAMES.contains(&w.name))
        {
            let out = each(w.mesh.places.len(), |i| {
                let (q, own) = (w.mesh.places[i], w.follows[i]);
                let s = slice(q.y) + 1;
                let mut best = [(f32::MAX, 0usize); 4];
                for k in at[s - 1..=s + 1].iter().flatten() {
                    let e = flesh[*k as usize].0.distance_squared(q);
                    if e < best[3].0 {
                        best[3] = (e, *k as usize);
                        best.sort_by(|a, b| a.0.total_cmp(&b.0));
                    }
                }
                if best[3].0 > 0.036 * 0.036 {
                    return (Vec3::ZERO, 0.0, own);
                }
                let (mut sum, mut n) = (0.0, Vec3::ZERO);
                for (e, k) in best {
                    let much = 1.0 / (e + 1e-7);
                    let (_, o, _) = flesh[k];
                    sum += much;
                    n += o * much;
                }
                // (And what lies on it goes with it.)
                // (Around the neck; further down, only the skin near an opening is left, and there would be nothing to go with, a hand's breadth on.)
                let neck = lisse(-0.245, -0.205, q.y) * lisse(0.135, 0.100, q.x.abs());
                let with = 0.9 * neck * lisse(0.026, 0.010, best[0].0.sqrt());
                let follows = Follows::between(
                    std::iter::once((&own, 1.0 - with)).chain(
                        best.iter()
                            .map(|(e, k)| (&flesh[*k].2, with / (e + 1e-7) / sum)),
                    ),
                );
                let near = lisse(0.034, 0.024, best[0].0.sqrt());
                (n.normalize_or(Vec3::Y), neck * near, follows)
            });
            // (Cloth goes out as one: where one of its threads is pushed, those beside it go too, and the same way.)
            let one = crate::close::weld(&w.mesh.places);
            let beside = |v: &[(Vec3, f32)]| {
                let mut sum = vec![(Vec3::ZERO, 0.0f32, 0.0f32); v.len()];
                for t in w.mesh.indices.as_chunks::<3>().0.iter() {
                    let t = [t[0], t[1], t[2]].map(|i| one[i as usize] as usize);
                    for k in 0..3 {
                        for (a, b) in [(t[k], t[(k + 1) % 3]), (t[(k + 1) % 3], t[k])] {
                            sum[a] = (sum[a].0 + v[b].0, sum[a].1 + v[b].1, sum[a].2 + 1.0);
                        }
                    }
                }
                sum
            };
            let mut push: Vec<(Vec3, f32)> = out.iter().map(|o| (o.0, 0.0)).collect();
            for _ in 0..8 {
                let sum = beside(&push);
                for (i, p) in push.iter_mut().enumerate() {
                    p.0 = (p.0 + sum[one[i] as usize].0).normalize_or(p.0);
                }
            }
            // (Over all the skin that is before it, that way, not over the nearest of it: a cord of the neck stands out between two hollows.)
            let least: Vec<f32> = each(push.len(), |i| {
                let (q, (way, share)) = (w.mesh.places[i], (push[i].0, out[i].1));
                if share <= 0.0 {
                    return 0.0;
                }
                let s = slice(q.y) + 1;
                // (More at the back: one looks down into it there.)
                let over = 0.0036 + 0.0014 * lisse(0.0, -0.04, q.z);
                let mut most = 0.0f32;
                for k in at[s.saturating_sub(2)..=(s + 2).min(at.len() - 1)]
                    .iter()
                    .flatten()
                {
                    let d = flesh[*k as usize].0 - q;
                    let high = d.dot(way);
                    let aside = d.length_squared() - high * high;
                    if high < 0.028 && aside < 0.009 * 0.009 {
                        most = most.max(high + over);
                    }
                }
                most.min(0.028) * share
            });
            for (p, l) in push.iter_mut().zip(&least) {
                p.1 = *l;
            }
            for _ in 0..6 {
                let sum = beside(&push);
                for (i, p) in push.iter_mut().enumerate() {
                    let (_, much, n) = sum[one[i] as usize];
                    p.1 = ((p.1 + much) / (1.0 + n)).max(least[i]);
                }
            }
            // (What is turned in stays under the cloth it is of, where it was under it, whatever is before it: left to find its own way, it would come through.)
            let inside: Vec<bool> = w.under.iter().map(|u| *u > 0.0).collect();
            let shell: Vec<[usize; 3]> = w
                .mesh
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| t.map(|i| i as usize))
                .filter(|t| t.iter().all(|i| !inside[*i]) && t.iter().any(|i| push[*i].1 > 0.0))
                .collect();
            let was = &w.mesh.places;
            let became = |i: usize| was[i] + push[i].0 * push[i].1;
            let turned: Vec<Option<Vec3>> = each(was.len(), |i| {
                if !inside[i] {
                    return None;
                }
                let (_, on, t) = shell
                    .iter()
                    .filter(|t| was[t[0]].distance_squared(was[i]) < 0.04 * 0.04)
                    .map(|t| {
                        let on = crate::drape::nearest(was[i], t.map(|k| was[k]));
                        (on.distance_squared(was[i]), on, *t)
                    })
                    .min_by(|a, b| a.0.total_cmp(&b.0))?;
                let [a, b, c] = t.map(|k| was[k]);
                let n = (b - a).cross(c - a);
                let of = |p: Vec3, q: Vec3| (p - on).cross(q - on).dot(n) / n.length_squared();
                let [x, y, z] = t.map(became);
                let to = x * of(b, c) + y * of(c, a) + z * of(a, b);
                Some(to - (y - x).cross(z - x).normalize_or_zero() * w.under[i])
            });
            for (i, ((way, much), (_, _, f))) in push.into_iter().zip(out).enumerate() {
                w.mesh.places[i] = turned[i].unwrap_or(w.mesh.places[i] + way * much);
                w.follows[i] = f;
            }
        }
    }
    let person = Person {
        genes: g.clone(),
        names: m.expressions.iter().map(|e| e.0.clone()).collect(),
        skins,
        locks,
        mouth: inner,
        eyes: [(centres[0], left), (centres[1], right)],
        joints,
        body: dressed,
        became,
    };
    let evidence = inspect(
        &person,
        s,
        &points,
        crate::source_support::SourceInput {
            positions: &p,
            normals: &n,
            neutral: &neutral,
            morphs: &bent,
            corners: [&original_face, &original_head],
            line: &line,
        },
    );
    (MadePerson { person, sidecar }, evidence)
}

/// A caruncle has one vertex per physical pole, then its unchanged rings.
/// Joining a fan rather than a quadrilateral strip at a pole keeps the
/// original outward winding and material/UV on the nondegenerate faces.
fn append_eye_corner(
    inner: &mut Mesh,
    at: Vec3,
    side: f32,
    size: Vec3,
    colour: [f32; 3],
    seed: u32,
) {
    const RINGS: u32 = 9;
    const TURNS: u32 = 18;
    let first = inner.places.len() as u32;
    let mut add = |d: Vec3| {
        let spread = 1.0 + 0.9 * (d.x * side).max(0.0);
        inner.places.push(
            at + d
                * Vec3::new(size.x * spread, size.y, size.z)
                * (1.0 + 0.10 * crate::noise::cloud(d, 0.7, seed)),
        );
        inner.normals.push((d / size).normalize());
        inner.uv.push(Vec2::new(0.7 + 0.02 * d.x, 0.2 + 0.02 * d.y));
        inner.colours.push([colour[0], colour[1], colour[2], 0.8]);
        inner.kinds.push(Matter::Lining as u8);
    };
    add(Vec3::Y);
    for j in 1..RINGS {
        for i in 0..TURNS {
            let (a, b) = (
                i as f32 / TURNS as f32 * std::f32::consts::TAU,
                j as f32 / RINGS as f32 * std::f32::consts::PI,
            );
            add(Vec3::new(b.sin() * a.cos(), b.cos(), b.sin() * a.sin()));
        }
    }
    let south = first + 1 + (RINGS - 1) * TURNS;
    add(Vec3::NEG_Y);
    let at = |j: u32, i: u32| first + 1 + (j - 1) * TURNS + i % TURNS;
    for i in 0..TURNS {
        inner.indices.extend([first, at(1, i + 1), at(1, i)]);
    }
    for j in 1..RINGS - 1 {
        for i in 0..TURNS {
            let (a, b, c, d) = (at(j, i), at(j, i + 1), at(j + 1, i), at(j + 1, i + 1));
            inner.indices.extend([a, b, c, b, d, c]);
        }
    }
    for i in 0..TURNS {
        inner
            .indices
            .extend([at(RINGS - 1, i), at(RINGS - 1, i + 1), south]);
    }
}

/// The inside of each nostril is that of the model, as wide, as high and as turned as this nose has it: it is a pocket a few millimetres wide, that the shapes of a face were never told
/// to keep open, and on some noses its walls go through each other. And between the two there is a wall, however narrow a nose is.
fn nostrils(s: &Surface, neutral: &[Vec3], p: &mut [Vec3]) {
    let of_face: Vec<bool> = relief::on_picture(s).iter().map(Option::is_some).collect();
    // (Down to the middle of what is between it and the lips: the inside of those sees no more of the outside than a nostril's.)
    let low = {
        let m = Model::shipped();
        [33usize, 51]
            .map(|k| m.neutral[LANDMARKS[k] as usize].y)
            .iter()
            .sum::<f32>()
            / 2.0
    };
    let nose = |i: usize| {
        let q = neutral[i];
        // (They go up and back, behind the tip.)
        of_face[i] && q.z > 0.045 && q.y < 0.018 && q.y > low && q.x.abs() < 0.024
    };
    let faces: Vec<Quad> = s
        .quads
        .iter()
        .filter(|q| q.part == Part::Face && nose(q.at[0] as usize))
        .copied()
        .collect();
    let around = Tree::new(
        triangles(&faces)
            .map(|t| t.map(|v| neutral[v[0]]))
            .collect(),
    );
    let n = normals(neutral, &s.quads);
    // (How far in each point is: what it sees of the outside on the ordinary nose.)
    let inside: Vec<f32> = each(p.len(), |i| {
        if nose(i) {
            lisse(
                0.55,
                0.30,
                sky(&around, neutral[i], n[i], 64, 0.03, i as f32).0,
            )
        } else {
            0.0
        }
    });
    let (sum, many) = (0..p.len())
        .filter(|i| nose(*i) && neutral[*i].x.abs() < 1e-4)
        .fold((0.0, 0.0f32), |(a, n), i| (a + p[i].x, n + 1.0));
    let middle = sum / many.max(1.0);
    for side in [1.0f32, -1.0] {
        let who: Vec<usize> = (0..p.len())
            .filter(|i| inside[*i] > 0.0 && neutral[*i].x * side > 0.0)
            .collect();
        let sum: f32 = who.iter().map(|i| inside[*i]).sum();
        if sum < 8.0 {
            continue;
        }
        let mean = |v: &[Vec3]| who.iter().map(|i| v[*i] * inside[*i]).sum::<Vec3>() / sum;
        let (from, to) = (mean(neutral), mean(p));
        // (As large along each way as it is there, and never flat.)
        let size = |v: &[Vec3], c: Vec3| -> Vec3 {
            (who.iter()
                .map(|i| (v[*i] - c) * (v[*i] - c) * inside[*i])
                .sum::<Vec3>()
                / sum)
                .map(f32::sqrt)
        };
        let scale = (size(p, to) / size(neutral, from)).clamp(Vec3::splat(0.75), Vec3::splat(1.4));
        for i in who {
            let on = to + (neutral[i] - from) * scale;
            let off = p[i] - on;
            let kept = on + off * (0.0008 / off.length().max(0.0008));
            p[i] = p[i].lerp(kept, inside[i]);
        }
    }
    // (And under the skin of the nose, not through it: as deep as on the ordinary one, or as a wing is thick.)
    let shell: Vec<usize> = (0..p.len())
        .filter(|i| nose(*i) && inside[*i] < 0.02 && n[*i].z > -0.2)
        .collect();
    let within: Vec<usize> = (0..p.len()).filter(|i| inside[*i] > 0.3).collect();
    for _ in 0..4 {
        let now = normals(p, &s.quads);
        for i in &within {
            let (mut most, mut way) = (0.0f32, Vec3::ZERO);
            for o in &shell {
                let d = neutral[*o] - neutral[*i];
                let deep = d.dot(n[*o]);
                // (That it is right under.)
                if deep < 0.000_5 || deep < 0.8 * d.length() || deep > 0.012 {
                    continue;
                }
                let lacks = deep.min(0.001_5) - (p[*o] - p[*i]).dot(now[*o]);
                if lacks > most {
                    (most, way) = (lacks, now[*o]);
                }
            }
            p[*i] -= way * most.min(0.004);
        }
    }
    // (The nearer the middle a point was, the nearer it may be; and never on the other side.)
    for i in (0..p.len()).filter(|i| nose(*i)) {
        let was = neutral[i].x;
        let least = 0.35 * was.abs().min(0.0025);
        p[i].x = middle + was.signum() * ((p[i].x - middle) * was.signum()).max(least);
    }
}

/// The lining of a mouth is behind the skin of the cheeks, however deep the years have drawn a fold in it: as far as on the ordinary face, or two millimetres.
fn within_cheeks(s: &Surface, neutral: &[Vec3], p: &mut [Vec3]) {
    let (mut face, mut lining) = (vec![false; p.len()], vec![false; p.len()]);
    for q in &s.quads {
        for a in q.at {
            match q.part {
                Part::Face => face[a as usize] = true,
                Part::Mouth => lining[a as usize] = true,
                _ => {}
            }
        }
    }
    let (was, now) = (normals(neutral, &s.quads), normals(p, &s.quads));
    let near = |q: Vec3| q.z > 0.02 && q.y < 0.03 && q.y > -0.10;
    let skin: Vec<usize> = (0..p.len())
        .filter(|i| face[*i] && !lining[*i] && near(neutral[*i]))
        .collect();
    let to: Vec<Vec3> = each(p.len(), |i| {
        if !lining[i] || face[i] || !near(neutral[i]) {
            return p[i];
        }
        let mut worst = (0.0f32, Vec3::ZERO);
        for j in &skin {
            // (That is right over it, on the ordinary face.)
            let d = neutral[*j] - neutral[i];
            let deep = d.dot(was[*j]);
            if deep < 0.000_6 || deep < 0.85 * d.length() || deep > 0.016 {
                continue;
            }
            let lacks = deep.min(0.002) - (p[*j] - p[i]).dot(now[*j]);
            if lacks > worst.0 {
                worst = (lacks, now[*j]);
            }
        }
        p[i] - worst.1 * worst.0.min(0.008)
    });
    p.copy_from_slice(&to);
}

/// For each point of a tooth: how high it is (0 at the gum, 1 at its edge), how far back its tooth sits, and what its tooth drew.
fn teeth(s: &Surface, p: &[Vec3], points: usize) -> HashMap<usize, (f32, f32, f32)> {
    let mut of = vec![usize::MAX; points];
    for (k, (a, b, _)) in mouth::TEETH.iter().enumerate() {
        for i in *a..=*b {
            of[i as usize] = k;
        }
    }
    let mut on: HashMap<usize, usize> = HashMap::new();
    for q in s.quads.iter().filter(|q| q.part == Part::Teeth) {
        for a in q.at {
            let a = a as usize;
            if let Some((w, _)) = s.sums.row(a).next()
                && of[w as usize] != usize::MAX
            {
                on.insert(a, of[w as usize]);
            }
        }
    }
    let mut reach = vec![(f32::MAX, f32::MIN); mouth::TEETH.len()];
    for (a, k) in &on {
        let r = &mut reach[*k];
        *r = (r.0.min(p[*a].y), r.1.max(p[*a].y));
    }
    on.into_iter()
        .map(|(a, k)| {
            let (low, high) = reach[k];
            // (Half of a tooth is root, in the gum: what shows is the other half.)
            let t = (p[a].y - low) / (high - low).max(1e-6);
            let up = if k < 16 { 1.0 - t } else { t };
            (
                a,
                (
                    ((up - 0.42) / 0.58).clamp(0.0, 1.0),
                    mouth::TEETH[k].2,
                    crate::noise::draw(glam::IVec3::new(k as i32, 3, 1), 77),
                ),
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What keeps a nostril open looks for the points that see little of the outside: so do those that are between two lips, and one that was moved among others that were not makes a
    /// fold in a mouth.
    #[test]
    fn what_is_done_to_a_nose_leaves_the_lips_alone() {
        let s = surface(1, true);
        let neutral = neutral(s);
        let was: Vec<Vec3> = neutral
            .iter()
            .map(|q| *q * Vec3::new(1.0, 1.12, 0.98) + Vec3::Z * 0.001_5 * (q.x * 900.0).sin())
            .collect();
        let mut p = was.clone();
        nostrils(s, &neutral, &mut p);
        let on = relief::on_picture(s);
        let most = |who: &dyn Fn(Vec2) -> bool| {
            (0..p.len())
                .filter(|i| on[*i].is_some_and(who))
                .map(|i| p[i].distance(was[i]))
                .fold(0.0f32, f32::max)
        };
        let lips = most(&|q| zones::lips(q) > -2.0);
        assert!(lips == 0.0, "lips moved by {} mm", lips * 1e3);
        // (And a nostril is held to its shape.)
        let all = most(&|_| true);
        assert!(all > 0.000_5, "{} mm", all * 1e3);
    }
}

#[cfg(test)]
mod corner_topology_tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn actual_model_landmarks_make_two_nondegenerate_pole_fans_without_remaking_the_surface() {
        check_corners(0..2);
    }

    #[test]
    fn temporal_corners_preserve_their_original_surface_and_material() {
        check_corners(2..4);
    }

    fn check_corners(range: std::ops::Range<usize>) {
        let m = Model::shipped();
        for seed in [1u64, 5, 11, 23] {
            let g = Genes::drawn(seed, 1.0, 35.0, 0.3).settled(m, &[]).unwrap();
            let mut base = m.neutral.clone();
            for (k, x) in g.shape.iter().enumerate() {
                for (p, d) in base.iter_mut().zip(&m.modes[k]) {
                    *p += *d * *x;
                }
            }
            let cases = [
                (0usize, 1.0f32, 42, 0.0026, MOUND, [0.47, 0.215, 0.18]),
                (1, -1.0, 39, 0.0026, MOUND, [0.47, 0.215, 0.18]),
                (0, -1.0, 45, 0.0034, FILLS, [0.41, 0.29, 0.25]),
                (1, 1.0, 36, 0.0034, FILLS, [0.41, 0.29, 0.25]),
            ];
            for &(e, side, mark, back, size, colour) in &cases[range.clone()] {
                let centre = base[m.eyes()[e]] - Vec3::new(0.0, 0.0, 0.0021);
                let corner = base[LANDMARKS[mark] as usize];
                let to = (centre - corner) * Vec3::new(1.0, 1.0, 0.0);
                let at = corner + to.normalize_or(Vec3::X) * 0.0036 + Vec3::NEG_Z * back;
                let noise_seed = g.seed as u32 + e as u32;
                let mut fixed = Mesh::default();
                append_eye_corner(&mut fixed, at, side, size, colour, noise_seed);
                // Independent parameterized witness of the old source. The two
                // pole rings are singular in the parameterization; compare all
                // its real triangles, not numerically tiny artificial slots.
                let mut legacy = Mesh::default();
                const T: u32 = 18;
                const R: u32 = 9;
                for j in 0..=R {
                    for i in 0..T {
                        let a = i as f32 / T as f32 * std::f32::consts::TAU;
                        let b = j as f32 / R as f32 * std::f32::consts::PI;
                        let d = Vec3::new(b.sin() * a.cos(), b.cos(), b.sin() * a.sin());
                        let spread = 1.0 + 0.9 * (d.x * side).max(0.0);
                        legacy.places.push(
                            at + d
                                * Vec3::new(size.x * spread, size.y, size.z)
                                * (1.0 + 0.10 * crate::noise::cloud(d, 0.7, noise_seed)),
                        );
                        legacy.normals.push((d / size).normalize());
                        legacy
                            .uv
                            .push(Vec2::new(0.7 + 0.02 * d.x, 0.2 + 0.02 * d.y));
                    }
                }
                for j in 0..R {
                    for i in 0..T {
                        let a = j * T + i;
                        let b = j * T + (i + 1) % T;
                        if j > 0 {
                            legacy.indices.extend([a, b, a + T]);
                        }
                        if j < R - 1 {
                            legacy.indices.extend([b, b + T, a + T]);
                        }
                    }
                }
                assert_eq!(fixed.indices.len(), legacy.indices.len());
                assert_eq!(fixed.places.len(), 146);
                let mut largest_p = 0.0f32;
                let mut largest_n = 0.0f32;
                let mut largest_uv = 0.0f32;
                for (a, b) in fixed.indices.iter().zip(&legacy.indices) {
                    let (a, b) = (*a as usize, *b as usize);
                    largest_p = largest_p.max(fixed.places[a].distance(legacy.places[b]));
                    largest_n = largest_n.max(fixed.normals[a].distance(legacy.normals[b]));
                    largest_uv = largest_uv.max(fixed.uv[a].distance(legacy.uv[b]));
                    assert_eq!(fixed.kinds[a], Matter::Lining as u8);
                    assert_eq!(fixed.colours[a], [colour[0], colour[1], colour[2], 0.8]);
                }
                assert!(
                    largest_p <= 1e-8 && largest_n <= 2e-6 && largest_uv <= 1e-7,
                    "{seed} {side}: {largest_p} {largest_n} {largest_uv}"
                );
                let mut edges = BTreeMap::new();
                for t in fixed.indices.as_chunks::<3>().0 {
                    let [a, b, c] = t.map(|i| fixed.places[i as usize]);
                    assert!((b - a).cross(c - a).length_squared() > 0.0);
                    for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                        let (count, orientation) =
                            edges.entry((a.min(b), a.max(b))).or_insert((0, 0));
                        *count += 1;
                        *orientation += if a < b { 1 } else { -1 };
                    }
                }
                assert!(
                    edges
                        .values()
                        .all(|(count, orientation)| *count == 2 && *orientation == 0)
                );
                println!(
                    "seed {seed} side {side}: 288 triangles, max errors (m/normal/uv) {largest_p:e} {largest_n:e} {largest_uv:e}"
                );
            }
        }
    }
}
