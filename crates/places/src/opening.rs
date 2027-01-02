//! A source-bound, explicitly requested articulated timber entrance.
//! The existing measured parcel owns the opening and free room. All visible
//! moving/stationary parts are native closed solids with existing PBR materials.
//! A pose is a rigid snapshot (not Game collision registration or a hinge actuator).

use crate::{
    dress::{Dressing, Kind, Matter, Part, Seen, Spot, Stand, Surface},
    interior::{BoxMm, Compiled},
    parcel_plan::{ApertureKind, ParcelInteriorPlan},
    shapes::{MaterialChart, Mesh},
};
use glam::{DVec3, Vec3};
use serde_json::Value;
use std::{collections::BTreeSet, f64::consts::FRAC_PI_2};
use this_3d_generation::{
    StageRefusal,
    continuous::{ContinuousAdmitted, realize},
    native::{GeometryReceipt, Topology, admit_mesh, admit_metric_mesh},
};
use this_3d_mesh_edit::{
    Limits,
    poly::{
        Maillage, metric_uv,
        primitives::{balayage, cercle, coudre},
    },
};

pub mod partition;

const MM: f64 = 0.001;
const JAMB: i32 = 30;
const GAP: i32 = 8;
const THICK: i32 = 45;
const SETBACK: i32 = 85;
const ENTRY: i32 = 1200;
const PASSAGE: f64 = 0.900;
const HEIGHT: f64 = 2.000;
const EPS: f64 = 0.0001;
const LIMIT: usize = 32768;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimberStyle {
    /// Divided rail, two raised panels.
    Divided,
    /// Taller single inset panel, distinct rail proportions.
    Tall,
}

#[derive(Clone, Debug)]
pub struct Brief {
    plan: ParcelInteriorPlan,
    level: u32,
    aperture: String,
    identity: String,
    along: [i32; 2],
    height: i32,
    style: TimberStyle,
}
impl Brief {
    /// This is an opt-in design for a real frontage bay, not an instruction to
    /// close every hole called a door. The independently supplied source plan
    /// must match, and the original section/bay must explicitly be a door.
    pub fn from_frontage(
        source: &Value,
        plan: &ParcelInteriorPlan,
        level: u32,
        aperture: &str,
        style: TimberStyle,
    ) -> Result<Self, String> {
        if &ParcelInteriorPlan::read(source)? != plan
            || source["source"]["id"].as_str() != Some(plan.id())
        {
            return Err("frontage belongs to a different measured parcel".into());
        }
        let floor = plan
            .levels()
            .iter()
            .find(|l| l.key == level)
            .ok_or("unknown level")?;
        let a = floor
            .apertures
            .iter()
            .find(|a| a.source_id == aperture)
            .ok_or("unknown source aperture")?;
        if a.kind != ApertureKind::Door || a.y_mm[0] != 0 {
            return Err("not an authored ground doorway".into());
        }
        let (section, bay) = aperture
            .strip_prefix("section-")
            .and_then(|s| s.split_once("-bay-"))
            .ok_or("passage or unspecified leaf intent")?;
        let section = section
            .parse::<usize>()
            .map_err(|_| "invalid frontage section")?;
        let bay = bay.parse::<usize>().map_err(|_| "invalid frontage bay")?;
        if aperture != format!("section-{section}-bay-{bay}") {
            return Err("noncanonical frontage bay".into());
        }
        let origin = source["source"]["frontage"]["openings"]
            .get(section)
            .ok_or("missing source section")?;
        if origin["type"].as_i64() == Some(8)
            || origin["bays"].get(bay).and_then(|b| b["door"].as_bool()) != Some(true)
        {
            return Err("source is not a door bay".into());
        }
        if plan.levels().first().map(|l| l.key) != Some(level)
            || a.along_mm[1] - a.along_mm[0] < 1300
            || a.y_mm[1] < JAMB + GAP + 2000
        {
            return Err("unsupported measured double entrance".into());
        }
        let identity = plan.aperture_id(level, aperture)?;
        Ok(Self {
            plan: plan.clone(),
            level,
            aperture: aperture.into(),
            identity,
            along: a.along_mm,
            height: a.y_mm[1],
            style,
        })
    }
    pub fn aperture_id(&self) -> &str {
        &self.identity
    }
    pub fn source_aperture(&self) -> &str {
        &self.aperture
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Group {
    Fixed,
    Left,
    Right,
}

#[derive(Debug, Clone, Copy)]
enum PartitionRecipe {
    Loft { corners: usize, rings: usize },
    RingSweep { corners: usize, rings: usize },
}

#[derive(Debug, Clone)]
struct Member {
    id: String,
    group: Group,
    part: Part,
    receipt: GeometryReceipt,
    recipe: PartitionRecipe,
}

#[derive(Debug)]
pub struct Assembly {
    members: Vec<Member>,
    pivots: [DVec3; 2],
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Receipt {
    pub parts: usize,
    pub triangles: usize,
    pub closed_largest_gap_m: f64,
    pub open_clear_width_m: f64,
    pub open_clear_height_m: f64,
    /// Minimum separation of left/right swept horizontal projections.
    pub opposing_sweep_gap_m: f64,
    pub entry_reserve_m: f64,
    pub sweep_intervals: usize,
}
pub type AdmittedDoor = ContinuousAdmitted<Brief, Assembly, Receipt>;

pub fn generate(brief: Brief) -> Result<AdmittedDoor, StageRefusal<String>> {
    realize(brief, |b| build(b).into(), measure)
}

/// World positions of the exact source's local vertical pivot axes. A reflected
/// frontage chart is mapped by its measured axes rather than guessed yaw.
pub fn world_pivots_m(door: &AdmittedDoor) -> Result<[[f64; 3]; 2], String> {
    let b = door.brief();
    let level = b
        .plan
        .levels()
        .iter()
        .find(|l| l.key == b.level)
        .ok_or("unknown source elevation")?;
    let mut world = [[0.; 3]; 2];
    for (i, p) in door.geometry().pivots_m().into_iter().enumerate() {
        let x = (p[0] / MM).round();
        let z = (p[2] / MM).round();
        if (p[0] - x * MM).abs() > 1e-8 || (p[2] - z * MM).abs() > 1e-8 {
            return Err("pivot disagrees with measured chart".into());
        }
        let q = b.plan.frame().chart_m(x as i32, z as i32);
        world[i] = [q[0], level.elevation_mm as f64 * MM, q[1]];
    }
    Ok(world)
}

fn timber(style: TimberStyle, panel: bool) -> Matter {
    let c = match (style, panel) {
        (TimberStyle::Divided, false) => [0.24, 0.125, 0.064],
        (TimberStyle::Divided, true) => [0.38, 0.21, 0.105],
        (TimberStyle::Tall, false) => [0.075, 0.039, 0.022],
        (TimberStyle::Tall, true) => [0.13, 0.072, 0.035],
    };
    let mut m = Matter::plain(c, c).of(Surface::Wood, 0.6);
    m.roughness = 0.47;
    m.varnish = 0.14;
    m
}
fn metal(style: TimberStyle) -> Matter {
    let c = match style {
        TimberStyle::Divided => [0.44, 0.25, 0.082],
        TimberStyle::Tall => [0.16, 0.18, 0.19],
    };
    let mut m = Matter::plain(c, c);
    m.metal = 0.87;
    m.roughness = 0.32;
    m
}

// Native closed loft, with actual chamfered corners and depth profile. Ring
// order matches the native metric panel chart (unlike prisme's caps-first order).
pub(crate) fn board(
    rect: [f64; 4],
    z: [f64; 2],
    bevel: f64,
    sign: f64,
    grain: [f64; 3],
    matter: Matter,
    raised: bool,
) -> Result<(Part, GeometryReceipt), String> {
    let [x0, x1, y0, y1] = rect;
    if x1 - x0 < 8.0 * bevel || y1 - y0 < 8.0 * bevel || z[1] - z[0] < 3.0 * bevel {
        return Err("board too small for actual bevel".into());
    }
    let ring = |depth: f64, inset: f64| {
        let (a, b, c, d) = (x0 + inset, x1 - inset, y0 + inset, y1 - inset);
        let round = bevel * 1.1;
        [
            [a + round, c],
            [b - round, c],
            [b, c + round],
            [b, d - round],
            [b - round, d],
            [a + round, d],
            [a, d - round],
            [a, c + round],
        ]
        .into_iter()
        .map(|[x, y]| [sign * x, y, depth])
        .collect::<Vec<_>>()
    };
    let broad = if raised { bevel * 2.0 } else { bevel };
    let rings = [
        ring(z[0], broad),
        ring(z[0] + bevel, 0.0),
        ring(z[1] - bevel, 0.0),
        ring(z[1], broad),
    ];
    let mut shape = coudre(&rings, false, true);
    let (tags, quality) = metric_uv::panel(&mut shape, 8, grain, [0.0, 0.0, 1.0])?;
    let admitted = admit_metric_mesh(
        &shape,
        &tags,
        quality,
        Topology::ClosedPositiveVolume,
        Limits::default(),
    )?;
    let normals = shape.normales_des_sommets(None);
    let (tri, tags, evidence) = admitted.into_components();
    let mut mesh = Mesh::default();
    for (&p, &n) in shape.positions.iter().zip(&normals) {
        mesh.vertex(
            Vec3::from_array(p.map(|x| x as f32)),
            Vec3::from_array(n.map(|x| x as f32)),
            Vec3::ONE,
            0.0,
        );
    }
    let mut charts = vec![];
    for (f, t) in tri.faces.into_iter().zip(tags.ok_or("lost metric tags")?) {
        mesh.indices.extend(f.vertices);
        charts.push(MaterialChart {
            uv_m: f
                .uv
                .ok_or("lost metric corners")?
                .map(|uv| uv.map(|x| x as f32)),
            grain: t.grain,
            wrap_m: t.wrap_m.map(|x| x as f32),
        });
    }
    mesh.material_chart = Some(charts);
    Ok((Part { mesh, matter }, evidence))
}
fn hardware(shape: Maillage, matter: Matter) -> Result<(Part, GeometryReceipt), String> {
    let admitted = admit_mesh(&shape, Topology::ClosedPositiveVolume, Limits::default())?;
    let normals = shape.normales_des_sommets(None);
    let (tri, _, evidence) = admitted.into_components();
    let mut mesh = Mesh::default();
    for (&p, &n) in shape.positions.iter().zip(&normals) {
        mesh.vertex(
            Vec3::from_array(p.map(|x| x as f32)),
            Vec3::from_array(n.map(|x| x as f32)),
            Vec3::ONE,
            0.0,
        );
    }
    for f in tri.faces {
        mesh.indices.extend(f.vertices);
    }
    Ok((Part { mesh, matter }, evidence))
}
fn push(
    out: &mut Vec<Member>,
    b: &Brief,
    group: Group,
    role: &str,
    recipe: PartitionRecipe,
    data: (Part, GeometryReceipt),
) -> Result<(), String> {
    let tag = match group {
        Group::Fixed => "frame",
        Group::Left => "left",
        Group::Right => "right",
    };
    // Full source identity length-prefix, then fixed group/role alphabet.
    let id = format!("{}:{}/{tag}/{role}", b.identity.len(), b.identity);
    if id.len() > 128 || out.iter().any(|m| m.id == id) {
        return Err("door part identity exceeds label contract".into());
    }
    out.push(Member {
        id,
        group,
        part: data.0,
        receipt: data.1,
        recipe,
    });
    Ok(())
}
fn build(b: &Brief) -> Result<Assembly, String> {
    let [a, z] = b.along;
    let (lo, hi, h, t) = (
        a as f64 * MM,
        z as f64 * MM,
        b.height as f64 * MM,
        b.plan.wall_mm() as f64 * MM,
    );
    let pivot_z = t + SETBACK as f64 * MM;
    let xleft = lo + (JAMB + GAP) as f64 * MM;
    let xright = hi - (JAMB + GAP) as f64 * MM;
    let pivots = [
        DVec3::new(xleft, 0., pivot_z),
        DVec3::new(xright, 0., pivot_z),
    ];
    let mut members = vec![];
    let frame_depth = [0.0, pivot_z + 0.006];
    for (role, rect, grain) in [
        ("jamb-l", [lo, lo + JAMB as f64 * MM, 0., h], [0., 1., 0.]),
        ("jamb-r", [hi - JAMB as f64 * MM, hi, 0., h], [0., 1., 0.]),
        (
            "head",
            [
                lo + JAMB as f64 * MM,
                hi - JAMB as f64 * MM,
                h - JAMB as f64 * MM,
                h,
            ],
            [1., 0., 0.],
        ),
    ] {
        push(
            &mut members,
            b,
            Group::Fixed,
            role,
            PartitionRecipe::Loft {
                corners: 8,
                rings: 4,
            },
            board(
                rect,
                frame_depth,
                0.002,
                1.,
                grain,
                timber(b.style, false),
                false,
            )?,
        )?;
    }
    let y0 = GAP as f64 * MM;
    let y1 = h - (JAMB + GAP) as f64 * MM;
    let avail_mm = z - a - 2 * (JAMB + GAP) - 2 * GAP;
    let lengths = [avail_mm / 2, avail_mm - avail_mm / 2];
    let slab = [-(THICK + GAP) as f64 * MM, -GAP as f64 * MM];
    for (i, &length) in lengths.iter().enumerate() {
        let grp = if i == 0 { Group::Left } else { Group::Right };
        let s = if i == 0 { 1.0 } else { -1.0 };
        let w = length as f64 * MM;
        let stile = if b.style == TimberStyle::Divided {
            0.090
        } else {
            0.110
        };
        let rail = if b.style == TimberStyle::Divided {
            0.095
        } else {
            0.135
        };
        let mut add = |role: &str, r: [f64; 4], d: [f64; 2], vertical: bool, panel: bool| {
            let grain = if vertical { [0., 1., 0.] } else { [s, 0., 0.] };
            push(
                &mut members,
                b,
                grp,
                role,
                PartitionRecipe::Loft {
                    corners: 8,
                    rings: 4,
                },
                board(
                    r,
                    d,
                    if panel { 0.003 } else { 0.0025 },
                    s,
                    grain,
                    timber(b.style, panel),
                    panel && b.style == TimberStyle::Divided,
                )?,
            )
        };
        add("stile-hinge", [0., stile, y0, y1], slab, true, false)?;
        add("stile-latch", [w - stile, w, y0, y1], slab, true, false)?;
        add(
            "bottom",
            [stile, w - stile, y0, y0 + rail],
            slab,
            false,
            false,
        )?;
        add("top", [stile, w - stile, y1 - rail, y1], slab, false, false)?;
        let panel_depth = if b.style == TimberStyle::Divided {
            [-0.045, -0.016]
        } else {
            [-0.038, -0.021]
        };
        if b.style == TimberStyle::Divided {
            let mid = y0 + (y1 - y0) * 0.46;
            add(
                "middle",
                [stile, w - stile, mid - rail * 0.5, mid + rail * 0.5],
                slab,
                false,
                false,
            )?;
            add(
                "panel-low",
                [stile, w - stile, y0 + rail, mid - rail * 0.5],
                panel_depth,
                true,
                true,
            )?;
            add(
                "panel-high",
                [stile, w - stile, mid + rail * 0.5, y1 - rail],
                panel_depth,
                true,
                true,
            )?;
        } else {
            add(
                "panel-tall",
                [stile, w - stile, y0 + rail, y1 - rail],
                panel_depth,
                true,
                true,
            )?;
        }
        // Real closed swept pull handles on both faces, fixed to the latch stile.
        // Overlap at their attachment ends is intentional within the same rigid leaf.
        let u = s * (w - stile * 0.5);
        for (role, base, dir) in [
            ("pull-in", slab[1] - 0.003, 1.0),
            ("pull-out", slab[0] + 0.003, -1.0),
        ] {
            let path = [
                [u, 0.98, base],
                [u, 0.98, base + dir * 0.018],
                [u, 0.996, base + dir * 0.027],
                [u, 1.114, base + dir * 0.027],
                [u, 1.13, base + dir * 0.018],
                [u, 1.13, base],
            ];
            let shp = balayage(&cercle(0.0045, 16), &path, &[1.; 6], 0., false, true)
                .map_err(|e| e.to_string())?;
            push(
                &mut members,
                b,
                grp,
                role,
                PartitionRecipe::RingSweep {
                    corners: 16,
                    rings: 6,
                },
                hardware(shp, metal(b.style))?,
            )?;
        }
    }
    Ok(Assembly { members, pivots })
}

impl Assembly {
    pub fn pivots_m(&self) -> [[f64; 3]; 2] {
        self.pivots.map(|p| p.to_array())
    }
    pub fn part_ids(&self) -> impl Iterator<Item = &str> {
        self.members.iter().map(|m| m.id.as_str())
    }
    fn transform(&self, group: Group, q: DVec3, angle: f64) -> DVec3 {
        let (p, yaw) = match group {
            Group::Fixed => return q,
            Group::Left => (self.pivots[0], -angle),
            Group::Right => (self.pivots[1], angle),
        };
        let (sn, cs) = yaw.sin_cos();
        p + DVec3::new(q.x * cs + q.z * sn, q.y, -q.x * sn + q.z * cs)
    }
    /// Exact same part payload at each pose; no position baking or scale.
    /// No stationary shape from this method is installed as a moving collider.
    pub fn snapshot(&self, angles: [f64; 2]) -> Result<(Dressing, Vec<String>), String> {
        if angles
            .iter()
            .any(|a| !a.is_finite() || !(0.0..=FRAC_PI_2).contains(a))
        {
            return Err("angle leaves measured sweep".into());
        }
        let mut d = Dressing::default();
        let mut ids = vec![];
        for m in &self.members {
            let (p, turn) = match m.group {
                Group::Fixed => (DVec3::ZERO, 0.),
                Group::Left => (self.pivots[0], -angles[0]),
                Group::Right => (self.pivots[1], angles[1]),
            };
            let part = d.parts.len();
            d.parts.push(m.part.clone());
            d.stands.push(Stand {
                part,
                spots: vec![Spot {
                    p: p.as_vec3(),
                    turn: turn as f32,
                    scale: Vec3::ONE,
                    tone: 0.5,
                }],
                shadow: true,
                range: [0., 400.],
                seen: Seen::Always,
            });
            ids.push(m.id.clone());
        }
        Ok((d, ids))
    }
    /// Render-only combination with the actual shell. Does not mutate measured
    /// static envelopes or the earlier static asset/receipt contract.
    pub fn snapshot_glb(
        &self,
        shell: &Compiled,
        angles: [f64; 2],
        side: usize,
    ) -> Result<Vec<u8>, String> {
        self.snapshot_compiled(shell, angles)?.glb(side)
    }

    /// The very same moving and stationary parts used for GLB export.
    /// The envelopes still describe the shell alone, never moving colliders.
    pub fn snapshot_compiled(
        &self,
        shell: &Compiled,
        angles: [f64; 2],
    ) -> Result<Compiled, String> {
        let (mut d, ids) = self.snapshot(angles)?;
        let mut out = shell.clone();
        let base = out.dressing.parts.len();
        for s in &mut d.stands {
            s.part += base;
        }
        out.dressing.parts.extend(d.parts);
        out.dressing.stands.extend(d.stands);
        out.ids.extend(ids);
        Ok(out)
    }
}

#[derive(Clone, Copy, Debug)]
struct Bounds {
    lo: DVec3,
    hi: DVec3,
}
impl Bounds {
    fn empty() -> Self {
        Self {
            lo: DVec3::splat(f64::INFINITY),
            hi: DVec3::splat(f64::NEG_INFINITY),
        }
    }
    fn add(&mut self, q: DVec3) {
        self.lo = self.lo.min(q);
        self.hi = self.hi.max(q);
    }
    fn from_box(b: BoxMm) -> Self {
        Self {
            lo: DVec3::from_array(b.min().map(|x| x as f64 * MM)),
            hi: DVec3::from_array(b.max().map(|x| x as f64 * MM)),
        }
    }
    fn separated(self, other: Self, clear: f64) -> bool {
        (0..3).any(|k| self.hi[k] + clear < other.lo[k] || other.hi[k] + clear < self.lo[k])
    }
}
fn points(m: &Member) -> impl Iterator<Item = DVec3> + '_ {
    (0..m.part.mesh.count()).map(|i| m.part.mesh.place(i).as_dvec3())
}
fn bounds_at(a: &Assembly, m: &Member, t: f64) -> Bounds {
    let mut b = Bounds::empty();
    for q in points(m) {
        b.add(a.transform(m.group, q, t));
    }
    b
}
// Exact extrema of x(t),z(t) for each actual vertex, not interpolation of
// endpoints. Critical angles derive from the signed cos/sin coefficients.
fn projected(a: f64, b: f64) -> [f64; 2] {
    let mut lo = a.min(b);
    let mut hi = a.max(b);
    if a * b > 0.0 {
        let r = a.hypot(b).copysign(a);
        lo = lo.min(r);
        hi = hi.max(r);
    }
    [lo, hi]
}
fn swept(a: &Assembly, m: &Member) -> Bounds {
    if m.group == Group::Fixed {
        return bounds_at(a, m, 0.);
    }
    let mut b = Bounds::empty();
    let (p, s) = if m.group == Group::Left {
        (a.pivots[0], 1.)
    } else {
        (a.pivots[1], -1.)
    };
    for q in points(m) {
        let x = projected(q.x, -s * q.z);
        let z = projected(q.z, s * q.x);
        b.add(p + DVec3::new(x[0], q.y, z[0]));
        b.add(p + DVec3::new(x[1], q.y, z[1]));
    }
    b
}
// Conservative continuous clearance certificate against measured fixture
// envelopes (and exact bounds of the authored frame pieces). Unknown intervals
// are rejected; these boxes are a sufficient clearance test, never a collider.
fn certify(a: &Assembly, m: &Member, obstacle: Bounds, counter: &mut usize) -> Result<(), String> {
    let speed = points(m).map(|p| p.x.hypot(p.z)).fold(0., f64::max);
    let mut todo = vec![(0., FRAC_PI_2)];
    while let Some((lo, hi)) = todo.pop() {
        *counter += 1;
        if *counter > LIMIT {
            return Err("swept clearance budget unknown".into());
        }
        let mid = (lo + hi) * 0.5;
        let b = bounds_at(a, m, mid);
        let uncertainty = speed * (hi - lo) * 0.5;
        if b.separated(obstacle, uncertainty + EPS) {
            continue;
        }
        // An actual native surface vertex entering an occupied envelope is a
        // witness, not a mere box intersection.
        if points(m)
            .map(|p| a.transform(m.group, p, mid))
            .any(|p| (p.cmpgt(obstacle.lo) & p.cmplt(obstacle.hi)).all())
        {
            return Err("actual moving mesh enters occupied envelope".into());
        }
        if hi - lo < 1e-5 {
            return Err("swept clearance not certified".into());
        }
        todo.push((lo, mid));
        todo.push((mid, hi));
    }
    Ok(())
}
// Union exact horizontal triangle cross-section intervals at an interior
// actor height. This witnesses a blocked straight approach at that height;
// explicitly not pathfinding or an arbitrary moving-capsule proof.
fn closed_gap(a: &Assembly, lo: f64, hi: f64) -> f64 {
    let mut segments = vec![];
    let y = 1.001;
    for m in &a.members {
        for f in m.part.mesh.indices.as_chunks::<3>().0 {
            let p = f.map(|i| a.transform(m.group, m.part.mesh.place(i).as_dvec3(), 0.));
            let mut xs = vec![];
            for k in 0..3 {
                let v = p[k];
                let w = p[(k + 1) % 3];
                if (v.y - y) * (w.y - y) < 0.0 {
                    xs.push(v.x + (w.x - v.x) * (y - v.y) / (w.y - v.y));
                }
            }
            if xs.len() == 2 {
                let x = xs[0].min(xs[1]).max(lo);
                let z = xs[0].max(xs[1]).min(hi);
                if x < z {
                    segments.push([x, z]);
                }
            }
        }
    }
    segments.sort_by(|x, y| x[0].total_cmp(&y[0]));
    let mut cursor = lo;
    let mut gap: f64 = 0.;
    for [x, z] in segments {
        gap = gap.max(x - cursor);
        cursor = cursor.max(z);
    }
    gap.max(hi - cursor)
}
fn measure(b: &Brief, a: &Assembly) -> Result<Receipt, String> {
    let level = b
        .plan
        .levels()
        .iter()
        .find(|l| l.key == b.level)
        .ok_or("unknown door level")?;
    let [lo, hi] = b.along.map(|x| x as f64 * MM);
    let t = b.plan.wall_mm() as f64 * MM;
    let w = b.plan.size_mm()[0] as f64 * MM;
    let h = b.height as f64 * MM;
    if b.plan.size_mm()[1] as f64 * MM - t < t + ENTRY as f64 * MM {
        return Err("entry reserve outside room".into());
    }
    let mut left: f64 = f64::NEG_INFINITY;
    let mut right: f64 = f64::INFINITY;
    let mut left_open = lo;
    let mut right_open = hi;
    let mut reserve: f64 = f64::INFINITY;
    let mut open_height = h;
    let mut triangles = 0;
    let mut sweep_intervals = 0;
    let fixed = a
        .members
        .iter()
        .filter(|m| m.group == Group::Fixed)
        .map(|m| bounds_at(a, m, 0.))
        .collect::<Vec<_>>();
    let fixtures = level
        .fixtures
        .iter()
        .map(|f| Bounds::from_box(f.bounds))
        .collect::<Vec<_>>();
    let mut ids = BTreeSet::new();
    for m in &a.members {
        if m.part.matter.kind != Kind::Solid
            || m.receipt.signed_volume_m3.is_none_or(|v| v <= 0.)
            || m.receipt.boundary_edges != 0
            || m.receipt.triangles != m.part.mesh.triangles()
            || !ids.insert(&m.id)
        {
            return Err("native door part receipt mismatch".into());
        }
        triangles += m.part.mesh.triangles();
        let all = swept(a, m);
        let open = bounds_at(a, m, FRAC_PI_2);
        if m.group == Group::Fixed {
            if all.lo.x < lo - EPS
                || all.hi.x > hi + EPS
                || all.lo.y < -EPS
                || all.hi.y > h + EPS
                || all.lo.z < -EPS
                || all.hi.z > t + ENTRY as f64 * MM
            {
                return Err("fixed frame exceeds source aperture".into());
            }
            if fixtures.iter().any(|o| !all.separated(*o, EPS)) {
                return Err("fixed frame conflicts with fixture allocation".into());
            }
            if all.lo.y > 1.5 {
                open_height = open_height.min(all.lo.y);
            } else if all.hi.x < (lo + hi) * 0.5 {
                left_open = left_open.max(all.hi.x);
            } else {
                right_open = right_open.min(all.lo.x);
            }
            continue;
        }
        if all.lo.x <= t + EPS
            || all.hi.x >= w - t - EPS
            || all.lo.x < lo - EPS
            || all.hi.x > hi + EPS
            || all.lo.y <= EPS
            || all.hi.y >= h - JAMB as f64 * MM - EPS
            || all.lo.z <= t + EPS
            || all.hi.z >= t + ENTRY as f64 * MM - EPS
        {
            return Err("actual moving part leaves measured entry reserve".into());
        }
        reserve = reserve.min(t + ENTRY as f64 * MM - all.hi.z);
        match m.group {
            Group::Left => {
                left = left.max(all.hi.x);
                left_open = left_open.max(open.hi.x);
            }
            Group::Right => {
                right = right.min(all.lo.x);
                right_open = right_open.min(open.lo.x);
            }
            Group::Fixed => unreachable!(),
        }
        for &obstacle in fixed.iter().chain(fixtures.iter()) {
            if !all.separated(obstacle, EPS) {
                certify(a, m, obstacle, &mut sweep_intervals)?;
            }
        }
    }
    let gap = closed_gap(a, lo, hi);
    let passage = right_open - left_open;
    if right - left <= EPS || gap >= PASSAGE || passage < PASSAGE || open_height < HEIGHT {
        return Err("door passage or opposing swept separation refused".into());
    }
    let corridor = Bounds {
        lo: DVec3::new(left_open, 0., 0.),
        hi: DVec3::new(right_open, HEIGHT, t + ENTRY as f64 * MM),
    };
    if fixtures.iter().any(|o| !corridor.separated(*o, EPS)) {
        return Err("open entrance conflicts with fixture allocation".into());
    }
    Ok(Receipt {
        parts: a.members.len(),
        triangles,
        closed_largest_gap_m: gap,
        open_clear_width_m: passage,
        open_clear_height_m: open_height,
        opposing_sweep_gap_m: right - left,
        entry_reserve_m: reserve,
        sweep_intervals,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{interior::Finish, parcel_plan::ParcelFinishes};
    use serde_json::json;
    use std::collections::BTreeMap;
    fn fixture() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json")).unwrap()
    }
    fn palette() -> ParcelFinishes {
        let m = Matter::plain([0.6; 3], [0.6; 3]);
        ParcelFinishes {
            slab: m,
            top_ceiling: m,
            corners: m,
            walls: [Finish::Plain(m); 4],
            fixtures: BTreeMap::new(),
        }
    }
    fn front_hit(s: &this_3d_clusters::glb::Surface, x: f32, y: f32, z_limit: f32) -> bool {
        let cross = |a: [f32; 2], b: [f32; 2]| a[0] * b[1] - a[1] * b[0];
        s.triangles.iter().any(|f| {
            let [a, b, c] = f.map(|i| s.positions[i as usize]);
            let u = [b[0] - a[0], b[1] - a[1]];
            let v = [c[0] - a[0], c[1] - a[1]];
            let q = [x - a[0], y - a[1]];
            let d = cross(u, v);
            if d.abs() < 1e-10 {
                return false;
            }
            let k = cross(q, v) / d;
            let l = cross(u, q) / d;
            let z = a[2] + k * (b[2] - a[2]) + l * (c[2] - a[2]);
            k >= -1e-6 && l >= -1e-6 && k + l <= 1. + 1e-6 && z >= 0. && z <= z_limit
        })
    }
    #[test]
    fn actual_frontage_native_parts_and_rigid_snapshots() {
        let f = fixture();
        assert_eq!(
            f["source_commit"],
            "3787fb05964c809042b84772f3d542a8a9a66387"
        );
        let (mut doors, mut passages) = (0, 0);
        for raw in f["parcels"].as_array().unwrap() {
            let p = ParcelInteriorPlan::read(raw).unwrap();
            for level in p.levels() {
                for q in &level.apertures {
                    if q.kind != ApertureKind::Door {
                        continue;
                    }
                    if q.source_id.ends_with("-passage") {
                        assert!(
                            Brief::from_frontage(
                                raw,
                                &p,
                                level.key,
                                &q.source_id,
                                TimberStyle::Divided
                            )
                            .is_err()
                        );
                        passages += 1;
                        continue;
                    }
                    doors += 1;
                    for style in [TimberStyle::Divided, TimberStyle::Tall] {
                        let b =
                            Brief::from_frontage(raw, &p, level.key, &q.source_id, style).unwrap();
                        let g = generate(b).unwrap();
                        let r = g.evidence();
                        assert!(r.parts >= 17 && r.triangles > 1000);
                        assert!(
                            r.open_clear_width_m >= PASSAGE
                                && r.open_clear_height_m >= HEIGHT
                                && r.closed_largest_gap_m < 0.03
                        );
                        assert!(r.opposing_sweep_gap_m > 0.001 && r.entry_reserve_m > 0.);
                        let a = g.geometry();
                        let world = world_pivots_m(&g).unwrap();
                        let local = a.pivots_m();
                        let world_distance =
                            (world[0][0] - world[1][0]).hypot(world[0][2] - world[1][2]);
                        assert!((world_distance - (local[0][0] - local[1][0]).abs()).abs() < 1e-8);
                        let (closed, ids) = a.snapshot([0.; 2]).unwrap();
                        let (open, open_ids) = a.snapshot([FRAC_PI_2; 2]).unwrap();
                        assert_eq!(ids, open_ids);
                        for (x, y) in closed.parts.iter().zip(&open.parts) {
                            assert_eq!(x.mesh, y.mesh);
                            assert_eq!(x.matter, y.matter);
                        }
                        assert_eq!(closed.stands[0].spots[0], open.stands[0].spots[0]);
                        assert_ne!(closed.stands[3].spots[0].turn, open.stands[3].spots[0].turn);
                        assert_eq!(closed.stands[3].spots[0].p, open.stands[3].spots[0].p);
                        assert!(a.snapshot([f64::NAN, 0.]).is_err());
                        println!("{} {:?}: {r:?}", g.brief().aperture_id(), style);
                        if doors == 1 && style == TimberStyle::Divided {
                            let shell = p.shell(level.key, &palette()).unwrap().compile().unwrap();
                            let c = a.snapshot_glb(&shell, [0.; 2], 128).unwrap();
                            let o = a.snapshot_glb(&shell, [FRAC_PI_2; 2], 128).unwrap();
                            assert_ne!(c, o);
                            let cr = this_3d_clusters::glb::read(&c).unwrap();
                            let op = this_3d_clusters::glb::read(&o).unwrap();
                            assert_eq!(cr.triangles.len(), op.triangles.len());
                            assert_eq!(
                                cr.triangles.len(),
                                shell.dressing.triangles() + r.triangles
                            );
                            assert!(cr.matters.iter().any(|m| m.picture.is_some()));
                            assert!(cr.matters.iter().any(|m| m.metallic > 0.8));
                            let mid = (q.along_mm[0] + q.along_mm[1]) as f32 * 0.0005;
                            for x in [mid - 0.3, mid + 0.3] {
                                assert!(front_hit(&cr, x, 0.7, 1.4));
                                assert!(!front_hit(&op, x, 0.7, 1.4));
                            }
                        }
                    }
                }
            }
        }
        assert_eq!((doors, passages), (5, 2));
    }
    #[test]
    fn intermediate_collision_refuses_and_source_cannot_be_substituted() {
        let f = fixture();
        let raw = &f["parcels"][0];
        let p = ParcelInteriorPlan::read(raw).unwrap();
        let brief =
            Brief::from_frontage(raw, &p, 0, "section-0-bay-1", TimberStyle::Divided).unwrap();
        let g = generate(brief).unwrap();
        let a = g.geometry();
        let m = a
            .members
            .iter()
            .find(|m| m.group == Group::Left && m.id.ends_with("/stile-latch"))
            .unwrap();
        let q = points(m).max_by(|a, b| a.x.total_cmp(&b.x)).unwrap();
        let at = a.transform(m.group, q, FRAC_PI_2 * 0.5);
        let obstacle = Bounds {
            lo: at - DVec3::splat(0.009),
            hi: at + DVec3::splat(0.009),
        };
        assert!(bounds_at(a, m, 0.).separated(obstacle, EPS));
        assert!(bounds_at(a, m, FRAC_PI_2).separated(obstacle, EPS));
        assert!(certify(a, m, obstacle, &mut 0).is_err());
        let mut blocked = raw.clone();
        blocked["levels"][0]["fixtures"] = json!([{"source_id":"sweep-mutant","material_slot":"wood",
            "min_mm":obstacle.lo.to_array().map(|x|(x/MM).floor() as i32),
            "max_mm":obstacle.hi.to_array().map(|x|(x/MM).ceil() as i32)}]);
        let p2 = ParcelInteriorPlan::read(&blocked).unwrap();
        assert!(
            Brief::from_frontage(&blocked, &p, 0, "section-0-bay-1", TimberStyle::Divided).is_err()
        );
        let bad = Brief::from_frontage(&blocked, &p2, 0, "section-0-bay-1", TimberStyle::Divided)
            .unwrap();
        assert!(matches!(generate(bad), Err(StageRefusal::Measurement(_))));
        // Blocking the corridor while leaving a clear moving door is also refused.
        let mut corridor = raw.clone();
        let apert = p.levels()[0]
            .apertures
            .iter()
            .find(|a| a.source_id == "section-0-bay-1")
            .unwrap();
        let center = (apert.along_mm[0] + apert.along_mm[1]) / 2;
        corridor["levels"][0]["fixtures"] = json!([{"source_id":"entry-mutant","material_slot":"wood",
             "min_mm":[center-10,100,1300],"max_mm":[center+10,400,1370]}]);
        let pc = ParcelInteriorPlan::read(&corridor).unwrap();
        let bad = Brief::from_frontage(&corridor, &pc, 0, "section-0-bay-1", TimberStyle::Divided)
            .unwrap();
        assert!(
            matches!(generate(bad),Err(StageRefusal::Measurement(e)) if e=="open entrance conflicts with fixture allocation")
        );
    }
}
