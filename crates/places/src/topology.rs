//! A bounded resolver for load-bearing ribbed-masonry layouts. A layout is
//! an actual native Halls source with explicit bay topology and independently
//! checked furniture reservation envelopes. It is not a structural FEA,
//! furniture mesh, lighting or building-code certification.
use crate::{
    design_choice::{ChoiceModel, Refusal, Resolved},
    halls::{Halls, Middle, PASSAGE, Room},
};
use serde_json::{Value, json};
use this_3d_generation::Budget;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Furniture {
    pub id: String,
    /// Real object width/depth in millimetres, aligned in source x/z.
    pub size_mm: [i32; 2],
    /// Working/operating clearance beyond each face; x-, x+, z-, z+.
    pub service_mm: [i32; 4],
    /// Preferred local centre, not a mandatory location or a complete layout.
    pub preferred_mm: [i32; 2],
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoomBrief {
    pub preferred_bays: [i32; 2],
    pub minimum_inner_piers: usize,
    pub span_mm: [i32; 2],
    pub max_aspect_permille: i32,
    /// Allowed rise / largest native span, permille.
    pub rise_permille: [i32; 2],
    /// Straight central route along x and/or z, clear width in millimetres.
    /// Zero means no requested route on that axis.
    pub routes_mm: [i32; 2],
    pub furniture: Vec<Furniture>,
}
#[derive(Clone, Debug)]
pub struct Reservation {
    pub id: String,
    pub room: usize,
    /// Local centre in millimetres, relative to the source room centre.
    pub centre_mm: [i32; 2],
    /// World x-/z-/x+/z+ in millimetres, including operating clearance.
    pub envelope_mm: [f64; 4],
}
#[derive(Debug)]
pub struct Layout {
    pub source: Value,
    pub hall: Halls,
    pub placements: Vec<Reservation>,
    pub choices: Vec<Resolved>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LayoutError {
    Unsupported,
    Invalid(String),
    Choice(Refusal),
    Measurement(String),
}
impl From<Refusal> for LayoutError {
    fn from(x: Refusal) -> Self {
        Self::Choice(x)
    }
}
const BAYS: [i32; 4] = [1, 3, 5, 7];
const EDGE_MM: f64 = 150.;
const SUPPORT_MM: f64 = 120.;
fn mm(m: f32) -> f64 {
    f64::from(m) * 1000.
}
fn valid_brief(b: &RoomBrief) -> bool {
    b.preferred_bays.iter().all(|n| BAYS.contains(n))
        && b.minimum_inner_piers <= 36
        && (2500..=7000).contains(&b.span_mm[0])
        && b.span_mm[0] <= b.span_mm[1]
        && b.span_mm[1] <= 9000
        && (1000..=1600).contains(&b.max_aspect_permille)
        && (300..=700).contains(&b.rise_permille[0])
        && b.rise_permille[0] <= b.rise_permille[1]
        && b.rise_permille[1] <= 1000
        && b.routes_mm
            .iter()
            .all(|x| *x == 0 || (1000..=3000).contains(x))
        && b.routes_mm.iter().any(|x| *x != 0)
        && b.furniture.len() <= 6
        && b.furniture.iter().enumerate().all(|(i, f)| {
            !f.id.is_empty()
                && f.size_mm.iter().all(|x| (200..=4000).contains(x))
                && f.service_mm.iter().all(|x| (0..=1500).contains(x))
                && f.preferred_mm.iter().all(|x| x.unsigned_abs() < 25000)
                && !b.furniture[..i].iter().any(|o| o.id == f.id)
        })
}
fn shaped(r: &Room, counts: [i32; 2]) -> Room {
    Room::new(
        r.centre,
        r.half,
        r.y,
        r.middle,
        Some(counts.map(|n| n as usize)),
    )
}
fn shape_ok(r: &Room, b: &RoomBrief) -> bool {
    let [a, c] = r.bay().map(mm);
    let span = a.max(c);
    let little = a.min(c);
    little + 0.001 >= f64::from(b.span_mm[0])
        && span <= f64::from(b.span_mm[1]) + 0.001
        && span * 1000. <= little * f64::from(b.max_aspect_permille) + 0.01
        && mm(r.rise) * 1000. + 1. >= span * f64::from(b.rise_permille[0])
        && mm(r.rise) * 1000. <= span * f64::from(b.rise_permille[1]) + 1.
        && r.supports().iter().filter(|(_, pier)| *pier).count() >= b.minimum_inner_piers
        && b.routes_mm
            .iter()
            .enumerate()
            .all(|(axis, w)| *w == 0 || 2. * mm(r.aisle(axis)) >= f64::from(*w) + 2. * EDGE_MM)
}
fn envelope(f: &Furniture, c: [f64; 2]) -> [f64; 4] {
    [
        c[0] - f64::from(f.size_mm[0]) * 0.5 - f64::from(f.service_mm[0]),
        c[1] - f64::from(f.size_mm[1]) * 0.5 - f64::from(f.service_mm[2]),
        c[0] + f64::from(f.size_mm[0]) * 0.5 + f64::from(f.service_mm[1]),
        c[1] + f64::from(f.size_mm[1]) * 0.5 + f64::from(f.service_mm[3]),
    ]
}
fn rect_overlap(a: [f64; 4], b: [f64; 4]) -> bool {
    (0..2).all(|k| a[k] < b[k + 2] && b[k] < a[k + 2])
}
fn route_ok(r: &Room, b: &RoomBrief, e: [f64; 4]) -> bool {
    (0..2)
        .all(|k| e[k] >= mm(r.min(k)) + EDGE_MM - 0.01 && e[k + 2] <= mm(r.max(k)) - EDGE_MM + 0.01)
        && b.routes_mm.iter().enumerate().all(|(axis, w)| {
            let k = 1 - axis;
            let c = mm(r.centre[k]);
            let half = f64::from(*w) * 0.5;
            *w == 0 || e[k + 2] <= c - half || e[k] >= c + half
        })
}
fn supports_ok(r: &Room, e: [f64; 4]) -> bool {
    // Leave room for the visible plinth (native 1.24× radius), not only the
    // nominal collision cylinder. All possible engaged wall supports are
    // conservatively included; a high corbel is therefore never overbooked.
    r.supports().iter().all(|(p, pier)| {
        let p = p.map(mm);
        let radius = if *pier { mm(r.pillar()) } else { 200. };
        (p[0] - p[0].clamp(e[0], e[2])).hypot(p[1] - p[1].clamp(e[1], e[3]))
            >= 1.24 * radius + SUPPORT_MM
    })
}
fn slots(r: &Room, f: &Furniture, k: usize) -> Vec<i32> {
    // Bounded local coordinate variables, not a list of complete candidates.
    // Include endpoints aligned to the actual usable boundary and eleven
    // independent normalized positions; an infeasible domain is refused.
    let l =
        (mm(r.half[k]) - EDGE_MM - f64::from(f.size_mm[k]) * 0.5 - f64::from(f.service_mm[k * 2]))
            .floor() as i32;
    let h = (mm(r.half[k])
        - EDGE_MM
        - f64::from(f.size_mm[k]) * 0.5
        - f64::from(f.service_mm[k * 2 + 1]))
    .floor() as i32;
    if l + h < 0 {
        return vec![];
    }
    let mut a: Vec<_> = (0..=12).map(|i| -l + (l + h) * i / 12).collect();
    a.push(f.preferred_mm[k].clamp(-l, h));
    a.sort_unstable();
    a.dedup();
    a
}
fn centre(room: &Room, x: i32, z: i32) -> [f64; 2] {
    [
        mm(room.centre[0]) + f64::from(x),
        mm(room.centre[1]) + f64::from(z),
    ]
}
fn model(r: &Room, b: &RoomBrief) -> Result<(ChoiceModel, Vec<i32>), LayoutError> {
    let mut domains = vec![BAYS.to_vec(), BAYS.to_vec()];
    let mut preferred = b.preferred_bays.to_vec();
    for f in &b.furniture {
        for axis in 0..2 {
            domains.push(slots(r, f, axis));
            preferred.push(f.preferred_mm[axis]);
        }
    }
    let mut m = ChoiceModel::new(domains)?;
    m.require(&[0, 1], |v| shape_ok(&shaped(r, [v[0], v[1]]), b))?;
    for (i, f) in b.furniture.iter().enumerate() {
        let x = 2 + i * 2;
        let z = x + 1;
        m.require(&[x, z], |v| {
            route_ok(r, b, envelope(f, centre(r, v[0], v[1])))
        })?;
        m.require(&[0, 1, x, z], |v| {
            supports_ok(&shaped(r, [v[0], v[1]]), envelope(f, centre(r, v[2], v[3])))
        })?;
        for (j, g) in b.furniture[..i].iter().enumerate() {
            let jx = 2 + j * 2;
            m.require(&[x, z, jx, jx + 1], |v| {
                !rect_overlap(
                    envelope(f, centre(r, v[0], v[1])),
                    envelope(g, centre(r, v[2], v[3])),
                )
            })?;
        }
    }
    Ok((m, preferred))
}
/// Solve each room with explicit source relationships. Corridor endpoints
/// must be centred, same-floor and on selected straight routes. Other styles,
/// offsets, flights and existing discretionary furnishings are refused in this
/// bounded producer instead of silently turning into one rectangular hall.
pub fn solve(
    style: &str,
    input: &Value,
    briefs: &[RoomBrief],
    seed: u64,
    budget: Budget,
) -> Result<Layout, LayoutError> {
    if style != "ribbed-masonry" || input.get("vault_bays").is_some() {
        return Err(LayoutError::Unsupported);
    }
    let bare = Halls::read(input).map_err(LayoutError::Invalid)?;
    if briefs.len() != bare.rooms.len()
        || briefs.len() > 4
        || briefs.iter().any(|b| !valid_brief(b))
        || bare
            .rooms
            .iter()
            .any(|r| r.crossing() || r.middle != Middle::Bare)
    {
        return Err(LayoutError::Unsupported);
    }
    // Actual source corridor mouths determine which route is required; no
    // synthetic doors or added slabs can make an unsupported plan feasible.
    for c in &bare.corridors {
        let axis = usize::from(!c.along_x);
        if c.flight.is_some()
            || c.gate.is_some()
            || c.y[0] != c.y[1]
            || c.ends.iter().any(|&i| {
                (c.across - bare.rooms[i].centre[1 - axis]).abs() > 0.0005
                    || briefs[i].routes_mm[axis] <= 0
                    || briefs[i].routes_mm[axis] as f32 > PASSAGE * 1000.
            })
        {
            return Err(LayoutError::Unsupported);
        }
    }
    let mut choices = Vec::new();
    let mut counts = Vec::new();
    for (i, (r, b)) in bare.rooms.iter().zip(briefs).enumerate() {
        let (m, p) = model(r, b)?;
        let w = m.resolve(&p, seed.wrapping_add(i as u64), budget)?;
        m.verify(&w)?;
        counts.push([w.values[0], w.values[1]]);
        choices.push(w);
    }
    let mut source = input.clone();
    source["vault_bays"] = json!(counts);
    let mut hall = Halls::read(&source).map_err(LayoutError::Measurement)?;
    hall.furnishings.clear();
    // Independent measurement on the *actual* source rooms and supports after
    // the native reader has adjusted the portal height; no stale heuristic bays.
    let mut placements: Vec<Reservation> = Vec::new();
    for (i, ((r, b), w)) in hall.rooms.iter().zip(briefs).zip(&choices).enumerate() {
        if r.bays != counts[i].map(|n| n as usize) || !shape_ok(r, b) {
            return Err(LayoutError::Measurement(format!(
                "room {i} native topology"
            )));
        }
        for (j, f) in b.furniture.iter().enumerate() {
            let local = [w.values[2 + j * 2], w.values[3 + j * 2]];
            let e = envelope(f, centre(r, local[0], local[1]));
            if !route_ok(r, b, e)
                || !supports_ok(r, e)
                || placements
                    .iter()
                    .any(|o| o.room == i && rect_overlap(o.envelope_mm, e))
            {
                return Err(LayoutError::Measurement(format!(
                    "room {i} reservation {}",
                    f.id
                )));
            }
            placements.push(Reservation {
                id: f.id.clone(),
                room: i,
                centre_mm: local,
                envelope_mm: e,
            });
        }
    }
    Ok(Layout {
        source,
        hall,
        placements,
        choices,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{dress, halls::Solid};
    use glam::{Quat, Vec3};
    const BUDGET: Budget = Budget {
        conflicts: 60000,
        decisions: 100000,
        propagations: 10000000,
        steps: 20000000,
    };
    fn brief(bays: [i32; 2]) -> RoomBrief {
        RoomBrief {
            preferred_bays: bays,
            minimum_inner_piers: 4,
            span_mm: [3500, 6500],
            max_aspect_permille: 1400,
            rise_permille: [400, 650],
            routes_mm: [0, 1500],
            furniture: vec![
                Furniture {
                    id: "reading-desk".into(),
                    size_mm: [1000, 2200],
                    service_mm: [450, 450, 100, 100],
                    preferred_mm: [-2050, 0],
                },
                Furniture {
                    id: "archive-shelf".into(),
                    size_mm: [400, 1600],
                    service_mm: [100, 1000, 100, 100],
                    preferred_mm: [3700, -4000],
                },
                Furniture {
                    id: "individual-desk".into(),
                    size_mm: [1100, 900],
                    service_mm: [450, 450, 100, 100],
                    preferred_mm: [2000, 3800],
                },
            ],
        }
    }
    fn plan(rooms: Value, corridors: Value, seed: u64) -> Value {
        json!({"id":"topology-independent","seed":seed,"stone":"limestone","light":"none","rooms":rooms,"corridors":corridors})
    }
    fn native_piers(layout: &Layout) -> usize {
        let d = dress::halls::dress(std::slice::from_ref(&layout.hall), &[]);
        let mut points = Vec::new();
        for stand in &d.stands {
            let mesh = &d.parts[stand.part].mesh;
            for spot in &stand.spots {
                // Near geometry only. The far slab cannot witness sculpted bases.
                if stand.range[0] > 0.001 {
                    continue;
                }
                let q = Quat::from_rotation_y(spot.turn);
                for i in 0..mesh.count() {
                    points.push(spot.p + q * (mesh.place(i) * spot.scale));
                }
            }
        }
        assert!(d.parts.iter().any(|p| p.mesh.triangles() > 1000));
        assert!(points.len() > 10000);
        let mut actual = 0;
        let solids = layout.hall.solids();
        for room in &layout.hall.rooms {
            for (p, pier) in room.supports() {
                if !pier {
                    continue;
                }
                let centre = Vec3::new(p[0], room.y, p[1]);
                let radius = room.pillar();
                assert!(solids.iter().any(
                    |s| matches!(s,Solid::Pillar(q,r,_) if q[0]==p[0]&&q[2]==p[1]&&*r==radius)
                ));
                // Native sculpted base, turned shaft, and capital must all have
                // actual near mesh points around this newly solved support.
                for (lo, hi) in [
                    (0.08, 0.42),
                    (0.7, 1.8),
                    (room.spring - 0.65, room.spring + 0.02),
                ] {
                    let ring = points
                        .iter()
                        .filter(|v| {
                            let a = **v - centre;
                            let radial = a.x.hypot(a.z);
                            a.y >= lo
                                && a.y <= hi
                                && radial >= radius * 0.68
                                && radial <= radius * 1.6
                        })
                        .count();
                    assert!(
                        ring >= 16,
                        "missing measured native pier ring at {p:?}, {lo}: {ring}"
                    );
                }
                actual += 1;
            }
        }
        eprintln!(
            "native geometry {} points, {} actual new piers, triangle count (parts incl LOD) {}",
            points.len(),
            actual,
            d.parts.iter().map(|p| p.mesh.triangles()).sum::<usize>()
        );
        actual
    }
    #[test]
    fn independent_floorplans_use_native_solved_topology_and_objects() {
        // Unlike the rejected library, neither room is a 10.5×15 single-nave
        // fixture. First plan has four internal piers; second has eight; third
        // creates two independently solved rooms and one real corridor mouth.
        let a = solve(
            "ribbed-masonry",
            &plan(json!([[0, 0, 13.5, 15, 0, 0]]), json!([]), 11),
            &[brief([3, 3])],
            101,
            BUDGET,
        )
        .unwrap();
        assert_eq!(a.hall.rooms[0].bays, [3, 3]);
        assert_eq!(a.placements.len(), 3);
        assert_eq!(native_piers(&a), 4);
        let b = solve(
            "ribbed-masonry",
            &plan(json!([[0, 0, 18, 22.5, 0, 0]]), json!([]), 29),
            &[brief([3, 5])],
            102,
            BUDGET,
        )
        .unwrap();
        assert_eq!(b.hall.rooms[0].bays, [3, 5]);
        assert_eq!(b.placements.len(), 3);
        assert_eq!(native_piers(&b), 8);
        let mut cbrief = brief([3, 3]);
        cbrief.furniture.remove(2);
        let csrc = plan(
            json!([[0, 0, 15, 15, 0, 0], [0, 18, 13.5, 15, 0, 0]]),
            json!([[0, 1, 0, 0]]),
            31,
        );
        let c = solve(
            "ribbed-masonry",
            &csrc,
            &[cbrief.clone(), cbrief],
            103,
            BUDGET,
        )
        .unwrap();
        assert_eq!(c.hall.corridors.len(), 1);
        assert_eq!(c.placements.len(), 4);
        assert_eq!(native_piers(&c), 8);
        assert_eq!(
            Halls::read(&c.source)
                .unwrap()
                .rooms
                .iter()
                .map(|r| r.bays)
                .collect::<Vec<_>>(),
            vec![[3, 3], [3, 3]]
        );
        for x in [&a, &b, &c] {
            eprintln!(
                "actual source {:?}, room proofs {:?}, placements {:?}",
                x.source,
                x.choices
                    .iter()
                    .map(|w| (w.variables, w.clauses))
                    .collect::<Vec<_>>(),
                x.placements
                    .iter()
                    .map(|p| (&p.id, p.room, p.centre_mm))
                    .collect::<Vec<_>>()
            );
        }
    }
    #[test]
    fn explicit_topology_is_compatible_and_bad_inputs_are_refused() {
        let old = plan(json!([[0, 0, 10.5, 15, 0, 0]]), json!([]), 1);
        assert_eq!(Halls::read(&old).unwrap().rooms[0].bays, [1, 3]);
        let mut corrupt = old.clone();
        corrupt["vault_bays"] = json!([[2, 3]]);
        assert!(Halls::read(&corrupt).is_err());
        corrupt["vault_bays"] = json!([[7, 7]]);
        assert!(Halls::read(&corrupt).is_err());
        let b = brief([3, 3]);
        assert!(matches!(
            solve("glass-tower", &old, std::slice::from_ref(&b), 1, BUDGET),
            Err(LayoutError::Unsupported)
        ));
        let mut impossible = b.clone();
        impossible.minimum_inner_piers = 36;
        assert!(matches!(
            solve("ribbed-masonry", &old, &[impossible], 1, BUDGET),
            Err(LayoutError::Choice(Refusal::Refuted))
        ));
        let off = plan(
            json!([[0, 0, 13.5, 15, 0, 0], [0, 18, 13.5, 15, 0, 0]]),
            json!([[0, 1, 1, 0]]),
            31,
        );
        assert!(matches!(
            solve("ribbed-masonry", &off, &[b.clone(), b], 1, BUDGET),
            Err(LayoutError::Unsupported)
        ));
    }
}
