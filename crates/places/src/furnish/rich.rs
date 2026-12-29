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
    Ok(RichRoom {
        compiled,
        layout,
        design,
        receipt,
        open_glb,
    })
}
