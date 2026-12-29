//! Isolated solver-driven measured stair authoring witness. No production Game/renderer changes.
//! The This constraint engine selects layout and independent riser choices before any generation.
//! Output uses existing measured Interior compiler, not a bespoke renderer.
use serde_json::{Value, json};
#[cfg(test)]
use std::collections::BTreeSet;
use this_3d_places::dress::{Matter, Surface};
use this_3d_places::interior::{BoxMm, Compiled, Finish, Interior, Object};
use this_inert_generator::constraints;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: [i32; 2],
    pub z: [i32; 2],
}
impl Rect {
    fn good(self) -> bool {
        self.x[0] >= -64_000
            && self.x[1] <= 64_000
            && self.z[0] >= -64_000
            && self.z[1] <= 64_000
            && self.x[0] < self.x[1]
            && self.z[0] < self.z[1]
    }
    fn contains(self, r: Self) -> bool {
        self.x[0] <= r.x[0] && r.x[1] <= self.x[1] && self.z[0] <= r.z[0] && r.z[1] <= self.z[1]
    }
    fn overlaps(self, r: Self) -> bool {
        self.x[0] < r.x[1] && r.x[0] < self.x[1] && self.z[0] < r.z[1] && r.z[0] < self.z[1]
    }
    fn solid(self, y0: i32, y1: i32) -> Result<BoxMm, String> {
        BoxMm::new([self.x[0], y0, self.z[0]], [self.x[1], y1, self.z[1]])
    }
}
fn rect(x0: i32, x1: i32, z0: i32, z1: i32) -> Rect {
    Rect {
        x: [x0, x1],
        z: [z0, z1],
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    Stone,
    Wood,
    Steel,
}
#[derive(Clone, Copy)]
struct Limits {
    min_rise: i32,
    max_rise: i32,
    min_tread: i32,
    max_tread: i32,
    side: i32,
}
impl Style {
    fn limits(self) -> Limits {
        match self {
            Style::Stone => Limits {
                min_rise: 150,
                max_rise: 180,
                min_tread: 280,
                max_tread: 360,
                side: 140,
            },
            Style::Wood => Limits {
                min_rise: 140,
                max_rise: 180,
                min_tread: 260,
                max_tread: 350,
                side: 120,
            },
            Style::Steel => Limits {
                min_rise: 140,
                max_rise: 190,
                min_tread: 260,
                max_tread: 360,
                side: 100,
            },
        }
    }
    fn matter(self) -> Matter {
        match self {
            Style::Stone => Matter::plain([0.38, 0.34, 0.29], [0.44, 0.40, 0.33])
                .of(Surface::CutStone, 1.5)
                .from(1),
            Style::Wood => {
                Matter::plain([0.35, 0.19, 0.09], [0.42, 0.24, 0.12]).of(Surface::Wood, 0.6)
            }
            Style::Steel => Matter {
                metal: 0.82,
                roughness: 0.33,
                ..Matter::plain([0.21, 0.24, 0.27], [0.26, 0.28, 0.32])
            },
        }
    }
}

// Explicit authored options; horizontal coordinates are measured mm, not scaled after solving.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Layout {
    /// 0 straight, +1 turn right, -1 turn left in the canonical local chart.
    pub turn: i8,
    pub rotation: u8,
    pub origin: [i32; 2],
    pub width: i32,
    pub landing: i32,
    pub run1: i32,
    pub run2: i32,
}
impl Layout {
    fn good(self) -> bool {
        matches!(self.turn, -1..=1)
            && self.rotation < 4
            && self.origin.iter().all(|x| (-32_000..=32_000).contains(x))
            && [self.width, self.landing, self.run1]
                .iter()
                .all(|x| (100..=20_000).contains(x))
            && if self.turn == 0 {
                self.run2 == 0
            } else {
                (100..=20_000).contains(&self.run2)
            }
    }
    fn size(self) -> [i32; 2] {
        if self.turn == 0 {
            [self.width, 2 * self.landing + self.run1]
        } else {
            [
                self.width + self.run2 + self.landing,
                self.landing + self.run1 + self.width,
            ]
        }
    }
    fn point(self, mut x: i32, z: i32) -> [i32; 2] {
        let [w, d] = self.size();
        if self.turn < 0 {
            x = w - x;
        }
        let p = match self.rotation {
            0 => [x, z],
            1 => [z, w - x],
            2 => [w - x, d - z],
            _ => [d - z, x],
        };
        [p[0] + self.origin[0], p[1] + self.origin[1]]
    }
    fn transform(self, r: Rect) -> Rect {
        let a = self.point(r.x[0], r.z[0]);
        let b = self.point(r.x[1], r.z[1]);
        rect(
            a[0].min(b[0]),
            a[0].max(b[0]),
            a[1].min(b[1]),
            a[1].max(b[1]),
        )
    }
    fn local_regions(self) -> Vec<Rect> {
        let (w, l, a, b) = (self.width, self.landing, self.run1, self.run2);
        let mut r = vec![rect(0, w, 0, l), rect(0, w, l, l + a)];
        if self.turn == 0 {
            r.push(rect(0, w, l + a, l + a + l));
        } else {
            r.extend([
                rect(0, w, l + a, l + a + w),
                rect(w, w + b, l + a, l + a + w),
                rect(w + b, w + b + l, l + a, l + a + w),
            ]);
        }
        r
    }
    fn regions(self) -> Vec<Rect> {
        self.local_regions()
            .into_iter()
            .map(|r| self.transform(r))
            .collect()
    }
}
#[derive(Clone, Debug)]
pub struct Request {
    pub room: Rect,
    pub rise: i32,
    pub slab: i32,
    pub upper_headroom: i32,
    pub style: Style,
    pub options: Vec<Layout>,
    pub blocked: Vec<Rect>,
    pub seed: u32,
}
#[derive(Debug)]
pub struct Plan {
    pub layout: Layout,
    pub risers: [i32; 2],
    pub resolver: Value,
}
#[derive(Debug)]
pub enum DesignError {
    Invalid(String),
    Impossible(Value),
    Unknown(Value),
    BadWitness,
}
fn named_any(name: &str, values: Vec<String>) -> Value {
    if values.is_empty() {
        json!({"name":name,"all":["contradiction","!contradiction"]})
    } else {
        json!({"name":name,"any":values})
    }
}
fn allowed(name: &str, of: [&str; 2], rows: Vec<[String; 2]>) -> Value {
    if rows.is_empty() {
        named_any(name, vec![])
    } else {
        json!({"name":name,"of":of,"allowed":rows})
    }
}
fn id(i: usize) -> String {
    format!("l{i:03}")
}
fn choice(i: i32) -> String {
    format!("r{i:02}")
}
fn fit(req: &Request, l: Layout) -> bool {
    l.regions()
        .iter()
        .all(|r| r.good() && req.room.contains(*r))
}
fn blocked(req: &Request, l: Layout) -> bool {
    l.regions()
        .iter()
        .any(|r| req.blocked.iter().any(|o| r.overlaps(*o)))
}
fn clear(style: Style, l: Layout) -> bool {
    let side = style.limits().side;
    l.width - 2 * side >= 900 && l.landing >= l.width
}
fn tread(run: i32, n: i32, s: Style) -> bool {
    let l = s.limits();
    let k = n - 1;
    k > 0 && run / k >= l.min_tread && (run + k - 1) / k <= l.max_tread
}
fn rise(h: i32, n: i32, s: Style) -> bool {
    let l = s.limits();
    n >= 2 && h / n >= l.min_rise && (h + n - 1) / n <= l.max_rise
}
fn admit(req: &Request) -> Result<(), DesignError> {
    if !req.room.good()
        || !(300..=10_000).contains(&req.rise)
        || !(60..=500).contains(&req.slab)
        || !(200..=10_000).contains(&req.upper_headroom)
        || req.options.is_empty()
        || req.options.len() > 128
        || req.options.iter().any(|l| !l.good())
        || req.blocked.len() > 64
        || req
            .blocked
            .iter()
            .any(|r| !r.good() || !req.room.contains(*r))
    {
        return Err(DesignError::Invalid(
            "bounded measured stair inputs required".into(),
        ));
    }
    Ok(())
}
fn check(req: &Request, l: Layout, [a, b]: [i32; 2]) -> bool {
    req.options.contains(&l)
        && fit(req, l)
        && !blocked(req, l)
        && clear(req.style, l)
        && req.rise - req.slab >= 2100
        && req.upper_headroom >= 2100
        && (2..=32).contains(&a)
        && rise(req.rise, a + b, req.style)
        && tread(l.run1, a, req.style)
        && if l.turn == 0 {
            b == 0 && l.run2 == 0
        } else {
            (2..=32).contains(&b) && tread(l.run2, b, req.style)
        }
}
/// Native This solver performs the join of independent discrete choices. Geometry is not called here.
pub fn design(req: &Request) -> Result<Plan, DesignError> {
    admit(req)?;
    let names: Vec<_> = (0..req.options.len()).map(id).collect();
    let first: Vec<_> = (2..=32).map(choice).collect();
    let second: Vec<_> = std::iter::once(choice(0))
        .chain((2..=32).map(choice))
        .collect();
    let lit = |pred: &dyn Fn(Layout) -> bool| {
        req.options
            .iter()
            .enumerate()
            .filter(|(_, l)| pred(**l))
            .map(|(i, _)| format!("layout={}", id(i)))
            .collect::<Vec<_>>()
    };
    let mut t1 = Vec::new();
    let mut t2 = Vec::new();
    let mut rr = Vec::new();
    for (i, &l) in req.options.iter().enumerate() {
        for n in 2..=32 {
            if tread(l.run1, n, req.style) {
                t1.push([id(i), choice(n)]);
            }
        }
        if l.turn == 0 {
            t2.push([id(i), choice(0)]);
        } else {
            for n in 2..=32 {
                if tread(l.run2, n, req.style) {
                    t2.push([id(i), choice(n)]);
                }
            }
        }
    }
    for a in 2..=32 {
        for b in std::iter::once(0).chain(2..=32) {
            if rise(req.rise, a + b, req.style) {
                rr.push([choice(a), choice(b)]);
            }
        }
    }
    let mut rules = vec![
        named_any("footprint and landings fit", lit(&|l| fit(req, l))),
        named_any("structural exclusions", lit(&|l| !blocked(req, l))),
        named_any("clear width and landing", lit(&|l| clear(req.style, l))),
        allowed("first flight tread", ["layout", "first"], t1),
        allowed("second flight and topology", ["layout", "second"], t2),
        allowed("uniform whole flight rise", ["first", "second"], rr),
    ];
    if req.rise - req.slab < 2100 || req.upper_headroom < 2100 {
        rules.push(named_any("headroom", vec![]));
    }
    let problem = json!({"choices":[{"name":"layout","values":names},{"name":"first","values":first},{"name":"second","values":second}],"constraints":rules,"seed":req.seed});
    let result = constraints::run(&problem);
    let response = result
        .structured
        .ok_or_else(|| DesignError::Invalid(result.text))?;
    match response["status"].as_str() {
        Some("impossible") => return Err(DesignError::Impossible(response)),
        Some("solved") => {}
        _ => return Err(DesignError::Unknown(response)),
    }
    let picks = &response["solutions"][0]["choices"];
    let parse = |k: &str, prefix: &str| {
        picks[k]
            .as_str()
            .and_then(|v| v.strip_prefix(prefix))
            .and_then(|n| n.parse::<i32>().ok())
            .ok_or(DesignError::BadWitness)
    };
    let (i, a, b) = (
        parse("layout", "l")?,
        parse("first", "r")?,
        parse("second", "r")?,
    );
    let &layout = req.options.get(i as usize).ok_or(DesignError::BadWitness)?;
    if !check(req, layout, [a, b]) {
        return Err(DesignError::BadWitness);
    }
    Ok(Plan {
        layout,
        risers: [a, b],
        resolver: response,
    })
}

#[derive(Debug)]
pub struct Structure {
    pub compiled: Compiled,
    pub support: Vec<[i32; 3]>,
    pub holes: Vec<Rect>,
}
fn center(r: Rect, y: i32) -> [i32; 3] {
    [
        r.x[0] + (r.x[1] - r.x[0]) / 2,
        y,
        r.z[0] + (r.z[1] - r.z[0]) / 2,
    ]
}
/// Actual emitted integer tread columns, slab partition and landing. Same n-riser/
/// n−1 tread convention as measured #447. No ramp, teleport or bounding-box-only stairs.
pub fn build(req: &Request, plan: &Plan, id: &str) -> Result<Structure, String> {
    if id.is_empty() || id.len() > 80 || !check(req, plan.layout, plan.risers) {
        return Err("invalid or stale stair witness".into());
    }
    let l = plan.layout;
    let [n1, n2] = plan.risers;
    let h = req.rise;
    let n = n1 + n2;
    let levels = |k: i32| ((h as i64 * k as i64) / n as i64) as i32;
    let material = Finish::Plain(req.style.matter());
    let mut objects = vec![
        Object::solid(
            format!("{id}/lower"),
            req.room.solid(-req.slab, 0)?,
            material,
        ),
        Object::solid(
            format!("{id}/ceiling"),
            req.room
                .solid(h + req.upper_headroom, h + req.upper_headroom + req.slab)?,
            material,
        ),
    ];
    let r = l.regions();
    let holes = r[1..r.len() - 1].to_vec();
    let mut support = vec![center(r[0], 0)];
    let step_bound = |run: i32, k: i32, count: i32| ((run as i64 * k as i64) / count as i64) as i32;
    for k in 1..n1 {
        let a = l.landing + step_bound(l.run1, k - 1, n1 - 1);
        let b = l.landing + step_bound(l.run1, k, n1 - 1);
        let r = l.transform(rect(0, l.width, a, b));
        let y = levels(k);
        objects.push(Object::solid(
            format!("{id}/flight-a/tread-{k:02}"),
            r.solid(0, y)?,
            material,
        ));
        support.push(center(r, y));
    }
    if l.turn != 0 {
        let mid = r[2];
        let y = levels(n1);
        objects.push(Object::solid(
            format!("{id}/turn/landing"),
            mid.solid(0, y)?,
            material,
        ));
        support.push(center(mid, y));
        let z = l.landing + l.run1;
        for k in 1..n2 {
            let a = l.width + step_bound(l.run2, k - 1, n2 - 1);
            let b = l.width + step_bound(l.run2, k, n2 - 1);
            let r = l.transform(rect(a, b, z, z + l.width));
            let y = levels(n1 + k);
            objects.push(Object::solid(
                format!("{id}/flight-b/tread-{k:02}"),
                r.solid(0, y)?,
                material,
            ));
            support.push(center(r, y));
        }
    }
    support.push(center(*r.last().unwrap(), h));
    // One upper-slab partition with union of the exact route holes; every cell accounted.
    let mut xs = req.room.x.to_vec();
    let mut zs = req.room.z.to_vec();
    for r in &holes {
        xs.extend(r.x);
        zs.extend(r.z);
    }
    xs.sort_unstable();
    xs.dedup();
    zs.sort_unstable();
    zs.dedup();
    for x in xs.windows(2) {
        for z in zs.windows(2) {
            let r = rect(x[0], x[1], z[0], z[1]);
            if holes.iter().any(|o| o.contains(r)) {
                continue;
            }
            objects.push(Object::solid(
                format!("{id}/upper/{}/{}/{}/{}", x[0], x[1], z[0], z[1]),
                r.solid(h - req.slab, h)?,
                material,
            ));
        }
    }
    let compiled = Interior {
        objects,
        ..Default::default()
    }
    .compile()?;
    Ok(Structure {
        compiled,
        support,
        holes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn layout(turn: i8, rot: u8, origin: [i32; 2], width: i32) -> Layout {
        Layout {
            turn,
            rotation: rot,
            origin,
            width,
            landing: width,
            run1: if turn == 0 { 5000 } else { 2400 },
            run2: if turn == 0 { 0 } else { 2400 },
        }
    }
    fn request(room: Rect, style: Style) -> Request {
        let mut options = Vec::new();
        for turn in [0, -1, 1] {
            for rotation in 0..4 {
                for origin in [[0, 0], [200, 0]] {
                    options.push(layout(turn, rotation, origin, 1200));
                }
            }
        }
        Request {
            room,
            rise: 2800,
            slab: 200,
            upper_headroom: 2700,
            style,
            options,
            blocked: vec![],
            seed: 17,
        }
    }
    fn actual(r: &Request, p: &Plan, expect_turn: bool) {
        assert_eq!(p.layout.turn != 0, expect_turn);
        let s = build(r, p, "parcel-17/stair-0").unwrap();
        assert_eq!(s.support.first().unwrap()[1], 0);
        assert_eq!(s.support.last().unwrap()[1], r.rise);
        let n = p.risers.iter().sum::<i32>();
        assert_eq!(s.support.len(), n as usize + 1);
        let l = r.style.limits();
        assert!(
            s.support
                .windows(2)
                .all(|a| (l.min_rise..=l.max_rise).contains(&(a[1][1] - a[0][1])))
        );
        // Independent box volume identity, not just triangle count. Slab plus holes is full floor.
        let volume = |b: BoxMm| b.dimensions().into_iter().map(i64::from).product::<i64>();
        let slab: i64 = s
            .compiled
            .envelopes
            .iter()
            .filter(|(id, _)| id.contains("/upper/"))
            .map(|(_, b)| volume(*b))
            .sum();
        let hole: i64 = s
            .holes
            .iter()
            .map(|hole| volume(hole.solid(r.rise - r.slab, r.rise).unwrap()))
            .sum();
        let full = volume(r.room.solid(r.rise - r.slab, r.rise).unwrap());
        assert_eq!(slab + hole, full);
        let ids: BTreeSet<_> = s.compiled.ids.iter().collect();
        assert_eq!(ids.len(), s.compiled.ids.len());
        // Actual native GLB generated through the common materials and label path.
        let glb = s.compiled.glb(64).unwrap();
        assert_eq!(&glb[..4], b"glTF");
        eprintln!(
            "layout {:?}, risers {:?}, {} measured parts, {} GLB bytes",
            p.layout,
            p.risers,
            s.compiled.ids.len(),
            glb.len()
        );
    }
    #[test]
    fn native_solver_chooses_straight_or_actual_orthogonal_turn_before_build() {
        for style in [Style::Stone, Style::Wood, Style::Steel] {
            let a = request(rect(0, 1400, 0, 7600), style);
            let p = design(&a).unwrap();
            actual(&a, &p, false);
            let b = request(rect(0, 5200, 0, 5200), style);
            let p = design(&b).unwrap();
            actual(&b, &p, true);
        }
    }
    #[test]
    fn impossible_space_and_headroom_refused_without_geometry() {
        let a = request(rect(0, 2400, 0, 2400), Style::Stone);
        assert!(matches!(design(&a), Err(DesignError::Impossible(_))));
        let mut b = request(rect(0, 5200, 0, 5200), Style::Wood);
        b.upper_headroom = 1900;
        assert!(matches!(design(&b), Err(DesignError::Impossible(_))));
    }
    #[test]
    fn obstruction_excludes_candidate_and_solver_selects_alternative() {
        let mut a = request(rect(0, 5200, 0, 5200), Style::Stone);
        a.blocked.push(rect(0, 100, 0, 100));
        let p = design(&a).unwrap();
        assert!(!blocked(&a, p.layout));
        assert!(p.layout.turn != 0);
        actual(&a, &p, true);
    }
}

// Optional source-authored rail witness for resolver_stair_assembly_exact.rs.
// Append to standalone adapter crate. Uses existing This-3D lathe and soft_box meshes;
// exact rendered vertices/indices are also returned for fixed surface collision, not hidden boxes.
// Structural Compiled unchanged, guards have a distinct surface contract. No Game activation.
use glam::{Quat, Vec3};
use this_3d_places::dress::{Dressing, Part, Seen, Spot, Stand};
use this_3d_places::glb::{self, View};
use this_3d_places::shapes::{Form, Mesh, lathe, soft_box};

#[derive(Debug)]
pub struct GuardSurface {
    pub id: String,
    pub vertices: Vec<[f32; 3]>,
    pub triangles: Vec<[u32; 3]>,
    /// Solved side band, kept outside the 900mm minimum corridor.
    pub band: Rect,
}
pub struct Decorated {
    pub structure: Structure,
    pub dressing: Dressing,
    pub ids: Vec<String>,
    pub guards: Vec<GuardSurface>,
}
impl Decorated {
    pub fn glb(&self, side: usize) -> Result<Vec<u8>, String> {
        glb::write_labeled(&self.dressing, View::Inside, side, &self.ids)
    }
}
fn v3(p: [i32; 3]) -> Vec3 {
    Vec3::from_array(p.map(|x| x as f32 * 0.001))
}
fn append_guard(
    d: &mut Decorated,
    id: String,
    f: Form,
    at: Vec3,
    matter: Matter,
    band: Rect,
) -> Result<(), String> {
    let mut m = Mesh::default();
    for (&p, &n) in f.p.iter().zip(&f.n) {
        m.vertex(p, n, Vec3::ONE, 0.);
    }
    // The existing lathe emits redundant pole triangles; exclude geometrically degenerate
    // faces from BOTH visual and collider, never from only the collision.
    let mut tri = Vec::new();
    for t in f.f {
        let [a, b, c] = t.map(|i| m.place(i));
        if (b - a).cross(c - a).length_squared() > 1e-14 {
            m.indices.extend(t);
            tri.push(t);
        }
    }
    let vertices: Vec<_> = (0..m.count())
        .map(|i| (m.place(i) + at).to_array())
        .collect();
    if vertices.iter().any(|v| {
        !v.iter().all(|n| n.is_finite())
            || v[0] * 1000. < band.x[0] as f32 - 0.1
            || v[0] * 1000. > band.x[1] as f32 + 0.1
            || v[2] * 1000. < band.z[0] as f32 - 0.1
            || v[2] * 1000. > band.z[1] as f32 + 0.1
    }) {
        return Err("guard mesh intrudes outside solved side band".into());
    }
    if tri.is_empty() {
        return Err("empty guard mesh".into());
    }
    let part = d.dressing.parts.len();
    d.dressing.parts.push(Part { mesh: m, matter });
    d.dressing.stands.push(Stand {
        part,
        spots: vec![Spot {
            p: at,
            turn: 0.,
            scale: Vec3::ONE,
            tone: 0.5,
        }],
        shadow: true,
        range: [0., 400.],
        seen: Seen::Always,
    });
    d.ids.push(id.clone());
    d.guards.push(GuardSurface {
        id,
        vertices,
        triangles: tri,
        band,
    });
    Ok(())
}
fn baluster(style: Style, height: f32) -> Form {
    // One authentic turned profile per material style; profile dimensions in metres.
    let r = match style {
        Style::Stone => 0.055,
        Style::Wood => 0.045,
        Style::Steel => 0.025,
    };
    let p: &[[f32; 2]] = match style {
        Style::Stone => &[
            [0., 0.],
            [1., 0.],
            [1., 0.07],
            [0.68, 0.12],
            [0.50, 0.23],
            [0.94, 0.45],
            [0.69, 0.58],
            [0.51, 0.72],
            [0.8, 0.87],
            [1., 0.94],
            [1., 1.],
            [0., 1.],
        ],
        Style::Wood => &[
            [0., 0.],
            [1., 0.],
            [1., 0.09],
            [0.58, 0.13],
            [0.59, 0.32],
            [0.87, 0.43],
            [0.49, 0.51],
            [0.55, 0.68],
            [0.9, 0.85],
            [0.62, 0.9],
            [1., 1.],
            [0., 1.],
        ],
        Style::Steel => &[
            [0., 0.],
            [1., 0.],
            [1., 0.08],
            [0.75, 0.12],
            [0.75, 0.88],
            [1., 0.94],
            [1., 1.],
            [0., 1.],
        ],
    };
    let p: Vec<_> = p.iter().map(|x| [x[0] * r, x[1] * height]).collect();
    lathe(&p, 32)
}
#[derive(Clone, Copy)]
struct RailPath {
    // canonical local run start/end in x/z (direction +Z or +X); y support is per tread.
    xz0: [i32; 2],
    xz1: [i32; 2],
    steps: i32,
    k0: i32,
    band: Rect,
    flat_y: Option<i32>,
}
fn rail(
    d: &mut Decorated,
    req: &Request,
    p: &Plan,
    id: &str,
    path: RailPath,
) -> Result<(), String> {
    let n = p.risers.iter().sum::<i32>();
    let y_at = |k: i32| ((req.rise as i64 * k as i64) / n as i64) as i32;
    let length = if path.xz0[0] == path.xz1[0] {
        path.xz1[1] - path.xz0[1]
    } else {
        path.xz1[0] - path.xz0[0]
    };
    if length <= 0 || path.steps < 1 {
        return Err("invalid rail path".into());
    }
    let point = |u: i32, y: i32| {
        let x = path.xz0[0] + if path.xz0[0] == path.xz1[0] { 0 } else { u };
        let z = path.xz0[1] + if path.xz0[1] == path.xz1[1] { 0 } else { u };
        let q = p.layout.point(x, z);
        v3([q[0], y, q[1]])
    };
    let y0 = path.flat_y.unwrap_or_else(|| y_at(path.k0 + 1)) + 900;
    let y1 = path.flat_y.unwrap_or_else(|| y_at(path.k0 + path.steps)) + 900;
    let rail_y = |u: i32| y0 + ((y1 - y0) as i64 * u as i64 / length as i64) as i32;
    let edge = 50; // keep the rounded bar and post footprints inside run band at ends.
    if length < 2 * edge {
        return Err("rail segment too short for geometry".into());
    }
    let a = point(edge, rail_y(edge));
    let b = point(length - edge, rail_y(length - edge));
    let delta = b - a;
    let q = Quat::from_rotation_arc(Vec3::Y, delta.normalize());
    let f = soft_box(0.08, delta.length(), 0.06, 0.02).rotated(q);
    let band = p.layout.transform(path.band);
    append_guard(
        d,
        format!("{id}/handrail"),
        f,
        (a + b) * 0.5,
        req.style.matter(),
        band,
    )?;
    let cut = |i: i32| ((length as i64 * i as i64) / path.steps as i64) as i32;
    for k in 0..path.steps {
        let (lo, hi) = (cut(k), cut(k + 1));
        let y = path.flat_y.unwrap_or_else(|| y_at(path.k0 + k + 1));
        // At least three posts per full tread; maximum spacing remains explicit in this design.
        // On a flat landing subdivide by the same measured path.
        let count = ((hi - lo) + 119) / 120;
        for i in 0..count {
            let u = lo + ((hi - lo) as i64 * (2 * i + 1) as i64 / (2 * count) as i64) as i32;
            // Do not truncate a solid baluster into the neighboring region. Distance to the
            // flight end may be <55mm for a narrow end cell; leave that one to the adjacent rail.
            if u < 55 || length - u < 55 {
                continue;
            }
            let ht = (rail_y(u) - y) as f32 * 0.001;
            if !(0.70..=1.10).contains(&ht) {
                return Err("baluster height outside declared design range".into());
            }
            let f = baluster(req.style, ht);
            append_guard(
                d,
                format!("{id}/post-{k:02}-{i:02}"),
                f,
                point(u, y),
                req.style.matter(),
                band,
            )?;
        }
    }
    Ok(())
}
/// Produce curved/turned rail geometry from solved route regions. Guard collision is an exact
/// fixed triangle surface recipe, not yet admitted by Game's old AABB runtime. Upper floor
/// aperture-perimeter guarding outside the flight itself is separately unqualified.
pub fn decorate(req: &Request, p: &Plan, id: &str) -> Result<Decorated, String> {
    let structure = build(req, p, id)?;
    let mut d = Decorated {
        dressing: structure.compiled.dressing.clone(),
        ids: structure.compiled.ids.clone(),
        structure,
        guards: vec![],
    };
    let l = p.layout;
    let [n1, n2] = p.risers;
    let side = req.style.limits().side;
    let w = l.width;
    let z0 = l.landing;
    let z1 = z0 + l.run1;
    for (name, x, bandx) in [
        ("west", side / 2, [0, side]),
        ("east", w - side / 2, [w - side, w]),
    ] {
        rail(
            &mut d,
            req,
            p,
            &format!("{id}/rail-a/{name}"),
            RailPath {
                xz0: [x, z0],
                xz1: [x, z1],
                steps: n1 - 1,
                k0: 0,
                band: rect(bandx[0], bandx[1], z0, z1),
                flat_y: None,
            },
        )?;
    }
    if l.turn != 0 {
        let y = ((req.rise as i64 * n1 as i64) / (n1 + n2) as i64) as i32;
        // The middle landing has open approaches on -Z and +X. Guard only remaining edges.
        for (name, path) in [
            (
                "outer-x",
                RailPath {
                    xz0: [side / 2, z1],
                    xz1: [side / 2, z1 + w],
                    steps: (w + 299) / 300,
                    k0: 0,
                    band: rect(0, side, z1, z1 + w),
                    flat_y: Some(y),
                },
            ),
            (
                "outer-z",
                RailPath {
                    xz0: [0, z1 + w - side / 2],
                    xz1: [w, z1 + w - side / 2],
                    steps: (w + 299) / 300,
                    k0: 0,
                    band: rect(0, w, z1 + w - side, z1 + w),
                    flat_y: Some(y),
                },
            ),
        ] {
            rail(&mut d, req, p, &format!("{id}/landing-rail/{name}"), path)?;
        }
        for (name, z, bandz) in [
            ("south", z1 + side / 2, [z1, z1 + side]),
            ("north", z1 + w - side / 2, [z1 + w - side, z1 + w]),
        ] {
            rail(
                &mut d,
                req,
                p,
                &format!("{id}/rail-b/{name}"),
                RailPath {
                    xz0: [w, z],
                    xz1: [w + l.run2, z],
                    steps: n2 - 1,
                    k0: n1,
                    band: rect(w, w + l.run2, bandz[0], bandz[1]),
                    flat_y: None,
                },
            )?;
        }
    }
    Ok(d)
}

#[cfg(test)]
mod shaped_guard_witness {
    use super::*;
    #[test]
    fn actual_shared_shaped_balusters_and_rail_have_exact_collision_surface_receipts() {
        for style in [Style::Stone, Style::Wood, Style::Steel] {
            let l = Layout {
                turn: 1,
                rotation: 0,
                origin: [0, 0],
                width: 1200,
                landing: 1200,
                run1: 2400,
                run2: 2400,
            };
            let req = Request {
                room: rect(0, 5200, 0, 5200),
                rise: 2800,
                slab: 200,
                upper_headroom: 2700,
                style,
                options: vec![l],
                blocked: vec![],
                seed: 17,
            };
            let plan = design(&req).unwrap();
            let d = decorate(&req, &plan, "stair-17").unwrap();
            assert!(d.guards.len() > 30);
            assert_eq!(d.ids.len(), d.dressing.stands.len());
            assert_eq!(d.ids.len(), d.structure.compiled.ids.len() + d.guards.len());
            for (i, g) in d.guards.iter().enumerate() {
                let k = d.structure.compiled.ids.len() + i;
                assert_eq!(g.id, d.ids[k]);
                let s = &d.dressing.stands[k];
                let m = &d.dressing.parts[s.part].mesh;
                assert_eq!(
                    g.vertices,
                    (0..m.count())
                        .map(|i| (m.place(i) + s.spots[0].p).to_array())
                        .collect::<Vec<_>>()
                );
                assert_eq!(
                    g.triangles,
                    m.indices
                        .chunks_exact(3)
                        .map(|t| [t[0], t[1], t[2]])
                        .collect::<Vec<_>>()
                );
                assert!(m.triangles() > 12, "not a plain box");
            }
            let glb = d.glb(64).unwrap();
            assert_eq!(&glb[..4], b"glTF");
            eprintln!(
                "{style:?}: {} actual guard surface meshes / {} GLB bytes",
                d.guards.len(),
                glb.len()
            );
        }
    }
}

// Append actual native actor qualification to isolated solver+geometry witness.
// Uses standard public native_world::run, not a bespoke path/collision solver.
// No Game production change. This proves shared native host, not legacy Game Partie.
#[cfg(test)]
mod native_walk_witness {
    use super::*;
    const LIFT: f64 = 10.;
    fn metres(p: [i32; 3]) -> [f64; 3] {
        p.map(|v| f64::from(v) * 0.001)
    }
    fn aim(tick: u32, ticks: u32, walk: [f64; 2]) -> Value {
        json!({"actor":"actor","tick":tick,"ticks":ticks,"move":walk})
    }
    fn native_doc(
        d: &Decorated,
        start: [f64; 3],
        intents: Vec<Value>,
        ticks: u32,
        with_guards: bool,
    ) -> Value {
        let mut nodes = Vec::new();
        let mut bodies = Vec::new();
        let mut surfaces = Vec::new();
        for (i, (id, b)) in d.structure.compiled.envelopes.iter().enumerate() {
            assert_eq!(id, &d.structure.compiled.ids[i]);
            let id = format!("solid-{i:04}");
            let lo = b.min();
            let hi = b.max();
            let mut p: [f64; 3] = core::array::from_fn(|k| f64::from(lo[k] + hi[k]) * 0.0005);
            p[1] += LIFT;
            let t = metres(b.dimensions());
            nodes.push(json!({"id":id,"position":p,"primitive":{"kind":"box","width":t[0],"height":t[1],"depth":t[2]}}));
            bodies.push(json!({"id":id,"mode":"fixed","shape":{"kind":"box","halfExtents":t.map(|x|x*0.5)}}));
        }
        if with_guards {
            // WorldSurface is at most 64 admitted IDs. Group exact surfaces by authored rail bank
            // while preserving guard triangle ranges in the authoring receipt. No box proxies.
            let mut banks: std::collections::BTreeMap<&str, (Vec<f64>, Vec<usize>)> =
                std::collections::BTreeMap::new();
            for g in &d.guards {
                let key = g.id.rsplit_once('/').unwrap().0;
                let b = banks.entry(key).or_default();
                let base = b.0.len() / 3;
                b.0.extend(g.vertices.iter().flatten().map(|&x| f64::from(x)));
                b.1.extend(
                    g.triangles
                        .iter()
                        .flat_map(|t| t.map(|i| base + i as usize)),
                );
            }
            for (i, (_key, (vertices, triangles))) in banks.into_iter().enumerate() {
                let id = format!("guard-bank-{i:02}");
                let surface = format!("guard-surface-{i:02}");
                // This headless fixture's primitive is required only by the native conformance
                // node schema; collision uses the actual surface below. No visual result claimed.
                nodes.push(json!({"id":id,"position":[0.,LIFT,0.],"primitive":{"kind":"box","width":0.01,"height":0.01,"depth":0.01}}));
                bodies.push(
                    json!({"id":id,"mode":"fixed","shape":{"kind":"surface","surface":surface}}),
                );
                surfaces.push(
                    json!({"id":surface,"kind":"mesh","vertices":vertices,"triangles":triangles}),
                );
            }
        }
        let mut feet = start;
        feet[1] += LIFT + 0.05;
        nodes.push(
            json!({"id":"actor","position":feet,"primitive":{"kind":"sphere","radius":0.35}}),
        );
        json!({"format":"this-3d.native-conformance/1","ticks":ticks,"intents":intents,
          "world":{"format":"this.world/1","seed":17,"scene":{"version":"2","nodes":nodes},
           "simulation":{"gravity":[0,-22,0],"actors":[{"id":"actor","radius":0.35,"halfHeight":0.2,"speed":2.0}],"bodies":bodies,"surfaces":surfaces}}})
    }
    fn run(
        d: &Decorated,
        start: [f64; 3],
        commands: Vec<Value>,
        ticks: u32,
        guards: bool,
    ) -> Vec<Value> {
        let source = native_doc(d, start, commands, ticks, guards);
        let t = this_3d_native_world::run(&serde_json::to_vec(&source).unwrap()).unwrap();
        serde_json::to_value(t).unwrap()["frames"]
            .as_array()
            .unwrap()
            .clone()
    }
    fn at(frame: &Value) -> [f64; 3] {
        let p = &frame["events"][0]["position"];
        let mut v = core::array::from_fn(|k| p[k].as_f64().unwrap());
        v[1] -= LIFT;
        v
    }
    fn reached(f: &Value, p: [f64; 3]) -> bool {
        let q = at(f);
        (q[0] - p[0]).hypot(q[2] - p[2]) < 0.10
            && (q[1] - 0.57 - p[1]).abs() < 0.08
            && f["events"][0]["grounded"] == true
    }
    fn verify_clearance(d: &Decorated, frames: &[Value], start: [f64; 3], guards: bool) {
        let distance = |a: f64, b: f64, l: f64, u: f64| (l - b).max(a - u).max(0.);
        let mut prev = [start[0], start[1] + 0.62, start[2]];
        for f in frames {
            let q = at(f);
            assert!((q[0] - prev[0]).hypot(q[2] - prev[2]) < 0.05);
            assert!((q[1] - prev[1]).abs() < 0.28);
            assert!(f["events"][0].get("jump").is_none());
            for (id, b) in &d.structure.compiled.envelopes {
                let (lo, hi) = (metres(b.min()), metres(b.max()));
                let x = distance(q[0], q[0], lo[0], hi[0]);
                let y = distance(q[1] - 0.2, q[1] + 0.2, lo[1], hi[1]);
                let z = distance(q[2], q[2], lo[2], hi[2]);
                assert!(
                    x.hypot(y).hypot(z) >= 0.35 - 0.003,
                    "actor penetrates {id} at {q:?}"
                );
            }
            if guards {
                // Conservative independent full band clearance (all guard meshes certified
                // within these bands). Only check guard bands whose vertical extents overlap.
                for g in &d.guards {
                    let low = g
                        .vertices
                        .iter()
                        .map(|v| f64::from(v[1]))
                        .fold(f64::INFINITY, f64::min);
                    let high = g
                        .vertices
                        .iter()
                        .map(|v| f64::from(v[1]))
                        .fold(f64::NEG_INFINITY, f64::max);
                    if q[1] + 0.55 < low || q[1] - 0.55 > high {
                        continue;
                    }
                    let x = distance(
                        q[0],
                        q[0],
                        f64::from(g.band.x[0]) * 0.001,
                        f64::from(g.band.x[1]) * 0.001,
                    );
                    let z = distance(
                        q[2],
                        q[2],
                        f64::from(g.band.z[0]) * 0.001,
                        f64::from(g.band.z[1]) * 0.001,
                    );
                    assert!(
                        x.hypot(z) >= 0.35 - 0.003,
                        "actor enters reserved rail band {} at {q:?}",
                        g.id
                    );
                }
            }
            prev = q;
        }
    }
    #[test]
    fn actual_shared_native_walker_climbs_solver_selected_l_and_returns() {
        let l = Layout {
            turn: 1,
            rotation: 0,
            origin: [0, 0],
            width: 1200,
            landing: 1200,
            run1: 2400,
            run2: 2400,
        };
        let straight = Layout {
            turn: 0,
            rotation: 0,
            origin: [0, 0],
            width: 1200,
            landing: 1200,
            run1: 5000,
            run2: 0,
        };
        let req = Request {
            room: rect(0, 5200, 0, 5200),
            rise: 2800,
            slab: 200,
            upper_headroom: 2700,
            style: Style::Wood,
            options: vec![straight, l],
            blocked: vec![],
            seed: 17,
        };
        let plan = design(&req).unwrap();
        assert_eq!(plan.layout, l);
        let d = decorate(&req, &plan, "stair-17").unwrap();
        let start = metres(d.structure.support[0]);
        let mid = metres(d.structure.support[plan.risers[0] as usize]);
        let end = metres(*d.structure.support.last().unwrap());
        for guarded in [false, true] {
            let mut committed = Vec::new();
            let mut prefix = Vec::new();
            let mut goal = start;
            let mut tick = 30u32;
            for target in [mid, end, mid, start] {
                let dx = target[0] - goal[0];
                let dz = target[2] - goal[2];
                let len = dx.hypot(dz);
                let walk = [dx / len, dz / len];
                let mut trial = committed.clone();
                trial.push(aim(tick, 360, walk));
                let trace = run(&d, start, trial, tick + 360, guarded);
                assert_eq!(
                    &trace[..prefix.len()],
                    prefix.as_slice(),
                    "deterministic prefix changed"
                );
                let done=trace[tick as usize..].iter().position(|f|reached(f,target))
                    .unwrap_or_else(||panic!("actual shared actor stalled on solved turn at {:?} toward {target:?}, guarded={guarded}",at(trace.last().unwrap())))+tick as usize+1;
                committed.push(aim(tick, done as u32 - tick, walk));
                prefix = trace[..done].to_vec();
                tick = done as u32 + 30;
                goal = target;
            }
            verify_clearance(&d, &prefix, start, guarded);
            eprintln!(
                "actual native actor returned after {} committed ticks, guarded={guarded}",
                prefix.len()
            );
        }
    }
}

pub mod transport;
