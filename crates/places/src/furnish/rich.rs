//! An entire source-room programme, not an enumerated set of complete rooms.
//! Common solver decides circulation, seating, table joinery dimensions,
//! accessible storage and suspended light placement in one finite model.
//! Native chair, mesh-edit sweeps/lofts, stave/board crate and chandelier
//! producers are unchanged. Static envelopes are reservation evidence only.
use super::*;
use crate::{
    chair,
    dress::{Lamp, Matter, Part as DressPart, Seen, Spot, Stand, Surface, props},
    interior::{Compiled, Face, Finish},
    opening::{self, TimberStyle},
    parcel_plan::ParcelFinishes,
    shapes::Mesh,
};
use glam::Vec3;
use std::collections::BTreeMap;
use std::f64::consts::{FRAC_PI_2, TAU};
use this_3d_mesh_edit::poly::{metric_uv, primitives::coudre};

const STORAGE_COUNT: usize = 6;
const STORAGE_SCALE: usize = 7;
const STORAGE_X: usize = 8;
const LIGHT_Z: usize = 9;
const LIGHT_STEP: usize = 10;
const LIGHT_HEIGHT: usize = 11;
const LIGHT_SCALE: usize = 12;
const LEG_RADIUS: usize = 13;
const TOP_THICK: usize = 14;
const RAIL_RADIUS: usize = 15;
const BACK_STORAGE: i32 = 500;
const GAP: i32 = 50;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RichBrief {
    pub layout: LayoutBrief,
    pub min_storage: i32,
    pub min_lights: i32,
    pub min_knee_clear_mm: i32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FinishStyle {
    WarmTimber,
    PaleTimber,
}
#[derive(Debug)]
pub struct RichRoom {
    pub compiled: Compiled,
    pub layout: Layout,
    pub design: Resolved,
    pub receipt: Value,
    pub open_glb: Vec<u8>,
}
fn sorted(mut v: Vec<i32>) -> Vec<i32> {
    v.sort_unstable();
    v.dedup();
    v
}
fn union(parts: &[Mesh]) -> Result<(Vec3, Vec3), String> {
    let (mut lo, mut hi) = (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY));
    for part in parts {
        if part.count() == 0
            || part.indices.len() % 3 != 0
            || part.indices.iter().any(|&i| i >= part.count())
        {
            return Err("invalid real source mesh".into());
        }
        for i in 0..part.count() {
            let p = part.place(i);
            if !p.is_finite() {
                return Err("nonfinite native source vertex".into());
            }
            lo = lo.min(p);
            hi = hi.max(p);
        }
    }
    if !lo.is_finite() || !hi.is_finite() || !(hi - lo).cmpgt(Vec3::ZERO).all() {
        return Err("empty native bounds".into());
    }
    Ok((lo, hi))
}
fn group_bounds(layout: &Layout, id: &str) -> Result<BoxMm, String> {
    let prefix = format!("{id}/");
    let (mut lo, mut hi) = ([i32::MAX; 3], [i32::MIN; 3]);
    for f in layout
        .fixtures
        .iter()
        .filter(|f| f.source_id.starts_with(&prefix))
    {
        for k in 0..3 {
            lo[k] = lo[k].min(f.bounds.min()[k]);
            hi[k] = hi[k].max(f.bounds.max()[k]);
        }
    }
    BoxMm::new(lo, hi)
}
fn mmvec(v: [i32; 3]) -> Vec3 {
    Vec3::from_array(v.map(|x| x as f32 * 0.001))
}
fn contains(
    mesh: &Mesh,
    at: Vec3,
    turn: f32,
    scale: f32,
    b: BoxMm,
) -> Result<(Vec3, Vec3), String> {
    let q = glam::Quat::from_rotation_y(turn);
    let bounds = (0..mesh.count())
        .map(|i| at + q * (mesh.place(i) * scale))
        .fold(
            (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY)),
            |(lo, hi), p| (lo.min(p), hi.max(p)),
        );
    let (lo, hi) = bounds;
    if !lo.is_finite()
        || !hi.is_finite()
        || lo.cmplt(mmvec(b.min()) - Vec3::splat(1e-4)).any()
        || hi.cmpgt(mmvec(b.max()) + Vec3::splat(1e-4)).any()
    {
        return Err("native geometry left its reserved envelope".into());
    }
    Ok(bounds)
}
struct Placement {
    at: Vec3,
    turn: f32,
    scale: f32,
    bounds: BoxMm,
}
fn put(
    c: &mut Compiled,
    id: String,
    mut mesh: Mesh,
    matter: Matter,
    placement: Placement,
    receipts: &mut Vec<Value>,
) -> Result<(), String> {
    let Placement {
        at,
        turn,
        scale,
        bounds: b,
    } = placement;
    if c.ids.contains(&id) || mesh.count() == 0 {
        return Err("duplicate or empty native part".into());
    }
    // Legacy authored props can emit exact zero-area cap triangles. They
    // have no physical surface or rendered coverage. Remove only exact
    // zero-area triangles before native cooking, recording original and
    // admitted counts. Already-admitted metric chart surfaces must never
    // be silently edited.
    let original_triangles = mesh.triangles();
    let mut admitted = Vec::with_capacity(mesh.indices.len());
    for f in mesh.indices.as_chunks::<3>().0 {
        let [a, b, c] = [f[0], f[1], f[2]].map(|i| mesh.place(i).as_dvec3());
        if (b - a).cross(c - a) == glam::DVec3::ZERO {
            if mesh.material_chart.is_some() {
                return Err("admitted metric geometry has zero-area face".into());
            }
        } else {
            admitted.extend_from_slice(f);
        }
    }
    let retired = original_triangles - admitted.len() / 3;
    if admitted.is_empty() {
        return Err("empty physical prop surface".into());
    }
    if retired > 0 {
        mesh.indices = admitted;
    }
    let (lo, hi) = contains(&mesh, at, turn, scale, b)?;
    receipts.push(json!({"id":id,"triangles":mesh.triangles(),"source_triangles_before_admission":original_triangles,"retired_exact_zero_area_triangles":retired,"actual_min_m":lo.to_array(),"actual_max_m":hi.to_array(),"source_collision":"actual GLB triangles; envelope is spatial reservation, not collider proof","authored_metric_chart":mesh.material_chart.is_some()}));
    let part = c.dressing.parts.len();
    c.dressing.parts.push(DressPart { mesh, matter });
    c.dressing.stands.push(Stand {
        part,
        spots: vec![Spot {
            p: at,
            turn,
            scale: Vec3::splat(scale),
            tone: 0.5,
        }],
        shadow: true,
        range: [0., 100.],
        seen: Seen::Always,
    });
    c.ids.push(id);
    Ok(())
}
fn finish(style: FinishStyle) -> (ParcelFinishes, Matter, Matter, Matter, Matter) {
    let (wood, seat, plaster, iron) = match style {
        FinishStyle::WarmTimber => (
            [0.35, 0.19, 0.09],
            [0.44, 0.25, 0.12],
            [0.67, 0.60, 0.51],
            [0.12, 0.10, 0.08],
        ),
        FinishStyle::PaleTimber => (
            [0.56, 0.43, 0.28],
            [0.71, 0.62, 0.46],
            [0.78, 0.78, 0.74],
            [0.045, 0.055, 0.06],
        ),
    };
    let mut wood = Matter::plain(wood, wood).of(Surface::Wood, 0.6);
    wood.roughness = 0.63;
    let mut seat = Matter::plain(seat, seat).of(Surface::Wood, 0.6);
    seat.roughness = 0.67;
    let plaster = Matter::plain(plaster, plaster).of(Surface::Plaster, 1.0);
    let mut iron = Matter::plain(iron, iron);
    iron.metal = 0.72;
    iron.roughness = 0.49;
    let stone = Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
        .of(Surface::CutStone, 1.5)
        .from(1);
    let wax = Matter {
        roughness: 0.5,
        ..Matter::plain([0.62, 0.55, 0.42], [0.62, 0.55, 0.42])
    };
    let catalog = ParcelFinishes {
        slab: wood,
        top_ceiling: plaster,
        corners: stone,
        walls: [
            Finish::Masonry {
                matter: stone,
                face: Face::PosZ,
                seed: 42,
            },
            Finish::Plain(plaster),
            Finish::Plain(plaster),
            Finish::Plain(plaster),
        ],
        fixtures: [
            ("tabletop", wood),
            ("frame", wood),
            ("seat", seat),
            ("worktop", wood),
            ("cabinet", wood),
        ]
        .into_iter()
        .map(|(k, m)| (k.to_owned(), Finish::Plain(m)))
        .collect::<BTreeMap<_, _>>(),
    };
    (catalog, wood, seat, iron, wax)
}
/// Jointly resolve all independent room dimensions, not a random decoration
/// pass after table placement. The exact plan and brief bind the SAT witness.
pub fn solve_model(
    plan: &ParcelInteriorPlan,
    brief: RichBrief,
    seed: u64,
    budget: Budget,
    crate_shapes: &[[Mesh; 2]],
) -> Result<(Layout, Resolved), LayoutRefusal> {
    let invalid = |s: &str| LayoutRefusal::Invalid(s.into());
    let l = plan
        .levels()
        .first()
        .ok_or_else(|| invalid("missing level"))?;
    if !l.fixtures.is_empty()
        || crate_shapes.len() != 4
        || !(1..=4).contains(&brief.min_storage)
        || !(1..=2).contains(&brief.min_lights)
        || !(1..=6).contains(&brief.layout.min_groups)
        || !(WALK..=64_000).contains(&brief.layout.min_aisle_mm)
        || !(600..=680).contains(&brief.min_knee_clear_mm)
        || l.clear_height_mm < 2550
    {
        return Err(invalid("unsupported complete programme"));
    }
    if !l.apertures.iter().any(|a| a.kind == ApertureKind::Door)
        || l.apertures
            .iter()
            .filter(|a| a.kind == ApertureKind::Door)
            .any(|a| a.along_mm[1] - a.along_mm[0] < DOOR || a.y_mm[1] < HEIGHT)
    {
        return Err(invalid("source entry is insufficient"));
    }
    let cafe = brief.layout.program.has_counter();
    let [w, d] = plan.size_mm();
    let t = plan.wall_mm();
    let [left, right, front, back] = [t, w - t, t, d - t];
    let front_end = front + WALK;
    let reserve = if cafe { 0 } else { BACK_STORAGE };
    let counter_z = back - WALK - COUNTER_DEPTH;
    let rear_start = if cafe {
        counter_z - WALK
    } else {
        back - WALK - reserve
    };
    let (storage_l, storage_r) = if cafe {
        (left + WALK + 50, right - WALK - 50)
    } else {
        (left + 100, right - 100)
    };
    if storage_r - storage_l < 800 || rear_start <= front_end {
        return Err(invalid("no measured service or storage zone"));
    }
    let extents: Vec<_> = crate_shapes
        .iter()
        .map(|p| union(p).map(|(lo, hi)| hi - lo))
        .collect::<Result<_, _>>()?;
    let crate_dim = |scale: i32, k: usize| {
        extents
            .iter()
            .map(|v| (v[k] * scale as f32).ceil() as i32 + 2)
            .max()
            .unwrap_or(i32::MAX)
    };
    let wide = sorted(vec![
        brief.layout.min_aisle_mm,
        brief.layout.min_aisle_mm + 100,
        brief.layout.min_aisle_mm + 200,
        brief.layout.min_aisle_mm + 400,
    ]);
    let mut lanes = Vec::new();
    for &a in &wide {
        lanes.extend([
            left,
            left + SIDE_ROOM,
            (left + right - a) / 2,
            right - a - SIDE_ROOM,
            right - a,
        ]);
    }
    if let Some(q) = brief.layout.preferred_lane_start_mm {
        lanes.push(q);
    }
    lanes.retain(|a| (left..=right).contains(a));
    let starts = sorted(
        [
            front_end + 125,
            front_end + 150,
            front_end + 200,
            front_end + 300,
            rear_start - (GROUP_DEPTH - 100),
            rear_start - (GROUP_DEPTH - 100) - PITCH,
            rear_start - (GROUP_DEPTH - 100) - 2 * PITCH,
        ]
        .into_iter()
        .filter(|&x| x >= front_end + 125 && x <= back)
        .collect(),
    );
    let zdom = sorted(
        [
            front_end + 850,
            front_end + 1200,
            front_end + 1700,
            front_end + 2200,
            front_end + 2700,
            rear_start - 850,
            (front_end + rear_start) / 2,
        ]
        .into_iter()
        .filter(|&z| z >= front + 850 && z <= back - 850)
        .collect(),
    );
    let hdom = sorted(
        [2100, 2200, 2300]
            .into_iter()
            .filter(|&h| h <= l.clear_height_mm - 280)
            .collect(),
    );
    let storage_x = sorted(
        vec![
            storage_l,
            storage_l + 100,
            (storage_l + storage_r) / 2 - 500,
            storage_r - 1600,
        ]
        .into_iter()
        .filter(|&x| x >= storage_l && x < storage_r)
        .collect(),
    );
    let mut m = ChoiceModel::new(vec![
        vec![0, 1],
        vec![0, 1],
        sorted(lanes),
        wide,
        vec![1, 2, 3],
        starts,
        vec![1, 2, 3, 4],
        vec![300, 350, 400],
        storage_x,
        zdom,
        vec![0, 1500, 2100, 2600],
        hdom,
        vec![650, 750, 850],
        vec![22, 26, 30],
        vec![28, 34, 40],
        vec![14, 18, 22],
    ])?;
    m.require(&[LEFT, RIGHT, ROWS], |v| {
        (v[0] + v[1]) * v[2] >= brief.layout.min_groups
    })?;
    m.require(&[LANE, WIDE], |v| {
        v[0] >= left
            && v[0] + v[1] <= right
            && v[1] >= brief.layout.min_aisle_mm
            && v[0] + v[1] / 2 >= left + 900
            && v[0] + v[1] / 2 <= right - 900
    })?;
    m.require(&[LEFT, LANE], |v| v[0] == 0 || v[1] - left >= SIDE_ROOM)?;
    m.require(&[RIGHT, LANE, WIDE], |v| {
        v[0] == 0 || right - v[1] - v[2] >= SIDE_ROOM
    })?;
    m.require(&[FIRST, ROWS], |v| {
        v[0] - 125 >= front_end && v[0] + (v[1] - 1) * PITCH + GROUP_DEPTH - 100 <= rear_start
    })?;
    m.require(&[STORAGE_COUNT], |v| v[0] >= brief.min_storage)?;
    m.require(&[STORAGE_SCALE], |v| {
        let s = v[0];
        if cafe {
            crate_dim(s, 1) <= 440 && crate_dim(s, 2) <= COUNTER_DEPTH - 65
        } else {
            crate_dim(s, 2) <= BACK_STORAGE - 30
        }
    })?;
    m.require(&[STORAGE_COUNT, STORAGE_SCALE, STORAGE_X], |v| {
        v[2] + v[0] * crate_dim(v[1], 0) + (v[0] - 1) * GAP <= storage_r
    })?;
    m.require(&[LIGHT_STEP], |v| brief.min_lights == 1 || v[0] != 0)?;
    m.require(&[LIGHT_Z, LIGHT_STEP], |v| {
        v[0] >= front + 850 && v[0] + v[1] <= back - 850
    })?;
    m.require(&[FIRST, ROWS, LIGHT_Z, LIGHT_STEP], |v| {
        (0..v[1]).all(|r| {
            let z = v[0] + r * PITCH + 775;
            let a = (z - v[2]).abs();
            let b = (z - v[2] - v[3]).abs();
            a.min(b) <= 1600
        })
    })?;
    m.require(&[LIGHT_HEIGHT, LIGHT_SCALE], |v| {
        v[0] - 100 * v[1] / 1000 >= HEIGHT && l.clear_height_mm - v[0] >= 280
    })?;
    m.require(&[TOP_THICK, RAIL_RADIUS], |v| {
        750 - v[0] - 45 - v[1] >= brief.min_knee_clear_mm
    })?;
    m.require(&[LEG_RADIUS, RAIL_RADIUS], |v| v[1] <= v[0])?;
    let want = [
        1,
        1,
        brief
            .layout
            .preferred_lane_start_mm
            .unwrap_or((left + right - brief.layout.min_aisle_mm) / 2),
        brief.layout.min_aisle_mm,
        ((rear_start - front_end - GROUP_DEPTH) / PITCH + 1).clamp(1, 3),
        front_end + 150,
        brief.min_storage,
        350,
        storage_l,
        front_end + 1200,
        if brief.min_lights > 1 { 2100 } else { 0 },
        2200,
        750,
        26,
        34,
        18,
    ];
    let context = (plan, brief);
    let checked = m.resolve_for(context, &want, seed, budget)?;
    let v = &checked.resolved().values;
    // Realization repeats placement checks through the existing common
    // envelope/route validator. Rich measurements are separately checked below.
    let lane_l = v[LANE];
    let lane_r = lane_l + v[WIDE];
    let layout = Layout::emit_with_rear(
        plan,
        brief.layout.program,
        [lane_l, lane_r],
        [
            (v[LEFT] == 1).then(|| left + (lane_l - left - TABLE_WIDTH) / 2),
            (v[RIGHT] == 1).then(|| lane_r + (right - lane_r - TABLE_WIDTH) / 2),
        ],
        v[ROWS],
        v[FIRST],
        reserve,
    )?;
    let mut original = checked.resolved().clone();
    original.values.truncate(6);
    layout.verify_constrained_realization(plan, brief.layout, &original)?;
    Ok((layout, checked.resolved().clone()))
}
fn table_parts(v: &[i32]) -> Result<Vec<chair::Part>, String> {
    table_profile(v[LEG_RADIUS], v[TOP_THICK], v[RAIL_RADIUS])
}
pub(crate) fn table_profile(leg: i32, top: i32, rail: i32) -> Result<Vec<chair::Part>, String> {
    table_profile_dims(TABLE_WIDTH, 700, leg, top, rail)
}
pub(crate) fn table_profile_dims(
    width_mm: i32,
    depth_mm: i32,
    leg: i32,
    top: i32,
    rail: i32,
) -> Result<Vec<chair::Part>, String> {
    if !(1000..=3000).contains(&width_mm) || !(650..=1200).contains(&depth_mm) {
        return Err("table dimensions outside measured profile domain".into());
    }
    let (w, d, h) = (width_mm as f64 * 0.001, depth_mm as f64 * 0.001, 0.75);
    let thick = top as f64 * 0.001;
    let r = leg as f64 * 0.001;
    let rr = rail as f64 * 0.001;
    let base = h - thick;
    // Continuous closed curved profile with rolled edges, not a top box.
    let rings: Vec<_> = [
        (0.94, base),
        (0.985, base + thick * 0.13),
        (1.0, base + thick * 0.5),
        (0.985, h - thick * 0.13),
        (0.94, h),
    ]
    .into_iter()
    .map(|(f, y)| {
        (0..64)
            .map(|i| {
                let a = TAU * i as f64 / 64.;
                let power = |x: f64| x.signum() * x.abs().powf(0.33);
                [
                    w * 0.5 * f * power(a.cos()),
                    y,
                    d * 0.5 * f * power(a.sin()),
                ]
            })
            .collect::<Vec<_>>()
    })
    .collect();
    let mut top = coudre(&rings, false, true);
    let (charts, quality) =
        metric_uv::panel(&mut top, 64, [1., 0., 0.], [0., 1., 0.]).map_err(|e| e.to_string())?;
    let mut out = vec![chair::native(
        "rolled-top",
        "tabletop",
        top,
        charts,
        quality,
    )?];
    let mut caps = 0u32;
    for (i, (sx, sz)) in [(-1., -1.), (-1., 1.), (1., -1.), (1., 1.)]
        .into_iter()
        .enumerate()
    {
        let mut path: Vec<_> = (0..=24)
            .map(|j| {
                let u = j as f64 / 24.;
                let e = u * u * (3. - 2. * u);
                [
                    sx * (w * 0.42 - 0.055 * e),
                    u * base,
                    sz * (d * 0.40 - 0.036 * e),
                ]
            })
            .collect();
        path[1][0] = path[0][0];
        path[1][2] = path[0][2];
        path[23][0] = path[24][0];
        path[23][2] = path[24][2];
        let scales: Vec<_> = (0..=24)
            .map(|j| 0.68 + 0.32 * (j as f64 / 24.) + 0.10 * (TAU * j as f64 / 24.).sin().powi(2))
            .collect();
        let leg = chair::sweep(&format!("tapered-leg-{i}"), r, &path, &scales)?;
        // Actual top caps lie in convex rounded underside (not merely AABB).
        let mut cap_count = 0;
        for k in 0..leg.mesh.count() {
            let p = leg.mesh.place(k);
            if (p.y as f64 - base).abs() < 2e-6 {
                cap_count += 1;
                let mut pos = false;
                let mut neg = false;
                for j in 0..rings[0].len() {
                    let a = rings[0][j];
                    let b = rings[0][(j + 1) % rings[0].len()];
                    let side =
                        (b[0] - a[0]) * (p.z as f64 - a[2]) - (b[2] - a[2]) * (p.x as f64 - a[0]);
                    pos |= side > 1e-10;
                    neg |= side < -1e-10;
                }
                if pos && neg {
                    return Err("table leg cap misses top bearing".into());
                }
            }
        }
        if cap_count != 24 {
            return Err("table cap not horizontal".into());
        }
        caps += cap_count;
        out.push(leg);
    }
    if caps != 96 {
        return Err("table missing bearing caps".into());
    }
    // Four bowed native stretchers connect the actual nominal leg supports.
    for (i, (axis, sign)) in [(0, -1.), (0, 1.), (1, -1.), (1, 1.)]
        .into_iter()
        .enumerate()
    {
        let y = base - 0.045;
        let x = w * 0.42 - 0.055;
        let z = d * 0.40 - 0.036;
        let path: Vec<_> = (0..=16)
            .map(|j| {
                let t = j as f64 / 16.;
                let bow = 0.012 * (std::f64::consts::PI * t).sin();
                if axis == 0 {
                    [-x + 2. * x * t, y - bow, sign * z]
                } else {
                    [sign * x, y - bow, -z + 2. * z * t]
                }
            })
            .collect();
        out.push(chair::sweep(
            &format!("bowed-rail-{i}"),
            rr,
            &path,
            &[1.; 17],
        )?);
    }
    Ok(out)
}
pub fn generate(
    raw: &Value,
    brief: RichBrief,
    style: FinishStyle,
    seed: u64,
    budget: Budget,
    side: usize,
) -> Result<RichRoom, String> {
    generate_with_entrance(raw, brief, style, seed, budget, side).map(|(room, _)| room)
}

/// Retain the admitted source door and its measurement alongside the room.
/// Consumers can reuse a pose with all hardware without a second solve.
pub fn generate_with_entrance(
    raw: &Value,
    brief: RichBrief,
    style: FinishStyle,
    seed: u64,
    budget: Budget,
    side: usize,
) -> Result<(RichRoom, opening::AdmittedDoor), String> {
    let plan = ParcelInteriorPlan::read(raw)?;
    if brief.layout.program == Program::Cafe {
        Program::from_frontage(&plan, &raw["source"])?;
    }
    let level = plan.levels().first().ok_or("missing source room")?;
    let root = plan.room_id(level.key)?;
    let crates: Vec<_> = (0..4).map(|i| props::crate_(seed as u32 + i)).collect();
    let (layout, design) = solve_model(&plan, brief, seed, budget, &crates)
        .map_err(|e| format!("global programme refused: {e:?}"))?;
    let v = &design.values;
    let (catalog, wood, seat, iron, wax) = finish(style);
    // Keep service counter source parts only. All seating/table allocation
    // boxes are reservations, never visible substitutions.
    let mut fitted = raw.clone();
    let fl = fitted["levels"]
        .as_array_mut()
        .ok_or("missing levels")?
        .iter_mut()
        .find(|x| x["key"].as_u64() == Some(level.key as u64))
        .ok_or("source level")?;
    fl["fixtures"] = Value::Array(
        layout
            .fixture_json()
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| {
                p["source_id"]
                    .as_str()
                    .is_some_and(|x| x.starts_with("counter/"))
            })
            .cloned()
            .collect(),
    );
    let fitted_plan = ParcelInteriorPlan::read(&fitted)?;
    let mut compiled = fitted_plan.shell(level.key, &catalog)?.compile()?;
    // An intermediate ceiling is the actual floor slab of the next measured
    // level. Preserve its native identity and exact recorded elevation;
    // never attach a light to an absent or invented cap.
    let ceiling_support = if let Some(next_level) = fitted_plan.levels().get(1) {
        let delta = i32::try_from(next_level.elevation_mm - level.elevation_mm)
            .map_err(|_| "source slab elevation overflow")?;
        let expected = format!("{}/slab", fitted_plan.room_id(next_level.key)?);
        let mut upper = fitted_plan.shell(next_level.key, &catalog)?;
        upper.objects.retain(|o| o.id() == expected);
        if upper.objects.len() != 1 {
            return Err("missing original upper slab".into());
        }
        let mut slab = upper.compile()?;
        if slab.envelopes.len() != 1 || slab.envelopes[0].0 != expected {
            return Err("unexpected original upper slab partition".into());
        }
        let b = slab.envelopes[0].1;
        let lift = |mut p: [i32; 3]| -> Result<[i32; 3], String> {
            p[1] = p[1]
                .checked_add(delta)
                .ok_or("source slab elevation overflow")?;
            Ok(p)
        };
        let translated = BoxMm::new(lift(b.min())?, lift(b.max())?)?;
        if translated.min()[1] != level.clear_height_mm {
            return Err("upper source slab does not meet room ceiling".into());
        }
        let first = compiled.dressing.parts.len();
        for stand in &mut slab.dressing.stands {
            stand.part += first;
            for spot in &mut stand.spots {
                spot.p.y += delta as f32 * 0.001;
            }
        }
        compiled.dressing.parts.extend(slab.dressing.parts);
        compiled.dressing.stands.extend(slab.dressing.stands);
        compiled.ids.extend(slab.ids);
        compiled.envelopes.push((expected.clone(), translated));
        expected
    } else {
        let expected = format!("{root}/ceiling");
        if !compiled
            .envelopes
            .iter()
            .any(|(id, b)| id == &expected && b.min()[1] == level.clear_height_mm)
        {
            return Err("missing original source ceiling".into());
        }
        expected
    };

    let table = table_parts(v)?;
    let mut measured = Vec::new();
    let mut uses = Vec::new();
    let mut occupied = Vec::<BoxMm>::new();
    if brief.layout.program.has_counter() {
        let b = group_bounds(&layout, "counter")?;
        uses.push(
            json!({"id":format!("{root}/f/counter"),"function":"prepare/service",
            "reservation_mm":[b.min(),b.max()],"source":"existing native measured counter panels",
            "geometry_scope":"measured panels, not detailed cabinet joinery or plumbing"}),
        );
    }

    for group in &layout.groups {
        if !group.starts_with("table-") && !group.starts_with("chair-") {
            continue;
        }
        let b = group_bounds(&layout, group)?;
        let a = b.min();
        let z = b.max();
        if layout.clearances.iter().any(|c| c.bounds.overlaps(&b))
            || occupied.iter().any(|x| x.overlaps(&b))
        {
            return Err("group reservation blocks occupied route".into());
        }
        occupied.push(b);
        let at = Vec3::new(
            (a[0] + z[0]) as f32 * 0.0005,
            a[1] as f32 * 0.001,
            (a[2] + z[2]) as f32 * 0.0005,
        );
        let id = format!("{root}/f/{group}");
        if group.starts_with("table-") {
            for part in &table {
                put(
                    &mut compiled,
                    format!("{id}/{}", part.name),
                    part.mesh.clone(),
                    wood,
                    Placement {
                        at,
                        turn: 0.,
                        scale: 1.,
                        bounds: b,
                    },
                    &mut measured,
                )?;
            }
            uses.push(json!({"id":id,"function":"surface-to-work/dine","use_point_m":[at.x,0.75,at.z],"reservation_mm":[a,z],"scope":"nominal bearing caps/rail geometry; no strength or joinery certification"}));
        } else {
            let spec = chair::Brief {
                footprint_mm: [z[0] - a[0], z[2] - a[2]],
                height_mm: z[1] - a[1],
                seat_width_at_least_mm: 380,
                seat_depth_at_least_mm: 340,
                seat_height_mm: [420, 460],
                support_mm: [100, 100],
                seed,
            };
            let chair = chair::Design::solve_with(spec, budget)
                .map_err(|e| format!("actual seat design refused: {e:?}"))?;
            let turn = if group.ends_with('f') {
                std::f32::consts::PI
            } else {
                0.
            };
            for part in chair::parts(&chair, spec)? {
                put(
                    &mut compiled,
                    format!("{id}/{}", part.name),
                    part.mesh,
                    if part.slot == "seat" { seat } else { wood },
                    Placement {
                        at,
                        turn,
                        scale: 1.,
                        bounds: b,
                    },
                    &mut measured,
                )?;
            }
            uses.push(json!({"id":id,"function":"sit","seat_brief":chair.receipt(),"reservation_mm":[a,z],"scope":"static source geometry; no actor sitting transition"}));
        }
        compiled.envelopes.push((id, b));
    }
    let [w, d] = plan.size_mm();
    let t = plan.wall_mm();
    let back = d - t;
    let cafe = brief.layout.program.has_counter();
    let scale = v[STORAGE_SCALE] as f32 * 0.001;
    let mut cursor = v[STORAGE_X];
    let count = v[STORAGE_COUNT] as usize;
    let stride_x = crates
        .iter()
        .map(|p| {
            union(p).map(|(lo, hi)| ((hi.x - lo.x) * v[STORAGE_SCALE] as f32).ceil() as i32 + 2)
        })
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .max()
        .ok_or("no source storage")?;
    for (i, parts) in crates.into_iter().take(count).enumerate() {
        let (lo, hi) = union(&parts)?;
        let dims = (hi - lo) * scale * 1000.;
        let size = dims.to_array().map(|x| x.ceil() as i32 + 2);
        let z = if cafe {
            back - WALK - size[2] - 15
        } else {
            back - size[2] - 15
        };
        let min = [cursor, 0, z];
        let max = std::array::from_fn(|k| min[k] + size[k]);
        let b = BoxMm::new(min, max)?;
        if layout.clearances.iter().any(|c| c.bounds.overlaps(&b))
            || layout.fixtures.iter().any(|f| f.bounds.overlaps(&b))
            || occupied.iter().any(|x| x.overlaps(&b))
        {
            return Err("actual storage blocked by service or overlapping another part".into());
        }
        occupied.push(b);
        let at = mmvec(min) - lo * scale;
        let id = format!("{root}/f/storage-{i}");
        for (k, mesh) in parts.into_iter().enumerate() {
            put(
                &mut compiled,
                format!("{id}/{}", ["boards", "nails"][k]),
                mesh,
                if k == 0 { wood } else { iron },
                Placement {
                    at,
                    turn: 0.,
                    scale,
                    bounds: b,
                },
                &mut measured,
            )?;
        }
        let front = if cafe { max[2] } else { min[2] };
        let c = layout
            .clearances
            .iter()
            .find(|a| a.id == if cafe { "staff" } else { "rear" })
            .ok_or("missing storage access route")?;
        let gap = if cafe {
            c.bounds.min()[2] - front
        } else {
            front - c.bounds.max()[2]
        };
        if gap < 0 || gap > 25 + (if cafe { 0 } else { BACK_STORAGE - size[2] }) {
            return Err("storage access does not meet the service/rear route".into());
        }
        uses.push(json!({"id":id,"function":"store/retrieve","access_face_z_mm":front,"route":c.id,"source":"actual boards/frame/nails","static_access_only":true,"reservation_mm":[min,max]}));
        compiled.envelopes.push((id, b));
        // Keep all crates within the conservative solver interval even when
        // seed-specific noise produces slightly different physical dimensions.
        cursor += stride_x + GAP;
    }
    let light_x = v[LANE] + v[WIDE] / 2;
    let n = if v[LIGHT_STEP] == 0 { 1 } else { 2 };
    for i in 0..n {
        let z = v[LIGHT_Z] + i * v[LIGHT_STEP];
        let scale = v[LIGHT_SCALE] as f32 * 0.001;
        let span = (level.clear_height_mm - v[LIGHT_HEIGHT]) as f32 * 0.001;
        let meshes = props::chandelier(span / scale);
        let (lo, hi) = union(&meshes)?;
        let at = Vec3::new(
            light_x as f32 * 0.001,
            level.clear_height_mm as f32 * 0.001 - hi.y * scale,
            z as f32 * 0.001,
        );
        let mlo = (at + lo * scale) * 1000.;
        let mhi = (at + hi * scale) * 1000.;
        let b = BoxMm::new(
            mlo.to_array().map(|x| x.floor() as i32),
            mhi.to_array().map(|x| x.ceil() as i32),
        )?;
        let [a, _, c] = b.min();
        let [u, y, k] = b.max();
        if a < t
            || u > w - t
            || c < t
            || k > d - t
            || b.min()[1] < HEIGHT
            || y > level.clear_height_mm + 1
            || layout.clearances.iter().any(|x| x.bounds.overlaps(&b))
            || occupied.iter().any(|x| x.overlaps(&b))
        {
            return Err("real chandelier misses support or crosses occupied/user clearance".into());
        }
        occupied.push(b);
        let id = format!("{root}/f/luminaire-{i}");
        for (k, mesh) in meshes.into_iter().enumerate() {
            put(
                &mut compiled,
                format!("{id}/{}", ["iron-ring-and-chains", "wax"][k]),
                mesh,
                if k == 0 { iron } else { wax },
                Placement {
                    at,
                    turn: 0.,
                    scale,
                    bounds: b,
                },
                &mut measured,
            )?;
        }
        let lamp = Lamp {
            place: at + Vec3::Y * 0.42 * scale,
            colour: crate::dress::of_fire(3.8),
            radius: props::CHANDELIER.0 * scale,
            reach: 13.,
            room: None,
        };
        compiled.dressing.lamps.push(lamp);
        uses.push(json!({"id":id,"function":"illuminate","attachment_y_mm":level.clear_height_mm,"actual_top_m":(at+hi*scale).y,"minimum_clear_mm":b.min()[1],"lamp_m":lamp.place.to_array(),"mount_contact_only":true,"light_model_scope":"native authored candle-ring illumination, no thermal or photometric certification"}));
        compiled.envelopes.push((id, b));
    }
    // Real authored frontage bay, independently admitted by the unchanged door
    // generator; never invent leaves for an unspecified passage.
    let aperture = level
        .apertures
        .iter()
        .find(|a| a.kind == ApertureKind::Door && a.source_id.contains("-bay-"))
        .ok_or("programme requires a source-authored entrance leaf")?;
    let door = opening::generate(opening::Brief::from_frontage(
        raw,
        &plan,
        level.key,
        &aperture.source_id,
        match style {
            FinishStyle::WarmTimber => TimberStyle::Divided,
            FinishStyle::PaleTimber => TimberStyle::Tall,
        },
    )?)
    .map_err(|e| format!("native entrance refused: {e:?}"))?;
    let door_evidence = door.evidence();
    if door_evidence.open_clear_width_m < 0.9 || door_evidence.entry_reserve_m <= 0.0 {
        return Err("native opening contradicts circulation".into());
    }
    let open_glb = door
        .geometry()
        .snapshot_glb(&compiled, [FRAC_PI_2; 2], side)?;
    let function_graph = if cafe {
        json!({"entry":["circulation"],"circulation":["sit","work/dine","prepare/service","retrieve"],"prepare/service":["store/retrieve"],"illuminate":["work/dine","circulation"]})
    } else {
        json!({"entry":["circulation"],"circulation":["sit","work/dine","retrieve"],"illuminate":["work/dine","circulation"]})
    };
    let receipt = json!({"edition":"source-room-rich-programme/1","source_parcel":plan.id(),"level":level.key,"style":format!("{style:?}"),"layout":layout.receipt(),"choice":{"engine":"this-inert-generator::cdcl_open","axes":["left","right","lane","aisle","rows","first","storage_count","storage_scale","storage_x","light_z","light_spacing","light_ring_height","light_scale","table_leg_radius","table_top_thickness","table_rail_radius"],"values":design.values,"clauses":design.clauses,"variables":design.variables},"function_graph":function_graph,"ceiling_support":ceiling_support,"functions":uses,"native_parts":measured,"entrance":{"id":door.brief().aperture_id(),"parts":door_evidence.parts,"triangles":door_evidence.triangles,"open_width":door_evidence.open_clear_width_m,"reserved_entry":door_evidence.entry_reserve_m},"scope":"Actual native source geometry with geometric static access/clearance and envelope evidence; no dynamic collision/hinge/strength/optical compliance certification."});
    Ok((
        RichRoom {
            compiled,
            layout,
            design,
            receipt,
            open_glb,
        },
        door,
    ))
}

// Test-only original authoring composition, append to furnish/rich.rs at exact #476.
// Uses actual existing geometry producers and the native drawn/frames CLUS/PICS path.
#[cfg(test)]
mod atelier_materials_still_life {
    use super::*;
    use crate::{
        book,
        dress::Beam,
        interior::{Interior, Object, Opening},
    };
    use glam::camera::rh::{proj::directx::perspective_infinite_reverse, view::look_at_mat4};
    use serde_json::json;
    use std::{
        fs,
        path::{Path, PathBuf},
    };
    use this_3d_clusters::{Options, cook, glb as read, pictures};

    fn bbox(lo: [i32; 3], hi: [i32; 3]) -> BoxMm {
        BoxMm::new(lo, hi).unwrap()
    }
    fn shade(a: [f32; 3], b: [f32; 3], rough: f32, surf: Option<(Surface, f32)>) -> Matter {
        let mut m = Matter::plain(a, b);
        m.roughness = rough;
        if let Some((s, scale)) = surf {
            m = m.of(s, scale);
        }
        m
    }
    fn boxes_disjoint(boxes: &[(String, BoxMm)]) {
        for (i, (id, a)) in boxes.iter().enumerate() {
            for (other, b) in &boxes[i + 1..] {
                assert!(!a.overlaps(b), "reserved fixtures overlap: {id} / {other}");
            }
        }
    }
    // Closed native rolled top cap: exact welded projected boundary, consistent
    // orientation and convexity, so checking every support rectangle corner
    // against this cap is stronger than an AABB/nominal table dimension.
    fn cap_polygon(mesh: &Mesh) -> Vec<[f64; 2]> {
        let key = |p: Vec3| {
            [
                if p.x == 0. { 0 } else { p.x.to_bits() },
                if p.z == 0. { 0 } else { p.z.to_bits() },
            ]
        };
        let mut vertices = BTreeMap::<[u32; 2], [f64; 2]>::new();
        let mut edges = BTreeMap::<([u32; 2], [u32; 2]), (usize, i32)>::new();
        let mut signed_area = 0f64;
        let mut faces = 0;
        for t in mesh.indices.as_chunks::<3>().0 {
            let p = t.map(|i| mesh.place(i));
            if p.iter().any(|q| (q.y - 0.75).abs() > 1e-6) {
                continue;
            }
            let q = p.map(|v| [f64::from(v.x), f64::from(v.z)]);
            let a = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1])
                - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
            assert!(a.abs() > 1e-12);
            signed_area += a / 2.;
            faces += 1;
            let ids = p.map(key);
            for k in 0..3 {
                vertices.insert(ids[k], q[k]);
                let a = ids[k];
                let b = ids[(k + 1) % 3];
                let (l, h, s) = if a < b { (a, b, 1) } else { (b, a, -1) };
                let e = edges.entry((l, h)).or_default();
                e.0 += 1;
                e.1 += s;
            }
        }
        assert!(faces > 0);
        let mut boundary = BTreeMap::<[u32; 2], [u32; 2]>::new();
        for ((a, b), (n, s)) in edges {
            if n == 1 {
                let (a, b) = if s == 1 { (a, b) } else { (b, a) };
                assert!(boundary.insert(a, b).is_none());
            } else {
                assert_eq!((n, s), (2, 0));
            }
        }
        let start = *boundary.keys().next().unwrap();
        let mut at = start;
        let mut poly = Vec::new();
        let mut seen = std::collections::BTreeSet::new();
        loop {
            assert!(seen.insert(at));
            poly.push(vertices[&at]);
            at = boundary[&at];
            if at == start {
                break;
            }
        }
        assert_eq!(seen.len(), boundary.len());
        let signed: f64 = poly
            .iter()
            .enumerate()
            .map(|(i, a)| {
                let b = poly[(i + 1) % poly.len()];
                a[0] * b[1] - a[1] * b[0]
            })
            .sum::<f64>()
            / 2.;
        assert!((signed - signed_area).abs() < 2e-6);
        for i in 0..poly.len() {
            let (a, b, c) = (
                poly[i],
                poly[(i + 1) % poly.len()],
                poly[(i + 2) % poly.len()],
            );
            let turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
            assert!(turn * signed >= -1e-10, "not convex cap");
        }
        poly
    }
    fn within_cap(poly: &[[f64; 2]], centre: [f64; 2], lo: [f64; 2], hi: [f64; 2]) {
        for x in [lo[0], hi[0]] {
            for z in [lo[1], hi[1]] {
                let p = [x - centre[0], z - centre[1]];
                let mut positive = false;
                let mut negative = false;
                for (i, a) in poly.iter().enumerate() {
                    let b = poly[(i + 1) % poly.len()];
                    let v = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
                    positive |= v > 1e-7;
                    negative |= v < -1e-7;
                }
                assert!(!(positive && negative), "prop outside actual rounded cap");
            }
        }
    }
    fn rgb_matter(m: &read::Matter) -> Value {
        json!({"baseColor":m.base_color,"roughness":m.roughness,"metallic":m.metallic,
          "ior":m.ior,"emissive":m.emissive,"picture":m.picture})
    }
    fn finest(p: &this_3d_clusters::Packed) -> BTreeMap<u16, usize> {
        let mut out = BTreeMap::new();
        let start = p.words[4] as usize;
        let many = p.words[5] as usize;
        for c in 0..many {
            let w = &p.words[start + 20 * c..start + 20 * (c + 1)];
            if (w[14] >> 16) & 31 == 0 {
                *out.entry((w[14] & 0xffff) as u16).or_insert(0) += ((w[12] & 127) + 1) as usize;
            }
        }
        out
    }
    fn pack_mesh(surface: &read::Surface, step: f32) -> Result<this_3d_clusters::Packed, String> {
        let p = cook(
            &surface.source(),
            Options {
                step,
                threads: 1,
                ..Options::default()
            },
        )
        .map_err(|e| e.to_string())?;
        let actual = f32::from_bits(p.words[8]);
        let rounded = f32::from_bits(p.words[9]);
        if actual > step || rounded > step * 2. {
            return Err(format!(
                "material detail exceeds allowed quantization {actual} / {rounded}"
            ));
        }
        Ok(p)
    }
    // Separate local cluster bank for each actual tiny source object: the
    // whole-room f32 grid floor would erase the fine wood relief otherwise.
    struct Specimen<'a> {
        id: &'a str,
        file: &'a str,
        sha: &'a str,
        tri: usize,
        counts: &'a [usize],
        at: [f32; 3],
        projections: &'a [[f64; 3]],
        rough: f32,
        wood_tint: bool,
    }
    struct SceneOutput<'a> {
        files: &'a mut Vec<String>,
        things: &'a mut Vec<Value>,
        matters: &'a mut Vec<Value>,
        manifest: &'a mut Vec<Value>,
    }

    fn add_specimen(
        input: &Path,
        output: &Path,
        s: Specimen<'_>,
        scene: SceneOutput<'_>,
        top: &[[f64; 2]],
        reservation: BoxMm,
    ) -> Result<(), String> {
        let raw = fs::read(input.join(s.file)).map_err(|e| e.to_string())?;
        // Exact SHA verification is in the host wrapper, before this native run.
        let mut surface = read::read(&raw)?;
        if surface.triangles.len() != s.tri
            || surface.matters.len() != s.counts.len()
            || surface.positions.len() != surface.normals.len()
            || surface.two_sided != 0
            || !surface.skins.is_empty()
            || !surface.pictures.is_empty()
        {
            return Err(format!("{} changed source mesh profile", s.id));
        }
        if s.wood_tint {
            if surface.tints.len() != surface.positions.len() {
                return Err("wood source tint lost".into());
            }
        } else if !surface.tints.is_empty() {
            return Err("unexpected synthetic geology tint".into());
        }
        let mut expected = BTreeMap::new();
        for &m in &surface.materials {
            *expected.entry(m).or_insert(0usize) += 1;
        }
        let declared: BTreeMap<_, _> = s
            .counts
            .iter()
            .enumerate()
            .map(|(i, &n)| (i as u16, n))
            .collect();
        if expected != declared {
            return Err(format!("{} material origins differ", s.id));
        }
        for (i, m) in surface.matters.iter_mut().enumerate() {
            // Measured D65 reflectance projected into RGB, not measured BRDF.
            // Wood retains the source's explicitly synthetic vertex estimate.
            m.base_color = s.projections[i].map(|channel| channel as f32);
            m.roughness = s.rough;
            m.metallic = 0.;
            m.ior = 1.5;
            if m.picture.is_some() {
                return Err("unexpected source picture".into());
            }
        }
        let (lo, hi) = surface.positions.iter().fold(
            (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY)),
            |(lo, hi), p| {
                let p = Vec3::from_array(*p);
                (lo.min(p), hi.max(p))
            },
        );
        let world_lo = lo + Vec3::from_array(s.at);
        let world_hi = hi + Vec3::from_array(s.at);
        if (world_lo.y - 0.75).abs() > 2e-6 {
            return Err(format!("{} floats or penetrates top", s.id));
        }
        if world_lo
            .cmplt(mmvec(reservation.min()) - Vec3::splat(1e-5))
            .any()
            || world_hi
                .cmpgt(mmvec(reservation.max()) + Vec3::splat(1e-5))
                .any()
        {
            return Err(format!("{} source leaves its nonoverlap reservation", s.id));
        }
        within_cap(
            top,
            [1.5, 1.52],
            [world_lo.x as f64, world_lo.z as f64],
            [world_hi.x as f64, world_hi.z as f64],
        );
        let step = 2f32.powi(-20);
        let p = pack_mesh(&surface, step)?;
        if finest(&p) != declared || p.words[23] != 1 {
            return Err(format!("{} lost finest faces/material or closure", s.id));
        }
        let filename = format!("{}.clus", s.id);
        fs::write(output.join(&filename), p.bytes()).map_err(|e| e.to_string())?;
        let SceneOutput {
            files,
            things,
            matters,
            manifest,
        } = scene;
        let offset = matters.len();
        matters.extend(surface.matters.iter().map(rgb_matter));
        let index = files.len();
        files.push(filename);
        things.push(json!({"surface":index,"rows":[1.,0.,0.,s.at[0],0.,1.,0.,s.at[1],0.,0.,1.,s.at[2]],"matter":offset,"scale":1.0}));
        manifest.push(json!({"id":s.id,"literal_source_sha":s.sha,"surface_index":index,"material_offset":offset,
            "source_triangles":s.tri,"source_group_counts":s.counts,"native_finest":finest(&p),"step_m":f32::from_bits(p.words[8]),"max_rounding_m":f32::from_bits(p.words[9]),"closed":true,"world_min_m":world_lo.to_array(),"world_max_m":world_hi.to_array(),"identity":"exact original source geometry local placement, no scaling","spectral_scope":if s.wood_tint{"synthetic source tint; no measured wood spectrum"}else{"measured D65 reflectance RGB projection; roughness and morphology authored, not measured"}}));
        Ok(())
    }

    #[test]
    #[ignore = "explicit new atelier source asset directory and output; cooks only, no rendering"]
    fn cook_new_daylight_materials_atelier() {
        let input = PathBuf::from(
            std::env::var_os("THIS_ATELIER_ASSETS").expect("checked asset source files"),
        );
        let out =
            PathBuf::from(std::env::var_os("THIS_ATELIER_OUTPUT").expect("new isolated output"));
        fs::create_dir(&out).expect("new isolated atelier output");
        // Test-only explicit source resolution control. Do not silently
        // change the ordinary fixture, lighting or its renderer leaf budget.
        let stone_side = match std::env::var("THIS_ATELIER_STONE_SIDE") {
            Err(std::env::VarError::NotPresent) => 512,
            Ok(s) => s.parse::<usize>().expect("stone side"),
            _ => panic!("invalid stone source profile"),
        };
        assert!(
            [512, 2048, 4096].contains(&stone_side),
            "stone source profile"
        );
        let organic_wood = match std::env::var("THIS_ATELIER_WOOD_PROFILE") {
            Err(std::env::VarError::NotPresent) => false,
            Ok(s) if s == "organic-rect-v1" => true,
            _ => panic!("unknown wood source profile"),
        };
        let export = |c: &crate::interior::Compiled| {
            crate::glb::write_labeled_with_material_profile(
                &c.dressing,
                crate::glb::View::Inside,
                512,
                stone_side,
                organic_wood,
                &c.ids,
            )
        };
        let limestone = shade(
            [0.52, 0.46, 0.38],
            [0.65, 0.58, 0.49],
            0.84,
            Some((Surface::CutStone, 0.55)),
        );
        let plaster = shade(
            [0.68, 0.66, 0.60],
            [0.76, 0.73, 0.67],
            0.88,
            Some((Surface::Plaster, 1.25)),
        );
        let boards = shade(
            [0.27, 0.15, 0.075],
            [0.36, 0.22, 0.12],
            0.55,
            Some((Surface::Wood, 0.34)),
        );
        let backing = shade([0.11, 0.08, 0.05], [0.12, 0.09, 0.06], 0.92, None);
        let desk = shade(
            [0.30, 0.17, 0.085],
            [0.38, 0.24, 0.13],
            0.42,
            Some((Surface::Wood, 0.24)),
        );
        let dark = shade(
            [0.20, 0.105, 0.055],
            [0.26, 0.15, 0.075],
            0.48,
            Some((Surface::Wood, 0.22)),
        );
        let crate_wood = shade(
            [0.39, 0.24, 0.13],
            [0.46, 0.29, 0.15],
            0.69,
            Some((Surface::Wood, 0.25)),
        );
        let mut iron = shade([0.12, 0.10, 0.08], [0.16, 0.14, 0.11], 0.55, None);
        iron.metal = 0.85;
        let plain = |m| Finish::Plain(m);
        let mason = |face, seed| Finish::Masonry {
            matter: limestone,
            face,
            seed,
        };
        let mut room = Interior::default();
        room.objects.push(Object::solid(
            "floor-structure",
            bbox([-280, -120, -280], [5080, -32, 4080]),
            plain(backing),
        ));
        for i in 0..20 {
            room.objects.push(Object::solid(
                format!("floorboard-{i:02}"),
                bbox([240 * i, -32, 0], [240 * (i + 1) - 2, 0, 3800]),
                plain(boards),
            ));
        }
        room.objects.push(Object::solid(
            "outside-courtyard",
            bbox([-3500, -120, -280], [-280, 0, 4080]),
            plain(limestone),
        ));
        room.objects.push(
            Object::wall(
                "west-window-masonry",
                bbox([-280, 0, -280], [0, 3000, 4080]),
                Face::PosX,
                &[
                    Opening {
                        along: [700, 1530],
                        y: [850, 2450],
                    },
                    Opening {
                        along: [1630, 2460],
                        y: [850, 2450],
                    },
                ],
                mason(Face::PosX, 7731),
            )
            .unwrap(),
        );
        room.objects.push(
            Object::wall(
                "north-work-wall",
                bbox([0, 0, -280], [4800, 3000, 0]),
                Face::PosZ,
                &[],
                mason(Face::PosZ, 8879),
            )
            .unwrap(),
        );
        room.objects.push(
            Object::wall(
                "east-doorway",
                bbox([4800, 0, -280], [5080, 3000, 4080]),
                Face::NegX,
                &[Opening {
                    along: [2450, 3450],
                    y: [0, 2100],
                }],
                plain(plaster),
            )
            .unwrap(),
        );
        room.objects.push(
            Object::wall(
                "south-plaster",
                bbox([0, 0, 3800], [4800, 3000, 4080]),
                Face::NegZ,
                &[],
                plain(plaster),
            )
            .unwrap(),
        );
        room.objects.push(Object::solid(
            "ceiling",
            bbox([-280, 3000, -280], [5080, 3150, 4080]),
            plain(plaster),
        ));
        // Light through two actual holes, not an imaginary studio softbox.
        // RGB daylight colors are the native hall's overcast beam convention.
        for (z, dz) in [(1.115, 0.10), (2.045, -0.04)] {
            room.beams.push(Beam {
                place: Vec3::new(-0.31, 1.65, z),
                toward: Vec3::new(1.0, -0.28, dz).normalize(),
                colour: [125., 121.5, 132.5],
                reach: 9.0,
                edge: 0.78,
                radius: 0.415,
            });
        }
        // Separate explicit geometry witness; normal material profile and
        // all measured spaces are unchanged. Cap is shared across room and
        // exterior, and an insufficient budget refuses this candidate.
        let masonry_cap = match std::env::var("THIS_ATELIER_MASONRY_FACE_DETAIL") {
            Err(std::env::VarError::NotPresent) => None,
            Ok(s) => Some(s.parse::<usize>().expect("masonry extra triangle cap")),
            _ => panic!("invalid masonry face detail profile"),
        };
        let (mut c, room_relief) = if let Some(cap) = masonry_cap {
            room.compile_with_masonry_face_detail(cap)
                .expect("native masonry detail budget")
        } else {
            (
                room.compile().expect("actual measured room/native masonry"),
                Default::default(),
            )
        };
        let reservations = vec![
            ("main-table".into(), bbox([600, 0, 1070], [2400, 750, 1970])),
            ("chair".into(), bbox([1410, 0, 2195], [1990, 1000, 2765])),
            ("console".into(), bbox([2800, 0, 300], [4200, 750, 1000])),
            (
                "storage-crate".into(),
                bbox([3530, 0, 1260], [4070, 540, 1800]),
            ),
        ];
        boxes_disjoint(&reservations);
        let route = bbox([2700, 0, 1970], [4800, 2100, 3800]);
        assert!(reservations.iter().all(|(_, b)| !b.overlaps(&route)));
        let mut receipts = Vec::new();
        let table = table_profile_dims(1800, 900, 26, 40, 18).expect("existing native rolled desk");
        let top = cap_polygon(
            &table
                .iter()
                .find(|p| p.name == "rolled-top")
                .expect("native tabletop")
                .mesh,
        );
        for p in table {
            put(
                &mut c,
                format!("main-table/{}", p.name),
                p.mesh,
                desk,
                Placement {
                    at: Vec3::new(1.5, 0., 1.52),
                    turn: 0.,
                    scale: 1.,
                    bounds: reservations[0].1,
                },
                &mut receipts,
            )
            .unwrap();
        }
        let chair_brief = chair::Brief {
            footprint_mm: [580, 570],
            height_mm: 1000,
            seat_width_at_least_mm: 480,
            seat_depth_at_least_mm: 420,
            seat_height_mm: [460, 480],
            support_mm: [135, 135],
            seed: 17,
        };
        let ch = chair::Design::solve(chair_brief).expect("existing checked large chair");
        for p in chair::parts(&ch, chair_brief).unwrap() {
            put(
                &mut c,
                format!("chair/{}", p.name),
                p.mesh,
                dark,
                Placement {
                    at: Vec3::new(1.7, 0., 2.48),
                    turn: 0.,
                    scale: 1.,
                    bounds: reservations[1].1,
                },
                &mut receipts,
            )
            .unwrap();
        }
        let console = table_profile_dims(1400, 700, 26, 34, 18).expect("existing console profile");
        let console_top = cap_polygon(
            &console
                .iter()
                .find(|p| p.name == "rolled-top")
                .unwrap()
                .mesh,
        );
        for p in console {
            put(
                &mut c,
                format!("console/{}", p.name),
                p.mesh,
                desk,
                Placement {
                    at: Vec3::new(3.5, 0., 0.65),
                    turn: 0.,
                    scale: 1.,
                    bounds: reservations[2].1,
                },
                &mut receipts,
            )
            .unwrap();
        }
        let crate_mesh = props::crate_(105);
        let (crate_lo, _) = union(&crate_mesh).unwrap();
        let base = Vec3::new(3.8, -crate_lo.y * 0.48, 1.53);
        for (i, m) in crate_mesh.into_iter().enumerate() {
            put(
                &mut c,
                format!("crate/{}", ["boards", "nails"][i]),
                m,
                [crate_wood, iron][i],
                Placement {
                    at: base,
                    turn: 0.,
                    scale: 0.48,
                    bounds: reservations[3].1,
                },
                &mut receipts,
            )
            .unwrap();
        }
        let folio_bounds = bbox([850, 750, 1210], [1270, 815, 1510]);
        let folio = book::open(
            "working-folio",
            book::OpenBrief {
                width_mm: 420,
                depth_mm: 300,
                margin_mm: 10,
                seed: 39,
            },
        )
        .expect("native curved pages");
        within_cap(&top, [1.5, 1.52], [0.850, 1.210], [1.270, 1.510]);
        for p in folio.book.parts {
            put(
                &mut c,
                p.id,
                p.mesh,
                p.matter,
                Placement {
                    at: Vec3::new(0.850, 0.750, 1.210),
                    turn: 0.,
                    scale: 1.,
                    bounds: folio_bounds,
                },
                &mut receipts,
            )
            .unwrap();
        }
        let stack_bounds = bbox([3200, 750, 460], [3600, 850, 760]);
        let stack = book::stack(
            "reference-books",
            book::StackBrief {
                width_mm: 400,
                depth_mm: 300,
                max_height_mm: 100,
                seed: 27,
            },
        )
        .expect("native supported stack");
        within_cap(&console_top, [3.5, 0.65], [3.2, 0.46], [3.6, 0.76]);
        for b in stack.books {
            for p in b.parts {
                put(
                    &mut c,
                    p.id,
                    p.mesh,
                    p.matter,
                    Placement {
                        at: Vec3::new(3.2, 0.75, 0.46),
                        turn: 0.,
                        scale: 1.,
                        bounds: stack_bounds,
                    },
                    &mut receipts,
                )
                .unwrap();
            }
        }

        let sample_reserves = vec![
            ("open-folio".into(), folio_bounds),
            (
                "heterogeneous-marble".into(),
                bbox([1539, 750, 1359], [1601, 763, 1401]),
            ),
            (
                "polished-marble".into(),
                bbox([1656, 750, 1369], [1684, 756, 1391]),
            ),
            (
                "limestone".into(),
                bbox([1705, 750, 1378], [1736, 756, 1403]),
            ),
            (
                "fine-wood".into(),
                bbox([1563, 750, 1453], [1597, 755, 1487]),
            ),
        ];
        boxes_disjoint(&sample_reserves);
        // Actual room+furniture PBR source and material charts, same native
        // places/glb → clusters/read → cook → PICS pipeline as drawn.rs.
        let glb = export(&c).expect("native labeled room/props");
        fs::write(out.join("atelier-room.glb"), &glb).unwrap();
        let surface = read::read(&glb).expect("same native RGB PBR read path");
        let room_cooked = pack_mesh(&surface, 2f32.powi(-14)).expect("native mm room grid");
        fs::write(out.join("atelier-room.clus"), room_cooked.bytes()).unwrap();
        let file = fs::File::create(out.join("atelier-room.pics")).unwrap();
        pictures::cut(
            &surface.pictures,
            pictures::Options::default(),
            &mut std::io::BufWriter::new(file),
        )
        .unwrap();
        let mut files = vec!["atelier-room.clus".into()];
        let mut matters: Vec<_> = surface.matters.iter().map(rgb_matter).collect();
        let mut things = vec![json!({"surface":0,"rows":[1,0,0,0,0,1,0,0,0,0,1,0],"matter":0})];
        let measured_marble = [0.71882110, 0.70242341, 0.70123925];
        let projections = [
            measured_marble,
            [0.88756374, 0.83366651, 0.79572550],
            [0.83870515, 0.82040548, 0.81096232],
            [0.56037973, 0.54781255, 0.50356635],
        ];
        let mut samples = Vec::new();
        for s in [
            Specimen {
                id: "heterogeneous-marble",
                file: "marble-heterogeneous.glb",
                sha: "eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec",
                tri: 52192,
                counts: &[37632, 6240, 1664, 6656],
                at: [1.57, 0.756, 1.38],
                projections: &projections,
                rough: 0.24,
                wood_tint: false,
            },
            Specimen {
                id: "polished-marble",
                file: "marble.glb",
                sha: "be5b504badd109b98126373a3ef938f5dd016c1496ed29fc2489de66903eb23b",
                tri: 480,
                counts: &[480],
                at: [1.67, 0.75, 1.38],
                projections: &[measured_marble],
                rough: 0.20,
                wood_tint: false,
            },
            Specimen {
                id: "limestone",
                file: "limestone.glb",
                sha: "2e1adcde763bc01550d4b070c482a5ab65ae46d46f3e112de57408047f4f07de",
                tri: 3968,
                counts: &[3968],
                at: [1.72, 0.75, 1.39],
                projections: &[[0.21853033, 0.18742748, 0.15493637]],
                rough: 0.82,
                wood_tint: false,
            },
            Specimen {
                id: "fine-wood",
                file: "wood-fine.glb",
                sha: "ff4bec21fd59be9464ba847424ee333090cdb5a9c3093027d173739ce1dc834a",
                tri: 81920,
                counts: &[81920],
                at: [1.58, 0.75, 1.47],
                projections: &[[1., 1., 1.]],
                rough: 0.72,
                wood_tint: true,
            },
        ] {
            let reserve = sample_reserves.iter().find(|(id, _)| id == s.id).unwrap().1;
            add_specimen(
                &input,
                &out,
                s,
                SceneOutput {
                    files: &mut files,
                    things: &mut things,
                    matters: &mut matters,
                    manifest: &mut samples,
                },
                &top,
                reserve,
            )
            .unwrap();
        }
        assert_eq!(samples.len(), 4);
        let camera = |eye: Vec3, at: Vec3, fov_deg: f32, reflections: bool| {
            let (width, height) = (1280u32, 720u32);
            let near = 0.025;
            let fov = fov_deg.to_radians();
            let clip = perspective_infinite_reverse(fov, width as f32 / height as f32, near)
                * look_at_mat4(eye, at, Vec3::Y);
            let view = json!({"clip":clip.to_cols_array(),"eye":eye.to_array(),"focal":height as f32/2./(fov/2.).tan(),"near":near,
                "steady":true,"bounced":true,"whole":true,"fine":true,"shadow":true,"reflections":reflections});
            let mut lamps:Vec<(f32,Value)>=c.dressing.lamps.iter().map(|l|(l.place.distance(eye),json!({"position":l.place.to_array(),"color":l.colour,"intensity":1.,"distance":l.reach,"decay":2.,"radius":l.radius,"castsShadow":true}))).collect();
            lamps.extend(c.dressing.beams.iter().map(|b|(b.place.distance(eye),json!({"position":b.place.to_array(),"color":b.colour,"intensity":1.,"distance":b.reach,"decay":2.,"radius":b.radius,"castsShadow":true,"direction":b.toward.to_array(),"angle":b.edge.acos().to_degrees(),"penumbra":1.}))));
            lamps.sort_by(|a, b| a.0.total_cmp(&b.0));
            json!({"files":files,"pictures":"atelier-room.pics","width":width,"height":height,
                "rooms":{"near":8192,"leaves":1024},"things":things,"matters":matters,
                "lamps":lamps.into_iter().take(12).map(|p|p.1).collect::<Vec<_>>(),
                "light":{"sun":[0,1,0,0],"sunlight":[0,0,0,0],"above":[0.012,0.014,0.018,1.],"below":[0.002,0.002,0.002,1.],"behind":[0,0,0,1.],"environment":{"toneMapping":"photograph"}},
                "views":vec![view;48]})
        };
        let room_eye = Vec3::new(3.92, 1.55, 2.19);
        let room_look = Vec3::new(1.32, 0.90, 1.42);
        let detail_eye = Vec3::new(2.78, 1.30, 1.62);
        let detail_look = Vec3::new(1.42, 0.82, 1.42);
        for (name, doc) in [
            ("scene-room.json", camera(room_eye, room_look, 45., true)),
            (
                "scene-detail.json",
                camera(detail_eye, detail_look, 34., true),
            ),
            (
                "scene-detail-no-reflections.json",
                camera(detail_eye, detail_look, 34., false),
            ),
        ] {
            fs::write(out.join(name), serde_json::to_vec(&doc).unwrap()).unwrap();
        }
        // Opt-in source qualification only. Preserve the baseline files and
        // actual geometry/PICS/ownership. Each adjacent control changes one
        // parameter family. The gradient is a relative overcast approximation,
        // not measured weather and not an authored exterior ground mesh.
        // The beam gain is the independently integrated two-aperture diffuse
        // estimate / native centre-spot unoccluded table irradiance
        // (123 measured table-cap points; 64×64 aperture samples per opening).
        // It is a first relative-luminance candidate, not an actual lux fit.
        let sky = json!({"mode":"gradient","zenith":[0.45,0.52,0.62],
            "horizon":[0.24,0.28,0.34],"ground":[0.09,0.10,0.12]});
        let beam_gain = 0.003857984785746947_f64;
        for (name, baseline) in [
            ("room", camera(room_eye, room_look, 45., true)),
            ("detail", camera(detail_eye, detail_look, 34., true)),
        ] {
            let mut visible_sky = baseline.clone();
            visible_sky["light"]["environment"]["sky"] = sky.clone();
            let mut balanced = visible_sky.clone();
            for lamp in balanced["lamps"].as_array_mut().expect("native lamps") {
                let intensity = lamp["intensity"].as_f64().expect("explicit intensity");
                lamp["intensity"] = json!(intensity * beam_gain);
            }
            // Diagnostic controls only. Never promote direct-only lighting or
            // a compensating exposure without actual A/B evidence.
            let mut direct_only = balanced.clone();
            for v in direct_only["views"].as_array_mut().expect("native views") {
                v["bounced"] = json!(false);
            }
            let mut exposure = balanced.clone();
            exposure["light"]["environment"]["exposure"] = json!(0.8);
            for (variant, doc) in [
                ("A-sky", visible_sky),
                ("B-balanced", balanced),
                ("C-no-bounce-diagnostic", direct_only),
                ("D-exposure-diagnostic", exposure),
            ] {
                for key in ["files", "pictures", "things", "matters", "width", "height"] {
                    assert_eq!(
                        doc[key], baseline[key],
                        "lighting cannot change native scene assets"
                    );
                }
                fs::write(
                    out.join(format!("scene-{name}-{variant}.json")),
                    serde_json::to_vec(&doc).unwrap(),
                )
                .unwrap();
            }
        }
        // Separate native exterior, not a background polygon. Its source is
        // generated from the same measured Interior and Mason machinery, plus
        // actual curved barrel staves/hoops. The original room GLB/CLUS/PICS
        // and specimen rows remain byte-identical.
        let mut outside = Interior::default();
        outside.objects.push(Object::solid(
            "courtyard-annex-floor",
            bbox([-6000, -120, -1200], [-3500, 0, 5200]),
            plain(limestone),
        ));
        outside.objects.push(
            Object::wall(
                "courtyard-annex-east-facade",
                bbox([-3780, 0, -1200], [-3500, 2350, 5200]),
                Face::PosX,
                &[
                    Opening {
                        along: [300, 1200],
                        y: [700, 2100],
                    },
                    Opening {
                        along: [2050, 2900],
                        y: [700, 2100],
                    },
                    Opening {
                        along: [3650, 4650],
                        y: [0, 2100],
                    },
                ],
                mason(Face::PosX, 6082),
            )
            .expect("actual neighboring openings"),
        );
        for (id, bounds, face, seed) in [
            (
                "courtyard-annex-west",
                bbox([-6000, 0, -1200], [-5720, 2350, 5200]),
                Face::NegX,
                6083,
            ),
            (
                "courtyard-annex-north",
                bbox([-5720, 0, -1200], [-3780, 2350, -920]),
                Face::NegZ,
                6084,
            ),
            (
                "courtyard-annex-south",
                bbox([-5720, 0, 4920], [-3780, 2350, 5200]),
                Face::PosZ,
                6085,
            ),
        ] {
            outside
                .objects
                .push(Object::wall(id, bounds, face, &[], mason(face, seed)).unwrap());
        }
        // A flat terrace roof belongs to the actual neighbouring volume;
        // it does not fill the measured apertures or alter the room.
        outside.objects.push(Object::solid(
            "courtyard-annex-terrace-roof",
            bbox([-6000, 2350, -1200], [-3500, 2500, 5200]),
            plain(limestone),
        ));
        let (mut exterior, exterior_relief) = if let Some(cap) = masonry_cap {
            outside
                .compile_with_masonry_face_detail(cap - room_relief.added_triangles)
                .expect("native exterior masonry detail budget")
        } else {
            (
                outside.compile().expect("native measured exterior"),
                Default::default(),
            )
        };
        let mut exterior_receipts = Vec::new();
        let barrel = props::barrel(119);
        let (barrel_lo, _) = union(&barrel).expect("native barrel geometry");
        let barrel_at = Vec3::new(-2.45, -barrel_lo.y, 0.82);
        let barrel_reservation = bbox([-2820, 0, 450], [-2080, 1000, 1190]);
        for (i, p) in barrel.into_iter().enumerate() {
            put(
                &mut exterior,
                format!("courtyard-barrel/{}", ["staves", "hoops"][i]),
                p,
                [crate_wood, iron][i],
                Placement {
                    at: barrel_at,
                    turn: 0.,
                    scale: 1.,
                    bounds: barrel_reservation,
                },
                &mut exterior_receipts,
            )
            .expect("barrel fits actual courtyard");
        }
        let exterior_glb = export(&exterior).expect("native exterior PBR");
        fs::write(out.join("atelier-courtyard-exterior.glb"), &exterior_glb).unwrap();
        let exterior_surface = read::read(&exterior_glb).expect("native exterior source");
        let exterior_cooked =
            pack_mesh(&exterior_surface, 2f32.powi(-14)).expect("native courtyard metric cook");
        assert_eq!(
            finest(&exterior_cooked).values().sum::<usize>(),
            exterior_surface.triangles.len()
        );
        fs::write(
            out.join("atelier-courtyard-exterior.clus"),
            exterior_cooked.bytes(),
        )
        .unwrap();
        // Keep all original image slots and their source pixel bytes. The
        // extended variant needs its own atlas; no mutation of the baseline
        // PICS or old material indices. New exterior indices are shifted.
        let picture_offset = surface.pictures.len();
        let mut exterior_pictures = surface.pictures.clone();
        exterior_pictures.extend(exterior_surface.pictures.iter().cloned());
        assert_eq!(
            &exterior_pictures[..picture_offset],
            surface.pictures.as_slice()
        );
        let file = fs::File::create(out.join("atelier-courtyard.pics")).unwrap();
        pictures::cut(
            &exterior_pictures,
            pictures::Options::default(),
            &mut std::io::BufWriter::new(file),
        )
        .unwrap();
        let exterior_matters = exterior_surface
            .matters
            .iter()
            .map(|m| {
                let mut m = m.clone();
                m.picture = m.picture.map(|p| p + picture_offset);
                rgb_matter(&m)
            })
            .collect::<Vec<_>>();
        let mut exterior_views = Vec::new();
        for name in ["room", "detail"] {
            let path = out.join(format!("scene-{name}-B-balanced.json"));
            let base: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            let mut doc = base.clone();
            let surface_index = doc["files"].as_array().unwrap().len();
            let material_offset = doc["matters"].as_array().unwrap().len();
            doc["files"]
                .as_array_mut()
                .unwrap()
                .push(json!("atelier-courtyard-exterior.clus"));
            doc["matters"]
                .as_array_mut()
                .unwrap()
                .extend(exterior_matters.iter().cloned());
            doc["things"]
                .as_array_mut()
                .unwrap()
                .push(json!({"surface":surface_index,
                "rows":[1,0,0,0,0,1,0,0,0,0,1,0],"matter":material_offset}));
            doc["pictures"] = json!("atelier-courtyard.pics");
            assert_eq!(doc["views"], base["views"]);
            assert_eq!(doc["lamps"], base["lamps"]);
            assert_eq!(doc["light"], base["light"]);
            for key in ["files", "matters", "things"] {
                let prior = base[key].as_array().unwrap();
                assert_eq!(
                    &doc[key].as_array().unwrap()[..prior.len()],
                    prior.as_slice()
                );
            }
            let filename = format!("scene-{name}-C-exterior.json");
            fs::write(out.join(&filename), serde_json::to_vec(&doc).unwrap()).unwrap();
            exterior_views.push(filename);
        }
        fs::write(out.join("atelier-courtyard-source-receipt.json"),serde_json::to_vec_pretty(&json!({
            "kind":"native-atelier-exterior-geometry-control",
            "source_triangles":exterior_surface.triangles.len(),"finest":finest(&exterior_cooked),
            "picture_offset":picture_offset,"exterior_picture_count":exterior_surface.pictures.len(),
            "editable_native_ids":exterior.ids,"actual_barrel_parts":exterior_receipts,
            "views":exterior_views,"untouched":"original base GLB/CLUS/PICS, native geometry/material prefixes, same camera/light as B",
            "lighting_limit":"adjacent geometry changes real occlusion; the B finite-aperture proxy beam is intentionally unchanged for a geometry-only test; re-qualify exterior-aware diffuse illumination before adoption",
            "render":"NOT EXECUTED by source generation",
        })).unwrap()).unwrap();
        let report = json!({"kind":"new-native-rgb-pbr-atelier-source","engine":"fcf32e72fb68a3365c3f0ebc5426fd164c070de8",
            "scope":"Native room, furniture, source GLB samples and true metre-scale geometry; no rendered image or replay of another room. Current spectral mesh Lambertian mode cannot represent all PBR paper/wood/iron/specular/GI; RGB path only until those materials qualified.",
            "room_free_mm":[4800,3000,3800],"west_wall_thickness_mm":280,"west_openings_mm":[[700,1530,850,2450],[1630,2460,850,2450]],"east_opening_mm":[2450,3450,0,2100],
            "room_source_triangles":surface.triangles.len(),"room_finest":finest(&room_cooked),"room_grid_m":f32::from_bits(room_cooked.words[8]),"room_rounding_m":f32::from_bits(room_cooked.words[9]),"room_picture_count":surface.pictures.len(),
            "editable_room_native_ids":c.ids,"native_furniture_parts":receipts,"chair_design":ch.receipt(),"actual_table_cap_convex_polygon_m":top,
            "samples":samples,"rgb_projection_scope":"USGS measured reflectance projected through existing D65/CIE 21-band weights; authored roughness/BRDF, synthetic specimen morphology and wood estimated color, not measured full material response",
            "light_scope":"native hall overcast beam convention through two actual measured west apertures, fixed photograph tone mapping/48 frames real bounced/whole/fine, optional reflection control. Values not calibrated weather/lux.",
            "render":"NOT EXECUTED by source generation"});
        fs::write(
            out.join("atelier-source-receipt.json"),
            serde_json::to_vec_pretty(&report).unwrap(),
        )
        .unwrap();
        if let Some(cap) = masonry_cap {
            let r = |q: crate::interior::FaceDetailReceipt| {
                json!({
                    "cells":q.cells,"unchanged_cells":q.unchanged_cells,
                    "added_triangles":q.added_triangles,
                    "max_displacement_m":q.max_displacement_m,
                    "max_volume_residual_m3":q.max_volume_residual_m3,
                    "sum_abs_volume_residual_m3":q.sum_abs_volume_residual_m3
                })
            };
            assert!(room_relief.cells > 0 && exterior_relief.cells > 0);
            let added = room_relief.added_triangles + exterior_relief.added_triangles;
            assert!(added <= cap);
            fs::write(out.join("atelier-masonry-face-detail-receipt.json"),
                serde_json::to_vec_pretty(&json!({
                    "kind":"native-atelier-masonry-face-detail-v1",
                    "added_triangle_cap":cap,"added_triangles":added,
                    "room":r(room_relief),"exterior":r(exterior_relief),
                    "scope":"Explicit hypothesis of balanced local macro-face geometry; original envelopes and source mortar boundaries unchanged. Residuals are source f32 volumes, not a measured material simulation or cooked volume conservation."
                })).unwrap()).unwrap();
        }
        if stone_side != 512 || organic_wood {
            let census = |ps: &[pictures::Picture]| {
                ps.iter()
                    .map(|p| {
                        let shelf = pictures::Shelf::new(p.size).unwrap();
                        let source_bytes = (p.color.len() + p.bumps.len() + p.grain.len()) * 3;
                        json!({"size":p.size,"source_rgb_bytes":source_bytes,
                            "virtual_pages":shelf.pages()})
                    })
                    .collect::<Vec<_>>()
            };
            let receipt = json!({
                "kind":"native-atelier-explicit-material-profile-v1",
                "common_side":512,"stone_side":stone_side,"organic_wood":organic_wood,
                "room":census(&surface.pictures),"exterior":census(&exterior_surface.pictures),
                "combined":census(&exterior_pictures),
                "scope":"Actual native source dimensions and virtual pages, not resident GPU pages or rendered quality."
            });
            fs::write(
                out.join("atelier-material-profile-receipt.json"),
                serde_json::to_vec_pretty(&receipt).unwrap(),
            )
            .unwrap();
        }
    }
}
